import type { CSSProperties } from 'react';
import type { Betaalwijze } from '../../api/client';
import { betaalNaam } from '../../betaalNaam';
import { heeftRecht } from '../../rechten';

// Betalen met maaltijdcheques: de kassa toont wat ermee betaald kan worden (enkel voeding) en wat er
// daarna nog met een andere betaalwijze bij moet. Enkel knoppen, geen tekstvak: een scan blijft zo
// altijd een artikel op het ticket.
const euro = (cent: number) => `€ ${(cent / 100).toFixed(2)}`;

export function MaaltijdchequesPaneel({ bedragCent, maxCent, restCent, rest, nietMee, kiesRest, anderBedrag, maximum }: {
  bedragCent: number; maxCent: number; restCent: number; rest: Betaalwijze;
  nietMee: { key: string; naam: string; aantal: string; cent: number; reden: string }[]; // artikels die niet meetellen
  kiesRest: (b: Betaalwijze) => void; anderBedrag: () => void; maximum: () => void;
}) {
  return (
    <div style={{ marginTop: 10, padding: 12, border: '1px solid #bfdbfe', borderRadius: 8, background: '#f0f7ff' }}>
      {maxCent <= 0 ? (
        <div style={{ color: '#b45309', fontWeight: 600 }}>Op dit ticket staat niets dat met maaltijdcheques betaald kan worden. Kies een andere betaalwijze.</div>
      ) : (
        <>
          <div style={regel}><span>Met maaltijdcheques</span><strong style={groot}>{euro(bedragCent)}</strong></div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            <button type="button" onClick={anderBedrag} style={knop(false)}>Ander bedrag</button>
            {bedragCent < maxCent && <button type="button" onClick={maximum} style={knop(false)}>Maximum ({euro(maxCent)})</button>}
          </div>
          {restCent > 0 && (
            <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid #bfdbfe' }}>
              <div style={regel}><span>Rest met {betaalNaam(rest)}</span><strong style={groot}>{euro(restCent)}</strong></div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                {REST_WIJZEN.map((b) => <button type="button" key={b} onClick={() => kiesRest(b)} aria-pressed={b === rest} style={knop(b === rest)}>{betaalNaam(b)}</button>)}
              </div>
            </div>
          )}
        </>
      )}
      {nietMee.length > 0 && (
        <div style={{ marginTop: 12, fontSize: 13, color: '#4b5563' }}>
          <div style={{ fontWeight: 600, marginBottom: 2 }}>Telt niet mee voor maaltijdcheques:</div>
          {nietMee.map((n) => (
            <div key={n.key} style={regel}><span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{n.aantal} {n.naam} <em>({n.reden})</em></span><span style={{ whiteSpace: 'nowrap' }}>{euro(n.cent)}</span></div>
          ))}
          {heeftRecht('beheer') && nietMee.some((n) => n.reden === 'geen voeding') && <div style={{ marginTop: 4, color: '#6b7280' }}>Is het toch voeding? Pas dat artikel aan in Beheer, bij "Betalen met maaltijdcheques".</div>}
        </div>
      )}
    </div>
  );
}

const REST_WIJZEN: Betaalwijze[] = ['BANCONTACT', 'CASH', 'KAART', 'QR', 'CADEAUBON'];

const regel: CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 };
const groot: CSSProperties = { fontSize: 24, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const knop = (actief: boolean): CSSProperties => ({
  padding: '10px 12px', borderRadius: 8, cursor: 'pointer', fontSize: 14, fontWeight: actief ? 700 : 500,
  border: actief ? '2px solid #2563eb' : '1px solid #cbd5e1', background: actief ? '#dbeafe' : '#fff', color: '#111827',
});
