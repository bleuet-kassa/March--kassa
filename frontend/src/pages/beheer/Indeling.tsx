import { useEffect, useState, type ReactNode } from 'react';
import { roep } from '../../api/roep';
import { ActieMelding, btnBlauw, btnGrijs, btnRood, inp, kaart, rij, stil, useActie } from '../feest/basis';

type Groep = { id: string; naam: string; vast: string | null; artikels: number; oud: number; maaltijdcheque?: boolean }; // maaltijdcheque: enkel bij een afdeling
type Categorie = Groep & { afdelingId: string | null };
type Lijst = { afdelingen: Groep[]; categorieen: Categorie[]; melding?: string };
type Wat = 'afdeling' | 'categorie';
type Open = { wat: Wat; id: string; doe: 'wijzig' | 'verwijder' } | { wat: Wat; id: string; doe: 'nieuw' } | null; // nieuw: id = afdeling ('' = nieuwe afdeling)

const GEEN = '-'; // keuze "zonder categorie"
const aantal = (n: number) => `${n} ${n === 1 ? 'artikel' : 'artikels'}`;

// Afdelingen en categorieën wijzigen of verwijderen (enkel beheerders; de server controleert dat ook).
export function Indeling({ terug }: { terug: () => void }) {
  const [lijst, setLijst] = useState<Lijst | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [bij, setBij] = useState(''); // afdeling waar de melding over de maaltijdcheques bij hoort
  const actie = useActie();
  const { doe } = actie;
  useEffect(() => { void doe(async () => { setLijst(await roep<Lijst>('GET', '/meta/indeling')); }); }, [doe]);

  // Elke wijziging geeft de nieuwe lijst terug. Bij een gevolg voor webshop of houdbaarheid vraagt
  // de server eerst een bevestiging (ActieMelding toont die).
  const bewaar = (methode: string, pad: string, body: object, klaar: string) => doe(async (forceer) => {
    const r = await roep<Lijst>(methode, `/meta/indeling/${pad}`, { ...body, ...(forceer ? { forceer } : {}) });
    setLijst(r); setOpen(null);
    return r.melding ?? klaar;
  });
  const is = (wat: Wat, id: string, d: 'wijzig' | 'verwijder' | 'nieuw') => open?.wat === wat && open.id === id && open.doe === d;
  const kies = (o: Open) => { actie.wis(); setBij(''); setOpen(o); };

  if (!lijst) return <div style={{ maxWidth: 760 }}><Kop terug={terug} /><ActieMelding actie={actie} />{!actie.fout && <p style={stil}>Laden…</p>}</div>;
  const { afdelingen, categorieen } = lijst;
  const gedeeld = { afdelingen, categorieen, bezig: actie.bezig, sluit: () => kies(null) };

  const regel = (wat: Wat, g: Groep | Categorie): ReactNode => (
    <div key={g.id} style={{ padding: wat === 'categorie' ? '6px 0 6px 14px' : 0, borderTop: wat === 'categorie' ? '1px solid #f1f5f9' : 'none' }}>
      <div style={{ ...rij, justifyContent: 'space-between' }}>
        <span style={{ flex: '1 1 160px', minWidth: 0, overflowWrap: 'anywhere' }}>
          {wat === 'afdeling' ? <strong style={{ fontSize: 16 }}>{g.naam}</strong> : g.naam}{' '}
          <span style={stil}>{g.artikels ? aantal(g.artikels) : 'leeg'}{g.oud ? ` + ${g.oud} niet meer in gebruik` : ''}</span>
        </span>
        {g.vast
          ? <span style={stil} title={`Niet te wijzigen: ${g.vast}.`}>🔒 {g.vast}</span>
          : (
            <span style={{ ...rij, gap: 6 }}>
              <button type="button" onClick={() => kies(is(wat, g.id, 'wijzig') ? null : { wat, id: g.id, doe: 'wijzig' })} style={btnGrijs}>Wijzig</button>
              <button type="button" onClick={() => kies(is(wat, g.id, 'verwijder') ? null : { wat, id: g.id, doe: 'verwijder' })} style={btnRood}>Verwijder</button>
            </span>
          )}
      </div>
      {wat === 'afdeling' && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 36, fontSize: 15 }}>
          <input type="checkbox" checked={!!g.maaltijdcheque} disabled={actie.bezig}
            onChange={(e) => { const aan = e.target.checked; kies(null); setBij(g.id); void bewaar('PATCH', `afdeling/${g.id}`, { maaltijdcheque: aan }, aan ? 'Voeding uit deze afdeling mag nu met maaltijdcheques betaald worden.' : 'Deze afdeling telt niet meer mee voor maaltijdcheques. Een artikel dat op "Altijd" staat, blijft wel meetellen.'); }} />
          Voeding mag met maaltijdcheques betaald worden
        </label>
      )}
      {bij === g.id && <ActieMelding actie={actie} />}
      {is(wat, g.id, 'wijzig') && <Wijzig wat={wat} groep={g} {...gedeeld} bewaar={(body) => bewaar('PATCH', `${wat}/${g.id}`, body, 'Bewaard.')} />}
      {is(wat, g.id, 'verwijder') && <Verwijder wat={wat} groep={g} {...gedeeld} bewaar={(body) => bewaar('POST', `${wat}/${g.id}/verwijder`, body, 'Verwijderd.')} />}
      {(is(wat, g.id, 'wijzig') || is(wat, g.id, 'verwijder')) && <ActieMelding actie={actie} />}
    </div>
  );
  const los = categorieen.filter((c) => !c.afdelingId);
  return (
    <div style={{ maxWidth: 760 }}>
      <Kop terug={terug} />
      <p style={stil}>Een afdeling is een tegel in de kassa; een categorie zit in één afdeling. Verwijder je er een, dan verhuizen de artikels mee naar waar jij kiest. Verkopen en bedragen blijven zoals ze zijn. Rapporten per categorie tonen voortaan de nieuwe naam, ook voor vroeger.</p>
      {(!open || open.doe === 'nieuw') && !bij && <ActieMelding actie={actie} />}
      {afdelingen.map((a) => (
        <section key={a.id} style={kaart}>
          {regel('afdeling', a)}
          <div style={{ marginTop: 8 }}>{categorieen.filter((c) => c.afdelingId === a.id).map((c) => regel('categorie', c))}</div>
          {is('categorie', a.id, 'nieuw')
            ? <Nieuw plaats={`Nieuwe categorie in ${a.naam}`} bezig={actie.bezig} sluit={() => kies(null)} bewaar={(naam) => bewaar('POST', 'categorie', { naam, afdelingId: a.id }, `Categorie "${naam}" is toegevoegd.`)} />
            : <button type="button" onClick={() => kies({ wat: 'categorie', id: a.id, doe: 'nieuw' })} style={{ ...btnGrijs, marginTop: 8 }}>+ Categorie</button>}
        </section>
      ))}
      {los.length > 0 && <section style={kaart}><strong style={{ fontSize: 16 }}>Zonder afdeling</strong><div style={{ marginTop: 8 }}>{los.map((c) => regel('categorie', c))}</div></section>}
      {is('afdeling', '', 'nieuw')
        ? <section style={kaart}><Nieuw plaats="Nieuwe afdeling" bezig={actie.bezig} sluit={() => kies(null)} bewaar={(naam) => bewaar('POST', 'afdeling', { naam }, `Afdeling "${naam}" is toegevoegd.`)} /></section>
        : <button type="button" onClick={() => kies({ wat: 'afdeling', id: '', doe: 'nieuw' })} style={btnBlauw}>+ Nieuwe afdeling</button>}
    </div>
  );
}

