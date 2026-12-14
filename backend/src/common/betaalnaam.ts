// Leesbare naam van een betaalwijze (export, meldingen, facturen).
const NAMEN: Record<string, string> = {
  CASH: 'Cash', BANCONTACT: 'Bancontact', KAART: 'Kaart', OVERSCHRIJVING: 'Overschrijving', ONLINE: 'Online', QR: 'QR-code',
  CADEAUBON: 'Cadeaubon', MAALTIJDCHEQUE: 'Maaltijdcheques', EIGEN_REKENING: 'Eigen rekening', OP_REKENING: 'Op rekening', ONBEKEND: 'Op rekening',
};
export const betaalNaam = (bw?: string | null) => (bw ? NAMEN[bw] ?? bw : '');
