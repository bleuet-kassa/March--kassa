import { useCallback, useEffect, useMemo, useState } from 'react';
import { feest, type Bestelling, type Klantenblad as KB, type KlantenbladArtikel } from './api';
import { aantalTekst, ActieMelding, btnGrijs, btnGroen, dagLang, drukAf, esc, inp, kaart, kop, kopje, Label, momentTekst, rij, stil, useActie, vandaag } from './basis';

// Klantenblad: per bestelling een blad voor de klant, met hoe je elk feestartikel thuis opwarmt en
// dresseert, en een dankjewel van het team. Een beheerder past de teksten aan (tabblad Klantenblad).
// Op papier komt enkel wat bewaard is: tot dan zijn de tips voorstellen die de chef nakijkt.

type BladBestelling = Pick<Bestelling, 'naam' | 'nummer' | 'afhaalDag'> & { lijnen: { productId: string | null; naam: string; aantal: number; eenheid: string }[] };
type BladTeksten = Pick<KB, 'tips' | 'dankwoord' | 'algemeen'>;

// Opmaak op papier: A4, elke bestelling op een nieuw blad. Een feestmenu met twee supplementen en het
// dankwoord passen samen op één blad.
export const KB_CSS = `
  .kb{font-family:Georgia,'Times New Roman',serif;color:#1f2937;font-size:12.5px;line-height:1.42}
  .kb+.kb{break-before:page}
  .kb-vb{font-family:Arial,Helvetica,sans-serif;text-align:center;color:#b91c1c;font-weight:bold;font-size:12px;margin:0 0 6px}
  .kb-merk{font-family:Arial,Helvetica,sans-serif;font-size:10.5px;letter-spacing:.32em;text-transform:uppercase;color:#0d4589;text-align:center;margin:0 0 4px}
  .kb-titel{font-size:23px;font-weight:normal;text-align:center;margin:0 0 3px}
  .kb-wie{font-family:Arial,Helvetica,sans-serif;text-align:center;font-size:12.5px;color:#374151;margin:0 0 12px}
  .kb-alg{border:1px solid #cbd5e1;border-radius:8px;padding:6px 11px;margin:0 0 10px;font-size:11.5px}
  .kb-h2{font-size:16px;font-weight:normal;color:#0d4589;border-bottom:1px solid #0d4589;padding-bottom:2px;margin:10px 0 6px;break-after:avoid}
  .kb-art{break-inside:avoid;margin:0 0 8px}
  .kb-naam{font-family:Arial,Helvetica,sans-serif;font-weight:bold;font-size:13px;margin:0 0 1px}
  .kb-tip b{display:block;font-family:Arial,Helvetica,sans-serif;font-size:10.5px;letter-spacing:.06em;margin-top:4px}
  .kb-tip .t,.kb-alg .t{height:4px}
  .kb-dank{break-inside:avoid;margin-top:14px;border:1.5px solid #0d4589;border-radius:12px;padding:10px 16px;font-size:13px}
  .kb-dank p{margin:0 0 6px}.kb-dank p:last-child{margin:0;font-style:italic}`;

// Tekst uit een vak op papier: elke regel apart, een kopje in hoofdletters (KOUD · FROID) vet, een lege
// regel geeft wat ruimte. Een getal blijft bij °C en kg.
export const tipHtml = (tekst: string) => tekst.trim().split('\n').map((r) => r.trim())
  .map((r) => (r ? `<div>${kopje(r) ? `<b>${esc(r)}</b>` : esc(r).replace(/(\d) (°C|kg)\b/g, '$1&nbsp;$2')}</div>` : '<div class="t"></div>')).join('');

