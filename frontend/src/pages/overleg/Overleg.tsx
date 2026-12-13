import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getVerkoper } from '../../auth';
import { huidigAbonnement, pushOndersteund, schakelMeldingenIn, staatOpBeginscherm } from '../../push';
import { btnBlauw, btnGrijs, chip, dagLang, inp, isoVan, rij, stil } from '../feest/basis';
import { Ballon, foutTekst, type Doe, type Gedeeld } from './Ballon';
import { Schrijven } from './Schrijven';
import { meldStand, overleg, type Bericht, type Draad, type Lid, type Lijst, type Stand } from './api';
import './overleg.css';

const VERVERS_MS = 5000;

// Het overleg: één gesprek, een lijst van wat nog opgevolgd moet worden, en zoeken.
export function Overleg({ modus, sluit }: { modus: 'paneel' | 'pagina'; sluit: () => void }) {
  const ikId = getVerkoper()?.id ?? '';
  const [tab, setTab] = useState<'gesprek' | 'volgen' | 'zoek'>('gesprek');
  const [berichten, setBerichten] = useState<Bericht[] | null>(null);
  const [meer, setMeer] = useState(false);
  const [leden, setLeden] = useState<Lid[]>([]);
  const [stand, setStand] = useState<Stand | null>(null);
  const [nieuwVanaf, setNieuwVanaf] = useState<number | null>(null); // streep "Nieuw" bij het openen
  const [versie, setVersie] = useState(0); // telkens iets wijzigde: de opvolglijst laadt opnieuw
  const [fout, setFout] = useState('');
  const [reactieOp, setReactieOp] = useState<Bericht | null>(null);
  const sinds = useRef('');
  const huidig = useRef<{ berichten: Bericht[]; meer: boolean }>({ berichten: [], meer: false });

  const naam = useCallback((b: { doorId?: string; door: string }) => leden.find((l) => l.id === b.doorId)?.naam ?? b.door, [leden]);
  const zetStand = useCallback((s: Stand) => { setStand(s); meldStand(s); }, []);
  const zetBerichten = useCallback((rijen: Bericht[], nogOuder: boolean) => { huidig.current = { berichten: rijen, meer: nogOuder }; setBerichten(rijen); setMeer(nogOuder); }, []);

  // Nieuwe en gewijzigde berichten invoegen; berichten van vóór het geladen stuk komen er pas bij
  // als iemand "Oudere berichten" kiest.
  const voegIn = useCallback((rijen: Bericht[]) => {
    const { berichten: nu, meer: nogOuder } = huidig.current;
    const perId = new Map(nu.map((b) => [b.id, b]));
    const anders = rijen.filter((b) => JSON.stringify(perId.get(b.id)) !== JSON.stringify(b));
    if (!anders.length) return;
    const eerste = nu[0]?.nr ?? 0;
    for (const b of anders) if (!nogOuder || b.nr >= eerste) perId.set(b.id, b);
    zetBerichten([...perId.values()].sort((a, b) => a.nr - b.nr), nogOuder);
    setVersie((v) => v + 1);
  }, [zetBerichten]);

  const ververs = useCallback(async () => {
    if (sinds.current) {
      const r = await overleg.nieuw(sinds.current);
      sinds.current = r.nu; voegIn(r.berichten); zetStand(r.stand);
      return;
    }
    const g = await overleg.gesprek();
    sinds.current = g.nu;
    zetBerichten(g.berichten, g.meer); setLeden(g.leden); zetStand(g.stand);
    if (g.stand.ongelezen) setNieuwVanaf(g.stand.gelezenTot);
  }, [voegIn, zetBerichten, zetStand]);

  // Elke vijf seconden kijken of er iets bij kwam, enkel zolang het scherm zichtbaar is.
  useEffect(() => {
    let weg = false, timer = 0, loopt = false;
    const kijk = async () => {
      window.clearTimeout(timer);
      if (weg || loopt) return;
      loopt = true;
      try { if (!document.hidden) { await ververs(); if (!weg) setFout(''); } }
      catch (e) { if (!weg) setFout(foutTekst(e)); }
      loopt = false;
      if (!weg) timer = window.setTimeout(kijk, VERVERS_MS);
    };
    void kijk();
    const zichtbaar = () => { if (!document.hidden) void kijk(); };
    document.addEventListener('visibilitychange', zichtbaar);
    return () => { weg = true; window.clearTimeout(timer); document.removeEventListener('visibilitychange', zichtbaar); };
  }, [ververs]);

  // Wat in het gesprek op het scherm staat, is gelezen.
  const laatsteNr = berichten?.length ? berichten[berichten.length - 1].nr : 0;
  const gemeld = useRef(0);
  useEffect(() => {
    if (tab !== 'gesprek' || document.hidden || laatsteNr <= gemeld.current) return;
    gemeld.current = laatsteNr;
    overleg.gelezen(laatsteNr).then(zetStand).catch(() => { gemeld.current = 0; });
  }, [tab, laatsteNr, zetStand, versie]);

  async function ouder() {
    const eerste = huidig.current.berichten[0]?.nr;
    if (!eerste) return;
    try {
      const g = await overleg.gesprek(eerste);
      const perId = new Map([...g.berichten, ...huidig.current.berichten].map((b) => [b.id, b]));
      zetBerichten([...perId.values()].sort((a, b) => a.nr - b.nr), g.meer);
    } catch (e) { setFout(foutTekst(e)); }
  }

  const doe: Doe = async (werk) => {
    setFout('');
    try { voegIn([await werk()]); } catch (e) { setFout(foutTekst(e)); return false; }
    await ververs().catch(() => undefined); // ook de regel "heeft dit afgehandeld"; lukt dat nu niet, dan over enkele seconden
    return true;
  };

  const tabKnop = (t: typeof tab, tekst: string) => <button type="button" onClick={() => setTab(t)} aria-pressed={tab === t} style={chip(tab === t)}>{tekst}</button>;
  const gedeeld: Gedeeld = { ikId, leden, naam, doe, reageer: setReactieOp };
  return (
    <section className={`ov ov-${modus}`} aria-label="Overleg">
      <header style={{ padding: '10px 12px', borderBottom: '1px solid #e5e7eb' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <strong style={{ fontSize: 17 }}>Overleg</strong>
          <span style={{ ...stil, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title="Wie meeleest">{leden.map((l) => l.naam).join(', ')}</span>
          <button type="button" onClick={sluit} aria-label="Overleg sluiten" style={{ ...btnGrijs, padding: '4px 12px' }}>✕</button>
        </div>
        <div style={{ ...rij, gap: 6, marginTop: 8 }}>
          {tabKnop('gesprek', 'Gesprek')}
          {tabKnop('volgen', `Op te volgen${stand?.open ? ` (${stand.open})` : ''}`)}
          {tabKnop('zoek', 'Zoeken')}
        </div>
        <Meldingen />
      </header>
      {tab === 'gesprek'
        ? <Gesprek berichten={berichten} meer={meer} ouder={ouder} nieuwVanaf={nieuwVanaf} {...gedeeld} />
        : <Draden key={tab} zoeken={tab === 'zoek'} versie={versie} voorMij={stand?.voorMij ?? 0} {...gedeeld} />}
      {fout && <div role="alert" style={{ background: '#fef2f2', borderTop: '1px solid #fca5a5', padding: '8px 12px', fontSize: 14, color: '#991b1b' }}>{fout}</div>}
      <Schrijven ikId={ikId} leden={leden} naam={naam} reactieOp={reactieOp} stopReactie={() => setReactieOp(null)} geplaatst={(b) => { setNieuwVanaf(null); voegIn([b]); }} />
    </section>
  );
}

function Gesprek({ berichten, meer, ouder, nieuwVanaf, ...g }: Gedeeld & { berichten: Bericht[] | null; meer: boolean; ouder: () => Promise<void>; nieuwVanaf: number | null }) {
  const vak = useRef<HTMLDivElement>(null);
  const onderaan = useRef(true);
  const vorige = useRef({ eerste: 0, laatste: 0, hoogte: 0 });
  const [nieuwOnder, setNieuwOnder] = useState(false);
  const [bezig, setBezig] = useState(false);
  const naarOnder = () => { const v = vak.current; if (v) v.scrollTop = v.scrollHeight; setNieuwOnder(false); };

  // Onderaan blijven hangen bij een nieuw bericht, maar niet wegspringen bij wie hoger aan het lezen is.
  useLayoutEffect(() => {
    const v = vak.current;
    if (!v || !berichten?.length) return;
    const eerste = berichten[0].nr, laatste = berichten[berichten.length - 1], o = vorige.current;
    if (o.laatste && eerste < o.eerste) v.scrollTop += v.scrollHeight - o.hoogte; // oudere berichten erbij: zelfde plaats houden
    else if (!o.laatste || onderaan.current || (laatste.nr > o.laatste && laatste.doorId === g.ikId)) v.scrollTop = v.scrollHeight;
    else if (laatste.nr > o.laatste) setNieuwOnder(true);
    vorige.current = { eerste, laatste: laatste.nr, hoogte: v.scrollHeight };
  }, [berichten, g.ikId]);

  if (!berichten) return <div className="ov-lijst" style={stil}>Laden…</div>;
  const eersteNieuw = nieuwVanaf == null ? null : berichten.find((b) => b.nr > nieuwVanaf && b.doorId !== g.ikId)?.id;
  let dag = '';
  return (
    <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div ref={vak} className="ov-lijst" data-sleepscroll onScroll={(e) => { const v = e.currentTarget; onderaan.current = v.scrollHeight - v.scrollTop - v.clientHeight < 60; if (onderaan.current) setNieuwOnder(false); }}>
        {meer && <div style={{ textAlign: 'center', marginBottom: 8 }}><button type="button" disabled={bezig} onClick={async () => { setBezig(true); await ouder(); setBezig(false); }} style={btnGrijs}>{bezig ? 'Laden…' : 'Oudere berichten'}</button></div>}
        {!berichten.length && <p style={{ ...stil, textAlign: 'center', marginTop: 40 }}>Nog geen berichten. Schrijf hieronder de eerste vraag of aanpassing.</p>}
        {berichten.map((b) => {
          const d = isoVan(new Date(b.createdAt));
          const nieuweDag = d !== dag; dag = d;
          return (
            <div key={b.id}>
              {nieuweDag && <div style={{ textAlign: 'center', margin: '14px 0 8px' }}><span style={{ ...stil, background: '#e2e8f0', borderRadius: 999, padding: '3px 12px' }}>{dagLang(d)}</span></div>}
              {eersteNieuw === b.id && <div style={{ ...stil, color: '#b91c1c', fontWeight: 700, borderBottom: '1px solid #fca5a5', margin: '10px 0', textAlign: 'center' }}>Nieuw</div>}
              <Ballon b={b} metOnderwerp {...g} />
            </div>
          );
        })}
      </div>
      {nieuwOnder && <button type="button" onClick={naarOnder} style={{ ...btnBlauw, position: 'absolute', bottom: 10, left: '50%', transform: 'translateX(-50%)', borderRadius: 999 }}>↓ Nieuwe berichten</button>}
    </div>
  );
}

// Opvolglijst en zoekresultaten: per onderwerp alles bij elkaar.
const LEEG: Record<Lijst, string> = { OPEN: 'Alles is afgehandeld.', MIJN: 'Niets dat op jou wacht.', KLAAR: 'Nog niets afgehandeld.', ZOEK: 'Niets gevonden.' };
function Draden({ zoeken, versie, voorMij, ...g }: Gedeeld & { zoeken: boolean; versie: number; voorMij: number }) {
  const [lijst, setLijst] = useState<Lijst>(zoeken ? 'ZOEK' : 'OPEN');
  const [zoek, setZoek] = useState('');
  const [draden, setDraden] = useState<Draad[] | null>(zoeken ? [] : null);
  const [fout, setFout] = useState('');
  const verzoek = useRef(0);
  useEffect(() => {
    const nr = ++verzoek.current;
    const t = window.setTimeout(() => {
      overleg.onderwerpen(lijst, zoek)
        .then((r) => { if (nr === verzoek.current) { setDraden(r.onderwerpen); setFout(''); } })
        .catch((e) => { if (nr === verzoek.current) setFout(foutTekst(e)); });
    }, zoeken ? 250 : 0);
    return () => window.clearTimeout(t);
  }, [lijst, zoek, versie, zoeken]);
  const keuzes: [Lijst, string][] = [['OPEN', 'Open'], ['MIJN', `Voor mij${voorMij ? ` (${voorMij})` : ''}`], ['KLAAR', 'Afgehandeld']];
  return (
    <div className="ov-lijst" data-sleepscroll>
      {zoeken
        ? <input value={zoek} onChange={(e) => setZoek(e.target.value)} autoFocus placeholder="Zoek in alle berichten…" aria-label="Zoek in alle berichten" style={{ ...inp, marginBottom: 10 }} />
        : <div style={{ ...rij, gap: 6, marginBottom: 10 }}>{keuzes.map(([l, t]) => <button key={l} type="button" onClick={() => { if (l !== lijst) { setDraden(null); setLijst(l); } }} aria-pressed={lijst === l} style={chip(lijst === l)}>{t}</button>)}</div>}
      {fout && <p role="alert" style={{ color: '#991b1b', fontSize: 14 }}>{fout}</p>}
      {!draden ? <p style={stil}>Laden…</p>
        : !draden.length ? <p style={stil}>{zoeken && zoek.trim().length < 2 ? 'Typ minstens twee letters. Je zoekt in alle berichten, ook de afgehandelde.' : LEEG[lijst]}</p>
          : draden.map((d) => (
            <div key={d.id} style={{ border: '1px solid #cbd5e1', borderRadius: 10, background: '#fff', padding: 10, marginBottom: 10 }}>
              <Ballon b={d} inKaart {...g} />
              {d.reacties.length > 0 && <div style={{ borderLeft: '3px solid #e2e8f0', paddingLeft: 10, marginTop: 6 }}>{d.reacties.map((r) => <Ballon key={r.id} b={r} inKaart {...g} />)}</div>}
            </div>
          ))}
    </div>
  );
}

// Pushmeldingen op dit toestel (zelfde inschakeling als bij Instellingen). Staan ze aan, dan tonen we niets.
function Meldingen() {
  const [uit, setUit] = useState(false);
  const [tekst, setTekst] = useState('');
  const iosZonderApp = /iPhone|iPad|iPod/i.test(navigator.userAgent) && !staatOpBeginscherm();
  useEffect(() => {
    if (iosZonderApp) { setUit(true); return; }
    if (pushOndersteund() && Notification.permission !== 'denied') huidigAbonnement().then((a) => setUit(!a)).catch(() => undefined);
  }, [iosZonderApp]);
  if (!uit && !tekst) return null;
  async function aan() {
    if (iosZonderApp) { setTekst('Op iPhone: open de kassa in Safari, tik op Deel en dan op "Zet op beginscherm". Open ze daarna vanaf dat icoon en zet hier de meldingen aan.'); return; }
    try {
      const r = await schakelMeldingenIn();
      setUit(r !== 'ok');
      setTekst(r === 'ok' ? 'Meldingen staan aan op dit toestel.' : 'De browser blokkeert de meldingen. Sta ze toe in de instellingen van je toestel.');
    } catch (e) { setTekst(foutTekst(e)); }
  }
  return <div style={{ ...stil, marginTop: 6 }}>{tekst || <>Meldingen staan uit op dit toestel. <button type="button" className="ov-link" onClick={aan}>Zet aan</button></>}</div>;
}
