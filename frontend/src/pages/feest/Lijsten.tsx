import { useEffect, useMemo, useState } from 'react';
import type { Ticket as KassaTicketData } from '../../api/client';
import { Innen, KassaTicket } from './Innen';
import { feest, type Bestelling, type Keuken as KeukenData, type Ticket } from './api';
import {
  aantalTekst, ActieMelding, BetaalLabel, BLAUW, btnBlauw, btnGrijs, btnGroen, chip, dagKort, dagLang, drukAf, esc, euro, inhoudHtml, inp, kaart, lab, momentTekst, rij, stil, useActie, vandaag,
} from './basis';
import { drukKlantenbladen, useKlantenblad } from './Klantenblad';

const dagenMet = (alle: Bestelling[]) => [...new Set(alle.filter((b) => b.status !== 'GEANNULEERD' && b.afhaalDag).map((b) => b.afhaalDag as string))].sort();

// --- Afhalen: aan de toonbank, per uur ---------------------------------------------------------------
export function Afhalen({ alle, vervang, open, herlaad }: { alle: Bestelling[]; vervang: (b: Bestelling) => void; open: (id: string) => void; herlaad: () => Promise<void> }) {
  const dagen = dagenMet(alle);
  const [dag, setDag] = useState(() => dagen.find((d) => d >= vandaag()) ?? vandaag());
  const [zoek, setZoek] = useState('');
  const [toonWeg, setToonWeg] = useState(false);
  const [betaal, setBetaal] = useState<string | null>(null); // van deze bestelling wordt het saldo geïnd
  const [ticket, setTicket] = useState<{ t: KassaTicketData; b: Bestelling } | null>(null);
  const actie = useActie();
  const kb = useKlantenblad();
  // Op een tablet die de hele dag openstaat: zelf bijwerken.
  useEffect(() => { const t = setInterval(() => { void herlaad(); }, 60_000); return () => clearInterval(t); }, [herlaad]);

  const van = alle.filter((b) => b.afhaalDag === dag && b.status !== 'GEANNULEERD');
  // Klantenbladen van de dag: wie nog moet komen, in de volgorde van afhalen.
  const bladen = van.filter((b) => b.status !== 'AFGEHAALD').sort((a, b) => (a.afhaalTijd ?? '99').localeCompare(b.afhaalTijd ?? '99') || a.nummer.localeCompare(b.nummer, 'nl', { numeric: true }));
  const z = zoek.trim().toLowerCase();
  const lijst = van.filter((b) => (z ? b.naam.toLowerCase().includes(z) || b.nummer.toLowerCase().includes(z) || (/^\d+$/.test(z) && Number(b.nummer.slice(2)) === Number(z)) : toonWeg || b.status !== 'AFGEHAALD'))
    .sort((a, b) => (a.afhaalTijd ?? '99').localeCompare(b.afhaalTijd ?? '99') || a.nummer.localeCompare(b.nummer, 'nl', { numeric: true }));
  const uren = [...new Set(lijst.map((b) => b.afhaalTijd ?? ''))];
  const weg = van.filter((b) => b.status === 'AFGEHAALD').length;
  if (ticket) return <KassaTicket ticket={ticket.t} b={ticket.b} nieuw terug={() => { setTicket(null); setZoek(''); }} />;

  return (
    <div>
      <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 8 }}>
        {(dagen.includes(dag) ? dagen : [dag, ...dagen].sort()).map((d) => <button type="button" key={d} onClick={() => setDag(d)} style={{ ...chip(d === dag), borderRadius: 8, whiteSpace: 'nowrap' }}>{d === vandaag() ? 'Vandaag' : dagKort(d)}</button>)}
      </div>
      <div style={{ ...rij, margin: '6px 0 12px' }}>
        <input value={zoek} onChange={(e) => setZoek(e.target.value)} placeholder="Nummer of naam van de klant" aria-label="Zoeken" style={{ ...inp, flex: '1 1 220px', width: 'auto', fontSize: 18 }} />
        <span>{dagLang(dag)}: <b>{weg}</b> van <b>{van.length}</b> afgehaald</span>
        {weg > 0 && <button type="button" onClick={() => setToonWeg(!toonWeg)} style={chip(toonWeg)}>Toon afgehaalde</button>}
        {bladen.length > 0 && <button type="button" onClick={() => actie.doe(() => drukKlantenbladen(bladen, kb))} style={btnGrijs}>Klantenbladen afdrukken ({bladen.length})</button>}
      </div>
      <ActieMelding actie={actie} />
      {uren.map((u) => (
        <section key={u} style={{ marginBottom: 14 }}>
          <h3 style={{ margin: '0 0 6px', fontSize: 20, color: BLAUW }}>{u || 'Geen uur afgesproken'}</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 10 }}>
            {lijst.filter((b) => (b.afhaalTijd ?? '') === u).map((b) => {
              const klaar = b.status === 'AFGEHAALD';
              return (
                <div key={b.id} style={{ ...kaart, marginBottom: 0, borderWidth: 2, borderColor: klaar ? '#e5e7eb' : b.status === 'KLAAR' ? '#3b82f6' : '#cbd5e1', opacity: klaar ? .6 : 1 }}>
                  <button type="button" onClick={() => open(b.id)} style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%' }}>
                    <span style={{ ...rij, justifyContent: 'space-between' }}><b style={{ fontSize: 26, color: BLAUW }}>{b.nummer}</b><BetaalLabel b={b} /></span>
                    <b style={{ fontSize: 18 }}>{b.naam}</b>{b.personen ? ` · ${b.personen} pers.` : ''}
                  </button>
                  {b.allergieen && <div style={{ color: '#b91c1c', fontWeight: 700 }}>Allergieën: {b.allergieen}</div>}
                  <div style={{ margin: '6px 0', fontSize: 15 }}>{b.lijnen.map((l) => <div key={l.id}><b>{aantalTekst(l)}</b> {l.naam}{l.isExtra ? ' (extra)' : ''}</div>)}</div>
                  {b.opmerking && <div style={{ ...stil, whiteSpace: 'pre-wrap' }}>{b.opmerking}</div>}
                  {b.nietInKassa && <button type="button" onClick={() => open(b.id)} style={{ all: 'unset', cursor: 'pointer', color: '#b91c1c', fontWeight: 600, display: 'block', marginBottom: 6, textDecoration: 'underline' }}>Een betaling staat nog niet in de kassa</button>}
                  {klaar ? <div style={rij}><b>Afgehaald</b><button type="button" disabled={actie.bezig} onClick={() => actie.doe(async () => vervang(await feest.status(b.id, 'HEROPEN')))} style={btnGrijs}>Toch niet</button></div> : betaal === b.id ? (
                    <Innen key={b.saldo} b={b} meegeven vast sluit={() => setBetaal(null)} klaar={(x, kt) => { vervang(x); setBetaal(null); setTicket({ t: kt, b: x }); window.scrollTo({ top: 0 }); }} />
                  ) : (
                    <div style={rij}>
                      {b.status !== 'KLAAR' && <button type="button" disabled={actie.bezig} onClick={() => actie.doe(async () => vervang(await feest.status(b.id, 'KLAAR')))} style={btnGrijs}>Klaargezet</button>}
                      {b.saldo > 0
                        ? <button type="button" onClick={() => { actie.wis(); setBetaal(b.id); }} style={btnBlauw}>Saldo {euro(b.saldo)} innen en meegeven</button>
                        : <button type="button" disabled={actie.bezig} onClick={() => actie.doe(async (forceer) => { vervang(await feest.status(b.id, 'AFGEHAALD', forceer)); return `${b.nummer} is afgehaald.`; })} style={btnGroen}>Afgehaald</button>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {!lijst.length && <p style={stil}>{van.length ? (z ? 'Niet gevonden op deze dag.' : 'Alles is afgehaald.') : 'Geen afhalingen op deze dag.'}</p>}
    </div>
  );
}

// --- Keuken: wat moet er gemaakt worden ----------------------------------------------------------------
// De afdruk: per groep hoeveel er van elk artikel nodig is, onder een feestartikel voluit wat erin zit.
export function keukenHtml(data: KeukenData, titel: string): string {
  const groepen = [...new Set(data.rijen.map((r) => r.groep))];
  return `<h1>Keukenlijst: ${esc(titel)}</h1><div>${data.bestellingen} bestellingen, ${data.personen} personen</div>${groepen.map((g) => `<h2>${esc(g)}</h2><table>${data.rijen.filter((r) => r.groep === g).map((r) => `<tr><td class="n" style="width:90px">${esc(aantalTekst(r))}</td><td style="font-size:15px">${esc(r.naam)}${r.geschat ? ' (bij benadering)' : ''}${inhoudHtml(r.inhoud)}</td></tr>`).join('')}</table>`).join('')}${data.aandacht.length ? `<h2>Allergieën en opmerkingen</h2><table>${data.aandacht.map((a) => `<tr><td class="n">${esc(a.nummer)}</td><td>${esc(a.naam)}<br>${a.dag ? esc(dagKort(a.dag)) : ''} ${esc(a.tijd ?? '')}</td><td>${a.allergieen ? `<span class="w">${esc(a.allergieen)}</span><br>` : ''}${esc(a.opmerking ?? '')}</td></tr>`).join('')}</table>` : ''}`;
}

export function Keuken({ alle, open }: { alle: Bestelling[]; open: (id: string) => void }) {
  const dagen = useMemo(() => dagenMet(alle), [alle]);
  const [van, setVan] = useState(() => dagen.find((d) => d >= vandaag()) ?? vandaag());
  const [tot, setTot] = useState(van);
  const [data, setData] = useState<KeukenData | null>(null);
  const actie = useActie();
  const { setFout } = actie;
  useEffect(() => {
    let weg = false;
    if (!van || !tot || tot < van) { setData(null); return; }
    feest.keuken(van, tot).then((d) => { if (!weg) setData(d); }).catch((e) => { if (!weg) setFout(e instanceof Error ? e.message : 'Laden mislukt'); });
    return () => { weg = true; };
  }, [van, tot, alle, setFout]);
  const groepen = [...new Set(data?.rijen.map((r) => r.groep) ?? [])];
  const titel = van === tot ? dagLang(van) : `${dagKort(van)} tot ${dagKort(tot)}`;
  const druk = () => { if (data) drukAf('Keukenlijst', keukenHtml(data, titel)); };
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 8 }}>
        {dagen.filter((d) => d >= vandaag()).map((d) => <button type="button" key={d} onClick={() => { setVan(d); setTot(d); }} style={{ ...chip(van === d && tot === d), borderRadius: 8, whiteSpace: 'nowrap' }}>{dagKort(d)}</button>)}
      </div>
      <div style={{ ...rij, margin: '6px 0 12px', alignItems: 'flex-end' }}>
        <label style={lab}>Van<input type="date" value={van} onChange={(e) => setVan(e.target.value)} style={inp} /></label>
        <label style={lab}>Tot en met<input type="date" value={tot} onChange={(e) => setTot(e.target.value)} style={inp} /></label>
        <button type="button" onClick={() => actie.doe(async () => druk())} disabled={!data?.rijen.length} style={btnGrijs}>Afdrukken</button>
      </div>
      <ActieMelding actie={actie} />
      {data && (
        <>
          <p style={{ fontSize: 17 }}><b>{titel}</b>: {data.bestellingen} bestellingen, {data.personen} personen</p>
          {groepen.map((g) => (
            <section key={g} style={kaart}>
              <h3 style={{ margin: '0 0 6px', fontSize: 16 }}>{g}</h3>
              {data.rijen.filter((r) => r.groep === g).map((r) => (
                <div key={r.naam + r.eenheid} style={{ display: 'flex', gap: 12, padding: '6px 0', borderTop: '1px solid #f1f5f9', alignItems: 'baseline' }}>
                  <b style={{ fontSize: 20, minWidth: 84, color: BLAUW }}>{aantalTekst(r)}</b>
                  <span>{r.naam}<span style={stil}> · {r.bestellingen} {r.bestellingen === 1 ? 'bestelling' : 'bestellingen'}{r.extra > 0 ? ` · waarvan ${aantalTekst({ aantal: r.extra, eenheid: r.eenheid })} als extra` : ''}{r.geschat ? ' · bij benadering' : ''}</span></span>
                </div>
              ))}
            </section>
          ))}
          {data.aandacht.length > 0 && (
            <section style={{ ...kaart, borderColor: '#fca5a5' }}>
              <h3 style={{ margin: '0 0 6px', fontSize: 16 }}>Allergieën en opmerkingen</h3>
              {data.aandacht.map((a) => (
                <div key={a.id} style={{ padding: '8px 0', borderTop: '1px solid #f1f5f9' }}>
                  <button type="button" onClick={() => open(a.id)} style={{ all: 'unset', cursor: 'pointer', color: BLAUW, fontWeight: 700 }}>{a.nummer} {a.naam}</button> <span style={stil}>{a.dag && dagKort(a.dag)} {a.tijd}</span>
                  {a.allergieen && <div style={{ color: '#b91c1c', fontWeight: 600 }}>{a.allergieen}</div>}
                  {a.opmerking && <div>{a.opmerking}</div>}
                </div>
              ))}
            </section>
          )}
          {!data.rijen.length && <p style={stil}>Niets te maken in deze periode.</p>}
        </>
      )}
    </div>
  );
}

// --- Tickets nakijken: betaald in de kassa, maar nog geen bestelling ------------------------------------
export function Tickets({ maakVan }: { maakVan: (t: Ticket) => void }) {
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const actie = useActie();
  const { setFout } = actie;
  const laad = () => feest.openTickets().then(setTickets).catch((e) => setFout(e instanceof Error ? e.message : 'Laden mislukt'));
  useEffect(() => { void laad(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  return (
    <div>
      <p style={{ marginTop: 0, maxWidth: 720 }}>Deze tickets uit de kassa bevatten feestartikels, maar er hangt nog geen bestelling aan. Maak er een bestelling van: de artikels en de betaling zijn dan al ingevuld. Was het gewoon een verkoop in de winkel, haal het ticket dan uit de lijst.</p>
      <ActieMelding actie={actie} />
      {!tickets && !actie.fout && <p style={stil}>Laden…</p>}
      {tickets?.length === 0 && <p style={stil}>Alle tickets met feestartikels horen bij een bestelling.</p>}
      {tickets?.map((t) => (
        <div key={t.id} style={kaart}>
          <div style={{ ...rij, justifyContent: 'space-between' }}><b style={{ fontSize: 18 }}>{euro(t.totaal)}</b><span style={stil}>{momentTekst(t.datum)} · {t.betaalwijze?.toLowerCase()}{t.verkoper ? ` · ${t.verkoper}` : ''}{t.klant ? ` · ${t.klant}` : ''}</span></div>
          <div style={{ margin: '6px 0 10px' }}>{t.artikels}</div>
          <div style={rij}>
            <button type="button" onClick={() => maakVan(t)} style={btnGroen}>Maak bestelling</button>
            <button type="button" disabled={actie.bezig} onClick={() => actie.doe(async () => { await feest.ticketGewoon(t.id, true); await laad(); })} style={btnGrijs}>Gewone verkoop</button>
          </div>
        </div>
      ))}
    </div>
  );
}
