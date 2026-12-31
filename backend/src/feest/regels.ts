import { createHash } from 'crypto';
import { domainToASCII } from 'url';
import { kassadag } from '../common/kassadag';

// Rekenregels van de feestbestellingen: datums, tijdslots, bedragen en wat er bevestigd werd.
// Geen databank hier, zodat alles apart te testen is.

export const STATUSSEN = ['NIEUW', 'BEVESTIGD', 'KLAAR', 'AFGEHAALD', 'GEANNULEERD'] as const;
export const HERKOMSTEN = ['WINKEL', 'PAPIER', 'TELEFOON', 'MAIL', 'SMS', 'WHATSAPP'] as const;
export const VIA = ['MAIL', 'MAILPROGRAMMA', 'WHATSAPP', 'SMS', 'PAPIER', 'TELEFOON'] as const;
export const WIJZEN = ['CASH', 'BANCONTACT', 'KAART', 'QR', 'CADEAUBON', 'MAALTIJDCHEQUE', 'OVERSCHRIJVING', 'ANDERE'] as const;
// Waarmee hier in de kassa ingeslagen kan worden; geld teruggeven kan enkel cash of met een overschrijving.
export const KASSA_WIJZEN = ['BANCONTACT', 'CASH', 'KAART', 'QR', 'OVERSCHRIJVING', 'CADEAUBON', 'MAALTIJDCHEQUE'] as const;
export const TERUG_WIJZEN = ['CASH', 'OVERSCHRIJVING'] as const;
export const CASH_LIMIET = 3000; // wettelijk: hooguit € 3.000 cash
export const GROEPEN = ['GANG', 'BROOD', 'WIJN', 'ANDERE'] as const;

export const TIJD = /^([01]\d|2[0-3]):[0-5]\d$/;
export const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;

