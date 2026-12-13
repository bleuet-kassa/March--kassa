import { useState, type CSSProperties } from 'react';
import { btnBlauw, btnGrijs, inp, Label, rij, stil } from '../feest/basis';
import { overleg, type Bericht, type Lid, type Status } from './api';

export const SOORT: Record<string, { naam: string; kleur: string }> = { BERICHT: { naam: 'Bericht', kleur: 'grijs' }, VRAAG: { naam: 'Vraag', kleur: 'blauw' }, AANPASSING: { naam: 'Aanpassing', kleur: 'oranje' } };
const STATUS: Record<Status, { naam: string; kleur: string }> = { OPEN: { naam: 'Open', kleur: 'rood' }, BEZIG: { naam: 'Mee bezig', kleur: 'oranje' }, KLAAR: { naam: 'Afgehandeld', kleur: 'groen' } };
const uur = (s: string) => new Date(s).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' });
const dagUur = (s: string) => new Date(s).toLocaleString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const foutTekst = (e: unknown) => (e instanceof Error ? e.message : 'Er ging iets mis.');
export const kort = (t: string) => { const r = t.replace(/\s+/g, ' '); return r.length > 90 ? `${r.slice(0, 89)}…` : r; };

export type Doe = (werk: () => Promise<Bericht>) => Promise<boolean>;
export type Gedeeld = { ikId: string; leden: Lid[]; naam: (b: { doorId?: string; door: string }) => string; doe: Doe; reageer: (b: Bericht) => void };

