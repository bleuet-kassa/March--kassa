import { useEffect, useMemo, useRef, useState } from 'react';
import { feest, type Artikel, type Bestelling, type Ticket } from './api';
import {
  ActieMelding, aantalTekst, BLAUW, btnBlauw, btnGrijs, btnGroen, chip, DagUurKiezer, dagKort, euro, getal, HERKOMST, inp, kaart, kop, lab, leesGetal, lijnTotaal as kassaTotaal, momentTekst, rij, sleutel, stil, TicketKiezer, useActie, vandaag, WIJZEN,
} from './basis';

// Een bestelling ingeven of wijzigen. Snel bedoeld voor een stapel papieren: de nieuwe
// bestelling blijft bewaard op dit toestel tot ze verstuurd is (ook als je even naar WhatsApp gaat).

type FormLijn = { k: string; productId: string | null; naam: string; aantal: string; prijs: string; eenheid: string; isExtra: boolean; geschat: boolean; volgtPersonen: boolean };
type Form = {
  naam: string; telefoon: string; email: string; personen: string; herkomst: string; origineel: string; allergieen: string; opmerking: string;
  afhaalDag: string | null; afhaalTijd: string | null; lijnen: FormLijn[];
  betaal: 'NIET' | 'VOORSCHOT' | 'ALLES'; bedrag: string; wijze: string; inKassa: boolean; betaalDatum: string; ticket: { id: string; tekst: string } | null; sleutel: string;
  betaalVraag: boolean; // het saldo laten overschrijven: vraag in het bericht
};
const CONCEPT = 'feest.concept';
const leeg = (over?: Partial<Form>): Form => ({
  naam: '', telefoon: '', email: '', personen: '', herkomst: 'PAPIER', origineel: '', allergieen: '', opmerking: '', afhaalDag: null, afhaalTijd: null, lijnen: [],
  betaal: 'NIET', bedrag: '', wijze: 'BANCONTACT', inKassa: true, betaalDatum: vandaag(), ticket: null, sleutel: sleutel(), betaalVraag: false, ...over,
});
const vanBestelling = (b: Bestelling): Form => leeg({
  naam: b.naam, telefoon: b.telefoon ?? '', email: b.email ?? '', personen: b.personen ? String(b.personen) : '', herkomst: b.herkomst, origineel: b.origineel ?? '', allergieen: b.allergieen ?? '', opmerking: b.opmerking ?? '',
  afhaalDag: b.afhaalDag, afhaalTijd: b.afhaalTijd, lijnen: b.lijnen.map((l) => ({ k: sleutel(), productId: l.productId, naam: l.naam, aantal: getal(l.aantal), prijs: l.prijs.toFixed(2).replace('.', ','), eenheid: l.eenheid, isExtra: l.isExtra, geschat: l.geschat, volgtPersonen: false })),
});
const vanTicket = (t: Ticket): Form => leeg({
  naam: t.klant ?? '', herkomst: 'WINKEL',
  lijnen: t.lijnen.map((l) => ({ k: sleutel(), productId: l.productId, naam: l.naam, aantal: getal(l.aantal), prijs: l.prijs.toFixed(2).replace('.', ','), eenheid: l.eenheid, isExtra: false, geschat: false, volgtPersonen: false })),
  personen: (() => { const m = t.lijnen.find((l) => /feestmenu/i.test(l.naam) && !/supplement/i.test(l.naam)); return m && Number.isInteger(m.aantal) ? String(m.aantal) : ''; })(),
  betaal: 'VOORSCHOT', bedrag: t.totaal.toFixed(2).replace('.', ','), betaalDatum: t.dag, ticket: { id: t.id, tekst: `${euro(t.totaal)} op ${momentTekst(t.datum)}` },
});
function concept(): Form | null {
  try { const r = sessionStorage.getItem(CONCEPT); return r ? { ...leeg(), ...(JSON.parse(r) as Form) } : null; } catch { return null; }
}
const heeftInhoud = (f: Form) => !!(f.naam || f.telefoon || f.email || f.origineel || f.lijnen.length);
const cijfers = (t: string | null) => { const c = String(t ?? '').replace(/\D/g, ''); return c.length >= 8 ? c.slice(-8) : ''; };
const perPersoon = (naam: string) => /feestmenu|supplement|menu$/i.test(naam);

