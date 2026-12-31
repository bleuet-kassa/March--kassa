import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { Betaalwijze, GebruikerRol, Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { VerkoopfacturenService } from '../verkoopfacturen/verkoopfacturen.service';
import { ScradaService } from '../scrada/scrada.service';
import { volgendCadeaubonnummer } from '../common/cadeaubonnummer';
import { boekdatumVan } from '../common/kassadag';
import { betaalNaam } from '../common/betaalnaam';

// Wettelijke cash-limiet in België: max. €3.000 contant per transactie.
const CASH_LIMIET = 3000;

// Eén verkoopregel zoals de kassa ze aanlevert: enkel wat + hoeveel.
// De server bepaalt zelf prijs en BTW (nooit vertrouwen op de client). prijs = de stukprijs die
// de kassa toonde: verschilt die van de prijs nu, dan wordt er niet afgerekend (409
// PRIJS_GEWIJZIGD) en ziet de kassier eerst de nieuwe prijs. Ze wordt enkel zelf aangerekend bij een
// verkoop uit de offline-wachtrij: die is al betaald aan de prijs van toen.
export type AfrekenLijn = { productId: string; aantal: number; kortingPct?: number; bedrag?: number; prijs?: number };

export type AfrekenInput = {
  lijnen: AfrekenLijn[];
  betaalwijze?: Betaalwijze; // optioneel bij webshop (betalen bij afhaling/levering)
  // Gesplitste betaling (max. 2 betaalwijzen), elk met een bedrag. Een bedrag mag
  // negatief zijn (teveel dat via een andere betaalwijze wordt terugbetaald).
  betalingen?: { betaalwijze: Betaalwijze; bedrag: number }[];
  ontvangen?: number; // enkel bij CASH, om het wisselgeld te berekenen
  gebruikerId?: string;
  kortingReden?: string; // bv. "Personeel 20%" — reden van de korting
  verkoopKortingPct?: number; // verkoopbrede korting (0-100%), los van de lijnkorting
  // webshop-velden
  kanaal?: 'KASSA' | 'WEBSHOP';
  klantId?: string;
  leverwijze?: string; // AFHALEN | LEVEREN
  status?: string; // NIEUW | ... (webshopbestelling)
  // "op rekening": geboekt op een bedrijf + personeelslid
  rekeningBedrijfId?: string;
  rekeningLidId?: string;
  // offline-buffer: unieke sleutel; bestaat de verkoop al, dan geven we die terug
  idempotencyKey?: string;
  // Komt uit de wachtrij van de kassa: al betaald terwijl de server niet bereikbaar was. Dan telt de
  // stukprijs die toen op het scherm stond (`prijs`), ook als die intussen gewijzigd is.
  offline?: boolean;
  // Factuur gewenst (klant met BTW-nummer): bestaand "op rekening"-bedrijf, bestaande
  // klant, of een nieuwe klant. De factuur zelf wordt later aangemaakt (per ticket).
  factuur?: { bedrijfId?: string; klantId?: string; klant?: { naam: string; btwNummer?: string; email?: string; adres?: string; telefoon?: string } };
};

// Enkel voor interne aanroepen (webshop na een betaling); komt nooit uit een verzoek.
export type AfrekenIntern = {
  vastePrijzen?: Map<string, number>; // stukprijs per product zoals ze betaald werd (kan intussen gewijzigd zijn)
  geenVoorraad?: boolean;             // testbetaling: de stock blijft ongemoeid
};

// Werk met centen om afrondingsfouten met kommagetallen te vermijden.
const naarCent = (n: number) => Math.round(n * 100);
const naarEuro = (c: number) => c / 100;
const r2 = (n: number) => Math.round(n * 100) / 100;
// Wat van een verkoop nodig is om te weten wat ze bijdraagt aan "per betaalwijze" van haar dag.
type TeltInDag = {
  betaalwijze: Betaalwijze | null; buitenDagontvangsten: boolean; rekeningBedrijfId: string | null; klantId: string | null; factuurGewenst: boolean;
  betalingen: { betaalwijze: Betaalwijze; bedrag: number | Prisma.Decimal }[];
  lijnen: { lijnTotaal: Prisma.Decimal | null; eenheidsprijs: Prisma.Decimal; aantal: Prisma.Decimal }[];
};
// Bedragen per betaalwijze: q bij p optellen (maal 1) of ervan aftrekken (maal -1). Wat op nul uitkomt, valt weg.
type PerBetaalwijze = Record<string, number>;
const telOp = (p: PerBetaalwijze, q: PerBetaalwijze, maal: 1 | -1): PerBetaalwijze => {
  const uit: PerBetaalwijze = {};
  for (const k of Object.keys({ ...p, ...q })) {
    const b = r2(Number(p[k] ?? 0) + maal * Number(q[k] ?? 0));
    if (Math.abs(b) >= 0.005) uit[k] = b;
  }
  return uit;
};
const zelfdeBedragen = (p: PerBetaalwijze, q: PerBetaalwijze) => !Object.keys(telOp(p, q, -1)).length;
const alsLijst = (p: PerBetaalwijze) => Object.entries(p).map(([betaalwijze, bedrag]) => ({ betaalwijze, bedrag }));
// Wat er met de dagafsluiting gebeurde na een correctie van de betaalwijze op een afgesloten dag.
export type DagCorrectie = {
  boekdatum: string;
  aangepast: boolean;
  reden?: 'IN_SCRADA' | 'VOOR_STARTDATUM' | 'GEEN_ONTVANGST' | 'BEDRIJF_OP_FACTUUR' | 'ONGEWIJZIGD';
  // De dag telt zoveel meer (+) of minder (-) dan haar verkopen, los van deze correctie.
  afwijking?: { betaalwijze: string; bedrag: number }[];
};
// Lijntotaal in centen voor een stukprijs zonder korting of afronding (zoals in de webshop).
export const lijnCent = (prijs: number, aantal: number) => Math.round(naarCent(prijs) * aantal);

// Rondt een bedrag (in centen) naar boven af op een stap (bv. 5 cent of 100 =
// hele euro) — op de grootte, zodat een retour (negatief) symmetrisch afrondt.
// Bv. naarBoven(447, 5) -> 450, naarBoven(-442, 5) -> -445, naarBoven(2347, 100) -> 2400.
const naarBoven = (cent: number, stap: number) => {
  const teken = cent < 0 ? -1 : 1;
  return teken * Math.ceil(Math.abs(cent) / stap) * stap;
};

@Injectable()
export class SalesService {
  constructor(private prisma: PrismaService, private facturen: VerkoopfacturenService, private scrada: ScradaService) {}

  // Rekent een verkoop af: schrijft de verkoop + lijnen weg, verlaagt de
  // winkelstock en berekent de BTW per lijn. Alles in één transactie zodat
  // een verkoop nooit half wordt bewaard.
  async afrekenen(input: AfrekenInput, intern: AfrekenIntern = {}) {
    const { lijnen, betaalwijze, betalingen, ontvangen, gebruikerId, kortingReden, kanaal, klantId, leverwijze, status, rekeningBedrijfId, rekeningLidId, idempotencyKey, factuur } = input;
    // Verkoopbrede korting (geldt op elke lijn, bovenop een eventuele lijnkorting).
    const verkoopKorting = Math.min(Math.max(Number(input.verkoopKortingPct) || 0, 0), 100);

    if (!lijnen?.length) {
      throw new BadRequestException('Geen verkoopregels.');
    }

    // Al eerder verwerkt (bv. een offline verkoop die opnieuw gesynct wordt)?
    // Geef dan gewoon het bestaande ticket terug, zonder dubbel te boeken.
    if (idempotencyKey) {
      const bestaande = await this.prisma.verkoop.findUnique({
        where: { idempotencyKey },
        include: { lijnen: { include: { product: true } }, gebruiker: true, betalingen: true },
      });
      if (bestaande) return this.metTicket(bestaande, ontvangen, await this.tegoedbonVan(bestaande.id), await this.cadeaubonnenVan(bestaande.id));
    }

    // De kassa is (voorlopig) enkel voor de winkel: bepaal de winkel-
    // onderneming (niet-importeur) en de winkellocatie.
    const onderneming = await this.prisma.onderneming.findFirst({
      where: { isImporteur: false },
    });
    if (!onderneming) {
      throw new NotFoundException('Geen winkel-onderneming gevonden.');
    }
    const locatie = await this.prisma.stockLocatie.findFirst({
      where: { type: 'WINKEL', actief: true },
    });
    if (!locatie) {
      throw new NotFoundException('Geen actieve winkellocatie gevonden.');
    }

    // Producten ophalen (met BTW-tarief) en regels valideren.
    const productIds = [...new Set(lijnen.map((l) => l.productId))];
    const producten = await this.prisma.product.findMany({
      where: { id: { in: productIds } },
      include: { btwTarief: true },
    });
    const perId = new Map(producten.map((p) => [p.id, p]));

    let totaalCent = 0;
    // Verkochte cadeaubonnen (bedrag in centen, één per stuk): komen met een nummer in het register.
    const teMakenBonnen: number[] = [];
    const gewijzigdePrijzen: { productId: string; naam: string; was: number; nu: number }[] = [];
    const lijnData = lijnen.map((l) => {
      const product = perId.get(l.productId);
      if (!product) {
        throw new NotFoundException(`Onbekend product: ${l.productId}`);
      }
      // Een negatief aantal is een retour/correctie (trekt af, ook van een
      // lopende rekening); enkel 0 of een niet-getal is ongeldig.
      if (!l.aantal || Number.isNaN(Number(l.aantal))) {
        throw new BadRequestException(`Ongeldig aantal voor ${product.naam}.`);
      }
      // verkoopprijs is de consumentenprijs INCL. BTW.
      const pct = Number(product.btwTarief.percentage);
      const isCadeaubon = product.interneCode === 'CADEAU';
      // korting per lijn (0-100%): verlaagt de effectieve stukprijs.
      // Statiegeld: vast bedrag — nooit korting (lijn noch verkoopbreed) en geen afronding.
      // Cadeaubon: ook nooit korting (anders verkoop je geld met korting); de bon is het betaalde bedrag waard.
      const isStatiegeld = product.isStatiegeld;
      const geenKorting = isStatiegeld || isCadeaubon;
      const korting = geenKorting ? 0 : Math.min(Math.max(Number(l.kortingPct) || 0, 0), 100);
      const lijnVerkoopKorting = geenKorting ? 0 : verkoopKorting;
      // "Diversen"/vrij-bedrag: enkel producten met vrijePrijs mogen een eigen
      // bedrag meesturen (kassier tikt het in). Anders altijd de vaste prijs.
      const vrij = product.vrijePrijs && Number(l.bedrag) > 0;
      const isKg = product.eenheid === 'KG';
      const aanKassa = (kanaal ?? 'KASSA') === 'KASSA';
      const betaald = input.offline === true && aanKassa && !vrij && !isCadeaubon && Number(l.prijs) >= 0 ? Number(l.prijs) : undefined;
      const vast = intern.vastePrijzen?.get(product.id) ?? betaald;
      let stukCent = vast != null ? naarCent(vast) : vrij ? naarCent(Number(l.bedrag)) : naarCent(Number(product.verkoopprijs));
      // Afronding naar boven aan de kassa (geen extra bedrag; niet in de webshop):
      //  - cadeaubon: op hele euro (nooit centen)
      //  - stukproduct/diversen: op 5 cent, op de stukprijs
      //  - weegproduct: op 5 cent, maar op het gewogen lijntotaal (zie hieronder)
      if (aanKassa && isCadeaubon) stukCent = naarBoven(stukCent, 100);
      else if (aanKassa && !isKg && !isStatiegeld) stukCent = naarBoven(stukCent, 5);
      // De kassa toonde een andere stukprijs (intussen gewijzigd): eerst tonen, niet aanrekenen.
      if (aanKassa && !vrij && vast == null && l.prijs != null && Number.isFinite(Number(l.prijs)) && naarCent(Number(l.prijs)) !== stukCent) {
        gewijzigdePrijzen.push({ productId: product.id, naam: product.naam, was: Number(l.prijs), nu: naarEuro(stukCent) });
      }
      const aantal = l.aantal; // bedrag is de stukprijs; aantal telt (ook bij diversen)
      // Verkochte cadeaubon: per stuk één bon met een eigen nummer. Een retour (negatief aantal)
      // maakt geen bon; een bon laten vervallen gebeurt in het cadeaubonregister.
      if (isCadeaubon && Number(aantal) > 0) {
        if (!Number.isInteger(Number(aantal))) throw new BadRequestException('Een cadeaubon verkoop je per stuk.');
        if (stukCent <= 0) throw new BadRequestException('Geef het bedrag van de cadeaubon.');
        for (let i = 0; i < Number(aantal); i++) teMakenBonnen.push(stukCent);
      }
      // Eerst de lijnkorting, dan de verkoopbrede korting (gestapeld).
      const naLijnKortingCent = stukCent * (1 - korting / 100);
      const effUnitCent = Math.round(naLijnKortingCent * (1 - lijnVerkoopKorting / 100));
      let brutoCent = Math.round(effUnitCent * aantal);
      // Weegproduct: het gewogen lijntotaal (prijs/kg × gewicht) op 5 cent afronden.
      if (aanKassa && isKg) brutoCent = naarBoven(brutoCent, 5);
      // BTW uit een incl.-prijs: btw = bruto - bruto / (1 + pct/100)
      const exclCent = Math.round(brutoCent / (1 + pct / 100));
      const btwCent = brutoCent - exclCent;
      totaalCent += brutoCent;

      return {
        productId: product.id,
        aantal: new Prisma.Decimal(aantal),
        eenheidsprijs: new Prisma.Decimal(naarEuro(effUnitCent)),
        // Exact aangerekend lijntotaal (voor ticket + dagafsluiting; vermijdt
        // cent-verschillen bij weegproducten waar eenheidsprijs × aantal afwijkt).
        lijnTotaal: new Prisma.Decimal(naarEuro(brutoCent)),
        inkoopprijs: product.inkoopprijs ?? null, // momentopname voor margeberekening
        kortingPct: korting > 0 ? new Prisma.Decimal(korting) : null,
        btwPercentage: product.btwTarief.percentage,
        btwBedrag: new Prisma.Decimal(naarEuro(btwCent)),
      };
    });

    if (gewijzigdePrijzen.length) {
      const euroNl = (n: number) => `€ ${n.toFixed(2).replace('.', ',')}`;
      const uniek = [...new Map(gewijzigdePrijzen.map((g) => [g.productId, g])).values()];
      throw new ConflictException({
        code: 'PRIJS_GEWIJZIGD',
        prijzen: uniek.map((g) => ({ productId: g.productId, prijs: g.nu })), // de kassa zet ze meteen op het ticket
        message: `De prijs is intussen gewijzigd: ${uniek.slice(0, 3).map((g) => `${g.naam} ${euroNl(g.was)} → ${euroNl(g.nu)}`).join(', ')}${uniek.length > 3 ? ` en nog ${uniek.length - 3}` : ''}. Er is niets afgerekend.`,
      });
    }

    const totaal = naarEuro(totaalCent);

    // Betaling(en) bepalen: bij een gesplitste betaling moeten de deelbedragen
    // samen exact het totaal zijn (een deelbedrag mag negatief zijn = terugbetaald
    // teveel). Anders: één betaling met het volledige totaal op de gekozen betaalwijze.
    let betaalLijnen: { betaalwijze: Betaalwijze; bedrag: number }[] = [];
    if (betalingen && betalingen.length) {
      betaalLijnen = this.leesBetalingen(betalingen, totaal);
    } else if (betaalwijze) {
      betaalLijnen = this.leesBetalingen([{ betaalwijze, bedrag: totaal }], totaal);
    }
    // Hoofdbetaalwijze (voor weergave/terugvalwaarde): de eerste betaling.
    const hoofdBetaalwijze = betaalLijnen[0]?.betaalwijze ?? betaalwijze ?? null;

    // Factuur gewenst: de klant (met BTW-nummer) bepalen. Een "op rekening"-bedrijf
    // wordt daarvoor als Klant (B2B) hergebruikt/aangemaakt — de verkoop zelf blijft
    // gewoon betaald aan de kassa (dus niet "open op rekening").
    let factuurKlantId: string | null = null;
    // Op rekening op naam van een klant (geen betaling nu, geen bedrijf met personeelslid).
    const opRekeningKlant = !!factuur && !betaalwijze && !(betalingen && betalingen.length) && !rekeningBedrijfId;
    if (factuur) {
      const normBtw = (s?: string | null) => (s ? s.replace(/[\s.]/g, '').toUpperCase() : null);
      const vindOfMaak = async (naam: string, btw: string | null, email?: string | null, adres?: string | null, telefoon?: string | null) => {
        // Bestaande klant hergebruiken: op BTW-nummer, anders op naam (zonder dubbels aan te maken).
        const bestaand = btw
          ? await this.prisma.klant.findFirst({ where: { btwNummer: btw } })
          : await this.prisma.klant.findFirst({ where: { naam: { equals: naam.trim(), mode: 'insensitive' }, OR: [{ type: 'B2B' }, { telefoon: { not: null } }, { facturen: { some: {} } }] } });
        if (bestaand) {
          // Ontbrekende gegevens aanvullen (e-mail/adres/telefoon) zonder bestaande te overschrijven.
          const aanvulling: { email?: string; adres?: string; telefoon?: string } = {};
          if (!bestaand.email && email?.trim()) aanvulling.email = email.trim();
          if (!bestaand.adres && adres?.trim()) aanvulling.adres = adres.trim();
          if (!bestaand.telefoon && telefoon?.trim()) aanvulling.telefoon = telefoon.trim();
          if (Object.keys(aanvulling).length) await this.prisma.klant.update({ where: { id: bestaand.id }, data: aanvulling });
          return bestaand.id;
        }
        // Met BTW-nummer = bedrijf (factuur naar Scrada); zonder = particulier op rekening (enkel in de kassa).
        const k = await this.prisma.klant.create({ data: { naam: naam.trim(), type: btw ? 'B2B' : 'PARTICULIER', btwNummer: btw, email: email?.trim() || null, adres: adres?.trim() || null, telefoon: telefoon?.trim() || null } });
        return k.id;
      };
      // Op rekening (geen betaling nu) met een nieuwe klant: voor- én achternaam, telefoon en adres
      // zijn verplicht — anders kan de rekening later niet opgevolgd/afgesloten worden.
      const opRekening = opRekeningKlant;
      if (factuur.bedrijfId) {
        const b = await this.prisma.rekeningBedrijf.findUnique({ where: { id: factuur.bedrijfId } });
        if (!b) throw new BadRequestException('Bedrijf voor de factuur niet gevonden.');
        factuurKlantId = await vindOfMaak(b.naam, normBtw(b.btwNummer), b.email, b.adres);
      } else if (factuur.klantId) {
        factuurKlantId = factuur.klantId;
      } else if (factuur.klant?.naam?.trim()) {
        const kl = factuur.klant;
        if (opRekening) {
          const ontbreekt: string[] = [];
          if (kl.naam.trim().split(/\s+/).length < 2) ontbreekt.push('voor- en achternaam');
          if (!kl.telefoon?.trim()) ontbreekt.push('telefoonnummer');
          if (!kl.adres?.trim()) ontbreekt.push('adres');
          if (ontbreekt.length) throw new BadRequestException(`Op rekening kan enkel met volledige klantgegevens: ${ontbreekt.join(', ')} ontbreekt.`);
        }
        factuurKlantId = await vindOfMaak(kl.naam, normBtw(kl.btwNummer), kl.email, kl.adres, kl.telefoon);
      } else {
        throw new BadRequestException('Geef een klant (bedrijf, bewaarde klant of nieuwe klant) voor de factuur/rekening.');
      }
    }

    // Maandbudget op rekening: wat dit personeelslid deze kalendermaand al kocht
    // (niet-geannuleerd, gefactureerd of niet) + deze verkoop mag het ingestelde
    // maandbudget niet overschrijden. Geen budget ingesteld = geen limiet.
    if (rekeningLidId) {
      const lid = await this.prisma.rekeningLid.findUnique({ where: { id: rekeningLidId } });
      if (lid?.budget != null) {
        const nu = new Date();
        const som = await this.prisma.verkoop.aggregate({
          _sum: { totaal: true },
          where: { rekeningLidId, geannuleerd: false, datum: { gte: new Date(nu.getFullYear(), nu.getMonth(), 1) } },
        });
        const verbruikt = Number(som._sum.totaal ?? 0);
        const budget = Number(lid.budget);
        if (verbruikt + totaal > budget + 0.005) {
          throw new BadRequestException(
            `Maandbudget van ${lid.naam} overschreden: deze maand al € ${verbruikt.toFixed(2)} + deze verkoop € ${totaal.toFixed(2)} ` +
            `= € ${(verbruikt + totaal).toFixed(2)}, maandbudget € ${budget.toFixed(2)} (nog € ${Math.max(0, budget - verbruikt).toFixed(2)} beschikbaar).`,
          );
        }
      }
    }

    // Cash-limiet €3.000 (wettelijk).
    if (betaalwijze === 'CASH' && totaal > CASH_LIMIET) {
      throw new BadRequestException(
        `Cash betaling van € ${totaal.toFixed(2)} overschrijdt de wettelijke limiet van € ${CASH_LIMIET}.`,
      );
    }

    const verkoop = await this.prisma.$transaction(async (tx) => {
      const v = await tx.verkoop.create({
        data: {
          ondernemingId: onderneming.id,
          locatieId: locatie.id,
          gebruikerId: gebruikerId ?? null,
          klantId: factuurKlantId ?? klantId ?? null,
          // Factuur per ticket enkel als er nu betaald wordt. Op rekening: de aankoop
          // blijft open op naam en wordt later gebundeld (maandfactuur / bij betaling).
          factuurGewenst: !!factuur && !opRekeningKlant,
          kanaal: kanaal ?? 'KASSA',
          betaalwijze: hoofdBetaalwijze,
          leverwijze: leverwijze ?? null,
          status: status ?? null,
          rekeningBedrijfId: rekeningBedrijfId ?? null,
          rekeningLidId: rekeningLidId ?? null,
          totaal: new Prisma.Decimal(totaal),
          kortingReden: kortingReden ?? null,
          verkoopKortingPct: verkoopKorting > 0 ? new Prisma.Decimal(verkoopKorting) : null,
          idempotencyKey: idempotencyKey ?? null,
          lijnen: { create: lijnData },
          betalingen: betaalLijnen.length
            ? { create: betaalLijnen.map((b) => ({ betaalwijze: b.betaalwijze, bedrag: new Prisma.Decimal(b.bedrag) })) }
            : undefined,
        },
        include: { lijnen: { include: { product: true } }, gebruiker: true, betalingen: true },
      });

      // Winkelstock verlagen. Bestaat er nog geen voorraadregel voor dit
      // product op deze locatie, dan maken we ze aan (kan negatief worden —
      // dat is een signaal dat de stock niet klopte, niet een blokkering).
      for (const l of lijnen) {
        // Diversen/cadeaubon (vrijePrijs) en statiegeld hebben geen voorraad — overslaan.
        if (intern.geenVoorraad || perId.get(l.productId)?.vrijePrijs || perId.get(l.productId)?.isStatiegeld) continue;
        await tx.voorraad.upsert({
          where: {
            productId_locatieId: { productId: l.productId, locatieId: locatie.id },
          },
          create: {
            productId: l.productId,
            locatieId: locatie.id,
            aantal: new Prisma.Decimal(-l.aantal),
          },
          update: { aantal: { decrement: l.aantal } },
        });
      }

      // Verkochte cadeaubonnen meteen in het register, in dezelfde transactie: lukt het niet, dan
      // is er ook geen verkoop (en een tweede keer dezelfde verkoop geeft geen tweede bon).
      for (const cent of teMakenBonnen) {
        const nummer = await volgendCadeaubonnummer(tx);
        await tx.cadeaubon.create({
          data: { nummer, bedrag: new Prisma.Decimal(naarEuro(cent)), soort: 'CADEAUBON', verkoopId: v.id, gebruikerId: gebruikerId ?? null },
        });
      }

      return v;
    });

    // Factuur bij een betaald ticket: meteen aanmaken (nummer toekennen), zodat ze
    // direct bij Boekhouding → Verkoopfacturen klaarstaat. Een fout hier mag de
    // verkoop zelf nooit blokkeren (de factuur wordt dan later alsnog aangemaakt).
    // Op rekening: géén factuur nu — de aankoop blijft open en wordt gebundeld.
    if (factuur && !opRekeningKlant) {
      try { await this.facturen.maakVoorVerkoop(verkoop.id); }
      catch (e) { console.warn(`Ticketfactuur voor verkoop ${verkoop.id} niet aangemaakt: ${e instanceof Error ? e.message : e}`); }
    }
    // Terugbetaling als TEGOEDBON (betaalwijze Cadeaubon met een negatief bedrag, bv. leeggoed
    // zonder nieuwe aankoop): de bon komt in het cadeaubon-register en op het ticket.
    const tegoedBedrag = Math.round(-betaalLijnen.filter((b) => b.betaalwijze === 'CADEAUBON' && b.bedrag < 0).reduce((s, b) => s + b.bedrag, 0) * 100) / 100;
    if (tegoedBedrag > 0) {
      try { await this.maakTegoedbon(verkoop.id, tegoedBedrag, gebruikerId); }
      catch (e) { console.warn(`Tegoedbon voor verkoop ${verkoop.id} niet aangemaakt: ${e instanceof Error ? e.message : e}`); }
    }
    return this.metTicket(verkoop, ontvangen, await this.tegoedbonVan(verkoop.id), await this.cadeaubonnenVan(verkoop.id));
  }

  // De cadeaubonnen die met deze verkoop verkocht werden (voor op het ticket en de pop-up aan de kassa).
  private async cadeaubonnenVan(verkoopId: string) {
    const bonnen = await this.prisma.cadeaubon.findMany({ where: { verkoopId, soort: 'CADEAUBON' }, orderBy: { nummer: 'asc' } });
    return bonnen.map((b) => ({ nummer: b.nummer, bedrag: Number(b.bedrag), geannuleerd: b.geannuleerd }));
  }

  // Een verkoop annuleren of verwijderen laat haar bonnen vervallen. Is er al een ingewisseld,
  // dan kan het niet meer: dat geld is al uitgegeven in de winkel.
  private async bonnenVanVerkoopMogenVervallen(verkoopId: string) {
    const bonnen = await this.prisma.cadeaubon.findMany({ where: { verkoopId, geannuleerd: false } });
    const gebruikt = bonnen.filter((b) => b.ingewisseld);
    if (gebruikt.length) {
      throw new BadRequestException(`Deze verkoop bevat ${gebruikt.length === 1 ? 'een bon die' : 'bonnen die'} al ingewisseld ${gebruikt.length === 1 ? 'is' : 'zijn'} (${gebruikt.map((b) => b.nummer).join(', ')}). Annuleren of verwijderen kan daarom niet meer.`);
    }
  }

  // Tegoedbon TB00001… in het cadeaubon-register (soort TEGOED), gekoppeld aan de verkoop.
  private async maakTegoedbon(verkoopId: string, bedrag: number, gebruikerId?: string) {
    const bestaat = await this.prisma.cadeaubon.findFirst({ where: { verkoopId, soort: 'TEGOED' } });
    if (bestaat) return bestaat;
    let n = (await this.prisma.cadeaubon.count({ where: { soort: 'TEGOED' } })) + 1;
    for (let poging = 0; poging < 20; poging++, n++) {
      const nummer = 'TB' + String(n).padStart(5, '0');
      try {
        return await this.prisma.cadeaubon.create({ data: { nummer, bedrag: new Prisma.Decimal(bedrag), soort: 'TEGOED', verkoopId, gebruikerId: gebruikerId ?? null } });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue; // nummer bestaat al -> volgende
        throw e;
      }
    }
    throw new BadRequestException('Geen vrij tegoedbonnummer gevonden.');
  }
  private async tegoedbonVan(verkoopId: string) {
    const b = await this.prisma.cadeaubon.findFirst({ where: { verkoopId, soort: 'TEGOED' } });
    return b ? { nummer: b.nummer, bedrag: Number(b.bedrag) } : null;
  }

  // Lijst van recente verkopen (voor het terugvinden/herafdrukken van tickets).
  async recente(datum?: string) {
    let where: Prisma.VerkoopWhereInput = {};
    if (datum) {
      const start = new Date(`${datum}T00:00:00`);
      const eind = new Date(start);
      eind.setDate(eind.getDate() + 1);
      where = { datum: { gte: start, lt: eind } };
    }
    const rows = await this.prisma.verkoop.findMany({
      where,
      include: {
        gebruiker: true, betalingen: { select: { betaalwijze: true, bedrag: true } }, _count: { select: { lijnen: true } },
        klant: { select: { naam: true, btwNummer: true } }, rekeningBedrijf: { select: { naam: true } }, rekeningLid: { select: { naam: true } },
        factuur: { select: { id: true, nummer: true, bron: true, betaalstatus: true, betaalwijze: true, betaaldBedrag: true, totaalIncl: true, scradaStatus: true } },
      },
      orderBy: { datum: 'desc' },
      take: 200,
    });
    return rows.map((v) => {
      // Op rekening = niet betaald (geen betaalwijze) en op naam (bedrijf of klant).
      const opRekening = !v.betaalwijze && !!(v.rekeningBedrijfId || v.klantId);
      const klantNaam = v.rekeningBedrijf ? `${v.rekeningBedrijf.naam}${v.rekeningLid ? ' · ' + v.rekeningLid.naam : ''}` : v.klant?.naam ?? v.bestelNaam ?? null;
      return {
        id: v.id,
        datum: v.datum,
        totaal: Number(v.totaal),
        betaalwijze: v.betaalwijze,
        betalingen: v.betalingen.map((b) => ({ betaalwijze: b.betaalwijze, bedrag: Number(b.bedrag) })),
        kanaal: v.kanaal,
        leverwijze: v.leverwijze,
        verkoper: v.gebruiker?.naam ?? null,
        aantalLijnen: v._count.lijnen,
        afgesloten: v.afgesloten,
        geannuleerd: v.geannuleerd,
        // Factuur/rekening-status (wordt bijgewerkt zodra de bundelfactuur of de betaling er is).
        opRekening,
        klantNaam,
        factuurGewenst: v.factuurGewenst,
        factuur: v.factuur ? {
          id: v.factuur.id, nummer: v.factuur.nummer, bron: v.factuur.bron,
          betaalstatus: v.factuur.betaalstatus, betaalwijze: v.factuur.betaalwijze,
          betaald: Number(v.factuur.betaaldBedrag), totaal: Number(v.factuur.totaalIncl),
          naarScrada: v.factuur.scradaStatus !== 'NIET_NODIG', inScrada: v.factuur.scradaStatus === 'VERSTUURD',
        } : null,
      };
    });
  }

  // Annuleert (schrapt) een verkoop: telt niet meer mee in de dagafsluiting of
  // omzet en de voorraad wordt teruggeboekt. Kan niet meer als de verkoop al in
  // een afgesloten dagafsluiting (Z-rapport) zit — dat is wettelijk onwijzigbaar.
  async annuleer(id: string, reden?: string) {
    const verkoop = await this.prisma.verkoop.findUnique({
      where: { id },
      include: { lijnen: { include: { product: true } } },
    });
    if (!verkoop) throw new NotFoundException('Verkoop niet gevonden.');
    if (verkoop.geannuleerd) throw new BadRequestException('Deze verkoop is al geannuleerd.');
    if (verkoop.afgesloten) throw new BadRequestException('Deze verkoop zit al in een afgesloten dagafsluiting en kan niet meer geannuleerd worden.');
    // Annuleren zonder geld terug zou de ontvangsten en Mollie uit elkaar laten lopen.
    if (verkoop.betaald && verkoop.betaalRef?.startsWith('tr_')) throw new BadRequestException('Deze bestelling is online betaald: annuleren kan enkel via Terugbetalen op het scherm Bestellingen.');
    await this.bonnenVanVerkoopMogenVervallen(id);

    const bij = await this.prisma.$transaction(async (tx) => {
      // Voorraad terugboeken (spiegelbeeld van het afrekenen): diversen/vrijePrijs
      // hebben geen voorraad. Het teken van l.aantal (negatief bij retour) klopt vanzelf.
      for (const l of verkoop.lijnen) {
        if (l.product?.vrijePrijs || l.product?.isStatiegeld) continue;
        if (!verkoop.locatieId) continue;
        await tx.voorraad.upsert({
          where: { productId_locatieId: { productId: l.productId, locatieId: verkoop.locatieId } },
          create: { productId: l.productId, locatieId: verkoop.locatieId, aantal: new Prisma.Decimal(Number(l.aantal)) },
          update: { aantal: { increment: Number(l.aantal) } },
        });
      }
      // Cadeau- en tegoedbonnen uit deze verkoop vervallen (niet meer inwisselbaar).
      await tx.cadeaubon.updateMany({ where: { verkoopId: id, geannuleerd: false }, data: { geannuleerd: true, geannuleerdOp: new Date() } });
      return tx.verkoop.update({
        where: { id },
        data: { geannuleerd: true, geannuleerdOp: new Date(), geannuleerdReden: reden ?? null },
        include: { lijnen: { include: { product: true } }, gebruiker: true, betalingen: true },
      });
    });
    return this.metTicket(bij, undefined, await this.tegoedbonVan(id), await this.cadeaubonnenVan(id));
  }

  // Verifieert dat het opgegeven wachtwoord van een (actieve) beheerder is.
  // Geeft de naam van die beheerder terug.
  private async beheerderCheck(wachtwoord: string): Promise<string> {
    const admins = await this.prisma.gebruiker.findMany({
      where: { actief: true, rol: { in: [GebruikerRol.BEHEER, GebruikerRol.BEHEERDER] } },
      select: { naam: true, wachtwoordHash: true },
    });
    for (const a of admins) {
      if (await bcrypt.compare(wachtwoord ?? '', a.wachtwoordHash)) return a.naam;
    }
    // Bewust 403 (niet 401): een fout beheerderswachtwoord mag de kassasessie
    // NIET uitloggen (de globale 401-interceptor stuurt anders terug naar login).
    throw new ForbiddenException('Beheerderswachtwoord ontbreekt of is onjuist.');
  }

  // De deelbetalingen nakijken: hoogstens twee, samen exact het totaal. Een deel mag negatief zijn
  // (een teveel dat anders terugbetaald wordt), maar maaltijdcheques geef je nooit terug.
  private leesBetalingen(delen: { betaalwijze: Betaalwijze; bedrag: number }[], totaal: number) {
    if (delen.length > 2) throw new BadRequestException('Maximaal 2 betaalwijzen per verkoop.');
    if (delen.some((b) => !Object.values(Betaalwijze).includes(b?.betaalwijze))) throw new BadRequestException('Ongeldige betaalwijze.');
    const som = delen.reduce((s, b) => s + Number(b.bedrag), 0);
    if (!(Math.abs(som - totaal) <= 0.01)) {
      throw new BadRequestException(`De betalingen (€ ${som.toFixed(2)}) komen niet overeen met het te betalen totaal (€ ${totaal.toFixed(2)}).`);
    }
    if (delen.some((b) => b.betaalwijze === 'MAALTIJDCHEQUE' && Number(b.bedrag) < 0)) throw new BadRequestException('Met maaltijdcheques kan je niet terugbetalen.');
    return delen.map((b) => ({ betaalwijze: b.betaalwijze, bedrag: Math.round(Number(b.bedrag) * 100) / 100 }));
  }

  // Wijzigt de betaalwijze van een bestaande verkoop (bv. verkeerd aangeduid), eventueel in twee
  // delen (bv. een stuk met maaltijdcheques). Vereist het beheerderswachtwoord (bevestiging +
  // autorisatie); mag ook voor reeds afgesloten verkopen. Staat die dag nog niet in Scrada, dan
  // schuift het bedrag in de bewaarde dagafsluiting mee naar de nieuwe betaalwijze; staat ze er
  // al in, dan blijft de dagafsluiting zoals ze was en past de beheerder het in Scrada aan.
  async wijzigBetaalwijze(id: string, betaalwijze: Betaalwijze, wachtwoord: string, delen?: { betaalwijze: Betaalwijze; bedrag: number }[], ingelogd?: string | null) {
    const beheerder = await this.beheerderCheck(wachtwoord);
    const bij = await this.prisma.$transaction(async (tx) => {
      // Eén wijziging tegelijk per verkoop: twee keer dezelfde correctie (dubbele klik) mag de
      // dagafsluiting geen twee keer verschuiven. Daarom alles lezen nadat de verkoop vastligt.
      await tx.$queryRaw`SELECT id FROM "Verkoop" WHERE id = ${id} FOR UPDATE`;
      const verkoop = await tx.verkoop.findUnique({
        where: { id },
        include: { betalingen: true, factuur: { select: { betaaldBedrag: true } }, lijnen: { select: { lijnTotaal: true, eenheidsprijs: true, aantal: true } } },
      });
      if (!verkoop) throw new NotFoundException('Verkoop niet gevonden.');
      const totaal = Number(verkoop.totaal);
      const betalingen = this.leesBetalingen(Array.isArray(delen) && delen.length ? delen : [{ betaalwijze, bedrag: totaal }], totaal);
      // Op rekening, en al gefactureerd of in een afgesloten dag: dat geld komt binnen via Open rekeningen.
      // Hier wijzigen zou het bedrag overal laten verdwijnen, of twee keer laten tellen.
      const opRekening = verkoop.kanaal === 'KASSA' && !verkoop.betaalwijze && !!(verkoop.rekeningBedrijfId || verkoop.klantId);
      if (opRekening && (verkoop.afgesloten || verkoop.gefactureerd || verkoop.factuurId)) {
        throw new BadRequestException('Deze aankoop staat op rekening en is al gefactureerd of in een afgesloten dag geteld. Een particulier betaalt via Open rekeningen, een bedrijf betaalt zijn factuur met een overschrijving.');
      }
      // Die betaling telt al mee op haar eigen dag: het ticket ook nog op betaald zetten, telt het geld dubbel.
      if (Number(verkoop.factuur?.betaaldBedrag ?? 0) !== 0) {
        throw new BadRequestException('Op de rekening van dit ticket is al betaald via Open rekeningen. De betaalwijze van het ticket blijft dus zoals ze is.');
      }
      // Bij een terugbetaling als tegoedbon hoort een bon in het register: die verandert hier niet mee.
      const tegoedCent = (d: { betaalwijze: Betaalwijze; bedrag: number | Prisma.Decimal }[]) =>
        d.reduce((s, b) => s + (b.betaalwijze === 'CADEAUBON' ? Math.min(0, Math.round(Number(b.bedrag) * 100)) : 0), 0);
      const was = verkoop.betalingen.length ? verkoop.betalingen : verkoop.betaalwijze ? [{ betaalwijze: verkoop.betaalwijze, bedrag: totaal }] : [];
      if (tegoedCent(was) !== tegoedCent(betalingen)) {
        throw new BadRequestException('Bij een terugbetaling als tegoedbon hoort een bon in het register. Annuleer deze verkoop en geef ze opnieuw in, dan klopt dat register ook.');
      }
      // De bedragen per betaalwijze gaan mee: daarmee rekent de dagafsluiting. De factuur van dit ticket volgt.
      const v = await tx.verkoop.update({
        where: { id },
        data: { betaalwijze: betalingen[0].betaalwijze, betalingen: { deleteMany: {}, create: betalingen.map((b) => ({ betaalwijze: b.betaalwijze, bedrag: new Prisma.Decimal(b.bedrag) })) } },
        include: { lijnen: { include: { product: true } }, gebruiker: true, betalingen: true },
      });
      await this.facturen.werkTicketfactuurBij(id, tx);
      const dag = verkoop.afgesloten && verkoop.dagafsluitingId ? await this.schuifInDagafsluiting(tx, verkoop, betalingen, { beheerder, ingelogd: ingelogd ?? null }) : null;
      return { v, dag };
    });
    return { ...this.metTicket(bij.v), dagafsluiting: bij.dag };
  }

  // Wat een verkoop bijdraagt aan "per betaalwijze" van haar dagafsluiting, precies zoals de
  // dagafsluiting dat telt (DagafsluitingService.bouwRapport). Eigen gebruik en aankopen van
  // bedrijven op factuur tellen daar niet mee: dan null.
  private bijdrage(v: TeltInDag): Record<string, number> | null {
    if (v.betaalwijze === 'EIGEN_REKENING' || v.buitenDagontvangsten) return null;
    const per: Record<string, number> = {};
    if (v.betalingen.length) {
      for (const b of v.betalingen) per[b.betaalwijze] = r2((per[b.betaalwijze] ?? 0) + Number(b.bedrag));
      return per;
    }
    const incl = v.lijnen.reduce((s, l) => s + (l.lijnTotaal != null ? Number(l.lijnTotaal) : r2(Number(l.eenheidsprijs) * Number(l.aantal))), 0);
    per[v.betaalwijze ?? ((v.rekeningBedrijfId || v.klantId || v.factuurGewenst) ? 'OP_REKENING' : 'ONBEKEND')] = r2(incl);
    return per;
  }

  // "Per betaalwijze" van een afgesloten dag opnieuw tellen uit haar verkopen en de betalingen van
  // open rekeningen die erop meetelden, met dezelfde regels als bij het afsluiten.
  private async telPerBetaalwijze(tx: Prisma.TransactionClient, dagafsluitingId: string) {
    const verkopen = await tx.verkoop.findMany({
      where: { dagafsluitingId, geannuleerd: false },
      include: { betalingen: true, lijnen: { select: { lijnTotaal: true, eenheidsprijs: true, aantal: true } } },
    });
    const rekening = await tx.rekeningBetaling.findMany({ where: { dagafsluitingId } });
    const per: Record<string, number> = {};
    for (const v of verkopen) {
      for (const [k, b] of Object.entries(this.bijdrage(v) ?? {})) per[k] = r2((per[k] ?? 0) + b);
    }
    // Betaling van een open rekening: + op de gebruikte betaalwijze, - op "op rekening".
    for (const b of rekening) {
      for (const d of ((b.betalingen as unknown) as { betaalwijze: string; bedrag: number }[]) ?? []) per[d.betaalwijze] = r2((per[d.betaalwijze] ?? 0) + Number(d.bedrag));
      per.OP_REKENING = r2((per.OP_REKENING ?? 0) - Number(b.bedrag));
    }
    for (const k of Object.keys(per)) if (Math.abs(per[k]) < 0.005) delete per[k];
    return per;
  }

  // Een afgesloten dag die nog niet in Scrada staat (en vanaf de startdatum van Scrada telt):
  // het bedrag van dit ticket schuift in "per betaalwijze" mee naar de nieuwe betaalwijze. Het
  // totaal, de BTW en het aantal verkopen blijven wat ze waren: er verschuift enkel geld tussen
  // betaalwijzen. Elke correctie wordt bij de dagafsluiting genoteerd (wie, wanneer, welk
  // ticket, en de bedragen per betaalwijze voor en na).
  private async schuifInDagafsluiting(
    tx: Prisma.TransactionClient,
    voor: TeltInDag & { id: string; datum: Date; totaal: Prisma.Decimal; dagafsluitingId: string | null },
    betalingen: { betaalwijze: Betaalwijze; bedrag: number }[],
    wie: { beheerder: string; ingelogd: string | null }, // de beheerder die met zijn wachtwoord bevestigde, en wie er ingelogd was
  ): Promise<DagCorrectie | null> {
    if (!voor.dagafsluitingId) return null;
    await tx.$queryRaw`SELECT id FROM "Dagafsluiting" WHERE id = ${voor.dagafsluitingId} FOR UPDATE`;
    const a = await tx.dagafsluiting.findUnique({ where: { id: voor.dagafsluitingId } });
    if (!a) return null;
    const boekdatum = boekdatumVan(a);
    if (a.scradaStatus === 'VERSTUURD') return { boekdatum, aangepast: false, reden: 'IN_SCRADA' };
    // Dagen van vóór de startdatum gaan nooit naar Scrada: die staan al in de boekhouding.
    // Dezelfde grens als bij het versturen (ScradaDagboekService).
    const vanaf = await this.scrada.vanaf();
    if (!vanaf || a.tot < vanaf) return { boekdatum, aangepast: false, reden: 'VOOR_STARTDATUM' };
    if (voor.buitenDagontvangsten) return { boekdatum, aangepast: false, reden: 'BEDRIJF_OP_FACTUUR' };
    const oud = this.bijdrage(voor);
    const nieuw = this.bijdrage({ ...voor, betaalwijze: betalingen[0].betaalwijze, betalingen });
    // Naar eigen rekening: dan verandert de omzet van die dag. Dat schuift hier niet mee.
    if (!nieuw) return { boekdatum, aangepast: false, reden: 'GEEN_ONTVANGST' };

    // Opnieuw geteld uit de verkopen van die dag, nu met de nieuwe betaalwijze. Klopt de rest van
    // de dag, dan is het verschil met wat bewaard is precies wat de dag voor dit ticket telde.
    // Meestal is dat zijn oude betaalwijze. Werd het ticket vroeger al eens gewijzigd zonder dat de
    // dag mee schoof, dan is het de betaalwijze van toen: ook dat komt zo in orde.
    const was = ((a.perBetaalwijze as unknown) as PerBetaalwijze | null) ?? {};
    const herteld = await this.telPerBetaalwijze(tx, a.id);
    const telde = telOp(telOp(was, herteld, -1), nieuw, 1);
    const som = (p: PerBetaalwijze) => Math.round(Object.values(p).reduce((s, x) => s + Number(x), 0) * 100);
    const teken = som(nieuw) < 0 ? -1 : 1;
    const gewoon = !!oud && zelfdeBedragen(telde, oud);
    // Een ticket telt in hoogstens twee betaalwijzen, samen zijn totaal, en nooit als "op rekening".
    const vroeger = !gewoon && som(telde) === som(nieuw) && Object.keys(telde).length <= 2 && !('OP_REKENING' in telde) && Object.values(telde).every((b) => b * teken > 0);
    // Bij het afsluiten was dit ticket eigen rekening: de dag telt er niets voor.
    if (!gewoon && !vroeger && (!oud || !Object.keys(telde).length)) return { boekdatum, aangepast: false, reden: 'GEEN_ONTVANGST' };

    let per = herteld;
    let afwijking: PerBetaalwijze = {};
    if (!gewoon && !vroeger && oud) {
      // De rest van de dag telt anders dan haar verkopen (bv. een verkoop die na het afsluiten verwijderd
      // werd: de dag telt die nog mee). Dan verschuift enkel het bedrag van dit ticket. Telde de dag dat
      // bedrag niet eens bij die betaalwijze, dan is niet te weten wat er wel juist is: niets wijzigen.
      if (Object.entries(oud).some(([k, b]) => b > 0 && Number(was[k] ?? 0) < b - 0.005)) {
        const verschil = alsLijst(telOp(was, telOp(telOp(herteld, nieuw, -1), oud, 1), -1))
          .map((x) => `${betaalNaam(x.betaalwijze)} € ${Math.abs(x.bedrag).toFixed(2).replace('.', ',')} ${x.bedrag > 0 ? 'meer' : 'minder'}`).join(', ');
        throw new BadRequestException(`De dagafsluiting van ${boekdatum.split('-').reverse().join('/')} telt niet hetzelfde als de verkopen van die dag (${verschil}). De kassa kan dit ticket daarin niet juist verschuiven. Er is niets aangepast. Staat die dag in Scrada, dan kan je het ticket wel wijzigen: pas het dan ook daar aan.`);
      }
      per = telOp(telOp(was, oud, -1), nieuw, 1);
      afwijking = telOp(per, herteld, -1);
    }
    const extra = Object.keys(afwijking).length ? { afwijking: alsLijst(afwijking) } : {};
    if (zelfdeBedragen(was, per)) return { boekdatum, aangepast: false, reden: 'ONGEWIJZIGD', ...extra };
    const eerder = Array.isArray(a.correcties) ? (a.correcties as Prisma.JsonArray) : [];
    const correctie = {
      op: new Date().toISOString(), door: wie.beheerder, ...(wie.ingelogd && wie.ingelogd !== wie.beheerder ? { ingelogd: wie.ingelogd } : {}), verkoopId: voor.id, ticketOp: voor.datum.toISOString(), bedrag: Number(voor.totaal),
      van: alsLijst(vroeger || !oud ? telde : oud), naar: alsLijst(nieuw), perVoor: was, perNa: per, methode: gewoon ? 'verschoven' : vroeger ? 'gelijkgezet' : 'met afwijking', ...extra,
    };
    await tx.dagafsluiting.update({
      where: { id: a.id },
      data: { perBetaalwijze: per as Prisma.InputJsonValue, correcties: [...eerder, correctie] as Prisma.InputJsonValue },
    });
    return { boekdatum, aangepast: true, ...extra };
  }

  // Verwijdert een verkoop volledig uit het systeem (harde delete). De route is
  // afgeschermd met @Rollen('BEHEER','BEHEERDER'), dus enkel een ingelogde
  // beheerder komt hier. Mag ook voor een reeds afgesloten verkoop: het reeds
  // geregistreerde dagafsluitingsrapport blijft ongewijzigd (dat toont een
  // bewaarde momentopname), maar de onderliggende verkoop verdwijnt. De
  // beheerder past de wijziging dan ook in Scrada aan.
  async verwijder(id: string) {
    const verkoop = await this.prisma.verkoop.findUnique({
      where: { id },
      include: { lijnen: { include: { product: true } } },
    });
    if (!verkoop) throw new NotFoundException('Verkoop niet gevonden.');
    await this.bonnenVanVerkoopMogenVervallen(id);

    return this.prisma.$transaction(async (tx) => {
      // Cadeau- en tegoedbonnen uit deze verkoop vervallen; ze blijven zichtbaar in het register.
      await tx.cadeaubon.updateMany({ where: { verkoopId: id, geannuleerd: false }, data: { geannuleerd: true, geannuleerdOp: new Date() } });
      // Voorraad terugboeken, maar enkel als de verkoop nog NIET geannuleerd was
      // (bij een annulatie is de stock al teruggeboekt — anders zou hij dubbel tellen).
      if (!verkoop.geannuleerd) {
        for (const l of verkoop.lijnen) {
          if (l.product?.vrijePrijs || l.product?.isStatiegeld) continue;
          if (!verkoop.locatieId) continue;
          await tx.voorraad.upsert({
            where: { productId_locatieId: { productId: l.productId, locatieId: verkoop.locatieId } },
            create: { productId: l.productId, locatieId: verkoop.locatieId, aantal: new Prisma.Decimal(Number(l.aantal)) },
            update: { aantal: { increment: Number(l.aantal) } },
          });
        }
      }
      // Betalingen verdwijnen via cascade; de lijnen hebben geen cascade en wissen we zelf.
      await tx.verkoopLijn.deleteMany({ where: { verkoopId: id } });
      await tx.verkoop.delete({ where: { id } });
      return { ok: true, id };
    });
  }

  // Haalt een bestaande verkoop op om het ticket opnieuw te tonen/printen.
  async ticket(id: string) {
    const verkoop = await this.prisma.verkoop.findUnique({
      where: { id },
      include: { lijnen: { include: { product: true } }, gebruiker: true, betalingen: true },
    });
    if (!verkoop) throw new NotFoundException('Verkoop niet gevonden.');
    return this.metTicket(verkoop, undefined, await this.tegoedbonVan(verkoop.id), await this.cadeaubonnenVan(verkoop.id));
  }

  // Bouwt het ticket-overzicht: BTW gegroepeerd per tarief + wisselgeld.
  private metTicket(
    verkoop: Prisma.VerkoopGetPayload<{
      include: { lijnen: { include: { product: true } }; gebruiker: true; betalingen: true };
    }>,
    ontvangen?: number,
    tegoedbon: { nummer: string; bedrag: number } | null = null,
    cadeaubonnen: { nummer: string; bedrag: number; geannuleerd: boolean }[] = [],
  ) {
    const perTarief = new Map<
      string,
      { percentage: number; maatstaf: number; btw: number }
    >();

    for (const l of verkoop.lijnen) {
      const pct = Number(l.btwPercentage);
      const bruto = l.lijnTotaal != null ? Number(l.lijnTotaal) : Number(l.eenheidsprijs) * Number(l.aantal);
      const btw = Number(l.btwBedrag);
      const key = pct.toFixed(2);
      const rij = perTarief.get(key) ?? { percentage: pct, maatstaf: 0, btw: 0 };
      rij.maatstaf += bruto - btw; // bedrag excl. BTW
      rij.btw += btw;
      perTarief.set(key, rij);
    }

    const btwOverzicht = [...perTarief.values()]
      .sort((a, b) => a.percentage - b.percentage)
      .map((r) => ({
        percentage: r.percentage,
        maatstaf: Math.round(r.maatstaf * 100) / 100,
        btw: Math.round(r.btw * 100) / 100,
      }));

    const totaal = Number(verkoop.totaal);
    const teruggeven =
      verkoop.betaalwijze === 'CASH' && ontvangen != null
        ? Math.round((ontvangen - totaal) * 100) / 100
        : null;

    // De opgeslagen lijnprijzen bevatten zowel de lijnkorting als de verkoopbrede
    // korting. Voor het ticket tonen we per lijn het bedrag ná lijnkorting maar
    // vóór de verkoopbrede korting; die laatste komt apart bij het totaal.
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const saleKorting = verkoop.verkoopKortingPct != null ? Number(verkoop.verkoopKortingPct) : 0;
    const saleFactor = 1 - saleKorting / 100;
    const lijnen = verkoop.lijnen.map((l) => {
      const aantal = Number(l.aantal);
      const finalLineTotal = l.lijnTotaal != null ? Number(l.lijnTotaal) : Number(l.eenheidsprijs) * aantal; // beide kortingen
      // Statiegeld en cadeaubonnen krijgen nooit de verkoopbrede korting -> ook niet terugrekenen.
      const metSaleKorting = saleKorting > 0 && !l.product.isStatiegeld && l.product.interneCode !== 'CADEAU';
      const lineKorting = l.kortingPct != null ? Number(l.kortingPct) : 0;
      // Bij 100% verkoopkorting valt er niets terug te rekenen (0 / 0): dan de prijs van het artikel.
      const naLijnTotal = !metSaleKorting ? finalLineTotal
        : saleFactor > 0 ? finalLineTotal / saleFactor
        : Number(l.product.verkoopprijs) * aantal * (1 - lineKorting / 100); // vóór verkoopkorting
      const origineelTotaal = lineKorting > 0 ? r2(naLijnTotal / (1 - lineKorting / 100)) : null;
      return {
        naam: l.product.naam,
        aantal,
        // De échte opgeslagen stuk-/kg-prijs (vóór verkoopkorting) tonen — niet
        // afleiden uit lijntotaal/aantal, want bij een afgerond weeg-lijntotaal
        // zou dat een verkeerde prijs/kg geven.
        eenheidsprijs: !metSaleKorting ? Number(l.eenheidsprijs) : saleFactor > 0 ? r2(Number(l.eenheidsprijs) / saleFactor) : Number(l.product.verkoopprijs),
        btwPercentage: Number(l.btwPercentage),
        totaal: r2(naLijnTotal),
        kortingPct: lineKorting > 0 ? lineKorting : null,
        origineelTotaal,
      };
    });
    const subtotaal = r2(lijnen.reduce((s, l) => s + l.totaal, 0));

    return {
      id: verkoop.id,
      datum: verkoop.datum,
      betaalwijze: verkoop.betaalwijze,
      // Gesplitste betaling: de deelbetalingen (betaalwijze + bedrag) voor op het ticket.
      betalingen: (verkoop.betalingen ?? []).map((b) => ({ betaalwijze: b.betaalwijze, bedrag: Number(b.bedrag) })),
      verkoper: verkoop.gebruiker?.naam ?? null,
      kortingReden: verkoop.kortingReden ?? null,
      verkoopKortingPct: saleKorting > 0 ? saleKorting : null,
      subtotaal,
      totaal,
      ontvangen: ontvangen ?? null,
      teruggeven,
      lijnen,
      btwOverzicht,
      tegoedbon, // tegoedbon uit een terugbetaling (nummer + bedrag), anders null
      cadeaubonnen, // verkochte cadeaubonnen (nummer + bedrag), om op de bon te schrijven
    };
  }
}
