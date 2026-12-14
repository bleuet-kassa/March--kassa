import { useEffect, useState } from 'react';
import { feest, type Artikel, type Dag, type Extra, type Instellingen } from './api';
import { MailInstellen } from './MailInstellen';
import { ActieMelding, BLAUW, btnGrijs, btnGroen, btnRood, dagLang, euro, inp, kaart, kop, lab, rij, sleutel, stil, useActie, useDagen, vandaag } from './basis';

// Instellingen: winkelgegevens op de bevestiging, voorstellen "Heb je al gedacht aan…" en afhaaldagen.
const SLOTS = [10, 15, 20, 30, 60];
// Het rekeningnummer in groepjes van vier: zo is het makkelijk na te kijken.
const leesbaar = (i: Instellingen): Instellingen => ({ ...i, iban: i.iban.replace(/(.{4})(?=.)/g, '$1 ') });

export function Instellen({ isAdmin, bewaard, mailGewijzigd }: { isAdmin: boolean; bewaard: (i: Instellingen) => void; mailGewijzigd: () => void }) {
  const [i, setI] = useState<Instellingen | null>(null);
  const [artikels, setArtikels] = useState<Artikel[]>([]);
  const actie = useActie();
  const { setFout } = actie;
  useEffect(() => {
    feest.instellingen().then((x) => setI(leesbaar(x))).catch((e) => setFout(e instanceof Error ? e.message : 'Laden mislukt'));
    feest.artikels().then(setArtikels).catch(() => undefined);
  }, [setFout]);
  if (!i) return <><ActieMelding actie={actie} /><p style={stil}>Laden…</p></>;
  const zet = (d: Partial<Instellingen>) => setI({ ...i, ...d });
  const zetExtra = (id: string, d: Partial<Extra>) => zet({ extras: i.extras.map((e) => (e.id === id ? { ...e, ...d } : e)) });
  const schuif = (n: number) => { const x = [...i.extras]; [x[n - 1], x[n]] = [x[n], x[n - 1]]; zet({ extras: x }); };

  return (
    <div>
      {!isAdmin && <p style={{ ...stil, fontSize: 15 }}>Enkel een beheerder kan deze instellingen wijzigen.</p>}
      {isAdmin && <MailInstellen gewijzigd={mailGewijzigd} />}
      <fieldset disabled={!isAdmin} style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}>
        <section style={kaart}>
          <h3 style={kop}>Gegevens op de bevestiging</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
            <label style={lab}>Naam<input value={i.naam} onChange={(e) => zet({ naam: e.target.value })} style={inp} /></label>
            <label style={lab}>Waar afhalen<input value={i.plaats} onChange={(e) => zet({ plaats: e.target.value })} style={inp} /></label>
            <label style={lab}>Adres<input value={i.adres} onChange={(e) => zet({ adres: e.target.value })} style={inp} /></label>
            <label style={lab}>Telefoon<input value={i.telefoon} onChange={(e) => zet({ telefoon: e.target.value })} style={inp} /></label>
            <label style={lab}>Mailadres waar antwoorden toekomen<input value={i.email} onChange={(e) => zet({ email: e.target.value })} style={inp} /></label>
          </div>
        </section>

        <section style={kaart}>
          <h3 style={kop}>Betaalverzoek</h3>
          <p style={{ ...stil, marginTop: 0 }}>Per bestelling kies je of de klant de vraag krijgt om het saldo over te schrijven, met een QR-code. Klanten betalen naar dit nummer, dus kijk het goed na.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
            <label style={lab}>Rekeningnummer (IBAN)<input value={i.iban} onChange={(e) => zet({ iban: e.target.value })} placeholder="BE.. .... .... ...." autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} maxLength={42} style={inp} /></label>
            <label style={lab}>Op naam van<input value={i.houder} onChange={(e) => zet({ houder: e.target.value })} maxLength={70} style={inp} /></label>
          </div>
          <p style={{ ...stil, marginBottom: 0 }}>Neem de naam precies over zoals ze bij je bank staat. De bank van de klant vergelijkt naam en nummer, en waarschuwt als ze verschillen.</p>
        </section>

        <section style={kaart}>
          <h3 style={kop}>Tijdslots</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
            <label style={lab}>Duur van een tijdslot<select value={i.slotMinuten} onChange={(e) => zet({ slotMinuten: Number(e.target.value) })} style={inp}>{SLOTS.map((s) => <option key={s} value={s}>{s} minuten</option>)}</select></label>
            <label style={lab}>Bestellingen per tijdslot<input type="number" min={1} max={200} value={i.maxPerSlot} onChange={(e) => zet({ maxPerSlot: Number(e.target.value) })} style={inp} /></label>
            <label style={lab}>Wijzigen kan tot (dagen voor het afhalen)<input type="number" min={0} max={30} value={i.wijzigDagen} onChange={(e) => zet({ wijzigDagen: Number(e.target.value) })} style={inp} /></label>
          </div>
        </section>

        <section style={kaart}>
          <h3 style={kop}>Heb je al gedacht aan…?</h3>
          <p style={{ ...stil, marginTop: 0 }}>De bevestiging toont de eerste vier aangevinkte voorstellen die de klant nog niet besteld heeft. Met een artikel erbij staat ook de prijs in de mail.</p>
          {i.extras.map((e, n) => (
            <div key={e.id} style={{ borderTop: '1px solid #e5e7eb', padding: '10px 0' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                <label style={lab}>Heb je al gedacht aan…<input value={e.titel} onChange={(x) => zetExtra(e.id, { titel: x.target.value })} style={inp} maxLength={120} /></label>
                <ArtikelKeuze waarde={e.productId} artikels={artikels} kies={(a) => { if (a) setArtikels((v) => (v.some((x) => x.id === a.id) ? v : [...v, a])); zetExtra(e.id, { productId: a?.id ?? null }); }} />
                <label style={lab}>Niet tonen als de klant dit al heeft (woord)<input value={e.trefwoord ?? ''} onChange={(x) => zetExtra(e.id, { trefwoord: x.target.value })} style={inp} maxLength={40} /></label>
              </div>
              <div style={{ ...rij, gap: 14, marginTop: 8 }}>
                <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={e.inMail} onChange={(x) => zetExtra(e.id, { inMail: x.target.checked })} />In de bevestiging</label>
                <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={e.perPersoon} onChange={(x) => zetExtra(e.id, { perPersoon: x.target.checked })} />Prijs per persoon</label>
                {n > 0 && <button type="button" onClick={() => schuif(n)} style={btnGrijs}>Hoger</button>}
                <button type="button" onClick={() => zet({ extras: i.extras.filter((x) => x.id !== e.id) })} style={btnRood}>Verwijderen</button>
              </div>
            </div>
          ))}
          <button type="button" onClick={() => zet({ extras: [...i.extras, { id: sleutel(), productId: null, titel: '', perPersoon: false, groep: 'ANDERE', inMail: true, trefwoord: '' }] })} style={{ ...btnGrijs, marginTop: 8 }}>+ Voorstel toevoegen</button>
        </section>

        <ActieMelding actie={actie} />
        <button type="button" disabled={actie.bezig} onClick={() => actie.doe(async () => { const r = await feest.zetInstellingen(i); setI(leesbaar(r)); bewaard(r); return 'Instellingen bewaard.'; })} style={btnGroen}>{actie.bezig ? 'Bewaren…' : 'Bewaar instellingen'}</button>
      </fieldset>
      <Afhaaldagen isAdmin={isAdmin} />
    </div>
  );
}

