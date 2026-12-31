import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { PushService } from '../push/push.service';
import { ScradaService } from '../scrada/scrada.service';
import { ScradaDagboekService } from '../scrada/scrada.dagboek.service';
import { VerkoopfacturenService } from '../verkoopfacturen/verkoopfacturen.service';
import { kassadag, boekdatumVan, TELT_IN_ONTVANGSTEN } from '../common/kassadag';
import { betaalNaam } from '../common/betaalnaam';

// Verkoop met lijnen + product-categorie + klant + betalingen (voor het rapport).
type VerkoopVol = Prisma.VerkoopGetPayload<{
  include: { lijnen: { include: { product: { include: { categorie: true } } } }; klant: true; betalingen: true; rekeningBedrijf: { select: { naam: true; btwNummer: true } } };
}>;

const LIJN_INCLUDE = { lijnen: { include: { product: { include: { categorie: true } } } }, klant: true, betalingen: true, rekeningBedrijf: { select: { naam: true, btwNummer: true } } } as const;

// Vanaf dit moment tellen bedrijfsfacturen mee op de dagafsluiting van hun dag (oudere
// facturen niet: hun aankopen stonden al in de dagontvangsten -> het verleden blijft gelijk).
export const FACTUREN_IN_DAGAFSLUITING_VANAF = new Date('2026-10-20T00:00:00+02:00');
// Handmatige aanduidingen ("gefactureerd buiten de kassa") tellen mee vanaf dit moment.
// Oudere aanduidingen tellen niet vanzelf mee op een latere dag; wissen en opnieuw
// aanduiden zet ze op de dag die dan open staat.
export const AANDUIDINGEN_IN_DAGAFSLUITING_VANAF = new Date('2026-11-02T22:45:00Z');

// Aankoop op rekening door een BEDRIJF (rekeningbedrijf, of klant met BTW-nummer): hoort
// niet in de dagontvangsten maar telt op de dag van de factuur. Een bedrijf dat direct
// betaalt, valt hier niet onder (die aankoop is een gewone ontvangst van die dag), en
// particulieren op rekening blijven ook in de dagontvangsten.
function isBedrijfOpFactuur(v: VerkoopVol) {
  const onbetaald = !v.betaalwijze && !(v.betalingen && v.betalingen.length);
  return onbetaald && !!(v.rekeningBedrijfId || (v.klantId && v.klant?.btwNummer));
}

const r2 = (n: number) => Math.round(n * 100) / 100;

type AanvraagRij = {
  id: string; status: string; totaal: Prisma.Decimal | number; aantalVerkopen: number;
  createdAt: Date; verlooptOp: Date; bevestigdOp: Date | null; dagafsluitingId: string | null;
  aangevraagdDoor?: { naam: string } | null;
};

@Injectable()
export class DagafsluitingService {
  constructor(
    private prisma: PrismaService,
    private push: PushService,
    private scrada: ScradaService,
    private dagboek: ScradaDagboekService,
    private facturen: VerkoopfacturenService,
  ) {}

  private async winkelLocatie() {
    const locatie = await this.prisma.stockLocatie.findFirst({
      where: { type: 'WINKEL', actief: true },
    });
    if (!locatie) throw new NotFoundException('Geen actieve winkellocatie.');
    return locatie;
  }
  private winkelOnderneming() {
    return this.prisma.onderneming.findFirst({ where: { isImporteur: false } });
  }

  // Betalingen van openstaande rekeningen die nog in geen dagafsluiting zitten.
  private async openRekeningBetalingen(tx?: Prisma.TransactionClient) {
    const rows = await (tx ?? this.prisma).rekeningBetaling.findMany({ where: { afgesloten: false }, orderBy: { datum: 'asc' } });
    return rows.map((b) => ({
      id: b.id,
      datum: b.datum,
      bedrag: Number(b.bedrag),
      betalingen: ((b.betalingen as unknown) as { betaalwijze: string; bedrag: number }[]) ?? [],
    }));
  }

  // Online betaald na de dagafsluiting: staat pas open vanaf de dag waarop het telt.
  private openVerkopen(locatieId: string, tx?: Prisma.TransactionClient) {
    return (tx ?? this.prisma).verkoop.findMany({
      where: { locatieId, afgesloten: false, geannuleerd: false, AND: [TELT_IN_ONTVANGSTEN, { OR: [{ telDag: null }, { telDag: { lte: kassadag(new Date()) } }] }] },
      include: LIJN_INCLUDE,
      orderBy: { datum: 'asc' },
    });
  }

  // Eén afsluiting = één kassadag. Staan er verkopen van meerdere dagen open (dag
  // vergeten af te sluiten), dan nemen we enkel de OUDSTE dag; de andere dagen
  // blijven open en worden daarna elk apart afgesloten (eigen nummer en datum).
  private splitsOudsteDag<T extends { datum: Date; telDag?: string | null }>(verkopen: T[]) {
    if (!verkopen.length) return { boekdatum: kassadag(new Date()), dagVerkopen: verkopen, resterendeDagen: [] as string[] };
    const dagVan = (v: T) => v.telDag ?? kassadag(v.datum);
    const [boekdatum, ...resterendeDagen] = [...new Set(verkopen.map(dagVan))].sort();
    return { boekdatum, dagVerkopen: verkopen.filter((v) => dagVan(v) === boekdatum), resterendeDagen };
  }