function Kop({ terug }: { terug: () => void }) {
  return <><button type="button" onClick={terug} style={{ ...btnGrijs, marginBottom: 12 }}>← Terug naar de artikels</button><h2 style={{ marginTop: 0 }}>Afdelingen en categorieën</h2></>;
}

type Gedeeld = { afdelingen: Groep[]; categorieen: Categorie[]; bezig: boolean; sluit: () => void };

function Nieuw({ plaats, bezig, sluit, bewaar }: { plaats: string; bezig: boolean; sluit: () => void; bewaar: (naam: string) => void }) {
  const [naam, setNaam] = useState('');
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (naam.trim()) bewaar(naam.trim()); }} style={{ ...rij, marginTop: 8 }}>
      <input value={naam} onChange={(e) => setNaam(e.target.value)} autoFocus maxLength={60} placeholder={plaats} aria-label={plaats} style={{ ...inp, flex: '1 1 200px', width: 'auto' }} />
      <button type="submit" disabled={bezig || !naam.trim()} style={btnBlauw}>Toevoegen</button>
      <button type="button" onClick={sluit} style={btnGrijs}>Annuleer</button>
    </form>
  );
}

function Wijzig({ wat, groep, afdelingen, bezig, sluit, bewaar }: Gedeeld & { wat: Wat; groep: Groep | Categorie; bewaar: (body: object) => void }) {
  const eigenAfd = 'afdelingId' in groep ? groep.afdelingId ?? '' : '';
  const [naam, setNaam] = useState(groep.naam);
  const [afd, setAfd] = useState(eigenAfd);
  const anders = !!naam.trim() && (naam.trim() !== groep.naam || afd !== eigenAfd);
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (anders) bewaar({ naam: naam.trim(), ...(afd && afd !== eigenAfd ? { afdelingId: afd } : {}) }); }} style={{ ...rij, marginTop: 8 }}>
      <input value={naam} onChange={(e) => setNaam(e.target.value)} autoFocus maxLength={60} aria-label="Naam" style={{ ...inp, flex: '1 1 180px', width: 'auto' }} />
      {wat === 'categorie' && (
        <select value={afd} onChange={(e) => setAfd(e.target.value)} aria-label="Afdeling" style={{ ...inp, flex: '1 1 160px', width: 'auto' }}>
          {!eigenAfd && <option value="">zonder afdeling</option>}
          {afdelingen.map((a) => <option key={a.id} value={a.id}>{a.naam}</option>)}
        </select>
      )}
      <button type="submit" disabled={bezig || !anders} style={{ ...btnBlauw, opacity: bezig || !anders ? .5 : 1 }}>Bewaar</button>
      <button type="button" onClick={sluit} style={btnGrijs}>Annuleer</button>
    </form>
  );
}