export function klantenbladHtml(b: BladBestelling, k: BladTeksten, voorbeeld = false): string {
  // Per artikel één keer (een extra van hetzelfde artikel telt mee), in de volgorde van de bestelling.
  const per = new Map<string, { naam: string; aantal: number; eenheid: string; tip: string }>();
  for (const l of b.lijnen) {
    const tip = l.productId ? (k.tips[l.productId] ?? '').trim() : '';
    if (!l.productId || !tip) continue;
    const sleutel = `${l.productId}|${l.eenheid}`;
    const r = per.get(sleutel) ?? { naam: l.naam, aantal: 0, eenheid: l.eenheid, tip };
    r.aantal = Math.round((r.aantal + Number(l.aantal)) * 1000) / 1000;
    per.set(sleutel, r);
  }
  const artikels = [...per.values()];
  const dank = esc(k.dankwoord.trim()).replace(/\{naam\}/gi, () => esc(b.naam));
  return `<section class="kb">${voorbeeld ? '<div class="kb-vb">Voorbeeld · nog niet bewaard</div>' : ''}
    <div class="kb-merk">Bleuet · Marché</div>
    <h1 class="kb-titel">Zo geniet je thuis van je feestmaal</h1>
    <div class="kb-wie">${esc(b.naam)} · ${esc(b.nummer)}${b.afhaalDag ? ` · ${esc(dagLang(b.afhaalDag))}` : ''}</div>
    ${k.algemeen.trim() ? `<div class="kb-alg">${tipHtml(k.algemeen)}</div>` : ''}
    ${artikels.length ? `<h2 class="kb-h2">Opwarmen en dresseren</h2>${artikels.map((a) => `<div class="kb-art"><div class="kb-naam">${esc(aantalTekst(a))} ${esc(a.naam)}</div><div class="kb-tip">${tipHtml(a.tip)}</div></div>`).join('')}` : ''}
    ${dank ? `<div class="kb-dank">${dank.split(/\n\s*\n/).map((p) => `<p>${p.trim().replace(/\n/g, '<br>')}</p>`).join('')}</div>` : ''}
  </section>`;
}

// Vooraf laden: zo opent het afdrukvenster meteen bij de klik (anders houdt de browser het soms tegen).
export function useKlantenblad(): KB | null {
  const [kb, setKb] = useState<KB | null>(null);
  useEffect(() => {
    let weg = false;
    // Afhalen staat op de tablet de hele dag open: elke minuut opnieuw, zodat wat een beheerder intussen
    // bewaart mee op papier komt.
    const laad = () => { feest.klantenblad().then((x) => { if (!weg) setKb(x); }).catch(() => undefined); };
    laad();
    const t = setInterval(laad, 60_000);
    return () => { weg = true; clearInterval(t); };
  }, []);
  return kb;
}

export async function drukKlantenbladen(bs: BladBestelling[], kb: KB | null): Promise<void> {
  // Nog niet geladen of nog niet bewaard: nu ophalen (de browser kan het venster dan tegenhouden; een tweede klik lukt).
  const k = kb?.bewaard ? kb : await feest.klantenblad();
  if (!k.bewaard) throw new Error('De tips op het klantenblad zijn nog niet nagekeken. Een beheerder kijkt ze na en bewaart ze bij het tabblad Klantenblad. Daarna kan je afdrukken.');
  if (!bs.length) throw new Error('Er is geen bestelling om af te drukken.');
  drukAf(bs.length === 1 ? `Klantenblad ${bs[0].nummer}` : `Klantenbladen (${bs.length})`, bs.map((b) => klantenbladHtml(b, k)).join(''), { voet: false, css: KB_CSS });
}

// --- Teksten aanpassen ------------------------------------------------------------------------------
const VOLGORDE = ['Menu', 'Uit de zee', 'Aan tafel', 'Pakketten', 'Amuse / Hapjes'];
const rijen = (t: string) => Math.min(16, Math.max(2, t.split('\n').reduce((s, r) => s + Math.max(1, Math.ceil(r.length / 75)), 0) + 1));

