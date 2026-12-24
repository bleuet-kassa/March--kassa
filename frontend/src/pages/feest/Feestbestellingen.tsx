import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getVerkoper } from '../../auth';
import { isAdminRol } from '../../rechten';
import { feest, type Bestelling, type Extra, type Ticket } from './api';
import { BLAUW, btnGrijs, rij } from './basis';
import { Overzicht } from './Overzicht';
import { Formulier } from './Formulier';
import { Detail } from './Detail';
import { Afhalen, Keuken, Tickets } from './Lijsten';
import { Instellen } from './Instellen';
import { KlantenbladInstellen } from './Klantenblad';

// Feestbestellingen: de bestellingen van feestmenu's, met ordernummer, tijdslot, voorschot en
// saldo, en een bevestiging voor de klant. Het scherm en de geopende bestelling staan in de
// webadresbalk, zodat de terugknop van de telefoon werkt.
const TABS: [string, string][] = [['overzicht', 'Overzicht'], ['nieuw', 'Nieuwe bestelling'], ['afhalen', 'Afhalen'], ['keuken', 'Keuken'], ['tickets', 'Tickets nakijken'], ['klantenblad', 'Klantenblad'], ['instellingen', 'Instellingen']];

export function Feestbestellingen() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('scherm') ?? 'overzicht';
  const id = params.get('b');
  const wijzigt = params.get('wijzig') === '1';
  const [alle, setAlle] = useState<Bestelling[] | null>(null);
  const [extras, setExtras] = useState<Extra[]>([]);
  const [mailAan, setMailAan] = useState(false);
  const [adresOntbreekt, setAdresOntbreekt] = useState(false);
  const [rekening, setRekening] = useState(false); // rekeningnummer ingevuld: betaalverzoek mogelijk
  const [fout, setFout] = useState('');
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [net, setNet] = useState<Bestelling | null>(null); // net gemaakt uit een kassaticket: het nummer nog tonen
  const isAdmin = isAdminRol(getVerkoper()?.rol);

  const laad = useCallback(async () => {
    try { setAlle(await feest.lijst()); setFout(''); }
    catch (e) { setFout(e instanceof Error ? e.message : 'De bestellingen konden niet geladen worden.'); }
  }, []);
  const laadMail = useCallback(() => { feest.mailStatus().then((m) => setMailAan(m.geconfigureerd)).catch(() => undefined); }, []);
  useEffect(() => {
    void laad();
    feest.instellingen().then((i) => { setExtras(i.extras); setAdresOntbreekt(!i.adres || !i.telefoon); setRekening(!!i.iban); }).catch(() => undefined);
    laadMail();
  }, [laad, laadMail]);
  // Een collega kan intussen iets gewijzigd hebben: verversen bij terugkeer naar het overzicht.
  useEffect(() => { if (!id) void laad(); }, [id, tab, laad]);
  // Klanten kiezen zelf hun uur: het overzicht volgt mee zolang het open staat.
  useEffect(() => {
    if (id || tab !== 'overzicht') return;
    const kijk = () => { if (document.visibilityState === 'visible') void laad(); };
    const t = setInterval(kijk, 60_000);
    document.addEventListener('visibilitychange', kijk);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', kijk); };
  }, [id, tab, laad]);

  const vervang = useCallback((b: Bestelling) => setAlle((v) => (v ? (v.some((x) => x.id === b.id) ? v.map((x) => (x.id === b.id ? b : x)) : [...v, b]) : v)), []);
  const ga = (scherm: string, best?: string, wijzig = false, vervangen = false) => { setParams({ scherm, ...(best ? { b: best } : {}), ...(wijzig ? { wijzig: '1' } : {}) }, { replace: vervangen }); window.scrollTo({ top: 0 }); };
  const open = (best: string) => ga(tab === 'nieuw' ? 'overzicht' : tab, best);
  const bestaand = wijzigt && id ? alle?.find((b) => b.id === id) : undefined;

  return (
    <div style={{ maxWidth: 1080, margin: '0 auto', fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' }}>
      <div style={{ ...rij, gap: 4, borderBottom: '1px solid #d1d5db', marginBottom: 16 }} role="tablist" aria-label="Feestbestellingen">
        {TABS.map(([k, n]) => (
          <button type="button" role="tab" aria-selected={tab === k} key={k} onClick={() => { setTicket(null); setNet(null); ga(k); }}
            style={{ border: 'none', background: 'none', padding: '10px 12px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 15, fontWeight: tab === k ? 700 : 400, color: tab === k ? BLAUW : '#374151', borderBottom: `3px solid ${tab === k ? BLAUW : 'transparent'}` }}>{n}</button>
        ))}
      </div>
      {fout && <div role="alert" style={{ background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 8, padding: '10px 12px', marginBottom: 12 }}>{fout} <button type="button" onClick={() => void laad()} style={btnGrijs}>Opnieuw proberen</button></div>}
      {adresOntbreekt && tab !== 'instellingen' && <div style={{ background: '#fff7ed', border: '1px solid #fdba74', borderRadius: 8, padding: '10px 12px', marginBottom: 12 }}>Vul eerst het adres en het telefoonnummer van de winkel in. Zonder die gegevens kan je geen bevestigingen sturen. {isAdmin && <button type="button" onClick={() => ga('instellingen')} style={{ ...btnGrijs, marginLeft: 6 }}>Naar de instellingen</button>}</div>}

      {id && wijzigt ? (
        bestaand ? <Formulier key={id} bestaand={bestaand} alle={alle ?? []} sluit={() => ga(tab, id, false, true)} bewaard={(b) => { vervang(b); ga(tab, b.id, false, true); }} /> : !fout && <p>Laden…</p>
      ) : id ? (
        <Detail key={id} id={id} extras={extras} veranderd={vervang} terug={() => ga(tab)} wijzigen={(b) => { vervang(b); ga(tab, b.id, true); }} />
      ) : tab === 'nieuw' ? (
        <Formulier key={ticket?.id ?? 'nieuw'} ticket={ticket} alle={alle ?? []} mailAan={mailAan} rekening={rekening} bekijk={(b) => ga('overzicht', b)} sluit={() => ga('overzicht')} bewaard={(b, volgende) => { vervang(b); if (volgende) { if (ticket) { setTicket(null); setNet(b); ga('tickets'); } } else { setTicket(null); ga('overzicht', b.id); } }} />
      ) : tab === 'tickets' ? (
        <>
          {net && <div role="status" style={{ background: '#f0fdf4', border: '1px solid #86efac', borderRadius: 10, padding: 14, marginBottom: 12 }}>Bewaard. Schrijf dit nummer op het papier van {net.naam}:<div style={{ fontSize: 40, fontWeight: 800, color: BLAUW, lineHeight: 1.2 }}>{net.nummer}</div></div>}
          <Tickets maakVan={(t) => { setTicket(t); setNet(null); ga('nieuw'); }} />
        </>
      ) : tab === 'klantenblad' ? (
        <KlantenbladInstellen isAdmin={isAdmin} alle={alle ?? []} />
      ) : tab === 'instellingen' ? (
        <Instellen isAdmin={isAdmin} mailGewijzigd={laadMail} bewaard={(i) => { setExtras(i.extras); setAdresOntbreekt(!i.adres || !i.telefoon); setRekening(!!i.iban); }} />
      ) : !alle ? (!fout && <p>Laden…</p>)
        : tab === 'afhalen' ? <Afhalen alle={alle} vervang={vervang} open={open} herlaad={laad} />
        : tab === 'keuken' ? <Keuken alle={alle} open={open} />
        : <Overzicht alle={alle} mailAan={mailAan} open={open} herlaad={laad} nieuw={() => { setTicket(null); ga('nieuw'); }} />}
    </div>
  );
}
