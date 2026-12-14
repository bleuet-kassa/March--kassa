import { useEffect, useState } from 'react';
import type { Ticket as KassaTicketData } from '../../api/client';
import { TicketWeergave } from '../Kassa';
import { feest, type Bestelling } from './api';
import { ActieMelding, btnGrijs, btnGroen, chip, euro, inp, lab, leesGetal, rij, sleutel, stil, useActie, wachtOpGeld, WIJZEN } from './basis';

// Een voorschot, saldo of terugbetaling echt in de kassa inslaan. De server maakt de kassaverkoop
// en haalt er af wat al eerder in de kassa kwam; hier kies je enkel het bedrag en hoe er betaald wordt.
const naam = (w: string) => WIJZEN.find(([k]) => k === w)?.[1] ?? w;
const nl = (n: number) => n.toFixed(2).replace('.', ',');
const cent = (n: number) => Math.round(n * 100);
// Een deel (of alles) hiermee, de rest met een gewone betaalwijze.
type Apart = 'CADEAUBON' | 'MAALTIJDCHEQUE';
const APART: Record<Apart, { met: string; bedrag: string }> = {
  CADEAUBON: { met: 'cadeaubon', bedrag: 'Bedrag van de cadeaubon' },
  MAALTIJDCHEQUE: { met: 'maaltijdcheques', bedrag: 'Bedrag met maaltijdcheques' },
};

