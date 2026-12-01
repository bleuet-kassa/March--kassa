import { JURIDISCH_MAIL, tekstNaarHtml, tekstNaarPlat, vulGegevensIn, type ZaakGegevens } from '../common/juridischeTeksten';

// De mails bij een betaalde webshopbestelling: de bevestiging voor de klant en de melding voor
// de winkel. Enkel opbouw, niets versturen: zo kan de beheerder ook een voorbeeld bekijken.
//
// De klant moet na een aankoop op afstand een bevestiging op een duurzame drager krijgen met
// alle gegevens van de bestelling en de zaak, de voorwaarden en het herroepingsrecht met het
// modelformulier (art. VI.45, §1 en VI.46, §7 WER). Daarom staan die teksten volledig in de mail.

export type BestelLijn = {
  naam: string; aantal: number; eenheid: string | null; eenheidsprijs: number; totaal: number;
  btw: number; btwBedrag: number; isStatiegeld: boolean; isLevering: boolean;
};
export type BestelMailGegevens = {
  bestelnummer: string; besteldOp: Date; naam: string; email: string; telefoon: string | null; adres: string | null;
  leverwijze: string | null; gewensteDag: string | null; gewensteTijd: string | null;
  totaal: number; test: boolean; lijnen: BestelLijn[];
  leverNaam?: string | null; // zoals de klant de leverkost zag, bv. "Levering (12,3 km)"
};
// De zaak: gegevens voor de teksten en de voettekst, het afhaaladres (de winkel) en de site.
// tekstenVanBestelling: de voorwaarden zijn die van het moment van de bestelling (bewaarde
// versie); anders zijn het de teksten van vandaag (oudere bestelling, of het voorbeeld).
export type Zaak = ZaakGegevens & { winkelAdres: string | null; site: string; voorwaarden: string; herroeping: string; tekstenVanBestelling?: boolean };
export type Mail = { onderwerp: string; html: string; tekst: string };

