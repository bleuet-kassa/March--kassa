// Rekenwerk om een voorschot of saldo van een feestbestelling in de kassa in te slaan. Geen
// databank hier, alles in centen.
//
// Een voorschot komt als "Voorschot feestbestelling" in de kassa, met de btw van wat besteld is.
// De betaling waarmee alles betaald is, rekent af: de hele bestelling, min alles wat al in de
// kassa staat. Zo kloppen omzet, btw en voorraad samen altijd met de bestelling, hoe vaak de
// klant ook betaalde, en telt niets dubbel.

export type KassaLijn = { productId: string; aantal: number; prijsCent: number; totaalCent: number; pct: number };

const rond3 = (n: number) => Math.round(n * 1000) / 1000;

// Btw zit in de prijs: het deel btw van een bedrag inclusief btw (zoals aan de kassa).
export const btwCent = (totaalCent: number, pct: number) => totaalCent - Math.round(totaalCent / (1 + pct / 100));

// Wat er per btw-tarief in deze lijnen zit.
export function perTarief(lijnen: { pct: number; totaalCent: number }[]): Map<number, number> {
  const uit = new Map<number, number>();
  for (const l of lijnen) uit.set(l.pct, (uit.get(l.pct) ?? 0) + l.totaalCent);
  return uit;
}

// Verdeelt een bedrag over de btw-tarieven in verhouding tot de basis. De som klopt op de cent.
export function verdeelOverBtw(bedragCent: number, basis: Map<number, number>): Map<number, number> {
  const delen = [...basis].filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const som = delen.reduce((s, [, c]) => s + c, 0);
  if (!som) throw new Error('Geen bedrag om de btw van af te leiden.');
  const uit = new Map(delen.map(([pct, c]) => [pct, Math.trunc((bedragCent * c) / som)]));
  // De afrondingscenten gaan naar het tarief met het grootste deel.
  const rest = bedragCent - [...uit.values()].reduce((s, c) => s + c, 0);
  uit.set(delen[0][0], (uit.get(delen[0][0]) as number) + rest);
  return new Map([...uit].filter(([, c]) => c !== 0));
}

// Wat nog in de kassa moet: gewenst min geboekt, per artikel, prijs en btw-tarief. `rest` is een
// verschil van enkele centen zonder artikel (afronding), per btw-tarief.
export function nogTeBoeken(gewenst: KassaLijn[], geboekt: KassaLijn[]): { lijnen: KassaLijn[]; rest: Map<number, number> } {
  const per = new Map<string, KassaLijn>();
  const tel = (l: KassaLijn, teken: 1 | -1) => {
    const k = `${l.productId}|${l.prijsCent}|${l.pct}`;
    const r = per.get(k) ?? { ...l, aantal: 0, totaalCent: 0 };
    r.aantal = rond3(r.aantal + teken * l.aantal);
    r.totaalCent += teken * l.totaalCent;
    per.set(k, r);
  };
  gewenst.forEach((l) => tel(l, 1));
  geboekt.forEach((l) => tel(l, -1));
  const rest = new Map<number, number>();
  const lijnen: KassaLijn[] = [];
  for (const l of per.values()) {
    if (l.aantal !== 0) lijnen.push(l);
    else if (l.totaalCent !== 0) rest.set(l.pct, (rest.get(l.pct) ?? 0) + l.totaalCent);
  }
  // Eerst wat de klant krijgt, dan wat er af gaat.
  return { lijnen: [...lijnen.filter((l) => l.aantal > 0), ...lijnen.filter((l) => l.aantal < 0)], rest: new Map([...rest].filter(([, c]) => c !== 0)) };
}
