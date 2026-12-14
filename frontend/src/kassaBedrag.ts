// De bedragen van een kassaticket, in centen en met dezelfde afrondingen in dezelfde volgorde als de
// server (backend/src/sales/sales.service.ts). Zo toont het scherm exact wat er geboekt wordt, en
// klopt een gesplitste betaling op de cent.

export type RekenLijn = {
  prijs: number; // stuk- of kiloprijs in euro, incl. btw, vóór korting
  aantal: number; // negatief bij een retour
  kortingPct: number; // korting op deze lijn
  vast: boolean; // leeggoed en cadeaubonnen: nooit korting
  weeg: boolean; // per kilo: het lijntotaal gaat naar boven op 5 cent
};

const pct = (n: number) => Math.min(Math.max(Number(n) || 0, 0), 100);
const naarBoven = (cent: number, stap: number) => (cent < 0 ? -1 : 1) * Math.ceil(Math.abs(cent) / stap) * stap;

// De stukprijs na de korting op de lijn en de korting op de hele verkoop.
export function stukCent(l: RekenLijn, verkoopKortingPct = 0): number {
  const naLijnKorting = Math.round(l.prijs * 100) * (1 - (l.vast ? 0 : pct(l.kortingPct)) / 100);
  return Math.round(naLijnKorting * (1 - (l.vast ? 0 : pct(verkoopKortingPct)) / 100));
}

export function lijnCent(l: RekenLijn, verkoopKortingPct = 0): number {
  const cent = Math.round(stukCent(l, verkoopKortingPct) * l.aantal);
  return l.weeg ? naarBoven(cent, 5) : cent;
}

// Het deel zonder btw van een lijn.
export const exclCent = (cent: number, btwPct: number) => Math.round(cent / (1 + btwPct / 100));
