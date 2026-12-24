import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { feest, FeestFout, type Bestelling, type Dag, type Ticket } from './api';

// Gedeelde stukken van de feestschermen: opmaak, datums, meldingen, dag- en uurkeuze.

export const BLAUW = '#0d4589';
export const inp: CSSProperties = { width: '100%', padding: 9, fontSize: 15, boxSizing: 'border-box', border: '1px solid #cbd5e1', borderRadius: 7, fontFamily: 'inherit', background: '#fff' };
export const lab: CSSProperties = { fontSize: 13, color: '#4b5563', display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 };
const knop: CSSProperties = { padding: '9px 14px', borderRadius: 8, cursor: 'pointer', fontSize: 14, fontFamily: 'inherit', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box', minHeight: 40 };
export const btnGroen: CSSProperties = { ...knop, border: '1px solid #15803d', background: '#15803d', color: '#fff', fontWeight: 700 };
export const btnBlauw: CSSProperties = { ...knop, border: `1px solid ${BLAUW}`, background: BLAUW, color: '#fff', fontWeight: 700 };
export const btnGrijs: CSSProperties = { ...knop, border: '1px solid #cbd5e1', background: '#fff', color: '#111827' };
export const btnRood: CSSProperties = { ...knop, border: '1px solid #fca5a5', background: '#fff', color: '#b91c1c' };
export const kaart: CSSProperties = { border: '1px solid #e5e7eb', borderRadius: 10, padding: 14, background: '#fff', marginBottom: 12 };
export const kop: CSSProperties = { margin: '0 0 10px', fontSize: 16, color: '#111827' };
export const rij: CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' };
export const stil: CSSProperties = { color: '#6b7280', fontSize: 13 };
export const chip = (aan: boolean): CSSProperties => ({ padding: '7px 12px', minHeight: 38, borderRadius: 999, border: `1px solid ${aan ? BLAUW : '#cbd5e1'}`, background: aan ? BLAUW : '#fff', color: aan ? '#fff' : '#111827', cursor: 'pointer', fontSize: 14, fontFamily: 'inherit' });

// --- Datums en bedragen ----------------------------------------------------------------------
export const isoVan = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const vandaag = () => isoVan(new Date());
export const plusDagen = (s: string, n: number) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return isoVan(d); };
export const dagKort = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short' });
export const dagLang = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long' });
export const momentTekst = (s: string) => new Date(s).toLocaleString('nl-BE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const euro = (n: number) => `${n < 0 ? '-' : ''}€ ${Math.abs(n).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+,)/g, '.')}`; // € 1.234,50
export const getal = (n: number) => String(Math.round(n * 1000) / 1000).replace('.', ',');
export const leesGetal = (s: string) => Number(String(s).trim().replace(',', '.'));
// Lijntotaal zoals de kassa: per kilo naar boven op 5 cent (zelfde regel als de server).
export const lijnTotaal = (prijs: number, aantal: number, eenheid: string) => { const c = Math.round(Math.round(prijs * 100) * aantal); return (eenheid === 'KG' ? Math.ceil(c / 5) * 5 : c) / 100; };
export const sleutel = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
export const aantalTekst = (l: { aantal: number; eenheid: string }) => (l.eenheid === 'KG' ? `${getal(l.aantal)} kg` : `${getal(l.aantal)} ×`);

export const HERKOMST: [string, string][] = [['PAPIER', 'Papier'], ['MAIL', 'Mail'], ['SMS', 'Sms'], ['WHATSAPP', 'WhatsApp'], ['TELEFOON', 'Telefoon'], ['WINKEL', 'Winkel']];
export const WIJZEN: [string, string][] = [['BANCONTACT', 'Bancontact'], ['CASH', 'Cash'], ['KAART', 'Kaart'], ['QR', 'QR-code'], ['OVERSCHRIJVING', 'Overschrijving'], ['CADEAUBON', 'Cadeaubon'], ['MAALTIJDCHEQUE', 'Maaltijdcheques'], ['ANDERE', 'Andere']];
export const VIA: Record<string, string> = { MAIL: 'mail', MAILPROGRAMMA: 'mail', WHATSAPP: 'WhatsApp', SMS: 'sms', PAPIER: 'papier', TELEFOON: 'telefoon', KLANT: 'de link' };
// De klant heeft de link om zelf een uur te kiezen, maar koos nog niet.
export const klantKiest = (b: Bestelling) => !b.afhaalTijd && !!b.keuzeGevraagdOp && !(b.bevestigdOp && b.bevestigdOp > b.keuzeGevraagdOp) && !['GEANNULEERD', 'AFGEHAALD'].includes(b.status);
// De klant kreeg de vraag om over te schrijven en er staat nog een saldo open.
export const wachtOpGeld = (b: Bestelling) => !!b.betaalGevraagdOp && b.saldo > 0 && b.status !== 'GEANNULEERD';

// --- Kleine labels -----------------------------------------------------------------------------
const KLEUR: Record<string, [string, string]> = { groen: ['#dcfce7', '#166534'], oranje: ['#ffedd5', '#9a3412'], rood: ['#fee2e2', '#991b1b'], grijs: ['#f3f4f6', '#374151'], blauw: ['#dbeafe', '#1e40af'] };
export function Label({ kleur, children }: { kleur: keyof typeof KLEUR | string; children: ReactNode }) {
  const [bg, fg] = KLEUR[kleur] ?? KLEUR.grijs;
  return <span style={{ background: bg, color: fg, borderRadius: 6, padding: '3px 8px', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap' }}>{children}</span>;
}
export function BetaalLabel({ b }: { b: Bestelling }) {
  if (b.betaalstatus === 'TERUG') return <Label kleur="rood">Terug te betalen {euro(-b.saldo)}</Label>;
  if (b.status === 'GEANNULEERD') return null;
  if (b.betaalstatus === 'BETAALD') return <Label kleur="groen">Betaald</Label>;
  if (b.betaalstatus === 'TE_VEEL') return <Label kleur="rood">{euro(-b.saldo)} te veel betaald</Label>;
  if (b.betaalstatus === 'VOORSCHOT') return <Label kleur="oranje">Saldo {euro(b.saldo)}</Label>;
  return <Label kleur="rood">Te betalen {euro(b.saldo)}</Label>;
}
export function StatusLabel({ b }: { b: Bestelling }) {
  if (b.status === 'GEANNULEERD') return <Label kleur="grijs">Geannuleerd</Label>;
  if (b.status === 'AFGEHAALD') return <Label kleur="grijs">Afgehaald</Label>;
  return (
    <>
      {b.status === 'KLAAR' && <Label kleur="blauw">Klaargezet</Label>}
      {b.mailFout ? <Label kleur="rood">Mail niet vertrokken</Label> : klantKiest(b) ? <Label kleur="blauw">Klant kiest nog</Label> : b.bevestigingVerouderd ? <Label kleur="oranje">Opnieuw bevestigen</Label> : b.bevestigdOp ? <Label kleur="groen">{b.bevestigdVia === 'KLANT' ? 'Klant koos zelf' : 'Bevestigd'}</Label> : <Label kleur="grijs">Nog te bevestigen</Label>}
    </>
  );
}

// --- Acties: bezig, fout of een vraag ("toch doen?") ---------------------------------------------
export function useActie() {
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState('');
  const [goed, setGoed] = useState('');
  const [vraag, setVraag] = useState<{ tekst: string; ja: () => void } | null>(null);
  const loopt = useRef(false);
  const doe = useCallback(async (werk: (forceer: boolean) => Promise<string | void>, forceer = false): Promise<void> => {
    if (loopt.current) return;
    loopt.current = true;
    setBezig(true); setFout(''); setGoed(''); setVraag(null);
    try { setGoed((await werk(forceer)) || ''); }
    catch (e) {
      const tekst = e instanceof Error ? e.message : 'Er ging iets mis.';
      if (e instanceof FeestFout && e.kanForceren && !forceer) setVraag({ tekst, ja: () => { void doe(werk, true); } });
      else setFout(tekst);
    } finally { loopt.current = false; setBezig(false); }
  }, []);
  const vraagEerst = (tekst: string, werk: (forceer: boolean) => Promise<string | void>) => { setFout(''); setGoed(''); setVraag({ tekst, ja: () => { void doe(werk); } }); };
  const wis = useCallback(() => { setFout(''); setGoed(''); setVraag(null); }, []);
  return { bezig, fout, goed, vraag, doe, vraagEerst, wis, setFout };
}
export type Actie = ReturnType<typeof useActie>;
export function ActieMelding({ actie }: { actie: Actie }) {
  const vak = (bg: string, rand: string): CSSProperties => ({ background: bg, border: `1px solid ${rand}`, borderRadius: 8, padding: '10px 12px', margin: '10px 0', fontSize: 15 });
  if (actie.vraag) {
    return (
      <div role="alertdialog" style={vak('#fff7ed', '#fdba74')}>
        <div style={{ marginBottom: 8 }}>{actie.vraag.tekst}</div>
        <div style={rij}><button type="button" onClick={actie.vraag.ja} style={btnBlauw}>Ja, doorgaan</button><button type="button" onClick={actie.wis} style={btnGrijs}>Nee</button></div>
      </div>
    );
  }
  if (actie.fout) return <div role="alert" style={vak('#fef2f2', '#fca5a5')}>{actie.fout}</div>;
  if (actie.goed) return <div role="status" style={vak('#f0fdf4', '#86efac')}>{actie.goed}</div>;
  return null;
}

// --- Dag en uur kiezen ------------------------------------------------------------------------
export function useDagen(van: string, aantal: number, teller = 0): Dag[] {
  const [dagen, setDagen] = useState<Dag[]>([]);
  useEffect(() => {
    let weg = false;
    feest.dagen(van, aantal).then((d) => { if (!weg) setDagen(d); }).catch(() => undefined);
    return () => { weg = true; };
  }, [van, aantal, teller]);
  return dagen;
}
export function DagUurKiezer({ dag, tijd, zet, eigen }: { dag: string | null; tijd: string | null; zet: (dag: string | null, tijd: string | null) => void; eigen?: { dag: string | null; tijd: string | null } }) {
  const [teller, setTeller] = useState(0);
  const dagen = useDagen(vandaag(), 35, teller);
  const [later, setLater] = useState(false); // eerst drie weken, de rest op vraag
  const open = dagen.filter((d, i) => (d.open && (later || i < 21)) || d.iso === dag);
  const gekozen = dagen.find((d) => d.iso === dag);
  return (
    <div>
      <div style={{ ...rij, gap: 6 }}>
        <button type="button" onClick={() => zet(null, null)} style={chip(!dag)}>Nog niet gekend</button>
        {open.map((d) => (
          <button type="button" key={d.iso} onClick={() => { zet(d.iso, d.iso === dag ? tijd : null); setTeller((t) => t + 1); }} style={chip(d.iso === dag)}>
            {dagKort(d.iso)}{d.bestellingen > 0 && <span style={{ opacity: .7, marginLeft: 5, fontSize: 12 }}>({d.bestellingen})</span>}
          </button>
        ))}
        {!later && dagen.length > 21 && <button type="button" onClick={() => setLater(true)} style={chip(false)}>Later…</button>}
        {dag && !gekozen && dagen.length > 0 && <span style={chip(true)}>{dagKort(dag)}</span>}
      </div>
      {gekozen && (
        <div style={{ marginTop: 10 }}>
          <div style={{ ...stil, marginBottom: 6 }}>Uur op {dagLang(gekozen.iso)}. Tussen haakjes: hoeveel bestellingen er al staan.</div>
          {!gekozen.open && <div style={{ color: '#b91c1c', fontSize: 14 }}>Deze dag staat dicht voor afhaling.</div>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(92px, 1fr))', gap: 6 }}>
            <button type="button" onClick={() => zet(dag, null)} style={{ ...chip(!tijd), borderRadius: 8, padding: '7px 4px' }}>Nog geen uur</button>
            {gekozen.slots.map((s) => {
              const aan = s.tijd === tijd;
              // De eigen plaats telt niet mee: die is al van deze bestelling.
              const bezet = s.bezet - (eigen?.dag === dag && eigen?.tijd === s.tijd ? 1 : 0);
              const vol = bezet >= s.max;
              return (
                <button type="button" key={s.tijd} onClick={() => zet(dag, s.tijd)} title={`${s.tijd} tot ${s.tot}`}
                  style={{ ...chip(aan), borderRadius: 8, padding: '7px 4px', ...(vol && !aan ? { background: '#fee2e2', color: '#991b1b', borderColor: '#fca5a5' } : {}) }}>
                  {s.tijd}{vol ? <span style={{ fontSize: 12 }}> vol</span> : bezet > 0 && <span style={{ opacity: .7, fontSize: 12 }}> ({bezet})</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// --- Kassaticket zoeken bij een betaling --------------------------------------------------------
export function TicketKiezer({ bedrag, kies, sluit }: { bedrag: string; kies: (t: Ticket) => void; sluit: () => void }) {
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [fout, setFout] = useState('');
  useEffect(() => {
    let weg = false;
    feest.tickets(bedrag).then((t) => { if (!weg) setTickets(t); }).catch((e) => setFout(e instanceof Error ? e.message : 'Laden mislukt'));
    return () => { weg = true; };
  }, [bedrag]);
  return (
    <div style={{ border: '1px solid #cbd5e1', borderRadius: 8, padding: 10, marginTop: 8, background: '#f8fafc' }}>
      <div style={{ ...rij, justifyContent: 'space-between', marginBottom: 6 }}><b>Kassatickets{bedrag ? ` (zelfde bedrag eerst)` : ''}</b><button type="button" onClick={sluit} style={btnGrijs}>Sluiten</button></div>
      {fout && <div style={{ color: '#b91c1c' }}>{fout}</div>}
      {!tickets && !fout && <div style={stil}>Laden…</div>}
      {tickets?.length === 0 && <div style={stil}>Geen tickets gevonden.</div>}
      <div style={{ maxHeight: 300, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
        {tickets?.map((t) => (
          <button type="button" key={t.id} onClick={() => kies(t)} style={{ ...btnGrijs, justifyContent: 'flex-start', textAlign: 'left', borderColor: t.zelfdeBedrag ? '#15803d' : '#cbd5e1' }}>
            <span style={{ minWidth: 0 }}>
              <b>{euro(t.totaal)}</b> · {momentTekst(t.datum)} · {t.betaalwijze?.toLowerCase().replace('_', ' ')}{t.klant ? ` · ${t.klant}` : ''}
              {t.bestellingen.length > 0 && <span style={{ color: '#9a3412' }}> · al bij {t.bestellingen.join(', ')}</span>}
              <span style={{ ...stil, display: 'block' }}>{t.artikels}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

// --- Afdrukken -----------------------------------------------------------------------------------
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

// Wat er in de verpakking van een feestartikel zit (de server geeft de regels, zie bonInhoud).
// Een kopje is kort en in hoofdletters (KOUD · FROID); een zin in hoofdletters is geen kopje.
export const kopje = (r: string) => r.length <= 40 && /[A-Za-zÀ-ÖØ-öø-ÿ]{3}/.test(r) && r === r.toUpperCase() && r !== r.toLowerCase()
  && !/[.!?]$/.test(r) && !/:\s*\S/.test(r);
// Voluit, regel per regel: op de bon en de keukenlijst.
export const inhoudHtml = (regels: string[] | undefined) => (regels?.length
  ? `<div class="i">${regels.map((r) => (r ? `<div>${kopje(r) ? `<b>${esc(r)}</b>` : esc(r)}</div>` : '<div class="t"></div>')).join('')}</div>`
  : '');
// Kort, voor de lijst met alle bestellingen (dezelfde inhoud komt daar bij elke bestelling terug):
// per kopje één alinea, de regels erachter gescheiden door een punt ("KOUD · FROID: carpaccio · venkel").
export function inhoudKort(regels: string[] | undefined): string {
  if (!regels?.length) return '';
  const blokken: { kop: string | null; delen: string[] }[] = [];
  let nu: { kop: string | null; delen: string[] } | null = null;
  for (const r of regels) {
    if (!r) { if (nu && (nu.delen.length || !nu.kop)) nu = null; continue; } // een lege regel sluit het blok, niet een kopje zonder inhoud
    if (kopje(r)) { nu = { kop: r.replace(/\s*:$/, ''), delen: [] }; blokken.push(nu); continue; }
    if (!nu) { nu = { kop: null, delen: [] }; blokken.push(nu); }
    nu.delen.push(r);
  }
  // Vaste spatie voor het punt: een nieuwe regel begint nooit met een punt.
  return `<div class="ik">${blokken.map((b) => `<div>${b.kop ? `<b>${esc(b.kop)}</b>${b.delen.length ? ': ' : ''}` : ''}${b.delen.map(esc).join('&nbsp;· ')}</div>`).join('')}</div>`;
}

// Tekst veilig in een CSS-string (de voettekst van de afdruk).
const cssTekst = (s: string) => `"${s.replace(/[\\"]/g, '\\$&').replace(/[\n\r<>]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;
// voet: false = geen titel en bladnummer onderaan (een blad voor de klant). css: extra opmaak.
export function drukAf(titel: string, inhoud: string, o: { voet?: boolean; css?: string } = {}) {
  const w = window.open('', '_blank');
  if (!w) throw new Error('De browser hield het afdrukvenster tegen. Sta pop-ups toe voor deze site.');
  // Elk blad houdt een rand, ook blad 2 van een lange lijst, met onderaan de titel en het bladnummer.
  // De lege kop- en voettekst houden de datum en het webadres van de browser van het papier.
  const voet = o.voet === false ? '""' : `${cssTekst(titel)} " · blad " counter(page) " van " counter(pages)`;
  w.document.write(`<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>${esc(titel)}</title><style>
    body{font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#111;margin:2mm}h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:16px 0 6px;break-after:avoid}
    table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:5px 6px;border-bottom:1px solid #bbb;vertical-align:top}tr{page-break-inside:avoid}
    .n{font-size:17px;font-weight:bold;white-space:nowrap}.r{text-align:right;white-space:nowrap}.w{color:#a00;font-weight:bold}
    @page{margin:8mm 12mm;@top-left{content:""}@bottom-right{content:${voet};font-family:Arial,Helvetica,sans-serif;font-size:9px;color:#555}}
    .i{font-size:12px;line-height:1.35;margin:4px 0 2px;color:#222}.i .t{height:6px}.ik{font-size:12px;line-height:1.35;margin:1px 0 5px 12px;color:#222}${o.css ?? ''}</style></head><body>${inhoud}</body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);
}
