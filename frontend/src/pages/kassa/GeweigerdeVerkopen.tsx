import { useEffect, useState, type CSSProperties } from 'react';
import { getVerkoper } from '../../auth';
import { geweigerdeVerkopen, probeerOpnieuw, queueCount, wisGeweigerd } from '../../offline';
import { isAdminRol } from '../../rechten';

// Verkopen die zonder verbinding afgerekend werden en die de server daarna weigerde. De klant heeft
// betaald, maar ze staan nog niet in de dagontvangsten: ze blijven hier tot iemand ze oplost.
export function GeweigerdeVerkopen({ sluit }: { sluit: () => void }) {
  const [lijst, setLijst] = useState(geweigerdeVerkopen());
  const [bezig, setBezig] = useState(false);
  const beheerder = isAdminRol(getVerkoper()?.rol);
  useEffect(() => {
    const ververs = () => setLijst(geweigerdeVerkopen());
    window.addEventListener('offline-queue-changed', ververs);
    return () => window.removeEventListener('offline-queue-changed', ververs);
  }, []);
  async function opnieuw(sleutel: string) {
    setBezig(true);
    try { await probeerOpnieuw(sleutel); } finally { setBezig(false); }
  }
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 70 }}>
      <div role="dialog" aria-modal="true" aria-labelledby="geweigerd-titel" style={{ background: '#fff', borderRadius: 12, padding: 20, width: 'min(560px, 94vw)', maxHeight: '86vh', overflowY: 'auto', boxSizing: 'border-box' }}>
        <h3 id="geweigerd-titel" style={{ margin: '0 0 6px' }}>Verkopen die nog niet geboekt zijn</h3>
        <p style={{ margin: '0 0 12px', fontSize: 14, color: '#4b5563' }}>Deze verkopen zijn zonder verbinding afgerekend en daarna door de server geweigerd. Ze staan nog niet in de dagontvangsten.</p>
        {lijst.length === 0 && (bezig ? <p>Bezig…</p>
          : queueCount() === 0 ? <p style={{ color: '#166534', fontWeight: 600 }}>Alles is geboekt.</p>
          : <p style={{ color: '#b45309', fontWeight: 600 }}>Nog niet geboekt: zodra de verbinding terug is, gaat dit vanzelf opnieuw naar de server.</p>)}
        {lijst.map((v) => (
          <div key={v.idempotencyKey} style={{ border: '1px solid #fecaca', background: '#fef2f2', borderRadius: 8, padding: 12, marginBottom: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontWeight: 700 }}>
              <span>{new Date(v.tijd).toLocaleString('nl-BE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
              {v.totaal != null && <span>€ {v.totaal.toFixed(2)}</span>}
            </div>
            {v.artikels && <div style={{ fontSize: 14, margin: '4px 0' }}>{v.artikels}</div>}
            <div style={{ fontSize: 14, color: '#b91c1c', margin: '4px 0 8px' }}>{v.fout}</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" disabled={bezig} onClick={() => void opnieuw(v.idempotencyKey)} style={knop}>{bezig ? 'Bezig…' : 'Opnieuw proberen'}</button>
              {beheerder && (
                <button type="button" disabled={bezig} style={{ ...knop, color: '#b91c1c', borderColor: '#fca5a5' }}
                  onClick={() => { if (window.confirm('Deze verkoop wissen?\n\nDoe dit enkel als je ze al op een andere manier in de kassa hebt gezet. Ze komt anders nooit in de dagontvangsten.')) wisGeweigerd(v.idempotencyKey); }}>
                  Wissen
                </button>
              )}
            </div>
          </div>
        ))}
        {lijst.length > 0 && !beheerder && <p style={{ margin: '0 0 12px', fontSize: 13, color: '#6b7280' }}>Lukt het niet? Toon dit scherm aan de beheerder.</p>}
        <button type="button" onClick={sluit} style={{ ...knop, width: '100%' }}>Sluiten</button>
      </div>
    </div>
  );
}

const knop: CSSProperties = { padding: '10px 14px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer', fontSize: 14, fontWeight: 600 };
