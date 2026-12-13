import { useEffect, useState } from 'react';
import { mailbox, type MailInstelling } from './api';
import { ActieMelding, btnGrijs, btnGroen, btnRood, inp, kaart, kop, lab, momentTekst, rij, stil, useActie } from './basis';

// De mailbox waarmee de kassa mailt. Enkel voor een beheerder. Het wachtwoord gaat één keer naar de
// server, wordt daar versleuteld bewaard en komt nooit terug naar het scherm.
export function MailInstellen({ gewijzigd }: { gewijzigd: () => void }) {
  const [m, setM] = useState<MailInstelling | null>(null);
  const [toon, setToon] = useState(false);
  const [adres, setAdres] = useState('');
  const [wachtwoord, setWachtwoord] = useState('');
  const [naam, setNaam] = useState('');
  const [testNaar, setTestNaar] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState(587);
  const actie = useActie();
  const { setFout } = actie;
  const neem = (x: MailInstelling) => { setM(x); setAdres(x.mailbox); setNaam(x.naam); setHost(x.host); setPort(x.port); setWachtwoord(''); setToon(!x.werkt); };
  useEffect(() => { mailbox.lees().then(neem).catch((e) => setFout(e instanceof Error ? e.message : 'Laden mislukt')); }, [setFout]);
  if (!m) return <section style={kaart}><h3 style={kop}>Mail vanuit de kassa</h3><ActieMelding actie={actie} /></section>;
  const bewaar = () => actie.doe(async () => {
    const naar = testNaar.trim() || adres.trim();
    neem(await mailbox.bewaar({ mailbox: adres, wachtwoord, naam, host, port, testNaar: naar }));
    gewijzigd();
    return `De mail werkt. Er vertrok een testmail naar ${naar}.`;
  });

  return (
    <section style={{ ...kaart, ...(m.werkt ? {} : { borderColor: '#fdba74' }) }}>
      <h3 style={kop}>Mail vanuit de kassa</h3>
      {m.werkt
        ? <p style={{ margin: '0 0 10px' }}><b style={{ color: '#166534' }}>De mail werkt.</b> Afzender: {m.mailbox ? `${m.naam}, ${m.mailbox}` : m.afzender}.{m.op && <span style={stil}> Ingesteld{m.door ? ` door ${m.door}` : ''} op {momentTekst(m.op)}.</span>}</p>
        : <p style={{ margin: '0 0 10px' }}>{m.opnieuw ? 'De mailbox moet opnieuw ingesteld worden.' : 'De kassa kan nog niet zelf mailen.'} Vul hieronder de mailbox van Combell in. De kassa test ze meteen en bewaart pas als het lukt.</p>}
      <ActieMelding actie={actie} />
      {!toon ? (
        <div style={rij}>
          <button type="button" onClick={() => { setToon(true); actie.wis(); }} style={btnGrijs}>Wijzigen of opnieuw testen</button>
          {m.bron === 'KASSA' && <button type="button" disabled={actie.bezig} onClick={() => actie.vraagEerst('De mailbox loskoppelen? De kassa kan dan niet meer mailen tot je er opnieuw een instelt.', async () => { neem(await mailbox.wis()); gewijzigd(); })} style={btnRood}>Loskoppelen</button>}
        </div>
      ) : (
        <form autoComplete="off" onSubmit={(e) => { e.preventDefault(); void bewaar(); }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
            <label style={lab}>Mailbox (volledig adres)<input inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={adres} onChange={(e) => setAdres(e.target.value)} placeholder="info@marché.eu" style={inp} /></label>
            <label style={lab}>Wachtwoord van die mailbox<input type="password" autoComplete="new-password" value={wachtwoord} onChange={(e) => setWachtwoord(e.target.value)} placeholder={m.bron === 'KASSA' ? 'Leeg laten = ongewijzigd' : ''} style={inp} /></label>
            <label style={lab}>Naam van de afzender<input value={naam} onChange={(e) => setNaam(e.target.value)} maxLength={80} style={inp} /></label>
            <label style={lab}>Testmail sturen naar<input inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={testNaar} onChange={(e) => setTestNaar(e.target.value)} placeholder="Leeg = naar de mailbox zelf" style={inp} /></label>
          </div>
          <p style={{ ...stil, margin: '8px 0' }}>Het wachtwoord is dat van de mailbox zelf, niet van je klantenzone bij Combell. Ken je het niet meer, dan geef je de mailbox een nieuw wachtwoord bij Combell onder E-mail.</p>
          <details style={{ marginBottom: 10 }}>
            <summary style={{ cursor: 'pointer', ...stil }}>Mailserver: {host}, poort {port}</summary>
            <div style={{ ...rij, marginTop: 8, alignItems: 'flex-end' }}>
              <label style={lab}>Server<input autoCapitalize="none" autoCorrect="off" spellCheck={false} value={host} onChange={(e) => setHost(e.target.value)} style={{ ...inp, width: 260 }} /></label>
              <label style={lab}>Poort<select value={port} onChange={(e) => setPort(Number(e.target.value))} style={{ ...inp, width: 100 }}>{[...new Set([587, 465, port])].map((p) => <option key={p} value={p}>{p}</option>)}</select></label>
              {(host !== m.combell.host || port !== m.combell.port) && <button type="button" onClick={() => { setHost(m.combell.host); setPort(m.combell.port); }} style={btnGrijs}>Terug naar Combell</button>}
            </div>
          </details>
          <div style={rij}>
            <button type="submit" disabled={actie.bezig || !adres.trim() || (!wachtwoord && m.bron !== 'KASSA')} style={{ ...btnGroen, ...(actie.bezig || !adres.trim() || (!wachtwoord && m.bron !== 'KASSA') ? { opacity: .5 } : {}) }}>{actie.bezig ? 'Testen…' : 'Test en bewaar'}</button>
            {m.werkt && <button type="button" onClick={() => { neem(m); actie.wis(); }} style={btnGrijs}>Sluiten</button>}
          </div>
        </form>
      )}
    </section>
  );
}
