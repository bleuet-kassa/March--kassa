// Nette naam van een betaalwijze: voor de knoppen, het ticket, de verkopen en de dagafsluiting.
const NAMEN: Record<string, string> = {
  CASH: 'Cash', BANCONTACT: 'Bancontact', KAART: 'Kaart', MAALTIJDCHEQUE: 'Maaltijdcheques', OVERSCHRIJVING: 'Overschrijving', QR: 'QR-code',
  CADEAUBON: 'Cadeaubon', EIGEN_REKENING: 'Eigen rekening', ONLINE: 'Online', OP_REKENING: 'Op rekening',
  // Oudere afsluitingen bewaarden 'op rekening'-verkopen onder de sleutel ONBEKEND; dit is enkel
  // een labelweergave, de geregistreerde bedragen blijven ongewijzigd.
  ONBEKEND: 'Op rekening',
};
export const betaalNaam = (b?: string | null): string => (b ? NAMEN[b] ?? b : '—');
// Wat een afgesloten dag meer of minder telt dan haar verkopen, bv. "Cash € 10.00 meer".
export const afwijkingTekst = (l: { betaalwijze: string; bedrag: number }[]): string =>
  l.map((x) => `${betaalNaam(x.betaalwijze)} € ${Math.abs(x.bedrag).toFixed(2)} ${x.bedrag > 0 ? 'meer' : 'minder'}`).join(', ');