function ArtikelKeuze({ waarde, artikels, kies }: { waarde: string | null; artikels: Artikel[]; kies: (a: Artikel | null) => void }) {
  const [zoek, setZoek] = useState('');
  const [uit, setUit] = useState<Artikel[]>([]);
  useEffect(() => {
    const z = zoek.trim();
    if (z.length < 2) { setUit([]); return; }
    let weg = false;
    const t = setTimeout(() => { feest.artikels(z).then((a) => { if (!weg) setUit(a.slice(0, 12)); }).catch(() => undefined); }, 250);
    return () => { weg = true; clearTimeout(t); };
  }, [zoek]);
  const a = artikels.find((x) => x.id === waarde);
  if (waarde) return <div style={lab}>Artikel uit de kassa<div style={{ ...rij, color: '#111827', fontSize: 15 }}><span>{a ? `${a.naam} (${euro(a.prijs)})` : 'Dit artikel is niet meer actief'}</span><button type="button" onClick={() => kies(null)} style={btnGrijs}>Loskoppelen</button></div></div>;
  return (
    <div style={lab}>
      <label style={lab}>Artikel uit de kassa (niet verplicht)<input value={zoek} onChange={(e) => setZoek(e.target.value)} placeholder="Zoek op naam" style={inp} /></label>
      {uit.map((x) => <button type="button" key={x.id} onClick={() => { kies(x); setZoek(''); }} style={{ ...btnGrijs, justifyContent: 'flex-start', textAlign: 'left' }}>{x.naam} ({euro(x.prijs)})</button>)}
    </div>
  );
}

