import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

// Vaste prijsfactor per artikel (klantregel 2026-11-24): verkoopprijs incl. btw = aankoopprijs
// (zonder btw) × factor, bv. 1,85 — de factor bevat marge én btw. Afgerond naar boven op 5 cent.
export const MAX_FACTOR = 20;

export function prijsUitFactor(aankoop: number, factor: number): number {
  return naarBoven5(aankoop * factor);
}

// Naar boven op 5 cent, zoals de kassa een stukprijs aanrekent.
export function naarBoven5(euro: number): number {
  const cent = Math.round(euro * 100 * 1000) / 1000; // drijvende-kommaruis weg
  return (Math.ceil(cent / 5 - 1e-9) * 5) / 100;
}

// Leest een factor uit een formulier: leeg = geen factor; anders 0 < factor <= 20 (3 decimalen).
export function leesFactor(waarde: unknown): number | null {
  if (waarde === null || waarde === undefined || String(waarde).trim() === '') return null;
  const n = Number(String(waarde).replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0 || n > MAX_FACTOR) throw new BadRequestException(`Geef een factor tussen 0 en ${MAX_FACTOR} (bv. 1,85).`);
  return Math.round(n * 1000) / 1000;
}

type Db = { product: Prisma.TransactionClient['product'] };

// De marge van een artikel zonder vaste factor (klantregel 2026-12-01, "marge behouden"):
// kassaprijs / aankoopprijs. Enkel bruikbaar tussen 1 en 20 (lager = onder de aankoopprijs, hoger =
// bijna altijd een fout in de aankoopprijs, bv. een stukprijs als doosprijs). factor = de factor
// op 3 decimalen die de kassaprijs van nu precies teruggeeft (en dus bewaard mag worden: een
// volgende ontvangst aan dezelfde aankoopprijs verandert dan niets); geen = de marge enkel deze
// keer gebruiken (bv. een prijs die niet op 5 cent valt).
export function margeUit(verkoop: number, inkoop: number): { ratio: number; factor: number | null } | null {
  if (!(inkoop > 0) || !(verkoop > 0)) return null;
  const ratio = verkoop / inkoop;
  if (ratio < 1 || ratio > MAX_FACTOR) return null;
  const kandidaten = [Math.floor(ratio * 1000 + 1e-6) / 1000, Math.ceil(ratio * 1000 - 1e-6) / 1000];
  const factor = kandidaten.find((f) => f >= 1 && f <= MAX_FACTOR && Math.round(prijsUitFactor(inkoop, f) * 100) === Math.round(verkoop * 100)) ?? null;
  return { ratio, factor };
}

export type PrijsBron = 'FACTOR' | 'MARGE' | 'INGEGEVEN' | 'GEEN';
export type PrijsKeuze = {
  margeBehouden?: boolean; // artikel zonder factor: de huidige marge behouden en als factor onthouden
  factor?: number | null; // zelf gekozen factor voor dit artikel (wordt bewaard)
  verkoopprijs?: number | null; // zelf ingegeven kassaprijs, enkel deze keer
  // Staat het artikel op meerdere lijnen van dezelfde factuur: de prijzen van vóór de eerste lijn.
  // De marge komt daaruit, niet uit de stand na de vorige lijn (die is maar half bijgewerkt).
  margeVan?: { inkoopprijs: number | null; verkoopprijs: number } | null;
};

