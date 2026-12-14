import { ibanTekst, type Betaalverzoek } from './betaalverzoek';
import { dagLang, euro, getal, internationaal, mailAdresVoorLink, plusMinuten, uurTekst } from './regels';

// De bevestiging voor de klant: als mail (html en tekst) en als kort bericht voor WhatsApp, sms
// of het eigen mailprogramma. Enkel opbouw, niets versturen.

export type FeestExtra = {
  id: string; productId: string | null;
  titel: string;        // "een kaasplank als extra gang"
  perPersoon: boolean;  // de prijs geldt per persoon
  groep: string;        // GANG | BROOD | WIJN | ANDERE
  inMail: boolean;      // voorstellen in de bevestiging
  trefwoord: string | null; // niet voorstellen als een lijn van de bestelling dit woord bevat
};
export type Voorstel = { titel: string; prijs: number | null; eenheid: string; perPersoon: boolean; foto: string | null };
export type Zaak = { naam: string; adres: string; plaats: string; telefoon: string; email: string };
export type BevestigGegevens = {
  nummer: string; naam: string; telefoon: string | null; email: string | null; personen: number | null; allergieen: string | null;
  afhaalDag: string | null; afhaalTijd: string | null; slotMinuten: number;
  // Nog geen uur: de klant kiest zelf via deze link, tot en met de dag "tot" (null = geen vaste dag).
  keuze: { link: string; tot: string | null } | null;
  wijzigDagen: number;
  lijnen: { naam: string; aantal: number; eenheid: string; prijs: number; totaal: number; geschat: boolean }[];
  totaal: number; betaald: number; saldo: number; geschat: boolean;
  betaal: Betaalverzoek | null; // vraag om het saldo over te schrijven
  voorstellen: Voorstel[];
  uiterste: string | null; // tot en met deze dag kan de klant wijzigen of bijbestellen
};
export type Bevestiging = {
  onderwerp: string; html: string; tekst: string; kort: string;
  whatsapp: string | null; sms: string | null; mailto: string | null;
};

const BLAUW = '#0d4589';
const ROOD = '#6d0f2a';
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const aantalTekst = (l: { aantal: number; eenheid: string; geschat: boolean }) => (l.eenheid === 'KG' ? `${l.geschat ? 'ongeveer ' : ''}${getal(l.aantal)} kg` : getal(l.aantal));

// "€ 16,00 per persoon, dus € 64,00 voor 4 personen"
function voorstelPrijs(v: Voorstel, personen: number | null): string {
  if (v.prijs === null) return '';
  if (v.perPersoon) return `${euro(v.prijs)} per persoon${personen && personen > 1 ? `, dus ${euro(Math.round(v.prijs * 100) * personen / 100)} voor ${personen} personen` : ''}`;
  return `${euro(v.prijs)}${v.eenheid === 'KG' ? ' per kg' : ''}`;
}
// De klant mag zelf een vraagteken of hoofdletter getypt hebben in de titel.
const vraag = (titel: string) => `${titel.trim().replace(/[?.!\s]+$/, '')}?`;

