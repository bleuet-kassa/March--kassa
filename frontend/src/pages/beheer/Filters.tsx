import type { CSSProperties } from 'react';
import type { Meta, ProductVol } from '../../api/client';

// Filters boven de artikellijst van Beheer. Ze werken samen: elk filter maakt de lijst korter.
export type Filter = { afdeling: string; categorie: string; btw: string; leverancier: string; extra: string };
export const GEEN_FILTER: Filter = { afdeling: '', categorie: '', btw: '', leverancier: '', extra: '' };
const ZONDER = '-'; // "zonder afdeling", "zonder categorie", ...

const voorraad = (p: ProductVol) => p.voorraad.reduce((s, v) => s + Number(v.aantal), 0);
const EXTRA: [string, string, (p: ProductVol) => boolean][] = [
  ['online', 'In de webshop', (p) => p.webshopZichtbaar],
  ['nietOnline', 'Niet in de webshop', (p) => !p.webshopZichtbaar],
  ['kilo', 'Per kilo verkocht', (p) => p.eenheid === 'KG'],
  ['alcohol', 'Alcohol', (p) => p.isAlcohol],
  ['op', 'Niets in voorraad', (p) => !p.vrijePrijs && !p.isStatiegeld && voorraad(p) <= 0],
  ['zonderInkoop', 'Zonder aankoopprijs', (p) => !p.vrijePrijs && !p.isStatiegeld && !(Number(p.inkoopprijs) > 0)],
  ['zonderBarcode', 'Zonder streepjescode', (p) => !p.barcode],
  ['zonderFoto', 'Zonder foto', (p) => !p.fotoUrl],
];

// Afdeling van een artikel: die van het artikel zelf, anders die van zijn categorie.
const afdelingVan = (p: ProductVol) => p.afdelingId ?? p.categorie?.afdelingId ?? '';
const past = (keuze: string, waarde: string) => !keuze || (keuze === ZONDER ? !waarde : keuze === waarde);

export function filterArtikels(lijst: ProductVol[], f: Filter): ProductVol[] {
  const extra = EXTRA.find(([k]) => k === f.extra)?.[2];
  return lijst.filter((p) => past(f.afdeling, afdelingVan(p)) && past(f.categorie, p.categorieId ?? '') && past(f.btw, String(Number(p.btwTarief.percentage)))
    && past(f.leverancier, p.leverancierId ?? '') && (!extra || extra(p)));
}

export function ArtikelFilters({ meta, lijst, filter, zet }: { meta: Meta; lijst: ProductVol[]; filter: Filter; zet: (f: Filter) => void }) {
  const actief = Object.values(filter).some(Boolean);
  // Achter elke keuze staat hoeveel artikels je overhoudt, rekening houdend met de andere filters.
  const tel = (deel: Partial<Filter>) => filterArtikels(lijst, { ...filter, ...deel }).length;
  // Alle tarieven die ingesteld zijn, plus een oud tarief dat nog op een artikel staat.
  const tarieven = [...new Set([...meta.btwTarieven, ...lijst.map((p) => p.btwTarief)].map((b) => Number(b.percentage)))].sort((a, b) => a - b);
  const cats = meta.categorieen.filter((c) => !filter.afdeling || (c.afdelingId ?? ZONDER) === filter.afdeling);
  const kies = (naam: string, waarde: string, opties: [string, string][], op: (v: string) => void, alles: string) => (
    <label style={lab}>{naam}
      <select value={waarde} onChange={(e) => op(e.target.value)} style={{ ...sel, ...(waarde ? { borderColor: '#0d4589', background: '#eff6ff', fontWeight: 600 } : {}) }}>
        <option value="">{alles}</option>
        {opties.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </label>
  );
  const catOptie = (c: { id: string; naam: string }): [string, string] => [c.id, `${c.naam} (${tel({ categorie: c.id })})`];
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
      {/* Andere afdeling gekozen: een categorie van de vorige afdeling zou een lege lijst geven. */}
      {kies('Afdeling', filter.afdeling, [...meta.afdelingen.map((a): [string, string] => [a.id, `${a.naam} (${tel({ afdeling: a.id, categorie: '' })})`]), [ZONDER, `Zonder afdeling (${tel({ afdeling: ZONDER, categorie: '' })})`]], (afdeling) => zet({ ...filter, afdeling, categorie: '' }), 'Alle afdelingen')}
      {kies('Categorie', filter.categorie, [...cats.map(catOptie), [ZONDER, `Zonder categorie (${tel({ categorie: ZONDER })})`]], (categorie) => zet({ ...filter, categorie }), 'Alle categorieën')}
      {kies('Btw-voet', filter.btw, tarieven.map((t): [string, string] => [String(t), `${String(t).replace('.', ',')}% (${tel({ btw: String(t) })})`]), (btw) => zet({ ...filter, btw }), 'Alle btw-voeten')}
      {kies('Leverancier', filter.leverancier, [...meta.leveranciers.map((l): [string, string] => [l.id, `${l.naam} (${tel({ leverancier: l.id })})`]), [ZONDER, `Zonder leverancier (${tel({ leverancier: ZONDER })})`]], (leverancier) => zet({ ...filter, leverancier }), 'Alle leveranciers')}
      {kies('Toon', filter.extra, EXTRA.map(([k, t]): [string, string] => [k, `${t} (${tel({ extra: k })})`]), (extra) => zet({ ...filter, extra }), 'Alles')}
      {actief && <button type="button" onClick={() => zet(GEEN_FILTER)} style={{ padding: '9px 12px', border: '1px solid #cbd5e1', borderRadius: 6, background: '#fff', cursor: 'pointer' }}>Filters wissen</button>}
    </div>
  );
}

const lab: CSSProperties = { fontSize: 12, color: '#6b7280', display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 150px', minWidth: 0 };
const sel: CSSProperties = { width: '100%', padding: 8, fontSize: 14, boxSizing: 'border-box', border: '1px solid #cbd5e1', borderRadius: 6, background: '#fff', color: '#111827', fontFamily: 'inherit' };