export function Innen({ b, betaling, meegeven = false, vast = false, klaar, sluit }: {
  b: Bestelling;
  betaling?: { id: string; bedrag: number; wijze: string | null }; // al genoteerd, moet nog in de kassa
  meegeven?: boolean; // meteen als afgehaald aanduiden
  vast?: boolean;     // altijd het hele saldo
  klaar: (b: Bestelling, ticket: KassaTicketData) => void; sluit: () => void;
}) {
  const heel = betaling ? betaling.bedrag : b.saldo;
  const terug = heel < 0;
  const wijzen = terug ? ['CASH', 'OVERSCHRIJVING'] : ['BANCONTACT', 'CASH', 'KAART', 'QR', 'OVERSCHRIJVING'];
  const [deel, setDeel] = useState(false);
  const [tekst, setTekst] = useState('');
  const [wijze, setWijze] = useState(betaling?.wijze && wijzen.includes(betaling.wijze) ? betaling.wijze : wijzen[0]);
  const genoteerd = !terug && (betaling?.wijze === 'CADEAUBON' || betaling?.wijze === 'MAALTIJDCHEQUE') ? betaling.wijze : null;
  // Was het al zo genoteerd, dan telt het zelf mee in wat er al met maaltijdcheques betaald is.
  const mcKan = b.mcRuimte + (genoteerd === 'MAALTIJDCHEQUE' ? heel : 0);
  const [apart, setApart] = useState<Apart | null>(genoteerd);
  const [apartTekst, setApartTekst] = useState(genoteerd ? nl(heel) : '');
  const [ontvangen, setOntvangen] = useState('');
  const [sl] = useState(sleutel); // één keer innen per paneel, ook bij een dubbele klik of een haperende verbinding
  const actie = useActie();
  // Wijzigt er iets, dan geldt een open vraag ("Toch inslaan?") of fout niet meer.
  const { wis } = actie;
  useEffect(wis, [wis, deel, tekst, wijze, apart, apartTekst, ontvangen]);

  const bedrag = deel ? leesGetal(tekst) : heel;
  const apartBedrag = apart ? leesGetal(apartTekst) : 0;
  const rest = (cent(bedrag) - cent(apartBedrag || 0)) / 100;
  const kreeg = leesGetal(ontvangen);
  const cash = wijze === 'CASH' && !terug && rest > 0;
  const wissel = cash && ontvangen.trim() && Number.isFinite(kreeg) ? (cent(kreeg) - cent(rest)) / 100 : null;

  const inslaan = () => actie.doe(async (forceer) => {
    if (!Number.isFinite(bedrag) || bedrag === 0 || (!terug && bedrag < 0)) throw new Error('Geef een geldig bedrag in.');
    if (!betaling && !terug && cent(bedrag) > cent(b.saldo)) throw new Error(`Er staat maar ${euro(b.saldo)} open.`);
    if (apart && !(apartBedrag > 0)) throw new Error(`Geef het ${APART[apart].bedrag.toLowerCase()} in.`);
    if (rest < 0 && !terug) throw new Error(`${APART[apart ?? 'CADEAUBON'].bedrag}: hooguit ${euro(bedrag)}.`);
    if (apart === 'MAALTIJDCHEQUE' && !betaling && cent(apartBedrag) > cent(b.mcRuimte)) throw new Error(`Met maaltijdcheques kan hier hooguit ${euro(b.mcRuimte)}: enkel voeding telt mee.`);
    if (wissel !== null && wissel < 0) throw new Error(`Dat is ${euro(-wissel)} te weinig.`);
    const betalingen = apart ? [{ betaalwijze: apart, bedrag: apartBedrag }, ...(rest > 0 ? [{ betaalwijze: wijze, bedrag: rest }] : [])] : [{ betaalwijze: wijze, bedrag }];
    const r = await feest.innen(b.id, { ...(betaling ? { betalingId: betaling.id } : { bedrag, saldo: b.saldo }), betalingen, sleutel: sl, meegeven, forceer });
    klaar(r.bestelling, wissel !== null ? { ...r.ticket, ontvangen: kreeg, teruggeven: wissel } : r.ticket);
  });

  return (
    <div style={{ background: '#f0f7ff', border: '1px solid #bfdbfe', borderRadius: 8, padding: 12, marginTop: 8 }}>
      <div style={{ fontSize: 17, marginBottom: 8 }}>{terug ? <>Terugbetalen via de kassa: <b>{euro(-heel)}</b></> : <>In de kassa inslaan: <b>{deel ? (bedrag > 0 ? euro(bedrag) : '…') : euro(heel)}</b></>}</div>
      {!betaling && !terug && wachtOpGeld(b) && <p style={{ margin: '0 0 10px', color: '#9a3412' }}>Deze klant kreeg de vraag om over te schrijven. Kijk eerst op de rekening of het geld er al is. Zo ja, kies dan Overschrijving.</p>}
      {!vast && !betaling && !terug && (
        <div style={{ ...rij, marginBottom: 10 }}>
          <button type="button" onClick={() => setDeel(false)} style={chip(!deel)}>Alles ({euro(heel)})</button>
          <button type="button" onClick={() => setDeel(true)} style={chip(deel)}>Een voorschot</button>
          {deel && <input inputMode="decimal" autoFocus value={tekst} onChange={(e) => setTekst(e.target.value)} placeholder="Bedrag" aria-label="Bedrag van het voorschot" style={{ ...inp, width: 120 }} />}
        </div>
      )}
      {apart && (
        <div style={{ ...rij, marginBottom: 10, alignItems: 'flex-end' }}>
          <label style={lab}>{APART[apart].bedrag}<input inputMode="decimal" autoFocus={apart === 'CADEAUBON'} value={apartTekst} onChange={(e) => setApartTekst(e.target.value)} style={{ ...inp, width: 150 }} /></label>
          {apartBedrag > 0 && rest > 0 && <span style={{ paddingBottom: 9 }}>Rest: <b>{euro(rest)}</b> met</span>}
        </div>
      )}
      {apart === 'MAALTIJDCHEQUE' && !betaling && cent(b.mcRuimte) < cent(bedrag) && <p style={{ ...stil, margin: '0 0 10px' }}>Enkel voeding telt mee: hier hooguit {euro(b.mcRuimte)}.</p>}
      {(!apart || rest > 0) && <div style={{ ...rij, gap: 6, marginBottom: 10 }}>{wijzen.map((w) => <button type="button" key={w} onClick={() => setWijze(w)} style={chip(wijze === w)}>{naam(w)}</button>)}</div>}
      {cash && (
        <div style={{ ...rij, marginBottom: 10, alignItems: 'flex-end' }}>
          <label style={lab}>Ontvangen (niet verplicht)<input inputMode="decimal" value={ontvangen} onChange={(e) => setOntvangen(e.target.value)} placeholder={nl(rest)} style={{ ...inp, width: 150 }} /></label>
          {wissel !== null && <span style={{ paddingBottom: 9, fontSize: 17 }}>{wissel < 0 ? <b style={{ color: '#b91c1c' }}>{euro(-wissel)} te weinig</b> : <>Teruggeven: <b>{euro(wissel)}</b></>}</span>}
        </div>
      )}
      <ActieMelding actie={actie} />
      <div style={rij}>
        <button type="button" disabled={actie.bezig} onClick={() => void inslaan()} style={btnGroen}>{actie.bezig ? 'Bezig…' : terug ? 'Terugbetalen' : meegeven ? 'Innen en meegeven' : 'Innen'}</button>
        {!terug && (['CADEAUBON', 'MAALTIJDCHEQUE'] as const).filter((w) => w === 'CADEAUBON' || apart === w || mcKan > 0).map((w) => (
          <button type="button" key={w} disabled={actie.bezig} style={btnGrijs}
            onClick={() => {
              const nieuw = apart === w ? null : w;
              setApart(nieuw);
              // Maaltijdcheques: meteen zoveel als kan. Het bedrag van een cadeaubon staat op de bon.
              setApartTekst(nieuw === 'MAALTIJDCHEQUE' && bedrag > 0 ? nl(Math.min(bedrag, mcKan)) : '');
            }}>
            {apart === w ? 'Zonder' : 'Met'} {APART[w].met}
          </button>
        ))}
        <button type="button" disabled={actie.bezig} onClick={sluit} style={btnGrijs}>Sluiten</button>
      </div>
      {apart === 'CADEAUBON' && <p style={{ ...stil, margin: '8px 0 0' }}>Duid de bon daarna aan als ingewisseld op het scherm Cadeaubons.</p>}
    </div>
  );
}

// Het kassaticket, met het ordernummer erbij. Op een groot scherm (de kassa) drukt het vanzelf af,
// op een telefoon enkel als je erom vraagt.
export function KassaTicket({ ticket, b, nieuw, terug }: { ticket: KassaTicketData; b: Bestelling; nieuw: boolean; terug: () => void }) {
  const wissel = ticket.teruggeven ?? 0;
  return (
    <div>
      <div role="status" style={{ fontSize: 18, marginBottom: 12 }}>
        <b>{b.nummer} {b.naam}</b>{nieuw && <> · {ticket.totaal < 0 ? `${euro(-ticket.totaal)} terugbetaald` : `${euro(ticket.totaal)} in de kassa`}{b.status === 'AFGEHAALD' ? ' en afgehaald' : b.saldo > 0 ? `, nog ${euro(b.saldo)} open` : ''}</>}
        {nieuw && wissel > 0 && <div style={{ fontSize: 24, fontWeight: 800, color: '#15803d' }}>Teruggeven: {euro(wissel)}</div>}
      </div>
      <TicketWeergave ticket={{ ...ticket, verkoper: [ticket.verkoper, `bestelling ${b.nummer}`].filter(Boolean).join(' · ') }} autoPrint={nieuw && window.innerWidth >= 900} onNieuw={terug} nieuwLabel="← Terug" />
    </div>
  );
}
