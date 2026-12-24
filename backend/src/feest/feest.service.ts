import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Betaalwijze, Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import * as ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { SalesService } from '../sales/sales.service';
import { isAdminRol } from '../common/rechten';
import { kassadag } from '../common/kassadag';
import { betaalNaam } from '../common/betaalnaam';
import { mcReden } from '../common/maaltijdcheque';
import { maakBevestiging, type FeestExtra, type Voorstel } from './bevestiging';
import { epcTekst, laatsteBetaaldag, leesIban, qrAfbeelding, type Betaalverzoek } from './betaalverzoek';
import { btwCent, nogTeBoeken, perTarief, verdeelOverBtw, type KassaLijn } from './innen';
import { naamSleutel, STANDAARD_ALGEMEEN, STANDAARD_DANKWOORD, STANDAARD_TIPS, vakTekst } from './klantenblad';
import {
  bonInhoud, CASH_LIMIET, cent, dagLang, EMAIL, euro, getal, GROEPEN, HERKOMSTEN, inhoudVan, isDatum, KASSA_WIJZEN, lijnCent, plusDagen, plusMinuten, saldoVan, slotTijden,
  STATUSSEN, TERUG_WIJZEN, TIJD, uurNu, vandaag, verdeel, VIA, weekdagVan, WIJZEN,
} from './regels';

// Feestbestellingen: met de hand ingegeven bestellingen van feestmenu's, met ordernummer,
// tijdslot, voorschot en saldo, en een bevestiging voor de klant.
//
// BELANGRIJK: enkel innen() maakt een kassaverkoop (voorschot, saldo of terugbetaling). Al de rest
// houdt bij wat betaald is, met een verwijzing naar het ticket, en boekt niets. Bij het innen gaat
// alles wat al in de kassa staat er weer af, zodat een bestelling nooit dubbel in de
// dagontvangsten komt.

export type Wie = { id?: string | null; naam: string | null; rol: string | null };
export type Tx = Prisma.TransactionClient;
type Instellingen = {
  naam: string; adres: string; plaats: string; telefoon: string; email: string;
  iban: string; houder: string; // waarop klanten het saldo kunnen overschrijven
  slotMinuten: number; maxPerSlot: number; wijzigDagen: number; extras: FeestExtra[];
};
export type Dag = { iso: string; open: boolean; van: string | null; tot: string | null; slotMinuten: number; maxPerSlot: number; aangepast: boolean };

const SLEUTEL = 'feest.instellingen';
const SLEUTEL_BLAD = 'feest.klantenblad';
type Klantenblad = { dankwoord: string; algemeen: string; tips: Record<string, string>; op: string; door: string | null };
const AFDELING = 'Feestmenu';
const TICKETS_DAGEN = 75; // zover terug zoeken we kassatickets van feestmenu's
const SLOT_OPTIES = [10, 15, 20, 30, 60];
const KEUZE_DAGEN = 28; // zover vooruit kiest een klant zelf, als er nog geen dag vastligt
const KEUZE_VIA = ['MAILPROGRAMMA', 'WHATSAPP', 'SMS'];
export const VOL = { lijnen: { orderBy: { volgorde: 'asc' } }, betalingen: { orderBy: { createdAt: 'asc' } } } satisfies Prisma.FeestbestellingInclude;
export type Vol = Prisma.FeestbestellingGetPayload<{ include: typeof VOL }>;
type Ticket = { id: string; datum: Date; totaal: number; betaalwijze: string | null; geannuleerd: boolean; hier: boolean };
const SLEUTEL_VERKOOP = 'feest:'; // kassaverkopen die hier ingeslagen werden
const VIA_NAAM: Record<string, string> = { MAIL: 'e-mail', MAILPROGRAMMA: 'het eigen mailprogramma', WHATSAPP: 'WhatsApp', SMS: 'sms', PAPIER: 'papier', TELEFOON: 'telefoon' };

const zonderAdressen = (s: string) => s.replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g, '[adres]');
const siteUrl = () => (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || 'https://kassa-5w5f.onrender.com').replace(/\/$/, '');

function tekst(w: unknown, naam: string, max: number): string | null {
  const s = String(w ?? '').trim();
  if (s.length > max) throw new BadRequestException(`${naam} is te lang.`);
  return s || null;
}
// Een melding waar het scherm iets mee kan doen: "toch doen" (kanForceren) of opnieuw laden.
const melding = (code: string, message: string, kanForceren: boolean) => new ConflictException({ statusCode: 409, code, message, kanForceren });

@Injectable()
export class FeestService {
  private readonly log = new Logger(FeestService.name);
  private readonly mailtNu = new Set<string>(); // één server: wat nu verstuurd wordt
  private readonly laatsteMail = new Map<string, { inhoud: string; op: number }>(); // tegen een dubbele klik

  constructor(private prisma: PrismaService, private mail: MailService, private sales: SalesService) {}

  // --- Instellingen ------------------------------------------------------------------------
  // db: binnen een transactie dezelfde verbinding gebruiken. Een tweede verbinding vragen terwijl
  // anderen op de vergrendelde dag wachten, kan de server laten vastlopen.
  async instellingen(db: Tx | PrismaService = this.prisma): Promise<Instellingen & { nieuw: boolean }> {
    const rij = await db.instelling.findUnique({ where: { sleutel: SLEUTEL } });
    const w = (rij ? JSON.parse(rij.waarde) : {}) as Partial<Instellingen>;
    return {
      naam: w.naam ?? 'Marché', adres: w.adres ?? '', plaats: w.plaats ?? 'Traiteurafdeling', telefoon: w.telefoon ?? '', email: w.email ?? '', iban: w.iban ?? '', houder: w.houder ?? '',
      slotMinuten: w.slotMinuten ?? 15, maxPerSlot: w.maxPerSlot ?? 6, wijzigDagen: w.wijzigDagen ?? 3,
      extras: w.extras ?? await this.standaardExtras(db), nieuw: !rij,
    };
  }

  // Zolang er nog niets bewaard is: de supplementen die al in de kassa staan.
  private async standaardExtras(db: Tx | PrismaService): Promise<FeestExtra[]> {
    const p = await db.product.findMany({ where: { actief: true, naam: { contains: 'Supplement', mode: 'insensitive' }, afdeling: { naam: AFDELING } }, select: { id: true, naam: true } });
    const vind = (woord: string) => p.find((x) => x.naam.toLowerCase().includes(woord))?.id ?? null;
    const uit: FeestExtra[] = [];
    const kaas = vind('kaasplank');
    if (kaas) uit.push({ id: 'kaas', productId: kaas, titel: 'een kaasplank als extra gang', perPersoon: true, groep: 'GANG', inMail: true, trefwoord: 'kaasplank' });
    const kreeft = vind('kreeft');
    if (kreeft) uit.push({ id: 'kreeft', productId: kreeft, titel: 'een halve kreeft als extra gang', perPersoon: true, groep: 'GANG', inMail: true, trefwoord: 'kreeft' });
    uit.push({ id: 'brood', productId: null, titel: 'vers brood bij je menu', perPersoon: false, groep: 'BROOD', inMail: true, trefwoord: 'brood' });
    uit.push({ id: 'wijn', productId: null, titel: 'een wijn die bij je gerechten past', perPersoon: false, groep: 'WIJN', inMail: true, trefwoord: 'wijn' });
    return uit;
  }

  async zetInstellingen(input: any): Promise<Instellingen> {
    const heel = (w: unknown, min: number, max: number, naam: string) => {
      const n = Number(w);
      if (!Number.isInteger(n) || n < min || n > max) throw new BadRequestException(`${naam}: geef een getal tussen ${min} en ${max}.`);
      return n;
    };
    const email = tekst(input?.email, 'Het mailadres', 200) ?? '';
    if (email && !EMAIL.test(email)) throw new BadRequestException('Geef een geldig mailadres.');
    // marche.eu (zonder accent) is van iemand anders: antwoorden van klanten zouden daar terechtkomen.
    if (/@marche\.eu$/i.test(email)) throw new BadRequestException('marche.eu zonder accent is niet van jullie: antwoorden van klanten zouden bij iemand anders toekomen. Gebruik marché.eu.');
    // Een scherm dat nog van voor deze uitbreiding open staat, stuurt geen rekeningnummer mee: behouden.
    const oud = input?.iban === undefined ? await this.instellingen() : null;
    const ruwIban = oud ? oud.iban : String(input.iban ?? '').trim();
    const iban = ruwIban ? leesIban(ruwIban) : '';
    if (iban === null) throw new BadRequestException('Het rekeningnummer klopt niet. Kijk het cijfer voor cijfer na.');
    const houder = oud ? oud.houder : tekst(input?.houder, 'De naam van de rekening', 70) ?? '';
    if (iban && !houder) throw new BadRequestException('Geef ook de naam waarop de rekening staat.');
    if (!SLOT_OPTIES.includes(Number(input?.slotMinuten))) throw new BadRequestException(`Een tijdslot duurt ${SLOT_OPTIES.join(', ')} minuten.`);
    if (!Array.isArray(input?.extras) || input.extras.length > 60) throw new BadRequestException('De lijst met extra’s klopt niet.');
    const extras: FeestExtra[] = input.extras.map((e: any, i: number) => {
      const titel = tekst(e?.titel, 'De tekst van een extra', 120);
      if (!titel) throw new BadRequestException('Geef elke extra een tekst.');
      return {
        id: tekst(e?.id, 'Id', 60) ?? `x${Date.now()}${i}`, productId: tekst(e?.productId, 'Artikel', 60), titel, perPersoon: e?.perPersoon === true,
        groep: GROEPEN.includes(e?.groep) ? e.groep : 'ANDERE', inMail: e?.inMail === true, trefwoord: tekst(e?.trefwoord, 'Trefwoord', 40),
      };
    });
    const nieuw: Instellingen = {
      naam: tekst(input?.naam, 'De naam', 80) ?? 'Marché', adres: tekst(input?.adres, 'Het adres', 200) ?? '', plaats: tekst(input?.plaats, 'De afhaalplaats', 120) ?? '',
      telefoon: tekst(input?.telefoon, 'Het telefoonnummer', 40) ?? '', email, iban, houder,
      slotMinuten: Number(input.slotMinuten), maxPerSlot: heel(input?.maxPerSlot, 1, 200, 'Maximum per tijdslot'), wijzigDagen: heel(input?.wijzigDagen, 0, 30, 'Dagen vooraf'), extras,
    };
    const waarde = JSON.stringify(nieuw);
    await this.prisma.instelling.upsert({ where: { sleutel: SLEUTEL }, create: { sleutel: SLEUTEL, waarde }, update: { waarde } });
    return nieuw;
  }

  mailStatus() { return { geconfigureerd: this.mail.geconfigureerd() }; }

  // --- Klantenblad ---------------------------------------------------------------------------
  // Per bestelling een blad voor de klant: tips om thuis op te warmen en te dresseren, en een
  // dankjewel. Op het blad komt enkel wat een beheerder bewaard heeft (tips); het scherm toont voor
  // de andere feestartikels een voorstel (klantenblad.ts), dat de chef eerst nakijkt.
  private async bladRij(): Promise<Klantenblad | null> {
    const rij = await this.prisma.instelling.findUnique({ where: { sleutel: SLEUTEL_BLAD } });
    return rij ? JSON.parse(rij.waarde) as Klantenblad : null;
  }

  async klantenblad() {
    const [blad, artikels] = await Promise.all([
      this.bladRij(),
      this.prisma.product.findMany({ where: { afdeling: { naam: AFDELING } }, select: { id: true, naam: true, actief: true, categorie: { select: { naam: true } } }, orderBy: { naam: 'asc' } }),
    ]);
    const tips = blad?.tips ?? {};
    return {
      bewaard: !!blad, op: blad?.op ?? null, door: blad?.door ?? null,
      dankwoord: blad?.dankwoord ?? STANDAARD_DANKWOORD, algemeen: blad?.algemeen ?? STANDAARD_ALGEMEEN,
      tips, // wat bewaard is: enkel dat komt op het blad
      artikels: artikels.map((a) => {
        const eigen = Object.prototype.hasOwnProperty.call(tips, a.id);
        return { id: a.id, naam: a.naam, actief: a.actief, categorie: a.categorie?.naam ?? 'Andere', tip: eigen ? tips[a.id] : STANDAARD_TIPS.get(naamSleutel(a.naam)) ?? '', voorstel: !eigen };
      }),
    };
  }

