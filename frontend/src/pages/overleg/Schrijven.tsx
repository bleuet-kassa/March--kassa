import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { btnBlauw, chip, inp, rij, sleutel as nieuweSleutel, stil } from '../feest/basis';
import { foutTekst, kort, SOORT, VoorKeuze, type Gedeeld } from './Ballon';
import { overleg, type Bericht, type Lid, type Soort } from './api';

type Concept = { tekst: string; soort: Soort; voorId: string | null };
const LEEG: Concept = { tekst: '', soort: 'BERICHT', voorId: null };
const KEUZES: Soort[] = ['BERICHT', 'VRAAG', 'AANPASSING'];
const PLAATS: Partial<Record<Soort, string>> = { BERICHT: 'Schrijf een bericht…', VRAAG: 'Wat wil je vragen?', AANPASSING: 'Wat moet er aangepast worden?' };

function leesConcept(plek: string): Concept {
  try {
    const b = JSON.parse(localStorage.getItem(plek) ?? '');
    if (typeof b?.tekst === 'string') return { tekst: b.tekst, soort: KEUZES.includes(b.soort) ? b.soort : 'BERICHT', voorId: typeof b.voorId === 'string' ? b.voorId : null };
  } catch { /* niets bewaard */ }
  return LEEG;
}

// Schrijfvak. Wat je nog niet verstuurde, blijft op dit toestel bewaard: een beheerder wordt na een
// kwartier automatisch afgemeld en mag zijn tekst dan niet kwijt zijn. Enter = nieuwe regel, zodat
// een scan met de barcodescanner nooit per ongeluk een bericht verstuurt (Ctrl+Enter verstuurt wel).
export function Schrijven({ ikId, leden, naam, reactieOp, stopReactie, geplaatst }: { ikId: string; leden: Lid[]; naam: Gedeeld['naam']; reactieOp: Bericht | null; stopReactie: () => void; geplaatst: (b: Bericht) => void }) {
  const plek = `overleg.concept.${ikId}`;
  const [c, setC] = useState<Concept>(() => leesConcept(plek));
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState('');
  const veld = useRef<HTMLTextAreaElement>(null);
  const poging = useRef({ inhoud: '', sleutel: '' }); // dezelfde tekst opnieuw proberen = hetzelfde bericht
  useEffect(() => { try { if (c.tekst) localStorage.setItem(plek, JSON.stringify(c)); else localStorage.removeItem(plek); } catch { /* opslag vol of uit */ } }, [c, plek]);
  useEffect(() => { if (reactieOp) veld.current?.focus(); }, [reactieOp]);
  useLayoutEffect(() => { const v = veld.current; if (v) { v.style.height = 'auto'; v.style.height = `${Math.min(v.scrollHeight + 2, 180)}px`; } }, [c.tekst]);
  const volgt = !reactieOp && c.soort !== 'BERICHT';
  const voorId = volgt && leden.some((l) => l.id === c.voorId) ? c.voorId : null;
  const leeg = !c.tekst.trim();

  async function verstuur() {
    if (bezig || leeg) return;
    const b = { tekst: c.tekst, soort: reactieOp ? 'BERICHT' as Soort : c.soort, voorId, onderwerpId: reactieOp?.id ?? null };
    const inhoud = JSON.stringify(b);
    if (poging.current.inhoud !== inhoud) poging.current = { inhoud, sleutel: nieuweSleutel() };
    setBezig(true); setFout('');
    try {
      const r = await overleg.plaats({ ...b, sleutel: poging.current.sleutel });
      poging.current = { inhoud: '', sleutel: '' };
      setC((oud) => (reactieOp ? { ...oud, tekst: '' } : LEEG));
      stopReactie(); geplaatst(r);
    } catch (e) { setFout(`Niet verstuurd. ${foutTekst(e)}`); }
    finally { setBezig(false); }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void verstuur(); }} style={{ borderTop: '1px solid #e5e7eb', padding: 10, background: '#fff' }}>
      {fout && <div role="alert" style={{ color: '#991b1b', fontSize: 14, marginBottom: 6 }}>{fout}</div>}
      {reactieOp ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, borderLeft: '3px solid #0d4589', background: '#f1f5f9', padding: '4px 8px', marginBottom: 8, fontSize: 13 }}>
          <span style={{ flex: 1, minWidth: 0 }}>Reactie op {reactieOp.doorId === ikId ? 'jezelf' : naam(reactieOp)}: {kort(reactieOp.tekst)}</span>
          <button type="button" className="ov-link" onClick={stopReactie} aria-label="Niet reageren">✕</button>
        </div>
      ) : (
        <div style={{ ...rij, gap: 6, marginBottom: 8 }}>
          {KEUZES.map((s) => <button key={s} type="button" onClick={() => setC({ ...c, soort: s })} aria-pressed={c.soort === s} style={chip(c.soort === s)}>{SOORT[s].naam}</button>)}
          {volgt && <label style={stil}>voor{' '}<VoorKeuze leden={leden} ikId={ikId} waarde={voorId} zet={(id) => setC({ ...c, voorId: id })} /></label>}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <textarea ref={veld} value={c.tekst} readOnly={bezig} rows={2} maxLength={4000} aria-label="Bericht" onChange={(e) => setC({ ...c, tekst: e.target.value })}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void verstuur(); } }}
          placeholder={reactieOp ? 'Schrijf je reactie…' : PLAATS[c.soort]} style={{ ...inp, flex: 1, resize: 'none' }} />
        <button type="submit" disabled={bezig || leeg} style={{ ...btnBlauw, opacity: bezig || leeg ? .5 : 1 }}>{bezig ? '…' : 'Verstuur'}</button>
      </div>
    </form>
  );
}
