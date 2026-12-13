import { useEffect, useState } from 'react';
import { overleg, type Stand } from './api';

// Menuknop Overleg met een rode teller van ongelezen berichten.
export function OverlegKnop({ open, klik }: { open: boolean; klik: () => void }) {
  const [ongelezen, setOngelezen] = useState(0);
  useEffect(() => {
    const ververs = () => { if (!document.hidden) overleg.stand().then((s) => setOngelezen(s.ongelezen)).catch(() => undefined); };
    const vanVenster = (e: Event) => setOngelezen((e as CustomEvent<Stand>).detail.ongelezen);
    ververs();
    const t = window.setInterval(ververs, 30000);
    window.addEventListener('overleg-stand', vanVenster);
    document.addEventListener('visibilitychange', ververs);
    return () => { window.clearInterval(t); window.removeEventListener('overleg-stand', vanVenster); document.removeEventListener('visibilitychange', ververs); };
  }, []);
  return (
    <button type="button" onClick={klik} aria-expanded={open} title={ongelezen ? `${ongelezen} ongelezen` : 'Overleg met de beheerders'}
      style={{ padding: '4px 10px', border: '1px solid #cbd5e1', borderRadius: 6, background: open ? '#0d4589' : '#fff', color: open ? '#fff' : '#0d4589', fontWeight: 700, fontSize: 'inherit', fontFamily: 'inherit', cursor: 'pointer' }}>
      💬 Overleg{ongelezen > 0 && <span style={{ marginLeft: 6, background: '#dc2626', color: '#fff', borderRadius: 999, padding: '0 6px', fontSize: 12 }}>{ongelezen}</span>}
    </button>
  );
}