  async zetKlantenblad(input: any, door: Wie) {
    const lap = (w: unknown, naam: string, max: number) => {
      const s = vakTekst(w);
      if (s.length > max) throw new BadRequestException(`${naam} is te lang (hoogstens ${max} tekens).`);
      return s;
    };
    const dankwoord = lap(input?.dankwoord, 'Het dankwoord', 2500);
    const algemeen = lap(input?.algemeen, 'De algemene tips', 2500);
    const ruw = input?.tips;
    if (!ruw || typeof ruw !== 'object' || Array.isArray(ruw) || Object.keys(ruw).length > 1000) throw new BadRequestException('De lijst met tips klopt niet.');
    // Enkel feestartikels die bestaan; een tip voor iets anders valt weg.
    const ids = Object.keys(ruw).filter((id) => typeof id === 'string' && id.length <= 60);
    const echt = new Set((await this.prisma.product.findMany({ where: { id: { in: ids }, afdeling: { naam: AFDELING } }, select: { id: true } })).map((p) => p.id));
    const tips: Record<string, string> = {};
    for (const id of ids) if (echt.has(id)) tips[id] = lap(ruw[id], 'Een tip', 4000);
    // Intussen door iemand anders bewaard (op = wanneer het scherm de teksten laadde)? Eerst vragen.
    const nu = await this.bladRij();
    if (input?.forceer !== true && (nu?.op ?? null) !== (typeof input?.op === 'string' ? input.op : null)) {
      throw melding('KLANTENBLAD_GEWIJZIGD', `${nu?.door ?? 'Iemand anders'} bewaarde het klantenblad intussen. Toch jouw versie bewaren? Wat ${nu?.door ?? 'die persoon'} veranderde, gaat dan verloren.`, true);
    }
    const nieuw: Klantenblad = { dankwoord, algemeen, tips, op: new Date().toISOString(), door: door.naam };
    const waarde = JSON.stringify(nieuw);
    await this.prisma.instelling.upsert({ where: { sleutel: SLEUTEL_BLAD }, create: { sleutel: SLEUTEL_BLAD, waarde }, update: { waarde } });
    return this.klantenblad();
  }

  // --- Artikels om te kiezen ----------------------------------------------------------------
  async artikels(zoek?: string) {
    const z = String(zoek ?? '').trim().slice(0, 80);
    const inst = z ? null : await this.instellingen();
    const extraIds = inst ? inst.extras.map((e) => e.productId).filter((x): x is string => !!x) : [];
    const rijen = await this.prisma.product.findMany({
      where: { actief: true, isStatiegeld: false, ...(z ? { naam: { contains: z, mode: 'insensitive' } } : { OR: [{ afdeling: { naam: AFDELING } }, { id: { in: extraIds } }] }) },
      select: { id: true, naam: true, verkoopprijs: true, eenheid: true, fotoUrl: true, afdeling: { select: { naam: true } }, categorie: { select: { naam: true } } },
      orderBy: { naam: 'asc' }, take: z ? 40 : 300,
    });
    return rijen.map((p) => ({ id: p.id, naam: p.naam, prijs: Number(p.verkoopprijs), eenheid: String(p.eenheid), foto: p.fotoUrl, feest: p.afdeling?.naam === AFDELING, categorie: p.categorie?.naam ?? p.afdeling?.naam ?? 'Andere' }));
  }

  // --- Afhaaldagen en tijdslots --------------------------------------------------------------
  // Standaard: afhalen op open dagen, tijdens de openingsuren, en niet op dagen waarop afhalen in
  // de webshopkalender uit staat. Wat hier voor een dag ingesteld is, gaat voor.
  async dagen(van: string, aantal: number, db: Tx | PrismaService = this.prisma): Promise<Dag[]> {
    const tot = plusDagen(van, aantal - 1);
    const uren = await db.openingsuur.findMany();
    const web = await db.webshopdag.findMany({ where: { datum: { gte: van, lte: tot } } });
    const eigen = await db.feestdag.findMany({ where: { datum: { gte: van, lte: tot } } });
    const inst = await this.instellingen(db);
    const perWeekdag = new Map(uren.map((u) => [u.dag, u]));
    const perWeb = new Map(web.map((w) => [w.datum, w]));
    const perEigen = new Map(eigen.map((e) => [e.datum, e]));
    return Array.from({ length: aantal }, (_, i) => {
      const iso = plusDagen(van, i);
      const u = perWeekdag.get(weekdagVan(iso));
      const e = perEigen.get(iso);
      const winkelOpen = !!u && !u.gesloten;
      const open = e?.open ?? perWeb.get(iso)?.afhalen ?? winkelOpen;
      const begin = e?.van ?? (winkelOpen ? u?.van : null) ?? '09:00';
      const einde = e?.tot ?? (winkelOpen ? u?.tot : null) ?? '18:00';
      return { iso, open, van: open ? begin : null, tot: open ? einde : null, slotMinuten: e?.slotMinuten ?? inst.slotMinuten, maxPerSlot: e?.maxPerSlot ?? inst.maxPerSlot, aangepast: !!e };
    });
  }

  async dagenMetStand(van: unknown, aantal: unknown) {
    const start = isDatum(van) ? van : vandaag();
    const n = Math.min(Math.max(Math.floor(Number(aantal)) || 28, 1), 62);
    const dagen = await this.dagen(start, n);
    const best = await this.prisma.feestbestelling.findMany({ where: { status: { not: 'GEANNULEERD' }, afhaalDag: { gte: start, lte: plusDagen(start, n - 1) } }, select: { afhaalDag: true, afhaalTijd: true, personen: true } });
    return dagen.map((d) => {
      const v = best.filter((b) => b.afhaalDag === d.iso);
      const tijden = d.open && d.van && d.tot ? slotTijden(d.van, d.tot, d.slotMinuten) : [];
      const bezet = (t: string) => v.filter((b) => b.afhaalTijd === t).length;
      return {
        ...d, bestellingen: v.length, personen: v.reduce((s, b) => s + (b.personen ?? 0), 0), zonderUur: v.filter((b) => !b.afhaalTijd).length,
        slots: tijden.map((t) => ({ tijd: t, tot: plusMinuten(t, d.slotMinuten), bezet: bezet(t), max: d.maxPerSlot })),
        // Uren die (na een wijziging van de dag) buiten de tijdslots vallen.
        buitenSlots: [...new Set(v.map((b) => b.afhaalTijd).filter((t): t is string => !!t && !tijden.includes(t)))].sort().map((t) => ({ tijd: t, bezet: bezet(t) })),
      };
    });
  }

  async zetDag(datum: string, input: any) {
    if (!isDatum(datum)) throw new BadRequestException('Ongeldige datum.');
    if (datum < vandaag()) throw new BadRequestException('Een voorbije dag kan je niet meer aanpassen.');
    if (input?.standaard === true) {
      await this.prisma.feestdag.deleteMany({ where: { datum } });
      return { ok: true };
    }
    const open = input?.open !== false;
    const van = open ? String(input?.van ?? '') : null;
    const tot = open ? String(input?.tot ?? '') : null;
    if (open && (!TIJD.test(van as string) || !TIJD.test(tot as string) || (van as string) >= (tot as string))) throw new BadRequestException('Geef een geldig begin- en einduur.');
    const slotMinuten = Number(input?.slotMinuten);
    const maxPerSlot = Number(input?.maxPerSlot);
    if (open && !SLOT_OPTIES.includes(slotMinuten)) throw new BadRequestException(`Een tijdslot duurt ${SLOT_OPTIES.join(', ')} minuten.`);
    if (open && (!Number.isInteger(maxPerSlot) || maxPerSlot < 1 || maxPerSlot > 200)) throw new BadRequestException('Het maximum per tijdslot ligt tussen 1 en 200.');
    const best = await this.prisma.feestbestelling.findMany({ where: { afhaalDag: datum, status: { notIn: ['GEANNULEERD', 'AFGEHAALD'] } }, select: { nummer: true, naam: true, afhaalTijd: true }, orderBy: { volgnummer: 'asc' } });
    const tijden = open ? slotTijden(van as string, tot as string, slotMinuten) : [];
    const geraakt = best.filter((b) => !open || (b.afhaalTijd && !tijden.includes(b.afhaalTijd)));
    if (geraakt.length && input?.forceer !== true) {
      throw melding('DAG_HEEFT_BESTELLINGEN', `${geraakt.length === 1 ? 'Eén bestelling valt' : `${geraakt.length} bestellingen vallen`} dan buiten de afhaaluren: ${geraakt.slice(0, 12).map((b) => `${b.nummer} ${b.naam}${b.afhaalTijd ? ` (${b.afhaalTijd})` : ''}`).join(', ')}${geraakt.length > 12 ? ', …' : ''}. Ze blijven staan tot je ze verplaatst.`, true);
    }
    const data = open ? { open: true, van, tot, slotMinuten, maxPerSlot } : { open: false, van: null, tot: null, slotMinuten: null, maxPerSlot: null };
    await this.prisma.feestdag.upsert({ where: { datum }, create: { datum, ...data }, update: data });
    return { ok: true };
  }

