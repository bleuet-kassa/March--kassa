import { useCallback, useEffect, useState } from 'react';
import { getTicket, type Ticket as KassaTicketData } from '../../api/client';
import { Innen, KassaTicket } from './Innen';
import { feest, type Artikel, type Bestelling, type Betaling, type BevestigStand, type Extra } from './api';
import {
  aantalTekst, ActieMelding, BetaalLabel, BLAUW, btnBlauw, btnGrijs, btnGroen, btnRood, dagKort, dagLang, drukAf, esc, euro, inhoudHtml, inp, kaart, klantKiest, kop, lab, leesGetal, momentTekst, rij, sleutel, StatusLabel, stil, TicketKiezer, useActie, vandaag, VIA, wachtOpGeld, WIJZEN,
} from './basis';
import { drukKlantenbladen, useKlantenblad } from './Klantenblad';

// Eén bestelling: gegevens, betalingen met saldo, extra's bijverkopen, bevestigen en afhalen.
export function Detail({ id, veranderd, wijzigen, terug, extras }: { id: string; veranderd: (b: Bestelling) => void; wijzigen: (b: Bestelling) => void; terug: () => void; extras: Extra[] }) {
  const [b, setB] = useState<Bestelling | null>(null);
  const [fout, setFout] = useState('');
  const [ticket, setTicket] = useState<{ t: KassaTicketData; nieuw: boolean } | null>(null);
  const actie = useActie();
  const kb = useKlantenblad();
  const neem = useCallback((x: Bestelling) => { setB(x); veranderd(x); }, [veranderd]);
  useEffect(() => {
    let weg = false;
    setB(null); setFout('');
    feest.een(id).then((x) => { if (!weg) setB(x); }).catch((e) => { if (!weg) setFout(e instanceof Error ? e.message : 'Laden mislukt'); });
    return () => { weg = true; };
  }, [id]);

  if (!b) return <div><button type="button" onClick={terug} style={btnGrijs}>← Terug</button><p style={{ color: fout ? '#b91c1c' : '#6b7280' }}>{fout || 'Laden…'}</p></div>;
  if (ticket) return <KassaTicket ticket={ticket.t} nieuw={ticket.nieuw} b={b} terug={() => setTicket(null)} />;
  const open = b.status !== 'GEANNULEERD' && b.status !== 'AFGEHAALD';
  const zetStatus = (status: string) => actie.doe(async (forceer) => { neem(await feest.status(b.id, status, forceer)); });

  return (
    <div>
      <div style={{ ...rij, justifyContent: 'space-between', marginBottom: 12 }}>
        <button type="button" onClick={terug} style={btnGrijs}>← Terug</button>
        <div style={rij}>
          <button type="button" onClick={() => actie.doe(async () => { drukAf(`Bon ${b.nummer}`, bon(b)); })} style={btnGrijs}>Bon afdrukken</button>
          <button type="button" onClick={() => actie.doe(() => drukKlantenbladen([b], kb))} style={btnGrijs}>Klantenblad</button>
          {b.status !== 'GEANNULEERD' && <button type="button" onClick={() => wijzigen(b)} style={btnBlauw}>Wijzigen</button>}
        </div>
      </div>

      <section style={kaart}>
        <div style={{ ...rij, gap: 14 }}>
          <span style={{ fontSize: 34, fontWeight: 800, color: BLAUW }}>{b.nummer}</span>
          <span style={{ fontSize: 20, fontWeight: 700 }}>{b.naam}</span>
          <span style={{ ...rij, gap: 6 }}><BetaalLabel b={b} /><StatusLabel b={b} /></span>
        </div>
        <div style={{ ...rij, gap: 16, marginTop: 8, fontSize: 15 }}>
          <span>{b.afhaalDag ? <>Afhalen: <b>{dagLang(b.afhaalDag)}{b.afhaalTijd ? ` om ${b.afhaalTijd}` : ', nog geen uur'}</b></> : <b style={{ color: '#b91c1c' }}>Nog geen afhaaldag</b>}</span>
          {b.personen && <span>{b.personen} {b.personen === 1 ? 'persoon' : 'personen'}</span>}
          {b.telefoon && <a href={`tel:${b.telefoon.replace(/[^\d+]/g, '')}`} style={{ color: BLAUW }}>{b.telefoon}</a>}
          {b.email && <a href={`mailto:${b.email}`} style={{ color: BLAUW, overflowWrap: 'anywhere' }}>{b.email}</a>}
        </div>
        {b.allergieen && <div style={{ marginTop: 10, background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 8, padding: '8px 12px' }}><b>Allergieën:</b> {b.allergieen}</div>}
        {b.opmerking && <div style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}><b>Opmerking:</b> {b.opmerking}</div>}
        {b.origineel && <details style={{ marginTop: 8 }}><summary style={{ cursor: 'pointer', color: BLAUW }}>Bericht van de klant</summary><div style={{ whiteSpace: 'pre-wrap', background: '#f8fafc', borderRadius: 8, padding: 10, marginTop: 6, overflowWrap: 'anywhere' }}>{b.origineel}</div></details>}
        <ActieMelding actie={actie} />
        <div style={{ ...rij, marginTop: 12 }}>
          {open && b.status !== 'KLAAR' && <button type="button" disabled={actie.bezig} onClick={() => void zetStatus('KLAAR')} style={btnGrijs}>Klaargezet</button>}
          {open && <button type="button" disabled={actie.bezig} onClick={() => void zetStatus('AFGEHAALD')} style={btnGroen}>Afgehaald</button>}
          {!open && <button type="button" disabled={actie.bezig} onClick={() => void zetStatus('HEROPEN')} style={btnGrijs}>Heropenen</button>}
          {open && <button type="button" disabled={actie.bezig} onClick={() => actie.vraagEerst(`${b.nummer} van ${b.naam} annuleren? De bestelling blijft zichtbaar en je kan ze heropenen.`, async (forceer) => { neem(await feest.status(b.id, 'GEANNULEERD', forceer)); })} style={btnRood}>Annuleren</button>}
        </div>
      </section>

      <section style={kaart}>
        <h3 style={kop}>Bestelling</h3>
        {b.lijnen.map((l) => (
          <div key={l.id} style={{ display: 'flex', gap: 10, justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #f1f5f9' }}>
            <span><b>{aantalTekst(l)}</b> {l.naam}{l.isExtra && <span style={{ ...stil, color: '#166534' }}> · extra</span>}{l.geschat && <span style={{ ...stil, color: '#9a3412' }}> · nog te wegen</span>}</span>
            <span style={{ whiteSpace: 'nowrap' }}>{euro(l.totaal)}</span>
          </div>
        ))}
        <div style={{ textAlign: 'right', fontSize: 18, fontWeight: 700, paddingTop: 10 }}>Totaal {b.geschat ? 'ongeveer ' : ''}{euro(b.totaal)}</div>
      </section>

      {open && <Extras b={b} neem={neem} extras={extras} />}
      <Betalingen b={b} neem={neem} toonTicket={(t, nieuw) => { setTicket({ t, nieuw }); window.scrollTo({ top: 0 }); }} />
      {b.status !== 'GEANNULEERD' && b.status !== 'AFGEHAALD' && <Bevestigen b={b} neem={neem} />}

      <details style={kaart}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Wat gebeurde er met deze bestelling?</summary>
        {b.logboek?.map((l, i) => <div key={i} style={{ padding: '6px 0', borderBottom: '1px solid #f1f5f9', fontSize: 14 }}><span style={stil}>{momentTekst(l.moment)}{l.door ? ` · ${l.door}` : ''}</span><br />{l.tekst}</div>)}
      </details>
    </div>
  );
}

// --- Extra's bijverkopen ---------------------------------------------------------------------------
function Extras({ b, neem, extras }: { b: Bestelling; neem: (b: Bestelling) => void; extras: Extra[] }) {
  const [artikels, setArtikels] = useState<Artikel[]>([]);
  const [zoek, setZoek] = useState('');
  const [gevonden, setGevonden] = useState<Artikel[] | null>(null);
  const actie = useActie();
  useEffect(() => { feest.artikels().then(setArtikels).catch(() => undefined); }, []);
  useEffect(() => {
    const z = zoek.trim();
    if (z.length < 2) { setGevonden(null); return; }
    let weg = false;
    const t = setTimeout(() => { feest.artikels(z).then((a) => { if (!weg) setGevonden(a); }).catch(() => undefined); }, 250);
    return () => { weg = true; clearTimeout(t); };
  }, [zoek]);

  // Eerst wat in de instellingen gekozen is, dan de andere supplementen van het feestmenu.
  const gekozen = extras.filter((e) => e.productId).map((e) => ({ a: artikels.find((x) => x.id === e.productId), pp: e.perPersoon })).filter((x): x is { a: Artikel; pp: boolean } => !!x.a);
  const rest = artikels.filter((a) => /supplement/i.test(a.naam) && !gekozen.some((g) => g.a.id === a.id)).map((a) => ({ a, pp: true }));
  const tegels = gevonden ? gevonden.map((a) => ({ a, pp: false })) : [...gekozen, ...rest];
  const voegToe = (a: Artikel, n: number) => actie.doe(async () => { neem(await feest.extra(b.id, a.id, n)); setZoek(''); return `Toegevoegd: ${aantalTekst({ aantal: n, eenheid: a.eenheid })} ${a.naam}.`; });

  return (
    <section style={kaart}>
      <h3 style={kop}>Extra bijverkopen</h3>
      <input value={zoek} onChange={(e) => setZoek(e.target.value)} placeholder="Zoek een artikel: wijn, brood, kaas, …" aria-label="Artikel zoeken" style={inp} />
      <ActieMelding actie={actie} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 8, marginTop: 10 }}>
        {tegels.map(({ a, pp }) => {
          const n = pp && a.eenheid !== 'KG' && b.personen ? b.personen : 1;
          return (
            <div key={a.id} style={{ border: '1px solid #cbd5e1', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 8 }}>
              <div>{a.naam}<div style={stil}>{euro(a.prijs)}{a.eenheid === 'KG' ? ' per kg' : ''}</div></div>
              <div style={rij}>
                {n > 1 && <button type="button" disabled={actie.bezig} onClick={() => void voegToe(a, n)} style={btnGroen}>+ {n} ({euro(a.prijs * n)})</button>}
                <button type="button" disabled={actie.bezig} onClick={() => void voegToe(a, 1)} style={n > 1 ? btnGrijs : btnGroen}>+ 1{a.eenheid === 'KG' ? ' kg' : ''}</button>
              </div>
            </div>
          );
        })}
      </div>
      {gevonden?.length === 0 && <div style={stil}>Niets gevonden. Een extra zonder artikel voeg je toe via Wijzigen.</div>}
    </section>
  );
}

