import { Fragment, useState, type CSSProperties } from 'react';
import type { Betaalwijze, VerkoopKort } from '../../api/client';
import { betaalNaam } from '../../betaalNaam';

// De betaalwijze van een verkoop verbeteren. Met maaltijdcheques is vaak maar een deel betaald: dan
// horen er een bedrag en een tweede betaalwijze bij.
export type Deel = { betaalwijze: Betaalwijze; bedrag: number };
export const echteWijze = (v: VerkoopKort) => v.betalingen?.[0]?.betaalwijze ?? v.betaalwijze;
const deelTekst = (d: Deel) => `${betaalNaam(d.betaalwijze)} € ${d.bedrag.toFixed(2)}`;
export const delenTekst = (delen: Deel[]) => (delen.length === 1 ? betaalNaam(delen[0].betaalwijze) : delen.map(deelTekst).join(' + '));

// Hoe een verkoop betaald is, voor in de lijst: elk bedrag blijft op één regel.
export function Betaald({ v }: { v: VerkoopKort }) {
  if (v.opRekening) return <>Op rekening</>;
  if (!v.betalingen || v.betalingen.length < 2) return <>{betaalNaam(echteWijze(v))}</>;
  return <>{v.betalingen.map((d, i) => <Fragment key={i}>{i > 0 && ' + '}<span style={{ whiteSpace: 'nowrap' }}>{deelTekst(d)}</span></Fragment>)}</>;
}

const WIJZEN: Betaalwijze[] = ['CASH', 'BANCONTACT', 'KAART', 'MAALTIJDCHEQUE', 'OVERSCHRIJVING', 'QR', 'CADEAUBON', 'EIGEN_REKENING'];
const REST: Betaalwijze[] = ['BANCONTACT', 'CASH', 'KAART', 'QR', 'CADEAUBON'];

export function BetaalwijzeKeuze({ v, bezig, kies }: { v: VerkoopKort; bezig: boolean; kies: (delen: Deel[]) => void }) {
  const nu = v.betalingen ?? [];
  const metCheques = nu.find((b) => b.betaalwijze === 'MAALTIJDCHEQUE');
  const [cheques, setCheques] = useState(!!metCheques);
  const [tekst, setTekst] = useState((metCheques?.bedrag ?? v.totaal).toFixed(2));
  const [rest, setRest] = useState<Betaalwijze>(nu.find((b) => metCheques && REST.includes(b.betaalwijze))?.betaalwijze ?? 'BANCONTACT');
  const cent = Math.round(Number(tekst.trim().replace(',', '.')) * 100);
  const restCent = Math.round(v.totaal * 100) - cent;
  const kan = cent > 0 && restCent >= 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
      <select autoFocus aria-label="Betaalwijze" disabled={bezig} style={vak}
        value={cheques ? 'MAALTIJDCHEQUE' : nu.length > 1 ? '' : echteWijze(v) ?? ''}
        onChange={(e) => {
          const b = e.target.value as Betaalwijze;
          setCheques(b === 'MAALTIJDCHEQUE');
          if (b !== 'MAALTIJDCHEQUE') kies([{ betaalwijze: b, bedrag: v.totaal }]);
        }}>
        <option value="" disabled>Kies…</option>
        {WIJZEN.filter((b) => b !== 'MAALTIJDCHEQUE' || v.totaal > 0).map((b) => <option key={b} value={b}>{betaalNaam(b)}</option>)}
      </select>
      {cheques && (
        <>
          <label style={{ fontSize: 12, color: '#4b5563' }}>Bedrag met maaltijdcheques<br />
            <input inputMode="decimal" value={tekst} onChange={(e) => setTekst(e.target.value)} style={{ ...vak, width: 100 }} />
          </label>
          {kan && restCent > 0 && (
            <label style={{ fontSize: 12, color: '#4b5563' }}>Rest van € {(restCent / 100).toFixed(2)} met<br />
              <select value={rest} onChange={(e) => setRest(e.target.value as Betaalwijze)} style={vak}>{REST.map((b) => <option key={b} value={b}>{betaalNaam(b)}</option>)}</select>
            </label>
          )}
          {!kan && <span style={{ fontSize: 12, color: '#b91c1c' }}>Geef een bedrag tot € {v.totaal.toFixed(2)} in.</span>}
          <button type="button" disabled={bezig || !kan} style={{ ...vak, cursor: 'pointer', background: kan ? '#2563eb' : '#9ca3af', color: '#fff', border: 'none', fontWeight: 600 }}
            onClick={() => kies([{ betaalwijze: 'MAALTIJDCHEQUE', bedrag: cent / 100 }, ...(restCent > 0 ? [{ betaalwijze: rest, bedrag: restCent / 100 }] : [])])}>
            Wijzigen
          </button>
        </>
      )}
    </div>
  );
}

const vak: CSSProperties = { padding: 6, fontSize: 14, boxSizing: 'border-box', border: '1px solid #cbd5e1', borderRadius: 6, background: '#fff' };