  // Dag en uur nakijken, binnen een transactie die de dag vergrendelt: twee toestellen tegelijk
  // kunnen een slot zo nooit overvol maken. Een beheerder mag bewust afwijken (forceer).
  async controleerSlot(tx: Tx, id: string | null, dag: string | null, tijd: string | null, forceer: boolean, wie: Wie) {
    if (!dag) { if (tijd) throw new BadRequestException('Kies eerst een afhaaldag.'); return; }
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7312, hashtext(${dag}))`;
    const admin = isAdminRol(wie.rol);
    const mag = forceer && admin;
    const [d] = await this.dagen(dag, 1, tx);
    if (!d.open) {
      if (mag) return;
      throw melding('DAG_DICHT', `Op ${dagLang(dag)} kan je niet afhalen: die dag staat dicht.${admin ? '' : ' Een beheerder kan de dag openzetten.'}`, admin);
    }
    if (!tijd) return;
    if (!slotTijden(d.van as string, d.tot as string, d.slotMinuten).includes(tijd)) {
      if (mag) return;
      throw melding('SLOT_BUITEN', `${tijd} is geen tijdslot op ${dagLang(dag)} (open van ${d.van} tot ${d.tot}).`, admin);
    }
    const bezet = await tx.feestbestelling.count({ where: { afhaalDag: dag, afhaalTijd: tijd, status: { not: 'GEANNULEERD' }, ...(id ? { id: { not: id } } : {}) } });
    if (bezet >= d.maxPerSlot && !mag) {
      throw melding('SLOT_VOL', `Het tijdslot van ${tijd} op ${dagLang(dag)} is vol (${bezet} van ${d.maxPerSlot}).${admin ? '' : ' Kies een ander uur; enkel een beheerder kan er nog een bij zetten.'}`, admin);
    }
  }

  // De uren die een klant zelf nog kan kiezen. Wat vol is, staat er niet bij. Ligt de dag vast, dan
  // enkel die dag (kiezen kan tot de dag ervoor); anders elke open dag, zo ver vooruit dat de keuken
  // het nog op tijd weet.
  async vrijeMomenten(afhaalDag: string | null): Promise<{ iso: string; uren: { tijd: string; tot: string }[] }[]> {
    const nu = vandaag();
    if (afhaalDag && afhaalDag <= nu) return [];
    const vooruit = afhaalDag ? 0 : Math.max(1, (await this.instellingen()).wijzigDagen);
    const dagen = await this.dagenMetStand(afhaalDag ?? plusDagen(nu, vooruit), afhaalDag ? 1 : Math.max(1, KEUZE_DAGEN - vooruit));
    return dagen.map((d) => ({ iso: d.iso, uren: d.slots.filter((s) => s.bezet < s.max).map((s) => ({ tijd: s.tijd, tot: s.tot })) })).filter((d) => d.uren.length);
  }

  async verdeelVoorstel(dag: string) {
    if (!isDatum(dag)) throw new BadRequestException('Ongeldige datum.');
    const [d] = await this.dagen(dag, 1);
    if (!d.open) throw new BadRequestException(`${dagLang(dag)} staat dicht.`);
    const best = await this.prisma.feestbestelling.findMany({ where: { afhaalDag: dag, status: { not: 'GEANNULEERD' } }, select: { id: true, nummer: true, naam: true, afhaalTijd: true, status: true, keuzeGevraagdOp: true }, orderBy: { volgnummer: 'asc' } });
    const bezet = new Map<string, number>();
    for (const b of best) if (b.afhaalTijd) bezet.set(b.afhaalTijd, (bezet.get(b.afhaalTijd) ?? 0) + 1);
    const tijden = slotTijden(d.van as string, d.tot as string, d.slotMinuten).filter((t) => dag > vandaag() || (dag === vandaag() && t > uurNu()));
    const zonder = best.filter((b) => !b.afhaalTijd && b.status !== 'AFGEHAALD');
    const gekozen = verdeel(tijden, bezet, d.maxPerSlot, zonder.length);
    return zonder.map((b, i) => ({ id: b.id, nummer: b.nummer, naam: b.naam, tijd: gekozen[i], klantKiest: !!b.keuzeGevraagdOp }));
  }

  async verdeelToepassen(dag: string, toewijzen: unknown, wie: Wie) {
    if (!isDatum(dag) || !Array.isArray(toewijzen)) throw new BadRequestException('Niets om toe te passen.');
    let gedaan = 0;
    const niet: string[] = [];
    for (const t of toewijzen.slice(0, 500) as { id: string; tijd: string }[]) {
      if (!t?.id || !TIJD.test(String(t.tijd))) continue;
      try {
        await this.prisma.$transaction(async (tx) => {
          await this.controleerSlot(tx, t.id, dag, t.tijd, false, wie);
          const r = await tx.feestbestelling.updateMany({ where: { id: String(t.id), afhaalDag: dag, afhaalTijd: null, status: { notIn: ['GEANNULEERD', 'AFGEHAALD'] } }, data: { afhaalTijd: t.tijd, versie: { increment: 1 }, gewijzigdDoor: wie.naam } });
          if (!r.count) throw new ConflictException('intussen gewijzigd');
          await this.schrijf(tx, t.id, wie, `Tijdslot ${t.tijd} gekregen bij het verdelen`);
        });
        gedaan++;
      } catch (e) {
        const b = await this.prisma.feestbestelling.findUnique({ where: { id: String(t.id) }, select: { nummer: true } });
        niet.push(`${b?.nummer ?? '?'}: ${e instanceof Error ? e.message : 'niet gelukt'}`);
      }
    }
    return { gedaan, niet };
  }

  // --- Bestellingen ---------------------------------------------------------------------------
  schrijf(tx: Tx | PrismaService, bestellingId: string, wie: Wie, t: string) {
    return tx.feestlog.create({ data: { bestellingId, door: wie.naam, tekst: t.slice(0, 1000) } });
  }

  async ticketsVan(ids: (string | null)[], db: Tx | PrismaService = this.prisma): Promise<Map<string, Ticket>> {
    const uniek = [...new Set(ids.filter((x): x is string => !!x))];
    if (!uniek.length) return new Map();
    const r = await db.verkoop.findMany({ where: { id: { in: uniek } }, select: { id: true, datum: true, totaal: true, betaalwijze: true, geannuleerd: true, idempotencyKey: true } });
    return new Map(r.map((v) => [v.id, { id: v.id, datum: v.datum, totaal: Number(v.totaal), betaalwijze: v.betaalwijze ? String(v.betaalwijze) : null, geannuleerd: v.geannuleerd, hier: !!v.idempotencyKey?.startsWith(SLEUTEL_VERKOOP) }]));
  }

  naarBuiten(b: Vol, tickets: Map<string, Ticket>) {
    const lijnen = b.lijnen.map((l) => ({ id: l.id, productId: l.productId, naam: l.naam, aantal: Number(l.aantal), eenheid: l.eenheid, prijs: Number(l.prijs), totaal: lijnCent(Number(l.prijs), Number(l.aantal), l.eenheid) / 100, isExtra: l.isExtra, geschat: l.geschat }));
    // Een betaling op een ticket dat in de kassa geannuleerd of verwijderd werd, telt niet meer.
    const betalingen = b.betalingen.map((p) => {
      const t = p.verkoopId ? tickets.get(p.verkoopId) : undefined;
      const probleem = p.verkoopId && !t ? 'Het kassaticket is verwijderd' : t?.geannuleerd ? 'Het kassaticket is geannuleerd' : null;
      return { id: p.id, bedrag: Number(p.bedrag), datum: p.datum, wijze: p.wijze, inKassa: p.inKassa, verkoopId: p.verkoopId, ticket: t ? { datum: t.datum, totaal: t.totaal, betaalwijze: t.betaalwijze, hier: t.hier } : null, notitie: p.notitie, door: p.door, probleem };
    });
    const totaalCent = lijnen.reduce((s, l) => s + cent(l.totaal), 0);
    const betaaldCent = betalingen.filter((p) => !p.probleem).reduce((s, p) => s + cent(p.bedrag), 0);
    const { saldo, betaalstatus } = saldoVan(totaalCent, betaaldCent, b.status === 'GEANNULEERD');
    return {
      id: b.id, nummer: b.nummer, naam: b.naam, telefoon: b.telefoon, email: b.email, personen: b.personen, allergieen: b.allergieen, opmerking: b.opmerking,
      origineel: b.origineel, herkomst: b.herkomst, afhaalDag: b.afhaalDag, afhaalTijd: b.afhaalTijd, status: b.status, versie: b.versie,
      bevestigdOp: b.bevestigdOp, bevestigdVia: b.bevestigdVia, bevestigingVerouderd: !!b.bevestigdOp && b.bevestigdInhoud !== inhoudVan(b), mailFout: b.mailFout,
      keuzeGevraagdOp: b.keuzeGevraagdOp, keuzeGevraagdVia: b.keuzeGevraagdVia, betaalVraag: b.betaalVraag, betaalGevraagdOp: b.betaalGevraagdOp,
      afgehaaldOp: b.afgehaaldOp, aangemaaktDoor: b.aangemaaktDoor, gewijzigdDoor: b.gewijzigdDoor, createdAt: b.createdAt, updatedAt: b.updatedAt,
      lijnen, betalingen, totaal: totaalCent / 100, betaald: betaaldCent / 100, saldo, betaalstatus, geschat: lijnen.some((l) => l.geschat),
      // Betaald, maar het ticket is niet aangeduid: nog na te kijken.
      ticketZoeken: betalingen.some((p) => p.inKassa && !p.verkoopId), nietInKassa: betalingen.some((p) => !p.inKassa),
    };
  }

  async lijst() {
    const rijen = await this.prisma.feestbestelling.findMany({ include: VOL, orderBy: { volgnummer: 'asc' } });
    const tickets = await this.ticketsVan(rijen.flatMap((b) => b.betalingen.map((p) => p.verkoopId)));
    const buiten = rijen.map((b) => this.naarBuiten(b, tickets));
    const ruimte = await this.mcRuimte(buiten);
    return buiten.map((b) => ({ ...b, mcRuimte: (ruimte.get(b.id) ?? 0) / 100 }));
  }

  // Hoeveel cent er nog met maaltijdcheques kan: de voeding op de bestelling, min wat er al mee
  // betaald is. Met een kassaticket telt wat daar in de kassa staat (hoogstens het deel van deze
  // bestelling, er kan nog iets anders op staan), zonder ticket telt wat er genoteerd is.
  private async mcRuimte(rijen: ReturnType<FeestService['naarBuiten']>[], db: Tx | PrismaService = this.prisma): Promise<Map<string, number>> {
    const uniek = (x: (string | null)[]) => [...new Set(x.filter((y): y is string => !!y))];
    const producten = await db.product.findMany({
      where: { id: { in: uniek(rijen.flatMap((r) => r.lijnen.map((l) => l.productId))) } },
      select: { id: true, isStatiegeld: true, isAlcohol: true, interneCode: true, maaltijdcheque: true, btwTarief: { select: { percentage: true } }, afdeling: true, categorie: { select: { afdeling: true } } },
    });
    const telt = new Set(producten.filter((p) => mcReden(p, p.afdeling ?? p.categorie?.afdeling) === null).map((p) => p.id));
    const delen = await db.betaling.findMany({ where: { betaalwijze: 'MAALTIJDCHEQUE', verkoopId: { in: uniek(rijen.flatMap((r) => r.betalingen.map((p) => p.verkoopId))) }, verkoop: { geannuleerd: false } }, select: { verkoopId: true, bedrag: true } });
    return new Map(rijen.map((r) => {
      const voeding = r.lijnen.filter((l) => l.productId && telt.has(l.productId)).reduce((s, l) => s + cent(l.totaal), 0);
      const geldig = r.betalingen.filter((p) => !p.probleem);
      const perTicket = new Map<string, number>();
      for (const p of geldig) if (p.verkoopId) perTicket.set(p.verkoopId, (perTicket.get(p.verkoopId) ?? 0) + cent(p.bedrag));
      const al = geldig.filter((p) => !p.verkoopId && p.wijze === 'MAALTIJDCHEQUE').reduce((s, p) => s + cent(p.bedrag), 0)
        + delen.reduce((s, d) => s + Math.max(0, Math.min(cent(Number(d.bedrag)), perTicket.get(d.verkoopId) ?? 0)), 0);
      return [r.id, r.status === 'GEANNULEERD' ? 0 : Math.max(0, voeding - al)];
    }));
  }

  private async vol(id: string): Promise<Vol> {
    const b = await this.prisma.feestbestelling.findUnique({ where: { id: String(id) }, include: VOL });
    if (!b) throw new NotFoundException('Bestelling niet gevonden.');
    return b;
  }

  async een(id: string) {
    const b = await this.vol(id);
    const [tickets, logboek, inhoud] = await Promise.all([
      this.ticketsVan(b.betalingen.map((p) => p.verkoopId)),
      this.prisma.feestlog.findMany({ where: { bestellingId: b.id }, orderBy: { moment: 'desc' }, take: 100 }),
      this.verpakking(b.lijnen.map((l) => l.productId)),
    ]);
    const buiten = this.naarBuiten(b, tickets);
    return { ...buiten, mcRuimte: ((await this.mcRuimte([buiten])).get(b.id) ?? 0) / 100, logboek: logboek.map((l) => ({ moment: l.moment, door: l.door, tekst: l.tekst })), inhoud };
  }

  // Wat er in de verpakking zit, per artikel (productId), voor de bon en de lijsten: de omschrijving
  // zonder de prijsregels (bonInhoud). Enkel bij de feestartikels: een fles wijn erbij spreekt voor
  // zich. Zonder ids: alle feestartikels.
  private async verpakking(ids?: (string | null)[]): Promise<Record<string, string[]>> {
    const uniek = ids && [...new Set(ids.filter((x): x is string => !!x))];
    if (uniek && !uniek.length) return {};
    const artikels = await this.prisma.product.findMany({ where: { ...(uniek ? { id: { in: uniek } } : {}), afdeling: { naam: AFDELING } }, select: { id: true, omschrijving: true } });
    const uit: Record<string, string[]> = {};
    for (const a of artikels) { const regels = bonInhoud(a.omschrijving); if (regels.length) uit[a.id] = regels; }
    return uit;
  }
  inhoud() { return this.verpakking(); }

  private leesInvoer(input: any) {
    const naam = tekst(input?.naam, 'De naam', 120);
    if (!naam) throw new BadRequestException('Geef de naam van de klant.');
    const telefoon = tekst(input?.telefoon, 'Het telefoonnummer', 40);
    const email = tekst(input?.email, 'Het e-mailadres', 200);
    if (!telefoon && !email) throw new BadRequestException('Geef een telefoonnummer of een e-mailadres.');
    if (email && !EMAIL.test(email)) throw new BadRequestException('Dat e-mailadres klopt niet.');
    const personen = input?.personen === null || input?.personen === undefined || input?.personen === '' ? null : Number(input.personen);
    if (personen !== null && (!Number.isInteger(personen) || personen < 1 || personen > 999)) throw new BadRequestException('Het aantal personen klopt niet.');
    const afhaalDag = input?.afhaalDag ? String(input.afhaalDag) : null;
    if (afhaalDag && !isDatum(afhaalDag)) throw new BadRequestException('De afhaaldag klopt niet.');
    const afhaalTijd = input?.afhaalTijd ? String(input.afhaalTijd) : null;
    if (afhaalTijd && !TIJD.test(afhaalTijd)) throw new BadRequestException('Het afhaaluur klopt niet.');
    if (!Array.isArray(input?.lijnen) || !input.lijnen.length) throw new BadRequestException('Voeg minstens één artikel toe.');
    if (input.lijnen.length > 80) throw new BadRequestException('Te veel lijnen in één bestelling.');
    const lijnen = input.lijnen.map((l: any, i: number) => {
      const n = tekst(l?.naam, 'De naam van een artikel', 200);
      if (!n) throw new BadRequestException('Elk artikel heeft een naam nodig.');
      const eenheid = l?.eenheid === 'KG' ? 'KG' : 'STUK';
      const aantal = Math.round(Number(l?.aantal) * 1000) / 1000;
      if (!(aantal > 0) || aantal > 9999) throw new BadRequestException(`Het aantal van "${n}" klopt niet.`);
      const prijs = l?.prijs === '' || l?.prijs === null || l?.prijs === undefined ? NaN : Math.round(Number(l.prijs) * 100) / 100;
      if (!(prijs >= 0) || prijs > 99999) throw new BadRequestException(`De prijs van "${n}" klopt niet.`);
      return { productId: tekst(l?.productId, 'Artikel', 60), naam: n, aantal: new Prisma.Decimal(aantal), eenheid, prijs: new Prisma.Decimal(prijs), isExtra: l?.isExtra === true, geschat: eenheid === 'KG' && l?.geschat === true, volgorde: i };
    });
    return {
      velden: {
        naam, telefoon, email, personen, allergieen: tekst(input?.allergieen, 'Allergieën', 1000), opmerking: tekst(input?.opmerking, 'De opmerking', 2000),
        origineel: tekst(input?.origineel, 'Het originele bericht', 10000), herkomst: HERKOMSTEN.includes(input?.herkomst) ? String(input.herkomst) : 'PAPIER', afhaalDag, afhaalTijd,
      },
      lijnen,
    };
  }

  async maak(input: any, wie: Wie) {
    const { velden, lijnen } = this.leesInvoer(input);
    const sleutel = tekst(input?.sleutel, 'Sleutel', 80);
    if (sleutel) {
      const al = await this.prisma.feestbestelling.findUnique({ where: { sleutel }, select: { id: true } });
      if (al) return this.een(al.id);
    }
    const ruwBedrag = String(input?.betaling?.bedrag ?? '').trim();
    const totaal = lijnen.reduce((s: number, l: { prijs: Prisma.Decimal; aantal: Prisma.Decimal; eenheid: string }) => s + lijnCent(Number(l.prijs), Number(l.aantal), l.eenheid), 0) / 100;
    const betaling = ruwBedrag && ruwBedrag !== '0' ? await this.leesBetaling(input.betaling, totaal, wie) : null;
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        await this.controleerSlot(tx, null, velden.afhaalDag, velden.afhaalTijd, input?.forceer === true, wie);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(7313, 1)`; // ordernummers een voor een
        const hoogste = await tx.feestbestelling.aggregate({ _max: { volgnummer: true } });
        const volgnummer = (hoogste._max.volgnummer ?? 0) + 1;
        const b = await tx.feestbestelling.create({
          data: { ...velden, betaalVraag: input?.betaalVraag === true, volgnummer, nummer: `F-${String(volgnummer).padStart(3, '0')}`, sleutel, aangemaaktDoor: wie.naam, gewijzigdDoor: wie.naam, lijnen: { create: lijnen }, ...(betaling ? { betalingen: { create: [betaling] } } : {}) },
        });
        await this.schrijf(tx, b.id, wie, `Bestelling ingegeven${betaling ? `, ${euro(Number(betaling.bedrag))} betaald` : ''}`);
        return b.id;
      });
      return this.een(id);
    } catch (e) {
      // Dubbele klik: de eerste aanvraag heeft de bestelling al gemaakt.
      if (sleutel && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const al = await this.prisma.feestbestelling.findUnique({ where: { sleutel }, select: { id: true } });
        if (al) return this.een(al.id);
      }
      throw e;
    }
  }

  async wijzig(id: string, input: any, wie: Wie) {
    const oud = await this.vol(id);
    if (oud.status === 'GEANNULEERD') throw new BadRequestException('Deze bestelling is geannuleerd. Heropen ze eerst.');
    const { velden, lijnen } = this.leesInvoer(input);
    const versie = Number(input?.versie);
    if (!Number.isInteger(versie)) throw new BadRequestException('Laad de bestelling opnieuw.');
    await this.prisma.$transaction(async (tx) => {
      if (velden.afhaalDag !== oud.afhaalDag || velden.afhaalTijd !== oud.afhaalTijd) await this.controleerSlot(tx, id, velden.afhaalDag, velden.afhaalTijd, input?.forceer === true, wie);
      const r = await tx.feestbestelling.updateMany({ where: { id, versie }, data: { ...velden, versie: { increment: 1 }, gewijzigdDoor: wie.naam } });
      if (!r.count) throw melding('INTUSSEN_GEWIJZIGD', 'Iemand anders wijzigde deze bestelling intussen. Open ze opnieuw en pas ze dan aan.', false);
      await tx.feestlijn.deleteMany({ where: { bestellingId: id } });
      await tx.feestlijn.createMany({ data: lijnen.map((l: object) => ({ ...l, bestellingId: id })) as Prisma.FeestlijnCreateManyInput[] });
      await this.schrijf(tx, id, wie, this.verschil(oud, velden, lijnen));
    });
    return this.een(id);
  }

  // Leesbaar voor het logboek: wat er precies veranderde.
  private verschil(oud: Vol, nieuw: Record<string, unknown>, lijnen: { naam: string; aantal: Prisma.Decimal; prijs: Prisma.Decimal }[]): string {
    const namen: Record<string, string> = { naam: 'naam', telefoon: 'telefoon', email: 'e-mail', personen: 'personen', allergieen: 'allergieën', opmerking: 'opmerking', origineel: 'origineel bericht', herkomst: 'herkomst', afhaalDag: 'afhaaldag', afhaalTijd: 'uur' };
    const o = oud as unknown as Record<string, unknown>;
    const uit = Object.keys(namen).filter((k) => (o[k] ?? null) !== (nieuw[k] ?? null))
      .map((k) => (['origineel', 'opmerking'].includes(k) ? namen[k] : `${namen[k]}: ${o[k] ?? 'leeg'} → ${nieuw[k] ?? 'leeg'}`));
    const t = (l: { naam: string; aantal: unknown; prijs: unknown }) => `${getal(Number(l.aantal))} × ${l.naam} (${euro(Number(l.prijs))})`;
    const a = oud.lijnen.map(t), b = lijnen.map(t);
    const weg = a.filter((x) => !b.includes(x)), bij = b.filter((x) => !a.includes(x));
    if (weg.length) uit.push(`weg: ${weg.join(', ')}`);
    if (bij.length) uit.push(`erbij: ${bij.join(', ')}`);
    return uit.length ? `Aangepast: ${uit.join(' · ')}` : 'Bewaard zonder wijzigingen';
  }

  // Extra bijverkopen met één tik: op een bestaande lijn met dezelfde prijs, of als nieuwe lijn.
  async extra(id: string, input: any, wie: Wie) {
    const b = await this.vol(id);
    if (['GEANNULEERD', 'AFGEHAALD'].includes(b.status)) throw new BadRequestException(`Deze bestelling is ${b.status === 'AFGEHAALD' ? 'al afgehaald' : 'geannuleerd'}.`);
    const p = await this.prisma.product.findUnique({ where: { id: String(input?.productId ?? '') }, select: { id: true, naam: true, verkoopprijs: true, eenheid: true } });
    if (!p) throw new NotFoundException('Artikel niet gevonden.');
    const aantal = Math.round(Number(input?.aantal) * 1000) / 1000;
    if (!(aantal > 0) || aantal > 999) throw new BadRequestException('Het aantal klopt niet.');
    await this.prisma.$transaction(async (tx) => {
      await tx.feestbestelling.update({ where: { id }, data: { versie: { increment: 1 }, gewijzigdDoor: wie.naam } }); // vergrendelt de bestelling
      const al = await tx.feestlijn.findFirst({ where: { bestellingId: id, productId: p.id, prijs: p.verkoopprijs, isExtra: true } });
      if (al) await tx.feestlijn.update({ where: { id: al.id }, data: { aantal: { increment: aantal } } });
      else await tx.feestlijn.create({ data: { bestellingId: id, productId: p.id, naam: p.naam, aantal, eenheid: String(p.eenheid), prijs: p.verkoopprijs, isExtra: true, geschat: String(p.eenheid) === 'KG', volgorde: 1000 + b.lijnen.length } });
      await this.schrijf(tx, id, wie, `Extra verkocht: ${getal(aantal)} × ${p.naam} (${euro(Number(p.verkoopprijs))})`);
    });
    return this.een(id);
  }

  async zetStatus(id: string, input: any, wie: Wie) {
    const b = await this.vol(id);
    const status = String(input?.status ?? '');
    const buiten = this.naarBuiten(b, await this.ticketsVan(b.betalingen.map((p) => p.verkoopId)));
    if (status === 'HEROPEN') {
      const naar = b.bevestigdOp ? 'BEVESTIGD' : 'NIEUW';
      await this.prisma.$transaction(async (tx) => {
        // De plaats van een geannuleerde bestelling kan intussen ingenomen zijn.
        if (b.status === 'GEANNULEERD') await this.controleerSlot(tx, id, b.afhaalDag, b.afhaalTijd, input?.forceer === true, wie);
        await tx.feestbestelling.update({ where: { id }, data: { status: naar, afgehaaldOp: null, versie: { increment: 1 }, gewijzigdDoor: wie.naam } });
        await this.schrijf(tx, id, wie, 'Heropend');
      });
      return this.een(id);
    }
    if (!['KLAAR', 'AFGEHAALD', 'GEANNULEERD'].includes(status) || !(STATUSSEN as readonly string[]).includes(status)) throw new BadRequestException('Onbekende status.');
    if (b.status === 'GEANNULEERD') throw new BadRequestException('Deze bestelling is geannuleerd. Heropen ze eerst.');
    if (status === b.status) return this.een(id);
    if (status === 'AFGEHAALD' && buiten.saldo > 0 && input?.forceer !== true) throw melding('SALDO_OPEN', `Er staat nog ${euro(buiten.saldo)} open. Toch als afgehaald aanduiden?`, true);
    if (status === 'GEANNULEERD' && buiten.betaald > 0 && input?.forceer !== true) throw melding('AL_BETAALD', `Deze klant betaalde al ${euro(buiten.betaald)}. Annuleer je, betaal dat dan daarna terug bij "Betaald en saldo".`, true);
    await this.prisma.$transaction(async (tx) => {
      await tx.feestbestelling.update({ where: { id }, data: { status, afgehaaldOp: status === 'AFGEHAALD' ? new Date() : null, versie: { increment: 1 }, gewijzigdDoor: wie.naam } });
      const uitleg: Record<string, string> = { KLAAR: 'Klaargezet', AFGEHAALD: `Afgehaald${buiten.saldo > 0 ? ` met ${euro(buiten.saldo)} open` : ''}`, GEANNULEERD: 'Geannuleerd' };
      await this.schrijf(tx, id, wie, uitleg[status]);
    });
    return this.een(id);
  }

  // --- Innen: voorschot, saldo of terugbetaling als echte kassaverkoop -----------------------------
  // Alles in één transactie en met de bestelling vergrendeld: de verkoop en de betaling hier
  // bestaan samen of geen van beide, en twee toestellen kunnen hetzelfde saldo niet dubbel innen.
  async innen(id: string, input: any, wie: Wie) {
    const sleutel = tekst(input?.sleutel, 'Sleutel', 80);
    if (!sleutel) throw new BadRequestException('Laad het scherm opnieuw.');
    const idempotencyKey = `${SLEUTEL_VERKOOP}${sleutel}`;
    const verkoopId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Feestbestelling" WHERE id = ${String(id)} FOR UPDATE`;
      const b = await tx.feestbestelling.findUnique({ where: { id: String(id) }, include: VOL });
      if (!b) throw new NotFoundException('Bestelling niet gevonden.');
      // Dubbele klik, of opnieuw geprobeerd nadat het antwoord verloren ging: hetzelfde ticket terug.
      const al = await tx.verkoop.findUnique({ where: { idempotencyKey }, select: { id: true } });
      if (al) {
        if (!b.betalingen.some((p) => p.verkoopId === al.id)) throw new BadRequestException('Laad het scherm opnieuw.');
        return al.id;
      }
      const tickets = await this.ticketsVan(b.betalingen.map((p) => p.verkoopId), tx);
      const nu = this.naarBuiten(b, tickets);
      const telt = nu.betalingen.filter((p) => !p.probleem);
      const los = telt.filter((p) => !p.inKassa);

      // Wat wordt er geïnd: een bedrag van nu, of een genoteerde betaling die nog in de kassa moet.
      const noteerde = input?.betalingId ? los.find((p) => p.id === input.betalingId) : undefined;
      if (input?.betalingId && !noteerde) throw melding('INTUSSEN_GEWIJZIGD', 'Die betaling is intussen al ingeslagen of gewist. Open de bestelling opnieuw.', false);
      const bedrag = noteerde ? cent(noteerde.bedrag) : cent(Number(String(input?.bedrag ?? '').replace(',', '.')));
      if (!Number.isFinite(bedrag) || bedrag === 0) throw new BadRequestException('Geef een geldig bedrag.');
      const saldo = cent(nu.saldo);
      if (!noteerde) {
        if (cent(Number(input?.saldo)) !== saldo) throw melding('INTUSSEN_GEWIJZIGD', `Het saldo van ${b.nummer} is intussen ${euro(saldo / 100)}. Er is niets ingeslagen. Open de bestelling opnieuw en kijk na.`, false);
        if (bedrag > 0 && bedrag > saldo) throw new BadRequestException(`${euro(bedrag / 100)} is meer dan wat nog open staat (${euro(Math.max(saldo, 0) / 100)}).`);
        if (bedrag < 0 && bedrag < Math.min(saldo, 0)) throw new BadRequestException(`Je kan hooguit ${euro(Math.max(-saldo, 0) / 100)} terugbetalen. Pas eerst de bestelling aan.`);
      }

      const betalingen = this.leesWijzen(input, bedrag);
      // Maaltijdcheques dienen enkel voor voeding. Een betaling die al genoteerd stond, is al gebeurd.
      const metCheques = betalingen.filter((p) => p.betaalwijze === 'MAALTIJDCHEQUE').reduce((s, p) => s + p.cent, 0);
      if (metCheques > 0 && !noteerde) {
        const kan = (await this.mcRuimte([nu], tx)).get(b.id) ?? 0;
        if (metCheques > kan) throw new BadRequestException(kan > 0 ? `Met maaltijdcheques kan hier nog hooguit ${euro(kan / 100)}: enkel voeding telt mee.` : 'Hier kan niets (meer) met maaltijdcheques betaald worden: enkel voeding telt mee.');
      }
      const { lijnen, afrekening } = await this.kassaLijnen(tx, b, nu, telt.filter((p) => p.inKassa), tickets, bedrag);
      // Alles wat eerst nagekeken moet worden in één vraag: na "toch doen" komt er niets meer achter.
      if (input?.forceer !== true) {
        const nakijken: string[] = [];
        if (bedrag > 0) {
          const ticket = await this.zelfdeTicket(tx, bedrag);
          if (ticket) nakijken.push(`In de kassa staat al een ticket van ${euro(bedrag / 100)} van ${dagLang(kassadag(ticket.datum))} (${ticket.artikels}) dat bij geen enkele bestelling hoort. Is het van deze klant, kies dan Nee en noteer die betaling met dat kassaticket. Anders telt de omzet dubbel.`);
        }
        if (!noteerde && bedrag === saldo && los.length) nakijken.push(`Van deze klant staat nog ${euro(los.reduce((s, p) => s + cent(p.bedrag), 0) / 100)} genoteerd dat niet in de kassa staat: sla dat ook nog in.`);
        if (afrekening && nu.geschat && b.status !== 'GEANNULEERD') nakijken.push('Het gewicht van een artikel is nog bij benadering. Vul het juiste gewicht in via Wijzigen.');
        if (nakijken.length) throw melding('NAKIJKEN', `${nakijken.join(' ')} Toch ${euro(Math.abs(bedrag) / 100)} ${bedrag < 0 ? 'terugbetalen' : 'inslaan'}?`, true);
      }

      const onderneming = await tx.onderneming.findFirst({ where: { isImporteur: false }, select: { id: true } });
      const locatie = await tx.stockLocatie.findFirst({ where: { type: 'WINKEL', actief: true }, select: { id: true } });
      if (!onderneming || !locatie) throw new NotFoundException('Geen actieve winkel gevonden in de kassa.');
      const producten = new Map((await tx.product.findMany({ where: { id: { in: [...new Set(lijnen.map((l) => l.productId))] } }, select: { id: true, inkoopprijs: true, vrijePrijs: true, isStatiegeld: true } })).map((p) => [p.id, p]));
      const v = await tx.verkoop.create({
        data: {
          ondernemingId: onderneming.id, locatieId: locatie.id, gebruikerId: wie.id ?? null, kanaal: 'KASSA', betaalwijze: betalingen[0].betaalwijze, totaal: new Prisma.Decimal(bedrag / 100),
          idempotencyKey, bestelnummer: b.nummer, bestelNaam: `${b.nummer} ${b.naam}`,
          lijnen: { create: lijnen.map((l) => ({ productId: l.productId, aantal: new Prisma.Decimal(l.aantal), eenheidsprijs: new Prisma.Decimal(l.prijsCent / 100), lijnTotaal: new Prisma.Decimal(l.totaalCent / 100), inkoopprijs: producten.get(l.productId)?.inkoopprijs ?? null, btwPercentage: new Prisma.Decimal(l.pct), btwBedrag: new Prisma.Decimal(btwCent(l.totaalCent, l.pct) / 100) })) },
          betalingen: { create: betalingen.map((p) => ({ betaalwijze: p.betaalwijze, bedrag: new Prisma.Decimal(p.cent / 100) })) },
        },
        select: { id: true },
      });
      // Voorraad, zoals bij elke kassaverkoop: een vrij bedrag (het voorschot) heeft er geen.
      for (const l of lijnen) {
        const p = producten.get(l.productId);
        if (!p || p.vrijePrijs || p.isStatiegeld) continue;
        await tx.voorraad.upsert({ where: { productId_locatieId: { productId: l.productId, locatieId: locatie.id } }, create: { productId: l.productId, locatieId: locatie.id, aantal: new Prisma.Decimal(-l.aantal) }, update: { aantal: { decrement: l.aantal } } });
      }
      const wijze = String(betalingen[0].betaalwijze);
      if (noteerde) await tx.feestbetaling.update({ where: { id: noteerde.id }, data: { verkoopId: v.id, inKassa: true, wijze } });
      else await tx.feestbetaling.create({ data: { bestellingId: b.id, sleutel, bedrag: new Prisma.Decimal(bedrag / 100), datum: vandaag(), wijze, inKassa: true, verkoopId: v.id, door: wie.naam } });
      await this.schrijf(tx, b.id, wie, `${bedrag < 0 ? 'Terugbetaald' : afrekening ? 'Afgerekend' : 'Voorschot'} in de kassa: ${euro(Math.abs(bedrag) / 100)} (${betalingen.map((p) => betaalNaam(p.betaalwijze).toLowerCase()).join(' en ')})`);
      if (input?.meegeven === true && !['GEANNULEERD', 'AFGEHAALD'].includes(b.status)) {
        await tx.feestbestelling.update({ where: { id: b.id }, data: { status: 'AFGEHAALD', afgehaaldOp: new Date(), versie: { increment: 1 }, gewijzigdDoor: wie.naam } });
        await this.schrijf(tx, b.id, wie, 'Afgehaald');
      }
      return v.id;
    }, { timeout: 20_000, maxWait: 10_000 });
    return { bestelling: await this.een(id), ticket: await this.sales.ticket(verkoopId) };
  }

  // Een kassaticket met precies dit bedrag, met feestartikels of een vrij bedrag erop, dat nog bij
  // geen bestelling hoort: misschien betaalde de klant al en werd dat hier nog niet genoteerd.
  private async zelfdeTicket(tx: Tx, bedrag: number): Promise<{ datum: Date; artikels: string } | null> {
    const rijen = await tx.verkoop.findMany({
      where: { kanaal: 'KASSA', geannuleerd: false, betaalwijze: { not: null }, totaal: new Prisma.Decimal(bedrag / 100), datum: { gte: new Date(`${plusDagen(vandaag(), -TICKETS_DAGEN)}T00:00:00Z`) }, lijnen: { some: { product: { OR: [{ afdeling: { naam: AFDELING } }, { vrijePrijs: true }] } } } },
      select: { id: true, datum: true, lijnen: { select: { aantal: true, product: { select: { naam: true } } } } }, orderBy: { datum: 'desc' }, take: 200,
    });
    const ids = rijen.map((r) => r.id);
    const bezet = new Set([...(await tx.feestbetaling.findMany({ where: { verkoopId: { in: ids } }, select: { verkoopId: true } })), ...(await tx.feestTicketGewoon.findMany({ where: { verkoopId: { in: ids } }, select: { verkoopId: true } }))].map((x) => x.verkoopId));
    const t = rijen.find((r) => !bezet.has(r.id));
    return t ? { datum: t.datum, artikels: t.lijnen.slice(0, 3).map((l) => `${getal(Number(l.aantal))} × ${l.product.naam}`).join(', ') } : null;
  }

  // Eén betaalwijze voor alles, of twee delen (bv. een cadeaubon en de rest met Bancontact).
  private leesWijzen(input: any, bedrag: number): { betaalwijze: Betaalwijze; cent: number }[] {
    const mag: readonly string[] = bedrag < 0 ? TERUG_WIJZEN : KASSA_WIJZEN;
    const ruw = (Array.isArray(input?.betalingen) && input.betalingen.length ? input.betalingen : [{ betaalwijze: input?.betaalwijze, bedrag: bedrag / 100 }]) as { betaalwijze?: unknown; bedrag?: unknown }[];
    if (ruw.length > 2) throw new BadRequestException('Je kan hooguit twee betaalwijzen combineren.');
    const uit = ruw.map((p) => ({ betaalwijze: String(p?.betaalwijze ?? '') as Betaalwijze, cent: cent(Number(p?.bedrag)) }));
    if (uit.some((p) => !mag.includes(p.betaalwijze))) throw new BadRequestException(bedrag < 0 ? 'Geld teruggeven kan cash of met een overschrijving.' : 'Kies hoe de klant betaalt.');
    if (uit.some((p) => !Number.isFinite(p.cent) || p.cent === 0 || Math.sign(p.cent) !== Math.sign(bedrag)) || uit.reduce((s, p) => s + p.cent, 0) !== bedrag) throw new BadRequestException(`De delen zijn samen niet gelijk aan ${euro(Math.abs(bedrag) / 100)}.`);
    if (uit.filter((p) => p.betaalwijze === 'CASH').reduce((s, p) => s + p.cent, 0) > CASH_LIMIET * 100) throw new BadRequestException(`Cash betalen mag wettelijk tot ${euro(CASH_LIMIET)}.`);
    return uit;
  }

  // De ticketlijnen voor dit bedrag. Is daarmee alles betaald, dan de hele bestelling min wat al in
  // de kassa staat; anders een voorschot.
  private async kassaLijnen(tx: Tx, b: Vol, nu: ReturnType<FeestService['naarBuiten']>, inKassa: { bedrag: number; verkoopId: string | null }[], tickets: Map<string, Ticket>, bedrag: number): Promise<{ lijnen: KassaLijn[]; afrekening: boolean }> {
    const prod = new Map((await tx.product.findMany({ where: { id: { in: b.lijnen.map((l) => l.productId).filter((x): x is string => !!x) } }, select: { id: true, btwTarief: { select: { percentage: true } } } })).map((p) => [p.id, Number(p.btwTarief.percentage)]));
    const besteld: KassaLijn[] = [];
    const zonder: string[] = [];
    for (const l of nu.lijnen) {
      const pct = l.productId ? prod.get(l.productId) : undefined;
      if (l.productId && pct !== undefined) besteld.push({ productId: l.productId, aantal: l.aantal, prijsCent: cent(l.prijs), totaalCent: cent(l.totaal), pct });
      else if (cent(l.totaal) !== 0) zonder.push(l.naam);
    }
    const geannuleerd = b.status === 'GEANNULEERD';
    const doel = geannuleerd ? 0 : cent(nu.totaal);
    const afrekening = inKassa.reduce((s, p) => s + cent(p.bedrag), 0) + bedrag === doel;
    if (afrekening && zonder.length && !geannuleerd) throw new BadRequestException(`"${zonder[0]}" is geen artikel uit de kassa, dus de kassa kent de btw niet. Kies via Wijzigen een artikel uit de kassa, of sla het bedrag in aan de kassa zelf en noteer het hier.`);
    const btwBesteld = perTarief(besteld);
    if (![...btwBesteld.values()].some((c) => c > 0)) throw new BadRequestException('Er staat geen artikel uit de kassa in deze bestelling, dus de kassa kent de btw niet. Kies via Wijzigen een artikel uit de kassa.');
    const voorschot = async (delen: Map<number, number>): Promise<KassaLijn[]> => {
      const uit: KassaLijn[] = [];
      for (const [pct, c] of delen) uit.push({ productId: await this.voorschotProduct(tx, pct), aantal: Math.sign(c), prijsCent: Math.abs(c), totaalCent: c, pct });
      return uit;
    };
    if (!afrekening) return { lijnen: await voorschot(verdeelOverBtw(bedrag, btwBesteld)), afrekening };

    // Wat al in de kassa staat. Is een ticket helemaal van deze bestelling, dan precies die lijnen;
    // anders het betaalde bedrag, met de btw van dat ticket (of van de bestelling als het niet gekend is).
    const geboekt: KassaLijn[] = [];
    for (const vid of new Set(inKassa.map((p) => p.verkoopId))) {
      const mijn = inKassa.filter((p) => p.verkoopId === vid).reduce((s, p) => s + cent(p.bedrag), 0);
      const t = vid ? tickets.get(vid) : undefined;
      if (!vid || !t) { if (mijn) geboekt.push(...await voorschot(verdeelOverBtw(mijn, btwBesteld))); continue; }
      const rijen = (await tx.verkoopLijn.findMany({ where: { verkoopId: vid }, select: { productId: true, aantal: true, eenheidsprijs: true, lijnTotaal: true, btwPercentage: true } }))
        .map((l): KassaLijn => ({ productId: l.productId, aantal: Number(l.aantal), prijsCent: cent(Number(l.eenheidsprijs)), totaalCent: l.lijnTotaal != null ? cent(Number(l.lijnTotaal)) : Math.round(cent(Number(l.eenheidsprijs)) * Number(l.aantal)), pct: Number(l.btwPercentage) }));
      const anderen = await tx.feestbetaling.count({ where: { verkoopId: vid, bestellingId: { not: b.id } } });
      if (!anderen && mijn === cent(t.totaal) && rijen.reduce((s, l) => s + l.totaalCent, 0) === mijn) geboekt.push(...rijen);
      else if (mijn) geboekt.push(...await voorschot(verdeelOverBtw(mijn, [...perTarief(rijen).values()].some((c) => c > 0) ? perTarief(rijen) : btwBesteld)));
    }
    const { lijnen, rest } = nogTeBoeken(geannuleerd ? [] : besteld, geboekt);
    lijnen.push(...await voorschot(rest));
    if (!lijnen.length || lijnen.reduce((s, l) => s + l.totaalCent, 0) !== bedrag) throw new BadRequestException('Het bedrag klopt niet met de bestelling. Er is niets ingeslagen. Open de bestelling opnieuw.');
    return { lijnen, afrekening };
  }

  // Een product per btw-tarief voor voorschotten: vrij bedrag (geen voorraad) en niet actief, zodat
  // het niet tussen de artikels van de kassa of de webshop staat.
  private async voorschotProduct(tx: Tx, pct: number): Promise<string> {
    const interneCode = `FEESTVOORSCHOT-${pct}`;
    const vind = () => tx.product.findUnique({ where: { interneCode }, select: { id: true } });
    const al = await vind();
    if (al) return al.id;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7314, 1)`;
    const intussen = await vind();
    if (intussen) return intussen.id;
    const tarief = await tx.btwTarief.findFirst({ where: { percentage: pct }, orderBy: { actief: 'desc' }, select: { id: true } });
    if (!tarief) throw new BadRequestException(`Geen btw-tarief van ${pct}% gevonden in de kassa.`);
    const categorie = await tx.categorie.findFirst({ where: { naam: { equals: 'Voorschotten', mode: 'insensitive' } }, select: { id: true } }) ?? await tx.categorie.create({ data: { naam: 'Voorschotten' }, select: { id: true } });
    return (await tx.product.create({ data: { naam: `Voorschot feestbestelling ${getal(pct)}%`, interneCode, verkoopprijs: 0, vrijePrijs: true, actief: false, webshopZichtbaar: false, thtNodig: false, btwTariefId: tarief.id, categorieId: categorie.id }, select: { id: true } })).id;
  }

  // Een betaling die hier in de kassa ingeslagen werd, hoort bij haar ticket: enkel samen weg.
  private async nietVanHier(p: { verkoopId: string | null }) {
    const t = p.verkoopId ? (await this.ticketsVan([p.verkoopId])).get(p.verkoopId) : undefined;
    if (t?.hier && !t.geannuleerd) throw new BadRequestException('Deze betaling staat met een ticket in de kassa. Annuleer dat ticket in de kassa bij Verkopen, dan telt ze hier ook niet meer mee.');
  }

  // --- Betalingen die al in de kassa staan (enkel bijhouden) ----------------------------------------
  private async leesBetaling(p: any, open: number, wie: Wie) {
    const bedrag = Math.round(Number(String(p?.bedrag ?? '').replace(',', '.')) * 100) / 100;
    if (!Number.isFinite(bedrag) || bedrag === 0 || Math.abs(bedrag) > 99999) throw new BadRequestException('Geef een geldig bedrag.');
    const datum = p?.datum ? String(p.datum) : vandaag();
    if (!isDatum(datum) || datum > vandaag()) throw new BadRequestException('De datum van de betaling klopt niet.');
    if (bedrag > 0 && cent(bedrag) > cent(open) && p?.forceer !== true) throw melding('TE_VEEL', `${euro(bedrag)} is meer dan wat nog open staat (${euro(Math.max(open, 0))}). Toch bewaren?`, true);
    const verkoopId = tekst(p?.verkoopId, 'Ticket', 60);
    if (verkoopId) await this.controleerTicket(verkoopId, bedrag, null, p?.forceer === true);
    return {
      bedrag: new Prisma.Decimal(bedrag), datum, wijze: WIJZEN.includes(p?.wijze) ? String(p.wijze) : null, inKassa: verkoopId ? true : p?.inKassa !== false,
      verkoopId, notitie: tekst(p?.notitie, 'De notitie', 500), door: wie.naam, sleutel: tekst(p?.sleutel, 'Sleutel', 80),
    };
  }

  // Eén ticket mag bij meerdere bestellingen horen, maar niet voor meer dan zijn bedrag.
  private async controleerTicket(verkoopId: string, bedrag: number, behalve: string | null, forceer: boolean) {
    const v = await this.prisma.verkoop.findUnique({ where: { id: verkoopId }, select: { totaal: true, geannuleerd: true } });
    if (!v) throw new NotFoundException('Dat kassaticket bestaat niet (meer).');
    if (v.geannuleerd) throw new BadRequestException('Dat kassaticket is geannuleerd.');
    const al = await this.prisma.feestbetaling.aggregate({ _sum: { bedrag: true }, where: { verkoopId, ...(behalve ? { id: { not: behalve } } : {}) } });
    const gebruikt = Number(al._sum.bedrag ?? 0);
    if (cent(gebruikt) + cent(bedrag) > cent(Number(v.totaal)) && !forceer) {
      throw melding('TICKET_OP', `Dat ticket is ${euro(Number(v.totaal))}${gebruikt ? `, waarvan ${euro(gebruikt)} al bij een andere bestelling hoort` : ''}. ${euro(bedrag)} past daar niet in. Toch koppelen?`, true);
    }
  }

  async betaal(id: string, input: any, wie: Wie) {
    const b = await this.vol(id);
    const sleutel = tekst(input?.sleutel, 'Sleutel', 80);
    if (sleutel && b.betalingen.some((p) => p.sleutel === sleutel)) return this.een(id);
    const buiten = this.naarBuiten(b, await this.ticketsVan(b.betalingen.map((p) => p.verkoopId)));
    const data = await this.leesBetaling(input, b.status === 'GEANNULEERD' ? 0 : buiten.saldo, wie);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.feestbetaling.create({ data: { ...data, bestellingId: id } });
        await this.schrijf(tx, id, wie, `${Number(data.bedrag) < 0 ? 'Terugbetaald' : 'Betaald'}: ${euro(Math.abs(Number(data.bedrag)))}${data.inKassa ? '' : ' (nog in te slaan aan de kassa)'}`);
      });
    } catch (e) {
      if (!(sleutel && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    }
    return this.een(id);
  }

  async wijzigBetaling(id: string, betalingId: string, input: any, wie: Wie) {
    const p = await this.prisma.feestbetaling.findFirst({ where: { id: betalingId, bestellingId: id } });
    if (!p) throw new NotFoundException('Betaling niet gevonden.');
    const verkoopId = input?.verkoopId === undefined ? p.verkoopId : tekst(input.verkoopId, 'Ticket', 60);
    if (verkoopId !== p.verkoopId) await this.nietVanHier(p);
    if (verkoopId && verkoopId !== p.verkoopId) await this.controleerTicket(verkoopId, Number(p.bedrag), p.id, input?.forceer === true);
    const inKassa = verkoopId ? true : input?.inKassa === undefined ? p.inKassa : input.inKassa === true;
    await this.prisma.$transaction(async (tx) => {
      await tx.feestbetaling.update({ where: { id: p.id }, data: { verkoopId, inKassa } });
      await this.schrijf(tx, id, wie, `Betaling van ${euro(Number(p.bedrag))}: ${verkoopId ? 'kassaticket gekoppeld' : inKassa ? 'staat in de kassa' : 'nog in te slaan aan de kassa'}`);
    });
    return this.een(id);
  }

  async wisBetaling(id: string, betalingId: string, wie: Wie) {
    const p = await this.prisma.feestbetaling.findFirst({ where: { id: betalingId, bestellingId: id } });
    if (!p) return this.een(id);
    await this.nietVanHier(p);
    await this.prisma.$transaction(async (tx) => {
      await tx.feestbetaling.deleteMany({ where: { id: p.id } });
      await this.schrijf(tx, id, wie, `Betaling van ${euro(Number(p.bedrag))} (${p.datum}) hier gewist`);
    });
    return this.een(id);
  }

  // --- Kassatickets -----------------------------------------------------------------------------
  private async zoekTickets(waar: Prisma.VerkoopWhereInput, aantal: number) {
    const rijen = await this.prisma.verkoop.findMany({
      where: { kanaal: 'KASSA', geannuleerd: false, betaalwijze: { not: null }, totaal: { gt: 0 }, datum: { gte: new Date(`${plusDagen(vandaag(), -TICKETS_DAGEN)}T00:00:00Z`) }, ...waar },
      select: { id: true, datum: true, totaal: true, betaalwijze: true, gebruiker: { select: { naam: true } }, klant: { select: { naam: true } }, lijnen: { select: { aantal: true, eenheidsprijs: true, productId: true, product: { select: { naam: true, eenheid: true, afdeling: { select: { naam: true } } } } } } },
      orderBy: { datum: 'desc' }, take: aantal,
    });
    const al = await this.prisma.feestbetaling.findMany({ where: { verkoopId: { in: rijen.map((r) => r.id) } }, select: { verkoopId: true, bedrag: true, bestelling: { select: { nummer: true } } } });
    return rijen.map((v) => {
      const mijn = al.filter((a) => a.verkoopId === v.id);
      return {
        id: v.id, datum: v.datum, dag: kassadag(v.datum), totaal: Number(v.totaal), betaalwijze: String(v.betaalwijze), verkoper: v.gebruiker?.naam ?? null, klant: v.klant?.naam ?? null,
        artikels: v.lijnen.map((l) => `${getal(Number(l.aantal))} × ${l.product?.naam ?? '?'}`).join(', '), feest: v.lijnen.some((l) => l.product?.afdeling?.naam === AFDELING),
        // Om er met één tik een bestelling van te maken (retourlijnen horen daar niet bij).
        lijnen: v.lijnen.filter((l) => Number(l.aantal) > 0).map((l) => ({ productId: l.productId, naam: l.product?.naam ?? '?', aantal: Number(l.aantal), eenheid: String(l.product?.eenheid ?? 'STUK'), prijs: Number(l.eenheidsprijs) })),
        gekoppeld: Math.round(mijn.reduce((s, a) => s + Number(a.bedrag), 0) * 100) / 100, bestellingen: [...new Set(mijn.map((a) => a.bestelling.nummer))],
      };
    });
  }
  private readonly metFeest: Prisma.VerkoopWhereInput = { lijnen: { some: { product: { afdeling: { naam: AFDELING } } } } };

  // Tickets die bij een betaling kunnen horen: hetzelfde bedrag eerst, dan de andere feestmenu's.
  async tickets(bedrag?: string) {
    const n = Math.round(Number(String(bedrag ?? '').replace(',', '.')) * 100) / 100;
    const rijen = await this.zoekTickets({ OR: [this.metFeest, ...(n > 0 ? [{ totaal: new Prisma.Decimal(n) }] : [])] }, 300);
    const score = (t: (typeof rijen)[number]) => (n > 0 && cent(t.totaal) === cent(n) ? 4 : 0) + (t.feest ? 2 : 0) + (t.gekoppeld === 0 ? 1 : 0);
    return rijen.sort((a, b) => score(b) - score(a) || b.datum.getTime() - a.datum.getTime()).slice(0, 60).map((t) => ({ ...t, zelfdeBedrag: n > 0 && cent(t.totaal) === cent(n) }));
  }

  // Controlelijst: feestartikels op een kassaticket waar nog geen bestelling aan hangt.
  async openTickets() {
    const gewoon = new Set((await this.prisma.feestTicketGewoon.findMany({ select: { verkoopId: true } })).map((g) => g.verkoopId));
    return (await this.zoekTickets(this.metFeest, 1000)).filter((t) => !t.bestellingen.length && !gewoon.has(t.id));
  }

  async ticketGewoon(verkoopId: string, gewoon: boolean, wie: Wie) {
    if (gewoon) await this.prisma.feestTicketGewoon.upsert({ where: { verkoopId }, create: { verkoopId, door: wie.naam }, update: {} });
    else await this.prisma.feestTicketGewoon.deleteMany({ where: { verkoopId } });
    return { ok: true };
  }

  // --- Bevestiging --------------------------------------------------------------------------------
  // Tot wanneer de klant kan wijzigen: enkele dagen voor de afhaling, en nooit op een sluitingsdag.
  private async uiterste(afhaalDag: string, dagenVooraf: number): Promise<string | null> {
    const doel = plusDagen(afhaalDag, -dagenVooraf);
    const uren = new Map((await this.prisma.openingsuur.findMany()).map((u) => [u.dag, u]));
    const eigen = new Map((await this.prisma.feestdag.findMany({ where: { datum: { gte: plusDagen(doel, -7), lte: doel } } })).map((d) => [d.datum, d.open]));
    for (let i = 0; i < 7; i++) {
      const d = plusDagen(doel, -i);
      const u = uren.get(weekdagVan(d));
      if (eigen.get(d) ?? (!u || !u.gesloten)) return d >= vandaag() ? d : null;
    }
    return null;
  }

  // De geheime code van de link; pas gemaakt als ze nodig is en daarna altijd dezelfde.
  private async keuzeLink(b: Vol): Promise<string> {
    let code = b.keuzeCode;
    if (!code) {
      await this.prisma.feestbestelling.updateMany({ where: { id: b.id, keuzeCode: null }, data: { keuzeCode: randomBytes(18).toString('base64url') } });
      code = (await this.prisma.feestbestelling.findUniqueOrThrow({ where: { id: b.id }, select: { keuzeCode: true } })).keuzeCode;
    }
    return `${siteUrl()}/afhalen/${code}`;
  }

  // Met een uur: de bevestiging. Zonder uur: de vraag aan de klant om zelf een vrij moment te kiezen.
  // proef = voor een testmail: de link toont de pagina, maar bewaart geen keuze.
  private async bouw(b: Vol, proef = false) {
    const inst = await this.instellingen();
    const buiten = this.naarBuiten(b, await this.ticketsVan(b.betalingen.map((p) => p.verkoopId)));
    const problemen: string[] = [];
    if (b.status === 'GEANNULEERD') problemen.push('De bestelling is geannuleerd.');
    if (b.status === 'AFGEHAALD' && !b.afhaalTijd) problemen.push('De bestelling is al afgehaald.');
    const vrij = b.afhaalTijd || problemen.length ? [] : await this.vrijeMomenten(b.afhaalDag);
    if (!b.afhaalTijd && !problemen.length && !vrij.length) {
      problemen.push(!b.afhaalDag ? 'Er is geen enkel tijdslot vrij. Zet eerst afhaaldagen open bij Instellingen.'
        : b.afhaalDag <= vandaag() ? 'Kies zelf een tijdslot. De klant kan dat maar tot de dag voor de afhaling.'
        : `Op ${dagLang(b.afhaalDag)} is geen tijdslot meer vrij. Kies een andere dag.`);
    }
    if (!inst.adres || !inst.telefoon) problemen.push('Vul eerst het adres en het telefoonnummer van de winkel in (tabblad Instellingen).');
    const betaal = this.betaalverzoek(b, inst, buiten);
    if (problemen.length) return { inst, problemen, bevestiging: null, keuze: null, betaal };

    const keuze = b.afhaalTijd ? null : { link: `${await this.keuzeLink(b)}${proef ? '?proef=1' : ''}`, tot: b.afhaalDag ? plusDagen(b.afhaalDag, -1) : null };
    const slotMinuten = b.afhaalDag ? (await this.dagen(b.afhaalDag, 1))[0].slotMinuten : inst.slotMinuten;
    const prod = new Map((await this.prisma.product.findMany({ where: { id: { in: inst.extras.map((e) => e.productId).filter((x): x is string => !!x) }, actief: true }, select: { id: true, verkoopprijs: true, eenheid: true, fotoUrl: true } })).map((p) => [p.id, p]));
    const voorstellen: Voorstel[] = inst.extras
      .filter((e) => e.inMail && (!e.productId || prod.has(e.productId)))
      .filter((e) => !b.lijnen.some((l) => (e.productId && l.productId === e.productId) || (e.trefwoord && l.naam.toLowerCase().includes(e.trefwoord.toLowerCase()))))
      .slice(0, 4)
      .map((e) => {
        const p = e.productId ? prod.get(e.productId) : undefined;
        const foto = p?.fotoUrl ? (p.fotoUrl.startsWith('/') ? siteUrl() + p.fotoUrl : p.fotoUrl) : null;
        return { titel: e.titel, prijs: p ? Number(p.verkoopprijs) : null, eenheid: p ? String(p.eenheid) : 'STUK', perPersoon: e.perPersoon, foto: foto && /^https?:\/\//.test(foto) ? foto : null };
      });
    const bevestiging = maakBevestiging({
      nummer: b.nummer, naam: b.naam, telefoon: b.telefoon, email: b.email, personen: b.personen, allergieen: b.allergieen, afhaalDag: b.afhaalDag, afhaalTijd: b.afhaalTijd, slotMinuten, keuze, wijzigDagen: inst.wijzigDagen,
      lijnen: buiten.lijnen, totaal: buiten.totaal, betaald: buiten.betaald, saldo: buiten.saldo, geschat: buiten.geschat, betaal: b.betaalVraag ? betaal.verzoek : null, voorstellen, uiterste: b.afhaalDag ? await this.uiterste(b.afhaalDag, inst.wijzigDagen) : null,
    }, inst);
    return { inst, problemen, bevestiging, betaal, keuze: keuze && { vasteDag: !!b.afhaalDag, van: vrij[0].iso, tot: vrij[vrij.length - 1].iso } };
  }

  async bevestiging(id: string) {
    const { problemen, bevestiging, keuze, betaal } = await this.bouw(await this.vol(id));
    return { problemen, bevestiging, keuze, betaal: { kan: !!betaal.verzoek, reden: betaal.reden }, mailAan: this.mail.geconfigureerd() };
  }

  // Kan het saldo overgeschreven worden? Zo niet: waarom, voor het personeel.
  private betaalverzoek(b: Vol, inst: Instellingen, nu: { saldo: number; geschat: boolean }): { verzoek: Betaalverzoek | null; reden: string | null } {
    const uiterste = b.afhaalDag ? laatsteBetaaldag(b.afhaalDag) : null;
    const reden = nu.saldo <= 0 ? 'Er is niets meer te betalen.'
      : !inst.iban || !inst.houder ? 'Vul eerst het rekeningnummer in bij Instellingen.'
      : nu.geschat ? 'Kan nog niet: het juiste bedrag is pas gekend na het wegen. De klant betaalt bij de afhaling.'
      : uiterste && uiterste < vandaag() ? 'De afhaling is te dichtbij voor een overschrijving. De klant betaalt bij de afhaling.' : null;
    if (reden) return { verzoek: null, reden };
    const v = { bedrag: nu.saldo, iban: inst.iban, houder: inst.houder, mededeling: b.nummer };
    return { verzoek: { ...v, uiterste, ...qrAfbeelding(epcTekst(v)) }, reden: null };
  }

  async zetBetaalvraag(id: string, aan: boolean, wie: Wie) {
    const b = await this.vol(id);
    if (b.betaalVraag === aan) return this.een(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.feestbestelling.update({ where: { id }, data: { betaalVraag: aan } });
      await this.schrijf(tx, id, wie, aan ? 'Betaalverzoek komt in het bericht naar de klant' : 'Geen betaalverzoek meer in het bericht naar de klant');
    });
    return this.een(id);
  }

  // Mailprogramma's tonen de QR-code enkel als ze als bijlage meekomt.
  private metBijlage(html: string, v: Betaalverzoek | null) {
    if (!v || !html.includes(v.qr)) return { html };
    return { html: html.replace(v.qr, 'cid:betaalcode@marche'), bijlagen: [{ filename: 'betaalcode.gif', content: Buffer.from(v.qr.split(',')[1], 'base64'), contentType: 'image/gif', cid: 'betaalcode@marche' }] };
  }

  // Verstuurt de mail. Enkel na een klik van het personeel; nooit automatisch.
  async stuurMail(id: string, wie: Wie) {
    if (this.mailtNu.has(id)) throw new ConflictException('De mail wordt op dit moment al verstuurd.');
    this.mailtNu.add(id);
    try {
      const b = await this.vol(id);
      const { problemen, bevestiging, keuze, inst, betaal } = await this.bouw(b);
      if (!bevestiging) throw new BadRequestException(problemen.join(' '));
      if (!b.email) throw new BadRequestException('Deze klant heeft geen e-mailadres.');
      if (!this.mail.geconfigureerd()) throw new BadRequestException('De mail is nog niet ingesteld. Een beheerder doet dat bij Instellingen. Gebruik intussen je eigen mailprogramma, WhatsApp of sms.');
      const inhoud = inhoudVan(b);
      // Dubbele klik: precies dezelfde mail naar hetzelfde adres vertrekt niet meteen nog eens.
      const merk = createHash('sha256').update(`${b.email}|${bevestiging.onderwerp}|${bevestiging.html}`).digest('hex');
      const vorige = this.laatsteMail.get(id);
      if (vorige?.inhoud === merk && Date.now() - vorige.op < 20_000) return this.een(id);
      try {
        await this.mail.verstuur({ naar: b.email, onderwerp: bevestiging.onderwerp, ...this.metBijlage(bevestiging.html, betaal.verzoek), tekst: bevestiging.tekst, antwoordAan: inst.email || undefined });
      } catch (e) {
        const fout = (e instanceof Error ? e.message : String(e)).slice(0, 300) || 'Onbekende fout.';
        this.log.warn(`Bevestiging ${b.nummer} niet verstuurd: ${zonderAdressen(fout)}`);
        await this.prisma.feestbestelling.update({ where: { id }, data: { mailFout: fout } });
        throw new BadRequestException(`De mail is niet vertrokken: ${fout}`);
      }
      this.laatsteMail.set(id, { inhoud: merk, op: Date.now() });
      const gevraagd = b.betaalVraag ? betaal.verzoek : null;
      if (keuze) await this.noteerGevraagd(id, 'MAIL', gevraagd, wie);
      else await this.noteerBevestigd(id, 'MAIL', inhoud, gevraagd, wie);
      return this.een(id);
    } finally {
      this.mailtNu.delete(id);
    }
  }

  async testMail(id: string, naar: unknown) {
    const adres = String(naar ?? '').trim();
    if (!EMAIL.test(adres)) throw new BadRequestException('Geef een geldig e-mailadres.');
    const { problemen, bevestiging, inst, betaal } = await this.bouw(await this.vol(id), true);
    if (!bevestiging) throw new BadRequestException(problemen.join(' '));
    if (!this.mail.geconfigureerd()) throw new BadRequestException('De mail is nog niet ingesteld. Een beheerder doet dat bij Instellingen.');
    try {
      await this.mail.verstuur({ naar: adres, onderwerp: `[TEST] ${bevestiging.onderwerp}`, ...this.metBijlage(bevestiging.html, betaal.verzoek), tekst: bevestiging.tekst, antwoordAan: inst.email || undefined });
    } catch (e) {
      throw new BadRequestException(`De testmail is niet vertrokken: ${e instanceof Error ? e.message : e}`);
    }
    return { ok: true };
  }

  // WhatsApp, sms, papier of het eigen mailprogramma: het personeel duidt zelf aan dat het verstuurd is.
  // vraag = het bericht met de link om zelf te kiezen (de klant kan intussen al gekozen hebben).
  async bevestigdVia(id: string, via: unknown, vraag: boolean, wie: Wie) {
    if (!(VIA as readonly unknown[]).includes(via) || via === 'MAIL') throw new BadRequestException('Onbekende manier van bevestigen.');
    const b = await this.vol(id);
    if (b.status === 'GEANNULEERD') throw new BadRequestException('De bestelling is geannuleerd.');
    // Aan de telefoon kreeg de klant geen rekeningnummer en geen code.
    const gevraagd = b.betaalVraag && via !== 'TELEFOON' ? (await this.bouw(b)).betaal.verzoek : null;
    if (vraag) {
      if (!b.keuzeCode || !KEUZE_VIA.includes(String(via))) throw new BadRequestException('Kies eerst een afhaaldag en een tijdslot.');
      await this.noteerGevraagd(id, String(via), gevraagd, wie);
      return this.een(id);
    }
    if (!b.afhaalDag || !b.afhaalTijd) throw new BadRequestException('Kies eerst een afhaaldag en een tijdslot.');
    await this.noteerBevestigd(id, String(via), inhoudVan(b), gevraagd, wie);
    return this.een(id);
  }

  private async noteerGevraagd(id: string, via: string, betaal: Betaalverzoek | null, wie: Wie) {
    await this.prisma.$transaction(async (tx) => {
      await tx.feestbestelling.update({ where: { id }, data: { keuzeGevraagdOp: new Date(), keuzeGevraagdVia: via, mailFout: null, ...(betaal ? { betaalGevraagdOp: new Date() } : {}) } });
      await this.schrijf(tx, id, wie, `Link om zelf een uur te kiezen verstuurd via ${VIA_NAAM[via]}${betaal ? `, met betaalverzoek van ${euro(betaal.bedrag)}` : ''}`);
    });
  }

  private async noteerBevestigd(id: string, via: string, inhoud: string, betaal: Betaalverzoek | null, wie: Wie) {
    await this.prisma.$transaction(async (tx) => {
      await tx.feestbestelling.update({ where: { id }, data: { bevestigdOp: new Date(), bevestigdVia: via, bevestigdInhoud: inhoud, mailFout: null, ...(betaal ? { betaalGevraagdOp: new Date() } : {}) } });
      await tx.feestbestelling.updateMany({ where: { id, status: 'NIEUW' }, data: { status: 'BEVESTIGD' } });
      await this.schrijf(tx, id, wie, `Bevestigd via ${VIA_NAAM[via]}${betaal ? `, met betaalverzoek van ${euro(betaal.bedrag)}` : ''}`);
    });
  }

  // --- Keuken ----------------------------------------------------------------------------------------
  async keuken(van: unknown, tot: unknown) {
    if (!isDatum(van) || !isDatum(tot) || tot < van) throw new BadRequestException('Kies een geldige periode.');
    const best = await this.prisma.feestbestelling.findMany({ where: { status: { not: 'GEANNULEERD' }, afhaalDag: { gte: van, lte: tot } }, include: VOL, orderBy: [{ afhaalDag: 'asc' }, { afhaalTijd: 'asc' }, { volgnummer: 'asc' }] });
    const ids = [...new Set(best.flatMap((b) => b.lijnen.map((l) => l.productId)).filter((x): x is string => !!x))];
    const [producten, inhoud] = await Promise.all([
      this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, categorie: { select: { naam: true } }, afdeling: { select: { naam: true } } } }),
      this.verpakking(ids),
    ]);
    const prod = new Map(producten.map((p) => [p.id, p.categorie?.naam ?? p.afdeling?.naam ?? 'Andere']));
    // inhoud: wat er in de verpakking zit (enkel bij feestartikels), voor de afdruk.
    const per = new Map<string, { naam: string; eenheid: string; groep: string; aantal: number; extra: number; geschat: boolean; bestellingen: number; inhoud?: string[] }>();
    for (const b of best) for (const l of b.lijnen) {
      const k = `${l.naam}|${l.eenheid}`;
      const g = (l.productId && prod.get(l.productId)) || 'Andere';
      const r = per.get(k) ?? { naam: l.naam, eenheid: l.eenheid, groep: g, aantal: 0, extra: 0, geschat: false, bestellingen: 0 };
      if (r.groep === 'Andere') r.groep = g; // eerst met de hand getypt, later als artikel gekozen (zoals in de Excel)
      r.inhoud ??= l.productId ? inhoud[l.productId] : undefined;
      const n = Number(l.aantal);
      r.aantal = Math.round((r.aantal + n) * 1000) / 1000;
      if (l.isExtra) r.extra = Math.round((r.extra + n) * 1000) / 1000;
      r.geschat ||= l.geschat;
      r.bestellingen += 1;
      per.set(k, r);
    }
    return {
      van, tot, bestellingen: best.length, personen: best.reduce((s, b) => s + (b.personen ?? 0), 0),
      rijen: [...per.values()].sort((a, b) => a.groep.localeCompare(b.groep, 'nl') || b.aantal - a.aantal),
      aandacht: best.filter((b) => b.allergieen || b.opmerking).map((b) => ({ id: b.id, nummer: b.nummer, naam: b.naam, dag: b.afhaalDag, tijd: b.afhaalTijd, allergieen: b.allergieen, opmerking: b.opmerking })),
    };
  }

  // --- Excel -------------------------------------------------------------------------------------------
  // Telkens opnieuw opgebouwd uit de bestellingen van dat moment. Eerste tabblad: hoeveel er van elk
  // artikel klaar moet staan per afhaaldag. Tweede tabblad: de bestellingen zelf.
  async excel(): Promise<Buffer> {
    const alle = await this.lijst();
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Marché kassa';
    await this.totalenPerDag(wb, alle.filter((b) => b.status !== 'GEANNULEERD'));
    const ws = wb.addWorksheet('Bestellingen', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'Nummer', key: 'nummer', width: 9 }, { header: 'Naam', key: 'naam', width: 24 }, { header: 'Telefoon', key: 'telefoon', width: 16 }, { header: 'E-mail', key: 'email', width: 28 },
      { header: 'Personen', key: 'personen', width: 9 }, { header: 'Afhaaldag', key: 'dag', width: 12 }, { header: 'Uur', key: 'tijd', width: 7 }, { header: 'Bestelling', key: 'best', width: 60 },
      { header: 'Extra’s', key: 'extras', width: 40 }, { header: 'Totaal', key: 'totaal', width: 11 }, { header: 'Betaald', key: 'betaald', width: 11 }, { header: 'Saldo', key: 'saldo', width: 11 },
      { header: 'Status', key: 'status', width: 13 }, { header: 'Bevestigd', key: 'bevestigd', width: 14 }, { header: 'Allergieën', key: 'allergieen', width: 30 }, { header: 'Opmerking', key: 'opmerking', width: 40 },
    ];
    ws.getRow(1).font = { bold: true };
    const t = (l: { aantal: number; naam: string; eenheid: string }) => `${getal(l.aantal)}${l.eenheid === 'KG' ? ' kg' : ' ×'} ${l.naam}`;
    for (const b of alle) {
      ws.addRow({
        nummer: b.nummer, naam: b.naam, telefoon: b.telefoon ?? '', email: b.email ?? '', personen: b.personen, dag: b.afhaalDag ? new Date(`${b.afhaalDag}T00:00:00Z`) : '', tijd: b.afhaalTijd ?? '',
        best: b.lijnen.filter((l) => !l.isExtra).map(t).join(', '), extras: b.lijnen.filter((l) => l.isExtra).map(t).join(', '), totaal: b.totaal, betaald: b.betaald, saldo: b.saldo,
        status: b.status.toLowerCase(), bevestigd: b.bevestigdVia ? `${b.bevestigdVia === 'KLANT' ? 'klant koos zelf' : b.bevestigdVia.toLowerCase()}${b.bevestigingVerouderd ? ' (verouderd)' : ''}` : b.keuzeGevraagdOp && !b.afhaalTijd ? 'klant kiest nog' : '', allergieen: b.allergieen ?? '', opmerking: b.opmerking ?? '',
      });
    }
    ws.getColumn('dag').numFmt = 'dd/mm/yyyy';
    for (const k of ['totaal', 'betaald', 'saldo']) ws.getColumn(k).numFmt = '€ #,##0.00';
    ws.autoFilter = { from: 'A1', to: 'P1' };
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // Per artikel (zelfde naam en eenheid, zoals in de keuken) het aantal per afhaaldag en in totaal,
  // met bovenaan het aantal bestellingen en personen per dag. Zonder geannuleerde bestellingen.
  private async totalenPerDag(wb: ExcelJS.Workbook, best: Awaited<ReturnType<FeestService['lijst']>>) {
    const ids = [...new Set(best.flatMap((b) => b.lijnen.map((l) => l.productId)).filter((x): x is string => !!x))];
    const groep = new Map((await this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, categorie: { select: { naam: true } }, afdeling: { select: { naam: true } } } })).map((p) => [p.id, p.categorie?.naam ?? p.afdeling?.naam ?? 'Andere']));
    // Een kolom per afhaaldag met bestellingen, in volgorde; wat nog geen dag heeft, komt achteraan.
    const dagVan = (b: { afhaalDag: string | null }) => b.afhaalDag || null;
    const dagen: (string | null)[] = [...new Set(best.map(dagVan).filter((d): d is string => !!d))].sort();
    if (best.some((b) => !dagVan(b))) dagen.push(null);
    const kolom = new Map(dagen.map((d, i) => [d, i]));
    const nul = () => dagen.map(() => 0);
    const som = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 1000) / 1000;
    const bestellingen = nul(), personen = nul();
    const artikels = new Map<string, { groep: string; naam: string; eenheid: string; per: number[] }>();
    for (const b of best) {
      const i = kolom.get(dagVan(b)) as number;
      bestellingen[i] += 1;
      personen[i] += b.personen ?? 0;
      for (const l of b.lijnen) {
        const k = `${l.naam}|${l.eenheid}`;
        const g = (l.productId && groep.get(l.productId)) || 'Andere';
        const a = artikels.get(k) ?? { groep: g, naam: l.naam, eenheid: l.eenheid, per: nul() };
        if (a.groep === 'Andere') a.groep = g; // eerst met de hand getypt, later als artikel gekozen
        a.per[i] = Math.round((a.per[i] + l.aantal) * 1000) / 1000;
        artikels.set(k, a);
      }
    }

    const ws = wb.addWorksheet('Totalen per dag', {
      views: [{ state: 'frozen', xSplit: 3, ySplit: 3 }],
      // Afgedrukt: liggend, zo breed als het blad, de kop en de dagtotalen op elke bladzijde.
      pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:3' },
    });
    ws.columns = [{ width: 18 }, { width: 40 }, { width: 8 }, ...dagen.map(() => ({ width: 11 })), { width: 10 }];
    const kop = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit' }) : 'nog geen dag');
    const leeg = (x: number) => (x ? x : null); // een lege cel leest makkelijker dan een 0
    const kopRij = ws.addRow(['Groep', 'Artikel', 'Eenheid', ...dagen.map(kop), 'Totaal']);
    const rij2 = ws.addRow([null, 'Aantal bestellingen', null, ...bestellingen.map(leeg), som(bestellingen)]);
    const rij3 = ws.addRow([null, 'Aantal personen', null, ...personen.map(leeg), leeg(som(personen))]);
    const volgorde = [...artikels.values()].sort((a, b) => a.groep.localeCompare(b.groep, 'nl') || a.naam.localeCompare(b.naam, 'nl') || a.eenheid.localeCompare(b.eenheid));
    for (const a of volgorde) ws.addRow([a.groep, a.naam, a.eenheid === 'KG' ? 'kg' : 'stuks', ...a.per.map(leeg), som(a.per)]);
    if (!volgorde.length) ws.addRow([null, 'Nog geen bestellingen.']);
    const nu = new Date();
    ws.addRow([]);
    ws.addRow([null, `Stand van ${nu.toLocaleDateString('nl-BE', { timeZone: 'Europe/Brussels' })} om ${nu.toLocaleTimeString('nl-BE', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit' })}, zonder geannuleerde bestellingen.`]).font = { italic: true, color: { argb: 'FF666666' } };

    const grijs: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE7E6E6' } };
    const licht: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F3F3' } };
    ws.getColumn(dagen.length + 4).font = { bold: true };
    kopRij.font = { bold: true };
    kopRij.eachCell({ includeEmpty: true }, (c) => { c.fill = grijs; });
    for (const r of [rij2, rij3]) { r.font = { bold: true }; r.eachCell({ includeEmpty: true }, (c) => { c.fill = licht; }); }
    rij3.eachCell({ includeEmpty: true }, (c) => { c.border = { bottom: { style: 'thin' } }; });
  }
}