  // BTW per lijn: eenheidsprijs is incl. BTW; btwBedrag is de BTW van de lijn.
  private lijnBedragen(v: VerkoopVol) {
    let incl = 0;
    let btw = 0;
    const perTarief = new Map<string, { percentage: number; maatstaf: number; btw: number }>();
    for (const l of v.lijnen) {
      const pct = Number(l.btwPercentage);
      // Gebruik het exact aangerekende lijntotaal; enkel voor oudere lijnen zonder
      // dat veld herberekenen (en per lijn op de cent afronden), zodat de totalen
      // exact op het echt betaalde dagbedrag uitkomen.
      const lijnIncl = l.lijnTotaal != null ? Number(l.lijnTotaal) : r2(Number(l.eenheidsprijs) * Number(l.aantal));
      const lijnBtw = Number(l.btwBedrag);
      incl += lijnIncl;
      btw += lijnBtw;
      const key = pct.toFixed(2);
      const rij = perTarief.get(key) ?? { percentage: pct, maatstaf: 0, btw: 0 };
      rij.maatstaf += lijnIncl - lijnBtw;
      rij.btw += lijnBtw;
      perTarief.set(key, rij);
    }
    return { incl, btw, perTarief };
  }

  // Bouwt het volledige dagontvangsten-rapport uit een set verkopen.
  // Splitst wettelijk: particuliere ontvangsten (dagontvangstenboek) vs.
  // uitgereikte B2B-facturen (facturenboek) — die laatste apart, niet dubbel.
  private bouwRapport(
    verkopen: VerkoopVol[],
    meta: {
      volgnummer: number | null;
      vanaf: Date | null;
      tot: Date;
      verkoper: string | null;
      onderneming: { naam: string; ondernemingsnummer: string; btwNummer: string | null; adres: string | null } | null;
      locatie: string;
      // Betalingen van openstaande rekeningen aan de kassa in deze periode:
      // +bedrag op de betaalwijze, -bedrag op "op rekening" (totaal blijft gelijk).
      rekeningBetalingen?: { bedrag: number; betalingen: { betaalwijze: string; bedrag: number }[] }[];
      // Bedrijfsfacturen die op deze dag gemaakt werden (tellen mee in het dag-/maandtotaal,
      // niet in het dagontvangstenboek: de factuur zelf staat in het verkoopdagboek).
      facturen?: { ref: string; datum: string; klant: string; btwNummer: string | null; excl: number; btw: number; incl: number }[];
    },
  ) {
    const perBetaalwijze: Record<string, number> = {};
    const perBtw = new Map<string, { percentage: number; maatstaf: number; btw: number }>();
    const perCat = new Map<string, number>(); // categorie -> omzet incl. BTW (voor op het ticket; GEEN marge)
    let ontvExcl = 0, ontvBtw = 0, ontvIncl = 0, ontvAantal = 0;
    // "Eigen rekening" (eigen gebruik): apart bijgehouden, telt NIET als ontvangst/omzet.
    let eigenAantal = 0, eigenIncl = 0;
    // Bedrijven op factuur: apart vermeld, NIET in de dagontvangsten (komen op de factuur).
    const bedrijven = new Map<string, number>();
    let bedrijfAantal = 0, bedrijfIncl = 0;

    const facturen = meta.facturen ?? [];
    const facExcl = facturen.reduce((s, f) => s + f.excl, 0);
    const facBtw = facturen.reduce((s, f) => s + f.btw, 0);
    const facIncl = facturen.reduce((s, f) => s + f.incl, 0);

    // Eén dagontvangsten-ticket: alle winkelverkopen samen, met de BTW gewoon
    // uitgesplitst per tarief (6% / 21%) en de omzet per categorie.
    for (const v of verkopen) {
      const { incl, btw, perTarief } = this.lijnBedragen(v);
      // Eigen gebruik ("Eigen rekening"): apart, niet in de ontvangsten/omzet/BTW.
      if (v.betaalwijze === 'EIGEN_REKENING') {
        eigenAantal++; eigenIncl += incl;
        continue;
      }
      if (isBedrijfOpFactuur(v)) {
        bedrijfAantal++; bedrijfIncl += incl;
        const naam = v.rekeningBedrijf?.naam ?? v.klant?.naam ?? 'bedrijf';
        bedrijven.set(naam, r2((bedrijven.get(naam) ?? 0) + incl));
        continue;
      }
      ontvAantal++;
      ontvIncl += incl; ontvBtw += btw; ontvExcl += incl - btw;
      // Per betaalwijze: bij een gesplitste betaling elk deelbedrag bij de juiste
      // betaalwijze; anders het volledige bedrag. Verkopen zonder betaling(en) én
      // zonder betaalwijze zijn "op rekening" (later gefactureerd).
      if (v.betalingen && v.betalingen.length) {
        for (const b of v.betalingen) {
          perBetaalwijze[b.betaalwijze] = r2((perBetaalwijze[b.betaalwijze] ?? 0) + Number(b.bedrag));
        }
      } else {
        // Zonder betaling: op rekening (bedrijf, of klant/particulier via het rekeningvenster).
        const bw = v.betaalwijze ?? ((v.rekeningBedrijfId || v.klantId || v.factuurGewenst) ? 'OP_REKENING' : 'ONBEKEND');
        perBetaalwijze[bw] = r2((perBetaalwijze[bw] ?? 0) + incl);
      }
      for (const t of perTarief.values()) {
        const k = t.percentage.toFixed(2);
        const rij = perBtw.get(k) ?? { percentage: t.percentage, maatstaf: 0, btw: 0 };
        rij.maatstaf += t.maatstaf; rij.btw += t.btw;
        perBtw.set(k, rij);
      }
      for (const l of v.lijnen) {
        const cat = l.product.categorie?.naam ?? 'Overig';
        perCat.set(cat, (perCat.get(cat) ?? 0) + (l.lijnTotaal != null ? Number(l.lijnTotaal) : r2(Number(l.eenheidsprijs) * Number(l.aantal))));
      }
    }

    // Betalingen van openstaande rekeningen: verschuiving tussen betaalwijzen
    // (+ op de gebruikte betaalwijze, - op "op rekening"); de omzet/BTW wijzigt niet.
    const rb = meta.rekeningBetalingen ?? [];
    let rbTotaal = 0;
    const rbPerBetaalwijze: Record<string, number> = {};
    for (const b of rb) {
      rbTotaal += Number(b.bedrag);
      for (const d of b.betalingen) {
        perBetaalwijze[d.betaalwijze] = r2((perBetaalwijze[d.betaalwijze] ?? 0) + Number(d.bedrag));
        rbPerBetaalwijze[d.betaalwijze] = r2((rbPerBetaalwijze[d.betaalwijze] ?? 0) + Number(d.bedrag));
      }
      perBetaalwijze['OP_REKENING'] = r2((perBetaalwijze['OP_REKENING'] ?? 0) - Number(b.bedrag));
    }
    if (rb.length && Math.abs(perBetaalwijze['OP_REKENING'] ?? 0) < 0.005) delete perBetaalwijze['OP_REKENING'];

    const perBtwTarief = [...perBtw.values()]
      .sort((a, b) => a.percentage - b.percentage)
      .map((t) => ({ percentage: t.percentage, maatstaf: r2(t.maatstaf), btw: r2(t.btw) }));
    const perCategorie = [...perCat.entries()]
      .map(([categorie, omzetIncl]) => ({ categorie, omzetIncl: r2(omzetIncl) }))
      .sort((a, b) => b.omzetIncl - a.omzetIncl);

    return {
      volgnummer: meta.volgnummer,
      onderneming: meta.onderneming,
      locatie: meta.locatie,
      verkoper: meta.verkoper,
      vanaf: meta.vanaf,
      tot: meta.tot,
      // De dag die afgesloten wordt (eerste verkoop sinds de vorige afsluiting) — staat op het ticket.
      boekdatum: kassadag(meta.vanaf ?? meta.tot),
      dagontvangsten: {
        aantal: ontvAantal,
        perBetaalwijze,
        perBtwTarief,
        perCategorie,
        totaalExcl: r2(ontvExcl),
        totaalBtw: r2(ontvBtw),
        totaalIncl: r2(ontvIncl),
      },
      // Eigen gebruik: apart vermeld, telt niet mee in de dagontvangsten hierboven.
      eigenGebruik: { aantal: eigenAantal, incl: r2(eigenIncl) },
      // Bedrijven op factuur: apart vermeld, niet in de dagontvangsten (factuur volgt).
      bedrijvenOpFactuur: { aantal: bedrijfAantal, incl: r2(bedrijfIncl), perBedrijf: [...bedrijven.entries()].map(([naam, incl]) => ({ naam, incl })).sort((a, b) => a.naam.localeCompare(b.naam, 'nl')) },
      // Betalingen van openstaande rekeningen (verschuiving van "op rekening" naar de betaalwijze).
      rekeningBetalingen: { aantal: rb.length, totaal: r2(rbTotaal), perBetaalwijze: rbPerBetaalwijze },
      facturen,
      facturenTotaal: { aantal: facturen.length, excl: r2(facExcl), btw: r2(facBtw), incl: r2(facIncl) },
      algemeenTotaalIncl: r2(ontvIncl + facIncl),
    };
  }

