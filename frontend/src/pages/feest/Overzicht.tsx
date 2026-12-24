import { useEffect, useMemo, useRef, useState } from 'react';
import { downloadExcel, feest, type Bestelling, type VerdeelRij } from './api';
import {
  aantalTekst, ActieMelding, BetaalLabel, BLAUW, btnBlauw, btnGrijs, btnGroen, chip, dagKort, dagLang, drukAf, esc, euro, inhoudKort, inp, kaart, klantKiest, Label, plusDagen, rij, StatusLabel, stil, useActie, vandaag, wachtOpGeld,
} from './basis';

// Overzicht: wie bestelde wat, wat is betaald en wanneer wordt het afgehaald.
const FILTERS: [string, string, (b: Bestelling) => boolean][] = [
  ['ALLES', 'Alles', (b) => b.status !== 'GEANNULEERD'],
  ['SALDO', 'Nog te betalen', (b) => b.status !== 'GEANNULEERD' && b.saldo > 0],
  ['OVERSCHRIJVING', 'Wacht op overschrijving', wachtOpGeld],
  ['BEVESTIGEN', 'Nog te bevestigen', (b) => teBevestigen(b)],
  ['KIEST', 'Klant kiest nog', klantKiest],
  ['ZONDER', 'Zonder dag of uur', (b) => b.status !== 'GEANNULEERD' && b.status !== 'AFGEHAALD' && (!b.afhaalDag || !b.afhaalTijd)],
  ['NAKIJKEN', 'Betaling nakijken', (b) => b.nietInKassa || b.ticketZoeken || b.betalingen.some((p) => p.probleem) || b.betaalstatus === 'TE_VEEL' || b.betaalstatus === 'TERUG'],
  ['WEG', 'Geannuleerd', (b) => b.status === 'GEANNULEERD'],
];
const teBevestigen = (b: Bestelling) => !['GEANNULEERD', 'AFGEHAALD'].includes(b.status) && (!b.bevestigdOp || b.bevestigingVerouderd) && !klantKiest(b);