const BLAUW = '#0d4589';
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const euro = (n: number) => '€ ' + n.toFixed(2).replace('.', ',');
const getal = (n: number) => String(Math.round(n * 1000) / 1000).replace('.', ',');
const aantalTekst = (l: BestelLijn) => (l.eenheid === 'KG' ? `${getal(l.aantal)} kg` : getal(l.aantal));
const dagLang = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('nl-BE', { timeZone: 'Europe/Brussels', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const dagKort = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('nl-BE', { timeZone: 'Europe/Brussels', weekday: 'short', day: 'numeric', month: 'short' });
const moment = (d: Date) => d.toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', dateStyle: 'long', timeStyle: 'short' });

// Artikels eerst, dan het statiegeld, dan de levering (die staat per btw-tarief apart, voor de
// klant is dat één bedrag).
function rijen(b: BestelMailGegevens) {
  const levering = b.lijnen.filter((l) => l.isLevering);
  const uit = [
    ...b.lijnen.filter((l) => !l.isLevering && !l.isStatiegeld).map((l) => ({ aantal: aantalTekst(l), naam: l.naam, prijs: euro(l.eenheidsprijs) + (l.eenheid === 'KG' ? '/kg' : ''), totaal: l.totaal, grijs: false })),
    ...b.lijnen.filter((l) => !l.isLevering && l.isStatiegeld).map((l) => ({ aantal: aantalTekst(l), naam: l.naam, prijs: euro(l.eenheidsprijs), totaal: l.totaal, grijs: true })),
  ];
  if (levering.length) uit.push({ aantal: '', naam: b.leverNaam || 'Levering', prijs: '', totaal: Math.round(levering.reduce((s, l) => s + l.totaal, 0) * 100) / 100, grijs: false });
  return uit;
}

// Btw per tarief, zoals berekend bij de verkoop. Tarieven zonder btw (statiegeld) niet.
function btwPerTarief(b: BestelMailGegevens) {
  const per = new Map<number, number>();
  for (const l of b.lijnen) per.set(l.btw, (per.get(l.btw) ?? 0) + l.btwBedrag);
  return [...per.entries()].filter(([, bedrag]) => Math.round(bedrag * 100) !== 0).sort((a, b2) => a[0] - b2[0]);
}

function wanneer(b: BestelMailGegevens, zaak: Zaak) {
  const leveren = b.leverwijze === 'LEVEREN';
  const dag = b.gewensteDag ? dagLang(b.gewensteDag) : 'de afgesproken dag';
  if (leveren) return { titel: 'Levering', regels: [`Op ${dag}${b.gewensteTijd ? `, gewenst uur ${b.gewensteTijd}` : ''}.`, `Leveradres: ${b.adres ?? '—'}`] };
  return {
    titel: 'Afhalen in de winkel',
    regels: [`Op ${dag}${b.gewensteTijd ? ` om ${b.gewensteTijd}` : ', tijdens de openingsuren'}.`, ...(zaak.winkelAdres ? [`Adres: ${zaak.winkelAdres}`] : [])],
  };
}

function contactTekst(zaak: Zaak) {
  return [zaak.email, zaak.telefoon].filter(Boolean).join(' of ') || 'de gegevens onderaan';
}

export function voettekst(zaak: Zaak) {
  return [zaak.bedrijf, zaak.adres, zaak.ondernemingsnummer ? `ondernemingsnummer ${zaak.ondernemingsnummer}` : null, zaak.btw ? `btw ${zaak.btw}` : null, zaak.email, zaak.telefoon]
    .filter(Boolean).join(' · ');
}

const TEST_MELDING = 'Dit is een testbestelling: er werd niets echt betaald en ze wordt niet klaargezet.';

// De bevestiging voor de klant.
export function klantMail(b: BestelMailGegevens, zaak: Zaak): Mail {
  const voorwaarden = vulGegevensIn(zaak.voorwaarden, zaak);
  const herroeping = vulGegevensIn(zaak.herroeping, zaak);
  const r = rijen(b);
  const btw = btwPerTarief(b);
  const w = wanneer(b, zaak);
  const herroepLink = `${zaak.site}${JURIDISCH_MAIL.herroeping.pad}`;
  const onderwerp = `${b.test ? '[TEST] ' : ''}Bevestiging van je bestelling ${b.bestelnummer} bij Marché`;
  const tekstenInleiding = `Hieronder staan onze algemene voorwaarden en je herroepingsrecht met het modelformulier, ${zaak.tekstenVanBestelling ? 'zoals ze golden toen je bestelde' : 'zoals ze vandaag gelden'}.`;

  const cel = 'padding:6px 8px;border-bottom:1px solid #e5e7eb;vertical-align:top';
  const html = [
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937;max-width:640px">`,
    `<div style="border-bottom:3px solid ${BLAUW};padding-bottom:6px;margin-bottom:16px;font-family:Georgia,serif;font-size:26px;color:${BLAUW}">Marché</div>`,
    b.test ? `<p style="background:#fef3c7;color:#92400e;padding:8px 12px;border-radius:6px;font-weight:bold">${TEST_MELDING}</p>` : '',
    `<p>Dag ${esc(b.naam)},</p>`,
    `<p>Bedankt voor je bestelling. We ontvingen je betaling, je bestelling is dus definitief. Hieronder vind je alle gegevens. Bewaar deze e-mail.</p>`,
    `<table cellpadding="0" cellspacing="0" style="margin:8px 0 16px;font-size:14px">`,
    `<tr><td style="padding:2px 16px 2px 0;color:#6b7280">Bestelnummer</td><td style="padding:2px 0"><b>${esc(b.bestelnummer)}</b></td></tr>`,
    `<tr><td style="padding:2px 16px 2px 0;color:#6b7280">Besteld op</td><td style="padding:2px 0">${esc(moment(b.besteldOp))}</td></tr>`,
    `<tr><td style="padding:2px 16px 2px 0;color:#6b7280">Betaling</td><td style="padding:2px 0">online, via Mollie</td></tr>`,
    `</table>`,
    `<table cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;font-size:14px">`,
    `<tr style="background:#f3f4f6"><th align="left" style="${cel}">Aantal</th><th align="left" style="${cel}">Artikel</th><th align="right" style="${cel}">Prijs</th><th align="right" style="${cel}">Totaal</th></tr>`,
    ...r.map((l) => `<tr${l.grijs ? ' style="color:#6b7280"' : ''}><td style="${cel}">${esc(l.aantal)}</td><td style="${cel}">${esc(l.naam)}</td><td align="right" style="${cel};white-space:nowrap">${esc(l.prijs)}</td><td align="right" style="${cel};white-space:nowrap">${euro(l.totaal)}</td></tr>`),
    `<tr><td colspan="3" style="padding:8px"><b>Totaal betaald (incl. btw)</b></td><td align="right" style="padding:8px;white-space:nowrap"><b>${euro(b.totaal)}</b></td></tr>`,
    btw.length ? `<tr><td colspan="4" style="padding:0 8px 8px;color:#6b7280;font-size:13px">Waarvan btw: ${btw.map(([pct, bedrag]) => `${getal(pct)}% ${euro(bedrag)}`).join(' · ')}</td></tr>` : '',
    `</table>`,
    `<p style="margin:16px 0 4px;font-weight:bold;color:${BLAUW}">${w.titel}</p>`,
    `<p style="margin:0 0 12px">${w.regels.map(esc).join('<br>')}</p>`,
    `<p>Iets wijzigen of annuleren? Neem zo snel mogelijk contact met ons op via ${esc(contactTekst(zaak))}, en vermeld je bestelnummer.</p>`,
    `<hr style="border:none;border-top:1px solid #d1d5db;margin:24px 0 12px">`,
    `<div style="font-size:12px;color:#4b5563">`,
    `<p style="margin:0 0 8px">${esc(tekstenInleiding)}</p>`,
    `<p style="margin:16px 0 4px;font-size:14px;font-weight:bold;color:#1f2937">${esc(JURIDISCH_MAIL.voorwaarden.titel)}</p>`,
    tekstNaarHtml(voorwaarden),
    `<p style="margin:16px 0 4px;font-size:14px;font-weight:bold;color:#1f2937">${esc(JURIDISCH_MAIL.herroeping.titel)}</p>`,
    `<p style="margin:0 0 8px">Herroepen kan met de knop op <a href="${esc(herroepLink)}">${esc(herroepLink)}</a>.</p>`,
    tekstNaarHtml(herroeping),
    `</div>`,
    `<hr style="border:none;border-top:1px solid #d1d5db;margin:24px 0 12px">`,
    `<p style="font-size:12px;color:#6b7280">${esc(voettekst(zaak))}<br><a href="${esc(zaak.site)}/privacy">Privacyverklaring</a></p>`,
    `</div>`,
  ].join('');

  const kol = (s: string, n: number) => (s.length >= n ? `${s} ` : s + ' '.repeat(n - s.length));
  const tekst = [
    'MARCHÉ',
    ...(b.test ? ['', TEST_MELDING] : []),
    '',
    `Dag ${b.naam},`,
    '',
    'Bedankt voor je bestelling. We ontvingen je betaling, je bestelling is dus definitief. Hieronder vind je alle gegevens. Bewaar deze e-mail.',
    '',
    `Bestelnummer: ${b.bestelnummer}`,
    `Besteld op: ${moment(b.besteldOp)}`,
    'Betaling: online, via Mollie',
    '',
    ...r.map((l) => `${kol(l.aantal, 8)}${l.naam}${l.prijs ? ` (${l.prijs})` : ''}: ${euro(l.totaal)}`),
    `Totaal betaald (incl. btw): ${euro(b.totaal)}`,
    ...(btw.length ? [`Waarvan btw: ${btw.map(([pct, bedrag]) => `${getal(pct)}% ${euro(bedrag)}`).join(' · ')}`] : []),
    '',
    w.titel.toUpperCase(),
    ...w.regels,
    '',
    `Iets wijzigen of annuleren? Neem zo snel mogelijk contact met ons op via ${contactTekst(zaak)}, en vermeld je bestelnummer.`,
    '',
    '----------------------------------------',
    tekstenInleiding,
    '',
    JURIDISCH_MAIL.voorwaarden.titel.toUpperCase(),
    tekstNaarPlat(voorwaarden),
    '',
    JURIDISCH_MAIL.herroeping.titel.toUpperCase(),
    `Herroepen kan met de knop op ${herroepLink}.`,
    tekstNaarPlat(herroeping),
    '',
    '----------------------------------------',
    voettekst(zaak),
    `Privacyverklaring: ${zaak.site}/privacy`,
  ].join('\n');

  return { onderwerp, html, tekst };
}

// De melding voor de winkel: wie, wat en wanneer, met een link naar Bestellingen.
export function winkelMail(b: BestelMailGegevens, zaak: Zaak): Mail {
  const leveren = b.leverwijze === 'LEVEREN';
  const r = rijen(b);
  const wanneerKort = b.gewensteDag ? `${dagKort(b.gewensteDag)}${b.gewensteTijd ? ` ${b.gewensteTijd}` : ''}` : '';
  const onderwerp = `${b.test ? '[TEST] ' : ''}Nieuwe bestelling ${b.bestelnummer}: ${leveren ? 'leveren' : 'afhalen'} ${wanneerKort}, ${euro(b.totaal)}`.replace(/\s+,/, ',');
  const link = `${zaak.site}/kassa/bestellingen`;
  const klant = [b.naam, b.email, b.telefoon].filter(Boolean) as string[];
  const wanneer = `${leveren ? 'Leveren' : 'Afhalen'}${b.gewensteDag ? ` op ${dagLang(b.gewensteDag)}` : ''}${b.gewensteTijd ? ` om ${b.gewensteTijd}` : ''}`;
  const html = [
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937;max-width:640px">`,
    b.test ? `<p style="background:#fef3c7;color:#92400e;padding:8px 12px;border-radius:6px;font-weight:bold">${TEST_MELDING}</p>` : '',
    `<p>Er is een nieuwe betaalde bestelling binnen via de webshop.</p>`,
    `<p><b>${esc(b.bestelnummer)}</b> · ${euro(b.totaal)} betaald, besteld op ${esc(moment(b.besteldOp))}</p>`,
    `<p><b>${esc(wanneer)}</b>${leveren && b.adres ? `<br>Leveradres: ${esc(b.adres)}` : ''}</p>`,
    `<p>Klant: ${klant.map(esc).join(' · ')}</p>`,
    `<ul style="padding-left:20px">${r.map((l) => `<li>${esc(l.aantal ? `${l.aantal} × ` : '')}${esc(l.naam)}: ${euro(l.totaal)}</li>`).join('')}</ul>`,
    `<p><a href="${esc(link)}">Open de bestelling in de kassa</a> (Bestellingen). Antwoorden op deze mail gaat naar de klant.</p>`,
    `</div>`,
  ].join('');
  const tekst = [
    ...(b.test ? [TEST_MELDING, ''] : []),
    'Er is een nieuwe betaalde bestelling binnen via de webshop.',
    '',
    `${b.bestelnummer} · ${euro(b.totaal)} betaald, besteld op ${moment(b.besteldOp)}`,
    wanneer,
    ...(leveren && b.adres ? [`Leveradres: ${b.adres}`] : []),
    `Klant: ${klant.join(' · ')}`,
    '',
    ...r.map((l) => `- ${l.aantal ? `${l.aantal} × ` : ''}${l.naam}: ${euro(l.totaal)}`),
    '',
    `Open de bestelling in de kassa: ${link}`,
    'Antwoorden op deze mail gaat naar de klant.',
  ].join('\n');
  return { onderwerp, html, tekst };
}