  // Maandtotaal van de dagontvangsten: alle afgesloten dagen van dezelfde maand t.e.m.
  // `boekdatum` (+ `extra` voor de dag die nog niet bewaard is, bv. het voorbeeld).
  private async maandtotaal(boekdatum: string, extra = 0, client: Prisma.TransactionClient | PrismaService = this.prisma) {
    const maand = boekdatum.slice(0, 7);
    const rows = await client.dagafsluiting.findMany({
      where: { boekdatum: { startsWith: maand, lte: boekdatum } },
      select: { totaal: true, facturenTotaal: true },
    });
    // Dagontvangsten + bedrijfsfacturen van die dagen.
    return { maand, totaal: r2(rows.reduce((s, r) => s + Number(r.totaal) + Number(r.facturenTotaal ?? 0), 0) + extra), dagen: rows.length + (extra !== 0 ? 1 : 0) };
  }

  // Bedrijfsfacturen die nog op geen dagafsluiting staan en t.e.m. `boekdatum` gemaakt
  // werden, plus de maanden die handmatig als gefactureerd aangeduid werden. Het bedrag =
  // enkel de aankopen die NIET in de dagontvangsten stonden (anders telt het dubbel);
  // facturen van vóór deze regel en reeds getelde aankopen vallen zo vanzelf weg (het
  // verleden blijft gelijk).
  private async bedrijfsFacturen(boekdatum: string, nuBuiten: string[], client: Prisma.TransactionClient | PrismaService = this.prisma, dagafsluitingId?: string) {
    const rows = await client.verkoopfactuur.findMany({
      where: dagafsluitingId
        ? { dagafsluitingId }
        : { dagafsluitingId: null, bron: 'MAANDFACTUUR', createdAt: { gte: FACTUREN_IN_DAGAFSLUITING_VANAF } },
      include: { verkopen: { select: { id: true, buitenDagontvangsten: true } } },
      orderBy: { datum: 'asc' },
    });
    const uit: { id: string; ref: string; datum: string; klant: string; btwNummer: string | null; excl: number; btw: number; incl: number; verkoopIds?: string[] }[] = [];
    for (const f of rows) {
      if (!dagafsluitingId && kassadag(f.datum) > boekdatum) continue;
      const telt = new Set(f.verkopen.filter((v) => v.buitenDagontvangsten || nuBuiten.includes(v.id)).map((v) => v.id));
      const lijnen = ((f.lijnen as unknown) as { verkoopId: string; totaalIncl: number; btwBedrag: number }[] ?? []).filter((l) => telt.has(l.verkoopId));
      if (!lijnen.length) continue;
      const incl = r2(lijnen.reduce((s, l) => s + Number(l.totaalIncl), 0));
      const btw = r2(lijnen.reduce((s, l) => s + Number(l.btwBedrag), 0));
      uit.push({ id: f.id, ref: f.nummer, datum: kassadag(f.datum), klant: f.klantNaam, btwNummer: f.klantBtw, excl: r2(incl - btw), btw, incl });
    }

    // Handmatig als gefactureerd aangeduid (factuur buiten de kassa): per bedrijf, maand en referentie.
    const aangeduid = (await client.verkoop.findMany({
      where: dagafsluitingId
        ? { gefactureerdDagafsluitingId: dagafsluitingId }
        : { gefactureerd: true, factuurId: null, gefactureerdDagafsluitingId: null, geannuleerd: false, kanaal: 'KASSA', gefactureerdOp: { gte: AANDUIDINGEN_IN_DAGAFSLUITING_VANAF }, OR: [{ buitenDagontvangsten: true }, { id: { in: nuBuiten } }] },
      include: LIJN_INCLUDE,
      orderBy: { datum: 'asc' },
    })) as VerkoopVol[];
    const groepen = new Map<string, (typeof uit)[number] & { verkoopIds: string[] }>();
    for (const v of aangeduid) {
      if (!dagafsluitingId && (!isBedrijfOpFactuur(v) || kassadag(v.gefactureerdOp!) > boekdatum)) continue;
      const klant = v.rekeningBedrijf?.naam ?? v.klant?.naam ?? 'bedrijf';
      const maand = kassadag(v.datum).slice(0, 7);
      const ref = v.factuurReferentie ?? `buiten kassa ${maand}`;
      const sleutel = `${v.rekeningBedrijfId ?? v.klantId}|${maand}|${ref}`;
      const g = groepen.get(sleutel) ?? { id: `aangeduid:${sleutel}`, ref, datum: kassadag(v.gefactureerdOp ?? v.datum), klant, btwNummer: v.rekeningBedrijf?.btwNummer ?? v.klant?.btwNummer ?? null, excl: 0, btw: 0, incl: 0, verkoopIds: [] };
      const { incl, btw } = this.lijnBedragen(v);
      g.incl = r2(g.incl + incl); g.btw = r2(g.btw + btw); g.excl = r2(g.incl - g.btw);
      g.verkoopIds.push(v.id);
      groepen.set(sleutel, g);
    }
    uit.push(...groepen.values());
    return uit;
  }