// De afdruk van alle bestellingen, per afhaaldag. Onder elk feestartikel staat kort wat er in de
// verpakking zit (inhoud per productId, van de server).
export function lijstHtml(groepen: [string, Bestelling[]][], aantal: number, inhoud: Record<string, string[]>, moment = new Date()): string {
  const lijnen = (b: Bestelling) => b.lijnen.map((l) => `<div>${esc(`${aantalTekst(l)} ${l.naam}`)}${l.isExtra ? ' <b>(extra)</b>' : ''}${inhoudKort(l.productId ? inhoud[l.productId] : undefined)}</div>`).join('');
  // De kolomtitels staan in <thead>: loopt een grote bestelling over naar het volgende blad, dan staan ze
  // daar opnieuw. Een gewoon telefoonnummer breekt niet af; een lange tekst in dat vak wel.
  const tel = (t: string | null) => (t && t.length <= 16 ? `<span style="white-space:nowrap">${esc(t)}</span>` : esc(t ?? ''));
  const deel = groepen.map(([d, bs]) => `<h2>${d ? esc(dagLang(d)) : 'Zonder afhaaldag'} (${bs.length})</h2><table><thead><tr><th>Uur</th><th>Nr.</th><th style="width:24%">Klant</th><th>Bestelling</th><th class="r">Saldo</th></tr></thead><tbody>${bs.map((b) => `<tr><td class="n">${esc(b.afhaalTijd ?? '')}</td><td class="n">${esc(b.nummer)}</td><td><b>${esc(b.naam)}</b><br>${tel(b.telefoon)}${b.personen ? `<br>${b.personen} pers.` : ''}</td><td>${lijnen(b)}${b.allergieen ? `<div class="w">Allergieën: ${esc(b.allergieen)}</div>` : ''}${b.opmerking ? `<div><i>${esc(b.opmerking)}</i></div>` : ''}</td><td class="r">${b.saldo > 0 ? `<b>${euro(b.saldo)}</b>` : 'betaald'}</td></tr>`).join('')}</tbody></table>`).join('');
  return `<h1>Feestbestellingen</h1><div>${aantal} bestellingen, afgedrukt op ${esc(moment.toLocaleString('nl-BE'))}</div>${deel}`;
}
const zoekTekst = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function Overzicht({ alle, mailAan, open, herlaad, nieuw }: { alle: Bestelling[]; mailAan: boolean; open: (id: string) => void; herlaad: () => Promise<void>; nieuw: () => void }) {
  const [filter, setFilter] = useState('ALLES');
  const [dag, setDag] = useState('');
  const [zoek, setZoek] = useState('');
  const [verdeling, setVerdeling] = useState<{ dag: string; lijst: VerdeelRij[] } | null>(null);
  const [voortgang, setVoortgang] = useState('');
  // Wat er in de verpakking van elk feestartikel zit, voor de afdruk. Vooraf geladen: het
  // afdrukvenster moet meteen bij de klik opengaan, anders houdt de browser het tegen.
  const [inhoud, setInhoud] = useState<Record<string, string[]> | null>(null);
  const stop = useRef(false);
  const actie = useActie();
  useEffect(() => {
    let weg = false;
    feest.inhoud().then((x) => { if (!weg) setInhoud(x); }).catch(() => undefined); // lukt het niet, dan opnieuw bij het afdrukken
    return () => { weg = true; };
  }, [alle]);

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

  // Nog geen uur: deze klanten krijgen de vraag om zelf te kiezen. Kan tot de dag voor de afhaling.
  const teVragen = lijst.filter((b) => teBevestigen(b) && b.email && !b.afhaalTijd && (!b.afhaalDag || b.afhaalDag > vandaag()));
  const namen = (l: Bestelling[]) => `${l.slice(0, 8).map((b) => `${b.nummer} ${b.naam}`).join(', ')}${l.length > 8 ? ', …' : ''}`;
  const zonderDag = teVragen.filter((b) => !b.afhaalDag).length;

  async function mailAlles(teMailen: Bestelling[]) {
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
    return `${goed} ${goed === 1 ? 'mail' : 'mails'} verstuurd.${stop.current ? ' Je stopte voor het einde.' : ''}`;
  }

  const drukDag = (inh: Record<string, string[]>) => drukAf('Feestbestellingen', lijstHtml(groepen, telt.length, inh));
  async function drukAlles(): Promise<string | void> {
    if (inhoud) return drukDag(inhoud);
    // Nog niet geladen: nu ophalen (de browser kan het venster dan wel tegenhouden; tweede klik lukt).
    // Lukt ook dat niet, dan toch de lijst afdrukken, zonder wat er in de pakketten zit.
    let x: Record<string, string[]> | null = null;
    try { x = await feest.inhoud(); setInhoud(x); } catch { /* zonder inhoud verder */ }
    drukDag(x ?? {});
    if (!x) return 'Afgedrukt zonder wat er in de pakketten zit: de server gaf het niet door. Probeer later opnieuw voor de volledige lijst.';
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
          <button type="button" onClick={() => actie.doe(drukAlles)} disabled={!lijst.length} style={btnGrijs}>Afdrukken</button>
          <button type="button" onClick={() => actie.doe(downloadExcel)} style={btnGrijs}>Excel</button>
          {mailAan && teMailen.length > 0 && <button type="button" disabled={actie.bezig} onClick={() => actie.vraagEerst(`${teMailen.length} ${teMailen.length === 1 ? 'klant krijgt' : 'klanten krijgen'} nu een bevestiging per mail: ${namen(teMailen)}. Versturen?`, () => mailAlles(teMailen))} style={btnBlauw}>Mail {teMailen.length} {teMailen.length === 1 ? 'bevestiging' : 'bevestigingen'}</button>}
          {mailAan && teVragen.length > 0 && <button type="button" disabled={actie.bezig} onClick={() => actie.vraagEerst(`${teVragen.length} ${teVragen.length === 1 ? 'klant krijgt' : 'klanten krijgen'} nu een mail om zelf een vrij uur te kiezen: ${namen(teVragen)}.${zonderDag ? ` ${zonderDag === teVragen.length ? (zonderDag === 1 ? 'Deze klant kiest' : 'Deze klanten kiezen') : `${zonderDag} daarvan ${zonderDag === 1 ? 'kiest' : 'kiezen'}`} ook zelf de dag, uit alle open dagen.` : ''} Versturen?`, () => mailAlles(teVragen))} style={btnBlauw}>Laat {teVragen.length} {teVragen.length === 1 ? 'klant' : 'klanten'} een uur kiezen</button>}
        </span>
      </div>
      {voortgang && <div style={{ ...rij, margin: '10px 0' }}><b>{voortgang}</b><button type="button" onClick={() => { stop.current = true; }} style={btnGrijs}>Stoppen</button></div>}
      <ActieMelding actie={actie} />

      {verdeling && (
        <div style={{ ...kaart, borderColor: '#93c5fd' }}>
          <b>Voorstel voor {dagLang(verdeling.dag)}</b>
          <div style={{ ...stil, margin: '4px 0 8px' }}>De bestellingen zonder uur, gespreid over de rustigste momenten. Er verandert niets tot je het goedkeurt.</div>
          <div style={{ maxHeight: 260, overflowY: 'auto' }}>{verdeling.lijst.map((v) => <div key={v.id} style={{ padding: '4px 0' }}><b>{v.tijd ?? 'geen plaats'}</b> · {v.nummer} {v.naam}{v.klantKiest && <span style={{ color: '#1e40af' }}> · kreeg de link en kan nog zelf kiezen</span>}</div>)}</div>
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
