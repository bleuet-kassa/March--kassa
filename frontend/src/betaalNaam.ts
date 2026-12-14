// Nette naam van een betaalwijze: voor de knoppen, het ticket, de verkopen en de dagafsluiting.
const NAMEN: Record<string, string> = {
  CASH: 'Cash', BANCONTACT: 'Bancontact', KAART: 'Kaart', MAALTIJDCHEQUE: 'Maaltijdcheques', OVERSCHRIJVING: 'Overschrijving', QR: 'QR-code',
  CADEAUBON: 'Cadeaubon', EIGEN_REKENING: 'Eigen rekening', ONLINE: 'Online', OP_REKENING: 'Op rekening',
  // Oudere afsluitingen bewaarden 'op rekening'-verkopen onder de sleutel ONBEKEND; dit is enkel
  // een labelweergave, de geregistreerde bedragen blijven ongewijzigd.
  ONBEKEND: 'Op rekening',
};
export const betaalNaam = (b?: string | null): string => (b ? NAMEN[b] ?? b : '—');