// --- Afhaaldagen: volgt de openingsuren, per dag aan te passen --------------------------------------------
function Afhaaldagen({ isAdmin }: { isAdmin: boolean }) {
  const [teller, setTeller] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const dagen = useDagen(vandaag(), 28, teller);
  return (
    <section style={{ ...kaart, marginTop: 16 }}>
      <h3 style={kop}>Afhaaldagen</h3>
      <p style={{ ...stil, marginTop: 0 }}>Standaard volgen deze dagen de openingsuren van de winkel. Pas een dag aan voor feestdagen of andere uren.</p>
      {dagen.map((d) => (
        <div key={d.iso} style={{ borderTop: '1px solid #f1f5f9', padding: '8px 0' }}>
          <div style={{ ...rij, justifyContent: 'space-between' }}>
            <span><b style={{ color: d.open ? '#111827' : '#9ca3af' }}>{dagLang(d.iso)}</b> · {d.open ? `${d.van} tot ${d.tot}` : 'dicht'}{d.aangepast && <span style={{ color: BLAUW }}> · aangepast</span>}{d.bestellingen > 0 && <b> · {d.bestellingen} bestellingen</b>}{d.buitenSlots.length > 0 && <b style={{ color: '#b91c1c' }}> · {d.buitenSlots.reduce((s, x) => s + x.bezet, 0)} buiten de uren</b>}</span>
            {isAdmin && <button type="button" onClick={() => setOpen(open === d.iso ? null : d.iso)} style={btnGrijs}>{open === d.iso ? 'Sluiten' : 'Aanpassen'}</button>}
          </div>
          {open === d.iso && <DagForm dag={d} klaar={() => { setOpen(null); setTeller((t) => t + 1); }} />}
        </div>
      ))}
    </section>
  );
}
function DagForm({ dag, klaar }: { dag: Dag; klaar: () => void }) {
  const [open, setOpen] = useState(dag.open);
  const [van, setVan] = useState(dag.van ?? '10:00');
  const [tot, setTot] = useState(dag.tot ?? '16:00');
  const [slotMinuten, setSlot] = useState(dag.slotMinuten);
  const [maxPerSlot, setMax] = useState(dag.maxPerSlot);
  const actie = useActie();
  return (
    <div style={{ background: '#f8fafc', borderRadius: 8, padding: 12, marginTop: 8 }}>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}><input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />Afhalen mogelijk op deze dag</label>
      {open && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10, marginBottom: 10 }}>
          <label style={lab}>Van<input type="time" value={van} onChange={(e) => setVan(e.target.value)} style={inp} /></label>
          <label style={lab}>Tot<input type="time" value={tot} onChange={(e) => setTot(e.target.value)} style={inp} /></label>
          <label style={lab}>Tijdslot<select value={slotMinuten} onChange={(e) => setSlot(Number(e.target.value))} style={inp}>{SLOTS.map((s) => <option key={s} value={s}>{s} minuten</option>)}</select></label>
          <label style={lab}>Per tijdslot<input type="number" min={1} max={200} value={maxPerSlot} onChange={(e) => setMax(Number(e.target.value))} style={inp} /></label>
        </div>
      )}
      <ActieMelding actie={actie} />
      <div style={rij}>
        <button type="button" disabled={actie.bezig} onClick={() => actie.doe(async (forceer) => { await feest.zetDag(dag.iso, { open, van, tot, slotMinuten, maxPerSlot, forceer }); klaar(); })} style={btnGroen}>Bewaar deze dag</button>
        {dag.aangepast && <button type="button" disabled={actie.bezig} onClick={() => actie.doe(async () => { await feest.zetDag(dag.iso, { standaard: true }); klaar(); })} style={btnGrijs}>Terug naar de openingsuren</button>}
      </div>
    </div>
  );
}
