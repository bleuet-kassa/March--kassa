import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  getDagoverzicht, dagAfsluiten, getAfsluitingen, getAfsluitingMaanden, getDagRapport, downloadDagafsluitingCsv,
  getMeta, updateOnderneming, scradaVerstuurDag,
  type Dagrapport, type AfsluitingKort, type AfsluitingMaand,
} from '../api/client';
import { getVerkoper } from '../auth';
import { afwijkingTekst, betaalNaam } from '../betaalNaam';

const euro = (n: number | string) => '€ ' + Number(n).toFixed(2);
// "2026-09-26" -> "26/09/2026"
const datumNl = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('nl-BE');
// "2026-09" -> "september 2026"
const maandNaam = (m: string) => new Date(m + '-15T12:00:00').toLocaleDateString('nl-BE', { month: 'long', year: 'numeric' });

// Dagontvangsten (Fase 2/wettelijk): toont de dagontvangsten van de winkel,
// gesplitst per BTW-tarief en betaalwijze, met de B2B-facturen apart. Sluit de
// dag af (onwijzigbaar, met volgnummer) en houdt een register bij.
export function Dagafsluiting() {
  const [rapport, setRapport] = useState<Dagrapport | null>(null);
  const [afgesloten, setAfgesloten] = useState(false);
  const [register, setRegister] = useState<AfsluitingKort[]>([]);
  // Het register per maand: de keuzelijst met de maanden, en de gekozen maand.
  const [maanden, setMaanden] = useState<AfsluitingMaand[]>([]);
  const [maand, setMaand] = useState('');
  const [registerBezig, setRegisterBezig] = useState(false);
  const [fout, setFout] = useState('');
  const [bezig, setBezig] = useState(false);
  // onderneming-gegevens voor op het ticket
  const [ond, setOnd] = useState({ naam: '', btwNummer: '', adres: '' });
  const [ondOpgeslagen, setOndOpgeslagen] = useState('');

  // De maanden ophalen en de gekozen maand tonen (voorkeur: de gevraagde maand, anders de huidige
  // keuze als die nog bestaat, anders de nieuwste maand).
  async function laadRegister(voorkeur?: string) {
    const lijst = await getAfsluitingMaanden();
    setMaanden(lijst);
    const kies = [voorkeur, maand].find((m) => m && lijst.some((x) => x.maand === m)) ?? lijst[0]?.maand ?? '';
    setMaand(kies);
    setRegister(kies ? await getAfsluitingen(kies) : []);
  }
  const laatsteKeuze = useRef(''); // snel na elkaar kiezen: enkel het antwoord van de laatste keuze telt
  async function kiesMaand(m: string) {
    laatsteKeuze.current = m;
    setMaand(m); setFout('');
    setRegisterBezig(true);
    try {
      const lijst = await getAfsluitingen(m);
      if (laatsteKeuze.current === m) setRegister(lijst);
    } catch {
      if (laatsteKeuze.current === m) { setRegister([]); setFout('Kon het register van die maand niet laden.'); }
    } finally { if (laatsteKeuze.current === m) setRegisterBezig(false); }
  }
  async function csv(id: string, dag: string) {
    setFout('');
    try { await downloadDagafsluitingCsv(id, dag); }
    catch (e) { setFout(e instanceof Error ? e.message : 'CSV ophalen mislukt'); }
  }

  async function laad() {
    setFout('');
    try {
      setRapport(await getDagoverzicht());
      setAfgesloten(false);
      await laadRegister();
      const m = await getMeta();
      if (m.onderneming) setOnd({ naam: m.onderneming.naam, btwNummer: m.onderneming.btwNummer ?? '', adres: m.onderneming.adres ?? '' });
    } catch {
      setFout('Kon de gegevens niet laden.');
    }
  }
  useEffect(() => { laad(); }, []);

  async function bewaarOnderneming() {
    await updateOnderneming(ond);
    setOndOpgeslagen('Opgeslagen.');
    setTimeout(() => setOndOpgeslagen(''), 2000);
    if (!afgesloten) setRapport(await getDagoverzicht());
  }

  async function afsluiten() {
    if (!rapport || (rapport.dagontvangsten.aantal + rapport.facturen.length + (rapport.bedrijvenOpFactuur?.aantal ?? 0) + (rapport.eigenGebruik?.aantal ?? 0)) === 0 || bezig) return;
    if (!window.confirm('De dag definitief afsluiten? De ontvangsten worden onwijzigbaar vastgelegd.')) return;
    setBezig(true); setFout('');
    try {
      const r = await dagAfsluiten(getVerkoper()?.id);
      setRapport(r); setAfgesloten(true);
      // Rechtstreeks afgesloten door de beheerder: ook hier vragen (nooit automatisch)
      // of de dag meteen naar het Scrada-dagontvangstenboek mag.
      const id = (r as { id?: string }).id;
      const dagNl = r.boekdatum ? datumNl(r.boekdatum) : 'Dag';
      if (id && window.confirm(`${dagNl} afgesloten en geregistreerd (nr ${r.volgnummer ?? '?'}).\n\nOok meteen naar Scrada (dagontvangstenboek) sturen?`)) {
        try {
          const s = await scradaVerstuurDag(id);
          window.alert(s.verstuurd ? `Verstuurd naar Scrada${s.ref ? ` (ref ${s.ref})` : ''}.` : s.modus === 'test' ? 'Scrada is nog niet gekoppeld (dry-run): niets verstuurd.' : `Niet verstuurd: ${s.fout ?? s.melding ?? 'fout'}`);
        } catch (e) { window.alert(e instanceof Error ? e.message : 'Versturen naar Scrada mislukt'); }
      }
      // Het register toont de maand van de dag die net afgesloten werd.
      await laadRegister(r.boekdatum?.slice(0, 7));
      // Vergeten dagen: de volgende open dag staat meteen klaar om apart af te sluiten.
      if (r.resterendeDagen && r.resterendeDagen.length > 0) {
        window.alert(`Er staan nog ${r.resterendeDagen.length} dag(en) open: ${r.resterendeDagen.map(datumNl).join(', ')}.\n\nDe volgende dag (${datumNl(r.resterendeDagen[0])}) staat nu klaar — klik opnieuw op "Dag afsluiten".`);
        setRapport(await getDagoverzicht()); setAfgesloten(false);
      }
    } catch {
      setFout('Afsluiten mislukt.');
    } finally { setBezig(false); }
  }

  async function bekijk(id: string) {
    setFout('');
    try { setRapport(await getDagRapport(id)); setAfgesloten(true); }
    catch (e) { setFout(e instanceof Error ? e.message : 'Kon die dag niet openen.'); }
  }

  if (!rapport) return <div>{fout || 'Laden…'}</div>;
  // Ook een dag met enkel bedrijfsaankopen of eigen gebruik moet afgesloten kunnen worden.
  const leeg = rapport.dagontvangsten.aantal + rapport.facturen.length + (rapport.bedrijvenOpFactuur?.aantal ?? 0) + (rapport.eigenGebruik?.aantal ?? 0) === 0;

  return (
    <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
      {/* Links: onderneming, afsluiten, register */}
      <div style={{ flex: '1 1 360px', maxWidth: 460 }}>
        <h2>Dagontvangsten</h2>

        <details style={{ marginBottom: 12 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Onderneming-gegevens (voor op het ticket)</summary>
          <div style={{ padding: '8px 0' }}>
            {!ond.btwNummer && <p style={{ color: '#92400e', fontSize: 13 }}>⚠ Vul het BTW-nummer in — verplicht op een wettelijk ticket.</p>}
            <input placeholder="Naam" value={ond.naam} onChange={(e) => setOnd({ ...ond, naam: e.target.value })} style={inp} />
            <input placeholder="BTW-nummer (BE0…)" value={ond.btwNummer} onChange={(e) => setOnd({ ...ond, btwNummer: e.target.value })} style={inp} />
            <input placeholder="Adres" value={ond.adres} onChange={(e) => setOnd({ ...ond, adres: e.target.value })} style={inp} />
            <button onClick={bewaarOnderneming} style={btnGrijs}>Opslaan</button>
            {ondOpgeslagen && <span style={{ color: '#16a34a', marginLeft: 8 }}>{ondOpgeslagen}</span>}
          </div>
        </details>

        {!afgesloten && rapport.openDagen && rapport.openDagen.length > 0 && (
          <div style={{ marginBottom: 8, padding: '8px 12px', borderRadius: 8, background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: 14 }}>
            ⚠ Er staan meerdere dagen open. Dit ticket = <strong>{rapport.boekdatum ? datumNl(rapport.boekdatum) : 'oudste dag'}</strong>. Daarna nog apart af te sluiten: {rapport.openDagen.map(datumNl).join(', ')}. Elke dag krijgt zijn eigen nummer en datum.
          </div>
        )}
        {!afgesloten && (
          <button onClick={afsluiten} disabled={leeg || bezig}
            style={{ ...btnGroen, width: '100%', background: leeg || bezig ? '#9ca3af' : '#16a34a' }}>
            {bezig ? 'Bezig…' : rapport.boekdatum ? `Dag ${datumNl(rapport.boekdatum)} afsluiten` : 'Dag afsluiten'}
          </button>
        )}
        {afgesloten && (
          <button onClick={laad} style={{ ...btnGrijs, width: '100%' }}>← Terug naar vandaag</button>
        )}
        {fout && <p style={{ color: 'crimson' }}>{fout}</p>}

        <h3 style={{ marginTop: 20, marginBottom: 6 }}>Register</h3>
        {maanden.length > 0 && (
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, color: '#6b7280', marginBottom: 8 }}>
            Maand
            <select value={maand} onChange={(e) => void kiesMaand(e.target.value)} style={{ ...inp, marginBottom: 0, fontSize: 14, color: '#111827' }}>
              {maanden.map((m) => (
                <option key={m.maand} value={m.maand}>
                  {maandNaam(m.maand)} · {m.aantal} dag{m.aantal === 1 ? '' : 'en'} · {euro(m.totaal)}
                </option>
              ))}
            </select>
          </label>
        )}
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14, opacity: registerBezig ? 0.5 : 1 }}>
          <thead>
            <tr style={{ textAlign: 'left', borderBottom: '1px solid #ddd', fontSize: 12, color: '#666' }}>
              <th style={{ padding: 4 }}>Nr</th><th style={{ padding: 4 }}>Datum</th>
              <th style={{ padding: 4, textAlign: 'right' }}>Totaal</th><th />
            </tr>
          </thead>
          <tbody>
            {register.map((a) => (
              <tr key={a.id} style={{ borderBottom: '1px solid #f0f0f0' }}>
                <td style={{ padding: 4 }}>{a.volgnummer ?? '—'}</td>
                <td style={{ padding: 4 }} title={`Afgesloten op ${new Date(a.tot).toLocaleString('nl-BE')}`}>{a.boekdatum ? new Date(a.boekdatum + 'T12:00:00').toLocaleDateString('nl-BE') : new Date(a.tot).toLocaleDateString('nl-BE')}</td>
                <td style={{ padding: 4, textAlign: 'right' }}>{euro(a.totaal)}</td>
                <td style={{ padding: 4, whiteSpace: 'nowrap' }}>
                  <button onClick={() => bekijk(a.id)} style={btnMini}>Bekijk</button>{' '}
                  <button onClick={() => void csv(a.id, (a.boekdatum ?? a.tot).slice(0, 10))} style={{ ...btnMini, color: '#2563eb' }}>CSV</button>
                </td>
              </tr>
            ))}
            {register.length > 0 && (
              <tr style={{ background: '#f3f4f6', fontWeight: 700 }}>
                <td colSpan={2} style={{ padding: '6px 4px' }}>
                  Totaal {maand ? maandNaam(maand) : ''} <span style={{ fontWeight: 400, color: '#6b7280' }}>· {register.length} dag{register.length === 1 ? '' : 'en'}</span>
                </td>
                <td style={{ padding: '6px 4px', textAlign: 'right' }}>{euro(register.reduce((s, x) => s + Number(x.totaal), 0))}</td>
                <td />
              </tr>
            )}
            {register.length === 0 && <tr><td colSpan={4} style={{ padding: 12, color: '#999' }}>Nog geen afsluitingen.</td></tr>}
          </tbody>
        </table>
      </div>

      {/* Rechts: het ticket */}
      <div style={{ flex: '1 1 360px', maxWidth: 420 }}>
        <Ticket rapport={rapport} afgesloten={afgesloten} />
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button onClick={() => window.print()} style={{ ...btnGrijs, flex: 1 }}>Afdrukken</button>
          {rapport.id && <button onClick={() => void csv(rapport.id as string, rapport.boekdatum ?? 'dag')} style={{ ...btnGrijs, flex: 1 }}>CSV-export</button>}
        </div>
      </div>
    </div>
  );
}

