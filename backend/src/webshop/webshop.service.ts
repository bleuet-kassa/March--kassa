import { Injectable, BadRequestException, ConflictException, HttpException, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, WebshopBetaling } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { lijnCent, SalesService } from '../sales/sales.service';
import { AgendaService } from '../agenda/agenda.service';
import { MailService } from '../mail/mail.service';
import { kassadag } from '../common/kassadag';
import { JURIDISCH_MAIL } from '../common/juridischeTeksten';
import { MollieBetaling, MollieService } from './mollie.service';
import { Leveradres, LeveringService } from './levering.service';
import { BestelLijn, BestelMailGegevens, klantMail, voettekst, winkelMail, Zaak } from './bevestiging';

// Publieke webshop-catalogus. Toont ENKEL producten die actief zijn én
// als "toon in webshop" gemarkeerd staan. Een product offline zetten aan de
// kassa (actief=false) haalt het dus automatisch uit de webshop.
// Vrije bedragen (diversen, cadeaubon), statiegeldsoorten en artikelen zonder prijs zijn nooit bestelbaar.
export const WEBSHOP_WHERE = { actief: true, webshopZichtbaar: true, vrijePrijs: false, isStatiegeld: false, verkoopprijs: { gt: 0 } };

export type BestellingInput = {
  lijnen: { productId: string; aantal: number }[];
  klant: { naam: string; email: string; telefoon?: string } & Partial<Leveradres>; // leveradres enkel bij leveren
  leverwijze: 'AFHALEN' | 'LEVEREN';
  gewensteDag?: string;  // gewenste afhaal-/leverdatum (YYYY-MM-DD), verplicht
  gewensteTijd?: string; // gewenst uur (HH:MM), optioneel
  verwachtTotaal?: number; // het totaal dat de klant naast de bestelknop zag
};
export type HerroepingInput = { naam: string; email: string; bestelling: string; toelichting?: string };
type BetaalLijn = { productId: string; naam: string; aantal: number; eenheidsprijs: number; totaal: number; isStatiegeld: boolean; btw: number; isLevering?: boolean };
// Een dag in de webshopkalender, zoals hij voor de klant geldt. van/tot enkel op gewone open dagen.
type KalenderDag = { iso: string; winkelOpen: boolean; afhalen: boolean; leveren: boolean; van: string | null; tot: string | null; afhalenAangepast: boolean; leverenAangepast: boolean };

const STATUSSEN = ['NIEUW', 'IN_BEHANDELING', 'KLAAR', 'AFGEHAALD', 'GELEVERD', 'GEANNULEERD'];
const MAX_LIJNEN = 100;
const MAX_AANTAL = 999;
const REM_MAX = 10; // formulieren per bezoeker per REM_MS
const REM_MS = 10 * 60 * 1000;
const CONTROLE_MS = 10 * 60 * 1000; // open betalingen nakijken, voor het geval een webhook niet aankomt
const BEWAAR_POGING_MS = 30 * 24 * 3600 * 1000; // betaalpogingen wissen (staat zo in de privacyverklaring)
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Betaalmethoden die niet meteen betaald melden: de bestelling zou pas dagen later doorkomen.
const TRAGE_METHODEN = ['banktransfer', 'klarna', 'billie', 'riverty'];
const DAGEN_VOORUIT = 120; // zo ver vooruit kan een klant een dag kiezen
const SLEUTEL_DAGEN_VOORAF = 'webshop.dagenVooraf';
const STANDAARD_DAGEN_VOORAF = 2; // klantregel: minstens 2 dagen op voorhand bestellen
const SLEUTEL_MELDINGEN = 'webshop.meldingen'; // wie een mail krijgt bij elke nieuwe bestelling
// Een mislukte bevestiging wordt automatisch opnieuw geprobeerd, telkens dubbel zo lang wachten
// (10 min, 20 min, 40 min, ... samen een kleine dag), voor bestellingen van de laatste 2 dagen.
const MAX_BEVESTIG_POGINGEN = 8;
const BEVESTIG_VENSTER_MS = 48 * 3600 * 1000;
const wachtNaPoging = (pogingen: number) => CONTROLE_MS * 2 ** Math.max(0, pogingen - 1);
const WINKEL_VENSTER_MS = 2 * 3600 * 1000; // een mislukte melding aan de winkel: nog 2 uur opnieuw proberen
const OPNIEUW_NA_MS = 5 * 60 * 1000; // zelf opnieuw sturen: niet binnen 5 minuten na de vorige mail
// Geen e-mailadressen van klanten in de logboeken.
const zonderAdressen = (s: string) => s.replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g, '[adres]');
// De lijnen zoals de mails ze nodig hebben, in de volgorde van de bestelling.
const MAIL_LIJNEN = { orderBy: { id: 'asc' }, include: { product: { select: { naam: true, eenheid: true, isStatiegeld: true, interneCode: true } } } } satisfies Prisma.Verkoop$lijnenArgs;
type VerkoopVoorMail = Prisma.VerkoopGetPayload<{ include: { lijnen: typeof MAIL_LIJNEN } }>;

const brusselVandaag = () => kassadag(new Date());
const brusselUur = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit' }).format(new Date());
const brusselMoment = (d: Date) => d.toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', dateStyle: 'long', timeStyle: 'short' });
const plusDagen = (d: string, n: number) => new Date(new Date(`${d}T12:00:00Z`).getTime() + n * 24 * 3600 * 1000).toISOString().slice(0, 10);
const weekdagVan = (d: string) => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1; // 1 = maandag
const dagNaam = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const isDatum = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;
const euro = (n: number) => '€ ' + n.toFixed(2).replace('.', ',');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const bestelnummerVan = (id: string) => 'W-' + id.slice(-8).toUpperCase();
const siteUrl = () => (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || 'https://kassa-5w5f.onrender.com').replace(/\/$/, '');
const isMollieBetaling = (ref?: string | null) => !!ref?.startsWith('tr_');
// Eén of meer e-mailadressen, gescheiden door komma's (of puntkomma's of spaties).
const adressen = (s: string) => s.split(/[,;\s]+/).map((a) => a.trim()).filter(Boolean);

// Vrije tekst uit een publiek formulier: opgekuist en begrensd.
function veld(waarde: unknown, naam: string, max: number) {
  const s = String(waarde ?? '').trim();
  if (s.length > max) throw new BadRequestException(`${naam} is te lang.`);
  return s;
}

