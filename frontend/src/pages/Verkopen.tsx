import { useEffect, useState, type CSSProperties } from 'react';
import {
  getVerkopen, getTicket, annuleerVerkoop, wijzigVerkoopBetaalwijze, verwijderVerkoop,
  type VerkoopKort, type Ticket, type BetaalwijzeDag,
} from '../api/client';
import { afwijkingTekst, betaalNaam } from '../betaalNaam';
import { useVerwijderSneltoets } from '../verwijderSneltoets';
import { TicketWeergave } from './Kassa';
import { Betaald, BetaalwijzeKeuze, delenTekst, echteWijze, type Deel } from './kassa/BetaalwijzeKeuze';

const euro = (n: number) => '€ ' + n.toFixed(2);
const vandaag = () => new Date().toISOString().slice(0, 10);

// Terugvinden van eerdere verkopen: ticket herafdrukken, en (voor beheerders)
// een verkoop annuleren of de betaalwijze corrigeren.
export function Verkopen() {
  const [datum, setDatum] = useState(vandaag());
  const [lijst, setLijst] = useState<VerkoopKort[]>([]);
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [fout, setFout] = useState('');
  const [betaalRij, setBetaalRij] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [melding, setMelding] = useState<{ tekst: string; let: boolean } | null>(null); // na een correctie: wat er met de dagafsluiting gebeurde
  // Enkel een ingelogde beheerder mag verkopen verwijderen: de knop verschijnt na D, +, Enter.
  const { isBeheerder, toonVerwijder } = useVerwijderSneltoets();

  async function laad() {
    setFout('');
    try { setLijst(await getVerkopen(datum || undefined)); }
    catch (e) { setFout(e instanceof Error ? e.message : 'Laden mislukt'); }
  }
  useEffect(() => { setMelding(null); laad(); }, [datum]);

  async function herafdruk(id: string) {
    setFout('');
    try { setTicket(await getTicket(id)); }
    catch (e) { setFout(e instanceof Error ? e.message : 'Ticket ophalen mislukt'); }
  }

  async function annuleer(v: VerkoopKort) {
    if (!window.confirm(`Verkoop van ${euro(v.totaal)} annuleren?\n\nDe verkoop telt dan niet meer mee in de dagafsluiting en de voorraad wordt teruggeboekt.`)) return;
    const reden = window.prompt('Reden van de annulatie (optioneel):', '') ?? undefined;
    setBezig(true); setFout('');
    try { await annuleerVerkoop(v.id, reden || undefined); await laad(); }
    catch (e) { setFout(e instanceof Error ? e.message : 'Annuleren mislukt'); }
    finally { setBezig(false); }
  }

  // Verkoop definitief verwijderen (harde delete). Enkel de beheerder, met wachtwoord.
  async function verwijder(v: VerkoopKort) {
    const waarschuwing = v.afgesloten
      ? '\n\n⚠ Deze verkoop zit in een AFGESLOTEN dagafsluiting (reeds officieel geregistreerd). Het bewaarde dagafsluitingsrapport blijft ongewijzigd, maar de verkoop zelf verdwijnt.'
      : '';
    if (!window.confirm(
      `Verkoop van ${euro(v.totaal)} DEFINITIEF verwijderen?\n\n` +
      'Dit kan niet ongedaan gemaakt worden.' + waarschuwing + '\n\n' +
      'Heb je deze wijziging ook in Scrada doorgevoerd? Klik OK om te bevestigen.',
    )) return;
    setBezig(true); setFout('');
    try { await verwijderVerkoop(v.id); await laad(); }
    catch (e) { setFout(e instanceof Error ? e.message : 'Verwijderen mislukt'); }
    finally { setBezig(false); }
  }

  async function zetBetaalwijze(v: VerkoopKort, delen: Deel[]) {
    const nu = v.betalingen ?? [];
    if (delen.length === 1 && nu.length < 2 && delen[0].betaalwijze === echteWijze(v)) { setBetaalRij(null); return; }
    const eigen = delen[0].betaalwijze === 'EIGEN_REKENING' || echteWijze(v) === 'EIGEN_REKENING';
    const waarschuwing = !v.afgesloten ? ''
      : eigen ? '\n\n⚠ Deze verkoop zit in een AFGESLOTEN dagafsluiting. Met eigen rekening verandert de omzet van die dag: de dagafsluiting past zich daar niet aan. Pas het zelf aan in Scrada.'
        : '\n\n⚠ Deze verkoop zit in een AFGESLOTEN dagafsluiting. Staat die dag nog niet in Scrada, dan past de kassa de dagafsluiting mee aan. Staat ze er al in, pas het dan ook in Scrada aan.';
    const factuur = v.factuur?.inScrada ? '\n\nDe factuur van dit ticket staat al in Scrada: pas ze daar ook aan.' : '';
    if (!window.confirm(`Betaalwijze wijzigen naar "${delenTekst(delen)}".${waarschuwing}${factuur}\n\nKlik OK om te bevestigen.`)) { setBetaalRij(null); return; }
    const wachtwoord = window.prompt('Beheerderswachtwoord om de wijziging te bevestigen:');
    if (!wachtwoord) { setBetaalRij(null); return; }
    setBezig(true); setFout(''); setMelding(null);
    try {
      const r = await wijzigVerkoopBetaalwijze(v.id, delen[0].betaalwijze, wachtwoord, delen.length > 1 ? delen : undefined);
      setMelding(dagMelding(delenTekst(delen), r.dagafsluiting ?? null));
      setBetaalRij(null); await laad();
    }
    catch (e) { setFout(e instanceof Error ? e.message : 'Wijzigen mislukt'); }
    finally { setBezig(false); }
  }

  if (ticket) {
    return <TicketWeergave ticket={ticket} onNieuw={() => setTicket(null)} nieuwLabel="← Terug naar de lijst" />;
  }

  return (
    <div style={{ maxWidth: 920 }}>
      <h2>Verkopen</h2>
      <p style={{ color: '#6b7280', marginTop: 4 }}>
        Vind een eerdere verkoop terug, druk het ticket opnieuw af, annuleer een verkoop of corrigeer de betaalwijze.
        Een verkoop in een afgesloten dagafsluiting (🔒) kan enkel de beheerder nog corrigeren (met wachtwoord). Staat die dag nog niet in Scrada, dan past de kassa de dagafsluiting mee aan; anders pas je het ook in Scrada aan.
      </p>

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', margin: '12px 0' }}>
        <label style={{ fontSize: 13, color: '#6b7280' }}>Dag</label>
        <input type="date" value={datum} onChange={(e) => setDatum(e.target.value)} style={inp} />
        <button onClick={() => setDatum('')} style={btnGrijs}>Alle</button>
        <button onClick={() => setDatum(vandaag())} style={btnGrijs}>Vandaag</button>
      </div>
      {fout && <p style={{ color: 'crimson' }}>{fout}</p>}
      {melding && <p style={{ color: melding.let ? '#b45309' : '#166534', fontWeight: 600 }}>{melding.tekst}</p>}

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '1px solid #ddd', fontSize: 12, color: '#666' }}>
            <th style={{ padding: 6 }}>Tijdstip</th>
            <th style={{ padding: 6 }}>Kanaal</th>
            <th style={{ padding: 6 }}>Betaal</th>
            <th style={{ padding: 6 }}>Verkoper</th>
            <th style={{ padding: 6, textAlign: 'right' }}>Artikels</th>
            <th style={{ padding: 6, textAlign: 'right' }}>Totaal</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {lijst.map((v) => {
            const vergrendeld = v.afgesloten; // in een afgesloten dagafsluiting → niet meer wijzigbaar
            return (
            <tr key={v.id} style={{ borderBottom: '1px solid #f0f0f0', opacity: v.geannuleerd ? 0.5 : 1, background: v.geannuleerd ? '#fef2f2' : undefined }}>
              <td style={{ padding: 6 }}>
                {new Date(v.datum).toLocaleString('nl-BE')}
                {v.geannuleerd && <span style={{ marginLeft: 6, color: '#b91c1c', fontWeight: 700, fontSize: 12 }}>GEANNULEERD</span>}
              </td>
              <td style={{ padding: 6 }}>{v.kanaal === 'WEBSHOP' ? 'Webshop' : 'Kassa'}</td>
              <td style={{ padding: 6 }}>
                {betaalRij === v.id ? (
                  <BetaalwijzeKeuze v={v} bezig={bezig} kies={(delen) => zetBetaalwijze(v, delen)} />
                ) : (
                  <span style={{ textDecoration: v.geannuleerd ? 'line-through' : 'none' }}><Betaald v={v} /></span>
                )}
                {/* Factuur/rekening-status: verschijnt meteen en wordt bijgewerkt zodra de (bundel)factuur bestaat of betaald is. */}
                {(v.opRekening || v.factuur || v.factuurGewenst) && !v.geannuleerd && (() => {
                  const f = v.factuur;
                  const naam = v.klantNaam ? `${v.klantNaam} · ` : '';
                  if (!f) return <div style={{ fontSize: 11, color: '#b45309' }}>{naam}{v.opRekening ? 'nog te factureren' : 'factuur volgt'}</div>;
                  const soort = f.naarScrada ? 'factuur' : 'rekening';
                  const status = f.betaalstatus === 'BETAALD'
                    ? `betaald${f.betaalwijze ? ` (${f.betaalwijze.split('+').map((b) => betaalNaam(b)).join(' + ')})` : ''}`
                    : f.betaald > 0.005 ? `€ ${f.betaald.toFixed(2)} van € ${f.totaal.toFixed(2)} betaald` : 'nog te betalen';
                  return (
                    <div style={{ fontSize: 11, color: f.betaalstatus === 'BETAALD' ? '#166534' : '#b45309' }} title={f.bron === 'MAANDFACTUUR' ? 'Gebundelde maandfactuur/rekening' : 'Factuur voor dit ticket'}>
                      {naam}{soort} <strong>{f.nummer}</strong> · {status}{f.inScrada ? ' · in Scrada' : ''}
                    </div>
                  );
                })()}
              </td>
              <td style={{ padding: 6 }}>{v.verkoper ?? '-'}</td>
              <td style={{ padding: 6, textAlign: 'right' }}>{v.aantalLijnen}</td>
              <td style={{ padding: 6, textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap', textDecoration: v.geannuleerd ? 'line-through' : 'none' }}>{euro(v.totaal)}</td>
              <td style={{ padding: 6, textAlign: 'right', whiteSpace: 'nowrap' }}>
                <button onClick={() => herafdruk(v.id)} style={btnBlauw}>Herafdrukken</button>
                {!v.geannuleerd && v.kanaal !== 'WEBSHOP' && (
                  <>
                    <button onClick={() => setBetaalRij(betaalRij === v.id ? null : v.id)} disabled={bezig} style={btnGrijsMini}>Betaalwijze</button>
                    {vergrendeld
                      ? <span title="Afgesloten dagafsluiting — enkel de beheerder kan de betaalwijze nog corrigeren (met wachtwoord). Staat de dag nog niet in Scrada, dan schuift de dagafsluiting mee." style={{ marginLeft: 6, fontSize: 11, color: '#9ca3af' }}>🔒</span>
                      : <button onClick={() => annuleer(v)} disabled={bezig} style={btnRood}>Annuleren</button>}
                  </>
                )}
                {isBeheerder && toonVerwijder && (
                  <button onClick={() => verwijder(v)} disabled={bezig} title="Verkoop definitief verwijderen (enkel beheerder)" style={btnVerwijder}>Verwijderen</button>
                )}
              </td>
            </tr>
            );
          })}
          {lijst.length === 0 && <tr><td colSpan={7} style={{ padding: 16, color: '#999' }}>Geen verkopen voor deze selectie.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

// Na een correctie van de betaalwijze: wat er met de dagafsluiting van die dag gebeurde. let = er
// moet nog iets gebeuren (de dag staat al in Scrada) of de dagafsluiting bleef bewust zoals ze was.
function dagMelding(nieuw: string, d: BetaalwijzeDag): { tekst: string; let: boolean } {
  const basis = `Betaalwijze aangepast naar ${nieuw}.`;
  if (!d) return { tekst: basis, let: false };
  const dag = new Date(d.boekdatum + 'T12:00:00').toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  // De dag telde al anders dan haar verkopen, bv. omdat er een verkoop van die dag verwijderd is.
  const anders = d.afwijking?.length ? ` Let op: die dag telt niet hetzelfde als haar verkopen (${afwijkingTekst(d.afwijking)}). Kijk dat na voor je ze naar Scrada stuurt.` : '';
  if (d.aangepast) return { tekst: `Betaalwijze aangepast naar ${nieuw}, ook in de dagafsluiting van ${dag}. Die dag staat nog niet in Scrada: verstuur je ze, dan gaat ze met de juiste betaalwijze.${anders}`, let: !!anders };
  if (d.reden === 'ONGEWIJZIGD') return { tekst: `${basis} De dagafsluiting van ${dag} stond al zo.${anders}`, let: !!anders };
  if (d.reden === 'IN_SCRADA') return { tekst: `${basis} De dag ${dag} staat al in Scrada: pas het daar ook aan.`, let: true };
  if (d.reden === 'VOOR_STARTDATUM') return { tekst: `${basis} De dagafsluiting van ${dag} blijft zoals ze was: die dag valt vóór de startdatum van Scrada.`, let: true };
  if (d.reden === 'GEEN_ONTVANGST') return { tekst: `${basis} De dagafsluiting van ${dag} blijft zoals ze was, want met eigen rekening verandert de omzet van die dag. Pas die zelf aan in Scrada.`, let: true };
  if (d.reden === 'BEDRIJF_OP_FACTUUR') return { tekst: `${basis} De dagafsluiting van ${dag} verandert niet: deze aankoop staat op de factuur van het bedrijf, niet in de dagontvangsten.`, let: false };
  return { tekst: basis, let: false };
}

const inp: CSSProperties = { padding: 8, fontSize: 14, boxSizing: 'border-box', border: '1px solid #cbd5e1', borderRadius: 6 };
const btnGrijs: CSSProperties = { padding: '7px 12px', border: '1px solid #cbd5e1', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 13 };
const btnGrijsMini: CSSProperties = { marginLeft: 8, padding: '6px 10px', border: '1px solid #cbd5e1', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 13 };
const btnBlauw: CSSProperties = { padding: '6px 12px', border: 'none', borderRadius: 6, background: '#2563eb', color: '#fff', cursor: 'pointer', fontWeight: 600, fontSize: 13 };
const btnRood: CSSProperties = { marginLeft: 8, padding: '6px 10px', border: '1px solid #b91c1c', borderRadius: 6, background: '#fff', color: '#b91c1c', cursor: 'pointer', fontWeight: 600, fontSize: 13 };
const btnVerwijder: CSSProperties = { marginLeft: 8, padding: '6px 10px', border: 'none', borderRadius: 6, background: '#b91c1c', color: '#fff', cursor: 'pointer', fontWeight: 600, fontSize: 13 };