export function maakBevestiging(b: BevestigGegevens, zaak: Zaak): Bevestiging {
  const heeftMenu = b.lijnen.some((l) => /feestmenu/i.test(l.naam));
  const voor = b.personen ? ` voor ${b.personen} ${b.personen === 1 ? 'persoon' : 'personen'}` : '';
  const opening = heeftMenu ? `Je feestmenu${voor} is besteld.` : `Je bestelling${voor} is genoteerd.`;
  const dag = b.afhaalDag ? dagLang(b.afhaalDag) : '';
  const keuze = b.keuze;
  const dank = keuze ? 'Bedankt! Kies hieronder zelf wanneer je alles komt afhalen.' : 'Bedankt! Hieronder vind je alles op een rij.';
  const wanneer = b.afhaalTijd ? `${dag}, tussen ${uurTekst(b.afhaalTijd)} en ${uurTekst(plusMinuten(b.afhaalTijd, b.slotMinuten))} uur`
    : dag ? `${dag}, het uur kies je zelf` : 'de dag en het uur kies je zelf';
  const vrij = `Je ziet enkel de uren die nog vrij zijn.${keuze?.tot ? ` Kies ten laatste op ${dagLang(keuze.tot)}.` : ''}`;
  const waar = [zaak.plaats, zaak.adres].filter(Boolean).join(', ');
  const ongeveer = b.geschat ? 'ongeveer ' : '';
  const betaalRegels: [string, string, boolean][] = [['Totaal', `${ongeveer}${euro(b.totaal)}`, false]];
  if (b.betaald > 0) betaalRegels.push([b.saldo > 0 ? 'Voorschot betaald' : 'Betaald', euro(b.betaald), false]);
  if (b.saldo > 0) betaalRegels.push([b.betaal ? 'Nog te betalen' : 'Nog te betalen bij de afhaling', `${ongeveer}${euro(b.saldo)}`, true]);
  else if (b.saldo < 0) betaalRegels.push(['Krijg je van ons terug', euro(-b.saldo), true]);
  else betaalRegels.push(['Nog te betalen', 'niets, alles is betaald', true]);
  const bet = b.betaal;
  const gegevens: [string, string][] = bet ? [['Bedrag', euro(bet.bedrag)], ['Rekeningnummer', ibanTekst(bet.iban)], ['Op naam van', bet.houder], ['Mededeling', bet.mededeling]] : [];
  const betaalTot = bet ? `Schrijf over ${bet.uiterste ? `ten laatste op ${dagLang(bet.uiterste)}` : 'ten laatste twee werkdagen voor je afhaling'}. Lukt dat niet, dan betaal je gewoon bij de afhaling.` : '';
  const gewicht = b.geschat ? 'We wegen de artikels per kilo bij het klaarmaken. Daardoor kan het bedrag nog licht wijzigen.' : '';
  const allergie = b.allergieen ? `Je gaf dit door over allergieën: ${b.allergieen}` : 'Heeft iemand een allergie? Laat het ons dan zeker weten.';
  const bereik = [zaak.telefoon ? `bel ${zaak.telefoon}` : ''].filter(Boolean);
  // Tot wanneer wijzigen of bijbestellen kan. Zonder afhaaldag is dat nog geen datum.
  const vooraf = b.wijzigDagen > 0 ? `${b.wijzigDagen} ${b.wijzigDagen === 1 ? 'dag' : 'dagen'} voor je afhaling` : 'de dag van je afhaling';
  const totWanneer = b.uiterste ? `tot en met ${dagLang(b.uiterste)}` : !b.afhaalDag ? `tot ${vooraf}` : null;
  const bijbestellen = b.uiterste ? `uiterlijk op ${dagLang(b.uiterste)}` : !b.afhaalDag ? `uiterlijk ${vooraf}` : null;
  const toonVoorstellen = b.voorstellen.length > 0 && !!bijbestellen;
  const onderwerp = `Je bestelling ${b.nummer} bij ${zaak.naam}: ${keuze ? 'kies je afhaalmoment' : `afhalen op ${dag}`}`;

  const cel = 'padding:7px 8px;border-bottom:1px solid #e5e7eb;vertical-align:top';
  const html = [
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1f2937;max-width:620px;margin:0 auto">`,
    `<div style="border-bottom:3px solid ${BLAUW};padding-bottom:6px;margin-bottom:18px;font-family:Georgia,serif;font-size:28px;color:${BLAUW}">${esc(zaak.naam)}</div>`,
    `<p>Dag ${esc(b.naam)},</p>`,
    `<p>${esc(opening)} ${esc(dank)}</p>`,
    `<table cellpadding="0" cellspacing="0" width="100%" style="background:#f3f6fb;border-radius:8px;margin:14px 0 18px"><tr><td style="padding:14px 16px">`,
    `<div style="font-size:13px;color:#4b5563">Je ordernummer</div><div style="font-size:30px;font-weight:bold;color:${BLAUW};line-height:1.2">${esc(b.nummer)}</div>`,
    `<div style="font-size:13px;color:#4b5563;margin-top:10px">Afhalen</div><div style="font-size:17px;font-weight:bold">${esc(wanneer)}</div>`,
    waar ? `<div style="margin-top:2px">${esc(waar)}</div>` : '',
    ...(keuze ? [
      `<table cellpadding="0" cellspacing="0" style="margin:14px 0 8px"><tr><td style="background:${BLAUW};border-radius:8px"><a href="${esc(keuze.link)}" style="display:inline-block;padding:13px 24px;color:#ffffff;font-size:17px;font-weight:bold;text-decoration:none">Kies je afhaalmoment</a></td></tr></table>`,
      `<div style="font-size:14px">${esc(vrij)}</div>`,
      `<div style="font-size:12px;color:#4b5563;margin-top:6px;word-break:break-all">Werkt de knop niet? Open dan ${esc(keuze.link)}</div>`,
    ] : []),
    `<div style="margin-top:8px;font-size:14px">Breng je ordernummer mee.</div>`,
    `</td></tr></table>`,
    `<table cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;font-size:14px">`,
    ...b.lijnen.map((l) => `<tr><td style="${cel};white-space:nowrap">${esc(aantalTekst(l))}${l.eenheid === 'KG' ? '' : ' ×'}</td><td style="${cel}">${esc(l.naam)}</td><td align="right" style="${cel};white-space:nowrap">${euro(l.totaal)}</td></tr>`),
    ...betaalRegels.map(([k, v, vet]) => `<tr><td colspan="2" style="padding:6px 8px">${vet ? `<b>${esc(k)}</b>` : esc(k)}</td><td align="right" style="padding:6px 8px;white-space:nowrap">${vet ? `<b>${esc(v)}</b>` : esc(v)}</td></tr>`),
    `</table>`,
    ...(bet ? [
      `<div style="border:1px solid #bfd0e6;border-radius:8px;padding:14px 16px;margin:18px 0">`,
      `<div style="font-family:Georgia,serif;font-size:20px;color:${BLAUW};margin-bottom:8px">Betalen met een overschrijving</div>`,
      `<table cellpadding="0" cellspacing="0" style="font-size:15px">`,
      ...gegevens.map(([k, v]) => `<tr><td style="padding:3px 14px 3px 0;color:#4b5563;vertical-align:top">${esc(k)}</td><td style="padding:3px 0;font-weight:bold">${esc(v)}</td></tr>`),
      `</table>`,
      `<table cellpadding="0" cellspacing="0" style="margin-top:10px"><tr><td width="${bet.maat}" style="padding-right:12px"><img src="${esc(bet.qr)}" width="${bet.maat}" height="${bet.maat}" alt="QR-code om te betalen" style="display:block"></td><td style="font-size:14px;color:#4b5563;vertical-align:middle">Scan deze code met de app van je bank. Dan is alles al ingevuld.</td></tr></table>`,
      `<p style="margin:10px 0 0;font-size:14px">${esc(betaalTot)}</p>`,
      `</div>`,
    ] : []),
    gewicht ? `<p style="font-size:13px;color:#4b5563">${esc(gewicht)}</p>` : '',
    `<p style="font-size:14px">${esc(allergie)}</p>`,
    ...(toonVoorstellen ? [
      `<div style="border:1px solid #e5d5da;border-radius:8px;padding:14px 16px;margin:18px 0">`,
      `<div style="font-family:Georgia,serif;font-size:20px;color:${ROOD};margin-bottom:8px">Heb je al gedacht aan…</div>`,
      `<table cellpadding="0" cellspacing="0" width="100%">`,
      ...b.voorstellen.map((v) => `<tr>${v.foto ? `<td width="76" style="padding:6px 12px 6px 0;vertical-align:top"><img src="${esc(v.foto)}" width="64" height="64" alt="" style="border-radius:6px;display:block;object-fit:cover"></td>` : '<td width="1"></td>'}<td style="padding:6px 0;vertical-align:middle"><b>${esc(vraag(v.titel))}</b>${voorstelPrijs(v, b.personen) ? `<br><span style="font-size:14px;color:#4b5563">${esc(voorstelPrijs(v, b.personen))}</span>` : ''}</td></tr>`),
      `</table>`,
      `<p style="margin:10px 0 0">Zin gekregen? Antwoord op deze mail${bereik.length ? ` of ${esc(bereik.join(' of '))}` : ''}, ${esc(bijbestellen as string)}. Wij zetten het klaar bij je bestelling.</p>`,
      `</div>`,
    ] : []),
    totWanneer ? `<p>Iets wijzigen? Dat kan ${esc(totWanneer)}. Vermeld dan je ordernummer.</p>` : '',
    `<p>Tot dan!<br>Het team van ${esc(zaak.naam)}</p>`,
    `<hr style="border:none;border-top:1px solid #d1d5db;margin:20px 0 10px">`,
    `<p style="font-size:12px;color:#6b7280">${[esc(zaak.naam), esc(zaak.adres), esc(zaak.telefoon), zaak.email ? `<a href="mailto:${esc(mailAdresVoorLink(zaak.email))}" style="color:#6b7280">${esc(zaak.email)}</a>` : ''].filter(Boolean).join(' · ')}</p>`,
    `</div>`,
  ].join('');

  // Gewone tekst; in WhatsApp en sms antwoordt de klant gewoon op het bericht.
  const alsTekst = (antwoord: string, metContact: boolean) => [
    `Dag ${b.naam},`, '',
    `${opening} Bedankt!`, '',
    `Ordernummer: ${b.nummer}`,
    `Afhalen: ${wanneer}`,
    ...(waar ? [`Waar: ${waar}`] : []),
    ...(keuze ? ['', `Kies hier je afhaalmoment: ${keuze.link}`, vrij, ''] : []),
    'Breng je ordernummer mee.', '',
    ...b.lijnen.map((l) => `- ${aantalTekst(l)}${l.eenheid === 'KG' ? '' : ' x'} ${l.naam}: ${euro(l.totaal)}`),
    ...betaalRegels.map(([k, v]) => `${k}: ${v}`),
    ...(bet ? ['', 'Betalen met een overschrijving:', ...gegevens.map(([k, v]) => `${k}: ${v}`), betaalTot] : []),
    ...(gewicht ? ['', gewicht] : []),
    '', allergie,
    ...(toonVoorstellen ? [
      '', 'Heb je al gedacht aan…',
      ...b.voorstellen.map((v) => `- ${vraag(v.titel)}${voorstelPrijs(v, b.personen) ? ` ${voorstelPrijs(v, b.personen)}` : ''}`),
      `Zin gekregen? Antwoord op ${antwoord}${bereik.length ? ` of ${bereik.join(' of ')}` : ''}, ${bijbestellen}. Wij zetten het klaar bij je bestelling.`,
    ] : []),
    ...(totWanneer ? ['', `Iets wijzigen? Dat kan ${totWanneer}.`] : []),
    '', `Tot dan! Het team van ${zaak.naam}`,
    ...(metContact ? ['', [zaak.adres, zaak.telefoon, zaak.email].filter(Boolean).join(' · ')] : []),
  ].join('\n');

  const tekst = alsTekst('deze mail', true);
  const kort = alsTekst('dit bericht', false);
  const nr = internationaal(b.telefoon);
  return {
    onderwerp, html, tekst, kort,
    whatsapp: nr ? `https://wa.me/${nr}?text=${encodeURIComponent(kort)}` : null,
    sms: nr ? `sms:+${nr}?&body=${encodeURIComponent(kort)}` : null,
    mailto: b.email ? `mailto:${encodeURIComponent(mailAdresVoorLink(b.email)).replace('%40', '@')}?subject=${encodeURIComponent(onderwerp)}&body=${encodeURIComponent(tekst.replace(/\n/g, '\r\n'))}` : null,
  };
}
