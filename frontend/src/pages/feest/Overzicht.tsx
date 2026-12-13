import { useMemo, useRef, useState } from 'react';
import { downloadExcel, feest, type Bestelling } from './api';
import {
  aantalTekst, ActieMelding, BetaalLabel, BLAUW, btnBlauw, btnGrijs, btnGroen, chip, dagKort, dagLang, drukAf, esc, euro, inp, kaart, Label, plusDagen, rij, StatusLabel, stil, useActie, vandaag,
} from './basis';

// Overzicht: wie bestelde wat, wat is betaald en wanneer wordt het afgehaald.
const FILTERS: [string, string, (b: Bestelling) => boolean][] = [
  ['ALLES', 'Alles', (b) => b.status !== 'GEANNULEERD'],
  ['SALDO', 'Nog te betalen', (b) => b.status !== 'GEANNULEERD' && b.saldo > 0],
  ['BEVESTIGEN', 'Nog te bevestigen', (b) => teBevestigen(b)],
  ['ZONDER', 'Zonder dag of uur', (b) => b.status !== 'GEANNULEERD' && b.status !== 'AFGEHAALD' && (!b.afhaalDag || !b.afhaalTijd)],
  ['NAKIJKEN', 'Betaling nakijken', (b) => b.nietInKassa || b.ticketZoeken || b.betalingen.some((p) => p.probleem) || b.betaalstatus === 'TE_VEEL' || b.betaalstatus === 'TERUG'],
  ['WEG', 'Geannuleerd', (b) => b.status === 'GEANNULEERD'],
];
const teBevestigen = (b: Bestelling) => !['GEANNULEERD', 'AFGEHAALD'].includes(b.status) && (!b.bevestigdOp || b.bevestigingVerouderd);
const zoekTekst = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function Overzicht({ alle, mailAan, open, herlaad, nieuw }: { alle: Bestelling[]; mailAan: boolean; open: (id: string) => void; herlaad: () => Promise<void>; nieuw: () => void }) {
  const [filter, setFilter] = useState('ALLES');
  const [dag, setDag] = useState('');
  const [zoek, setZoek] = useState('');
  const [verdeling, setVerdeling] = useState<{ dag: string; lijst: { id: string; nummer: string; naam: string; tijd: string | null }[] } | null>(null);
  const [voortgang, setVoortgang] = useState('');
  const stop = useRef(false);
  const actie = useActie();

  const perDag = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of alle) if (b.status !== 'GEANNULEERD' && b.afhaalDag) m.set(b.afhaalDag, (m.get(b.afhaalDag) ?? 0) + 1);
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [alle]);

  const lijst = useMemo(() => {
    const z = zoekTekst(zoek.trim());
    const cijfers = zoek.replace(/\D/g, '');
    const f = FILTERS.find(([k]) => k === filter)?.[2] ?? (() => true);
    return alle.filter((b) => (z ? true : f(b)) && (!dag || z || b.afhaalDag === dag) && (!z
      || zoekTekst(`${b.nummer} ${b.naam} ${b.email ?? ''} ${b.lijnen.map((l) => l.naam).join(' ')}`).includes(z)
      || (cijfers.length >= 4 && (b.telefoon ?? '').replace(/\D/g, '').includes(cijfers))
      || (/^\d{1,4}$/.test(z) && Number(b.nummer.slice(2)) === Number(z))))
      .sort((a, b) => (a.afhaalDag ?? '9999').localeCompare(b.afhaalDag ?? '9999') || (a.afhaalTijd ?? '99').localeCompare(b.afhaalTijd ?? '99') || a.nummer.localeCompare(b.nummer, 'nl', { numeric: true }));
  }, [alle, filter, dag, zoek]);

  const groepen = useMemo(() => {
    const m = new Map<string, Bestelling[]>();
    for (const b of lijst) { const k = b.afhaalDag ?? ''; m.set(k, [...(m.get(k) ?? []), b]); }
    return [...m.entries()];
  }, [lijst]);
  const telt = lijst.filter((b) => b.status !== 'GEANNULEERD');
  const som = (k: 'totaal' | 'betaald') => telt.reduce((s, b) => s + b[k], 0);
  const saldo = telt.reduce((s, b) => s + Math.max(b.saldo, 0), 0);
  const teMailen = lijst.filter((b) => teBevestigen(b) && b.email && b.afhaalDag && b.afhaalTijd);

  async function mailAlles() {
    stop.current = false;
    let goed = 0; const mis: string[] = [];
    for (const [i, b] of teMailen.entries()) {
      if (stop.current) break;
      setVoortgang(`Mail ${i + 1} van ${teMailen.length}: ${b.nummer} ${b.naam}…`);
      try { await feest.mail(b.id); goed++; } catch (e) { mis.push(`${b.nummer} ${b.naam}: ${e instanceof Error ? e.message : 'niet gelukt'}`); }
    }
    setVoortgang('');
    await herlaad();
    if (mis.length) throw new Error(`${goed} verstuurd, ${mis.length} niet: ${mis.join(' · ')}`);
    return `${goed} ${goed === 1 ? 'bevestiging' : 'bevestigingen'} verstuurd.${stop.current ? ' Je stopte voor het einde.' : ''}`;
  }

  function drukDag() {
    const deel = groepen.map(([d, bs]) => `<h2>${d ? esc(dagLang(d)) : 'Zonder afhaaldag'} (${bs.length})</h2><table><tr><th>Uur</th><th>Nr.</th><th>Klant</th><th>Bestelling</th><th class="r">Saldo</th></tr>${bs.map((b) => `<tr><td class="n">${esc(b.afhaalTijd ?? '')}</td><td class="n">${esc(b.nummer)}</td><td><b>${esc(b.naam)}</b><br>${esc(b.telefoon ?? '')}${b.personen ? `<br>${b.personen} pers.` : ''}</td><td>${b.lijnen.map((l) => esc(`${aantalTekst(l)} ${l.naam}`) + (l.isExtra ? ' <b>(extra)</b>' : '')).join('<br>')}${b.allergieen ? `<br><span class="w">Allergieën: ${esc(b.allergieen)}</span>` : ''}${b.opmerking ? `<br><i>${esc(b.opmerking)}</i>` : ''}</td><td class="r">${b.saldo > 0 ? `<b>${euro(b.saldo)}</b>` : 'betaald'}</td></tr>`).join('')}</table>`).join('');
    drukAf('Feestbestellingen', `<h1>Feestbestellingen</h1><div>${telt.length} bestellingen, afgedrukt op ${esc(new Date().toLocaleString('nl-BE'))}</div>${deel}`);
  }

  const morgen = plusDagen(vandaag(), 1);
  return (
    <div>
      <div style={{ ...rij, marginBottom: 10 }}>
        <input value={zoek} onChange={(e) => setZoek(e.target.value)} placeholder="Zoek op naam, nummer of telefoon" aria-label="Zoeken" style={{ ...inp, flex: '1 1 240px', width: 'auto' }} />
        <button type="button" onClick={nieuw} style={btnGroen}>+ Nieuwe bestelling</button>
      </div>
      <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 6, marginBottom: 4 }}>
        {FILTERS.map(([k, n, f]) => { const aantal = alle.filter(f).length; return (k === 'ALLES' || aantal > 0 || filter === k) && <button type="button" key={k} onClick={() => { setFilter(k); setZoek(''); }} style={{ ...chip(filter === k && !zoek), whiteSpace: 'nowrap' }}>{n} ({aantal})</button>; })}
      </div>
      {perDag.length > 0 && (
        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 8, marginBottom: 8 }}>
          <button type="button" onClick={() => setDag('')} style={{ ...chip(!dag), borderRadius: 8, whiteSpace: 'nowrap' }}>Alle dagen</button>
          {perDag.map(([d, n]) => <button type="button" key={d} onClick={() => setDag(dag === d ? '' : d)} style={{ ...chip(dag === d), borderRadius: 8, whiteSpace: 'nowrap' }}>{d === vandaag() ? 'Vandaag' : d === morgen ? 'Morgen' : dagKort(d)} <b>{n}</b></button>)}
        </div>
      )}

      <div style={{ ...kaart, ...rij, gap: 18, background: '#f8fafc' }}>
        <span><b>{telt.length}</b> {telt.length === 1 ? 'bestelling' : 'bestellingen'}</span>
        <span><b>{telt.reduce((s, b) => s + (b.personen ?? 0), 0)}</b> personen</span>
        <span>Totaal <b>{euro(som('totaal'))}</b></span>
        <span>Betaald <b>{euro(som('betaald'))}</b></span>
        <span style={{ color: saldo > 0 ? '#9a3412' : '#166534' }}>Nog te ontvangen <b>{euro(saldo)}</b></span>
        <span style={{ ...rij, marginLeft: 'auto' }}>
          <button type="button" onClick={() => actie.doe(async () => drukDag())} disabled={!lijst.length} style={btnGrijs}>Afdrukken</button>
          <button type="button" onClick={() => actie.doe(downloadExcel)} style={btnGrijs}>Excel</button>
          {mailAan && teMailen.length > 0 && <button type="button" disabled={actie.bezig} onClick={() => actie.vraagEerst(`${teMailen.length} ${teMailen.length === 1 ? 'klant krijgt' : 'klanten krijgen'} nu een bevestiging per mail: ${teMailen.slice(0, 8).map((b) => `${b.nummer} ${b.naam}`).join(', ')}${teMailen.length > 8 ? ', …' : ''}. Versturen?`, mailAlles)} style={btnBlauw}>Mail {teMailen.length} bevestigingen</button>}
        </span>
      </div>
      {voortgang && <div style={{ ...rij, margin: '10px 0' }}><b>{voortgang}</b><button type="button" onClick={() => { stop.current = true; }} style={btnGrijs}>Stoppen</button></div>}
      <ActieMelding actie={actie} />

      {verdeling && (
        <div style={{ ...kaart, borderColor: '#93c5fd' }}>
          <b>Voorstel voor {dagLang(verdeling.dag)}</b>
          <div style={{ ...stil, margin: '4px 0 8px' }}>De bestellingen zonder uur, gespreid over de rustigste momenten. Er verandert niets tot je het goedkeurt.</div>
          <div style={{ maxHeight: 260, overflowY: 'auto' }}>{verdeling.lijst.map((v) => <div key={v.id} style={{ padding: '4px 0' }}><b>{v.tijd ?? 'geen plaats'}</b> · {v.nummer} {v.naam}</div>)}</div>
          <div style={{ ...rij, marginTop: 10 }}>
            <button type="button" disabled={actie.bezig} onClick={() => actie.doe(async () => { const r = await feest.verdeelToepassen(verdeling.dag, verdeling.lijst.filter((v) => v.tijd)); setVerdeling(null); await herlaad(); if (r.niet.length) throw new Error(`${r.gedaan} uren ingevuld. Niet gelukt: ${r.niet.join(' · ')}`); return `${r.gedaan} uren ingevuld.`; })} style={btnGroen}>Goedkeuren</button>
            <button type="button" onClick={() => setVerdeling(null)} style={btnGrijs}>Niet doen</button>
          </div>
        </div>
      )}

      {groepen.map(([d, bs]) => {
        const zonder = bs.filter((b) => !b.afhaalTijd && !['GEANNULEERD', 'AFGEHAALD'].includes(b.status)).length;
        return (
          <section key={d || 'geen'} style={{ marginBottom: 18 }}>
            <div style={{ ...rij, justifyContent: 'space-between', borderBottom: `2px solid ${BLAUW}`, paddingBottom: 4 }}>
              <h3 style={{ margin: 0, fontSize: 17 }}>{d ? dagLang(d) : 'Nog geen afhaaldag'} <span style={{ ...stil, fontWeight: 400 }}>({bs.length})</span></h3>
              {d && d >= vandaag() && zonder > 0 && <button type="button" onClick={() => actie.doe(async () => { setVerdeling({ dag: d, lijst: await feest.verdeel(d) }); window.scrollTo({ top: 0, behavior: 'smooth' }); })} style={btnGrijs}>{zonder} zonder uur verdelen</button>}
            </div>
            {bs.map((b) => (
              <button type="button" key={b.id} onClick={() => open(b.id)} style={{ display: 'flex', gap: 12, width: '100%', textAlign: 'left', background: '#fff', border: 'none', borderBottom: '1px solid #e5e7eb', padding: '10px 4px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 15, color: '#111827', alignItems: 'flex-start', opacity: ['GEANNULEERD', 'AFGEHAALD'].includes(b.status) ? .6 : 1 }}>
                <span style={{ width: 58, flex: 'none' }}><b style={{ fontSize: 17 }}>{b.afhaalTijd ?? '?'}</b><span style={{ display: 'block', color: BLAUW, fontWeight: 700 }}>{b.nummer}</span></span>
                <span style={{ flex: '1 1 auto', minWidth: 0 }}>
                  <b>{b.naam}</b>{b.personen ? <span style={{ whiteSpace: 'nowrap' }}> · {b.personen} pers.</span> : ''}{b.telefoon ? <span style={{ ...stil, whiteSpace: 'nowrap' }}> · {b.telefoon}</span> : ''}
                  <span style={{ display: 'block', color: '#374151', fontSize: 14, overflowWrap: 'anywhere' }}>{b.lijnen.map((l) => `${aantalTekst(l)} ${l.naam}`).join(', ')}</span>
                  <span style={{ ...rij, gap: 5, marginTop: 5 }}>
                    <BetaalLabel b={b} /><StatusLabel b={b} />
                    {b.allergieen && <Label kleur="rood">Allergie</Label>}
                    {b.nietInKassa && <Label kleur="rood">Nog in te slaan</Label>}
                    {b.betalingen.some((p) => p.probleem) && <Label kleur="rood">Ticket geannuleerd</Label>}
                  </span>
                </span>
                <b style={{ flex: 'none', whiteSpace: 'nowrap' }}>{euro(b.totaal)}</b>
              </button>
            ))}
          </section>
        );
      })}
      {!lijst.length && <p style={stil}>{alle.length ? 'Geen bestellingen gevonden met deze keuze.' : 'Er staan nog geen bestellingen in. Begin met het eerste papier van de stapel.'}</p>}
    </div>
  );
}
