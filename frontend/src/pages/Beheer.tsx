import { useEffect, useState, type CSSProperties } from 'react';
import {
  getMeta, getProductenBeheer, getProduct, getProductByBarcode, nieuweBarcode,
  createProduct, updateProduct, createCategorie, createAfdeling, createLeverancier,
  uploadSiteAfbeelding, zetProductCategorie, verwijderProduct,
  getStatiegeldSoorten, maakStatiegeldSoort,
  type Meta, type ProductVol, type ProductInput, type StatiegeldSoort, type ApiFout,
} from '../api/client';
import { VoorraadDetail } from './VoorraadDetail';
import { ArtikelFilters, filterArtikels, GEEN_FILTER, type Filter } from './beheer/Filters';
import { Indeling } from './beheer/Indeling';
import { getVerkoper } from '../auth';
import { isAdminRol } from '../rechten';
import { thtStandaard } from '../tht';

// Beheerscherm (Fase 1): producten manueel of via barcode toevoegen/bewerken en
// voorraad ontvangen. (Factuur-import volgt als aparte stap.)
export function Beheer() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [lijst, setLijst] = useState<ProductVol[]>([]);
  const [zoek, setZoek] = useState('');
  const [filter, setFilter] = useState<Filter>(GEEN_FILTER);
  const [indeling, setIndeling] = useState(false); // scherm Afdelingen en categorieën (enkel beheerders)
  const [barcode, setBarcode] = useState('');
  const [fout, setFout] = useState('');
  const [bewerken, setBewerken] = useState<{ mode: 'nieuw' | 'edit'; product: ProductVol | null; prefillBarcode?: string } | null>(null);

  async function laadMeta() { setMeta(await getMeta()); }
  async function laadLijst() { setLijst(await getProductenBeheer(zoek)); }

  useEffect(() => { laadMeta(); }, []);
  useEffect(() => { const t = setTimeout(laadLijst, 200); return () => clearTimeout(t); }, [zoek]);

  // Barcode toevoegen: bestaat ze -> bewerken; onbekend -> nieuw met code ingevuld.
  async function barcodeToevoegen() {
    const code = barcode.trim();
    if (!code) return;
    setFout('');
    try {
      const gevonden = await getProductByBarcode(code);
      const vol = await getProduct(gevonden.id);
      setBewerken({ mode: 'edit', product: vol });
    } catch {
      setBewerken({ mode: 'nieuw', product: null, prefillBarcode: code });
    }
    setBarcode('');
  }

  const [melding, setMelding] = useState('');
  // Altijd het artikel van nu openen: deze lijst kan al een tijd open staan, en intussen kan een
  // factuur of de kassa de prijs of de streepjescode gewijzigd hebben.
  async function openArtikel(p: ProductVol) {
    setFout(''); setMelding('');
    try { setBewerken({ mode: 'edit', product: await getProduct(p.id) }); }
    catch (e) { setFout(e instanceof Error ? e.message : 'Artikel openen mislukt'); }
  }
  // Categorie rechtstreeks in de lijst wijzigen (alle medewerkers).
  async function wijzigCategorie(p: ProductVol, categorieId: string) {
    setFout(''); setMelding('');
    try { await zetProductCategorie(p.id, categorieId || null); await laadLijst(); }
    catch (e) { setFout(e instanceof Error ? e.message : 'Categorie wijzigen mislukt'); }
  }
  // Product verwijderen (alle medewerkers): met verkoophistoriek wordt het enkel gedeactiveerd.
  async function verwijder(p: ProductVol) {
    if (!window.confirm(`"${p.naam}" verwijderen?\n\nHet product verdwijnt uit de kassa, het beheer en de webshop. Oude tickets blijven kloppen.`)) return;
    setFout(''); setMelding('');
    try { const r = await verwijderProduct(p.id); setMelding(r.melding); await laadLijst(); }
    catch (e) { setFout(e instanceof Error ? e.message : 'Verwijderen mislukt'); }
  }

  if (bewerken && meta) {
    return (
      <ProductForm
        meta={meta}
        product={bewerken.product}
        prefillBarcode={bewerken.prefillBarcode}
        onMetaWijzig={laadMeta}
        onKlaar={() => { setBewerken(null); laadLijst(); }}
      />
    );
  }

  // Terug uit de indeling: een verwijderde afdeling of categorie mag niet als filter blijven staan.
  if (indeling) return <Indeling terug={() => { setIndeling(false); setFilter(GEEN_FILTER); laadMeta(); laadLijst(); }} />;

  const getoond = filterArtikels(lijst, filter);
  return (
    <div style={{ maxWidth: 900 }}>
      <h2>Beheer — producten</h2>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
        <div style={{ flex: '1 1 260px' }}>
          <div style={muted}>Zoeken (naam of barcode)</div>
          <input value={zoek} onChange={(e) => setZoek(e.target.value)} placeholder="Zoek…" style={inp} />
        </div>
        <div style={{ flex: '1 1 260px' }}>
          <div style={muted}>Barcode toevoegen / opzoeken</div>
          <input
            value={barcode}
            onChange={(e) => setBarcode(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') barcodeToevoegen(); }}
            placeholder="Scan of typ een barcode en druk Enter"
            style={inp}
          />
        </div>
        <button onClick={() => setBewerken({ mode: 'nieuw', product: null })} style={btnBlauw}>+ Nieuw product</button>
        {isAdminRol(getVerkoper()?.rol) && <button onClick={() => setIndeling(true)} style={btnGrijs}>Afdelingen en categorieën</button>}
      </div>
      {meta && <ArtikelFilters meta={meta} lijst={lijst} filter={filter} zet={setFilter} />}
      <p style={{ ...muted, fontSize: 13, margin: '0 0 8px' }}>{getoond.length === lijst.length ? `${lijst.length} artikels` : `${getoond.length} van ${lijst.length} artikels`}</p>
      {fout && <p style={{ color: 'crimson' }}>{fout}</p>}
      {melding && <p style={{ color: '#166534', background: '#f0fdf4', border: '1px solid #86efac', padding: '8px 12px', borderRadius: 8 }}>{melding}</p>}

      <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '1px solid #ddd', fontSize: 12, color: '#666' }}>
            <th style={{ padding: '6px 4px' }}>Naam</th>
            <th style={{ padding: '6px 4px' }}>Barcode</th>
            <th style={{ padding: '6px 4px' }}>Categorie</th>
            <th style={{ padding: '6px 4px', textAlign: 'right' }}>Verkoop</th>
            <th style={{ padding: '6px 4px' }}>BTW</th>
            <th style={{ padding: '6px 4px', textAlign: 'right' }}>Voorraad</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {getoond.map((p) => {
            const totaalStock = p.voorraad.reduce((s, v) => s + Number(v.aantal), 0);
            return (
              <tr key={p.id} onClick={() => openArtikel(p)}
                style={{ borderBottom: '1px solid #f0f0f0', cursor: 'pointer' }}>
                <td style={{ padding: '8px 4px', maxWidth: 280 }}>
                  {p.naam}{p.isAlcohol && ' 🍷'}
                  {p.omschrijving && <div style={{ fontSize: 12, color: '#6b7280', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={p.omschrijving}>{p.omschrijving}</div>}
                </td>
                <td style={{ padding: '8px 4px', fontFamily: 'monospace', fontSize: 13 }}>{p.barcode}</td>
                <td style={{ padding: '4px' }} onClick={(e) => e.stopPropagation()}>
                  {/* Categorie meteen hier wijzigen; de afdeling volgt de categorie. */}
                  <select value={p.categorieId ?? ''} onChange={(e) => wijzigCategorie(p, e.target.value)} title="Categorie wijzigen" style={{ ...inp, padding: 6, fontSize: 13, width: 'auto', maxWidth: 220 }}>
                    <option value="">— geen categorie —</option>
                    {(meta?.afdelingen ?? []).map((a) => (
                      <optgroup key={a.id} label={a.naam}>
                        {(meta?.categorieen ?? []).filter((c) => c.afdelingId === a.id).map((c) => <option key={c.id} value={c.id}>{c.naam}</option>)}
                      </optgroup>
                    ))}
                    {(meta?.categorieen ?? []).filter((c) => !c.afdelingId).map((c) => <option key={c.id} value={c.id}>{c.naam}</option>)}
                  </select>
                </td>
                <td style={{ padding: '8px 4px', textAlign: 'right' }}>€ {Number(p.verkoopprijs).toFixed(2)}</td>
                <td style={{ padding: '8px 4px' }}>{p.btwTarief.percentage}%</td>
                <td style={{ padding: '8px 4px', textAlign: 'right' }}>{totaalStock}</td>
                <td style={{ padding: '4px', textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                  <button onClick={() => verwijder(p)} title="Product verwijderen (niet meer gebruikt)" style={{ padding: '4px 10px', border: '1px solid #fca5a5', borderRadius: 6, background: '#fff', color: '#b91c1c', cursor: 'pointer', fontSize: 13 }}>Verwijder</button>
                </td>
              </tr>
            );
          })}
          {getoond.length === 0 && <tr><td colSpan={7} style={{ padding: 16, color: '#999' }}>Geen producten gevonden.</td></tr>}
        </tbody>
      </table>
      </div>
    </div>
  );
}

const prijsbasisVan = (p: { inkoopprijs: string | number | null; verkoopprijs: string | number; factor?: string | number | null }) => ({
  inkoopprijs: p.inkoopprijs != null ? Number(p.inkoopprijs) : null, verkoopprijs: Number(p.verkoopprijs), factor: p.factor != null ? Number(p.factor) : null,
});

export function ProductForm({
  meta, product, prefillBarcode, prefillAfdelingId, onKlaar, onMetaWijzig,
}: {
  meta: Meta;
  product: ProductVol | null;
  prefillBarcode?: string;
  prefillAfdelingId?: string;
  onKlaar: () => void;
  onMetaWijzig: () => Promise<void>;
}) {
  const [naam, setNaam] = useState(product?.naam ?? '');
  const [omschrijving, setOmschrijving] = useState(product?.omschrijving ?? '');
  const [allergenen, setAllergenen] = useState(product?.allergenen ?? '');
  const [barcode, setBarcode] = useState(product?.barcode ?? prefillBarcode ?? '');
  const [verkoop, setVerkoop] = useState(product ? String(Number(product.verkoopprijs)) : '');
  const [inkoop, setInkoop] = useState(product?.inkoopprijs != null ? String(Number(product.inkoopprijs)).replace('.', ',') : '');
  const [factor, setFactor] = useState(product?.factor != null ? String(Number(product.factor)).replace('.', ',') : '');
  // De prijzen zoals bewaard, waarvan dit formulier vertrekt. Een ontvangst in het voorraadblok
  // vernieuwt ze; de server ziet er bij het bewaren aan of er intussen iets wijzigde.
  const [basis, setBasis] = useState(product ? prijsbasisVan(product) : null);
  const [btwId, setBtwId] = useState(product?.btwTariefId ?? meta.btwTarieven[0]?.id ?? '');
  const [afdId, setAfdId] = useState(
    product?.afdelingId
      ?? (product?.categorieId ? (meta.categorieen.find((c) => c.id === product.categorieId)?.afdelingId ?? '') : '')
      ?? prefillAfdelingId
      ?? '',
  );
  const [catId, setCatId] = useState(product?.categorieId ?? '');
  const [levId, setLevId] = useState(product?.leverancierId ?? '');
  const [alcohol, setAlcohol] = useState(product?.isAlcohol ?? false);
  const [cheques, setCheques] = useState(product?.maaltijdcheque == null ? '' : product.maaltijdcheque ? 'JA' : 'NEE');
  const [webshop, setWebshop] = useState(product?.webshopZichtbaar ?? false);
  // THT nodig bij ontvangst: enkel voor een nieuw artikel in dit formulier (volgens afdeling en
  // categorie, tot iemand het vinkje aanpast). Bij een bestaand artikel bewaart het voorraadblok het
  // meteen zelf, en stuurt dit formulier het niet mee (een verouderde waarde zou het terugzetten).
  const [thtKeuze, setThtKeuze] = useState<boolean | null>(null);
  const thtNodig = thtKeuze ?? thtStandaard(meta.afdelingen.find((a) => a.id === afdId)?.naam, meta.categorieen.find((c) => c.id === catId)?.naam, naam);
  const [foto, setFoto] = useState(product?.fotoUrl ?? '');
  const [eenheid, setEenheid] = useState(product?.eenheid ?? 'STUK');
  const [fout, setFout] = useState('');
  const [bezig, setBezig] = useState(false);
  // Statiegeld: de soort (vast bedrag) die bij dit artikel hoort; komt automatisch mee op het ticket.
  const [statiegeldId, setStatiegeldId] = useState(product?.statiegeldProductId ?? '');
  const [soorten, setSoorten] = useState<StatiegeldSoort[]>([]);
  useEffect(() => { getStatiegeldSoorten().then(setSoorten).catch(() => {}); }, []);
  const isStatiegeldSoort = !!product?.isStatiegeld; // dit product ís een statiegeldsoort
  async function nieuweStatiegeldSoort() {
    const naam = window.prompt('Naam van de statiegeldsoort (bv. Bierflesje, Bak 24)?');
    if (!naam?.trim()) return;
    const bedrag = Number((window.prompt('Statiegeldbedrag in euro (bv. 0,10)?') ?? '').replace(',', '.'));
    if (!(bedrag > 0)) { setFout('Geef een geldig statiegeldbedrag.'); return; }
    try {
      const s = await maakStatiegeldSoort(naam.trim(), bedrag);
      setSoorten(await getStatiegeldSoorten());
      setStatiegeldId(s.id);
    } catch (e) { setFout(e instanceof Error ? e.message : 'Statiegeldsoort aanmaken mislukt'); }
  }

  const num = (s: string) => Number(s.replace(',', '.'));
  // Vaste prijsfactor: verkoopprijs incl. BTW = aankoopprijs × factor, naar boven op 5 cent
  // (zelfde berekening als de server).
  const factorGetal = factor.trim() && num(factor) > 0 && num(factor) <= 20 ? num(factor) : null;
  const inkoopGetal = inkoop.trim() && num(inkoop) > 0 ? num(inkoop) : null;
  const uitFactor = factorGetal != null && inkoopGetal != null
    ? Math.ceil(Math.round(inkoopGetal * factorGetal * 100 * 1000) / 1000 / 5 - 1e-9) * 5 / 100
    : null;
  // Factor en aankoopprijs zoals bewaard: de kassaprijs blijft wat ze is (ze kan hoger liggen, want
  // ze zakt nooit vanzelf). Pas een andere factor of aankoopprijs rekent ze opnieuw uit (zoals de server).
  const zelfdePrijsbasis = !!basis && uitFactor != null && basis.factor != null && basis.factor === factorGetal
    && basis.inkoopprijs === inkoopGetal;
  const berekend = zelfdePrijsbasis ? basis!.verkoopprijs : uitFactor;
  const btwPct = Number(meta.btwTarieven.find((b) => b.id === btwId)?.percentage ?? 0);
  const margePct = berekend != null && inkoopGetal != null && berekend > 0
    ? Math.round(((berekend / (1 + btwPct / 100) - inkoopGetal) / (berekend / (1 + btwPct / 100))) * 100)
    : null;

  async function opslaan() {
    setFout('');
    if (!naam.trim()) { setFout('Naam is verplicht.'); return; }
    if (factor.trim() && factorGetal == null) { setFout('Geef een geldige factor (bv. 1,85) of laat het vak leeg.'); return; }
    if (factorGetal != null && inkoopGetal == null) { setFout('Met een factor heb je een aankoopprijs nodig.'); return; }
    if (berekend == null && (!verkoop || Number.isNaN(num(verkoop)))) { setFout('Geef een geldige verkoopprijs.'); return; }
    if (inkoop.trim() && Number.isNaN(num(inkoop))) { setFout('Geef een geldige aankoopprijs.'); return; }
    if (!afdId && !isStatiegeldSoort) { setFout('Kies een afdeling.'); return; } // statiegeldsoorten staan in geen afdeling
    setBezig(true);
    const input: ProductInput = {
      naam: naam.trim(),
      omschrijving: omschrijving.trim() || null,
      allergenen: allergenen.trim() || null,
      barcode: barcode.trim() || null,
      verkoopprijs: berekend ?? num(verkoop),
      inkoopprijs: inkoop.trim() ? num(inkoop) : null,
      factor: factorGetal, // leeg = geen factor (verkoopprijs met de hand)
      isAlcohol: alcohol,
      maaltijdcheque: cheques ? cheques === 'JA' : null,
      eenheid,
      webshopZichtbaar: webshop,
      fotoUrl: foto || null,
      btwTariefId: btwId,
      afdelingId: afdId || null,
      categorieId: catId || null,
      leverancierId: levId || null,
      statiegeldProductId: isStatiegeldSoort ? null : (statiegeldId || null),
      thtNodig: isStatiegeldSoort ? false : product ? undefined : thtNodig,
      prijsbasis: basis ?? undefined,
    };
    try {
      if (product) await updateProduct(product.id, input);
      else await createProduct(input);
      onKlaar();
    } catch (e) {
      // De prijzen wijzigden terwijl dit formulier open stond: die van nu tonen, er is niets bewaard.
      if (product && (e as ApiFout).code === 'PRIJS_GEWIJZIGD') {
        const vers = await getProduct(product.id).catch(() => null);
        if (vers) {
          const nu = prijsbasisVan(vers);
          setBasis(nu);
          setInkoop(nu.inkoopprijs != null ? String(nu.inkoopprijs).replace('.', ',') : '');
          setVerkoop(String(nu.verkoopprijs));
          setFactor(nu.factor != null ? String(nu.factor).replace('.', ',') : '');
        }
      }
      setFout(e instanceof Error ? e.message : 'Opslaan mislukt');
    } finally {
      setBezig(false);
    }
  }

  async function genereer() {
    setBarcode(await nieuweBarcode());
  }
  async function uploadFoto(bestand: File | undefined) {
    if (!bestand) return;
    try { const { url } = await uploadSiteAfbeelding(bestand); setFoto(url); }
    catch (e) { setFout(e instanceof Error ? e.message : 'Uploaden mislukt'); }
  }
  async function nieuweAfdeling() {
    const naam = window.prompt('Naam nieuwe afdeling? (bv. Traiteur, Voeding, Dranken)');
    if (!naam?.trim()) return;
    const a = await createAfdeling(naam.trim());
    await onMetaWijzig();
    setAfdId(a.id);
  }
  async function nieuweCategorie() {
    if (!afdId) { setFout('Kies eerst een afdeling voor de nieuwe categorie.'); return; }
    const naam = window.prompt('Naam nieuwe categorie (binnen deze afdeling)?');
    if (!naam?.trim()) return;
    const c = await createCategorie(naam.trim(), afdId || null);
    await onMetaWijzig();
    setAfdId(c.afdelingId ?? afdId);
    setCatId(c.id);
  }
  async function nieuweLeverancier() {
    const naam = window.prompt('Naam nieuwe leverancier?');
    if (!naam?.trim()) return;
    const l = await createLeverancier(naam.trim());
    await onMetaWijzig();
    setLevId(l.id);
  }

  return (
    <div style={{ maxWidth: 560 }}>
      <button onClick={onKlaar} style={{ ...btnGrijs, marginBottom: 12 }}>← Terug naar lijst</button>
      <h2>{product ? 'Product bewerken' : 'Nieuw product'}</h2>
      {fout && <p style={{ color: 'crimson' }}>{fout}</p>}

      <label style={muted}>Naam *</label>
      <input value={naam} onChange={(e) => setNaam(e.target.value)} style={inp} autoFocus />

      <label style={muted}>Omschrijving (optioneel, ook zichtbaar in de webshop)</label>
      <textarea value={omschrijving} onChange={(e) => setOmschrijving(e.target.value)} maxLength={2000} rows={3} placeholder="bv. druivenras, herkomst, smaak, bewaartip…" style={{ ...inp, resize: 'vertical', fontFamily: 'inherit' }} />

      <label style={muted}>Allergenen (zichtbaar in de webshop; leeg = "vraag het ons")</label>
      <input value={allergenen} onChange={(e) => setAllergenen(e.target.value)} maxLength={500} placeholder="bv. gluten, melk, ei, of: geen" style={inp} />

      <label style={muted}>Barcode</label>
      <div style={{ display: 'flex', gap: 8 }}>
        <input value={barcode} onChange={(e) => setBarcode(e.target.value)} placeholder="EAN of laat leeg voor automatisch" style={{ ...inp, flex: 1 }} />
        <button onClick={genereer} style={btnGrijs} title="Genereer een eigen in-store barcode">Genereer</button>
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 120px' }}>
          <label style={muted}>Aankoopprijs (zonder BTW)</label>
          <input value={inkoop} onChange={(e) => setInkoop(e.target.value)} inputMode="decimal" style={inp} />
        </div>
        <div style={{ flex: '1 1 90px' }}>
          <label style={muted} title="Verkoopprijs = aankoopprijs × factor (marge en BTW inbegrepen), naar boven afgerond op 5 cent">Factor</label>
          <input value={factor} onChange={(e) => setFactor(e.target.value)} inputMode="decimal" placeholder="bv. 1,85" style={inp} />
        </div>
        <div style={{ flex: '1 1 120px' }}>
          <label style={muted}>Verkoopprijs (incl. BTW) *</label>
          {/* Met een factor rekent de kassa de verkoopprijs zelf uit; zonder factor tik je ze in. */}
          <input value={berekend != null ? berekend.toFixed(2).replace('.', ',') : verkoop} onChange={(e) => setVerkoop(e.target.value)} disabled={berekend != null} inputMode="decimal"
            style={{ ...inp, ...(berekend != null ? { background: '#f3f4f6', color: '#111827', fontWeight: 600 } : {}) }} />
        </div>
      </div>
      {factor.trim() && (
        <div style={{ ...muted, marginTop: -4, marginBottom: 10 }}>
          {berekend == null
            ? (factorGetal == null ? 'Geef een factor zoals 1,85.' : 'Geef de aankoopprijs, dan rekent de factor de verkoopprijs uit.')
            : zelfdePrijsbasis && uitFactor != null && berekend > uitFactor + 0.001
              ? <>Aankoopprijs × {factor.trim()} = € {uitFactor.toFixed(2).replace('.', ',')}, maar de kassaprijs staat op € {berekend.toFixed(2).replace('.', ',')}: een kassaprijs zakt nooit vanzelf. Wil je ze verlagen, wijzig dan de factor of maak het vak leeg en tik de prijs in.</>
            : zelfdePrijsbasis && uitFactor != null && berekend < uitFactor - 0.001
              ? <>Aankoopprijs × {factor.trim()} = € {uitFactor.toFixed(2).replace('.', ',')}, maar de kassaprijs staat lager, op € {berekend.toFixed(2).replace('.', ',')}. Bij de volgende levering zet de factor ze op minstens € {uitFactor.toFixed(2).replace('.', ',')}.</>
              : <>Aankoopprijs × {factor.trim()} = € {berekend.toFixed(2).replace('.', ',')} (naar boven op 5 cent){margePct != null ? ` · marge ${margePct}% van de verkoopprijs zonder BTW` : ''}. Komt er later een hogere aankoopprijs binnen, dan stijgt de verkoopprijs vanzelf mee.</>}
        </div>
      )}

      <div style={{ display: 'flex', gap: 12 }}>
        <div style={{ flex: 1 }}>
          <label style={muted}>BTW-tarief *</label>
          <select value={btwId} onChange={(e) => setBtwId(e.target.value)} style={inp}>
            {meta.btwTarieven.map((b) => <option key={b.id} value={b.id}>{b.naam}</option>)}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <label style={muted}>Eenheid</label>
          <select value={eenheid} onChange={(e) => setEenheid(e.target.value)} style={inp}>
            <option value="STUK">Stuk</option>
            <option value="KG">Kg</option>
          </select>
        </div>
      </div>

      <label style={muted}>Afdeling (winkelsectie — verplicht)</label>
      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        <select
          value={afdId}
          onChange={(e) => {
            setAfdId(e.target.value);
            const c = meta.categorieen.find((x) => x.id === catId);
            if (c && c.afdelingId !== e.target.value) setCatId('');
          }}
          style={{ ...inp, flex: 1, marginBottom: 0 }}
        >
          <option value="">—</option>
          {meta.afdelingen.map((a) => <option key={a.id} value={a.id}>{a.naam}</option>)}
        </select>
        <button onClick={nieuweAfdeling} style={btnGrijs}>+</button>
      </div>

      <div style={{ display: 'flex', gap: 12 }}>
        <div style={{ flex: 1 }}>
          <label style={muted}>Categorie (optioneel)</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <select value={catId} onChange={(e) => setCatId(e.target.value)} style={{ ...inp, flex: 1 }} disabled={!afdId}>
              <option value="">—</option>
              {meta.categorieen.filter((c) => !afdId || c.afdelingId === afdId).map((c) => <option key={c.id} value={c.id}>{c.naam}</option>)}
            </select>
            <button onClick={nieuweCategorie} style={btnGrijs}>+</button>
          </div>
        </div>
        <div style={{ flex: 1 }}>
          <label style={muted}>Leverancier</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <select value={levId} onChange={(e) => setLevId(e.target.value)} style={{ ...inp, flex: 1 }}>
              <option value="">—</option>
              {meta.leveranciers.map((l) => <option key={l.id} value={l.id}>{l.naam}</option>)}
            </select>
            <button onClick={nieuweLeverancier} style={btnGrijs}>+</button>
          </div>
        </div>
      </div>

      {isStatiegeldSoort ? (
        <div style={{ margin: '12px 0 0', padding: 10, borderRadius: 8, background: '#f0f9ff', border: '1px solid #bae6fd', fontSize: 13, color: '#075985' }}>
          ♻ Dit is een <strong>statiegeldsoort</strong>: de verkoopprijs is het vaste statiegeldbedrag (0% BTW, geen korting, geen voorraad). Koppel ze aan artikelen via het veld "Statiegeld" van dat artikel.
        </div>
      ) : (
        <div style={{ marginTop: 12 }}>
          <label style={muted}>Statiegeld (komt automatisch mee op het ticket)</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <select value={statiegeldId} onChange={(e) => setStatiegeldId(e.target.value)} style={{ ...inp, flex: 1 }}>
              <option value="">— geen statiegeld —</option>
              {soorten.map((s) => <option key={s.id} value={s.id}>{s.naam} — € {Number(s.verkoopprijs).toFixed(2)}</option>)}
            </select>
            <button onClick={nieuweStatiegeldSoort} title="Nieuwe statiegeldsoort (naam + vast bedrag)" style={btnGrijs}>+</button>
          </div>
        </div>
      )}

      <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '12px 0 6px' }}>
        <input type="checkbox" checked={alcohol} onChange={(e) => setAlcohol(e.target.checked)} />
        Alcohol (leeftijdscontrole aan de kassa)
      </label>
      {!isStatiegeldSoort && (
        <div style={{ margin: '0 0 12px' }}>
          <label style={muted} htmlFor="cheques">Betalen met maaltijdcheques</label>
          <select id="cheques" value={alcohol ? 'NEE' : cheques} disabled={alcohol} onChange={(e) => setCheques(e.target.value)} style={inp}>
            <option value="">Vanzelf: voeding wel, andere artikels niet</option>
            <option value="JA">Altijd</option>
            <option value="NEE">{alcohol ? 'Nooit: alcohol telt niet mee' : 'Nooit'}</option>
          </select>
        </div>
      )}
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 12px' }}>
        <input type="checkbox" checked={webshop} onChange={(e) => setWebshop(e.target.checked)} />
        Toon in de webshop (enkel zichtbaar zolang het product actief is)
      </label>
      {!product && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 12px' }}>
          <input type="checkbox" checked={thtNodig} onChange={(e) => setThtKeuze(e.target.checked)} />
          THT nodig bij ontvangst (uit voor non-food, wijn en groenten)
        </label>
      )}
      <div style={{ margin: '0 0 12px' }}>
        <div style={muted}>Productfoto (webshop)</div>
        {foto
          ? <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <img src={foto} alt="" style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 8, border: '1px solid #e5e7eb' }} />
              <label style={{ ...btnGrijs, cursor: 'pointer' }}>Vervangen<input type="file" accept="image/*" hidden onChange={(e) => uploadFoto(e.target.files?.[0])} /></label>
              <button onClick={() => setFoto('')} style={{ ...btnGrijs, color: 'crimson' }}>×</button>
            </div>
          : <label style={{ ...btnGrijs, cursor: 'pointer', display: 'inline-block' }}>Foto kiezen<input type="file" accept="image/*" hidden onChange={(e) => uploadFoto(e.target.files?.[0])} /></label>}
      </div>

      <button onClick={opslaan} disabled={bezig} style={{ ...btnGroen, width: '100%' }}>
        {bezig ? 'Bezig…' : product ? 'Wijzigingen opslaan' : 'Product aanmaken'}
      </button>
      {product && (
        <button
          onClick={async () => {
            if (!window.confirm(`"${product.naam}" verwijderen?\n\nHet product verdwijnt uit de kassa, het beheer en de webshop. Oude tickets blijven kloppen.`)) return;
            setBezig(true); setFout('');
            try { await verwijderProduct(product.id); onKlaar(); }
            catch (e) { setFout(e instanceof Error ? e.message : 'Verwijderen mislukt'); }
            finally { setBezig(false); }
          }}
          disabled={bezig}
          style={{ ...btnGrijs, width: '100%', marginTop: 8, color: '#b91c1c', borderColor: '#fca5a5' }}
        >
          Product verwijderen (niet meer gebruikt)
        </button>
      )}

      {product && !isStatiegeldSoort && !product.vrijePrijs && (
        <div style={{ marginTop: 20, borderTop: '1px solid #e5e7eb', paddingTop: 14 }}>
          <h3 style={{ margin: '0 0 8px' }}>Voorraad</h3>
          {/* "THT nodig" staat in het voorraadblok en wordt daar meteen bewaard. */}
          <VoorraadDetail productId={product.id}
            onGewijzigd={(x) => {
              // Hogere aankoopprijs bij een ontvangst: het formulier hierboven neemt de nieuwe prijzen
              // over, anders zou "Wijzigingen opslaan" ze terugzetten.
              if (x.prijsWijziging) {
                setBasis(prijsbasisVan(x.product));
                setInkoop(String(x.product.inkoopprijs ?? '').replace('.', ','));
                setVerkoop(String(x.product.verkoopprijs));
              }
            }} />
        </div>
      )}
    </div>
  );
}

const inp: CSSProperties = { width: '100%', padding: 9, fontSize: 15, boxSizing: 'border-box', border: '1px solid #cbd5e1', borderRadius: 6, marginBottom: 8 };
const muted: CSSProperties = { fontSize: 12, color: '#6b7280', display: 'block', marginBottom: 2 };
const btnBlauw: CSSProperties = { padding: '9px 14px', border: 'none', borderRadius: 6, background: '#2563eb', color: '#fff', cursor: 'pointer', fontWeight: 600 };
const btnGroen: CSSProperties = { padding: 12, border: 'none', borderRadius: 8, background: '#16a34a', color: '#fff', cursor: 'pointer', fontWeight: 700, fontSize: 16 };
const btnGrijs: CSSProperties = { padding: '9px 12px', border: '1px solid #cbd5e1', borderRadius: 6, background: '#fff', cursor: 'pointer' };
