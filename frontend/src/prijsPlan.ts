// Zelfde rekenregels als de server (backend/src/common/prijsfactor.ts): pas ze daar en hier samen
// aan. Gebruikt om bij het inlezen van een factuur vooraf de nieuwe kassaprijs te tonen; de server
// rekent bij het verwerken opnieuw en weigert als het anders uitkomt dan getoond.
export const MAX_FACTOR = 20;

// Kassaprijs incl. btw = aankoopprijs (zonder btw) × factor, naar boven op 5 cent.
export function prijsUitFactor(aankoop: number, factor: number): number {
  return naarBoven5(aankoop * factor);
}

// Naar boven op 5 cent, zoals de kassa een stukprijs aanrekent.
export function naarBoven5(euro: number): number {
  const cent = Math.round(euro * 100 * 1000) / 1000;
  return (Math.ceil(cent / 5 - 1e-9) * 5) / 100;
}

// De marge van een artikel zonder vaste factor: kassaprijs / aankoopprijs, enkel tussen 1 en 20.
// factor = de factor op 3 decimalen die de kassaprijs van nu precies teruggeeft (mag bewaard
// worden), anders null (de marge enkel deze keer).
export function margeUit(verkoop: number, inkoop: number): { ratio: number; factor: number | null } | null {
  if (!(inkoop > 0) || !(verkoop > 0)) return null;
  const ratio = verkoop / inkoop;
  if (ratio < 1 || ratio > MAX_FACTOR) return null;
  const kandidaten = [Math.floor(ratio * 1000 + 1e-6) / 1000, Math.ceil(ratio * 1000 - 1e-6) / 1000];
  const factor = kandidaten.find((f) => f >= 1 && f <= MAX_FACTOR && Math.round(prijsUitFactor(inkoop, f) * 100) === Math.round(verkoop * 100)) ?? null;
  return { ratio, factor };
}

export type PrijsBron = 'FACTOR' | 'MARGE' | 'INGEGEVEN' | 'GEEN';
// margeVan: staat het artikel op meerdere lijnen van de factuur, de prijzen van vóór de eerste lijn.
export type PrijsKeuze = { margeBehouden?: boolean; factor?: number | null; verkoopprijs?: number | null; margeVan?: { inkoopprijs: number | null; verkoopprijs: number } | null };
export type PrijsArtikel = { inkoopprijs: number | null; verkoopprijs: number; factor: number | null; eenheid?: string | null };

// Wat een nieuwe aankoopprijs doet (zie de server): de aankoopprijs en de kassaprijs zakken nooit;
// een zelf gekozen factor wordt altijd bewaard; een zelf ingegeven kassaprijs gaat per stuk naar
// boven op 5 cent en blijft bij een vaste factor minstens aankoopprijs × factor.
export function prijsPlan(p: PrijsArtikel, aankoop: number, keuze: PrijsKeuze = {}) {
  const oudeInkoop = p.inkoopprijs;
  const oudeVerkoop = p.verkoopprijs;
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
