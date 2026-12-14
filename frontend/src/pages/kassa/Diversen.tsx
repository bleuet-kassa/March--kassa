import { useEffect, useState, type CSSProperties } from 'react';
import type { SpeciaalProduct } from '../../api/client';
import { roep } from '../../api/roep';
import { isAdminRol } from '../../rechten';

// Diversen per btw-voet: een knop per tarief, enkel als een beheerder de rekening maakt. Ze volgen
// de verkoper die op het ticket gekozen is (klantvraag 2026-12-14), niet wie op de kassa aangemeld
// is. Het bedrag en het aantal komen van het cijferklavier van de kassa.
export function DiversenKnoppen({ verkoperRol, kies, stijl }: { verkoperRol?: string; kies: (p: SpeciaalProduct) => void; stijl: CSSProperties }) {
  const [knoppen, setKnoppen] = useState<SpeciaalProduct[]>([]);
  const toon = isAdminRol(verkoperRol);
  useEffect(() => {
    // Eén keer ophalen is genoeg; lukte het niet (even geen netwerk), dan opnieuw bij de volgende keuze.
    if (toon && !knoppen.length) roep<SpeciaalProduct[]>('GET', '/producten/diversen').then(setKnoppen).catch(() => undefined);
  }, [toon]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!toon) return null;
  return <>{knoppen.map((p) => <button key={p.id} onClick={() => kies(p)} style={stijl}>{p.naam}</button>)}</>;
}