// Wat een nieuwe aankoopprijs doet, zonder iets te bewaren (voor het voorbeeld en de verwerking).
// Regels: de aankoopprijs zakt nooit vanzelf (de hoogste blijft); de kassaprijs zakt nooit.
// - vaste factor: kassaprijs = hoogste aankoopprijs × factor;
// - zelf gekozen factor: idem, en de factor wordt altijd bewaard. Komt ze lager uit dan nu, dan
//   blijft de kassaprijs van nu staan tot aankoopprijs × factor erboven komt;
// - zelf ingegeven kassaprijs (enkel deze keer): die prijs, per stuk naar boven op 5 cent zoals de
//   kassa aanrekent. Een artikel met een vaste factor houdt die: dan minstens aankoopprijs × factor
//   (anders zet de volgende levering de prijs toch weer zo hoog); lager kan enkel met een lagere factor;
// - marge behouden (artikel zonder factor): enkel als de aankoopprijs stijgt, met de marge van nu;
//   die marge wordt de factor van het artikel als ze de kassaprijs van nu precies teruggeeft;
// - anders blijft de kassaprijs.
export function prijsPlan(
  p: { inkoopprijs: number | null; verkoopprijs: number; factor: number | null; eenheid?: string | null },
  aankoop: number,
  keuze: PrijsKeuze = {},
) {
  const oudeInkoop = p.inkoopprijs;
  const oudeVerkoop = p.verkoopprijs;
  // Zonder aankoopprijs (bv. een leverbon zonder prijzen) verandert er niets aan de aankoopprijs,
  // en dus ook niets via een factor of marge; een zelf ingegeven kassaprijs kan wel.
  const nieuweAankoop = aankoop > 0;
  const inkoop = nieuweAankoop ? (oudeInkoop != null && oudeInkoop >= aankoop ? oudeInkoop : Math.round(aankoop * 100) / 100) : oudeInkoop;
  let verkoop = oudeVerkoop;
  let bron: PrijsBron = 'GEEN';
  let factor: number | null = p.factor;
  let bewaarFactor: number | null = null;
  let ingegeven: number | null = null;
  if (keuze.verkoopprijs != null && keuze.verkoopprijs > 0) {
    ingegeven = p.eenheid === 'KG' ? Math.round(keuze.verkoopprijs * 100) / 100 : naarBoven5(keuze.verkoopprijs);
    const metVasteFactor = p.factor != null && inkoop != null && inkoop > 0 ? prijsUitFactor(inkoop, p.factor) : 0;
    verkoop = Math.max(oudeVerkoop, ingegeven, metVasteFactor);
    bron = 'INGEGEVEN';
  } else if (keuze.factor != null && nieuweAankoop && inkoop != null) {
    factor = keuze.factor;
    bewaarFactor = keuze.factor;
    verkoop = Math.max(oudeVerkoop, prijsUitFactor(inkoop, keuze.factor));
    bron = 'FACTOR';
  } else if (p.factor != null && nieuweAankoop && inkoop != null) {
    verkoop = Math.max(oudeVerkoop, prijsUitFactor(inkoop, p.factor));
    bron = 'FACTOR';
  } else if (keuze.margeBehouden && nieuweAankoop && oudeInkoop != null) {
    const van = keuze.margeVan ?? { inkoopprijs: oudeInkoop, verkoopprijs: oudeVerkoop };
    const marge = van.inkoopprijs != null ? margeUit(van.verkoopprijs, van.inkoopprijs) : null;
    if (marge != null) {
      factor = marge.factor ?? Math.round(marge.ratio * 1000) / 1000;
      bewaarFactor = marge.factor;
      bron = 'MARGE';
      if (inkoop != null && inkoop > oudeInkoop) verkoop = Math.max(oudeVerkoop, prijsUitFactor(inkoop, marge.factor ?? marge.ratio));
    }
  }
  return { oudeInkoop, inkoopprijs: inkoop, oudeVerkoop, verkoopprijs: verkoop, factor, bron, bewaarFactor, ingegeven };
}

// Een nieuwe aankoopprijs komt binnen (ontvangst of factuur). Regel: de aankoopprijs zakt nooit
// vanzelf (de hoogste blijft staan) en met een factor stijgt de verkoopprijs mee, maar zakt nooit
// vanzelf. Zonder factor: de verkoopprijs blijft, tenzij er een hogere voorgesteld wordt, of (bij
// het inlezen van een factuur of leverbon) de marge behouden blijft: zie prijsPlan.
export async function verwerkAankoopprijs(db: Db, productId: string, aankoop: number, voorgesteldeVerkoopprijs?: number | null, keuze: PrijsKeuze = {}) {
  const p = await db.product.findUnique({ where: { id: productId }, select: { inkoopprijs: true, verkoopprijs: true, factor: true, eenheid: true } });
  if (!p) return null;
  const plan = prijsPlan(
    { inkoopprijs: p.inkoopprijs != null ? Number(p.inkoopprijs) : null, verkoopprijs: Number(p.verkoopprijs), factor: p.factor != null ? Number(p.factor) : null, eenheid: p.eenheid },
    aankoop,
    // Een voorgestelde verkoopprijs telt enkel zonder vaste factor (zoals voorheen: de factor gaat voor).
    { ...keuze, ...(voorgesteldeVerkoopprijs != null && keuze.verkoopprijs == null && p.factor == null ? { verkoopprijs: voorgesteldeVerkoopprijs } : {}) },
  );
  const { oudeInkoop, oudeVerkoop, inkoopprijs, verkoopprijs, bewaarFactor } = plan;
  const factorWijzigt = bewaarFactor != null && bewaarFactor !== (p.factor != null ? Number(p.factor) : null);
  const gewijzigd = inkoopprijs !== oudeInkoop || verkoopprijs !== oudeVerkoop;
  if (gewijzigd || factorWijzigt) {
    await db.product.update({
      where: { id: productId },
      data: {
        ...(inkoopprijs != null ? { inkoopprijs: new Prisma.Decimal(inkoopprijs) } : {}),
        verkoopprijs: new Prisma.Decimal(verkoopprijs),
        ...(factorWijzigt ? { factor: new Prisma.Decimal(bewaarFactor as number) } : {}),
      },
    });
  }
  return { inkoopprijs: inkoopprijs ?? 0, verkoopprijs, oudeInkoop, oudeVerkoop, gewijzigd, factor: plan.factor, bron: plan.bron, factorBewaard: factorWijzigt ? bewaarFactor : null };
}
