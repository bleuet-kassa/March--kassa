import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { ApiFout, roep } from '../api/roep';
import { aantalTekst, BLAUW, btnBlauw, btnGrijs, chip, dagKort, dagLang, euro, rij, stil } from '../pages/feest/basis';

// Openbare pagina voor de klant: kies zelf een vrij afhaalmoment voor je feestbestelling. Geopend
// via de persoonlijke link uit de mail, dus vooral op een telefoon. Volle uren staan er niet bij.
type Uur = { tijd: string; tot: string };
type Data = { zaak: { naam: string; adres: string; plaats: string; telefoon: string }; nummer: string } & (
  | { stand: 'GEANNULEERD' }
  | ({ naam: string; personen: number | null; saldo: number; geschat: boolean; overschrijven: boolean; lijnen: { naam: string; aantal: number; eenheid: string; geschat: boolean }[] } & (
    | { stand: 'AFGEHAALD' }
    | { stand: 'GEKOZEN'; moment: { dag: string; van: string; tot: string } }
    | { stand: 'KIEZEN'; vasteDag: string | null; dagen: { iso: string; uren: Uur[] }[] })));

const punt = (t: string) => t.replace(':', '.').replace(/^0/, '');
const groot = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function AfhaalKeuze() {
  const { code = '' } = useParams();
  const proef = useSearchParams()[0].get('proef') === '1'; // uit een testmail: niets bewaren
  const [data, setData] = useState<Data | null>(null);
  const [weg, setWeg] = useState(false); // de link bestaat niet (meer)
  const [fout, setFout] = useState('');
  const [bezig, setBezig] = useState(false);
  const [dag, setDag] = useState('');
  const [uur, setUur] = useState<Uur | null>(null);
  const pad = `/afhalen/${encodeURIComponent(code)}`;

  const laad = useCallback(async () => {
    try { setData(await roep<Data>('GET', pad)); return true; }
    catch (e) {
      if (e instanceof ApiFout && e.status === 404) setWeg(true);
      else setFout(e instanceof Error ? e.message : 'Laden mislukt.');
      return false;
    }
  }, [pad]);

  useEffect(() => {
    document.title = 'Kies je afhaalmoment — Marché';
    const robots = document.createElement('meta');
    robots.name = 'robots'; robots.content = 'noindex';
    document.head.appendChild(robots);
    void laad();
    // Komt de klant later terug naar deze pagina, dan klopt de lijst met vrije uren weer.
    const terug = () => { if (document.visibilityState === 'visible') void laad(); };
    document.addEventListener('visibilitychange', terug);
    return () => { document.removeEventListener('visibilitychange', terug); robots.remove(); };
  }, [laad]);

  const dagen = data?.stand === 'KIEZEN' ? data.dagen : [];
  const gekozenDag = data?.stand === 'KIEZEN' ? (data.vasteDag ?? dag) : '';
  const uren = dagen.find((d) => d.iso === gekozenDag)?.uren ?? [];
  const keuze = uur && uren.some((u) => u.tijd === uur.tijd) ? uur : null; // intussen volzet: niet meer gekozen

  async function bevestig() {
    if (!keuze || bezig) return;
    setFout('');
    if (proef) { setFout('Dit is een proefmail. Er wordt niets bewaard.'); return; }
    setBezig(true);
    try { setData(await roep<Data>('POST', pad, { dag: gekozenDag, tijd: keuze.tijd })); window.scrollTo({ top: 0 }); }
    catch (e) {
      const tekst = e instanceof Error ? e.message : 'Bewaren mislukt. Probeer opnieuw.';
      if (e instanceof ApiFout && e.status === 409) { setUur(null); await laad(); }
      setFout(tekst);
    } finally { setBezig(false); }
  }

  if (weg) return <Kader><h1 style={titel}>Deze link werkt niet (meer)</h1><p>Open de link nog eens vanuit ons bericht. Lukt het dan nog niet, neem dan contact op met de winkel.</p></Kader>;
  if (!data) return <Kader>{fout ? <><p role="alert">{fout}</p><button type="button" onClick={() => { setFout(''); void laad(); }} style={btnGrijs}>Opnieuw proberen</button></> : <p style={stil}>Laden…</p>}</Kader>;

  const { zaak } = data;
  const bel = zaak.telefoon ? <>Bel ons op <a href={`tel:${zaak.telefoon.replace(/[^\d+]/g, '')}`} style={{ color: BLAUW, whiteSpace: 'nowrap' }}>{zaak.telefoon}</a></> : <>Neem contact op met de winkel</>;
  if (data.stand === 'GEANNULEERD') return <Kader naam={zaak.naam}><h1 style={titel}>Bestelling {data.nummer} is geannuleerd</h1><p>Klopt dat niet? {bel}.</p></Kader>;
  if (data.stand === 'AFGEHAALD') return <Kader naam={zaak.naam}><h1 style={titel}>Bestelling {data.nummer} is al afgehaald</h1><p>Vragen? {bel}.</p></Kader>;

  const waar = [zaak.plaats, zaak.adres].filter(Boolean).join(', ');
  const bestelling = (
    <details style={{ margin: '18px 0' }} open={data.stand === 'GEKOZEN'}>
      <summary style={{ cursor: 'pointer', fontWeight: 600, padding: '6px 0' }}>Je bestelling{data.personen ? ` voor ${data.personen} ${data.personen === 1 ? 'persoon' : 'personen'}` : ''}</summary>
      {data.lijnen.map((l, i) => <div key={i} style={{ padding: '7px 0', borderBottom: '1px solid #e5e7eb' }}><b>{l.geschat ? 'ongeveer ' : ''}{aantalTekst(l)}</b> {l.naam}</div>)}
      <div style={{ padding: '9px 0' }}>{data.saldo > 0 ? <>{data.overschrijven ? 'Nog te betalen' : 'Nog te betalen bij de afhaling'}: <b>{data.geschat ? 'ongeveer ' : ''}{euro(data.saldo)}</b>{data.overschrijven && <><br />Al overgeschreven? Dan hoef je niets meer te doen.</>}</> : data.saldo < 0 ? <>Je krijgt nog {euro(-data.saldo)} terug.</> : 'Alles is betaald.'}</div>
    </details>
  );

  if (data.stand === 'GEKOZEN') {
    const m = data.moment;
    return (
      <Kader naam={zaak.naam}>
        <div role="status">
          <h1 style={titel}>Je afhaalmoment is genoteerd</h1>
          <p>Dag {data.naam}, we zetten alles voor je klaar.</p>
          <div style={{ background: '#f3f6fb', borderRadius: 10, padding: '14px 16px' }}>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{groot(dagLang(m.dag))}</div>
            <div style={{ fontSize: 18 }}>tussen {punt(m.van)} en {punt(m.tot)} uur</div>
            {waar && <div style={{ marginTop: 6 }}>{waar}</div>}
            <div style={{ marginTop: 12 }}>Breng je ordernummer mee:</div>
            <div style={{ fontSize: 34, fontWeight: 800, color: BLAUW, lineHeight: 1.2 }}>{data.nummer}</div>
          </div>
        </div>
        {bestelling}
        <p>Past het toch niet? {bel}.</p>
      </Kader>
    );
  }

  const groepen: [string, Uur[]][] = [['Voormiddag', uren.filter((u) => u.tijd < '12:00')], ['Namiddag', uren.filter((u) => u.tijd >= '12:00')]];
  return (
    <Kader naam={zaak.naam}>
      <h1 style={titel}>Kies je afhaalmoment</h1>
      {dagen.length === 0 ? (
        <p>Online kiezen kan niet meer voor bestelling <b style={{ whiteSpace: 'nowrap' }}>{data.nummer}</b>. {bel}, dan spreken we samen een uur af.</p>
      ) : (
        <>
          <p>Dag {data.naam}, wanneer kom je bestelling <b style={{ whiteSpace: 'nowrap' }}>{data.nummer}</b> afhalen?{waar && <span style={{ display: 'block', ...stil, fontSize: 15, marginTop: 4 }}>{waar}</span>}</p>
          {data.vasteDag ? <h2 style={kop}>{groot(dagLang(data.vasteDag))}</h2> : (
            <>
              <h2 style={kop}>Dag</h2>
              <div style={{ ...rij, gap: 8 }}>{dagen.map((d) => <button type="button" key={d.iso} aria-pressed={dag === d.iso} onClick={() => { setDag(d.iso); setUur(null); setFout(''); }} style={{ ...chip(dag === d.iso), fontSize: 16, minHeight: 44 }}>{dagKort(d.iso)}</button>)}</div>
            </>
          )}
          {gekozenDag && groepen.map(([naam, lijst]) => lijst.length > 0 && (
            <section key={naam}>
              <h3 style={{ fontSize: 15, fontWeight: 600, color: '#4b5563', margin: '16px 0 8px' }}>{naam}</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(128px, 1fr))', gap: 8 }}>
                {lijst.map((u) => <button type="button" key={u.tijd} aria-pressed={keuze?.tijd === u.tijd} onClick={() => { setUur(u); setFout(''); }} style={{ ...chip(keuze?.tijd === u.tijd), borderRadius: 10, minHeight: 46, fontSize: 16, padding: '8px 4px' }}>{punt(u.tijd)} tot {punt(u.tot)}</button>)}
              </div>
            </section>
          ))}
          {gekozenDag && !uren.length && <p>Die dag is net volzet. Kies een andere dag.</p>}
          {bestelling}
          <p style={{ ...stil, fontSize: 15 }}>{data.vasteDag ? 'Past deze dag niet? ' : 'Past er niets? '}{bel}.</p>
          <div style={{ position: 'sticky', bottom: 0, background: '#fff', borderTop: '1px solid #e5e7eb', padding: '12px 0 calc(12px + env(safe-area-inset-bottom))', margin: '0 0 -16px' }}>
            {fout && <div role="alert" style={{ background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 8, padding: '9px 12px', marginBottom: 10 }}>{fout}</div>}
            {keuze && <div aria-live="polite" style={{ marginBottom: 10 }}>{groot(dagLang(gekozenDag))}, tussen <b style={{ whiteSpace: 'nowrap' }}>{punt(keuze.tijd)} en {punt(keuze.tot)} uur</b></div>}
            <button type="button" disabled={!keuze || bezig} onClick={() => void bevestig()} style={{ ...btnBlauw, width: '100%', minHeight: 52, fontSize: 17, ...(keuze ? {} : { background: '#e5e7eb', borderColor: '#e5e7eb', color: '#4b5563', cursor: 'default' }) }}>{bezig ? 'Even geduld…' : keuze ? 'Bevestigen' : gekozenDag ? 'Kies een uur' : 'Kies een dag'}</button>
          </div>
        </>
      )}
    </Kader>
  );
}

const titel: CSSProperties = { fontFamily: 'Georgia, serif', fontWeight: 400, fontSize: 27, lineHeight: 1.2, margin: '0 0 12px', color: BLAUW };
const kop: CSSProperties = { fontSize: 18, margin: '20px 0 8px' };
function Kader({ naam = 'Marché', children }: { naam?: string; children: ReactNode }) {
  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '18px 16px 16px', fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', fontSize: 16, lineHeight: 1.5, color: '#1f2937' }}>
      <div style={{ fontFamily: 'Georgia, serif', fontSize: 24, borderBottom: `3px solid ${BLAUW}`, paddingBottom: 6, marginBottom: 20, color: BLAUW }}>{naam}</div>
      {children}
    </main>
  );
}