export function Formulier({ bestaand, ticket, alle, mailAan = false, rekening = false, bewaard, bekijk, sluit }: {
  bestaand?: Bestelling; ticket?: Ticket | null; alle: Bestelling[];
  mailAan?: boolean; rekening?: boolean; // de kassa kan mailen; het rekeningnummer is ingevuld
  bewaard: (b: Bestelling, volgende: boolean) => void; bekijk?: (id: string) => void; sluit: () => void;
}) {
  const [f, setF] = useState<Form>(() => (bestaand ? vanBestelling(bestaand) : ticket ? vanTicket(ticket) : concept() ?? leeg()));
  const [artikels, setArtikels] = useState<Artikel[]>([]);
  const [zoek, setZoek] = useState('');
  const [gevonden, setGevonden] = useState<Artikel[] | null>(null);
  const [toonBericht, setToonBericht] = useState(!!f.origineel);
  const [zoekTicket, setZoekTicket] = useState(false);
  const [laatste, setLaatste] = useState<Bestelling | null>(null);
  const [mail, setMail] = useState<{ goed: boolean; tekst: string } | null>(null); // hoe het met de mail afliep
  const bovenaan = useRef<HTMLFormElement>(null);
  const actie = useActie();
  const zet = (d: Partial<Form>) => setF((v) => ({ ...v, ...d }));

  useEffect(() => { feest.artikels().then(setArtikels).catch((e) => actie.setFout(e instanceof Error ? e.message : 'De artikels konden niet geladen worden.')); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  useEffect(() => {
    if (bestaand) return;
    try { if (heeftInhoud(f)) sessionStorage.setItem(CONCEPT, JSON.stringify(f)); else sessionStorage.removeItem(CONCEPT); } catch { /* geen opslag */ }
  }, [f, bestaand]);
  // Zoeken in alle artikels (wijn, brood, ...), even wachten tot er niet meer getypt wordt.
  useEffect(() => {
    const z = zoek.trim();
    if (z.length < 2) { setGevonden(null); return; }
    let weg = false;
    const t = setTimeout(() => { feest.artikels(z).then((a) => { if (!weg) setGevonden(a); }).catch(() => undefined); }, 250);
    return () => { weg = true; clearTimeout(t); };
  }, [zoek]);

  const groepen = useMemo(() => {
    const m = new Map<string, Artikel[]>();
    for (const a of artikels) m.set(a.categorie, [...(m.get(a.categorie) ?? []), a]);
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b, 'nl'));
  }, [artikels]);

  function voegToe(a: Artikel) {
    setF((v) => {
      const al = v.lijnen.find((l) => l.productId === a.id);
      if (al) return { ...v, lijnen: v.lijnen.map((l) => (l === al ? { ...l, aantal: getal((leesGetal(l.aantal) || 0) + 1), volgtPersonen: false } : l)) };
      const pp = perPersoon(a.naam) && a.eenheid !== 'KG';
      const extra = /supplement/i.test(a.naam) || !a.feest;
      return { ...v, lijnen: [...v.lijnen, { k: sleutel(), productId: a.id, naam: a.naam, aantal: pp && Number(v.personen) > 0 ? v.personen : '1', prijs: a.prijs.toFixed(2).replace('.', ','), eenheid: a.eenheid, isExtra: extra, geschat: a.eenheid === 'KG', volgtPersonen: pp }] };
    });
    setZoek('');
  }
  const zetPersonen = (p: string) => setF((v) => ({ ...v, personen: p, lijnen: v.lijnen.map((l) => (l.volgtPersonen && Number(p) > 0 ? { ...l, aantal: String(Number(p)) } : l)) }));
  const zetLijn = (k: string, d: Partial<FormLijn>) => setF((v) => ({ ...v, lijnen: v.lijnen.map((l) => (l.k === k ? { ...l, ...d } : l)) }));
  const stap = (l: FormLijn, d: number) => { const n = Math.round(((leesGetal(l.aantal) || 0) + d) * 1000) / 1000; zetLijn(l.k, { aantal: getal(Math.max(n, d > 0 ? d : Math.min(1, leesGetal(l.aantal) || 1))), volgtPersonen: false }); };

  const lijnTotaal = (l: FormLijn) => kassaTotaal(leesGetal(l.prijs) || 0, leesGetal(l.aantal) || 0, l.eenheid);
  const totaal = Math.round(f.lijnen.reduce((s, l) => s + lijnTotaal(l), 0) * 100) / 100;
  const betaald = bestaand ? bestaand.betaald : f.betaal === 'NIET' ? 0 : f.betaal === 'ALLES' ? totaal : leesGetal(f.bedrag) || 0;
  const saldo = Math.round((totaal - betaald) * 100) / 100;

  // Zelfde naam of nummer: misschien staat deze bestelling er al in.
  const dubbels = useMemo(() => {
    if (bestaand) return [];
    const n = f.naam.trim().toLowerCase(), t = cijfers(f.telefoon), m = f.email.trim().toLowerCase();
    return alle.filter((b) => b.status !== 'GEANNULEERD' && ((n.length > 3 && b.naam.toLowerCase() === n) || (t && cijfers(b.telefoon) === t) || (m.length > 5 && b.email?.toLowerCase() === m))).slice(0, 4);
  }, [f.naam, f.telefoon, f.email, alle, bestaand]);

  // metMail: bewaren en meteen het bericht naar de klant sturen. Bewaren gaat altijd voor: lukt de
  // mail niet, dan staat de bestelling er wel en zeggen we wat er misging.
  const bewaar = (volgende: boolean, metMail = false) => actie.doe(async (forceer) => {
    if (metMail && !f.email.trim()) throw new Error('Deze klant heeft nog geen e-mailadres. Vul het in, of kies Bewaar en volgende.');
    const data = {
      naam: f.naam, telefoon: f.telefoon, email: f.email, personen: f.personen.trim() ? Number(f.personen) : null, herkomst: f.herkomst, origineel: f.origineel, allergieen: f.allergieen, opmerking: f.opmerking,
      afhaalDag: f.afhaalDag, afhaalTijd: f.afhaalTijd, forceer,
      lijnen: f.lijnen.map((l) => ({ productId: l.productId, naam: l.naam, aantal: leesGetal(l.aantal), prijs: l.prijs.trim() ? leesGetal(l.prijs) : null, eenheid: l.eenheid, isExtra: l.isExtra, geschat: l.geschat })),
    };
    let b: Bestelling;
    if (bestaand) b = await feest.wijzig(bestaand.id, { ...data, versie: bestaand.versie });
    else {
      if (f.betaal === 'VOORSCHOT' && !(leesGetal(f.bedrag) > 0)) throw new Error('Geef het bedrag van het voorschot in.');
      b = await feest.maak({ ...data, betaalVraag: f.betaalVraag, sleutel: f.sleutel, ...(f.betaal !== 'NIET' && betaald > 0 ? { betaling: { bedrag: betaald, wijze: f.wijze, inKassa: f.inKassa, datum: f.betaalDatum, verkoopId: f.ticket?.id ?? null, forceer } } : {}) });
      try { sessionStorage.removeItem(CONCEPT); } catch { /* geen opslag */ }
      let uitslag: { goed: boolean; tekst: string } | null = null;
      if (metMail) {
        const zonderUur = !b.afhaalTijd;
        try {
          b = await feest.mail(b.id);
          uitslag = { goed: true, tekst: `De ${zonderUur ? 'mail om zelf een uur te kiezen' : 'bevestiging'} is vertrokken naar ${b.email}${b.betaalGevraagdOp ? ', met het betaalverzoek' : ''}.` };
        } catch (e) { uitslag = { goed: false, tekst: `De bestelling is bewaard, maar de klant kreeg geen mail. ${e instanceof Error ? e.message : ''}`.trim() }; }
      }
      setMail(uitslag);
      setF(leeg({ herkomst: f.herkomst, betaalVraag: f.betaalVraag }));
      setToonBericht(false); setZoekTicket(false);
      setLaatste(b);
      bovenaan.current?.scrollIntoView(); // op de telefoon staat het menu ertussen
    }
    bewaard(b, volgende);
  });

  const tegel = (a: Artikel) => {
    const l = f.lijnen.find((x) => x.productId === a.id);
    return (
      <button type="button" key={a.id} onClick={() => voegToe(a)} style={{ ...btnGrijs, flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'space-between', textAlign: 'left', gap: 4, borderColor: l ? BLAUW : '#cbd5e1', background: l ? '#eff6ff' : '#fff' }}>
        <span style={{ fontSize: 14, lineHeight: 1.25 }}>{a.naam}</span>
        <span style={{ ...stil, color: l ? BLAUW : '#6b7280', fontWeight: l ? 700 : 400 }}>{euro(a.prijs)}{a.eenheid === 'KG' ? ' / kg' : ''}{l ? ` · ${l.aantal} in bestelling` : ''}</span>
      </button>
    );
  };
  const raster = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 } as const;
  const menus = artikels.filter((a) => /^feestmenu/i.test(a.naam) || /supplement/i.test(a.naam));

  return (
    <form ref={bovenaan} onSubmit={(e) => { e.preventDefault(); void bewaar(false); }} autoComplete="off">
      <div style={{ ...rij, justifyContent: 'space-between', marginBottom: 10 }}>
        <h2 style={{ margin: 0 }}>{bestaand ? `${bestaand.nummer} wijzigen` : 'Nieuwe bestelling'}</h2>
        <div style={rij}>
          {!bestaand && heeftInhoud(f) && <button type="button" onClick={() => { setF(leeg({ herkomst: f.herkomst, betaalVraag: f.betaalVraag })); actie.wis(); }} style={btnGrijs}>Formulier leegmaken</button>}
          {bestaand && <button type="button" onClick={sluit} style={btnGrijs}>Niet wijzigen</button>}
        </div>
      </div>

      {laatste && !bestaand && (
        <div role="status" style={{ ...kaart, background: '#f0fdf4', borderColor: '#86efac' }}>
          <div>Bewaard. Schrijf dit nummer op het papier van {laatste.naam}:</div>
          <div style={{ fontSize: 40, fontWeight: 800, color: BLAUW, lineHeight: 1.2 }}>{laatste.nummer}</div>
          <div style={stil}>{laatste.afhaalDag ? `${dagKort(laatste.afhaalDag)}${laatste.afhaalTijd ? ` om ${laatste.afhaalTijd}` : ', nog geen uur'}` : 'Nog geen afhaaldag'} · {laatste.saldo > 0 ? `saldo ${euro(laatste.saldo)}` : 'alles betaald'}</div>
          {mail && <div style={{ marginTop: 8, fontWeight: 600, color: mail.goed ? '#166534' : '#b91c1c', overflowWrap: 'anywhere' }}>{mail.tekst}</div>}
          {bekijk && <button type="button" onClick={() => bekijk(laatste.id)} style={{ ...btnGrijs, marginTop: 8 }}>{mail?.goed ? 'Bestelling openen' : 'Openen en bevestigen'}</button>}
        </div>
      )}

      <section style={kaart}>
        <h3 style={kop}>Klant</h3>
        <div style={{ ...rij, gap: 6, marginBottom: 10 }}>
          <span style={stil}>Waar staat de bestelling nu?</span>
          {HERKOMST.map(([k, n]) => <button type="button" key={k} onClick={() => zet({ herkomst: k })} style={chip(f.herkomst === k)}>{n}</button>)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
          <label style={lab}>Naam<input value={f.naam} onChange={(e) => zet({ naam: e.target.value })} style={inp} maxLength={120} /></label>
          <label style={lab}>Telefoon<input type="tel" inputMode="tel" value={f.telefoon} onChange={(e) => zet({ telefoon: e.target.value })} style={inp} maxLength={40} /></label>
          <label style={lab}>E-mail<input type="email" inputMode="email" value={f.email} onChange={(e) => zet({ email: e.target.value })} style={inp} maxLength={200} /></label>
          <label style={lab}>Aantal personen<input inputMode="numeric" value={f.personen} onChange={(e) => zetPersonen(e.target.value.replace(/\D/g, '').slice(0, 3))} style={inp} /></label>
        </div>
        {dubbels.length > 0 && (
          <div style={{ background: '#fff7ed', border: '1px solid #fdba74', borderRadius: 8, padding: '8px 12px', marginTop: 10, fontSize: 14 }}>
            Staat deze klant er al in? {dubbels.map((b) => `${b.nummer} ${b.naam} (${b.afhaalDag ? dagKort(b.afhaalDag) : 'zonder dag'}, ${euro(b.totaal)})`).join(' · ')}
          </div>
        )}
        {toonBericht
          ? <label style={{ ...lab, marginTop: 10 }}>Bericht van de klant (geplakt uit mail, sms of WhatsApp)<textarea value={f.origineel} onChange={(e) => zet({ origineel: e.target.value })} rows={4} style={inp} maxLength={10000} /></label>
          : <button type="button" onClick={() => setToonBericht(true)} style={{ ...btnGrijs, marginTop: 10 }}>Bericht van de klant plakken</button>}
      </section>

      <section style={kaart}>
        <h3 style={kop}>Bestelling</h3>
        {f.lijnen.map((l) => (
          <div key={l.k} style={{ borderBottom: '1px solid #e5e7eb', padding: '8px 0', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
              {l.productId ? <b style={{ fontWeight: 600 }}>{l.naam}</b> : <input value={l.naam} onChange={(e) => zetLijn(l.k, { naam: e.target.value })} placeholder="Omschrijving" aria-label="Omschrijving" style={inp} maxLength={200} />}
              <div style={{ ...rij, gap: 12, marginTop: 4, fontSize: 13, color: '#4b5563' }}>
                <label style={{ display: 'inline-flex', gap: 5, alignItems: 'center' }}><input type="checkbox" checked={l.isExtra} onChange={(e) => zetLijn(l.k, { isExtra: e.target.checked })} />extra</label>
                {l.eenheid === 'KG' && <label style={{ display: 'inline-flex', gap: 5, alignItems: 'center' }}><input type="checkbox" checked={l.geschat} onChange={(e) => zetLijn(l.k, { geschat: e.target.checked })} />nog te wegen</label>}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button type="button" aria-label="Minder" onClick={() => stap(l, l.eenheid === 'KG' ? -0.25 : -1)} style={{ ...btnGrijs, padding: '6px 13px' }}>−</button>
              <input inputMode="decimal" aria-label={`Aantal ${l.naam}`} value={l.aantal} onChange={(e) => zetLijn(l.k, { aantal: e.target.value, volgtPersonen: false })} style={{ ...inp, width: 66, textAlign: 'center' }} />
              {l.eenheid === 'KG' && <span style={stil}>kg</span>}
              <button type="button" aria-label="Meer" onClick={() => stap(l, l.eenheid === 'KG' ? 0.25 : 1)} style={{ ...btnGrijs, padding: '6px 13px' }}>+</button>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4, ...stil }}>à €<input inputMode="decimal" aria-label={`Prijs ${l.naam}`} value={l.prijs} onChange={(e) => zetLijn(l.k, { prijs: e.target.value })} style={{ ...inp, width: 82, textAlign: 'right' }} /></label>
            <b style={{ minWidth: 84, textAlign: 'right', marginLeft: 'auto' }}>{euro(lijnTotaal(l))}</b>
            <button type="button" aria-label={`${l.naam} verwijderen`} onClick={() => zet({ lijnen: f.lijnen.filter((x) => x.k !== l.k) })} style={{ ...btnGrijs, padding: '6px 12px', color: '#b91c1c' }}>×</button>
          </div>
        ))}
        {f.lijnen.length > 0 && <div style={{ textAlign: 'right', fontSize: 18, fontWeight: 700, padding: '10px 0' }}>Totaal {euro(totaal)}</div>}
        {menus.length > 0 && <div style={{ ...raster, margin: '8px 0 12px' }}>{menus.map(tegel)}</div>}
        <label style={lab}>Ander artikel zoeken (wijn, brood, kaas, …)<input value={zoek} onChange={(e) => setZoek(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (gevonden?.length) voegToe(gevonden[0]); } }} style={inp} /></label>
        {gevonden && (gevonden.length ? <div style={{ ...raster, marginTop: 8 }}>{gevonden.map(tegel)}</div> : <div style={{ ...stil, marginTop: 8 }}>Niets gevonden in de kassa voor "{zoek.trim()}".</div>)}
        {!gevonden && groepen.length > 0 && (
          <details style={{ marginTop: 10 }}>
            <summary style={{ cursor: 'pointer', color: BLAUW, fontWeight: 600, padding: '6px 0' }}>Alle feestartikels tonen</summary>
            {groepen.map(([g, lijst]) => <div key={g}><div style={{ ...stil, fontWeight: 600, margin: '10px 0 6px' }}>{g}</div><div style={raster}>{lijst.map(tegel)}</div></div>)}
          </details>
        )}
        <button type="button" onClick={() => zet({ lijnen: [...f.lijnen, { k: sleutel(), productId: null, naam: '', aantal: '1', prijs: '', eenheid: 'STUK', isExtra: false, geschat: false, volgtPersonen: false }] })} style={{ ...btnGrijs, marginTop: 10 }}>+ Lijn zonder artikel</button>
      </section>

      <section style={kaart}>
        <h3 style={kop}>Afhalen</h3>
        <DagUurKiezer dag={f.afhaalDag} tijd={f.afhaalTijd} zet={(afhaalDag, afhaalTijd) => zet({ afhaalDag, afhaalTijd })} eigen={bestaand ? { dag: bestaand.afhaalDag, tijd: bestaand.afhaalTijd } : undefined} />
      </section>

      {!bestaand && (
        <section style={kaart}>
          <h3 style={kop}>Wat is er al betaald?</h3>
          <div style={{ ...rij, gap: 6 }}>
            {([['NIET', 'Nog niets'], ['VOORSCHOT', 'Een voorschot'], ['ALLES', 'Alles']] as const).map(([k, n]) => <button type="button" key={k} onClick={() => zet({ betaal: k, ...(k === 'NIET' ? { ticket: null } : {}) })} style={chip(f.betaal === k)}>{n}</button>)}
          </div>
          {f.betaal !== 'NIET' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginTop: 10 }}>
                <label style={lab}>Bedrag in euro<input inputMode="decimal" value={f.betaal === 'ALLES' ? totaal.toFixed(2).replace('.', ',') : f.bedrag} disabled={f.betaal === 'ALLES'} onChange={(e) => zet({ bedrag: e.target.value })} style={inp} /></label>
                <label style={lab}>Betaald op<input type="date" value={f.betaalDatum} max={vandaag()} onChange={(e) => zet({ betaalDatum: e.target.value })} style={inp} /></label>
                <label style={lab}>Hoe<select value={f.wijze} onChange={(e) => zet({ wijze: e.target.value })} style={inp}>{WIJZEN.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
              </div>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, fontSize: 15 }}><input type="checkbox" checked={f.inKassa || !!f.ticket} disabled={!!f.ticket} onChange={(e) => zet({ inKassa: e.target.checked })} />Dit staat al in de kassa</label>
              {!f.inKassa && !f.ticket && <div style={{ ...stil, color: '#9a3412', marginTop: 4 }}>Open de bestelling na het bewaren en kies bij de betaling Nu in de kassa inslaan.</div>}
              {f.ticket
                ? <div style={{ ...rij, marginTop: 8 }}><span>Kassaticket: <b>{f.ticket.tekst}</b></span><button type="button" onClick={() => zet({ ticket: null })} style={btnGrijs}>Loskoppelen</button></div>
                : f.inKassa && !zoekTicket && <button type="button" onClick={() => setZoekTicket(true)} style={{ ...btnGrijs, marginTop: 8 }}>Kassaticket zoeken (mag ook later)</button>}
              {zoekTicket && !f.ticket && <TicketKiezer bedrag={betaald > 0 ? String(betaald) : ''} sluit={() => setZoekTicket(false)} kies={(t) => { zet({ ticket: { id: t.id, tekst: `${euro(t.totaal)} op ${momentTekst(t.datum)}` }, betaalDatum: t.dag, inKassa: true, ...(f.betaal === 'VOORSCHOT' && !f.bedrag ? { bedrag: t.totaal.toFixed(2).replace('.', ',') } : {}) }); setZoekTicket(false); }} />}
            </>
          )}
          {saldo > 0 && rekening && (
            <div style={{ marginTop: 12 }}>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 15 }}><input type="checkbox" checked={f.betaalVraag} onChange={(e) => zet({ betaalVraag: e.target.checked })} />Betaalverzoek van {euro(saldo)} in het bericht naar de klant (overschrijving met QR-code)</label>
              {f.betaalVraag && f.lijnen.some((l) => l.geschat) && <div style={{ ...stil, color: '#9a3412' }}>Er zitten artikels per kilo in. Het verzoek komt er pas in als het juiste gewicht ingevuld is.</div>}
            </div>
          )}
        </section>
      )}

      <section style={kaart}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 10 }}>
          <label style={lab}>Allergieën<textarea rows={2} value={f.allergieen} onChange={(e) => zet({ allergieen: e.target.value })} style={inp} maxLength={1000} /></label>
          <label style={lab}>Opmerking (enkel voor ons)<textarea rows={2} value={f.opmerking} onChange={(e) => zet({ opmerking: e.target.value })} style={inp} maxLength={2000} /></label>
        </div>
      </section>

      <div style={{ position: 'sticky', bottom: 0, background: '#fff', borderTop: '1px solid #d1d5db', padding: '10px 0', zIndex: 5 }}>
        <ActieMelding actie={actie} />
        <div style={{ ...rij, justifyContent: 'space-between' }}>
          <div style={{ fontSize: 15 }}>
            {f.lijnen.length ? f.lijnen.slice(0, 2).map((l) => aantalTekst({ aantal: leesGetal(l.aantal) || 0, eenheid: l.eenheid }) + ' ' + l.naam).join(', ') + (f.lijnen.length > 2 ? ` +${f.lijnen.length - 2}` : '') : 'Nog geen artikels'}
            <div><b>Totaal {euro(totaal)}</b> · betaald {euro(betaald)} · <b style={{ color: saldo > 0 ? '#9a3412' : saldo < 0 ? '#b91c1c' : '#166534' }}>{saldo < 0 ? `${euro(-saldo)} te veel` : `saldo ${euro(saldo)}`}</b></div>
          </div>
          <div style={rij}>
            <button type="submit" disabled={actie.bezig} style={bestaand ? btnGroen : btnGrijs}>{actie.bezig ? 'Bewaren…' : bestaand ? 'Bewaar wijzigingen' : 'Bewaar en bekijk'}</button>
            {!bestaand && <button type="button" disabled={actie.bezig} onClick={() => void bewaar(true)} style={mailAan && f.email.trim() ? btnGrijs : btnBlauw}>Bewaar en volgende</button>}
            {!bestaand && !ticket && mailAan && <button type="button" disabled={actie.bezig} onClick={() => void bewaar(true, true)} style={f.email.trim() ? btnGroen : btnGrijs}>Bewaar en mail de klant</button>}
          </div>
        </div>
      </div>
    </form>
  );
}