  // Voorbeeld van het dagontvangsten-rapport (nog niet afgesloten).
  async overzicht() {
    const [locatie, onderneming] = await Promise.all([this.winkelLocatie(), this.winkelOnderneming()]);
    const alle = await this.openVerkopen(locatie.id);
    const { boekdatum, dagVerkopen: verkopen, resterendeDagen } = this.splitsOudsteDag(alle);
    // Rekeningbetalingen tot en met deze dag gaan mee; latere wachten op hun eigen dag.
    const rekeningBetalingen = (await this.openRekeningBetalingen()).filter((b) => kassadag(b.datum) <= boekdatum);
    const bedrijfIds = (verkopen as VerkoopVol[]).filter((v) => isBedrijfOpFactuur(v)).map((v) => v.id);
    const facturen = await this.bedrijfsFacturen(boekdatum, bedrijfIds);
    // Lopend dagtotaal: zonder eigen gebruik en zonder bedrijfsaankopen (die komen op de factuur).
    const vandaagTotaal = verkopen.filter((v) => v.betaalwijze !== 'EIGEN_REKENING' && !bedrijfIds.includes(v.id)).reduce((s, v) => s + Number(v.totaal), 0)
      + facturen.reduce((s, f) => s + f.incl, 0);
    const rapport = this.bouwRapport(verkopen, {
      rekeningBetalingen,
      facturen,
      volgnummer: null,
      vanaf: verkopen[0]?.datum ?? null,
      tot: new Date(),
      verkoper: null,
      onderneming: onderneming ? { naam: onderneming.naam, ondernemingsnummer: onderneming.ondernemingsnummer, btwNummer: onderneming.btwNummer, adres: onderneming.adres } : null,
      locatie: locatie.naam,
    });
    // openDagen: latere dagen die nog open staan (elk apart af te sluiten ná deze).
    return { ...rapport, boekdatum, maandtotaal: await this.maandtotaal(boekdatum, r2(vandaagTotaal)), openDagen: resterendeDagen };
  }

