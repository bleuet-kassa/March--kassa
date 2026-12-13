import { useEffect, useState, type CSSProperties } from 'react';
import type { SpeciaalProduct } from '../../api/client';
import { roep } from '../../api/roep';
import { getVerkoper } from '../../auth';
import { isAdminRol } from '../../rechten';

// Diversen per btw-voet: een knop per tarief, enkel voor beheerders (klantvraag 2026-12-13). Het
// bedrag en het aantal komen van het cijferklavier van de kassa.
export function DiversenKnoppen({ kies, stijl }: { kies: (p: SpeciaalProduct) => void; stijl: CSSProperties }) {
  const [knoppen, setKnoppen] = useState<SpeciaalProduct[]>([]);
  const isAdmin = isAdminRol(getVerkoper()?.rol);
  useEffect(() => { if (isAdmin) roep<SpeciaalProduct[]>('GET', '/producten/diversen').then(setKnoppen).catch(() => undefined); }, [isAdmin]);
  return <>{knoppen.map((p) => <button key={p.id} onClick={() => kies(p)} style={stijl}>{p.naam}</button>)}</>;
}
