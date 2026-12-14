import qrcode = require('qrcode-generator');
import { plusDagen, weekdagVan } from './regels';

// Vraag aan de klant om het saldo over te schrijven, met de QR-code die bank-apps kunnen scannen
// (Europese standaard EPC069-12). Enkel rekenwerk: niets wordt hier geboekt. Komt het geld toe, dan
// int het personeel het saldo in de kassa met betaalwijze Overschrijving.

export type Betaalverzoek = { bedrag: number; iban: string; houder: string; mededeling: string; uiterste: string | null; qr: string; maat: number };

// Alle letters en cijfers samen, met het controlegetal nagerekend: een tikfout valt zo meteen op.
export function leesIban(w: unknown): string | null {
  const s = String(w ?? '').replace(/[\s.-]/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s) || (s.startsWith('BE') && !/^BE\d{14}$/.test(s))) return null;
  const cijfers = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const c of cijfers) rest = (rest * 10 + Number(c)) % 97;
  return rest === 1 ? s : null;
}
export const ibanTekst = (iban: string) => iban.replace(/(.{4})(?=.)/g, '$1 '); // BE71 0961 2345 6769

// Een gewone overschrijving is er de volgende bankwerkdag. Twee bankwerkdagen voor de afhaling
// staat het geld er dus zeker op tijd op. Weekends en deze dagen tellen niet mee.
const BANK_DICHT = ['01-01', '05-01', '12-25', '12-26'];
export function laatsteBetaaldag(afhaalDag: string): string {
  let dag = afhaalDag;
  for (let nog = 2; nog > 0;) {
    dag = plusDagen(dag, -1);
    if (weekdagVan(dag) < 6 && !BANK_DICHT.includes(dag.slice(5))) nog--;
  }
  return dag;
}

// De inhoud van de code ligt vast: elke regel heeft zijn eigen plaats.
export function epcTekst(b: { bedrag: number; iban: string; houder: string; mededeling: string }): string {
  const regel = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max);
  return ['BCD', '002', '1', 'SCT', '', regel(b.houder, 70), b.iban, `EUR${b.bedrag.toFixed(2)}`, '', '', regel(b.mededeling, 140)].join('\n');
}

// Als afbeelding in een data-adres: zo werkt ook het voorbeeld en de afdruk. In de mail zelf gaat
// ze mee als bijlage, want mailprogramma's tonen geen data-adressen.
// maat = breedte in beeldpunten; op die grootte getoond blijft elk blokje scherp.
export function qrAfbeelding(tekst: string): { qr: string; maat: number } {
  const blokje = 4, rand = 4 * blokje; // een witte rand van vier blokjes hoort erbij
  const qr = qrcode(0, 'M'); // 0 = zo klein als kan; M = de graad die de standaard oplegt
  // Elke byte als één teken: zo gaan letters met een accent juist mee (utf-8).
  qr.addData(Buffer.from(tekst, 'utf8').toString('latin1'), 'Byte');
  qr.make();
  return { qr: qr.createDataURL(blokje, rand), maat: qr.getModuleCount() * blokje + 2 * rand };
}