@Injectable()
export class WebshopService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(WebshopService.name);
  private readonly pogingen = new Map<string, number[]>();
  private timer?: NodeJS.Timeout;
  // Eén server: wat nu verstuurd wordt (bevestiging, melding aan de winkel), in het geheugen.
  private readonly bevestigtNu = new Set<string>();
  private readonly meldtNu = new Set<string>();
  private readonly inVerwerking = new Map<string, Promise<WebshopBetaling | null>>();
  private controleBezig = false;

  constructor(private prisma: PrismaService, private sales: SalesService, private agenda: AgendaService, private mail: MailService, private mollie: MollieService, private levering: LeveringService) {}

  onModuleInit() {
    this.timer = setInterval(() => { void this.controleer(); }, CONTROLE_MS);
  }

  // Elke 10 minuten: open betalingen nakijken en mislukte mails opnieuw proberen. Loopt de vorige
  // ronde nog (bv. een mailserver die niet antwoordt), dan wordt deze overgeslagen.
  private async controleer() {
    if (this.controleBezig) return;
    this.controleBezig = true;
    try {
      await this.controleerOpenBetalingen().catch((e) => this.log.warn(`Open betalingen: ${e instanceof Error ? e.message : e}`));
      await this.herhaalBevestigingen().catch((e) => this.log.warn(`Bevestigingen: ${e instanceof Error ? zonderAdressen(e.message) : e}`));
      await this.herhaalWinkelMeldingen().catch((e) => this.log.warn(`Meldingen aan de winkel: ${e instanceof Error ? zonderAdressen(e.message) : e}`));
    } finally {
      this.controleBezig = false;
    }
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // Rem per bezoeker tegen geautomatiseerd misbruik van de publieke formulieren. Eén
  // server, dus bijhouden in het geheugen volstaat.
  rem(bezoeker: string, max = REM_MAX) {
    const nu = Date.now();
    const recent = (this.pogingen.get(bezoeker) ?? []).filter((t) => nu - t < REM_MS);
    if (recent.length >= max) throw new HttpException('Te veel pogingen na elkaar. Probeer het over enkele minuten opnieuw of bel ons.', 429);
    if (this.pogingen.size > 5000) this.pogingen.clear();
    this.pogingen.set(bezoeker, [...recent, nu]);
  }

  // Wat de publieke webshop moet weten: kan er besteld worden, en is het een test?
  instellingen() {
    return { betalen: this.mollie.modus() };
  }

  // Voor het personeel: staat de koppeling goed, en welke betaalmethoden staan aan?
  async mollieStatus() {
    const modus = this.mollie.modus();
    if (modus === 'UIT') return { modus, methoden: [], trageMethoden: [], fout: this.mollie.sleutelFout() };
    try {
      const methoden = await this.mollie.methoden();
      return {
        modus, fout: null,
        methoden: methoden.map((m) => m.description),
        trageMethoden: methoden.filter((m) => TRAGE_METHODEN.includes(m.id)).map((m) => m.description),
      };
    } catch (e) {
      return { modus, methoden: [], trageMethoden: [], fout: e instanceof Error ? e.message : 'Mollie is niet bereikbaar.' };
    }
  }

  producten(afdelingId?: string) {
    return this.prisma.product.findMany({
      where: { ...WEBSHOP_WHERE, ...(afdelingId ? { afdelingId } : {}) },
      select: {
        id: true, naam: true, omschrijving: true, verkoopprijs: true, isAlcohol: true, eenheid: true,
        allergenen: true, afdelingId: true, fotoUrl: true,
        afdeling: { select: { id: true, naam: true, volgorde: true } },
        categorie: { select: { id: true, naam: true } },
        statiegeld: { select: { id: true, naam: true, verkoopprijs: true } },
        webshopFilters: { select: { filterId: true } },
      },
      orderBy: [{ naam: 'asc' }],
    });
  }

  // Afdelingen die minstens één webshop-product bevatten (voor de menu-tegels).
  async afdelingen() {
    const producten = await this.prisma.product.findMany({
      where: { ...WEBSHOP_WHERE, afdelingId: { not: null } },
      select: { afdeling: { select: { id: true, naam: true, volgorde: true } } },
    });
    const map = new Map<string, { id: string; naam: string; volgorde: number; aantal: number }>();
    for (const p of producten) {
      if (!p.afdeling) continue;
      const r = map.get(p.afdeling.id) ?? { ...p.afdeling, aantal: 0 };
      r.aantal++;
      map.set(p.afdeling.id, r);
    }
    return [...map.values()].sort((a, b) => a.volgorde - b.volgorde || a.naam.localeCompare(b.naam));
  }

  // Enkel wat online staat, in een geldig aantal: de kassa laat negatieve aantallen toe
  // (retour) en kent alle artikels, de publieke webshop dus niet. De prijs komt altijd van
  // de server, en zoals aan de kassa dragen stukartikels hun statiegeld automatisch mee.
  private async stelMandjeSamen(invoer: BestellingInput['lijnen']) {
    if (!Array.isArray(invoer) || !invoer.length) throw new BadRequestException('Je winkelmandje is leeg.');
    if (invoer.length > MAX_LIJNEN) throw new BadRequestException('Je mandje bevat te veel verschillende artikels. Neem contact met ons op.');
    const ids = [...new Set(invoer.map((l) => String(l?.productId ?? '')))];
    const producten = await this.prisma.product.findMany({
      where: { ...WEBSHOP_WHERE, id: { in: ids } },
      select: {
        id: true, naam: true, eenheid: true, verkoopprijs: true, btwTarief: { select: { percentage: true } },
        statiegeld: { select: { id: true, naam: true, verkoopprijs: true, btwTarief: { select: { percentage: true } } } },
      },
    });
    const perId = new Map(producten.map((p) => [p.id, p]));
    const samen = new Map<string, Omit<BetaalLijn, 'totaal'>>();
    const tel = (productId: string, naam: string, prijs: number, aantal: number, isStatiegeld: boolean, btw: number) => {
      const bestaand = samen.get(productId);
      if (bestaand) bestaand.aantal = Math.round((bestaand.aantal + aantal) * 1000) / 1000;
      else samen.set(productId, { productId, naam, eenheidsprijs: prijs, aantal, isStatiegeld, btw });
    };
    for (const l of invoer) {
      const p = perId.get(String(l?.productId ?? ''));
      if (!p) throw new BadRequestException('Een artikel in je mandje is niet meer beschikbaar. Vernieuw de pagina en probeer opnieuw.');
      const aantal = Number(l.aantal);
      if (!Number.isFinite(aantal) || aantal <= 0 || aantal > MAX_AANTAL) throw new BadRequestException(`Ongeldig aantal voor ${p.naam}.`);
      if (p.eenheid !== 'KG' && !Number.isInteger(aantal)) throw new BadRequestException(`${p.naam} bestel je per stuk.`);
      const hoeveel = p.eenheid === 'KG' ? Math.round(aantal * 1000) / 1000 : aantal;
      if (hoeveel <= 0) throw new BadRequestException(`Ongeldig aantal voor ${p.naam}.`);
      tel(p.id, p.naam, Number(p.verkoopprijs), hoeveel, false, Number(p.btwTarief.percentage));
      if (p.statiegeld && p.eenheid !== 'KG') tel(p.statiegeld.id, p.statiegeld.naam, Number(p.statiegeld.verkoopprijs), hoeveel, true, Number(p.statiegeld.btwTarief.percentage));
    }
    const lijnen: BetaalLijn[] = [...samen.values()].map((l) => {
      if (!l.isStatiegeld && l.aantal > MAX_AANTAL) throw new BadRequestException(`Ongeldig aantal voor ${l.naam}.`);
      return { ...l, totaal: lijnCent(l.eenheidsprijs, l.aantal) / 100 };
    });
    const totaalCent = [...samen.values()].reduce((s, l) => s + lijnCent(l.eenheidsprijs, l.aantal), 0);
    // Het bestelbedrag voor de leverregels ("vanaf € 250"): enkel de artikels, statiegeld krijg je terug.
    const artikelsCent = [...samen.values()].filter((l) => !l.isStatiegeld).reduce((s, l) => s + lijnCent(l.eenheidsprijs, l.aantal), 0);
    return { lijnen, totaal: totaalCent / 100, artikels: artikelsCent / 100 };
  }

  // Leverkost als lijn(en) op de bestelling. Als bijkomende kost volgt ze het btw-tarief van de
  // artikels; bij verschillende tarieven verdeeld naar verhouding (statiegeld telt niet mee).
  private async leverLijnen(lijnen: BetaalLijn[], bedrag: number, km: number): Promise<BetaalLijn[]> {
    const totaalCent = Math.round(bedrag * 100);
    if (totaalCent <= 0) return [];
    const perTarief = new Map<number, number>();
    for (const l of lijnen) if (!l.isStatiegeld) perTarief.set(l.btw, (perTarief.get(l.btw) ?? 0) + lijnCent(l.eenheidsprijs, l.aantal));
    const basis = [...perTarief.values()].reduce((s, c) => s + c, 0);
    const tarieven = [...perTarief.entries()].filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]); // grootste eerst
    if (!basis || !tarieven.length) return [];
    let rest = totaalCent;
    const delen = tarieven.map(([pct, c], i) => {
      const deel = i === tarieven.length - 1 ? rest : Math.round((totaalCent * c) / basis);
      rest -= deel;
      return [pct, deel] as const;
    });
    const uit: BetaalLijn[] = [];
    for (const [pct, deel] of delen) {
      if (deel <= 0) continue;
      uit.push({ productId: await this.leverProduct(pct), naam: `Levering (${km.toString().replace('.', ',')} km)`, aantal: 1, eenheidsprijs: deel / 100, totaal: deel / 100, isStatiegeld: false, btw: pct, isLevering: true });
    }
    return uit;
  }

  // Een product per btw-tarief voor de leverkost: vrij bedrag (geen stock) en niet actief, zodat
  // het nergens in de kassa of de webshop verschijnt. Wordt aangemaakt als het nog niet bestaat.
  private async leverProduct(pct: number): Promise<string> {
    const interneCode = `LEVERKOST-${pct}`;
    const bestaand = await this.prisma.product.findUnique({ where: { interneCode }, select: { id: true } });
    if (bestaand) return bestaand.id;
    const tarief = await this.prisma.btwTarief.findFirst({ where: { percentage: pct } });
    if (!tarief) throw new BadRequestException(`Geen btw-tarief van ${pct}% gevonden voor de leverkost.`);
    const categorie = (await this.prisma.categorie.findFirst({ where: { naam: { equals: 'Levering', mode: 'insensitive' } } }))
      ?? (await this.prisma.categorie.create({ data: { naam: 'Levering' } }));
    try {
      const p = await this.prisma.product.create({ data: { naam: `Leverkost ${pct}%`, interneCode, verkoopprijs: 0, vrijePrijs: true, actief: false, webshopZichtbaar: false, btwTariefId: tarief.id, categorieId: categorie.id } });
      return p.id;
    } catch {
      const p = await this.prisma.product.findUnique({ where: { interneCode }, select: { id: true } }); // tegelijk aangemaakt
      if (!p) throw new BadRequestException('Het leverkostproduct kon niet aangemaakt worden.');
      return p.id;
    }
  }

  // Publiek: wat de levering naar dit adres kost voor dit mandje (voor de klant betaalt).
  // opMisser = de rem per bezoeker, enkel als het adres echt opgezocht moet worden.
  async leverkost(input: { lijnen: BestellingInput['lijnen']; adres: Partial<Leveradres> }, opMisser?: () => void) {
    const adres = LeveringService.leesAdres(input?.adres, 'het leveradres');
    const { totaal: subtotaal, artikels } = await this.stelMandjeSamen(input?.lijnen);
    const { km, bedrag, regel } = await this.levering.offerte(adres, artikels, opMisser);
    return { km, bedrag, regel, subtotaal, totaal: (Math.round(subtotaal * 100) + Math.round(bedrag * 100)) / 100 };
  }

  // --- Webshopkalender ---------------------------------------------------------------

  // Hoeveel dagen op voorhand een klant minstens moet bestellen (instelbaar in de kalender).
  async dagenVooraf() {
    const i = await this.prisma.instelling.findUnique({ where: { sleutel: SLEUTEL_DAGEN_VOORAF } });
    const n = i ? Number(i.waarde) : NaN;
    return Number.isInteger(n) && n >= 0 ? n : STANDAARD_DAGEN_VOORAF;
  }

  async zetDagenVooraf(waarde: unknown) {
    const n = Number(waarde);
    if (!Number.isInteger(n) || n < 0 || n > 30) throw new BadRequestException('Geef een aantal dagen tussen 0 en 30.');
    await this.prisma.instelling.upsert({ where: { sleutel: SLEUTEL_DAGEN_VOORAF }, create: { sleutel: SLEUTEL_DAGEN_VOORAF, waarde: String(n) }, update: { waarde: String(n) } });
    return { dagenVooraf: n };
  }

  // Afhalen en leveren per dag: standaard afhalen op dagen dat de winkel open is en nergens
  // leveren; wat in de webshopkalender voor een dag ingesteld is, gaat voor.
  private async kalenderDagen(van: string, aantal: number): Promise<KalenderDag[]> {
    const [uren, rijen] = await Promise.all([
      this.prisma.openingsuur.findMany(),
      this.prisma.webshopdag.findMany({ where: { datum: { gte: van, lte: plusDagen(van, aantal - 1) } } }),
    ]);
    const perWeekdag = new Map(uren.map((u) => [u.dag, u]));
    const perDatum = new Map(rijen.map((r) => [r.datum, r]));
    return Array.from({ length: aantal }, (_, i) => {
      const iso = plusDagen(van, i);
      const u = perWeekdag.get(weekdagVan(iso));
      const winkelOpen = !u?.gesloten;
      const r = perDatum.get(iso);
      return {
        iso, winkelOpen,
        afhalen: r?.afhalen ?? winkelOpen,
        leveren: r?.leveren ?? false,
        van: winkelOpen ? u?.van ?? null : null,
        tot: winkelOpen ? u?.tot ?? null : null,
        afhalenAangepast: r?.afhalen != null,
        leverenAangepast: r?.leveren != null,
      };
    });
  }

  // Publiek: de dagen waarop een klant kan afhalen of laten leveren.
  async beschikbareDagen() {
    const dagenVooraf = await this.dagenVooraf();
    const vandaag = brusselVandaag();
    const nu = brusselUur();
    const dagen = await this.kalenderDagen(plusDagen(vandaag, dagenVooraf), DAGEN_VOORUIT);
    const leverenIngesteld = this.levering.klaar(await this.levering.instellingen()); // zonder leverkosten geen levering
    return {
      dagenVooraf,
      dagen: dagen
        .map((d) => ({ ...d, leveren: d.leveren && leverenIngesteld, afhalen: d.afhalen && !(d.iso === vandaag && d.tot && nu >= d.tot) })) // vandaag al dicht (bij 0 dagen vooraf)
        .filter((d) => d.afhalen || d.leveren)
        .map(({ iso, afhalen, leveren, van, tot }) => ({ iso, afhalen, leveren, van, tot })),
    };
  }

  // Beheer: een maand van de kalender.
  async kalender(maand: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(maand))) throw new BadRequestException('Geef een maand (JJJJ-MM).');
    const aantal = new Date(Date.UTC(Number(maand.slice(0, 4)), Number(maand.slice(5, 7)), 0)).getUTCDate();
    return { dagenVooraf: await this.dagenVooraf(), dagen: await this.kalenderDagen(`${maand}-01`, aantal) };
  }

  // Beheer: afhalen en/of leveren voor één dag aan of uit. Gelijk aan de standaard = niets
  // bewaren, zodat de dag gewoon de openingsuren blijft volgen.
  async zetDag(datum: string, input: { afhalen?: unknown; leveren?: unknown }) {
    if (!isDatum(String(datum))) throw new BadRequestException('Ongeldige datum.');
    if (datum < brusselVandaag()) throw new BadRequestException('Een voorbije dag kan je niet meer aanpassen.');
    for (const k of ['afhalen', 'leveren'] as const) {
      if (input?.[k] !== undefined && typeof input[k] !== 'boolean') throw new BadRequestException(`Ongeldige waarde voor ${k}.`);
    }
    const [dag] = await this.kalenderDagen(datum, 1);
    const bestaand = await this.prisma.webshopdag.findUnique({ where: { datum } });
    const afhalen = input.afhalen === undefined ? bestaand?.afhalen ?? null : input.afhalen === dag.winkelOpen ? null : (input.afhalen as boolean);
    const leveren = input.leveren === undefined ? bestaand?.leveren ?? null : input.leveren ? true : null;
    if (afhalen === null && leveren === null) await this.prisma.webshopdag.deleteMany({ where: { datum } });
    else await this.prisma.webshopdag.upsert({ where: { datum }, create: { datum, afhalen, leveren }, update: { afhalen, leveren } });
    return (await this.kalenderDagen(datum, 1))[0];
  }

  private async controleerDatum(input: BestellingInput) {
    const gewensteDag = String(input.gewensteDag ?? '').trim();
    if (!isDatum(gewensteDag)) throw new BadRequestException(`Kies een ${input.leverwijze === 'LEVEREN' ? 'lever' : 'afhaal'}dag.`);
    const vandaag = brusselVandaag();
    const dagenVooraf = await this.dagenVooraf();
    const eerste = plusDagen(vandaag, dagenVooraf);
    if (gewensteDag < eerste) {
      throw new BadRequestException(dagenVooraf
        ? `Bestel minstens ${dagenVooraf} ${dagenVooraf === 1 ? 'dag' : 'dagen'} op voorhand. De eerste mogelijke dag is ${dagNaam(eerste)}.`
        : 'De gekozen datum ligt in het verleden.');
    }
    if (gewensteDag > plusDagen(vandaag, 366)) throw new BadRequestException('De gekozen datum ligt te ver in de toekomst.');
    const gewensteTijd = String(input.gewensteTijd ?? '').trim();
    if (gewensteTijd && !/^([01]\d|2[0-3]):[0-5]\d$/.test(gewensteTijd)) throw new BadRequestException('Geef een geldig uur (bv. 14:00).');
    if (gewensteDag === vandaag && gewensteTijd && gewensteTijd < brusselUur()) throw new BadRequestException('Dat uur is vandaag al voorbij.');

    // Enkel op de dagen die de kalender toelaat; op een gewone open dag binnen de openingsuren.
    const [dag] = await this.kalenderDagen(gewensteDag, 1);
    if (input.leverwijze === 'LEVEREN') {
      if (!dag.leveren) throw new BadRequestException('Op die dag leveren we niet. Kies een andere leverdag.');
    } else {
      if (!dag.afhalen) throw new BadRequestException('Op die dag kan je niet afhalen. Kies een andere afhaaldag.');
      if (dag.van && dag.tot) {
        if (gewensteDag === vandaag && brusselUur() >= dag.tot) throw new BadRequestException('De winkel is vandaag al gesloten. Kies een andere afhaaldag.');
        if (gewensteTijd && (gewensteTijd < dag.van || gewensteTijd > dag.tot)) throw new BadRequestException(`Op die dag kan je afhalen tussen ${dag.van} en ${dag.tot}.`);
      }
    }
    return { gewensteDag, gewensteTijd };
  }

  // Start een bestelling: alles wordt gecontroleerd en de klant gaat naar de betaalpagina van
  // Mollie. Er wordt nog niets geboekt: pas de betaling maakt er een verkoop van. Niets uit dit
  // publieke formulier raakt de klantenlijst, en e-mailkorting geldt hier niet: het
  // e-mailadres is niet geverifieerd.
  async bestelling(input: BestellingInput) {
    if (!this.mollie.geconfigureerd()) throw new BadRequestException('Online bestellen is nog niet mogelijk. Neem contact met ons op.');
    if (input.leverwijze !== 'AFHALEN' && input.leverwijze !== 'LEVEREN') throw new BadRequestException('Kies afhalen of leveren.');
    const naam = veld(input.klant?.naam, 'Je naam', 120);
    const email = veld(input.klant?.email, 'Je e-mailadres', 200).toLowerCase();
    const telefoon = veld(input.klant?.telefoon, 'Je telefoonnummer', 40);
    if (!naam || !email) throw new BadRequestException('Naam en e-mail zijn vereist.');
    if (!EMAIL.test(email)) throw new BadRequestException('Geef een geldig e-mailadres.');
    const leveradres = input.leverwijze === 'LEVEREN' ? LeveringService.leesAdres(input.klant, 'het leveradres') : null;
    const adres = leveradres ? `${leveradres.straat}, ${leveradres.postcode} ${leveradres.gemeente}` : '';
    const { gewensteDag, gewensteTijd } = await this.controleerDatum(input);
    const mandje = await this.stelMandjeSamen(input.lijnen);
    // Leveren: de leverkost komt erbij, berekend zoals de klant ze in het mandje zag.
    let lijnen = mandje.lijnen;
    let totaal = mandje.totaal;
    let leverkost: number | null = null;
    if (leveradres) {
      const { km, bedrag } = await this.levering.offerte(leveradres, mandje.artikels);
      lijnen = [...mandje.lijnen, ...(await this.leverLijnen(mandje.lijnen, bedrag, km))];
      totaal = (Math.round(mandje.totaal * 100) + Math.round(bedrag * 100)) / 100;
      leverkost = bedrag;
    }
    // Nooit iets anders aanrekenen dan wat naast de bestelknop stond: veranderde intussen een
    // prijs of de leverkost (bv. nieuwe instellingen), dan eerst opnieuw laten nakijken.
    if (input.verwachtTotaal !== undefined && input.verwachtTotaal !== null) {
      const verwacht = Number(input.verwachtTotaal);
      if (!Number.isFinite(verwacht) || Math.round(verwacht * 100) !== Math.round(totaal * 100)) {
        throw new ConflictException(`Het totaal is intussen gewijzigd naar ${euro(totaal)}${leverkost !== null ? ` (leverkost ${leverkost > 0 ? euro(leverkost) : 'gratis'})` : ''}. Kijk je bestelling na en bestel opnieuw.`);
      }
    }

    await this.prisma.webshopBetaling.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - BEWAAR_POGING_MS) } } });
    const sleutel = randomBytes(24).toString('hex');
    // De voorwaarden waarmee de klant nu akkoord gaat (voor de bevestigingsmail, ook later).
    const juridischeVersie = await this.juridischeVersieNu().catch((e) => { this.log.warn(`Voorwaarden niet bewaard: ${e instanceof Error ? e.message : e}`); return null; });
    const poging = await this.prisma.webshopBetaling.create({
      data: { sleutel, lijnen, totaal, naam, email, telefoon: telefoon || null, adres: adres || null, leverwijze: input.leverwijze, gewensteDag, gewensteTijd: gewensteTijd || null, juridischeVersie },
    });
    const site = siteUrl();
    try {
      const betaling = await this.mollie.maakBetaling({
        bedrag: totaal,
        omschrijving: `Marché bestelling ${bestelnummerVan(poging.id)}`,
        redirectUrl: `${site}/webshop?bestelling=${sleutel}`,
        webhookUrl: `${site}/api/webshop/mollie`,
        betalingId: poging.id,
      });
      const betaalUrl = betaling._links?.checkout?.href;
      if (!betaalUrl) throw new Error('Mollie gaf geen betaalpagina terug.');
      await this.prisma.webshopBetaling.update({ where: { id: poging.id }, data: { mollieId: betaling.id, mollieStatus: betaling.status } });
      return { betaalUrl };
    } catch (e) {
      this.log.error(`Betaling starten mislukt: ${e instanceof Error ? e.message : e}`);
      await this.prisma.webshopBetaling.delete({ where: { id: poging.id } }).catch(() => undefined);
      throw new BadRequestException('Online betalen lukt nu even niet. Probeer het straks opnieuw of neem contact met ons op.');
    }
  }

  // Webhook, terugkeerpagina en de periodieke controle komen hier samen. Enkel wat Mollie zelf
  // antwoordt telt, want iedereen kan de webhook aanroepen. Onbekende id's worden genegeerd.
  // Komen ze tegelijk binnen (webhook en terugkeer van de klant), dan wacht de tweede op de
  // eerste: anders boeken ze allebei en markeert de tweede een geslaagde bestelling als fout.
  verwerkBetaling(mollieId: string): Promise<WebshopBetaling | null> {
    const bezig = this.inVerwerking.get(mollieId);
    if (bezig) return bezig;
    const p = this.verwerkBetalingNu(mollieId).finally(() => this.inVerwerking.delete(mollieId));
    this.inVerwerking.set(mollieId, p);
    return p;
  }

  private async verwerkBetalingNu(mollieId: string) {
    const poging = mollieId ? await this.prisma.webshopBetaling.findUnique({ where: { mollieId } }) : null;
    if (!poging || poging.verkoopId) return poging;
    const betaling = await this.mollie.haalBetaling(mollieId);
    if (betaling.metadata?.betalingId !== poging.id || betaling.amount?.currency !== 'EUR' || Math.abs(Number(betaling.amount?.value) - Number(poging.totaal)) > 0.001) {
      this.log.error(`Mollie-betaling ${mollieId} komt niet overeen met bestelling ${poging.id}: niet verwerkt.`);
      return poging;
    }
    if (betaling.status === 'paid') return this.boekBetaling(poging, betaling);
    const mislukt = ['failed', 'canceled', 'expired'].includes(betaling.status);
    return this.prisma.webshopBetaling.update({ where: { id: poging.id }, data: { mollieStatus: betaling.status, ...(mislukt ? { status: 'MISLUKT' } : {}) } });
  }

  // De betaling is binnen: nu pas wordt de bestelling een verkoop, verlaagt ze de stock en komt
  // ze in Bestellingen, de agenda en de dagontvangsten. Ze gebeurt hooguit één keer, ook als
  // Mollie meermaals belt. Een testbetaling raakt de stock en de ontvangsten niet.
  private async boekBetaling(poging: WebshopBetaling, betaling: MollieBetaling) {
    const test = betaling.mode === 'test';
    const lijnen = poging.lijnen as unknown as BetaalLijn[];
    const bestelnummer = bestelnummerVan(poging.id);
    try {
      const ticket = await this.sales.afrekenen(
        { lijnen: lijnen.map((l) => ({ productId: l.productId, aantal: l.aantal })), kanaal: 'WEBSHOP', betaalwijze: test ? undefined : 'ONLINE', leverwijze: poging.leverwijze, status: 'NIEUW', idempotencyKey: `mollie:${betaling.id}` },
        { vastePrijzen: new Map(lijnen.map((l) => [l.productId, l.eenheidsprijs])), geenVoorraad: test },
      );
      // De voorwaarden van het moment van bestellen (bij de betaalpoging bewaard) blijven bij de
      // verkoop, voor de bevestiging, ook als ze later opnieuw verstuurd wordt.
      const juridischeVersie = poging.juridischeVersie
        ?? await this.juridischeVersieNu().catch((e) => { this.log.warn(`Voorwaarden niet bewaard bij ${bestelnummer}: ${e instanceof Error ? e.message : e}`); return null; });
      await this.prisma.verkoop.update({
        where: { id: ticket.id },
        data: {
          betaald: true, betaalRef: betaling.id, testBetaling: test, bestelnummer, telDag: test ? null : await this.telDagVoorNu(),
          gewensteDag: poging.gewensteDag, gewensteTijd: poging.gewensteTijd, bestelNaam: poging.naam, bestelEmail: poging.email, bestelTelefoon: poging.telefoon, bestelAdres: poging.adres,
          juridischeVersie,
        },
      });
      const bijgewerkt = await this.prisma.webshopBetaling.update({ where: { id: poging.id }, data: { status: 'BETAALD', mollieStatus: betaling.status, verkoopId: ticket.id } });
      try { await this.agenda.vanWebshop(ticket.id); } catch (e) { this.log.warn(`Agenda: ${e instanceof Error ? e.message : e}`); }
      void this.naBetaling(ticket.id); // de mails houden de bestelling nooit tegen
      return bijgewerkt;
    } catch (e) {
      // Betaald maar niet geboekt: het personeel moet dit weten; Mollie probeert de webhook nog opnieuw.
      this.log.error(`Betaalde bestelling ${bestelnummer} niet verwerkt: ${e instanceof Error ? e.message : e}`);
      if (poging.status !== 'FOUT') {
        await this.prisma.webshopBetaling.update({ where: { id: poging.id }, data: { status: 'FOUT', mollieStatus: betaling.status } });
        await this.prisma.agendaItem.create({
          data: {
            dag: brusselVandaag(), soort: 'NOTITIE', bron: 'WEBSHOP', gelezen: false, status: 'OPEN', locatie: 'WINKEL', categorie: 'BOODSCHAPPEN', aangemaaktDoor: 'website',
            titel: `Betaald maar niet verwerkt: ${poging.naam}`,
            omschrijving: `Bestelling ${bestelnummer}, € ${Number(poging.totaal).toFixed(2)}, Mollie ${betaling.id}. Kijk dit na en contacteer de klant: ${lijnen.map((l) => `${l.aantal}× ${l.naam}`).join(', ')}`,
            klantNaam: poging.naam, klantEmail: poging.email, klantTelefoon: poging.telefoon,
          },
        }).catch(() => undefined);
      }
      throw e;
    }
  }

  // Een verkoop na de dagafsluiting mag die afgesloten dag niet meer wijzigen, en Scrada aanvaardt
  // geen tweede boeking voor dezelfde dag: ze telt dan op de eerstvolgende dag die nog open is.
  private async telDagVoorNu(): Promise<string | null> {
    const vandaag = brusselVandaag();
    let dag = vandaag;
    while (await this.prisma.dagafsluiting.findFirst({ where: { boekdatum: dag }, select: { id: true } })) dag = plusDagen(dag, 1);
    return dag === vandaag ? null : dag;
  }

  // De klant komt terug van Mollie. Is de webhook er nog niet, dan vragen we het zelf na.
  async statusVan(sleutel: string) {
    let poging = await this.prisma.webshopBetaling.findUnique({ where: { sleutel: String(sleutel) } });
    if (!poging) throw new NotFoundException('Bestelling niet gevonden.');
    if ((poging.status === 'OPEN' || poging.status === 'FOUT') && poging.mollieId) {
      try { poging = (await this.verwerkBetaling(poging.mollieId)) ?? poging; }
      catch (e) {
        this.log.warn(`Status nakijken: ${e instanceof Error ? e.message : e}`);
        poging = (await this.prisma.webshopBetaling.findUnique({ where: { sleutel: String(sleutel) } })) ?? poging;
      }
    }
    const mislukt = poging.status === 'MISLUKT';
    return {
      status: poging.status, bestelnummer: bestelnummerVan(poging.id), totaal: Number(poging.totaal),
      leverwijze: poging.leverwijze, gewensteDag: poging.gewensteDag, gewensteTijd: poging.gewensteTijd,
      lijnen: poging.lijnen as unknown as BetaalLijn[], naam: poging.naam, email: poging.email,
      bevestigingPerMail: this.mail.geconfigureerd(),
      // Enkel na een mislukte betaling nodig, om het formulier opnieuw in te vullen.
      ...(mislukt ? { telefoon: poging.telefoon, adres: poging.adres } : {}),
    };
  }

  private async controleerOpenBetalingen() {
    if (!this.mollie.geconfigureerd()) return;
    const open = await this.prisma.webshopBetaling.findMany({
      where: { status: { in: ['OPEN', 'FOUT'] }, mollieId: { not: null }, createdAt: { gte: new Date(Date.now() - 48 * 3600 * 1000) } },
      select: { mollieId: true }, take: 50,
    }).catch(() => []);
    for (const { mollieId } of open) {
      await this.verwerkBetaling(mollieId as string).catch((e) => this.log.warn(`Open betaling ${mollieId}: ${e instanceof Error ? e.message : e}`));
    }
  }

  // Herroepingsfunctie: de verklaring komt als nieuw punt in de agenda; de klant krijgt
  // de inhoud met datum en uur als ontvangstbevestiging. Of de herroeping geldt (bv. niet
  // voor bederfbare goederen), beoordeelt de zaak zelf.
  async herroeping(input: HerroepingInput) {
    const naam = veld(input?.naam, 'Je naam', 120);
    const email = veld(input?.email, 'Je e-mailadres', 200).toLowerCase();
    const bestelling = veld(input?.bestelling, 'De bestelling', 200);
    const toelichting = veld(input?.toelichting, 'De toelichting', 500);
    if (!naam || !email || !bestelling) throw new BadRequestException('Vul je naam, e-mailadres en bestelling in.');
    if (!EMAIL.test(email)) throw new BadRequestException('Geef een geldig e-mailadres.');

    const ontvangenOp = new Date();
    await this.prisma.agendaItem.create({
      data: {
        dag: brusselVandaag(), soort: 'NOTITIE', bron: 'WEBSHOP', gelezen: false,
        titel: `Herroeping webshop: ${naam}`,
        omschrijving: `Bestelling: ${bestelling}${toelichting ? ` · Toelichting: ${toelichting}` : ''} · Ontvangen op ${brusselMoment(ontvangenOp)}`,
        klantNaam: naam, klantEmail: email, locatie: 'WINKEL', categorie: 'BOODSCHAPPEN', status: 'OPEN', aangemaaktDoor: 'website',
      },
    });
    this.stuurMail(email, 'Ontvangstbevestiging van je herroeping bij Marché', [
      '<p>We ontvingen je verklaring dat je je bestelling herroept.</p>',
      `<p><b>Ontvangen op:</b> ${esc(brusselMoment(ontvangenOp))}<br><b>Naam:</b> ${esc(naam)}<br><b>Bestelling:</b> ${esc(bestelling)}${toelichting ? `<br><b>Toelichting:</b> ${esc(toelichting)}` : ''}</p>`,
      '<p>We nemen zo snel mogelijk contact met je op over de verdere afhandeling.</p>',
    ].join(''));
    return { ok: true, ontvangenOp, bevestigingPerMail: this.mail.geconfigureerd() };
  }

  // Een mail mag een herroeping of terugbetaling nooit tegenhouden. De gegevens van de zaak komen onderaan.
  private stuurMail(naar: string, onderwerp: string, html: string) {
    if (!this.mail.geconfigureerd()) return;
    void (async () => {
      const zaak = await this.zaak();
      await this.mail.verstuur({ naar, onderwerp, html: `${html}<p style="color:#666;font-size:12px">${esc(voettekst(zaak))}</p>` });
    })().catch((e) => this.log.warn(`Mail "${onderwerp}" niet verstuurd: ${e instanceof Error ? e.message : e}`));
  }

  // --- Bevestiging voor de klant en melding voor de winkel --------------------------

  // De voorwaarden en het herroepingsrecht die vandaag gelden, zoals op de website: de bewaarde
  // tekst (Website → Juridische teksten) of anders de standaardtekst.
  private async juridischeTeksten() {
    const rijen = await this.prisma.siteTekst.findMany({ where: { sleutel: { in: [JURIDISCH_MAIL.voorwaarden.sleutel, JURIDISCH_MAIL.herroeping.sleutel] } } });
    const t = new Map(rijen.map((r) => [r.sleutel, r.waarde]));
    return {
      voorwaarden: t.get(JURIDISCH_MAIL.voorwaarden.sleutel) || JURIDISCH_MAIL.voorwaarden.tekst,
      herroeping: t.get(JURIDISCH_MAIL.herroeping.sleutel) || JURIDISCH_MAIL.herroeping.tekst,
    };
  }

  // De versie van de voorwaarden die nu geldt, bewaard (één rij per versie). Elke betaalde
  // bestelling verwijst ernaar, zodat de bevestiging ook later de voorwaarden van toen toont.
  private async juridischeVersieNu(): Promise<string> {
    const { voorwaarden, herroeping } = await this.juridischeTeksten();
    const hash = createHash('sha256').update(`${voorwaarden}\u0000${herroeping}`).digest('hex');
    try {
      await this.prisma.juridischeVersie.upsert({ where: { hash }, create: { hash, voorwaarden, herroeping }, update: {} });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e; // tegelijk aangemaakt: bestaat al
    }
    return hash;
  }

  // De zaak zoals op de website: ondernemingsgegevens en contact, met de voorwaarden van de
  // bestelling (bewaarde versie) of anders die van vandaag. Het afhaaladres is de winkel.
  private async zaak(versie?: string | null): Promise<Zaak> {
    const [o, rijen, bewaard, vandaag] = await Promise.all([
      this.prisma.onderneming.findFirst({ where: { isImporteur: false }, select: { naam: true, ondernemingsnummer: true, btwNummer: true, adres: true } }),
      this.prisma.siteTekst.findMany({ where: { sleutel: { in: ['contact_adres', 'contact_telefoon', 'contact_email'] } } }),
      versie ? this.prisma.juridischeVersie.findUnique({ where: { hash: versie } }) : Promise.resolve(null),
      this.juridischeTeksten(),
    ]);
    const t = new Map(rijen.map((r) => [r.sleutel, r.waarde.trim()]));
    return {
      bedrijf: o?.naam || null, adres: o?.adres || t.get('contact_adres') || null, ondernemingsnummer: o?.ondernemingsnummer || null,
      btw: o?.btwNummer || null, email: t.get('contact_email') || null, telefoon: t.get('contact_telefoon') || null,
      winkelAdres: t.get('contact_adres') || o?.adres || null, site: siteUrl(),
      voorwaarden: bewaard?.voorwaarden ?? vandaag.voorwaarden,
      herroeping: bewaard?.herroeping ?? vandaag.herroeping,
      tekstenVanBestelling: !!bewaard,
    };
  }

  // De betaalpoging (bewaard tot 30 dagen) zegt wanneer de klant bestelde en hoe de klant de
  // leverkost zag ("Levering (12,3 km)"); daarna gelden de verkoop en "Levering".
  private async alsMailGegevens(v: VerkoopVoorMail): Promise<BestelMailGegevens> {
    const poging = await this.prisma.webshopBetaling.findFirst({ where: { verkoopId: v.id }, select: { lijnen: true, createdAt: true } });
    const leverNaam = ((poging?.lijnen ?? []) as unknown as BetaalLijn[]).find((l) => l?.isLevering)?.naam ?? null;
    return {
      leverNaam,
      bestelnummer: v.bestelnummer ?? bestelnummerVan(v.id), besteldOp: poging?.createdAt ?? v.datum,
      naam: v.bestelNaam ?? '', email: v.bestelEmail ?? '', telefoon: v.bestelTelefoon, adres: v.bestelAdres,
      leverwijze: v.leverwijze, gewensteDag: v.gewensteDag, gewensteTijd: v.gewensteTijd,
      totaal: Number(v.totaal), test: v.testBetaling,
      lijnen: v.lijnen.map((l): BestelLijn => ({
        naam: l.product.naam, aantal: Number(l.aantal), eenheid: l.product.eenheid, eenheidsprijs: Number(l.eenheidsprijs),
        totaal: l.lijnTotaal !== null ? Number(l.lijnTotaal) : lijnCent(Number(l.eenheidsprijs), Number(l.aantal)) / 100,
        btw: Number(l.btwPercentage), btwBedrag: Number(l.btwBedrag),
        isStatiegeld: l.product.isStatiegeld, isLevering: !!l.product.interneCode?.startsWith('LEVERKOST-'),
      })),
    };
  }

  // Na een betaling: de bevestiging naar de klant en de melding naar de winkel.
  private async naBetaling(verkoopId: string) {
    await this.bevestig(verkoopId).catch((e) => this.log.warn(`Bevestiging niet verstuurd: ${e instanceof Error ? zonderAdressen(e.message) : e}`));
    await this.meldAanWinkel(verkoopId).catch((e) => this.log.warn(`Melding aan de winkel niet verstuurd: ${e instanceof Error ? zonderAdressen(e.message) : e}`));
  }

  // De bevestiging naar de klant, met alles wat de klant wettelijk op een duurzame drager moet
  // krijgen. Hooguit één tegelijk per bestelling, en nooit twee keer tenzij het personeel
  // uitdrukkelijk opnieuw stuurt (opnieuw = true). Het resultaat wordt bewaard, zodat
  // Bestellingen toont of ze vertrok. personeel = op vraag van het personeel (Bestellingen),
  // anders automatisch (na de betaling of door de controle).
  async bevestig(verkoopId: string, opnieuw = false, personeel = false): Promise<{ ok: boolean; bevestigdOp?: Date; alVerstuurd?: boolean; fout?: string }> {
    if (this.bevestigtNu.has(verkoopId)) return { ok: false, fout: 'De bevestiging wordt op dit moment al verstuurd.' };
    this.bevestigtNu.add(verkoopId);
    try {
      const v = await this.prisma.verkoop.findUnique({ where: { id: verkoopId }, include: { lijnen: MAIL_LIJNEN } });
      if (!v || v.kanaal !== 'WEBSHOP' || v.terugbetalingVanId || !v.betaald) return { ok: false, fout: 'Geen betaalde webshopbestelling.' };
      if (!v.bestelEmail) return { ok: false, fout: 'Deze bestelling heeft geen e-mailadres.' };
      if (v.geannuleerd || v.status === 'GEANNULEERD') return { ok: false, fout: 'Deze bestelling is geannuleerd.' };
      if (v.bevestigdOp && !opnieuw) return { ok: true, bevestigdOp: v.bevestigdOp, alVerstuurd: true };
      if (v.bevestigdOp && Date.now() - v.bevestigdOp.getTime() < OPNIEUW_NA_MS) {
        return { ok: false, fout: `De bevestiging vertrok net nog (om ${v.bevestigdOp.toLocaleTimeString('nl-BE', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit' })}). Wacht enkele minuten voor je ze opnieuw stuurt.` };
      }
      if (!this.mail.geconfigureerd()) {
        const fout = 'De mail is nog niet ingesteld (SMTP op Render).';
        await this.prisma.verkoop.update({ where: { id: v.id }, data: { bevestigingFout: fout } });
        return { ok: false, fout };
      }
      const zaak = await this.zaak(v.juridischeVersie);
      const m = klantMail(await this.alsMailGegevens(v), zaak);
      const na = await this.prisma.verkoop.update({ where: { id: v.id }, data: { bevestigingPogingen: { increment: 1 }, bevestigingLaatstePoging: new Date() }, select: { bevestigingPogingen: true } });
      try {
        await this.mail.verstuur({ naar: v.bestelEmail, onderwerp: m.onderwerp, html: m.html, tekst: m.tekst, antwoordAan: zaak.email && EMAIL.test(zaak.email) ? zaak.email : undefined });
      } catch (e) {
        const fout = (e instanceof Error ? e.message : String(e)).slice(0, 300) || 'Onbekende fout.';
        this.log.warn(`Bevestiging van ${v.bestelnummer ?? v.id} niet verstuurd (poging ${na.bevestigingPogingen}): ${zonderAdressen(fout)}`);
        await this.prisma.verkoop.update({ where: { id: v.id }, data: { bevestigingFout: fout } });
        // Was dit de laatste automatische poging (de 8ste, of de volgende valt mogelijk buiten de
        // 2 dagen), dan stopt het automatisch proberen en moet het personeel het weten: één
        // melding in de agenda.
        const volgende = Date.now() + wachtNaPoging(na.bevestigingPogingen) + CONTROLE_MS;
        const laatste = na.bevestigingPogingen >= MAX_BEVESTIG_POGINGEN || volgende > v.datum.getTime() + BEVESTIG_VENSTER_MS;
        if (!personeel && laatste) {
          if (na.bevestigingPogingen < MAX_BEVESTIG_POGINGEN) await this.prisma.verkoop.update({ where: { id: v.id }, data: { bevestigingPogingen: MAX_BEVESTIG_POGINGEN } });
          await this.meldMislukteBevestiging(v, fout, na.bevestigingPogingen);
        }
        return { ok: false, fout };
      }
      const bevestigdOp = new Date();
      await this.prisma.verkoop.update({ where: { id: v.id }, data: { bevestigdOp, bevestigingFout: null } });
      return { ok: true, bevestigdOp };
    } finally {
      this.bevestigtNu.delete(verkoopId);
    }
  }

  private async meldMislukteBevestiging(v: VerkoopVoorMail, fout: string, pogingen: number) {
    const bestelnummer = v.bestelnummer ?? bestelnummerVan(v.id);
    await this.prisma.agendaItem.create({
      data: {
        dag: brusselVandaag(), soort: 'NOTITIE', bron: 'WEBSHOP', gelezen: false, status: 'OPEN', locatie: 'WINKEL', categorie: 'BOODSCHAPPEN', aangemaaktDoor: 'website',
        titel: `Bevestiging niet gemaild: ${v.bestelNaam || bestelnummer}`,
        omschrijving: `Bestelling ${bestelnummer}: de bevestigingsmail naar ${v.bestelEmail} lukte na ${pogingen} ${pogingen === 1 ? 'poging' : 'pogingen'} niet (${fout.slice(0, 200)}). Ze wordt niet meer automatisch geprobeerd. Kijk het e-mailadres en de mail na, en stuur ze vanuit Bestellingen.`,
        klantNaam: v.bestelNaam, klantEmail: v.bestelEmail, klantTelefoon: v.bestelTelefoon,
      },
    }).catch((e) => this.log.warn(`Agenda: ${e instanceof Error ? e.message : e}`));
  }

  // Personeel, vanuit Bestellingen: de bevestiging mailen (vertrok ze intussen al, dan niet nog
  // eens), of uitdrukkelijk opnieuw sturen (opnieuw = true).
  async bevestigOpnieuw(verkoopId: string, opnieuw: unknown) {
    const r = await this.bevestig(String(verkoopId), opnieuw === true, true);
    if (!r.ok) throw new BadRequestException(r.fout ?? 'Versturen mislukt.');
    return { ok: true, bevestigdOp: r.bevestigdOp, alVerstuurd: !!r.alVerstuurd };
  }

  // Een bevestiging die niet vertrok (mailserver even weg, of mail pas later ingesteld) wordt
  // automatisch opnieuw geprobeerd, telkens dubbel zo lang wachten (hooguit 8 keer, samen een
  // kleine dag), voor bestellingen van de laatste 2 dagen. Daarna staat er een melding in de
  // agenda en kan het personeel ze in Bestellingen nog zelf versturen.
  private async herhaalBevestigingen() {
    if (!this.mail.geconfigureerd()) return;
    const nu = Date.now();
    const open = await this.prisma.verkoop.findMany({
      where: {
        kanaal: 'WEBSHOP', terugbetalingVanId: null, betaald: true, geannuleerd: false, bevestigdOp: null,
        bestelEmail: { not: null }, bevestigingPogingen: { lt: MAX_BEVESTIG_POGINGEN },
        datum: { gte: new Date(nu - BEVESTIG_VENSTER_MS) },
        OR: [{ status: null }, { status: { not: 'GEANNULEERD' } }],
      },
      select: { id: true, bevestigingPogingen: true, bevestigingLaatstePoging: true }, orderBy: { datum: 'asc' }, take: 200,
    });
    // Een halve minuut speling: de controle loopt niet op de seconde om de 10 minuten.
    const aanDeBeurt = open.filter((v) => !v.bevestigingLaatstePoging || nu - v.bevestigingLaatstePoging.getTime() >= wachtNaPoging(v.bevestigingPogingen) - 30_000);
    for (const { id } of aanDeBeurt.slice(0, 20)) await this.bevestig(id);
  }

  // De melding van een nieuwe bestelling voor de winkel: hooguit één keer per bestelling (ook als
  // Mollie de webhook en de terugkeerpagina tegelijk stuurt), bewaard zodra ze vertrok.
  // Antwoorden op de melding gaat naar de klant.
  private async meldAanWinkel(verkoopId: string) {
    if (!this.mail.geconfigureerd() || this.meldtNu.has(verkoopId)) return;
    this.meldtNu.add(verkoopId);
    try {
      const { naar } = await this.meldingen();
      if (!naar.length) return;
      const v = await this.prisma.verkoop.findUnique({ where: { id: verkoopId }, include: { lijnen: MAIL_LIJNEN } });
      if (!v || v.winkelGemeldOp || v.kanaal !== 'WEBSHOP' || v.terugbetalingVanId || !v.betaald) return;
      const b = await this.alsMailGegevens(v);
      const m = winkelMail(b, await this.zaak(v.juridischeVersie));
      await this.mail.verstuur({ naar, onderwerp: m.onderwerp, html: m.html, tekst: m.tekst, antwoordAan: EMAIL.test(b.email) ? b.email : undefined });
      await this.prisma.verkoop.update({ where: { id: v.id }, data: { winkelGemeldOp: new Date() } });
    } finally {
      this.meldtNu.delete(verkoopId);
    }
  }

  // Een melding aan de winkel die niet vertrok (storing, herstart van de server, of mail pas net
  // ingesteld) nog 2 uur lang opnieuw proberen; daarna is ze niet meer nuttig: de bestelling
  // staat in Bestellingen en in de agenda.
  private async herhaalWinkelMeldingen() {
    if (!this.mail.geconfigureerd() || !(await this.meldingen()).naar.length) return;
    const open = await this.prisma.verkoop.findMany({
      where: {
        kanaal: 'WEBSHOP', terugbetalingVanId: null, betaald: true, geannuleerd: false, winkelGemeldOp: null,
        datum: { gte: new Date(Date.now() - WINKEL_VENSTER_MS) },
        OR: [{ status: null }, { status: { not: 'GEANNULEERD' } }],
      },
      select: { id: true }, orderBy: { datum: 'asc' }, take: 20,
    });
    for (const { id } of open) await this.meldAanWinkel(id);
  }

  // Wie een melding krijgt van elke nieuwe bestelling: standaard het e-mailadres van de website
  // (Website → contact), of een eigen adres; hooguit 3. Uit = geen melding.
  async meldingen() {
    const [i, contact] = await Promise.all([
      this.prisma.instelling.findUnique({ where: { sleutel: SLEUTEL_MELDINGEN } }),
      this.prisma.siteTekst.findUnique({ where: { sleutel: 'contact_email' } }),
    ]);
    let aan = true;
    let email: string | null = null;
    let gewijzigdDoor: string | null = null;
    let gewijzigdOp: string | null = null;
    try {
      const w = i ? (JSON.parse(i.waarde) as { aan?: unknown; email?: unknown; door?: unknown; op?: unknown }) : {};
      aan = w.aan !== false;
      email = typeof w.email === 'string' && w.email.trim() ? w.email.trim() : null;
      gewijzigdDoor = typeof w.door === 'string' ? w.door : null;
      gewijzigdOp = typeof w.op === 'string' ? w.op : null;
    } catch { /* standaard */ }
    const standaard = contact?.waarde?.trim() || null;
    const naar = aan ? adressen(email ?? standaard ?? '').filter((a) => EMAIL.test(a)).slice(0, 3) : [];
    return { aan, email, standaard, naar, mailIngesteld: this.mail.geconfigureerd(), afzender: this.mail.status().afzender, gewijzigdDoor, gewijzigdOp };
  }

  // Enkel met toegang "Instellingen" (zie de controller): de melding bevat klantgegevens.
  async zetMeldingen(input: { aan?: unknown; email?: unknown }, door: string | null = null) {
    if (typeof input?.aan !== 'boolean') throw new BadRequestException('Ongeldige waarde voor aan.');
    if (input.email !== undefined && input.email !== null && typeof input.email !== 'string') throw new BadRequestException('Ongeldig e-mailadres.');
    const ruw = String(input.email ?? '').trim();
    if (ruw.length > 300) throw new BadRequestException('Dat is te lang.');
    const lijst = adressen(ruw);
    if (lijst.length > 3 || lijst.some((a) => a.length > 200 || !EMAIL.test(a))) throw new BadRequestException('Geef één tot drie geldige e-mailadressen, gescheiden door een komma.');
    const waarde = JSON.stringify({ aan: input.aan, email: lijst.length ? lijst.join(', ') : null, door, op: new Date().toISOString() });
    await this.prisma.instelling.upsert({ where: { sleutel: SLEUTEL_MELDINGEN }, create: { sleutel: SLEUTEL_MELDINGEN, waarde }, update: { waarde } });
    return this.meldingen();
  }

  // Voor Bestellingen: kan er gemaild worden?
  mailStatus() {
    return { geconfigureerd: this.mail.geconfigureerd() };
  }

  // Voorbeeld van de bevestiging en de melding, met artikels uit de webshop en een verzonnen
  // klant: zo kan de zaak nakijken wat een klant krijgt, ook zonder bestelling of mailserver.
  async voorbeeld() {
    const producten = await this.prisma.product.findMany({
      where: WEBSHOP_WHERE, take: 3, orderBy: { naam: 'asc' },
      select: {
        naam: true, eenheid: true, verkoopprijs: true, btwTarief: { select: { percentage: true } },
        statiegeld: { select: { naam: true, verkoopprijs: true, btwTarief: { select: { percentage: true } } } },
      },
    });
    const lijn = (naam: string, eenheid: string, prijs: number, aantal: number, btw: number, isStatiegeld: boolean): BestelLijn => {
      const totaal = lijnCent(prijs, aantal) / 100;
      return { naam, aantal, eenheid, eenheidsprijs: prijs, totaal, btw, btwBedrag: Math.round((totaal - totaal / (1 + btw / 100)) * 100) / 100, isStatiegeld, isLevering: false };
    };
    const lijnen: BestelLijn[] = [];
    for (const p of producten) {
      const aantal = p.eenheid === 'KG' ? 0.5 : 2;
      lijnen.push(lijn(p.naam, p.eenheid, Number(p.verkoopprijs), aantal, Number(p.btwTarief.percentage), false));
      if (p.statiegeld && p.eenheid !== 'KG') lijnen.push(lijn(p.statiegeld.naam, 'STUK', Number(p.statiegeld.verkoopprijs), aantal, Number(p.statiegeld.btwTarief.percentage), true));
    }
    if (!lijnen.length) lijnen.push(lijn('Voorbeeldartikel', 'STUK', 12.5, 2, 6, false));
    const { dagen } = await this.beschikbareDagen();
    const b: BestelMailGegevens = {
      bestelnummer: 'W-VOORBEELD', besteldOp: new Date(), naam: 'Voorbeeld Klant', email: 'klant@voorbeeld.be', telefoon: '0470 12 34 56', adres: null,
      leverwijze: 'AFHALEN', gewensteDag: dagen.find((d) => d.afhalen)?.iso ?? plusDagen(brusselVandaag(), 2), gewensteTijd: null,
      totaal: lijnen.reduce((s, l) => s + Math.round(l.totaal * 100), 0) / 100, test: false, lijnen,
    };
    // Zoals bij een echte bestelling van vandaag: de teksten van vandaag zijn die van de bestelling.
    const zaak = { ...(await this.zaak()), tekstenVanBestelling: true };
    return { klant: klantMail(b, zaak), winkel: winkelMail(b, zaak) };
  }

  // Beheer: alle webshop-bestellingen (nieuwste eerst), met wat er al terugbetaald is.
  async bestellingen() {
    const rijen = await this.prisma.verkoop.findMany({
      where: { kanaal: 'WEBSHOP', terugbetalingVanId: null },
      include: {
        klant: { select: { naam: true, email: true, telefoon: true, adres: true } },
        lijnen: { select: { productId: true, aantal: true, eenheidsprijs: true, product: { select: { naam: true, eenheid: true, isStatiegeld: true, interneCode: true } } } },
      },
      orderBy: { datum: 'desc' },
      take: 500,
    });
    const terug = await this.prisma.verkoop.findMany({
      where: { terugbetalingVanId: { in: rijen.map((o) => o.id) } },
      select: { terugbetalingVanId: true, totaal: true, lijnen: { select: { productId: true, aantal: true } } },
    });
    return rijen.map((o) => {
      const eigen = terug.filter((t) => t.terugbetalingVanId === o.id);
      const terugPerProduct: Record<string, number> = {};
      for (const l of eigen.flatMap((t) => t.lijnen)) terugPerProduct[l.productId] = (terugPerProduct[l.productId] ?? 0) - Number(l.aantal);
      return {
        ...o,
        bestelnummer: o.bestelnummer ?? bestelnummerVan(o.id),
        terugbetaald: -eigen.reduce((s, t) => s + Number(t.totaal), 0),
        terugPerProduct,
        kanTerugbetalen: o.betaald && isMollieBetaling(o.betaalRef),
      };
    });
  }

  // Annuleren van een niet-betaalde (oudere) bestelling boekt de stock terug; een betaalde
  // bestelling loopt via terugbetalen. Geannuleerd is definitief.
  async updateStatus(id: string, status: string) {
    if (!STATUSSEN.includes(status)) throw new BadRequestException('Onbekende status.');
    const bestaand = await this.prisma.verkoop.findUnique({ where: { id }, select: { kanaal: true, geannuleerd: true, status: true, terugbetalingVanId: true } });
    if (!bestaand || bestaand.kanaal !== 'WEBSHOP' || bestaand.terugbetalingVanId) throw new NotFoundException('Bestelling niet gevonden.');
    if ((bestaand.geannuleerd || bestaand.status === 'GEANNULEERD') && status !== 'GEANNULEERD') throw new BadRequestException('Een geannuleerde bestelling kan je niet heropenen; plaats een nieuwe bestelling.');
    if (status === 'GEANNULEERD' && !bestaand.geannuleerd) await this.sales.annuleer(id, 'Webshopbestelling geannuleerd');
    const v = await this.prisma.verkoop.update({ where: { id }, data: { status } });
    await this.agenda.syncWebshopStatus(id, status).catch(() => undefined);
    return v;
  }

  // Betaalt (een deel van) een bestelling terug via Mollie en boekt dat als negatieve verkoop
  // op de dag van de terugbetaling, zoals een retour aan de kassa. Een afgesloten dag blijft
  // zo ongewijzigd. Alles terugbetaald = de bestelling is geannuleerd.
  async terugbetalen(id: string, gevraagd: { productId: string; aantal: number }[]) {
    const o = await this.prisma.verkoop.findUnique({ where: { id }, include: { lijnen: { include: { product: { select: { naam: true, eenheid: true } } } } } });
    if (!o || o.kanaal !== 'WEBSHOP' || o.terugbetalingVanId) throw new NotFoundException('Bestelling niet gevonden.');
    if (!o.betaald || !isMollieBetaling(o.betaalRef)) throw new BadRequestException('Deze bestelling is niet via Mollie betaald.');
    if (!Array.isArray(gevraagd) || !gevraagd.length) throw new BadRequestException('Kies wat je wil terugbetalen.');

    const eerder = await this.prisma.verkoop.findMany({ where: { terugbetalingVanId: id }, select: { totaal: true, lijnen: { select: { productId: true, aantal: true } } } });
    const alTerug = new Map<string, number>();
    for (const l of eerder.flatMap((t) => t.lijnen)) alTerug.set(l.productId, (alTerug.get(l.productId) ?? 0) - Number(l.aantal));
    const rest = (productId: string, besteld: number) => Math.round((besteld - (alTerug.get(productId) ?? 0)) * 1000) / 1000;

    const lijnen = gevraagd.map((g) => {
      const l = o.lijnen.find((x) => x.productId === String(g?.productId ?? ''));
      if (!l) throw new BadRequestException('Dat artikel staat niet op deze bestelling.');
      const aantal = Number(g.aantal);
      if (!Number.isFinite(aantal) || aantal <= 0 || aantal > rest(l.productId, Number(l.aantal)) + 0.0001) throw new BadRequestException(`Van ${l.product.naam} kan je nog ${rest(l.productId, Number(l.aantal))} terugbetalen.`);
      if (l.product.eenheid !== 'KG' && !Number.isInteger(aantal)) throw new BadRequestException(`${l.product.naam} betaal je per stuk terug.`);
      return { productId: l.productId, aantal, prijs: Number(l.eenheidsprijs) };
    });
    // Zelfde berekening als de boeking hieronder, zodat Mollie en de dagontvangsten gelijk lopen.
    const centen = -lijnen.reduce((s, l) => s + lijnCent(l.prijs, -l.aantal), 0);
    if (centen <= 0) throw new BadRequestException('Er valt niets terug te betalen.');

    const bestelnummer = o.bestelnummer ?? bestelnummerVan(o.id);
    const sleutel = createHash('sha256').update(JSON.stringify([id, eerder.length, lijnen])).digest('hex');
    let terugbetaling;
    try {
      terugbetaling = await this.mollie.terugbetalen(o.betaalRef as string, centen / 100, `Terugbetaling ${bestelnummer}`, sleutel);
    } catch (e) {
      throw new BadRequestException(`Mollie deed de terugbetaling niet: ${e instanceof Error ? e.message : 'onbekende fout'}`);
    }

    try {
      const ticket = await this.sales.afrekenen(
        { lijnen: lijnen.map((l) => ({ productId: l.productId, aantal: -l.aantal })), kanaal: 'WEBSHOP', betaalwijze: o.testBetaling ? undefined : 'ONLINE', leverwijze: o.leverwijze ?? undefined, status: 'TERUGBETALING', idempotencyKey: `mollie:${terugbetaling.id}` },
        { vastePrijzen: new Map(lijnen.map((l) => [l.productId, l.prijs])), geenVoorraad: o.testBetaling },
      );
      await this.prisma.verkoop.update({
        where: { id: ticket.id },
        data: { betaald: true, betaalRef: terugbetaling.id, testBetaling: o.testBetaling, terugbetalingVanId: id, bestelnummer, bestelNaam: o.bestelNaam, telDag: o.testBetaling ? null : await this.telDagVoorNu() },
      });
    } catch (e) {
      this.log.error(`Terugbetaling ${terugbetaling.id} van ${bestelnummer} (€ ${(centen / 100).toFixed(2)}) niet geboekt: ${e instanceof Error ? e.message : e}`);
      throw new BadRequestException(`Mollie betaalt € ${(centen / 100).toFixed(2)} terug, maar dat kon niet in de kassa geboekt worden (${terugbetaling.id}). Geef dit door aan de beheerder.`);
    }

    const volledig = o.lijnen.every((l) => rest(l.productId, Number(l.aantal)) - (lijnen.find((x) => x.productId === l.productId)?.aantal ?? 0) <= 0.0001);
    if (volledig) {
      await this.prisma.verkoop.update({ where: { id }, data: { status: 'GEANNULEERD' } });
      await this.agenda.syncWebshopStatus(id, 'GEANNULEERD').catch(() => undefined);
    }
    if (o.bestelEmail) this.stuurMail(o.bestelEmail, `Terugbetaling van je bestelling ${bestelnummer} bij Marché`, `<p>We betalen je ${euro(centen / 100)} terug voor bestelling ${bestelnummer}. Je krijgt het bedrag terug via dezelfde betaalmethode; dat kan enkele werkdagen duren.</p>`);
    return { ok: true, bedrag: centen / 100, volledig, mollieStatus: terugbetaling.status };
  }
}