// --- Datums (altijd Brusselse tijd) ---------------------------------------------------------
export const vandaag = () => kassadag(new Date());
export const uurNu = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit' }).format(new Date());
export const plusDagen = (d: string, n: number) => new Date(new Date(`${d}T12:00:00Z`).getTime() + n * 24 * 3600 * 1000).toISOString().slice(0, 10);
export const weekdagVan = (d: string) => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1; // 1 = maandag
export const isDatum = (d: unknown): d is string => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = new Date(`${d}T12:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
};
export const dagLang = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('nl-BE', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
export const uurTekst = (t: string) => t.replace(':', '.').replace(/^0/, '');

// --- Tijdslots ------------------------------------------------------------------------------
const naarMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const naarTijd = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const plusMinuten = (t: string, n: number) => naarTijd(Math.min(naarMin(t) + n, 23 * 60 + 59));

// De begintijden van de slots; het laatste slot eindigt ten laatste bij sluitingstijd.
export function slotTijden(van: string, tot: string, minuten: number): string[] {
  const uit: string[] = [];
  for (let m = naarMin(van); m + minuten <= naarMin(tot); m += minuten) uit.push(naarTijd(m));
  return uit;
}

// Verdeelt bestellingen zonder uur over de vrije plaatsen: telkens de rustigste slots eerst, en
// gelijk gespreid over de dag. null = geen plaats meer.
export function verdeel(tijden: string[], bezet: Map<string, number>, max: number, aantal: number): (string | null)[] {
  const stand = new Map(tijden.map((t) => [t, bezet.get(t) ?? 0]));
  const uit: string[] = [];
  let nog = aantal;
  while (nog > 0) {
    const vrij = tijden.filter((t) => (stand.get(t) ?? 0) < max);
    if (!vrij.length) break;
    const laagste = Math.min(...vrij.map((t) => stand.get(t) ?? 0));
    const rustig = vrij.filter((t) => stand.get(t) === laagste);
    const n = Math.min(nog, rustig.length);
    // Minder bestellingen dan rustige slots: gelijk gespreid over de dag.
    for (let i = 0; i < n; i++) {
      const t = rustig[Math.floor((i + 0.5) * rustig.length / n)];
      stand.set(t, (stand.get(t) ?? 0) + 1);
      uit.push(t);
    }
    nog -= n;
  }
  uit.sort();
  return [...uit, ...Array.from({ length: nog }, () => null)];
}

// --- Bedragen (in centen gerekend) ----------------------------------------------------------
export const cent = (n: number) => Math.round(n * 100);
// Per kilo: naar boven op 5 cent, net zoals de kassa. Zo is het saldo hier en op het ticket gelijk.
export const lijnCent = (prijs: number, aantal: number, eenheid: string) => {
  const c = Math.round(cent(prijs) * aantal);
  return eenheid === 'KG' ? Math.ceil(c / 5) * 5 : c;
};
export const euro = (n: number) => `${n < 0 ? '-' : ''}€ ${Math.abs(n).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+,)/g, '.')}`; // € 1.234,50
export const getal = (n: number) => String(Math.round(n * 1000) / 1000).replace('.', ',');

export type Betaalstatus = 'OPEN' | 'VOORSCHOT' | 'BETAALD' | 'TE_VEEL' | 'TERUG';
// Geannuleerd: er is niets meer te betalen, wat betaald werd moet terug.
export function saldoVan(totaalCent: number, betaaldCent: number, geannuleerd: boolean): { saldo: number; betaalstatus: Betaalstatus } {
  if (geannuleerd) return { saldo: -betaaldCent / 100 || 0, betaalstatus: betaaldCent > 0 ? 'TERUG' : 'OPEN' };
  const saldo = totaalCent - betaaldCent;
  const betaalstatus: Betaalstatus = saldo < 0 ? 'TE_VEEL' : saldo === 0 ? 'BETAALD' : betaaldCent > 0 ? 'VOORSCHOT' : 'OPEN';
  return { saldo: saldo / 100, betaalstatus };
}

// --- Contact --------------------------------------------------------------------------------
// Belgisch (of internationaal) nummer voor WhatsApp: enkel cijfers met landcode, anders null.
export function internationaal(telefoon: string | null | undefined): string | null {
  const ruw = String(telefoon ?? '').trim();
  let s = ruw.replace(/\(0\)/g, '').replace(/[^\d+]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  else if (s.startsWith('00')) s = s.slice(2);
  else if (s.startsWith('0')) s = `32${s.slice(1)}`;
  else return null;
  return /^\d{9,15}$/.test(s) ? s : null;
}
// Voor dubbels: alleen de laatste cijfers tellen, hoe het nummer ook geschreven is.
export const telefoonSleutel = (t: string | null | undefined) => { const c = String(t ?? '').replace(/\D/g, ''); return c.length >= 8 ? c.slice(-8) : null; };
// Een domein met accent (marché.eu) in een link moet in de technische schrijfwijze.
export function mailAdresVoorLink(email: string): string {
  const i = email.lastIndexOf('@');
  return i < 0 ? email : `${email.slice(0, i)}@${domainToASCII(email.slice(i + 1)) || email.slice(i + 1)}`;
}

// --- Wat er in de verpakking zit (op de bon en de lijsten) ---------------------------------------
// De omschrijving van het artikel (dezelfde als in de webshop), zonder de regels over de prijs.
// Heeft ze kopjes in hoofdletters (KOUD · FROID, DESSERT, INHOUD), dan begint ze bij het eerste
// kopje: de inleiding ervoor is reclame voor de webshop. Meerdere lege regels worden er één.
// Een prijsregel: "Prijs per persoon", "Stukprijs", "€ 3,00 per soes", "3,50 per stronk", "4 eur per
// potje". Een aantal zonder munt of centen ("2 per persoon", "4 / 6 personen") is inhoud en blijft.
const PRIJSREGEL = [/^(stuk)?prijs\b/i, /^€\s*\d/, /^\d+([.,]\d+)?\s*(€|eur|euro)\s*(per|\/)\s/i, /^\d+[.,]\d{1,2}\s*(per|\/)\s/i,
  /^\d+([.,]\d+)?\s*(per|\/)\s*(kg|kilo|liter)\b/i];
// Een kopje (vet op papier) is kort en in hoofdletters. Een zin in hoofdletters ("OPGELET: 48 UUR
// VOORAF BESTELLEN", "BON APPÉTIT!") is geen kopje.
export const isKopje = (r: string) => r.length <= 40 && /[A-Za-zÀ-ÖØ-öø-ÿ]{3}/.test(r) && r === r.toUpperCase() && r !== r.toLowerCase()
  && !/[.!?]$/.test(r) && !/:\s*\S/.test(r);
// Waar de inhoud begint: bij de eerste regel in hoofdletters, ook een lange of een zin ("AMUSE!",
// "BEVAT NOTEN EN SCHAALDIEREN."), zodat er bovenaan niets wegvalt.
const hoofdletters = (r: string) => /[A-Za-zÀ-ÖØ-öø-ÿ]{3}/.test(r) && r === r.toUpperCase() && r !== r.toLowerCase();
export function bonInhoud(tekst: string | null | undefined): string[] {
  let regels = String(tekst ?? '').replace(/\r/g, '').split('\n').map((r) => r.replace(/\s+/g, ' ').trim())
    .filter((r) => !PRIJSREGEL.some((p) => p.test(r)));
  // Enkel knippen als er een echt kopje is. Zonder kopje is alles inhoud, ook wat boven een zin in
  // hoofdletters staat ("OPGELET: 48 UUR VOORAF BESTELLEN").
  const kop = regels.some(isKopje) ? regels.findIndex(hoofdletters) : -1;
  // Enkel knippen als er onder die regel nog inhoud staat: een los woord of een waarschuwing in
  // hoofdletters onderaan mag de gerechten erboven niet wegnemen.
  if (kop > 0 && regels.slice(kop + 1).some((r) => r && !hoofdletters(r))) regels = regels.slice(kop);
  const uit: string[] = [];
  for (const r of regels) if (r || uit[uit.length - 1]) uit.push(r.slice(0, 300));
  while (uit.length && !uit[uit.length - 1]) uit.pop();
  return uit.slice(0, 40);
}

// --- Wat bevestigd werd ---------------------------------------------------------------------
// Wijzigt hiervan iets na de bevestiging, dan moet de klant een nieuwe krijgen. Een betaling
// hoort er niet bij: die weet de klant zelf.
export function inhoudVan(b: { naam: string; afhaalDag: string | null; afhaalTijd: string | null; lijnen: { naam: string; aantal: unknown; prijs: unknown; eenheid: string }[] }): string {
  const lijnen = b.lijnen.map((l) => `${l.naam}|${Number(l.aantal)}|${Number(l.prijs).toFixed(2)}|${l.eenheid}`).sort();
  return createHash('sha256').update(JSON.stringify([b.naam, b.afhaalDag, b.afhaalTijd, lijnen])).digest('hex');
}