  // Sluit de dag af: bewaart het rapport onwijzigbaar (met volgnummer) en
  // koppelt de verkopen eraan. Geeft het volledige ticket terug om af te drukken.
  async afsluiten(gebruikerId?: string) {
    const [locatie, onderneming] = await Promise.all([this.winkelLocatie(), this.winkelOnderneming()]);
    const verkoperNaam = gebruikerId
      ? (await this.prisma.gebruiker.findUnique({ where: { id: gebruikerId } }))?.naam ?? null
      : null;

    return this.prisma.$transaction(async (tx) => {
      const alle = (await this.openVerkopen(locatie.id, tx)) as VerkoopVol[];
      // Enkel de oudste open dag; latere dagen blijven open voor hun eigen afsluiting.
      const { boekdatum, dagVerkopen: verkopen, resterendeDagen } = this.splitsOudsteDag(alle);

      const nu = new Date();
      const vanaf = verkopen[0]?.datum ?? nu;
      const volgnummer = (await tx.dagafsluiting.count()) + 1;

      // Betalingen van openstaande rekeningen tot en met deze dag gaan mee.
      const rekeningBetalingen = (await this.openRekeningBetalingen(tx)).filter((b) => kassadag(b.datum) <= boekdatum);
      // Bedrijfsaankopen op factuur: niet in de dagontvangsten. De bedrijfsfacturen die
      // t.e.m. deze dag gemaakt werden, tellen wél mee in het dagtotaal (onderdeel Facturen).
      const bedrijfIds = verkopen.filter((v) => isBedrijfOpFactuur(v)).map((v) => v.id);
      const facturen = await this.bedrijfsFacturen(boekdatum, bedrijfIds, tx);
      const facturenTotaal = r2(facturen.reduce((s, f) => s + f.incl, 0));
      const rapport = this.bouwRapport(verkopen, {
        rekeningBetalingen,
        facturen,
        volgnummer,
        vanaf,
        tot: nu,
        verkoper: verkoperNaam,
        onderneming: onderneming ? { naam: onderneming.naam, ondernemingsnummer: onderneming.ondernemingsnummer, btwNummer: onderneming.btwNummer, adres: onderneming.adres } : null,
        locatie: locatie.naam,
      });

      // Dagtotaal = de echte ontvangsten; eigen gebruik ("Eigen rekening") en aankopen
      // van bedrijven op factuur tellen niet mee.
      const totaalIncl = verkopen
        .filter((v) => v.betaalwijze !== 'EIGEN_REKENING' && !bedrijfIds.includes(v.id))
        .reduce((s, v) => s + Number(v.totaal), 0);
      const afsluiting = await tx.dagafsluiting.create({
        data: {
          volgnummer,
          locatieId: locatie.id,
          ondernemingId: onderneming?.id ?? null,
          gebruikerId: gebruikerId ?? null,
          vanaf,
          tot: nu,
          boekdatum,
          aantalVerkopen: verkopen.length - bedrijfIds.length,
          totaal: new Prisma.Decimal(r2(totaalIncl)),
          facturenTotaal: new Prisma.Decimal(facturenTotaal),
          perBetaalwijze: rapport.dagontvangsten.perBetaalwijze as Prisma.InputJsonValue,
          perBtwTarief: rapport.dagontvangsten.perBtwTarief as Prisma.InputJsonValue,
        },
      });

      if (verkopen.length) {
        await tx.verkoop.updateMany({
          where: { id: { in: verkopen.map((v) => v.id) } },
          data: { afgesloten: true, dagafsluitingId: afsluiting.id },
        });
      }
      // Bedrijfsaankopen op factuur: mee afgesloten (zodat de dag "dicht" is), maar
      // gemarkeerd als buiten de dagontvangsten -> geen correctie nodig bij de factuur.
      if (bedrijfIds.length) {
        await tx.verkoop.updateMany({ where: { id: { in: bedrijfIds } }, data: { buitenDagontvangsten: true } });
      }
      // De meegetelde bedrijfsfacturen vastzetten op deze dag.
      if (facturen.length) {
        await tx.verkoopfactuur.updateMany({ where: { id: { in: facturen.filter((f) => !f.verkoopIds).map((f) => f.id) } }, data: { dagafsluitingId: afsluiting.id } });
        await tx.verkoop.updateMany({ where: { id: { in: facturen.flatMap((f) => f.verkoopIds ?? []) } }, data: { gefactureerdDagafsluitingId: afsluiting.id } });
      }

      // De meegenomen rekeningbetalingen vastzetten op deze afsluiting.
      if (rekeningBetalingen.length) {
        await tx.rekeningBetaling.updateMany({
          where: { id: { in: rekeningBetalingen.map((b) => b.id) } },
          data: { afgesloten: true, dagafsluitingId: afsluiting.id },
        });
      }

      return { id: afsluiting.id, ...rapport, boekdatum, maandtotaal: await this.maandtotaal(boekdatum, 0, tx), resterendeDagen };
    });
  }

  // ---- Dagafsluiting op afstand bevestigen ----
  // De kassa vraagt de afsluiting aan; de beheerder krijgt een pushmelding op
  // de telefoon en bevestigt via een geheime link (of als ingelogde beheerder).
  // Pas bij die bevestiging wordt de echte Dagafsluiting geregistreerd.