// --- Voorschot en saldo ------------------------------------------------------------------------------
function Betalingen({ b, neem, toonTicket }: { b: Bestelling; neem: (b: Bestelling) => void; toonTicket: (t: KassaTicketData, nieuw: boolean) => void }) {
  const [toon, setToon] = useState(false);
  const [innen, setInnen] = useState<'SALDO' | Betaling | null>(null); // in de kassa inslaan
  const [bedrag, setBedrag] = useState('');
  const [datum, setDatum] = useState(vandaag());
  const [wijze, setWijze] = useState('BANCONTACT');
  const [inKassa, setInKassa] = useState(true);
  const [terug, setTerug] = useState(false);
  const [sl, setSl] = useState(sleutel());
  const [zoekVoor, setZoekVoor] = useState<Betaling | null>(null);
  const actie = useActie();

  function open(isTerug: boolean) {
    setTerug(isTerug); setBedrag((isTerug ? Math.max(-b.saldo, 0) : Math.max(b.saldo, 0)).toFixed(2).replace('.', ','));
    if (isTerug && wijze === 'MAALTIJDCHEQUE') setWijze('BANCONTACT'); setDatum(vandaag()); setInKassa(true); setSl(sleutel()); setInnen(null); setToon(true); actie.wis();
  }
  const bewaar = () => actie.doe(async (forceer) => {
    const n = leesGetal(bedrag);
    if (!(n > 0)) throw new Error('Geef een bedrag in.');
    neem(await feest.betaal(b.id, { bedrag: terug ? -n : n, datum, wijze, inKassa, sleutel: sl, forceer }));
    setToon(false);
    return terug ? 'Terugbetaling genoteerd.' : 'Betaling genoteerd.';
  });

  return (
    <section style={kaart}>
      <h3 style={kop}>Betaald en saldo</h3>
      {b.betalingen.map((p) => (
        <div key={p.id} style={{ borderBottom: '1px solid #f1f5f9', padding: '8px 0' }}>
          <div style={{ ...rij, justifyContent: 'space-between' }}>
            <span><b>{p.bedrag < 0 ? `Terugbetaald ${euro(-p.bedrag)}` : euro(p.bedrag)}</b> · {dagKort(p.datum)}{p.wijze ? ` · ${WIJZEN.find(([k]) => k === p.wijze)?.[1]}` : ''}{p.door ? ` · ${p.door}` : ''}</span>
            <span style={rij}>
              {!p.verkoopId && p.bedrag > 0 && <button type="button" onClick={() => setZoekVoor(zoekVoor?.id === p.id ? null : p)} style={btnGrijs}>Kassaticket zoeken</button>}
              {p.ticket && p.verkoopId && <button type="button" disabled={actie.bezig} onClick={() => actie.doe(async () => { toonTicket(await getTicket(p.verkoopId as string), false); })} style={btnGrijs}>Ticket</button>}
              {!(p.ticket?.hier && !p.probleem) && <button type="button" disabled={actie.bezig} onClick={() => actie.vraagEerst(`De betaling van ${euro(p.bedrag)} hier wissen? Dat verandert niets in de kassa.`, async () => { neem(await feest.wisBetaling(b.id, p.id)); })} style={btnRood}>Wissen</button>}
            </span>
          </div>
          {p.probleem && <div style={{ color: '#b91c1c', fontSize: 14 }}>{p.probleem}. Deze betaling telt niet mee.</div>}
          <div style={stil}>
            {p.ticket ? `Kassaticket van ${momentTekst(p.ticket.datum)}, ${euro(p.ticket.totaal)}` : p.inKassa ? 'Staat in de kassa, ticket nog niet aangeduid' : <b style={{ color: '#b91c1c' }}>Staat nog niet in de kassa</b>}
          </div>
          {!p.inKassa && !p.probleem && (innen !== 'SALDO' && innen?.id === p.id
            ? <Innen b={b} betaling={p} sluit={() => setInnen(null)} klaar={(x, t) => { setInnen(null); neem(x); toonTicket(t, true); }} />
            : <div style={{ ...rij, marginTop: 6 }}><button type="button" onClick={() => { setToon(false); setInnen(p); }} style={btnGroen}>Nu in de kassa inslaan</button><button type="button" disabled={actie.bezig} onClick={() => actie.doe(async () => { neem(await feest.wijzigBetaling(b.id, p.id, { inKassa: true })); })} style={btnGrijs}>Staat er al in</button></div>)}
          {zoekVoor?.id === p.id && <TicketKiezer bedrag={String(p.bedrag)} sluit={() => setZoekVoor(null)} kies={(t) => void actie.doe(async (forceer) => { neem(await feest.wijzigBetaling(b.id, p.id, { verkoopId: t.id, forceer })); setZoekVoor(null); })} />}
        </div>
      ))}
      <div style={{ ...rij, gap: 18, fontSize: 17, padding: '10px 0' }}>
        <span>Totaal <b>{euro(b.totaal)}</b></span><span>Betaald <b>{euro(b.betaald)}</b></span>
        <span style={{ color: b.saldo > 0 ? '#9a3412' : b.saldo < 0 ? '#b91c1c' : '#166534' }}>{b.saldo < 0 ? <>Terug te betalen <b>{euro(-b.saldo)}</b></> : <>Nog te betalen <b>{euro(b.saldo)}</b></>}</span>
      </div>
      <ActieMelding actie={actie} />
      {innen === 'SALDO' && <Innen key={b.saldo} b={b} sluit={() => setInnen(null)} klaar={(x, t) => { setInnen(null); neem(x); toonTicket(t, true); }} />}
      {!toon && innen !== 'SALDO' && (
        <div style={rij}>
          {b.saldo > 0 && b.status !== 'GEANNULEERD' && <button type="button" onClick={() => { setInnen('SALDO'); actie.wis(); }} style={btnGroen}>Innen in de kassa</button>}
          {b.saldo < 0 && <button type="button" onClick={() => { setInnen('SALDO'); actie.wis(); }} style={btnGroen}>{euro(-b.saldo)} terugbetalen via de kassa</button>}
          {b.saldo > 0 && <button type="button" onClick={() => open(false)} style={btnGrijs}>Staat al in de kassa: noteren</button>}
          {b.betaald > 0 && <button type="button" onClick={() => open(true)} style={btnGrijs}>Terugbetaling noteren</button>}
        </div>
      )}
      {toon && (
        <div style={{ background: '#f8fafc', borderRadius: 8, padding: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
            <label style={lab}>{terug ? 'Terugbetaald bedrag' : 'Betaald bedrag'}<input inputMode="decimal" value={bedrag} onChange={(e) => setBedrag(e.target.value)} style={inp} /></label>
            <label style={lab}>Datum<input type="date" value={datum} max={vandaag()} onChange={(e) => setDatum(e.target.value)} style={inp} /></label>
            <label style={lab}>Hoe<select value={wijze} onChange={(e) => setWijze(e.target.value)} style={inp}>{WIJZEN.filter(([k]) => !terug || k !== 'MAALTIJDCHEQUE').map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '10px 0', fontSize: 15 }}><input type="checkbox" checked={inKassa} onChange={(e) => setInKassa(e.target.checked)} />Dit staat al in de kassa</label>
          <p style={{ ...stil, margin: '0 0 10px' }}>{inKassa ? 'Hiermee noteer je enkel een betaling die al met een kassaticket ingeslagen is. Er komt niets bij in de kassa.' : 'De betaling wordt genoteerd. Daarna sla je ze hier in met de knop Nu in de kassa inslaan.'}</p>
          <div style={rij}><button type="button" disabled={actie.bezig} onClick={() => void bewaar()} style={btnGroen}>{actie.bezig ? 'Bewaren…' : 'Bewaar'}</button><button type="button" onClick={() => setToon(false)} style={btnGrijs}>Sluiten</button></div>
        </div>
      )}
    </section>
  );
}

// --- Bevestiging -------------------------------------------------------------------------------------
function Bevestigen({ b, neem }: { b: Bestelling; neem: (b: Bestelling) => void }) {
  const [data, setData] = useState<BevestigStand | null>(null);
  const [toon, setToon] = useState(false);
  const [viaVraag, setViaVraag] = useState<string | null>(null);
  const [testAdres, setTestAdres] = useState('');
  const actie = useActie();
  const { setFout } = actie;
  // Na elke wijziging (ook een betaling of een extra) klopt het voorbeeld weer.
  const stand = `${b.versie}|${b.betaald}|${b.totaal}|${b.bevestigdOp}|${b.keuzeGevraagdOp}|${b.betaalVraag}`;
  useEffect(() => {
    let weg = false;
    feest.bevestiging(b.id).then((d) => { if (!weg) setData(d); }).catch((e) => { if (!weg) setFout(e instanceof Error ? e.message : 'Laden mislukt'); });
    return () => { weg = true; };
  }, [b.id, stand, setFout]);
  const v = data?.bevestiging;
  const keuze = data?.keuze; // nog geen uur: het bericht vraagt de klant om zelf te kiezen
  const open = (via: string, url: string) => { if (url.startsWith('http')) window.open(url, '_blank', 'noopener'); else window.location.href = url; setViaVraag(via); };

  return (
    <section style={kaart}>
      <h3 style={kop}>{keuze ? 'De klant laten kiezen' : 'Bevestiging naar de klant'}</h3>
      <div style={{ marginBottom: 8 }}>
        {klantKiest(b) ? <>De klant kreeg de link via {VIA[b.keuzeGevraagdVia ?? ''] ?? '?'} op {momentTekst(b.keuzeGevraagdOp as string)} en koos nog niet.</> : keuze ? null : b.bevestigdVia === 'KLANT' && b.bevestigdOp && !b.bevestigingVerouderd ? <>De klant koos dit moment zelf op {momentTekst(b.bevestigdOp)}.</> : b.bevestigdOp ? <>Bevestigd via {VIA[b.bevestigdVia ?? ''] ?? '?'} op {momentTekst(b.bevestigdOp)}.{b.bevestigingVerouderd && <b style={{ color: '#9a3412' }}> De bestelling is daarna gewijzigd: stuur een nieuwe bevestiging.</b>}</> : 'Nog niet bevestigd.'}
        {b.mailFout && <div style={{ color: '#b91c1c' }}>De laatste mail is niet vertrokken: {b.mailFout}</div>}
      </div>
      {keuze && <p style={{ margin: '0 0 10px' }}>Er is nog geen uur. De klant krijgt een persoonlijke link en ziet enkel de vrije uren, {keuze.vasteDag ? `op ${dagLang(keuze.van)}` : `op alle open dagen van ${dagKort(keuze.van)} tot ${dagKort(keuze.tot)}. Ligt de dag al vast, vul die dan eerst in bij Wijzigen`}.</p>}
      {data?.problemen.map((p) => <div key={p} style={{ color: '#9a3412' }}>{p}</div>)}
      {data && b.saldo > 0 && (
        <div style={{ margin: '0 0 10px' }}>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 15 }}><input type="checkbox" checked={b.betaalVraag} disabled={actie.bezig || (!b.betaalVraag && !data.betaal.kan)} onChange={(e) => { const aan = e.target.checked; void actie.doe(async () => { neem(await feest.betaalvraag(b.id, aan)); }); }} />Betaalverzoek van {euro(b.saldo)} in het bericht (overschrijving met QR-code)</label>
          {data.betaal.reden && <div style={{ ...stil, color: b.betaalVraag ? '#9a3412' : '#6b7280' }}>{b.betaalVraag ? 'Komt er nu niet in. ' : ''}{data.betaal.reden}</div>}
          {b.betaalGevraagdOp && <div style={stil}>De klant kreeg het betaalverzoek op {momentTekst(b.betaalGevraagdOp)}. Is het geld er, kies dan hierboven Innen in de kassa en Overschrijving.</div>}
        </div>
      )}
      <ActieMelding actie={actie} />
      {v && (
        <>
          <div style={rij}>
            {b.email && data?.mailAan && <button type="button" disabled={actie.bezig} onClick={() => actie.doe(async () => { neem(await feest.mail(b.id)); return 'De mail is verstuurd.'; })} style={btnGroen}>{actie.bezig ? 'Versturen…' : (keuze ? b.keuzeGevraagdOp : b.bevestigdOp) ? 'Mail opnieuw sturen' : 'Stuur de mail'}</button>}
            {b.email && !data?.mailAan && v.mailto && <button type="button" onClick={() => open('MAILPROGRAMMA', v.mailto as string)} style={btnGroen}>Openen in mijn mailprogramma</button>}
            {v.whatsapp && <button type="button" onClick={() => open('WHATSAPP', v.whatsapp as string)} style={btnGrijs}>WhatsApp</button>}
            {v.sms && <button type="button" onClick={() => open('SMS', v.sms as string)} style={btnGrijs}>Sms</button>}
            {!keuze && <button type="button" onClick={() => actie.doe(async () => { drukAf(`Bevestiging ${b.nummer}`, v.html); setViaVraag('PAPIER'); })} style={btnGrijs}>Afdrukken</button>}
            {!keuze && <button type="button" onClick={() => setViaVraag('TELEFOON')} style={btnGrijs}>Via telefoon bevestigd</button>}
            <button type="button" onClick={() => setToon(!toon)} style={btnGrijs}>{toon ? 'Voorbeeld verbergen' : 'Voorbeeld bekijken'}</button>
          </div>
          {b.email && data && !data.mailAan && <p style={{ ...stil, margin: '8px 0 0' }}>De kassa kan nog niet zelf mailen: een beheerder stelt de mailbox in bij Instellingen. Intussen opent deze knop je eigen mailprogramma met de tekst al ingevuld.</p>}
          {viaVraag && (
            <div style={{ background: '#fff7ed', border: '1px solid #fdba74', borderRadius: 8, padding: '10px 12px', marginTop: 10 }}>
              <div style={{ marginBottom: 8 }}>{viaVraag === 'TELEFOON' ? 'Heb je de klant dag, uur en ordernummer doorgegeven?' : viaVraag === 'PAPIER' ? 'Heb je de bevestiging aan de klant gegeven?' : 'Heb je het bericht verstuurd?'}</div>
              <div style={rij}>
                <button type="button" disabled={actie.bezig} onClick={() => actie.doe(async () => { neem(await feest.bevestigd(b.id, viaVraag, !!keuze)); setViaVraag(null); return keuze ? 'Aangeduid als verstuurd.' : 'Aangeduid als bevestigd.'; })} style={btnBlauw}>{keuze ? 'Ja, verstuurd' : 'Ja, bevestigd'}</button>
                <button type="button" onClick={() => setViaVraag(null)} style={btnGrijs}>Nog niet</button>
              </div>
            </div>
          )}
          {toon && (
            <div style={{ marginTop: 12 }}>
              <div style={stil}>Onderwerp: {v.onderwerp}</div>
              <iframe title="Voorbeeld van de bevestiging" sandbox="" srcDoc={`<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:12px">${v.html}</body>`} style={{ width: '100%', height: 620, border: '1px solid #cbd5e1', borderRadius: 8, marginTop: 6, background: '#fff' }} />
              {data?.mailAan && (
                <div style={{ ...rij, marginTop: 8 }}>
                  <input type="email" value={testAdres} onChange={(e) => setTestAdres(e.target.value)} placeholder="Eigen mailadres" aria-label="Eigen mailadres voor een testmail" style={{ ...inp, width: 240 }} />
                  <button type="button" disabled={actie.bezig || !testAdres} onClick={() => actie.doe(async () => { await feest.testMail(b.id, testAdres); return `Testmail verstuurd naar ${testAdres}.`; })} style={btnGrijs}>Testmail naar mezelf</button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

// Bon om bij de bestelling te leggen (ook aan de doos). Onder een feestartikel staat wat er in de
// verpakking zit: de omschrijving van het artikel (Beheer), zonder de prijsregels.
// Wat nog te betalen is, staat ook bovenaan naast het nummer: loopt de bon over naar een tweede blad,
// dan staat het toch op het blad dat aan de doos hangt.
export function bon(b: Bestelling): string {
  const betaal = b.saldo > 0 ? `NOG TE BETALEN ${euro(b.saldo)}` : 'BETAALD';
  return `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px"><span style="font-size:54px;font-weight:bold">${esc(b.nummer)}</span><b style="font-size:22px;text-align:right">${betaal}</b></div><h1>${esc(b.naam)}</h1>
    <p style="font-size:17px"><b>${b.afhaalDag ? esc(dagLang(b.afhaalDag)) : 'geen dag'}${b.afhaalTijd ? ` om ${esc(b.afhaalTijd)}` : ''}</b>${b.personen ? ` · ${b.personen} personen` : ''}${b.telefoon ? ` · ${esc(b.telefoon)}` : ''}</p>
    ${b.allergieen ? `<p class="w" style="font-size:16px">Allergieën: ${esc(b.allergieen)}</p>` : ''}${b.opmerking ? `<p>Opmerking: ${esc(b.opmerking)}</p>` : ''}
    <table>${b.lijnen.map((l) => `<tr><td class="n">${esc(aantalTekst(l))}</td><td style="font-size:15px">${esc(l.naam)}${l.isExtra ? ' <b>(extra)</b>' : ''}${inhoudHtml(l.productId ? b.inhoud?.[l.productId] : undefined)}</td><td class="r">${euro(l.totaal)}</td></tr>`).join('')}</table>
    <p style="font-size:17px">Totaal ${euro(b.totaal)} · betaald ${euro(b.betaald)} · <b>${betaal}</b>${wachtOpGeld(b) ? '<br>Overschrijving gevraagd: kijk eerst op de rekening.' : ''}</p>`;
}
