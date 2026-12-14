// Welke artikels met maaltijdcheques betaald mogen worden: voeding en alcoholvrije dranken.
// Null = telt mee; anders waarom niet (de kassa toont dat erbij). De regel staat enkel hier: de
// kassa krijgt het resultaat bij elk artikel mee (mcReden).
type Getal = { toString(): string } | number;
export type McAfdeling = { naam: string; maaltijdcheque: boolean };
export type McArtikel = {
  isStatiegeld: boolean; isAlcohol: boolean; interneCode: string | null;
  maaltijdcheque: boolean | null; // keuze bij het artikel zelf (leeg = vanzelf)
  btwTarief: { percentage: Getal };
};

export function mcReden(p: McArtikel, afdeling?: McAfdeling | null): string | null {
  if (p.isStatiegeld) return 'leeggoed';
  if (p.interneCode === 'CADEAU') return 'cadeaubon';
  if (p.isAlcohol) return 'alcohol';
  if (p.maaltijdcheque != null) return p.maaltijdcheque ? null : 'geen voeding';
  if (afdeling && !afdeling.maaltijdcheque) return 'geen voeding';
  // Voeding staat aan 6 of 12%. Aan 21% is het bijna altijd drank of non-food, behalve bij de vis:
  // oesters, kreeft en krab. Een andere uitzondering duidt de beheerder aan bij het artikel.
  const pct = Number(p.btwTarief.percentage);
  if (pct > 0 && pct <= 12) return null;
  return pct > 12 && /^vis/i.test(afdeling?.naam.trim() ?? '') ? null : 'geen voeding';
}
