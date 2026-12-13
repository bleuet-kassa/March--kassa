import { useEffect, useState, type CSSProperties } from 'react';
import { getBevestigingVoorbeeld, getWebshopMeldingen, zetWebshopMeldingen, type MailVoorbeeld, type WebshopMeldingen } from '../api/client';
import { heeftRecht } from '../rechten';

// Webshop → E-mails: wat de klant en de winkel krijgen bij een betaalde bestelling, wie de
// melding krijgt, en een voorbeeld van beide mails. Het adres van de melding wijzigen kan enkel
// met toegang "Instellingen": die mail bevat de gegevens van de klant.
export function WebshopMails() {
  const magWijzigen = heeftRecht('instellingen');
  const [m, setM] = useState<WebshopMeldingen | null>(null);
  const [aan, setAan] = useState(true);
  const [email, setEmail] = useState('');
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState('');
  const [melding, setMelding] = useState('');
  const [voorbeeld, setVoorbeeld] = useState<{ klant: MailVoorbeeld; winkel: MailVoorbeeld } | null>(null);
  const [voorbeeldBezig, setVoorbeeldBezig] = useState(false);
  const [welk, setWelk] = useState<'klant' | 'winkel'>('klant');

  function toon(r: WebshopMeldingen) { setM(r); setAan(r.aan); setEmail(r.email ?? ''); }
  useEffect(() => { getWebshopMeldingen().then(toon).catch((e) => setFout(e instanceof Error ? e.message : 'Laden mislukt')); }, []);

  async function bewaar() {
    if (bezig || !m) return;
    setBezig(true); setFout(''); setMelding('');
    try {
      // Uit: het (verborgen) adresveld blijft zoals het bewaard was.
      toon(await zetWebshopMeldingen({ aan, email: aan ? email.trim() || null : m.email }));
      setMelding('Bewaard.');
    } catch (e) {
      setFout(e instanceof Error ? e.message : 'Bewaren mislukt');
    } finally {
      setBezig(false);
    }
  }

  async function laadVoorbeeld() {
    if (voorbeeldBezig) return;
    setVoorbeeldBezig(true); setFout('');
    try { setVoorbeeld(await getBevestigingVoorbeeld()); }
    catch (e) { setFout(e instanceof Error ? e.message : 'Voorbeeld laden mislukt'); }
    finally { setVoorbeeldBezig(false); }
  }

  if (!m) return <p style={{ color: fout ? 'crimson' : '#6b7280' }}>{fout || 'Laden…'}</p>;
  const gewijzigd = aan !== m.aan || (aan && (email.trim() || null) !== (m.email ?? null));
  // Wat de server van het adres op de website gebruikt: enkel geldige adressen, hooguit 3.
  const websiteAdressen = (m.standaard ?? '').split(/[,;\s]+/).filter((a) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a)).slice(0, 3);

  return (
    <div style={{ maxWidth: 760 }}>
      <div style={{ ...vak, ...(m.mailIngesteld ? {} : { background: '#fef3c7', color: '#92400e' }) }}>
        {m.mailIngesteld
          ? <>Mail is ingesteld. Afzender: <b>{m.afzender || '—'}</b>.</>
          : <>De mail is nog niet ingesteld (Feestbestellingen → Instellingen → Mail vanuit de kassa). Tot dan vertrekken er geen mails. Bestellingen van de laatste 2 dagen krijgen hun bevestiging alsnog zodra de mail werkt; voor oudere stuur je ze vanuit Bestellingen.</>}
      </div>
      <p style={{ fontSize: 14, color: '#374151' }}>
        Na elke betaalde bestelling krijgt de klant een bevestiging met de hele bestelling, jullie bedrijfsgegevens, de algemene voorwaarden en het herroepingsrecht met het modelformulier. Dat moet wettelijk. Lukt het versturen niet, dan probeert de kassa het automatisch opnieuw. In Bestellingen zie je per bestelling of de mail vertrok, en kan je ze opnieuw sturen.
      </p>

      <h3 style={{ marginBottom: 6 }}>Melding voor de winkel</h3>
      <p style={{ fontSize: 13, color: '#6b7280', marginTop: 0 }}>
        Die mail bevat de gegevens van de klant: stuur ze enkel naar een mailbox van de zaak.
        {!magWijzigen && ' Wijzigen kan enkel wie toegang "Instellingen" heeft.'}
      </p>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
        <input type="checkbox" checked={aan} disabled={!magWijzigen} onChange={(e) => { setAan(e.target.checked); setMelding(''); }} />
        Stuur een mail bij elke nieuwe bestelling
      </label>
      {aan && (
        <div style={{ marginTop: 8 }}>
          <input value={email} disabled={!magWijzigen} onChange={(e) => { setEmail(e.target.value); setMelding(''); }} placeholder={m.standaard ?? 'naam@voorbeeld.be'} aria-label="E-mailadres voor de melding"
            style={{ padding: 8, fontSize: 14, border: '1px solid #cbd5e1', borderRadius: 6, width: '100%', maxWidth: 420, boxSizing: 'border-box' }} />
          <div style={{ fontSize: 12, color: websiteAdressen.length || email.trim() ? '#6b7280' : '#b45309', marginTop: 4 }}>
            {email.trim()
              ? 'Tot drie adressen, gescheiden door een komma.'
              : websiteAdressen.length
                ? `Leeg = het e-mailadres van de website (${websiteAdressen.join(', ')}).`
                : 'Er staat geen geldig e-mailadres op de website: vul hier een adres in.'}
          </div>
        </div>
      )}
      {magWijzigen && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10 }}>
          <button onClick={bewaar} disabled={bezig || !gewijzigd} style={knop(!bezig && gewijzigd)}>{bezig ? 'Bezig…' : 'Bewaren'}</button>
          {melding && <span style={{ color: '#166534', fontSize: 14 }}>{melding}</span>}
        </div>
      )}
      {m.gewijzigdOp && (
        <div style={{ fontSize: 12, color: '#6b7280', marginTop: 6 }}>
          Laatst gewijzigd{m.gewijzigdDoor ? ` door ${m.gewijzigdDoor}` : ''} op {new Date(m.gewijzigdOp).toLocaleString('nl-BE')}.
        </div>
      )}
      {fout && <p style={{ color: 'crimson' }}>{fout}</p>}

      <h3 style={{ margin: '24px 0 6px' }}>Voorbeeld</h3>
      <p style={{ fontSize: 13, color: '#6b7280', marginTop: 0 }}>Met artikels uit de webshop en een verzonnen klant. Er wordt niets verstuurd.</p>
      {!voorbeeld && <button onClick={laadVoorbeeld} disabled={voorbeeldBezig} style={knop(!voorbeeldBezig)}>{voorbeeldBezig ? 'Laden…' : 'Voorbeeld bekijken'}</button>}
      {voorbeeld && (
        <>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            <button onClick={() => setWelk('klant')} style={chip(welk === 'klant')}>Bevestiging voor de klant</button>
            <button onClick={() => setWelk('winkel')} style={chip(welk === 'winkel')}>Melding voor de winkel</button>
          </div>
          <div style={{ fontSize: 13, marginBottom: 6 }}>Onderwerp: <b>{voorbeeld[welk].onderwerp}</b></div>
          <iframe title="Voorbeeld van de mail" sandbox="" srcDoc={voorbeeld[welk].html}
            style={{ width: '100%', height: 640, border: '1px solid #e5e7eb', borderRadius: 8, background: '#fff' }} />
        </>
      )}
    </div>
  );
}

const vak: CSSProperties = { fontSize: 14, padding: '8px 12px', borderRadius: 8, margin: '4px 0 12px', background: '#f3f4f6', color: '#374151' };
function knop(actief: boolean): CSSProperties {
  return { padding: '7px 14px', border: 'none', borderRadius: 6, background: actief ? '#0d4589' : '#94a3b8', color: '#fff', fontWeight: 600, cursor: actief ? 'pointer' : 'default' };
}
function chip(actief: boolean): CSSProperties {
  return { padding: '6px 12px', borderRadius: 20, cursor: 'pointer', fontSize: 13, border: actief ? '2px solid #0d4589' : '1px solid #cbd5e1', background: actief ? '#eff6ff' : '#fff', fontWeight: actief ? 600 : 400 };
}