export function KlantenbladInstellen({ isAdmin, alle }: { isAdmin: boolean; alle: Bestelling[] }) {
  const [kb, setKb] = useState<KB | null>(null);
  const [dankwoord, setDankwoord] = useState('');
  const [algemeen, setAlgemeen] = useState('');
  const [tips, setTips] = useState<Record<string, string>>({});
  const [veranderd, setVeranderd] = useState(false);
  const actie = useActie();
  const { setFout } = actie;
  const neem = useCallback((x: KB) => {
    setKb(x); setDankwoord(x.dankwoord); setAlgemeen(x.algemeen); setTips(Object.fromEntries(x.artikels.map((a) => [a.id, a.tip]))); setVeranderd(false);
  }, []);
  useEffect(() => { feest.klantenblad().then(neem).catch((e) => setFout(e instanceof Error ? e.message : 'Laden mislukt')); }, [neem, setFout]);
  const groepen = useMemo(() => {
    const m = new Map<string, KlantenbladArtikel[]>();
    for (const a of kb?.artikels ?? []) m.set(a.categorie, [...(m.get(a.categorie) ?? []), a]);
    const plaats = (g: string) => { const i = VOLGORDE.indexOf(g); return i < 0 ? VOLGORDE.length : i; };
    return [...m.entries()].sort(([a], [b]) => plaats(a) - plaats(b) || a.localeCompare(b, 'nl'))
      .map(([g, as]) => [g, [...as].sort((x, y) => Number(y.actief) - Number(x.actief))] as const);
  }, [kb]);
  if (!kb) return <><ActieMelding actie={actie} /><p style={stil}>Laden…</p></>;

  const metTip = kb.artikels.filter((a) => (tips[a.id] ?? '').trim()).length;
  const nieuweVoorstellen = kb.bewaard && kb.artikels.some((a) => a.voorstel);
  const bewaar = () => actie.doe(async (forceer) => {
    neem(await feest.zetKlantenblad({ dankwoord, algemeen, tips, op: kb.op, forceer }));
    return 'Bewaard. Elk klantenblad gebruikt nu deze teksten.';
  });
  // Voorbeeld met de teksten zoals ze nu op het scherm staan, voor de komende bestelling met de meeste tips.
  const voorbeeld = () => actie.doe(async () => {
    const telt = (b: Bestelling) => new Set(b.lijnen.filter((l) => l.productId && (tips[l.productId] ?? '').trim()).map((l) => l.productId)).size;
    const komend = alle.filter((b) => b.status !== 'GEANNULEERD' && (b.afhaalDag ?? '') >= vandaag()).sort((a, b) => telt(b) - telt(a))[0];
    const proef: BladBestelling = komend && telt(komend) ? komend : {
      naam: 'Familie Voorbeeld', nummer: 'F-000', afhaalDag: vandaag(),
      lijnen: kb.artikels.filter((a) => a.actief && (tips[a.id] ?? '').trim()).slice(0, 4).map((a) => ({ productId: a.id, naam: a.naam, aantal: 4, eenheid: 'STUK' })),
    };
    drukAf('Voorbeeld klantenblad', klantenbladHtml(proef, { tips, dankwoord, algemeen }, !kb.bewaard || veranderd), { voet: false, css: KB_CSS });
  });
  // Boven- en onderaan: de lijst is lang, zo zie je de knop en de melding altijd.
  const knoppen = (
    <>
      <ActieMelding actie={actie} />
      <div style={{ ...rij, margin: '4px 0 12px' }}>
        <button type="button" disabled={actie.bezig} onClick={() => void bewaar()} style={btnGroen}>{actie.bezig ? 'Bewaren…' : 'Bewaar het klantenblad'}</button>
        <button type="button" disabled={actie.bezig} onClick={() => void voorbeeld()} style={btnGrijs}>Voorbeeld afdrukken</button>
        {veranderd && <span style={{ color: '#9a3412', fontWeight: 600 }}>Nog niet bewaard</span>}
      </div>
    </>
  );

  return (
    <div>
      <p style={{ ...stil, fontSize: 14, marginTop: 0 }}>Het klantenblad steek je bij de bestelling: per artikel hoe de klant het thuis opwarmt en dresseert, en een dankjewel van het team. Afdrukken doe je bij een bestelling (knop Klantenblad) of voor een hele dag bij Afhalen.</p>
      {!isAdmin && <p style={{ ...stil, fontSize: 15 }}>Enkel een beheerder kan deze teksten wijzigen.</p>}
      {!kb.bewaard && <div role="status" style={{ background: '#fff7ed', border: '1px solid #fdba74', borderRadius: 8, padding: '10px 12px', marginBottom: 12, fontSize: 15 }}>Dit zijn <b>voorstellen</b> van de kassa. Laat de chef de tijden en temperaturen nakijken, pas aan waar nodig en bewaar. Pas daarna kan je klantenbladen afdrukken.</div>}
      {kb.bewaard && kb.op && <p style={stil}>Laatst bewaard {momentTekst(kb.op)}{kb.door ? ` door ${kb.door}` : ''}.</p>}
      {!isAdmin && <ActieMelding actie={actie} />}
      <fieldset disabled={!isAdmin} style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}>
        {knoppen}
        <section style={kaart}>
          <h3 style={kop}>Dankjewel aan de klant</h3>
          <textarea aria-label="Dankwoord" value={dankwoord} onChange={(e) => { setDankwoord(e.target.value); setVeranderd(true); }} rows={rijen(dankwoord)} maxLength={2500} style={{ ...inp, resize: 'vertical' }} />
          <div style={{ ...stil, marginTop: 4 }}>{'{naam}'} wordt de naam van de klant. Een lege regel begint een nieuwe alinea; de laatste alinea staat schuin.</div>
        </section>
        <section style={kaart}>
          <h3 style={kop}>Algemene tips</h3>
          <p style={{ ...stil, marginTop: 0 }}>Staan bovenaan elk klantenblad. Laat leeg als je ze niet wil.</p>
          <textarea aria-label="Algemene tips" value={algemeen} onChange={(e) => { setAlgemeen(e.target.value); setVeranderd(true); }} rows={rijen(algemeen)} maxLength={2500} style={{ ...inp, resize: 'vertical' }} />
        </section>
        <section style={kaart}>
          <h3 style={kop}>Tips per artikel <span style={{ ...stil, fontWeight: 400 }}>({metTip} van {kb.artikels.length} met een tip)</span></h3>
          <p style={{ ...stil, marginTop: 0 }}>Een kopje in hoofdletters op een eigen regel (zoals KOUD · FROID) staat vet op het blad. Een artikel zonder tip komt niet op het klantenblad.{nieuweVoorstellen && ' Oranje "voorstel": nog niet bewaard, komt pas op het blad als je bewaart.'}</p>
          {groepen.map(([g, as]) => (
            <div key={g} style={{ marginTop: 10 }}>
              <h4 style={{ margin: '6px 0', fontSize: 15, color: '#0d4589' }}>{g}</h4>
              {as.map((a) => (
                <div key={a.id} style={{ borderTop: '1px solid #f1f5f9', padding: '8px 0' }}>
                  <div style={{ ...rij, gap: 6, marginBottom: 4 }}><b>{a.naam}</b>{!a.actief && <span style={stil}>(niet meer actief)</span>}{a.voorstel && <Label kleur="oranje">voorstel</Label>}</div>
                  <textarea aria-label={`Tip voor ${a.naam}`} value={tips[a.id] ?? ''} onChange={(e) => { const v = e.target.value; setTips((t) => ({ ...t, [a.id]: v })); setVeranderd(true); }}
                    rows={rijen(tips[a.id] ?? '')} maxLength={4000} placeholder="Geen tip: dit artikel komt niet op het klantenblad." style={{ ...inp, fontSize: 14, resize: 'vertical' }} />
                </div>
              ))}
            </div>
          ))}
        </section>
        {knoppen}
      </fieldset>
    </div>
  );
}