// Eén bericht, in het gesprek (ballon) of in een kaart van de opvolglijst.
export function Ballon({ b, metOnderwerp, inKaart, ikId, leden, naam, doe, reageer }: Gedeeld & { b: Bericht; metOnderwerp?: boolean; inKaart?: boolean }) {
  const [open, setOpen] = useState(false);
  const [bewerk, setBewerk] = useState<string | null>(null);
  const [zeker, setZeker] = useState(false);
  const [bezig, setBezig] = useState(false);
  const eigen = b.doorId === ikId;
  const volgt = !!b.status && !b.ingetrokken;
  const wie = eigen ? 'Jij' : naam(b);
  const tijd = inKaart ? dagUur(b.createdAt) : uur(b.createdAt);
  const werk = async (w: () => Promise<Bericht>) => {
    if (bezig) return;
    setBezig(true);
    const goed = await doe(w);
    setBezig(false);
    if (goed) { setOpen(false); setZeker(false); setBewerk(null); }
  };
  const zet = (status: Status) => werk(() => overleg.wijzig(b.id, { status }));
  const link = (tekst: string, klik: () => void, kleur?: string) => <button type="button" className="ov-link" disabled={bezig} onClick={klik} style={kleur ? { color: kleur, fontWeight: 700 } : undefined}>{tekst}</button>;

  // Automatische regel bij een statuswijziging.
  if (b.soort === 'STATUS') {
    const zin = eigen ? b.tekst.replace(/^heeft /, 'hebt ').replace(/^is /, 'bent ') : b.tekst;
    return (
      <div style={{ ...stil, textAlign: inKaart ? 'left' : 'center', margin: '8px 0' }}>
        {wie} {zin}{metOnderwerp && b.onderwerp && <>: <em>{kort(b.onderwerp.tekst || 'ingetrokken bericht')}</em></>} · {tijd}
      </div>
    );
  }

  const stijl: CSSProperties = inKaart ? { marginBottom: 6 } : {
    maxWidth: '88%', width: 'fit-content', marginLeft: eigen ? 'auto' : 0, marginBottom: 10, padding: '8px 12px', borderRadius: 12, boxSizing: 'border-box',
    background: eigen ? '#dbeafe' : '#fff', border: `1px solid ${eigen ? '#bfdbfe' : '#e2e8f0'}`,
  };
  const opvolging = [
    b.voorId ? `Voor ${b.voorId === ikId ? 'jou' : leden.find((l) => l.id === b.voorId)?.naam ?? 'iemand die niet meer meeleest'}` : '',
    b.status === 'KLAAR' && b.statusOp ? `afgehandeld door ${b.statusDoor} op ${dagUur(b.statusOp)}` : b.status === 'BEZIG' ? `${b.statusDoor} is ermee bezig` : '',
  ].filter(Boolean).join(' · ');
  return (
    <div style={stijl}>
      <div style={{ ...rij, gap: 6, fontSize: 13 }}>
        <strong>{wie}</strong><span style={stil}>{tijd}{b.bewerktOp ? ' · aangepast' : ''}</span>
        {volgt && b.status && <><Label kleur={SOORT[b.soort]?.kleur ?? 'grijs'}>{SOORT[b.soort]?.naam ?? b.soort}</Label><Label kleur={STATUS[b.status].kleur}>{STATUS[b.status].naam}</Label></>}
      </div>
      {metOnderwerp && b.onderwerp && <div style={{ borderLeft: '3px solid #94a3b8', padding: '2px 8px', margin: '6px 0 2px', fontSize: 13, color: '#4b5563' }}>{b.onderwerp.door}: {kort(b.onderwerp.tekst || 'ingetrokken bericht')}</div>}
      {b.ingetrokken ? <div style={{ ...stil, fontStyle: 'italic', marginTop: 4 }}>Bericht ingetrokken</div> : bewerk !== null ? (
        <div style={{ marginTop: 6 }}>
          <textarea value={bewerk} onChange={(e) => setBewerk(e.target.value)} rows={4} maxLength={4000} aria-label="Bericht aanpassen" style={{ ...inp, resize: 'vertical' }} />
          <div style={{ ...rij, marginTop: 6 }}>
            <button type="button" disabled={bezig || !bewerk.trim()} onClick={() => werk(() => overleg.wijzig(b.id, { tekst: bewerk }))} style={btnBlauw}>Bewaar</button>
            <button type="button" onClick={() => setBewerk(null)} style={btnGrijs}>Annuleer</button>
          </div>
        </div>
      ) : <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 15, lineHeight: 1.4, marginTop: 4 }}>{b.tekst}</div>}
      {volgt && opvolging && <div style={{ ...stil, marginTop: 4 }}>{opvolging}</div>}
      {!b.ingetrokken && bewerk === null && (
        <div style={{ display: 'flex', flexWrap: 'wrap', marginTop: 4, marginLeft: -6 }}>
          {link('Reageer', () => reageer(b))}
          {volgt && b.status !== 'KLAAR' && link('✓ Afgehandeld', () => zet('KLAAR'), '#15803d')}
          {volgt && b.status === 'KLAAR' && link('Heropen', () => zet('OPEN'))}
          {(!b.onderwerpId || eigen) && link(open ? 'Minder' : 'Meer…', () => { setOpen(!open); setZeker(false); })}
        </div>
      )}
      {open && !b.ingetrokken && bewerk === null && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', marginLeft: -6 }}>
          {volgt && b.status === 'OPEN' && link('Ik ben ermee bezig', () => zet('BEZIG'))}
          {volgt && b.status === 'BEZIG' && link('Terug op open', () => zet('OPEN'))}
          {!volgt && !b.onderwerpId && link('Opvolgen als vraag', () => werk(() => overleg.wijzig(b.id, { soort: 'VRAAG' })))}
          {!volgt && !b.onderwerpId && link('Opvolgen als aanpassing', () => werk(() => overleg.wijzig(b.id, { soort: 'AANPASSING' })))}
          {volgt && <label style={{ ...stil, padding: '4px 6px' }}>Voor{' '}<VoorKeuze leden={leden} ikId={ikId} waarde={b.voorId} zet={(voorId) => werk(() => overleg.wijzig(b.id, { voorId }))} /></label>}
          {volgt && link('Niet meer opvolgen', () => werk(() => overleg.wijzig(b.id, { soort: 'BERICHT' })))}
          {eigen && link('Tekst aanpassen', () => setBewerk(b.tekst))}
          {eigen && !zeker && link('Intrekken', () => setZeker(true))}
          {eigen && zeker && link('Ja, intrekken', () => werk(() => overleg.trekIn(b.id)), '#b91c1c')}
          {eigen && zeker && link('Nee', () => setZeker(false))}
        </div>
      )}
    </div>
  );
}

export function VoorKeuze({ leden, ikId, waarde, zet }: { leden: Lid[]; ikId: string; waarde: string | null; zet: (id: string | null) => void }) {
  return (
    <select value={waarde ?? ''} onChange={(e) => zet(e.target.value || null)} aria-label="Voor wie" style={{ ...inp, width: 'auto', padding: '6px 8px' }}>
      <option value="">iedereen</option>
      {leden.map((l) => <option key={l.id} value={l.id}>{l.id === ikId ? `${l.naam} (jij)` : l.naam}</option>)}
    </select>
  );
}