  private publiekeUrl() {
    return (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
  }

  // Voor het kassascherm, dus voor elke medewerker: zonder bedragen en zonder de geheime token.
  // Enkel de beheerders zien de omzet.
  aanvraagKort(a: AanvraagRij) {
    return {
      id: a.id, status: a.status,
      aangevraagdDoor: a.aangevraagdDoor?.naam ?? null, aangevraagdOp: a.createdAt,
      verlooptOp: a.verlooptOp, bevestigdOp: a.bevestigdOp, dagafsluitingId: a.dagafsluitingId,
    };
  }

  // Voor de bevestigpagina van de beheerder (enkel met de geheime token): ook het dagtotaal.
  aanvraagInfo(a: AanvraagRij) {
    return { ...this.aanvraagKort(a), totaal: Number(a.totaal), aantalVerkopen: a.aantalVerkopen };
  }

  // De openstaande aanvraag (verlopen aanvragen worden eerst als VERLOPEN gemarkeerd).
  async openAanvraag() {
    await this.prisma.dagafsluitingAanvraag.updateMany({
      where: { status: 'OPEN', verlooptOp: { lt: new Date() } },
      data: { status: 'VERLOPEN' },
    });
    return this.prisma.dagafsluitingAanvraag.findFirst({
      where: { status: 'OPEN' },
      orderBy: { createdAt: 'desc' },
      include: { aangevraagdDoor: { select: { naam: true } } },
    });
  }

  // Nieuwe aanvraag (of de bestaande openstaande) + pushmelding naar de beheerders.
  async aanvraag(gebruikerId?: string) {
    const bestaand = await this.openAanvraag();
    if (bestaand) {
      // Al aangevraagd: melding nog eens sturen (herinnering), geen dubbele aanvraag.
      const push = await this.push.naarBeheerders(this.melding(bestaand));
      return { ...this.aanvraagKort(bestaand), push, herinnering: true };
    }
    const overzicht = await this.overzicht();
    const aantal = overzicht.dagontvangsten.aantal + overzicht.facturen.length;
    if (aantal === 0) throw new BadRequestException('Er zijn vandaag nog geen verkopen om af te sluiten.');
    const token = randomBytes(24).toString('base64url');
    const a = await this.prisma.dagafsluitingAanvraag.create({
      data: {
        token,
        aangevraagdDoorId: gebruikerId ?? null,
        totaal: new Prisma.Decimal(r2(overzicht.algemeenTotaalIncl)),
        aantalVerkopen: aantal,
        verlooptOp: new Date(Date.now() + 6 * 60 * 60 * 1000), // 6 uur geldig
      },
      include: { aangevraagdDoor: { select: { naam: true } } },
    });
    const push = await this.push.naarBeheerders(this.melding(a));
    return { ...this.aanvraagKort(a), push, herinnering: false };
  }

  private melding(a: { token: string; totaal: Prisma.Decimal | number; aantalVerkopen: number; aangevraagdDoor?: { naam: string } | null }) {
    return {
      titel: 'Dagafsluiting bevestigen',
      tekst: `${a.aangevraagdDoor?.naam ?? 'De kassa'} vraagt de dag af te sluiten: € ${Number(a.totaal).toFixed(2)} (${a.aantalVerkopen} verkopen). Tik om te bekijken en te bevestigen.`,
      url: `${this.publiekeUrl()}/bevestig-afsluiting/${a.token}`,
      tag: 'dagafsluiting',
    };
  }

  // Publiek (met geheime token): wat de beheerder op de telefoon te zien krijgt.
  async aanvraagViaToken(token: string) {
    const a = await this.prisma.dagafsluitingAanvraag.findUnique({
      where: { token },
      include: { aangevraagdDoor: { select: { naam: true } } },
    });
    if (!a) throw new NotFoundException('Aanvraag niet gevonden.');
    if (a.status === 'OPEN' && a.verlooptOp < new Date()) {
      await this.prisma.dagafsluitingAanvraag.update({ where: { id: a.id }, data: { status: 'VERLOPEN' } });
      a.status = 'VERLOPEN';
    }
    // Zolang de aanvraag openstaat: het actuele voorbeeldrapport meegeven.
    const rapport = a.status === 'OPEN' ? await this.overzicht() : null;
    // Na de bevestiging: staat deze dag al in Scrada (dagontvangstenboek)? De
    // beheerder bevestigt het versturen zelf op deze pagina.
    let scrada: { status: string; ref: string | null; fout: string | null; inAanmerking: boolean; gekoppeld: boolean } | null = null;
    if (a.dagafsluitingId) {
      const d = await this.prisma.dagafsluiting.findUnique({ where: { id: a.dagafsluitingId } });
      if (d) {
        const [vanaf, inst] = await Promise.all([this.scrada.vanaf(), this.dagboek.instellingen()]);
        scrada = {
          status: d.scradaStatus, ref: d.scradaRef, fout: d.scradaFout,
          inAanmerking: !!vanaf && d.tot >= vanaf,
          gekoppeld: !!inst.journalID && this.scrada.config() !== null,
        };
      }
    }
    return { ...this.aanvraagInfo(a), rapport, scrada };
  }

  // Op de telefoon (met geheime token): de afgesloten dag naar het Scrada-
  // dagontvangstenboek sturen. Enkel mogelijk als de dag effectief afgesloten is.
  async scradaViaToken(token: string) {
    const a = await this.prisma.dagafsluitingAanvraag.findUnique({ where: { token } });
    if (!a) throw new NotFoundException('Aanvraag niet gevonden.');
    if (a.status !== 'BEVESTIGD' || !a.dagafsluitingId) throw new BadRequestException('De dag is nog niet afgesloten.');
    // Eerst de dag zelf, daarna de klaarstaande facturen (concept) + hun correcties.
    const dag = await this.dagboek.verstuurDag(a.dagafsluitingId);
    const facturen = dag.verstuurd || dag.melding ? await this.facturen.verstuurOpenstaande() : undefined;
    return { ...dag, facturen };
  }

  // Bevestigen = de dag effectief afsluiten (registreren) en de aanvraag afronden.
  async bevestig(token: string, beheerderId?: string) {
    const a = await this.prisma.dagafsluitingAanvraag.findUnique({ where: { token } });
    if (!a) throw new NotFoundException('Aanvraag niet gevonden.');
    if (a.status !== 'OPEN') throw new BadRequestException(`Deze aanvraag is al ${a.status.toLowerCase()}.`);
    if (a.verlooptOp < new Date()) {
      await this.prisma.dagafsluitingAanvraag.update({ where: { id: a.id }, data: { status: 'VERLOPEN' } });
      throw new BadRequestException('Deze aanvraag is verlopen. Vraag aan de kassa een nieuwe aan.');
    }
    const door = beheerderId ?? a.aangevraagdDoorId ?? undefined;
    const rapport = await this.afsluiten(door);
    // Vergeten dagen: elke open dag wordt apart afgesloten (eigen nummer en datum),
    // in één bevestiging van de beheerder.
    const extraAfsluitingen: { id: string; boekdatum: string; volgnummer: number | null; totaal: number }[] = [];
    let rest = rapport.resterendeDagen;
    for (let i = 0; rest.length && i < 31; i++) {
      const r = await this.afsluiten(door);
      extraAfsluitingen.push({ id: r.id, boekdatum: r.boekdatum, volgnummer: r.volgnummer, totaal: r.dagontvangsten.totaalIncl });
      rest = r.resterendeDagen;
    }
    const bij = await this.prisma.dagafsluitingAanvraag.update({
      where: { id: a.id },
      data: { status: 'BEVESTIGD', bevestigdOp: new Date(), bevestigdDoorId: beheerderId ?? null, dagafsluitingId: rapport.id },
      include: { aangevraagdDoor: { select: { naam: true } } },
    });
    return { ...this.aanvraagInfo(bij), rapport: { ...rapport, extraAfsluitingen } };
  }

  async weiger(token: string) {
    const a = await this.prisma.dagafsluitingAanvraag.findUnique({ where: { token } });
    if (!a) throw new NotFoundException('Aanvraag niet gevonden.');
    if (a.status !== 'OPEN') throw new BadRequestException(`Deze aanvraag is al ${a.status.toLowerCase()}.`);
    const bij = await this.prisma.dagafsluitingAanvraag.update({
      where: { id: a.id },
      data: { status: 'GEWEIGERD' },
      include: { aangevraagdDoor: { select: { naam: true } } },
    });
    return this.aanvraagInfo(bij);
  }

  // Toont een bewaarde afsluiting ONVERANDERLIJK: exact de cijfers die bij het
  // afsluiten geregistreerd werden (totaal, per betaalwijze, per BTW-tarief).
  // Zo verandert een reeds officieel geregistreerde dagontvangst nooit meer,
  // ook niet na latere codewijzigingen. Enkel de categorie-uitsplitsing en het
  // "eigen gebruik" (louter informatief, niet-officieel) worden herberekend.
  // Uitzondering: een gecorrigeerde betaalwijze zolang de dag nog niet in Scrada
  // stond (SalesService.wijzigBetaalwijze); die correcties staan erbij.
  async rapport(id: string) {
    const a = await this.prisma.dagafsluiting.findUnique({
      where: { id },
      include: { onderneming: true, locatie: true, gebruiker: true },
    });
    if (!a) throw new NotFoundException('Afsluiting niet gevonden.');

    const perBetaalwijze = ((a.perBetaalwijze as unknown) as Record<string, number>) ?? {};
    const perBtwTarief = ((a.perBtwTarief as unknown) as { percentage: number; maatstaf: number; btw: number }[]) ?? [];
    const totaalBtw = r2(perBtwTarief.reduce((s, t) => s + Number(t.btw), 0));
    const totaalExcl = r2(perBtwTarief.reduce((s, t) => s + Number(t.maatstaf), 0));
    const totaalIncl = Number(a.totaal);

    // Niet-officiële extra's (informatief) herberekenen uit de gekoppelde verkopen.
    const verkopen = (await this.prisma.verkoop.findMany({
      where: { dagafsluitingId: id },
      include: LIJN_INCLUDE,
      orderBy: { datum: 'asc' },
    })) as VerkoopVol[];
    const perCat = new Map<string, number>();
    let eigenAantal = 0, eigenIncl = 0;
    const bedrijven = new Map<string, number>();
    let bedrijfAantal = 0, bedrijfIncl = 0;
    for (const v of verkopen) {
      if (v.betaalwijze === 'EIGEN_REKENING') {
        eigenAantal++;
        eigenIncl += this.lijnBedragen(v).incl;
        continue;
      }
      if (v.buitenDagontvangsten) {
        const incl = this.lijnBedragen(v).incl;
        bedrijfAantal++; bedrijfIncl += incl;
        const naam = v.rekeningBedrijf?.naam ?? v.klant?.naam ?? 'bedrijf';
        bedrijven.set(naam, r2((bedrijven.get(naam) ?? 0) + incl));
        continue;
      }
      for (const l of v.lijnen) {
        const cat = l.product.categorie?.naam ?? 'Overig';
        perCat.set(cat, (perCat.get(cat) ?? 0) + (l.lijnTotaal != null ? Number(l.lijnTotaal) : r2(Number(l.eenheidsprijs) * Number(l.aantal))));
      }
    }
    const perCategorie = [...perCat.entries()]
      .map(([categorie, omzetIncl]) => ({ categorie, omzetIncl: r2(omzetIncl) }))
      .sort((x, y) => y.omzetIncl - x.omzetIncl);
    // Bedrijfsfacturen die op deze dag meegeteld werden.
    const dagFacturen = (await this.bedrijfsFacturen(boekdatumVan(a), [], this.prisma, id)).map(({ id: _id, verkoopIds: _v, ...f }) => f);

    return {
      id: a.id,
      volgnummer: a.volgnummer,
      onderneming: a.onderneming
        ? { naam: a.onderneming.naam, ondernemingsnummer: a.onderneming.ondernemingsnummer, btwNummer: a.onderneming.btwNummer, adres: a.onderneming.adres }
        : null,
      locatie: a.locatie.naam,
      verkoper: a.gebruiker?.naam ?? null,
      vanaf: a.vanaf,
      tot: a.tot,
      boekdatum: boekdatumVan(a), // de kassadag (niet het afsluitmoment)
      maandtotaal: await this.maandtotaal(boekdatumVan(a)),
      dagontvangsten: {
        aantal: a.aantalVerkopen,
        perBetaalwijze,
        perBtwTarief,
        perCategorie,
        totaalExcl,
        totaalBtw,
        totaalIncl,
      },
      eigenGebruik: { aantal: eigenAantal, incl: r2(eigenIncl) },
      bedrijvenOpFactuur: { aantal: bedrijfAantal, incl: r2(bedrijfIncl), perBedrijf: [...bedrijven.entries()].map(([naam, incl]) => ({ naam, incl })).sort((x, y) => x.naam.localeCompare(y.naam, 'nl')) },
      facturen: dagFacturen,
      facturenTotaal: {
        aantal: dagFacturen.length,
        excl: r2(dagFacturen.reduce((s, f) => s + f.excl, 0)),
        btw: r2(dagFacturen.reduce((s, f) => s + f.btw, 0)),
        incl: Number(a.facturenTotaal ?? 0),
      },
      algemeenTotaalIncl: r2(totaalIncl + Number(a.facturenTotaal ?? 0)),
      // Betaalwijzen die achteraf gecorrigeerd werden (vóór deze dag naar Scrada ging): staan op het rapport.
      correcties: Array.isArray(a.correcties) ? a.correcties : [],
    };
  }

  // CSV-export van één afsluiting (manuele controle / handmatige invoer boekhouder).
  async csv(id: string): Promise<string> {
    const verkopen = (await this.prisma.verkoop.findMany({
      where: { dagafsluitingId: id },
      include: LIJN_INCLUDE,
      orderBy: { datum: 'asc' },
    })) as VerkoopVol[];
    const kop = ['Datum', 'Ticket/Factuur', 'Type', 'Klant', 'BTW-nr', 'Betaalwijze', 'Excl. BTW', 'BTW', 'Incl. BTW'];
    // Een naam die met = + - of @ begint, zou Excel als formule uitvoeren (een webshopklant kiest
    // zijn naam zelf): een aanhalingsteken ervoor maakt er gewone tekst van.
    const tekst = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
    const rijen = verkopen.map((v) => {
      const { incl, btw } = this.lijnBedragen(v);
      const factuur = !!v.klant?.btwNummer;
      return [
        v.datum.toISOString(),
        v.scradaRef || v.id,
        factuur ? 'Factuur (B2B)' : v.kanaal === 'WEBSHOP' ? 'Webshop' : 'Kasticket',
        tekst(v.klant?.naam ?? 'Particulier'),
        tekst(v.klant?.btwNummer ?? ''),
        // Gesplitst betaald (bv. een deel met maaltijdcheques): elke betaalwijze met haar bedrag.
        v.betalingen.length > 1 ? v.betalingen.map((b) => `${betaalNaam(b.betaalwijze)} ${Number(b.bedrag).toFixed(2)}`).join(' + ') : betaalNaam(v.betaalwijze),
        r2(incl - btw).toFixed(2),
        r2(btw).toFixed(2),
        r2(incl).toFixed(2),
      ];
    });
    return [kop, ...rijen].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  }

  // Het register: zonder maand de laatste afsluitingen (ruim 4 maanden), met een maand (JJJJ-MM)
  // alle afsluitingen van die maand (volgens de kassadag), nieuwste eerst.
  async geschiedenis(maand?: string) {
    if (maand !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(maand))) throw new BadRequestException('Geef een maand (JJJJ-MM).');
    const rows = await this.prisma.dagafsluiting.findMany({
      orderBy: { tot: 'desc' },
      // Een maand: alles wat vanaf die maand afgesloten werd (een vergeten dag kan pas later
      // afgesloten zijn; de kassadag ligt nooit na het afsluiten), dan precies op de kassadag filteren.
      where: maand ? { tot: { gte: new Date(Date.parse(`${maand}-01T00:00:00Z`) - 2 * 86400000) } } : undefined,
      take: maand ? undefined : 130,
      select: { id: true, volgnummer: true, vanaf: true, tot: true, boekdatum: true, totaal: true, facturenTotaal: true, aantalVerkopen: true },
    });
    // boekdatum = de kassadag (afsluiten na middernacht hoort nog bij de vorige dag).
    // totaal = dagontvangsten + bedrijfsfacturen van die dag (voor het register/maandtotaal).
    const lijst = rows.map((r) => ({ ...r, boekdatum: boekdatumVan(r), dagontvangsten: Number(r.totaal), facturenTotaal: Number(r.facturenTotaal ?? 0), totaal: r2(Number(r.totaal) + Number(r.facturenTotaal ?? 0)) }));
    return maand ? lijst.filter((r) => r.boekdatum.slice(0, 7) === maand) : lijst;
  }

  // De maanden met afsluitingen (voor de keuzelijst in het register), nieuwste eerst, met het
  // aantal dagen en het maandtotaal (dagontvangsten + bedrijfsfacturen, zoals in het register).
  async maanden() {
    const rows = await this.prisma.dagafsluiting.findMany({
      select: { vanaf: true, tot: true, boekdatum: true, totaal: true, facturenTotaal: true },
    });
    const per = new Map<string, { maand: string; aantal: number; totaal: number }>();
    for (const r of rows) {
      const m = boekdatumVan(r).slice(0, 7);
      const x = per.get(m) ?? { maand: m, aantal: 0, totaal: 0 };
      x.aantal++;
      x.totaal = r2(x.totaal + Number(r.totaal) + Number(r.facturenTotaal ?? 0));
      per.set(m, x);
    }
    return [...per.values()].sort((a, b) => b.maand.localeCompare(a.maand));
  }
}