function Ticket({ rapport, afgesloten }: { rapport: Dagrapport; afgesloten: boolean }) {
  const d = rapport.dagontvangsten;
  return (
    <div className="dagticket" style={{ border: '1px solid #ddd', borderRadius: 10, padding: 18, fontFamily: 'ui-monospace,Consolas,monospace' }}>
      {/* Bij het afdrukken enkel dit ticket tonen — geen kassa-menu of schermknoppen. */}
      <style>{`
        @media print {
          nav { display: none !important; }
          body * { visibility: hidden !important; }
          .dagticket, .dagticket * { visibility: visible !important; }
          .dagticket { position: absolute; left: 0; top: 0; width: 100%; border: none !important; padding: 0 !important; }
        }
      `}</style>
      <div style={{ textAlign: 'center' }}>
        <strong>{rapport.onderneming?.naam ?? 'Onderneming'}</strong><br />
        {rapport.onderneming?.adres && <span style={{ fontSize: 12 }}>{rapport.onderneming.adres}<br /></span>}
        <span style={{ fontSize: 12 }}>
          {rapport.onderneming?.btwNummer ? `BTW ${rapport.onderneming.btwNummer}` : <em style={{ color: 'crimson' }}>BTW-nummer ontbreekt</em>}
          {rapport.onderneming?.ondernemingsnummer ? ` · ond.nr ${rapport.onderneming.ondernemingsnummer}` : ''}
        </span>
      </div>
      <hr />
      <div style={{ textAlign: 'center', fontWeight: 700 }}>
        DAGONTVANGSTEN {rapport.volgnummer != null ? `nr ${rapport.volgnummer}` : '(voorbeeld)'}
      </div>
      {rapport.boekdatum && (
        <div style={{ textAlign: 'center', fontWeight: 700, fontSize: 16, color: '#000', margin: '2px 0' }}>
          DAG: {new Date(rapport.boekdatum + 'T12:00:00').toLocaleDateString('nl-BE', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}
        </div>
      )}
      <div style={{ textAlign: 'center', fontSize: 12, color: '#555' }}>
        {rapport.tot ? `${rapport.volgnummer != null ? 'afgesloten op' : 'afgedrukt op'} ${new Date(rapport.tot).toLocaleString('nl-BE')}` : ''}<br />
        {rapport.locatie}{rapport.verkoper ? ` · ${rapport.verkoper}` : ''}
      </div>
      <hr />

      <div style={{ fontWeight: 600, fontSize: 13 }}>BTW-uitsplitsing — {d.aantal} verkopen</div>
      <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ color: '#666', fontSize: 11 }}>
            <th style={{ textAlign: 'left' }}></th>
            <th style={{ textAlign: 'right' }}>maatstaf</th>
            <th style={{ textAlign: 'right' }}>btw</th>
            <th style={{ textAlign: 'right' }}>incl.</th>
          </tr>
        </thead>
        <tbody>
          {d.perBtwTarief.map((b) => (
            <tr key={b.percentage}>
              <td>BTW {b.percentage}%</td>
              <td style={{ textAlign: 'right' }}>{euro(b.maatstaf)}</td>
              <td style={{ textAlign: 'right' }}>{euro(b.btw)}</td>
              <td style={{ textAlign: 'right' }}>{euro(b.maatstaf + b.btw)}</td>
            </tr>
          ))}
          {d.perBtwTarief.length === 0 && <tr><td colSpan={4} style={{ color: '#999' }}>—</td></tr>}
          <tr style={{ fontWeight: 700, borderTop: '1px solid #999' }}>
            <td>Totaal</td>
            <td style={{ textAlign: 'right' }}>{euro(d.totaalExcl)}</td>
            <td style={{ textAlign: 'right' }}>{euro(d.totaalBtw)}</td>
            <td style={{ textAlign: 'right' }}>{euro(d.totaalExcl + d.totaalBtw)}</td>
          </tr>
        </tbody>
      </table>

      {d.perCategorie.length > 0 && (
        <>
          <hr />
          <div style={{ fontWeight: 600, fontSize: 13 }}>Per categorie</div>
          {d.perCategorie.map((c) => (
            <div key={c.categorie} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
              <span>{c.categorie}</span><span>{euro(c.omzetIncl)}</span>
            </div>
          ))}
        </>
      )}

      <div style={{ fontSize: 12, color: '#555', marginTop: 6 }}>
        {Object.entries(d.perBetaalwijze).map(([k, v]) => (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{betaalNaam(k)}</span><span>{euro(v)}</span></div>
        ))}
      </div>

      {/* Betaalwijze achteraf gecorrigeerd (vóór deze dag naar Scrada ging): de bedragen hierboven zijn al bijgewerkt. */}
      {rapport.correcties && rapport.correcties.length > 0 && (
        <div style={{ fontSize: 11, color: '#555', marginTop: 6, borderTop: '1px dashed #ccc', paddingTop: 6 }}>
          <div style={{ fontWeight: 700 }}>Betaalwijze achteraf gecorrigeerd</div>
          {rapport.correcties.map((c, i) => {
            const delen = (l: { betaalwijze: string; bedrag: number }[]) => l.map((b) => (l.length > 1 ? `${betaalNaam(b.betaalwijze)} ${euro(b.bedrag)}` : betaalNaam(b.betaalwijze))).join(' + ');
            return (
              <div key={i}>
                Ticket van {new Date(c.ticketOp).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' })} ({euro(c.bedrag)}): {delen(c.van)} → {delen(c.naar)}
                <span style={{ color: '#777' }}> · {new Date(c.op).toLocaleString('nl-BE', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}{c.door ? `, ${c.door}` : ''}</span>
                {c.afwijking && c.afwijking.length > 0 && <div>Let op: deze dag telt niet hetzelfde als haar verkopen: {afwijkingTekst(c.afwijking)}.</div>}
              </div>
            );
          })}
        </div>
      )}

      {rapport.eigenGebruik && rapport.eigenGebruik.aantal > 0 && (
        <div style={{ fontSize: 12, color: '#555', marginTop: 6, borderTop: '1px dashed #ccc', paddingTop: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontStyle: 'italic' }}>
            <span>Eigen rekening ({rapport.eigenGebruik.aantal}) — niet in de omzet</span>
            <span>{euro(rapport.eigenGebruik.incl)}</span>
          </div>
        </div>
      )}

      {rapport.bedrijvenOpFactuur && rapport.bedrijvenOpFactuur.aantal > 0 && (
        <div style={{ fontSize: 12, color: '#555', marginTop: 6, border: '1px dashed #999', padding: 6 }}>
          <div style={{ fontWeight: 700 }}>NIET IN DE TOTALEN — ter info</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontStyle: 'italic' }}>
            <span>Op rekening bedrijven ({rapport.bedrijvenOpFactuur.aantal}) — telt mee op de dag van de factuur</span>
            <span>({euro(rapport.bedrijvenOpFactuur.incl)})</span>
          </div>
          {rapport.bedrijvenOpFactuur.perBedrijf.map((b) => (
            <div key={b.naam} style={{ display: 'flex', justifyContent: 'space-between', paddingLeft: 10 }}><span>{b.naam}</span><span>({euro(b.incl)})</span></div>
          ))}
        </div>
      )}

      {/* Bedrijfsfacturen die op deze dag gemaakt werden: tellen mee in het dagtotaal,
          niet in het dagontvangstenboek (de factuur zelf staat in het verkoopdagboek). */}
      {rapport.facturen.length > 0 && (
        <>
          <hr />
          <div style={{ fontWeight: 600, fontSize: 13 }}>Facturen bedrijven ({rapport.facturen.length})</div>
          {rapport.facturen.map((f) => (
            <div key={`${f.ref}|${f.klant}`} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, gap: 8 }}>
              <span>{f.ref} · {f.klant}</span><span style={{ whiteSpace: 'nowrap' }}>{euro(f.incl)}</span>
            </div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#555' }}>
            <span>waarvan BTW</span><span>{euro(rapport.facturenTotaal.btw)}</span>
          </div>
        </>
      )}

      <hr />
      {rapport.facturen.length > 0 && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}><span>Dagontvangsten</span><span>{euro(d.totaalIncl)}</span></div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}><span>Facturen bedrijven</span><span>{euro(rapport.facturenTotaal.incl)}</span></div>
        </>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: 15 }}>
        <span>TOTAAL</span><span>{euro(rapport.facturen.length > 0 ? rapport.algemeenTotaalIncl : d.totaalIncl)}</span>
      </div>
      {rapport.maandtotaal && (
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginTop: 6, paddingTop: 6, borderTop: '1px dashed #999' }}>
          <span>Maandtotaal {maandNaam(rapport.maandtotaal.maand)} <span style={{ color: '#777' }}>({rapport.maandtotaal.dagen} dag{rapport.maandtotaal.dagen === 1 ? '' : 'en'}, t.e.m. deze dag)</span></span>
          <span style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{euro(rapport.maandtotaal.totaal)}</span>
        </div>
      )}
      <div style={{ fontSize: 11, color: '#777', marginTop: 8, textAlign: 'center' }}>
        {afgesloten ? 'Onwijzigbaar bewaard — bewaarplicht 7 jaar.' : 'Voorbeeld — nog niet afgesloten.'}
      </div>
    </div>
  );
}

const inp: CSSProperties = { width: '100%', padding: 8, fontSize: 14, boxSizing: 'border-box', border: '1px solid #cbd5e1', borderRadius: 6, marginBottom: 8 };
const btnGroen: CSSProperties = { padding: 12, border: 'none', borderRadius: 8, color: '#fff', cursor: 'pointer', fontWeight: 700, fontSize: 15 };
const btnGrijs: CSSProperties = { padding: '9px 12px', border: '1px solid #cbd5e1', borderRadius: 6, background: '#fff', cursor: 'pointer' };
const btnMini: CSSProperties = { padding: '3px 8px', border: '1px solid #cbd5e1', borderRadius: 5, background: '#fff', cursor: 'pointer', fontSize: 12 };