function Verwijder({ wat, groep, afdelingen, categorieen, bezig, sluit, bewaar }: Gedeeld & { wat: Wat; groep: Groep | Categorie; bewaar: (body: object) => void }) {
  const [naar, setNaar] = useState('');
  const inhoud = groep.artikels + groep.oud;
  const eigenCats = wat === 'afdeling' ? categorieen.filter((c) => c.afdelingId === groep.id).length : 0;
  const moetKiezen = inhoud > 0 || eigenCats > 0;
  const watVerhuist = [inhoud ? aantal(inhoud) : '', eigenCats ? `${eigenCats} ${eigenCats === 1 ? 'categorie' : 'categorieën'}` : ''].filter(Boolean).join(' en ');
  return (
    <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: 10, marginTop: 8 }}>
      <div style={{ marginBottom: 8 }}>{moetKiezen ? <>In <strong>{groep.naam}</strong> zit nog: {watVerhuist}. Verhuizen naar:</> : <><strong>{groep.naam}</strong> is leeg. Verwijderen?</>}</div>
      <div style={rij}>
        {moetKiezen && (
          <select value={naar} onChange={(e) => setNaar(e.target.value)} aria-label="Naar waar" style={{ ...inp, flex: '1 1 200px', width: 'auto' }}>
            <option value="">Kies…</option>
            {wat === 'afdeling' && afdelingen.filter((a) => a.id !== groep.id).map((a) => <option key={a.id} value={a.id}>{a.naam}</option>)}
            {wat === 'categorie' && <>
              <option value={GEEN}>Zonder categorie (blijven in hun afdeling)</option>
              {afdelingen.map((a) => {
                const cats = categorieen.filter((c) => c.afdelingId === a.id && c.id !== groep.id && !c.vast);
                return cats.length ? <optgroup key={a.id} label={a.naam}>{cats.map((c) => <option key={c.id} value={c.id}>{c.naam}</option>)}</optgroup> : null;
              })}
              {categorieen.filter((c) => !c.afdelingId && c.id !== groep.id && !c.vast).map((c) => <option key={c.id} value={c.id}>{c.naam}</option>)}
            </>}
          </select>
        )}
        <button type="button" disabled={bezig || (moetKiezen && !naar)} onClick={() => bewaar(moetKiezen ? { naarId: naar === GEEN ? null : naar } : {})} style={{ ...btnRood, background: '#b91c1c', color: '#fff', opacity: bezig || (moetKiezen && !naar) ? .5 : 1 }}>Verwijder {wat}</button>
        <button type="button" onClick={sluit} style={btnGrijs}>Annuleer</button>
      </div>
    </div>
  );
}
