import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  getProductByBarcode,
  afrekenen,
  getMeta,
  getKortingsregelingen,
  getGebruikers,
  getWeegEtiket,
  getSpeciaalProducten,
  getRekeningenKassa,
  createProduct,
  vraagDagafsluitingAan,
  getOpenAfsluitAanvraag,
  getFactuurKlanten, zetKlantGegevens, maakStatiegeldSoort, zetProductBarcode,
  type ApiFout,
  type FactuurKlant,
  type AfsluitAanvraagKort,
  type Betaalwijze,
  type Ticket as TicketData,
  type ProductVol,
  type Afdeling,
  type Kortingsregeling,
  type Gebruiker,
  type SpeciaalProduct,
  type BtwTarief,
  type Categorie,
  type ProductInput,
  type RekeningBedrijf,
} from '../api/client';
import { getVerkoper } from '../auth';
import { drukEtiketAf, parseWeegBarcode } from '../etiket';
import { DiversenKnoppen } from './kassa/Diversen';
import { MaaltijdchequesPaneel } from './kassa/Maaltijdcheques';
import { betaalNaam } from '../betaalNaam';
import { exclCent, lijnCent, stukCent } from '../kassaBedrag';
import {
  cacheProducten,
  getCachedProduct,
  getCachedProducten,
  ververCache,
  enqueue,
  isOnbereikbaar,
} from '../offline';
import { heeftRecht } from '../rechten';
import { maakZoekIndex, zoekOpNaam, zoektOpNaam, isCode } from '../kassaZoeken';
import { StartVanDeDag, moetStartschermTonen } from './StartVanDeDag';

type Lijn = {
  key: string; // stabiele identiteit (weegproducten kunnen dezelfde productId hebben)
  productId: string;
  naam: string;
  prijs: number; // incl. BTW, vóór korting
  btwPercentage: number;
  isAlcohol: boolean;
  aantal: number;
  kortingPct: number; // korting op déze lijn (0-100)
  vrijBedrag?: boolean; // "diversen"/cadeaubon: bedrag door de kassier ingetikt
  vastAantal?: boolean; // aantal/gewicht ligt vast (bv. prijs/kg) — niet wijzigbaar
  retour?: boolean; // terugname/correctie: deze lijn wordt afgetrokken (negatief)
  statiegeld?: boolean; // statiegeldlijn: vast bedrag, geen korting, geen afronding
  kg?: boolean; // per kilo verkocht (als het artikel intussen uit de lijst verdween)
  cadeaubon?: boolean; // verkochte cadeaubon: nooit korting, per stuk; krijgt een nummer in het register
};

// Het "getekende" aantal: bij een retour telt de lijn negatief mee, zodat ze
// van het totaal (en van een lopende rekening) wordt afgetrokken.
const tekenAantal = (l: Lijn) => (l.retour ? -Math.abs(l.aantal) : l.aantal);

// Rondt een prijs (in euro) naar boven af op een stap (5 cent, of 100 = hele euro)
// — op de grootte, symmetrisch voor negatieve bedragen. Zelfde logica als de
// server, zodat de kassa hetzelfde toont als wat geboekt wordt.
const rondBoven = (euro: number, stapCent: number) => {
  const cent = Math.round(euro * 100);
  const teken = cent < 0 ? -1 : 1;
  return (teken * Math.ceil(Math.abs(cent) / stapCent) * stapCent) / 100;
};
const rond5 = (euro: number) => rondBoven(euro, 5);
const rondEuro = (euro: number) => rondBoven(euro, 100);

const ADMIN_ROLLEN = ['BEHEER', 'BEHEERDER'];

// Kort waarschuwingsgeluidje (geen bestand nodig) — bv. bij een onbekende scan.
function piep() {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = 340;
    gain.gain.value = 0.08;
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.28);
    osc.onended = () => ctx.close();
  } catch { /* geluid niet beschikbaar — geen probleem */ }
}
function genKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : String(Date.now()) + Math.random().toString(16).slice(2);
}

const CASH_LIMIET = 3000;

// Eén lopend ticket. Er kunnen er meerdere tegelijk openstaan (1 scherm,
// meerdere verkopers): elk ticket heeft zijn eigen mandje en eigen verkoper.
type Bon = {
  id: string;
  verkoperId: string; // wie bedient — moet gekozen zijn vóór het afrekenen
  lijnen: Lijn[];
  betaalwijze: Betaalwijze;
  ontvangen: string;
  gekozenRegelingId: string;
  handkorting: number; // manuele korting op de hele verkoop (0-100%)
  opRekening: boolean; // "op rekening" i.p.v. direct betalen
  rekeningBedrijfId: string;
  rekeningLidId: string;
  retourModus?: boolean; // negatieve rekening: alles wat je toevoegt wordt afgetrokken (-)
  // Gesplitste betaling (max. 2 betaalwijzen, bv. cadeaubon + bancontact).
  gesplitst?: boolean;
  split1Bw?: Betaalwijze;
  split1Bedrag?: string;
  split2Bw?: Betaalwijze;
  split2Bedrag?: string;
  // Maaltijdcheques: het gekozen bedrag in cent (leeg = zoveel als kan) en hoe de rest betaald wordt.
  mcCent?: number;
  mcRest?: Betaalwijze;
  // Factuur gewenst (klant met BTW-nr): bestaand bedrijf (op-rekening-lijst) of nieuwe klant.
  factuur?: boolean;
  factuurBedrijfId?: string;
  factuurNaam?: string;
  factuurBtw?: string;
  factuurEmail?: string;
  factuurAdres?: string;
  factuurKlantId?: string; // bewaarde factuurklant (B2B of particulier)
  rekeningNieuw?: boolean; // "op rekening" voor een nieuwe klant (velden hieronder invullen)
  factuurVoornaam?: string;   // nieuwe klant op rekening: voornaam (verplicht)
  factuurAchternaam?: string; // achternaam (verplicht)
  factuurTelefoon?: string;   // telefoon (verplicht bij op rekening)
  // Prijzen van dit ticket werden aangepast (nieuwe prijs, bv. na een ingelezen factuur): blijft
  // bij dit ticket staan tot het afgerekend, gesloten of weggeklikt is.
  prijsMelding?: string;
};
function maakBon(): Bon {
  return { id: genKey(), verkoperId: '', lijnen: [], betaalwijze: 'BANCONTACT', ontvangen: '', gekozenRegelingId: '', handkorting: 0, opRekening: false, rekeningBedrijfId: '', rekeningLidId: '', retourModus: false, gesplitst: false, split1Bw: 'CADEAUBON', split1Bedrag: '', split2Bw: 'BANCONTACT', split2Bedrag: '', factuur: false, factuurBedrijfId: '', factuurNaam: '', factuurBtw: '', factuurEmail: '', factuurAdres: '', factuurKlantId: '', rekeningNieuw: false, factuurVoornaam: '', factuurAchternaam: '', factuurTelefoon: '' };
}

// Kassascherm (Fase 2): scannen, aantallen, betaalwijze, BTW-uitsplitsing,
// cash-teruggave en een ticket. Een USB-barcodescanner gedraagt zich als een
// toetsenbord: hij "typt" de code en drukt Enter — daarom vangen we Enter op.
export function Kassa() {
  const [barcode, setBarcode] = useState('');
  const [fout, setFout] = useState('');
  const [bezig, setBezig] = useState(false);
  const [ticket, setTicket] = useState<TicketData | null>(null);
  // Net verkochte cadeaubonnen: pop-up met het nummer om op de bon te schrijven (moet bevestigd worden).
  const [bonPopup, setBonPopup] = useState<{ nummer: string; bedrag: number }[] | null>(null);
  // Tegel-kassa: producten + afdelingen, gekozen afdeling/categorie, weegmodal.
  const [producten, setProducten] = useState<ProductVol[]>(getCachedProducten());
  const [afdelingen, setAfdelingen] = useState<Afdeling[]>([]);
  const [afdId, setAfdId] = useState('');
  const [catId, setCatId] = useState<string | null>(null);
  const [weegProduct, setWeegProduct] = useState<ProductVol | null>(null);
  // Kortingsregelingen (personeel / friends & family) — enkel voor beheerders.
  const [regelingen, setRegelingen] = useState<Kortingsregeling[]>([]);
  // Verkopers voor de naam-keuze per ticket.
  const [verkopers, setVerkopers] = useState<Gebruiker[]>([]);
  // "Diversen"/cadeaubon-knoppen (vrij bedrag aan een vaste BTW-voet).
  const [speciaal, setSpeciaal] = useState<SpeciaalProduct[]>([]);
  // Welk "diversen"-product krijgt een bedrag ingetikt (opent het cijferklavier).
  const [vrijProduct, setVrijProduct] = useState<SpeciaalProduct | null>(null);
  // Gescande barcode die (nog) niet in het systeem zit -> toont een pop-up.
  const [onbekendeBarcode, setOnbekendeBarcode] = useState<string | null>(null);
  // Nieuw-artikel-flow (afdeling kiezen -> barcode scannen -> aanmaken).
  const [btwTarieven, setBtwTarieven] = useState<BtwTarief[]>([]);
  const [metaCategorieen, setMetaCategorieen] = useState<Categorie[]>([]);
  // null = dicht; anders de (eventueel al ingevulde) start-barcode.
  const [nieuwArtikel, setNieuwArtikel] = useState<string | null>(null);
  const [koppelCode, setKoppelCode] = useState<string | null>(null); // onbekende code koppelen aan een bestaand artikel
  const [koppelScan, setKoppelScan] = useState(false); // er werd gescand terwijl het koppelvenster openstond
  // Cijferklavier voor het cash-ontvangen bedrag (touchscreen).
  const [ontvangstKlavier, setOntvangstKlavier] = useState(false);
  const [splitKlavier, setSplitKlavier] = useState<1 | 2 | null>(null); // welk split-bedrag met het cijferklavier
  const [mcKlavier, setMcKlavier] = useState(false); // ander bedrag met maaltijdcheques
  // Laatste poging per ticket. Nog eens op Afrekenen na een serverfout gaat met dezelfde sleutel, zodat
  // een verkoop die toch doorkwam niet dubbel geboekt wordt. Verandert het ticket, dan is het een nieuwe.
  const pogingen = useRef(new Map<string, { inhoud: string; sleutel: string }>());
  // Cijferklavier voor de manuele korting (%).
  const [kortingKlavier, setKortingKlavier] = useState(false);
  // Welke lijn krijgt een lijnkorting via het klavier (key van de lijn).
  const [kortingLijn, setKortingLijn] = useState<string | null>(null);
  const [aantalLijn, setAantalLijn] = useState<string | null>(null);
  // Bedrijven met leden voor "op rekening".
  const [rekeningBedrijven, setRekeningBedrijven] = useState<RekeningBedrijf[]>([]);
  const [factuurKlanten, setFactuurKlanten] = useState<FactuurKlant[]>([]); // bewaarde klanten (met BTW-nr = bedrijf, zonder = particulier)
  // E-mail van een bewaarde klant aanvullen vanuit de kassa (voor de maandelijkse rekening).
  const [klantEmailBewerk, setKlantEmailBewerk] = useState<Record<string, string>>({});
  async function bewaarKlantEmail(klantId: string, email: string) {
    const k = factuurKlanten.find((x) => x.id === klantId);
    if (!k || (k.email ?? '') === email.trim()) return;
    try {
      const bij = await zetKlantGegevens(klantId, { email: email.trim() || null });
      setFactuurKlanten(factuurKlanten.map((x) => (x.id === klantId ? { ...x, email: bij.email } : x)));
    } catch (e) { setFout(e instanceof Error ? e.message : 'E-mail bewaren mislukt'); }
  }
  // Meerdere tickets tegelijk open; elk een eigen mandje + verkoper.
  const [bonnen, setBonnen] = useState<Bon[]>(() => [maakBon()]);
  const [actiefId, setActiefId] = useState<string>('');
  // Startscherm met de spreuk van de dag: één keer per dag per toestel.
  const [startscherm, setStartscherm] = useState<boolean>(() => moetStartschermTonen());
  const inputRef = useRef<HTMLInputElement>(null);
  const scanRef = useRef<(code: string, viaEnter?: boolean) => void>(() => {});
  const scanTimer = useRef<number | undefined>(undefined);
  // Zoeken op naam in het scanvak (op de lokale productcache, dus ook offline). De lijst volgt
  // het vak met een korte vertraging, zodat een scanner (supersnel getypte cijfers) geen lijst
  // laat flikkeren.
  const [zoekTekst, setZoekTekst] = useState('');
  const [zoekOpen, setZoekOpen] = useState(false);
  const [gekozen, setGekozen] = useState(-1); // met ↑/↓ aangeduide treffer
  const blurTimer = useRef<number | undefined>(undefined);
  const lijstRef = useRef<HTMLDivElement>(null);
  // Een scanner typt supersnel (< 50 ms per teken): zo herkennen we een scan, ook als er nog
  // zoektekst in het vak staat. Die oude tekst valt dan weg; enkel de gescande code telt.
  const burst = useRef({ laatst: 0, aantal: 0 });
  const zoekIndex = useMemo(() => maakZoekIndex(producten), [producten]);
  useEffect(() => {
    const t = window.setTimeout(() => setZoekTekst(barcode), 100);
    return () => window.clearTimeout(t);
  }, [barcode]);
  const zoek = useMemo(() => zoekOpNaam(zoekIndex, zoekTekst), [zoekIndex, zoekTekst]);
  const toonZoek = zoekOpen && zoektOpNaam(barcode) && zoek.treffers.length > 0;
  const geenTreffer = zoekOpen && zoektOpNaam(barcode) && zoekTekst === barcode && zoek.treffers.length === 0 && /[^\d\s]/.test(barcode);
  // De aangeduide treffer zichtbaar houden in de lijst (enkel de lijst scrollt, nooit de pagina).
  useEffect(() => {
    const lijst = lijstRef.current;
    const rij = gekozen >= 0 ? (lijst?.children[gekozen] as HTMLElement | undefined) : undefined;
    if (!lijst || !rij) return;
    if (rij.offsetTop < lijst.scrollTop) lijst.scrollTop = rij.offsetTop;
    else if (rij.offsetTop + rij.offsetHeight > lijst.scrollTop + lijst.clientHeight) lijst.scrollTop = rij.offsetTop + rij.offsetHeight - lijst.clientHeight;
  }, [gekozen]);
  const verkoper = getVerkoper();
  // Kortingsregelingen (personeel/F&F) toepassen: toegang "kortingen" (beheerder heeft alles).
  const isAdmin = ADMIN_ROLLEN.includes((verkoper?.rol ?? '').toUpperCase()) || heeftRecht('kortingen');

  // Het actieve ticket + afgeleide waarden. Wrapper-setters schrijven telkens
  // naar het actieve ticket, zodat de bestaande code (lijnen, betaalwijze, …)
  // ongewijzigd kan blijven werken.
  const bon = bonnen.find((b) => b.id === actiefId) ?? bonnen[0];
  const lijnen = bon.lijnen;
  const betaalwijze = bon.betaalwijze;
  const ontvangen = bon.ontvangen;
  const gekozenRegelingId = bon.gekozenRegelingId;
  const retourModus = bon.retourModus ?? false; // negatieve rekening: nieuwe lijnen worden afgetrokken

  function patchBon(id: string, patch: Partial<Bon>) {
    setBonnen((bs) => bs.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  }
  // Terwijl een ticket afgerekend wordt, komt er niets meer bij: dat zou mee verdwijnen zonder dat het
  // betaald is. Hetzelfde voor een scan die pas klaar is als het ticket al weg is.
  const afrekenBon = useRef<string | null>(null);
  const [gemist, setGemist] = useState(false);
  function setLijnen(updater: Lijn[] | ((l: Lijn[]) => Lijn[])) {
    if (afrekenBon.current === bon.id || !bonnenRef.current.some((b) => b.id === bon.id)) { piep(); setGemist(true); return; }
    setBonnen((bs) => bs.map((b) => (b.id === bon.id
      ? { ...b, lijnen: typeof updater === 'function' ? updater(b.lijnen) : updater }
      : b)));
  }
  const setBetaalwijze = (v: Betaalwijze) => patchBon(bon.id, { betaalwijze: v });
  const setOntvangen = (v: string) => patchBon(bon.id, { ontvangen: v });
  const setGekozenRegelingId = (v: string) => patchBon(bon.id, { gekozenRegelingId: v });

  // Als het actiefId nog niet (meer) bestaat, val terug op het eerste ticket.
  useEffect(() => {
    if (!bonnen.some((b) => b.id === actiefId)) setActiefId(bonnen[0]?.id ?? '');
  }, [bonnen, actiefId]);

  function nieuwBon() {
    const b = maakBon();
    setBonnen((bs) => [...bs, b]);
    setActiefId(b.id);
    setCatId(null);
  }
  function sluitBon(id: string) {
    const doelwit = bonnen.find((b) => b.id === id);
    if (doelwit && doelwit.lijnen.length > 0 && !window.confirm('Dit ticket heeft nog artikels. Sluiten?')) return;
    setBonnen((bs) => {
      const rest = bs.filter((b) => b.id !== id);
      return rest.length ? rest : [maakBon()];
    });
  }

  useEffect(() => {
    if (!ticket) inputRef.current?.focus();
  }, [ticket]);

  // Ververs de lokale productcache (voor scannen én de tegels) + afdelingen,
  // verkopers, kortingen, speciale knoppen en lopende rekeningen. Herbruikbaar
  // via de "Vernieuwen"-knop, zodat het touchscreen zonder F5 kan verversen.
  async function laadData() {
    await ververCache();
    const lijst = getCachedProducten();
    setProducten(lijst);
    pasPrijzenToe(lijst);
    getMeta().then((m) => { setAfdelingen(m.afdelingen); setBtwTarieven(m.btwTarieven); setMetaCategorieen(m.categorieen); }).catch(() => {});
    // Kortingsregelingen enkel voor beheerders (endpoint is admin-only).
    if (isAdmin) getKortingsregelingen().then((r) => setRegelingen(Array.isArray(r) ? r : [])).catch(() => {});
    getGebruikers().then(setVerkopers).catch(() => {});
    getSpeciaalProducten().then((s) => setSpeciaal(Array.isArray(s) ? s : [])).catch(() => {});
    getRekeningenKassa().then((r) => setRekeningBedrijven(Array.isArray(r) ? r : [])).catch(() => {});
    getFactuurKlanten().then((k) => setFactuurKlanten(Array.isArray(k) ? k : [])).catch(() => {});
  }
  useEffect(() => { laadData(); }, []);

  // Nieuwe prijzen (bv. na een ingelezen factuur) op de open tickets zetten, zodat het scherm toont
  // wat de server zal aanrekenen (die rekent altijd met de prijs van dat moment). Vrije bedragen en
  // cadeaubonnen blijven zoals ingetikt.
  const bonnenRef = useRef(bonnen);
  bonnenRef.current = bonnen;
  function pasPrijzenToe(lijst: ProductVol[]) {
    zetPrijzen(new Map(lijst.map((p) => [p.id, p.eenheid === 'KG' || p.isStatiegeld ? Number(p.verkoopprijs) : rond5(Number(p.verkoopprijs))])));
  }
  // De server weigerde af te rekenen omdat een prijs intussen wijzigde, en stuurde de nieuwe prijzen
  // mee: die meteen overnemen, op de tickets en in de lokale lijst. Zo lukt de volgende poging ook
  // als de lijst niet ververst raakt (zwakke wifi) of het artikel intussen verwijderd is.
  function neemServerPrijzen(nieuw: { productId: string; prijs: number }[]) {
    const perId = new Map(nieuw.map((x) => [x.productId, x.prijs]));
    cacheProducten(getCachedProducten().map((p) => (perId.has(p.id) ? { ...p, verkoopprijs: String(perId.get(p.id)) } : p)));
    setProducten(getCachedProducten());
    zetPrijzen(perId);
  }
  function zetPrijzen(perId: Map<string, number>) {
    const nieuwePrijs = (l: Lijn) => {
      if (l.vrijBedrag || l.cadeaubon) return null;
      const prijs = perId.get(l.productId);
      return prijs == null || Math.abs(prijs - l.prijs) < 0.0001 ? null : prijs;
    };
    const euroKort = (n: number) => `€ ${n.toFixed(2).replace('.', ',')}`;
    // De melding per ticket: wat er op dát ticket veranderde.
    const meldingVan = (b: Bon) => {
      const regels = [...new Set(b.lijnen.flatMap((l) => {
        const prijs = nieuwePrijs(l);
        return prijs == null ? [] : [`${l.naam} ${euroKort(l.prijs)} → ${euroKort(prijs)}`];
      }))];
      return regels.length ? `Prijs aangepast: ${regels.slice(0, 3).join(' · ')}${regels.length > 3 ? ` en nog ${regels.length - 3}` : ''}` : null;
    };
    if (!bonnenRef.current.some((b) => meldingVan(b) != null)) return;
    setBonnen((bs) => bs.map((b) => {
      const melding = meldingVan(b);
      if (melding == null) return b;
      return { ...b, prijsMelding: melding, lijnen: b.lijnen.map((l) => { const prijs = nieuwePrijs(l); return prijs == null ? l : { ...l, prijs }; }) };
    }));
    piep(); // niet ongemerkt: het totaal veranderde
  }
  // De productcache opnieuw lezen (na een verversing) en nieuwe prijzen op de open tickets zetten.
  function neemCache() {
    const lijst = getCachedProducten();
    setProducten(lijst);
    pasPrijzenToe(lijst);
  }
  // Nieuwe prijzen komen vanzelf binnen: om de 2 minuten, als de kassa weer in beeld komt, en
  // meteen als een ander tabblad op deze pc de artikels ververste (bv. na een ingelezen factuur).
  useEffect(() => {
    let actief = true;
    const neem = () => { const lijst = getCachedProducten(); setProducten(lijst); pasPrijzenToe(lijst); };
    const ververs = async () => { await ververCache(); if (actief) neem(); };
    const t = window.setInterval(() => { void ververs(); }, 120_000);
    const zichtbaar = () => { if (document.visibilityState === 'visible') void ververs(); };
    const opslag = (e: StorageEvent) => { if (e.key === 'kassa.producten.cache' && actief) neem(); };
    document.addEventListener('visibilitychange', zichtbaar);
    window.addEventListener('storage', opslag);
    return () => {
      actief = false;
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', zichtbaar);
      window.removeEventListener('storage', opslag);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Een kortingsgroep die intussen verwijderd werd (na Vernieuwen): niet stil laten wegvallen van
  // een open ticket, maar melden dat die korting er niet meer op staat.
  useEffect(() => {
    const bestaat = (id: string) => regelingen.some((r) => r.id === id);
    if (!bonnen.some((b) => b.gekozenRegelingId && !bestaat(b.gekozenRegelingId))) return;
    setBonnen((bs) => bs.map((b) => (b.gekozenRegelingId && !bestaat(b.gekozenRegelingId) ? { ...b, gekozenRegelingId: '' } : b)));
    setFout('Een gekozen kortingsgroep bestaat niet meer: die korting staat niet meer op het open ticket.');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regelingen]);

  // Toont kort een bevestiging na het handmatig verversen.
  const [vernieuwd, setVernieuwd] = useState(false);

  // Dagafsluiting aanvragen: de beheerder krijgt een pushmelding op de telefoon
  // en bevestigt daar; pas dan wordt de dag geregistreerd. We tonen of er al
  // een aanvraag openstaat (elke 45 s ververst).
  const [afsluitAanvraag, setAfsluitAanvraag] = useState<AfsluitAanvraagKort | null>(null);
  const [afsluitBezig, setAfsluitBezig] = useState(false);
  useEffect(() => {
    let actief = true;
    const laad = () => getOpenAfsluitAanvraag().then((r) => { if (actief) setAfsluitAanvraag(r.aanvraag); }).catch(() => undefined);
    laad();
    const t = setInterval(laad, 45_000);
    return () => { actief = false; clearInterval(t); };
  }, []);
  async function vraagAfsluitingAan() {
    const herinnering = !!afsluitAanvraag;
    if (!window.confirm(herinnering
      ? 'Er wacht al een aanvraag op de beheerder. Nog eens een melding sturen?'
      : 'De dagafsluiting aanvragen?\n\nDe beheerder krijgt een melding op de telefoon en bevestigt; pas dan wordt de dag afgesloten.')) return;
    setAfsluitBezig(true);
    try {
      const r = await vraagDagafsluitingAan();
      setAfsluitAanvraag(r);
      window.alert(r.push.toestellen === 0
        ? 'Aanvraag geregistreerd, maar er is nog geen telefoon aangemeld voor meldingen.\nDe beheerder kan dit inschakelen via Beheerder → Instellingen → "Meldingen op je telefoon".'
        : `Melding verstuurd naar ${r.push.verstuurd} toestel(len). Zodra de beheerder bevestigt, is de dag afgesloten.`);
    } catch (e) { window.alert(e instanceof Error ? e.message : 'Aanvragen mislukt'); }
    finally { setAfsluitBezig(false); }
  }
  async function vernieuwNu() {
    await laadData();
    setVernieuwd(true);
    window.setTimeout(() => setVernieuwd(false), 1500);
  }

  // Globale barcodescanner-opvang: een scanner "typt" de code supersnel en sluit
  // af met Enter. We vangen dat overal op (behalve wanneer je in een tekstveld
  // typt), zodat scannen werkt ongeacht waar de focus staat — handig op touch.
  useEffect(() => {
    let buf = '';
    let last = 0;
    let timer: number | undefined;
    const verwerk = (viaEnter: boolean) => { if (buf.length >= 4) { const code = buf; buf = ''; scanRef.current(code, viaEnter); } };
    function onKey(e: KeyboardEvent) {
      const el = document.activeElement as HTMLElement | null;
      if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return; // handmatig typen met rust laten
      const nu = Date.now();
      if (nu - last > 120) buf = ''; // trage toets = nieuwe reeks (geen scanner)
      last = nu;
      if (timer) window.clearTimeout(timer);
      if (e.key === 'Enter') { verwerk(true); return; }
      if (e.key.length === 1) buf += e.key;
      timer = window.setTimeout(() => verwerk(false), 150); // scanner zonder Enter -> na korte pauze
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // "Diversen"/cadeaubon: open het cijferklavier voor dit product.
  function voegVrijBedrag(sp: SpeciaalProduct) {
    setFout('');
    setVrijProduct(sp);
  }
  // Bevestigd bedrag uit het klavier -> vrij-bedrag-lijn toevoegen.
  function voegVrijBedragToe(sp: SpeciaalProduct, bedrag: number, aantal = 1) {
    setLijnen((l) => [
      ...l,
      {
        key: genKey(),
        productId: sp.id,
        naam: sp.naam,
        prijs: sp.interneCode === 'CADEAU' ? rondEuro(bedrag) : rond5(bedrag), // cadeaubon: hele euro · diversen: 5 cent
        btwPercentage: Number(sp.btwTarief.percentage),
        isAlcohol: false,
        aantal: aantal > 0 ? aantal : 1,
        kortingPct: 0,
        vrijBedrag: true,
        retour: retourModus,
        cadeaubon: sp.interneCode === 'CADEAU',
      },
    ]);
    setVrijProduct(null);
  }

  // Voegt een product toe aan het ticket. Weegproducten (eenheid KG) krijgen
  // een gewicht (in kg) als aantal; stukproducten tellen op.
  function voegToe(p: ProductVol, aantal: number, weeg = false) {
    if (p.isAlcohol) {
      const ok = window.confirm('Alcohol: klant 16+ (wijn/bier) of 18+ (sterke drank)?');
      if (!ok) return;
    }
    setLijnen((l) => {
      let nieuw: Lijn[];
      // Losse stukproducten zonder eigen korting tellen we samen — maar enkel
      // met een lijn van hetzelfde teken (gewone verkoop bij verkoop, retour bij retour).
      const bestaat = weeg ? undefined : l.find((x) => x.productId === p.id && x.kortingPct === 0 && !!x.retour === retourModus);
      if (bestaat) nieuw = l.map((x) => (x === bestaat ? { ...x, aantal: x.aantal + aantal } : x));
      else nieuw = [
        ...l,
        {
          key: genKey(),
          productId: p.id,
          naam: p.naam,
          prijs: weeg || p.eenheid === 'KG' || p.isStatiegeld ? Number(p.verkoopprijs) : rond5(Number(p.verkoopprijs)), // stuk: stukprijs op 5 cent; weegartikel: prijs/kg ongewijzigd (lijntotaal wordt afgerond, zoals de server); statiegeld: exact
          btwPercentage: Number(p.btwTarief.percentage),
          isAlcohol: p.isAlcohol,
          aantal,
          kortingPct: 0,
          retour: retourModus,
          statiegeld: !!p.isStatiegeld,
          kg: p.eenheid === 'KG',
        },
      ];
      // Artikel met statiegeld: het statiegeld komt automatisch mee op het ticket.
      return weeg ? nieuw : pasStatiegeldAan(nieuw, p, aantal, retourModus);
    });
  }

  // Statiegeld volgt het artikel: past de statiegeldlijn (zelfde teken) aan met `delta` stuks.
  function pasStatiegeldAan(l: Lijn[], p: ProductVol | undefined, delta: number, retour: boolean): Lijn[] {
    const sp = p?.statiegeldProductId ? producten.find((x) => x.id === p.statiegeldProductId) : undefined;
    if (!sp || !delta) return l;
    const bestaat = l.find((x) => x.statiegeld && x.productId === sp.id && !!x.retour === retour);
    if (bestaat) {
      return l
        .map((x) => (x === bestaat ? { ...x, aantal: Math.round((x.aantal + delta) * 1000) / 1000 } : x))
        .filter((x) => x.aantal > 0);
    }
    if (delta < 0) return l;
    return [...l, { key: genKey(), productId: sp.id, naam: sp.naam, prijs: Number(sp.verkoopprijs), btwPercentage: Number(sp.btwTarief.percentage), isAlcohol: false, aantal: delta, kortingPct: 0, retour, statiegeld: true }];
  }
  const productVanLijn = (x: Lijn) => (x.statiegeld ? undefined : producten.find((p) => p.id === x.productId));

  // Leeggoed terug: per statiegeldsoort het aantal -> negatieve statiegeldlijnen op het ticket.
  const statiegeldSoorten = useMemo(
    () => producten.filter((p) => p.isStatiegeld).sort((a, b) => Number(a.verkoopprijs) - Number(b.verkoopprijs) || a.naam.localeCompare(b.naam)),
    [producten],
  );
  const [leeggoedOpen, setLeeggoedOpen] = useState(false);
  const [leegTelling, setLeegTelling] = useState<Record<string, number>>({});
  const [nieuweSoort, setNieuweSoort] = useState({ naam: '', bedrag: '' });
  const leegTotaal = statiegeldSoorten.reduce((s, sp) => s + (leegTelling[sp.id] ?? 0) * Number(sp.verkoopprijs), 0);
  function leeggoedBevestig() {
    setLijnen((l) => {
      let nieuw = l;
      for (const sp of statiegeldSoorten) {
        const n = leegTelling[sp.id] ?? 0;
        if (n <= 0) continue;
        const bestaat = nieuw.find((x) => x.statiegeld && x.productId === sp.id && x.retour);
        nieuw = bestaat
          ? nieuw.map((x) => (x === bestaat ? { ...x, aantal: x.aantal + n } : x))
          : [...nieuw, { key: genKey(), productId: sp.id, naam: `${sp.naam} (leeggoed terug)`, prijs: Number(sp.verkoopprijs), btwPercentage: Number(sp.btwTarief.percentage), isAlcohol: false, aantal: n, kortingPct: 0, retour: true, statiegeld: true }];
      }
      return nieuw;
    });
    setLeegTelling({}); setLeeggoedOpen(false);
  }
  async function maakNieuweSoort() {
    const bedrag = Number(nieuweSoort.bedrag.replace(',', '.'));
    if (!nieuweSoort.naam.trim() || !(bedrag > 0)) { setFout('Geef een naam en een bedrag voor de nieuwe statiegeldsoort.'); return; }
    try {
      await maakStatiegeldSoort(nieuweSoort.naam.trim(), bedrag);
      await ververCache();
      neemCache();
      setNieuweSoort({ naam: '', bedrag: '' }); setFout('');
    } catch (e) { setFout(e instanceof Error ? e.message : 'Statiegeldsoort aanmaken mislukt'); }
  }

  // Klik op een producttegel: weegproduct -> gewicht vragen; anders 1 stuk.
  function kiesProduct(p: ProductVol) {
    if (p.eenheid === 'KG') setWeegProduct(p);
    else voegToe(p, 1);
  }

  // Nieuw artikel aangemaakt vanuit de kassa: cache verversen (zodat scannen het
  // meteen vindt) en desgewenst op het ticket zetten.
  async function artikelAangemaakt(p: ProductVol, opTicket: boolean) {
    await ververCache();
    neemCache();
    if (opTicket) voegToe(p, 1);
    setNieuwArtikel(null);
  }

  // Een onbekende streepjescode gekoppeld aan een bestaand artikel: het artikel op het ticket
  // zetten (er werd gescand om het te verkopen) en dan pas de cache verversen. Niet omgekeerd:
  // tijdens het verversen kan er al afgerekend of nog eens gescand worden.
  async function codeGekoppeld(p: ProductVol) {
    setKoppelCode(null); setKoppelScan(false);
    kiesProduct(p);
    inputRef.current?.focus();
    await ververCache();
    neemCache();
  }

  // Verwerkt één gescande/ingetikte code (barcode of weeg-etiket).
  async function scanCode(rawCode: string) {
    const code = rawCode.trim();
    if (!code) return;
    setFout('');
    setOnbekendeBarcode(null);

    // Weeg-etiketbarcode (prefix 21)? Zoek het weegproduct en voeg het gewogen
    // artikel toe met het gewicht uit de barcode.
    const weeg = parseWeegBarcode(code);
    if (weeg) {
      const wp = producten.find((x) => x.weegNummer === weeg.weegNummer);
      if (wp) voegToe(wp, Math.round((weeg.gram / 1000) * 1000) / 1000, true);
      else setFout(`Onbekend weeg-etiket (nr ${weeg.weegNummer})`);
      return;
    }

    // Eerst de lokale cache (werkt offline); enkel als de server bereikbaar is
    // en het product niet gecached is, vragen we het online op.
    let p = getCachedProduct(code);
    if (!p && navigator.onLine) {
      try { p = (await getProductByBarcode(code)) as ProductVol; } catch { /* laat p leeg */ }
    }
    if (!p) { setOnbekendeBarcode(code); piep(); return; }
    voegToe(p, 1);
  }

  // Enter in het scanvak: een aangeduide treffer, anders een barcode of weeg-etiket, anders de naam.
  async function bijEnter() {
    if (scanTimer.current) window.clearTimeout(scanTimer.current);
    const tekst = barcode.trim();
    if (!tekst) return;
    const getoond = toonZoek ? zoek.treffers : [];
    if (gekozen >= 0 && getoond[gekozen]) { kiesGezocht(getoond[gekozen]); return; }
    if (isCode(tekst, producten)) { await scanCode(tekst); setBarcode(''); return; }
    const r = zoekOpNaam(zoekIndex, tekst);
    if (r.enige) { kiesGezocht(r.enige); return; }
    // Treffers, maar niet eenduidig: de lijst meteen tonen met de eerste aangeduid (Enter = die).
    if (r.treffers.length > 0) { setZoekTekst(barcode); setZoekOpen(true); setGekozen(0); return; }
    // Barcode achter tekst die niet als scan herkend werd (bv. geplakt): een EAN-/UPC-staart.
    const staart = tekst.match(/\D(\d{8}|\d{12,13})$/)?.[1];
    if (staart) { await scanCode(staart); setBarcode(''); return; }
    // Geen naam, wel een code (een cijfer, geen spatie; bv. "4711" of "AB12CD"): zoals vroeger in
    // de lokale cache en online opzoeken, anders de pop-up "Onbekende barcode".
    if (/\d/.test(tekst) && !/\s/.test(tekst)) { await scanCode(tekst); setBarcode(''); return; }
    piep(); // niets gevonden: de melding staat onder het vak, de tekst blijft om te verbeteren
  }
  // Scanner zonder Enter-suffix: verwerk de code zodra het typen ~150ms stilvalt. Enkel voor een
  // reeks cijfers of een gekende barcode: een naam wordt nooit als barcode verwerkt.
  function onBarcodeChange(ruw: string) {
    const b = burst.current;
    // Snelle reeks van minstens 6 tekens achter bestaande tekst = een scan: de oude tekst valt weg.
    const v = b.aantal >= 6 && ruw.length > b.aantal && performance.now() - b.laatst < 100 ? ruw.slice(-b.aantal) : ruw;
    setBarcode(v);
    setGekozen(-1);
    setZoekOpen(true);
    if (scanTimer.current) window.clearTimeout(scanTimer.current);
    const val = v.trim();
    if (val.length >= 6 && isCode(val, producten)) {
      scanTimer.current = window.setTimeout(() => { scanRef.current(val); setBarcode(''); }, 150);
    }
  }
  // Artikel gekozen uit de zoeklijst: zoals een tik op de tegel (weegartikel: gewicht vragen).
  function kiesGezocht(p: ProductVol) {
    if (scanTimer.current) window.clearTimeout(scanTimer.current);
    setBarcode(''); setZoekTekst(''); setGekozen(-1); setFout('');
    kiesProduct(p);
    inputRef.current?.focus();
  }
  // Weegvenster dicht (toegevoegd, geannuleerd of etiket afgedrukt): terug naar het scanvak.
  function sluitWeeg() {
    setWeegProduct(null);
    inputRef.current?.focus();
  }
  // Staat er een venster open (ticket, weegvenster, klavier, nieuw artikel...)? Dan geen getypte
  // tekst naar het scanvak erachter sturen.
  const vensterOpen = !!ticket || startscherm || !!weegProduct || !!vrijProduct || nieuwArtikel !== null || koppelCode !== null || leeggoedOpen
    || ontvangstKlavier || splitKlavier !== null || mcKlavier || kortingKlavier || kortingLijn !== null || aantalLijn !== null || !!bonPopup;
  // Steeds de nieuwste scanCode (met het actieve ticket) voor de globale opvang. Snel getypte
  // letters zonder Enter die geen gekende barcode zijn, gaan naar het zoekvak in plaats van
  // "Onbekende barcode". Met Enter (zoals een scanner) blijft het een scan: een onbekende
  // alfanumerieke barcode geeft dan nog altijd de pop-up om het artikel aan te maken.
  scanRef.current = (code: string, viaEnter = false) => {
    // Tijdens het koppelen van een streepjescode: geen scans verwerken (een tweede scan van
    // hetzelfde product zou anders tegelijk met de koppeling lopen).
    if (koppelCode !== null) { piep(); setKoppelScan(true); return; }
    if (!viaEnter && /\D/.test(code.trim()) && !isCode(code, producten)) {
      if (vensterOpen) return;
      setOnbekendeBarcode(null); // er wordt op naam gezocht: de pop-up van een vorige scan mag weg
      setBarcode(code.trim()); setGekozen(-1); setZoekOpen(true); inputRef.current?.focus();
      return;
    }
    void scanCode(code);
  };

  // Vraagt de etiketgegevens op en opent het printvenster (Zebra/gewone printer).
  async function etiketAfdrukken(p: ProductVol, kg: number) {
    try {
      const e = await getWeegEtiket(p.id, kg);
      drukEtiketAf({ naam: e.naam, weegNummer: e.weegNummer, eenheidsprijs: e.eenheidsprijs, gewicht: e.gewicht, prijs: e.prijs, barcode: e.barcode });
      // Vernieuw de cache zodat het nieuwe weegnummer lokaal bekend is (voor scannen).
      ververCache().then(() => neemCache());
      sluitWeeg();
    } catch (err) {
      setFout(err instanceof Error ? err.message : 'Etiket afdrukken mislukt');
    }
  }

  function wijzigAantal(key: string, delta: number) {
    setLijnen((l) => {
      const x0 = l.find((x) => x.key === key);
      const nieuw = l
        .map((x) => (x.key === key ? { ...x, aantal: Math.round((x.aantal + delta) * 1000) / 1000 } : x))
        .filter((x) => x.aantal > 0);
      if (!x0) return nieuw;
      // Het statiegeld volgt het artikel (verdwijnt de lijn, dan ook haar statiegeld).
      const echt = x0.aantal + delta <= 0 ? -x0.aantal : delta;
      return pasStatiegeldAan(nieuw, productVanLijn(x0), echt, !!x0.retour);
    });
  }

  // Direct een aantal invoeren (handig voor gewichten, bv. 0,750 kg).
  function zetAantal(key: string, waarde: string) {
    const ingetikt = Number(waarde.replace(',', '.'));
    if (Number.isNaN(ingetikt)) return;
    setLijnen((l) => {
      const x0 = l.find((x) => x.key === key);
      // Cadeaubonnen per stuk: elke bon krijgt een eigen nummer.
      const n = x0?.cadeaubon ? Math.max(1, Math.floor(ingetikt)) : ingetikt;
      const nieuw = l.map((x) => (x.key === key ? { ...x, aantal: n } : x));
      return x0 ? pasStatiegeldAan(nieuw, productVanLijn(x0), n - x0.aantal, !!x0.retour) : nieuw;
    });
  }

  // Korting per lijn (0-100%), begrensd.
  function zetKorting(key: string, waarde: string) {
    const n = Math.min(100, Math.max(0, Number(waarde.replace(',', '.')) || 0));
    setLijnen((l) => l.map((x) => (x.key === key ? { ...x, kortingPct: n } : x)));
  }

  function verwijder(key: string) {
    setLijnen((l) => {
      const x0 = l.find((x) => x.key === key);
      const nieuw = l.filter((x) => x.key !== key);
      return x0 ? pasStatiegeldAan(nieuw, productVanLijn(x0), -x0.aantal, !!x0.retour) : nieuw;
    });
  }

  // Retour/terugname: zet deze lijn op negatief (of terug op positief). Handig om
  // een verkeerd aangeslagen artikel of diverse af te trekken van (o.a.) de rekening.
  function wisselRetour(key: string) {
    setLijnen((l) => {
      const x0 = l.find((x) => x.key === key);
      const nieuw = l.map((x) => (x.key === key ? { ...x, retour: !x.retour } : x));
      if (!x0) return nieuw;
      // Het statiegeld van dit artikel wisselt mee van teken.
      const p = productVanLijn(x0);
      return pasStatiegeldAan(pasStatiegeldAan(nieuw, p, -x0.aantal, !!x0.retour), p, x0.aantal, !x0.retour);
    });
  }

  // Gekozen kortingsregeling (personeel/F&F) geldt voor de héle verkoop.
  const gekozenRegeling = regelingen.find((r) => r.id === gekozenRegelingId) ?? null;
  const regelingPct = gekozenRegeling ? Number(gekozenRegeling.pct) : 0;
  const handkorting = bon.handkorting || 0;
  // De hoogste van de gekozen regeling en de manueel ingetikte korting geldt
  // als verkoopbrede korting (los van een eventuele lijnkorting).
  const saleKortingPct = Math.max(regelingPct, handkorting);
  const kortingReden = saleKortingPct > 0
    ? (handkorting >= regelingPct ? `Korting ${handkorting}%` : `${gekozenRegeling!.naam} ${regelingPct}%`)
    : undefined;
  // Elk bedrag komt uit kassaBedrag.ts: in centen en met dezelfde afrondingen als de server, zodat het
  // scherm toont wat er geboekt wordt. Statiegeld en cadeaubonnen: nooit korting.
  const perId = useMemo(() => new Map(producten.map((p) => [p.id, p])), [producten]);
  const geenKorting = (l: Lijn) => !!(l.statiegeld || l.cadeaubon);
  const lijnKorting = (l: Lijn) => (geenKorting(l) ? 0 : Math.min(100, Math.max(l.kortingPct || 0, 0)));
  // Weeglijn (prijs/kg × gewicht): het gewogen lijntotaal wordt op 5 cent afgerond.
  const isWeegLijn = (l: Lijn) => { const p = perId.get(l.productId); return p ? p.eenheid === 'KG' : !!l.kg || (!!l.vrijBedrag && !!l.vastAantal); };
  const rekenLijn = (l: Lijn) => ({ prijs: l.prijs, aantal: tekenAantal(l), kortingPct: l.kortingPct, vast: geenKorting(l), weeg: isWeegLijn(l) });
  // De stukprijs en het lijnbedrag ná de lijnkorting; de verkoopbrede korting staat apart bij het totaal.
  const nettoPrijs = (l: Lijn) => stukCent(rekenLijn(l)) / 100;
  const lijnBedrag = (l: Lijn) => lijnCent(rekenLijn(l)) / 100;
  const teBetalenCent = (l: Lijn) => lijnCent(rekenLijn(l), saleKortingPct);
  const subtotaal = lijnen.reduce((s, l) => s + lijnCent(rekenLijn(l)), 0) / 100;
  const totaalCent = lijnen.reduce((s, l) => s + teBetalenCent(l), 0);
  const totaal = totaalCent / 100;

  // BTW-uitsplitsing per tarief, lijn per lijn zoals de server ze boekt.
  const perBtw = new Map<number, { maatstaf: number; btw: number }>();
  for (const l of lijnen) {
    const excl = exclCent(teBetalenCent(l), l.btwPercentage);
    const rij = perBtw.get(l.btwPercentage) ?? { maatstaf: 0, btw: 0 };
    perBtw.set(l.btwPercentage, { maatstaf: rij.maatstaf + excl, btw: rij.btw + teBetalenCent(l) - excl });
  }
  const btwOverzicht = [...perBtw.entries()].sort((a, b) => a[0] - b[0])
    .map(([percentage, r]) => ({ percentage, maatstaf: r.maatstaf / 100, btw: r.btw / 100 }));

  // Maaltijdcheques zijn enkel voor voeding. De kassa splitst zelf: zoveel als kan met maaltijdcheques,
  // de rest met een tweede betaalwijze. Of een artikel meetelt, zegt de server (mcReden); een lijn die
  // niet in de artikellijst staat (Diversen) volgt haar btw.
  const mcReden = (l: Lijn): string | null => {
    if (l.statiegeld) return 'leeggoed';
    if (l.cadeaubon) return 'cadeaubon';
    const p = perId.get(l.productId);
    if (p?.mcReden !== undefined) return p.mcReden;
    if (l.isAlcohol) return 'alcohol';
    return l.btwPercentage > 0 && l.btwPercentage <= 12 ? null : 'geen voeding';
  };
  const mcActief = betaalwijze === 'MAALTIJDCHEQUE' && !bon.opRekening && !bon.gesplitst;
  const mcVoeding = lijnen.filter((l) => mcReden(l) === null).reduce((s, l) => s + teBetalenCent(l), 0);
  const mcMaxCent = Math.max(0, Math.min(mcVoeding, totaalCent)); // een retour op het ticket haalt er eerst af
  const mcCent = Math.min(bon.mcCent ?? mcMaxCent, mcMaxCent);
  const mcRestCent = totaalCent - mcCent;
  const mcRest: Betaalwijze = bon.mcRest ?? 'BANCONTACT';

  // De afdeling van een product: rechtstreeks, anders via zijn categorie.
  const prodAfd = (p: ProductVol) => p.afdelingId ?? p.categorie?.afdelingId ?? null;

  // Afdeling-tegels: alle afdelingen (op volgorde) met hun aantal producten.
  const afdTegels = useMemo(() => {
    const telling = new Map<string, number>();
    for (const p of producten) {
      const a = prodAfd(p);
      if (a) telling.set(a, (telling.get(a) ?? 0) + 1);
    }
    return [...afdelingen]
      .sort((a, b) => a.volgorde - b.volgorde || a.naam.localeCompare(b.naam))
      .map((a) => ({ ...a, aantal: telling.get(a.id) ?? 0 }));
  }, [afdelingen, producten]);

  // Categorie-chips binnen de gekozen afdeling (enkel als er categorieën zijn).
  const afdCategorieen = useMemo(() => {
    if (!afdId) return [];
    const m = new Map<string, { id: string; naam: string }>();
    for (const p of producten) {
      if (prodAfd(p) === afdId && p.categorie) m.set(p.categorie.id, { id: p.categorie.id, naam: p.categorie.naam });
    }
    return [...m.values()].sort((a, b) => a.naam.localeCompare(b.naam));
  }, [producten, afdId]);

  // Producten van de gekozen afdeling, optioneel gefilterd op categorie-chip.
  const afdProducten = useMemo(() => {
    if (!afdId) return [];
    return producten
      .filter((p) => prodAfd(p) === afdId && (!catId || p.categorie?.id === catId))
      .sort((a, b) => a.naam.localeCompare(b.naam));
  }, [producten, afdId, catId]);

  const ontvangenNum = Number(ontvangen.replace(',', '.'));
  const cash = betaalwijze === 'CASH' && !bon.opRekening && !bon.gesplitst;
  // Netto terugbetaling (retour groter dan de verkoop): dit geld geven we cash
  // terug uit de lade — nooit via Bancontact/Kaart. (Op rekening blijft wel: dan
  // verrekenen we het op de rekening van het bedrijf.)
  const isTerugbetaling = totaal < 0;
  // Wat de klant cash moet geven: alles, of de rest na de maaltijdcheques (null = niets).
  const cashDeel = cash ? totaal : mcActief && mcRest === 'CASH' && mcRestCent > 0 ? mcRestCent / 100 : null;
  const teruggeven = cashDeel != null && !isTerugbetaling && ontvangen && !Number.isNaN(ontvangenNum)
    ? Math.round((ontvangenNum - cashDeel) * 100) / 100
    : null;
  const cashTeVeel = cashDeel != null && cashDeel > CASH_LIMIET;
  const cashTeWeinig = teruggeven != null && teruggeven < 0;

  // Bancontact/Kaart kan je niet gebruiken om cash terug te geven: bij een netto
  // terugbetaling (en niet op rekening) zetten we de betaalwijze op Cash.
  // Uitzondering: een TEGOEDBON (betaalwijze Cadeaubon, negatief) — bv. voor leeggoed.
  useEffect(() => {
    if (isTerugbetaling && !bon.opRekening && !bon.gesplitst && betaalwijze !== 'CASH' && betaalwijze !== 'CADEAUBON') setBetaalwijze('CASH');
    // Geen terugbetaling (meer): "Cadeaubon" is geen gewone betaalwijze (dat gaat via Gesplitst).
    if (!isTerugbetaling && betaalwijze === 'CADEAUBON') setBetaalwijze('BANCONTACT');
  }, [isTerugbetaling, bon.opRekening, bon.gesplitst, betaalwijze]);

  // Gesplitste betaling: betaalwijzen die je kan combineren (incl. cadeaubon).
  const splitBetaalwijzen: Betaalwijze[] = ['CASH', 'BANCONTACT', 'KAART', 'OVERSCHRIJVING', 'QR', 'CADEAUBON'];
  const parseBedrag = (s?: string) => { const n = Number((s ?? '').replace(',', '.')); return Number.isNaN(n) ? 0 : n; };
  const splitBedrag1 = parseBedrag(bon.split1Bedrag);
  const splitBedrag2 = parseBedrag(bon.split2Bedrag);
  const splitVerschil = Math.round((splitBedrag1 + splitBedrag2 - totaal) * 100) / 100; // 0 = klopt
  const splitOk = Math.abs(splitVerschil) < 0.01;
  // De delen van een gesplitste betaling of van een deel met maaltijdcheques (undefined = één betaalwijze).
  const delen: { betaalwijze: Betaalwijze; bedrag: number }[] | undefined = bon.gesplitst
    ? [{ betaalwijze: bon.split1Bw!, bedrag: splitBedrag1 }, { betaalwijze: bon.split2Bw!, bedrag: splitBedrag2 }].filter((b) => Math.abs(b.bedrag) > 0.001)
    : mcActief && mcRestCent > 0
      ? [{ betaalwijze: 'MAALTIJDCHEQUE', bedrag: mcCent / 100 }, { betaalwijze: mcRest, bedrag: mcRestCent / 100 }]
      : undefined;
  const nietAfrekenen = !lijnen.length || bezig || cashTeVeel || cashTeWeinig || !bon.verkoperId || (bon.gesplitst && !splitOk) || (mcActief && mcMaxCent <= 0);

  // Een andere betaalwijze kiezen begint opnieuw: geen bedragen van de vorige keuze.
  function kiesBetaalwijze(b: Betaalwijze) {
    const zelfde = b === betaalwijze && !bon.opRekening && !bon.gesplitst;
    patchBon(bon.id, { betaalwijze: b, opRekening: false, gesplitst: false, ...(zelfde ? {} : { ontvangen: '', mcCent: undefined, mcRest: undefined }) });
  }

  // Bouwt een ticket lokaal (voor het offline-geval), identiek aan het serverticket.
  function lokaalTicket(key: string): TicketData {
    return {
      id: 'offline-' + key.slice(0, 8),
      datum: new Date().toISOString(),
      betaalwijze: bon.opRekening || delen ? null : betaalwijze,
      betalingen: delen,
      verkoper: verkopers.find((v) => v.id === bon.verkoperId)?.naam ?? getVerkoper()?.naam ?? null,
      offline: true,
      totaal,
      ontvangen: teruggeven != null ? ontvangenNum : null,
      teruggeven,
      kortingReden,
      verkoopKortingPct: saleKortingPct || null,
      subtotaal,
      lijnen: lijnen.map((l) => ({
        naam: l.retour ? `Retour: ${l.naam}` : l.naam,
        aantal: tekenAantal(l),
        eenheidsprijs: nettoPrijs(l), // ná lijnkorting
        btwPercentage: l.btwPercentage,
        totaal: lijnBedrag(l), // ná lijnkorting (weeg afgerond), vóór verkoopkorting
        kortingPct: l.kortingPct || null,
        origineelTotaal: l.kortingPct ? Math.round(l.prijs * tekenAantal(l) * 100) / 100 : null,
      })),
      btwOverzicht,
      // Het nummer van een cadeaubon of tegoedbon komt van de server: pas na de synchronisatie in het register.
      cadeaubonVolgt: lijnen.some((l) => l.cadeaubon && tekenAantal(l) > 0)
        || (!bon.opRekening && (delen ?? [{ betaalwijze, bedrag: totaal }]).some((d) => d.betaalwijze === 'CADEAUBON' && d.bedrag < 0)),
    };
  }

  async function afrekenenNu() {
    if (!lijnen.length || bezig || cashTeVeel || cashTeWeinig) return;
    if (!bon.verkoperId) { setFout('Kies eerst de verkoper voor dit ticket.'); return; }
    if (bon.opRekening) {
      if (bon.rekeningBedrijfId && !bon.rekeningLidId) { setFout('Kies het personeelslid van het bedrijf.'); return; }
      if (!bon.rekeningBedrijfId && !bon.factuurKlantId && !bon.rekeningNieuw) { setFout('Kies wie op rekening koopt: een bedrijf, een bewaarde klant of een nieuwe klant.'); return; }
      if (bon.rekeningNieuw) {
        const ontbreekt = [
          !bon.factuurVoornaam?.trim() && 'voornaam', !bon.factuurAchternaam?.trim() && 'achternaam',
          !bon.factuurTelefoon?.trim() && 'telefoonnummer', !bon.factuurAdres?.trim() && 'adres',
        ].filter(Boolean);
        if (ontbreekt.length) { setFout(`Op rekening kan enkel met volledige klantgegevens — ontbreekt: ${ontbreekt.join(', ')}.`); return; }
      }
    }
    if (mcActief && mcMaxCent <= 0) { setFout('Op dit ticket staat niets dat met maaltijdcheques betaald kan worden. Kies een andere betaalwijze.'); return; }
    if (bon.gesplitst && !splitOk) { setFout(`De gesplitste betalingen komen niet overeen met het te betalen bedrag (verschil € ${splitVerschil.toFixed(2)}).`); return; }
    if (bon.factuur && !bon.opRekening && !bon.factuurBedrijfId && !bon.factuurKlantId && !bon.factuurNaam?.trim()) { setFout('Kies voor de factuur/rekening een bestaande klant, of vul minstens de naam in.'); return; }
    // Het nummer van een cadeaubon komt van de server: zonder internet kan je er geen verkopen.
    if (lijnen.some((l) => l.cadeaubon && tekenAantal(l) > 0) && typeof navigator !== 'undefined' && !navigator.onLine) {
      setFout('De kassa is offline. Een cadeaubon verkopen kan pas als de verbinding terug is: het nummer komt van de server.');
      return;
    }
    // Factuur/rekening op naam: bestaand bedrijf, bewaarde klant, of nieuwe klant (BTW-nummer optioneel).
    //  - "Factuur"-vinkje (ticket meteen betaald): klant via het factuurvenster.
    //  - "Op rekening" met klant/nieuwe klant (geen bedrijf): rekening in de kassa, later betalen.
    const nieuweKlant = () => ({
      klant: {
        naam: (bon.rekeningNieuw ? `${bon.factuurVoornaam ?? ''} ${bon.factuurAchternaam ?? ''}` : (bon.factuurNaam ?? '')).trim(),
        btwNummer: bon.factuurBtw?.trim() || undefined,
        email: bon.factuurEmail?.trim() || undefined,
        adres: bon.factuurAdres?.trim() || undefined,
        telefoon: bon.factuurTelefoon?.trim() || undefined,
      },
    });
    const factuurKeuze = bon.opRekening
      ? (bon.rekeningBedrijfId ? undefined : bon.factuurKlantId ? { klantId: bon.factuurKlantId } : bon.rekeningNieuw ? nieuweKlant() : undefined)
      : bon.factuur
        ? (bon.factuurBedrijfId ? { bedrijfId: bon.factuurBedrijfId } : bon.factuurKlantId ? { klantId: bon.factuurKlantId } : nieuweKlant())
        : undefined;
    const gesloten = bon.id; // welk ticket we afsluiten
    afrekenBon.current = gesloten;
    setBezig(true);
    setFout('');
    const verkoop = {
      lijnen: lijnen.map((l) => ({
        productId: l.productId,
        aantal: tekenAantal(l), // negatief bij een retour → trekt af (ook van de rekening)
        kortingPct: l.kortingPct || undefined, // enkel de lijnkorting
        bedrag: l.vrijBedrag ? l.prijs : undefined, // vrij bedrag voor diversen/cadeaubon
      })),
      betaalwijze: bon.opRekening || delen ? undefined : betaalwijze,
      betalingen: delen, // max. 2 delen (of undefined)
      factuur: factuurKeuze, // factuur gewenst (per ticket), of undefined
      ontvangen: cash && !isTerugbetaling && ontvangen !== '' && !Number.isNaN(ontvangenNum) ? ontvangenNum : undefined,
      gebruikerId: bon.verkoperId,
      kortingReden,
      verkoopKortingPct: saleKortingPct || undefined, // verkoopbrede korting
      rekeningBedrijfId: bon.opRekening && bon.rekeningBedrijfId ? bon.rekeningBedrijfId : undefined,
      rekeningLidId: bon.opRekening && bon.rekeningBedrijfId ? bon.rekeningLidId : undefined,
    };
    const inhoud = JSON.stringify(verkoop);
    const vorige = pogingen.current.get(gesloten);
    const key = vorige?.inhoud === inhoud ? vorige.sleutel : genKey();
    pogingen.current.set(gesloten, { inhoud, sleutel: key });
    // Met de prijs die de kassa toont. Is die intussen gewijzigd (bv. een ingelezen factuur op een
    // andere pc), dan weigert de server en tonen we eerst de nieuwe prijs, in plaats van stil een
    // ander bedrag aan te rekenen. In de offline-wachtrij blijft de getoonde prijs juist gelden.
    const metPrijs = {
      ...verkoop,
      idempotencyKey: key,
      lijnen: verkoop.lijnen.map((x, i) => ({ ...x, prijs: lijnen[i].vrijBedrag || lijnen[i].cadeaubon ? undefined : lijnen[i].prijs })),
    };
    try {
      const t = await afrekenen(metPrijs);
      // Een rest die cash betaald is: het wisselgeld ook op dit ticket.
      setTicket(mcActief && teruggeven != null ? { ...t, ontvangen: ontvangenNum, teruggeven } : t);
      const verkocht = (t.cadeaubonnen ?? []).filter((b) => !b.geannuleerd);
      if (verkocht.length) setBonPopup(verkocht);
      sluitVerkochtBon(gesloten);
    } catch (e) {
      afrekenBon.current = null; // er is een antwoord: het ticket aanpassen mag weer
      if (isOnbereikbaar(e)) {
        // Internet weg of de server herstart: de verkoop lokaal bewaren, met de prijzen die de klant
        // zag, en het ticket toch tonen. Kwam ze toch door, dan herkent de server de sleutel.
        const artikels = `${lijnen.slice(0, 4).map((l) => `${tekenAantal(l)} × ${l.naam}`).join(', ')}${lijnen.length > 4 ? ' …' : ''}`;
        enqueue({ idempotencyKey: key, payload: { ...metPrijs, offline: true }, tijd: Date.now(), totaal, artikels });
        setTicket(lokaalTicket(key));
        sluitVerkochtBon(gesloten);
      } else if ((e as ApiFout).code === 'PRIJS_GEWIJZIGD') {
        // De nieuwe prijzen op het ticket zetten (met piep en melding bij dit ticket); de kassier
        // kijkt het totaal na en rekent opnieuw af.
        neemServerPrijzen((e as ApiFout).prijzen ?? []);
        setFout(`${(e as ApiFout).message} Kijk het totaal na en reken opnieuw af.`);
        await laadData();
      } else {
        setFout(e instanceof Error ? e.message : 'Afrekenen mislukt');
      }
    } finally {
      afrekenBon.current = null;
      setBezig(false);
    }
  }

  // Na een afgeronde verkoop verdwijnt dat ticket; blijft er geen enkel over,
  // dan starten we meteen een vers, leeg ticket.
  function sluitVerkochtBon(id: string) {
    pogingen.current.delete(id);
    setBonnen((bs) => {
      const rest = bs.filter((b) => b.id !== id);
      return rest.length ? rest : [maakBon()];
    });
  }

  function nieuweVerkoop() {
    setTicket(null);
    setBonPopup(null);
    setCatId(null);
    setFout('');
    setBarcode(''); setGekozen(-1); // geen zoektekst van de vorige klant in het scanvak
  }

  // Wat geweigerd werd, is niet aangerekend: dit blijft staan, ook boven het ticket, tot iemand het zag.
  const gemistMelding = gemist && (
    <div role="alert" style={{ display: 'flex', gap: 12, alignItems: 'center', maxWidth: 560, boxSizing: 'border-box', margin: '8px 0', padding: '10px 12px', borderRadius: 8, border: '2px solid #b91c1c', background: '#fef2f2', color: '#991b1b', fontWeight: 600 }}>
      <span style={{ flex: 1 }}>Wat je tijdens het afrekenen scande of tikte, telde niet mee. Kijk het ticket na en doe dat opnieuw.</span>
      <button type="button" onClick={() => setGemist(false)} style={{ ...knopMini, padding: '10px 16px' }}>OK</button>
    </div>
  );

  if (ticket) {
    return (
      <>
        {gemistMelding}
        {/* Met een cadeaubon: eerst het nummer tonen en laten bevestigen, dan pas afdrukken
            (het nummer staat ook op het ticket). */}
        <TicketWeergave ticket={ticket} onNieuw={nieuweVerkoop} autoPrint={!bonPopup} />
        {bonPopup && <CadeaubonPopup bonnen={bonPopup} onOk={() => setBonPopup(null)} />}
      </>
    );
  }

  // QR-code als betaalwijze: actief sinds de backend-herstart die ze in de
  // database activeerde.
  const QR_ACTIEF = true;
  const betaalwijzen: Betaalwijze[] = ['BANCONTACT', 'KAART', 'CASH', 'MAALTIJDCHEQUE', 'OVERSCHRIJVING', ...(QR_ACTIEF ? ['QR' as Betaalwijze] : []), 'EIGEN_REKENING'];

  const aantalArtikels = lijnen.reduce((s, l) => s + (l.vastAantal ? 1 : Math.abs(l.aantal)), 0);

  return (
    <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', maxWidth: 940 }}>
      {startscherm && <StartVanDeDag onKlaar={() => setStartscherm(false)} />}
      {/* Totaal altijd in beeld: blijft bovenaan kleven bij het scrollen (ook op smartphone,
          waar het betaalpaneel onder de artikellijst komt). */}
      <div style={{ flexBasis: '100%', position: 'sticky', top: 0, zIndex: 40, background: '#fff', padding: '8px 4px', borderBottom: '2px solid #e5e7eb', boxShadow: '0 2px 8px rgba(0,0,0,.06)', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, color: '#666' }}>
          {isTerugbetaling ? 'Terug te geven' : 'Te betalen'}
          <div style={{ fontSize: 12, color: '#999' }}>{aantalArtikels} artikel{aantalArtikels === 1 ? '' : 's'}{retourModus ? ' · RETOUR-modus' : ''}</div>
        </div>
        <div style={{ fontSize: 30, fontWeight: 700, color: isTerugbetaling ? '#b91c1c' : '#111', fontVariantNumeric: 'tabular-nums', marginLeft: 'auto' }}>
          € {Math.abs(totaal).toFixed(2)}
        </div>
      </div>
      {/* Meerdere tickets tegelijk — kies per ticket wie bedient */}
      <div style={{ flexBasis: '100%', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {bonnen.map((b, i) => {
          const naam = verkopers.find((v) => v.id === b.verkoperId)?.naam;
          const actief = b.id === bon.id;
          return (
            <div key={b.id} onClick={() => setActiefId(b.id)} style={ticketTab(actief)}>
              <span style={{ fontWeight: 600 }}>{naam ?? `Ticket ${i + 1}`}</span>
              <span style={{ fontSize: 12, color: actief ? '#c7d2fe' : '#6b7280' }}>{b.lijnen.length} art.</span>
              {b.prijsMelding && <span title={b.prijsMelding} style={{ fontSize: 12, fontWeight: 700, color: actief ? '#fde68a' : '#b45309' }}>prijs gewijzigd</span>}
              {bonnen.length > 1 && (
                <span onClick={(e) => { e.stopPropagation(); sluitBon(b.id); }} title="Ticket sluiten"
                  style={{ color: actief ? '#fecaca' : '#b91c1c', cursor: 'pointer', fontWeight: 700 }}>×</span>
              )}
            </div>
          );
        })}
        <button onClick={nieuwBon} style={{ ...ticketTab(false), border: '1px dashed #94a3b8', color: '#2563eb', fontWeight: 600 }}>+ Ticket</button>
        {/* Handmatig verversen zonder F5 — voor het touchscreen zonder toetsenbord. */}
        <button onClick={vernieuwNu} title="Producten, knoppen en rekeningen opnieuw ophalen"
          style={{ ...ticketTab(false), marginLeft: 'auto', border: '1px solid #cbd5e1', color: vernieuwd ? '#166534' : '#334155', fontWeight: 600 }}>
          {vernieuwd ? '✓ Vernieuwd' : '⟳ Vernieuwen'}
        </button>
        {/* Dagafsluiting aanvragen: de beheerder bevestigt op de telefoon (pushmelding). */}
        <button onClick={vraagAfsluitingAan} disabled={afsluitBezig}
          title={afsluitAanvraag
            ? `Aanvraag van ${new Date(afsluitAanvraag.aangevraagdOp).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' })} wacht op de beheerder — klik om nog eens een melding te sturen`
            : 'De beheerder krijgt een melding op de telefoon en bevestigt de dagafsluiting'}
          style={{ ...ticketTab(false), border: '1px solid #cbd5e1', color: afsluitAanvraag ? '#b45309' : '#334155', fontWeight: 600 }}>
          {afsluitBezig ? '…' : afsluitAanvraag ? '⏳ Wacht op beheerder' : '🔒 Dag afsluiten'}
        </button>
      </div>

      {/* Linkerkant: tegel-navigatie + scannen + winkelmandje */}
      <div style={{ flex: '1 1 460px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0 }}>Kassa</h2>
          {/* Negatieve rekening: alles wat je toevoegt wordt afgetrokken (-). */}
          <button
            onClick={() => patchBon(bon.id, { retourModus: !retourModus })}
            title="Negatieve rekening: elk toegevoegd artikel wordt afgetrokken"
            style={{ padding: '8px 14px', borderRadius: 8, cursor: 'pointer', fontWeight: 700, border: '2px solid #b91c1c', background: retourModus ? '#b91c1c' : '#fff', color: retourModus ? '#fff' : '#b91c1c' }}
          >
            {retourModus ? '● RETOUR-modus AAN (−)' : 'Retour / negatief (−)'}
          </button>
        </div>
        {retourModus && (
          <div style={{ marginTop: 8, padding: '8px 12px', borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontWeight: 600 }}>
            Retour-modus: elk artikel dat je toevoegt (scannen of tegel) wordt <u>afgetrokken</u>. Zet uit om terug gewoon te verkopen.
          </div>
        )}
        {/* Scanvak: scannen, een barcode typen of zoeken op naam (lijst om aan te tikken; ↑/↓ en Enter). */}
        <div style={{ position: 'relative', marginTop: 10 }}>
          <input
            ref={inputRef}
            value={barcode}
            onChange={(e) => onBarcodeChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key.length === 1) { // snelheid bijhouden: tekens < 50 ms na elkaar = scanner
                const b = burst.current;
                b.aantal = e.timeStamp - b.laatst < 50 ? b.aantal + 1 : 1;
                b.laatst = e.timeStamp;
              }
              if (e.key === 'Enter') { e.preventDefault(); void bijEnter(); }
              else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && toonZoek) {
                e.preventDefault();
                const n = zoek.treffers.length;
                const omlaag = e.key === 'ArrowDown';
                setGekozen((g) => (omlaag ? (g + 1) % n : g <= 0 ? n - 1 : g - 1));
              } else if (e.key === 'Escape' && barcode) { e.preventDefault(); setBarcode(''); setGekozen(-1); }
            }}
            onFocus={() => { window.clearTimeout(blurTimer.current); setZoekOpen(true); }}
            onBlur={() => { blurTimer.current = window.setTimeout(() => setZoekOpen(false), 150); }}
            placeholder="Scan, typ een barcode of zoek op naam"
            aria-label="Scan, typ een barcode of zoek op naam"
            aria-expanded={toonZoek}
            aria-autocomplete="list"
            autoComplete="off"
            style={{ width: '100%', padding: 10, fontSize: 16, boxSizing: 'border-box', border: retourModus ? '2px solid #b91c1c' : undefined }}
          />
          {toonZoek && (
            <div role="listbox" aria-label="Gevonden artikels" ref={lijstRef}
              style={{ position: 'absolute', left: 0, right: 0, top: '100%', zIndex: 30, background: '#fff', border: '1px solid #cbd5e1', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,.15)', maxHeight: '55vh', overflowY: 'auto', marginTop: 2 }}>
              {zoek.treffers.map((p, i) => (
                <button key={p.id} type="button" role="option" aria-selected={i === gekozen}
                  onMouseDown={(e) => e.preventDefault()} // focus in het vak houden
                  onClick={() => kiesGezocht(p)}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 48, padding: '8px 12px', border: 'none', borderBottom: '1px solid #f1f5f9', background: i === gekozen ? '#dbeafe' : '#fff', textAlign: 'left', cursor: 'pointer', fontSize: 15 }}>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.naam}</span>
                    <span style={{ display: 'block', fontSize: 12, color: '#6b7280', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {[p.afdeling?.naam ?? p.categorie?.naam, p.barcode].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>€ {Number(p.verkoopprijs).toFixed(2)}{p.eenheid === 'KG' ? ' /kg' : ''}</span>
                </button>
              ))}
              {zoek.meer > 0 && <div style={{ padding: '6px 12px', fontSize: 12, color: '#6b7280' }}>… en nog {zoek.meer}: typ verder om te verfijnen.</div>}
            </div>
          )}
        </div>
        {geenTreffer && <p style={{ color: '#b45309', margin: '6px 0 0' }}>Geen artikel gevonden voor "{barcode.trim()}".</p>}
        {gemistMelding}
        {fout && <p style={{ color: 'crimson' }}>{fout}</p>}
        {bon.prijsMelding && (
          <p style={{ color: '#1e40af', background: '#eff6ff', borderRadius: 8, padding: '6px 10px', display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <span style={{ flex: 1 }}>{bon.prijsMelding}</span>
            <button onClick={() => patchBon(bon.id, { prijsMelding: undefined })} aria-label="Melding sluiten" style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 16, color: '#1e40af' }}>×</button>
          </p>
        )}

        {/* Volgorde: cadeaubon -> diversen -> leeggoed -> nieuw artikel. Diversen (per btw-voet) is er
            enkel als de gekozen verkoper een beheerder is; voor de anderen gaat alles via een eigen artikel. */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          {speciaal.filter((sp) => sp.interneCode === 'CADEAU').map((sp) => (
            <button key={sp.id} onClick={() => voegVrijBedrag(sp)} style={diversenKnop}>
              {sp.naam}
            </button>
          ))}
          <DiversenKnoppen verkoperRol={verkopers.find((v) => v.id === bon.verkoperId)?.rol} kies={voegVrijBedrag} stijl={{ ...diversenKnop, background: '#fff7ed', borderColor: '#fed7aa', color: '#9a3412' }} />
          <button onClick={() => { setLeegTelling({}); setLeeggoedOpen(true); }} style={{ ...diversenKnop, background: '#f0f9ff', borderColor: '#bae6fd', color: '#075985' }}>
            ♻ Leeggoed terug
          </button>
          <button onClick={() => setNieuwArtikel('')} style={{ ...diversenKnop, background: '#ecfdf5', borderColor: '#a7f3d0', color: '#166534' }}>
            + Nieuw artikel
          </button>
        </div>

        {/* Leeggoed terug: per statiegeldsoort het aantal aanduiden -> wordt afgetrokken op het ticket */}
        {leeggoedOpen && (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }} onClick={() => setLeeggoedOpen(false)}>
            <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 12, padding: 16, width: '100%', maxWidth: 480, maxHeight: '90vh', overflowY: 'auto' }}>
              <div style={{ fontWeight: 700, fontSize: 18 }}>♻ Leeggoed terug</div>
              <div style={{ fontSize: 13, color: '#6b7280', margin: '4px 0 10px' }}>Duid aan wat de klant terugbrengt. Het statiegeld wordt afgetrokken van het ticket; is er geen aankoop, dan geef je het terug als tegoedbon of cash.</div>
              {statiegeldSoorten.length === 0 && <div style={{ color: '#b45309', fontSize: 14, marginBottom: 8 }}>Nog geen statiegeldsoorten. Maak er hieronder een aan.</div>}
              {statiegeldSoorten.map((sp) => {
                const n = leegTelling[sp.id] ?? 0;
                return (
                  <div key={sp.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderBottom: '1px solid #f3f4f6' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{sp.naam}</div>
                      <div style={{ fontSize: 12, color: '#6b7280' }}>€ {Number(sp.verkoopprijs).toFixed(2)} per stuk</div>
                    </div>
                    <button onClick={() => setLeegTelling({ ...leegTelling, [sp.id]: Math.max(0, n - 1) })} style={{ width: 40, height: 40, fontSize: 20, borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}>−</button>
                    <input value={n || ''} onChange={(e) => setLeegTelling({ ...leegTelling, [sp.id]: Math.max(0, Math.round(Number(e.target.value) || 0)) })} inputMode="numeric" placeholder="0" style={{ width: 56, padding: 8, fontSize: 16, textAlign: 'center', borderRadius: 6, border: '1px solid #cbd5e1' }} />
                    <button onClick={() => setLeegTelling({ ...leegTelling, [sp.id]: n + 1 })} style={{ width: 40, height: 40, fontSize: 20, borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}>+</button>
                    <div style={{ width: 70, textAlign: 'right', fontWeight: 600 }}>{n > 0 ? `−€ ${(n * Number(sp.verkoopprijs)).toFixed(2)}` : ''}</div>
                  </div>
                );
              })}
              <div style={{ marginTop: 10, padding: 10, background: '#f9fafb', borderRadius: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>+ Nieuwe statiegeldsoort</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <input value={nieuweSoort.naam} onChange={(e) => setNieuweSoort({ ...nieuweSoort, naam: e.target.value })} placeholder="bv. Bierflesje, Bak 24" style={{ flex: 1, minWidth: 140, padding: 8, fontSize: 15, borderRadius: 6, border: '1px solid #cbd5e1' }} />
                  <input value={nieuweSoort.bedrag} onChange={(e) => setNieuweSoort({ ...nieuweSoort, bedrag: e.target.value })} inputMode="decimal" placeholder="€ 0,10" style={{ width: 90, padding: 8, fontSize: 15, borderRadius: 6, border: '1px solid #cbd5e1', textAlign: 'right' }} />
                  <button onClick={maakNieuweSoort} style={{ padding: '8px 12px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}>Toevoegen</button>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                <button onClick={leeggoedBevestig} disabled={leegTotaal <= 0} style={{ flex: 1, padding: 12, borderRadius: 8, border: 'none', background: leegTotaal > 0 ? '#0369a1' : '#cbd5e1', color: '#fff', fontWeight: 700, fontSize: 16, cursor: leegTotaal > 0 ? 'pointer' : 'not-allowed' }}>
                  {leegTotaal > 0 ? `−€ ${leegTotaal.toFixed(2)} op het ticket` : 'Duid het leeggoed aan'}
                </button>
                <button onClick={() => setLeeggoedOpen(false)} style={{ padding: '12px 16px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}>Annuleren</button>
              </div>
            </div>
          </div>
        )}

        {/* Tegels: eerst de afdelingen (winkelsecties), dan de producten. */}
        {afdId === '' ? (
          <div style={{ marginTop: 12 }}>
            <div style={tegelGrid}>
              {afdTegels.length === 0 && (
                <div style={{ color: '#999', gridColumn: '1 / -1', padding: 8 }}>Geen afdelingen in de cache.</div>
              )}
              {afdTegels.map((a) => (
                <button
                  key={a.id}
                  onClick={() => { setAfdId(a.id); setCatId(null); }}
                  disabled={a.aantal === 0}
                  style={{ ...tegel('#eef2ff', '#c7d2fe'), opacity: a.aantal === 0 ? 0.45 : 1, cursor: a.aantal === 0 ? 'default' : 'pointer' }}
                >
                  <div style={{ fontWeight: 600 }}>{a.naam}</div>
                  <div style={{ fontSize: 12, color: '#666' }}>{a.aantal} art.</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div style={{ marginTop: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <button onClick={() => { setAfdId(''); setCatId(null); }} style={filterKnop(false)}>← Afdelingen</button>
              <strong>{afdelingen.find((a) => a.id === afdId)?.naam ?? ''}</strong>
            </div>
            {afdCategorieen.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                <button onClick={() => setCatId(null)} style={filterKnop(catId === null)}>Alle</button>
                {afdCategorieen.map((c) => (
                  <button key={c.id} onClick={() => setCatId(c.id)} style={filterKnop(catId === c.id)}>{c.naam}</button>
                ))}
              </div>
            )}
            <div style={tegelGrid}>
              {afdProducten.length === 0 && (
                <div style={{ color: '#999', gridColumn: '1 / -1', padding: 8 }}>Geen producten in deze afdeling.</div>
              )}
              {afdProducten.map((p) => (
                <button key={p.id} onClick={() => kiesProduct(p)} style={tegel('#f0fdf4', '#bbf7d0')}>
                  <div style={{ fontWeight: 600 }}>
                    {p.naam}{p.isAlcohol && ' 🍷'}{p.eenheid === 'KG' && ' ⚖️'}
                  </div>
                  <div style={{ fontSize: 12, color: '#666' }}>
                    € {Number(p.verkoopprijs).toFixed(2)}{p.eenheid === 'KG' ? ' /kg' : ''}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        <table style={{ width: '100%', marginTop: 16, borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left', borderBottom: '1px solid #ddd', fontSize: 13, color: '#666' }}>
              <th style={{ padding: '6px 4px' }}>Product</th>
              <th style={{ padding: '6px 4px', width: 110, textAlign: 'center' }}>Aantal</th>
              <th style={{ padding: '6px 4px', width: 70, textAlign: 'center' }}>Korting</th>
              <th style={{ padding: '6px 4px', textAlign: 'right' }}>Totaal</th>
              <th style={{ width: 28 }} />
            </tr>
          </thead>
          <tbody>
            {lijnen.length === 0 && (
              <tr><td colSpan={5} style={{ padding: 16, color: '#999' }}>Nog geen artikels.</td></tr>
            )}
            {lijnen.map((l) => {
              const eff = lijnKorting(l);
              return (
              <tr key={l.key} style={{ borderBottom: '1px solid #f0f0f0', background: l.retour ? '#fef2f2' : undefined }}>
                <td style={{ padding: '8px 4px' }}>
                  {l.retour && <span style={{ color: '#b91c1c', fontWeight: 700, marginRight: 6 }}>RETOUR</span>}
                  {l.naam}
                  {l.isAlcohol && <span title="Alcohol" style={{ marginLeft: 6 }}>🍷</span>}
                  <div style={{ fontSize: 12, color: '#888' }}>
                    € {l.prijs.toFixed(2)} · {l.btwPercentage}% BTW
                    {eff > 0 && <span style={{ color: '#16a34a' }}> · −{eff}% → € {nettoPrijs(l).toFixed(2)}</span>}
                  </div>
                </td>
                <td style={{ padding: '8px 4px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                  {l.vastAantal ? (
                    <span style={{ color: '#374151' }}>{l.aantal}</span>
                  ) : (
                    <>
                      <button onClick={() => wijzigAantal(l.key, -1)} style={knopMini}>−</button>
                      {/* Tik het aantal aan voor een cijferklavier — géén tekstveld, zodat een
                          herhaalde scan van dezelfde barcode de stuks bijtelt i.p.v. in dit veld te belanden. */}
                      <button
                        onClick={() => setAantalLijn(l.key)}
                        title="Aantal instellen"
                        style={{ minWidth: 44, margin: '0 2px', padding: '4px 6px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}
                      >
                        {l.aantal}
                      </button>
                      <button onClick={() => wijzigAantal(l.key, +1)} style={knopMini}>+</button>
                    </>
                  )}
                </td>
                <td style={{ padding: '8px 4px', textAlign: 'center' }}>
                  {geenKorting(l) ? <span title="Geen korting op statiegeld of een cadeaubon" style={{ color: '#9ca3af' }}>—</span> : <button
                    onClick={() => setKortingLijn(l.key)}
                    style={{ minWidth: 46, padding: '4px 6px', borderRadius: 6, cursor: 'pointer', border: l.kortingPct ? '2px solid #7c3aed' : '1px solid #cbd5e1', background: l.kortingPct ? '#f5f3ff' : '#fff', color: l.kortingPct ? '#6d28d9' : '#374151', fontWeight: 600, fontSize: 13 }}
                  >
                    {l.kortingPct ? `${l.kortingPct}%` : '−%'}
                  </button>}
                </td>
                <td style={{ padding: '8px 4px', textAlign: 'right', color: l.retour ? '#b91c1c' : undefined, fontWeight: l.retour ? 700 : undefined }}>€ {lijnBedrag(l).toFixed(2)}</td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <button
                    onClick={() => wisselRetour(l.key)}
                    title={l.retour ? 'Terug naar gewone verkoop' : 'Retour: deze lijn aftrekken'}
                    style={{ ...knopMini, color: l.retour ? '#fff' : '#b91c1c', background: l.retour ? '#b91c1c' : '#fff', border: '1px solid #b91c1c', marginRight: 4 }}
                  >↩</button>
                  <button onClick={() => verwijder(l.key)} title="Verwijderen" style={{ ...knopMini, color: 'crimson' }}>×</button>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Rechterkant: totaal, BTW, betaling */}
      <div style={{ flex: '1 1 300px', minWidth: 280 }}>
        <div style={{ border: '1px solid #ddd', borderRadius: 8, padding: 16 }}>
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 13, color: '#666', marginBottom: 6 }}>Verkoper — wie bedient?</div>
            <select
              value={bon.verkoperId}
              onChange={(e) => patchBon(bon.id, { verkoperId: e.target.value })}
              style={{
                width: '100%', padding: 10, fontSize: 15, boxSizing: 'border-box', borderRadius: 6,
                border: bon.verkoperId ? '1px solid #ccc' : '2px solid #f59e0b',
              }}
            >
              <option value="">— kies je naam —</option>
              {verkopers.map((v) => <option key={v.id} value={v.id}>{v.naam}</option>)}
            </select>
          </div>
          <h3 style={{ margin: '0 0 8px' }}>Te betalen</h3>
          <div style={{ fontSize: 32, fontWeight: 700 }}>€ {totaal.toFixed(2)}</div>

          {/* Overzicht van de gekochte artikelen, in één oogopslag (bewerken gebeurt links). */}
          {lijnen.length > 0 && (
            <div style={{ marginTop: 10, borderTop: '1px solid #e5e7eb', paddingTop: 8, maxHeight: '38vh', overflowY: 'auto' }}>
              <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 4 }}>{aantalArtikels} artikel{aantalArtikels === 1 ? '' : 's'} op dit ticket</div>
              {lijnen.map((l) => (
                <div key={l.key} style={{ display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 14, padding: '3px 0', borderBottom: '1px dashed #f0f0f0', color: l.retour ? '#b91c1c' : '#111827' }}>
                  <span style={{ minWidth: 44, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: l.retour ? '#b91c1c' : '#374151' }}>
                    {l.retour ? '−' : ''}{isWeegLijn(l) ? `${l.aantal.toFixed(3)} kg` : `${l.aantal}×`}
                  </span>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {l.naam}{l.kortingPct ? <span style={{ color: '#6d28d9', fontSize: 12 }}> −{l.kortingPct}%</span> : ''}
                  </span>
                  <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontWeight: 600 }}>€ {lijnBedrag(l).toFixed(2)}</span>
                </div>
              ))}
            </div>
          )}

          {btwOverzicht.length > 0 && (
            <table style={{ width: '100%', marginTop: 12, fontSize: 13, color: '#555' }}>
              <tbody>
                {btwOverzicht.map((b) => (
                  <tr key={b.percentage}>
                    <td>BTW {b.percentage}%</td>
                    <td style={{ textAlign: 'right' }}>maatstaf € {b.maatstaf.toFixed(2)}</td>
                    <td style={{ textAlign: 'right' }}>€ {b.btw.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {isAdmin && regelingen.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <div style={{ fontSize: 13, color: '#666', marginBottom: 6 }}>Korting (beheerder)</div>
              <select
                value={gekozenRegelingId}
                onChange={(e) => setGekozenRegelingId(e.target.value)}
                style={{ width: '100%', padding: 8, fontSize: 15, boxSizing: 'border-box' }}
              >
                <option value="">Geen kassabrede korting</option>
                {regelingen.map((r) => (
                  <option key={r.id} value={r.id}>{r.naam} — {Number(r.pct)}%</option>
                ))}
              </select>
              {gekozenRegeling && (
                <div style={{ fontSize: 12, color: '#16a34a', marginTop: 4 }}>
                  {kortingReden} toegepast op de hele verkoop.
                </div>
              )}
            </div>
          )}

          <div style={{ marginTop: 16 }}>
            <div style={{ fontSize: 13, color: '#666', marginBottom: 6 }}>Korting</div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <button
                onClick={() => setKortingKlavier(true)}
                style={{ flex: 1, padding: '10px 12px', borderRadius: 8, cursor: 'pointer', textAlign: 'left', fontWeight: 600, border: handkorting > 0 ? '2px solid #7c3aed' : '1px solid #cbd5e1', background: handkorting > 0 ? '#f5f3ff' : '#fff', color: handkorting > 0 ? '#6d28d9' : '#374151' }}
              >
                {handkorting > 0 ? `${handkorting}% korting op de verkoop` : 'Korting toevoegen (%)'}
              </button>
              {handkorting > 0 && (
                <button onClick={() => patchBon(bon.id, { handkorting: 0 })} title="Korting wissen" style={{ padding: '10px 14px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', color: 'crimson', cursor: 'pointer', fontWeight: 700 }}>×</button>
              )}
            </div>
          </div>

          <div style={{ marginTop: 16 }}>
            <div style={{ fontSize: 13, color: '#666', marginBottom: 6 }}>Betaalwijze</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {betaalwijzen.map((b) => {
                const actief = !bon.opRekening && !bon.gesplitst && betaalwijze === b;
                // Bij een terugbetaling enkel Cash toelaten (geld uit de lade).
                const geblokkeerd = isTerugbetaling && b !== 'CASH';
                return (
                  <button
                    key={b}
                    disabled={geblokkeerd}
                    title={geblokkeerd ? 'Een terugbetaling geef je cash terug' : undefined}
                    onClick={() => kiesBetaalwijze(b)}
                    style={{ flex: '1 1 45%', padding: '10px 4px', borderRadius: 6, cursor: geblokkeerd ? 'not-allowed' : 'pointer', border: actief ? '2px solid #2563eb' : '1px solid #ccc', background: actief ? '#eff6ff' : '#fff', fontWeight: actief ? 600 : 400, opacity: geblokkeerd ? 0.4 : 1 }}
                  >
                    {betaalNaam(b)}
                  </button>
                );
              })}
              <button
                onClick={() => { patchBon(bon.id, { opRekening: true, gesplitst: false }); getFactuurKlanten().then((k) => setFactuurKlanten(Array.isArray(k) ? k : [])).catch(() => {}); }}
                style={{ flex: '1 1 45%', padding: '10px 4px', borderRadius: 6, cursor: 'pointer', border: bon.opRekening ? '2px solid #2563eb' : '1px solid #ccc', background: bon.opRekening ? '#eff6ff' : '#fff', fontWeight: bon.opRekening ? 600 : 400 }}
              >
                Op rekening
              </button>
              <button
                onClick={() => patchBon(bon.id, { gesplitst: !bon.gesplitst, opRekening: false })}
                style={{ flex: '1 1 45%', padding: '10px 4px', borderRadius: 6, cursor: 'pointer', border: bon.gesplitst ? '2px solid #2563eb' : '1px solid #ccc', background: bon.gesplitst ? '#eff6ff' : '#fff', fontWeight: bon.gesplitst ? 600 : 400 }}
              >
                Gesplitst / cadeaubon
              </button>
            </div>
            {mcActief && lijnen.length > 0 && (
              <MaaltijdchequesPaneel
                bedragCent={mcCent} maxCent={mcMaxCent} restCent={mcRestCent} rest={mcRest}
                nietMee={lijnen.map((l) => ({ key: l.key, naam: l.naam, aantal: isWeegLijn(l) ? `${l.aantal} kg` : `${l.aantal} ×`, cent: teBetalenCent(l), reden: mcReden(l) ?? '' })).filter((n) => n.reden && n.cent > 0)}
                kiesRest={(b) => patchBon(bon.id, { mcRest: b, ontvangen: '' })}
                anderBedrag={() => setMcKlavier(true)}
                maximum={() => patchBon(bon.id, { mcCent: undefined, ontvangen: '' })}
              />
            )}
            {/* Factuur gewenst (klant met BTW-nr): per ticket; betaald of niet, de factuur gaat als concept naar Scrada. */}
            {!bon.opRekening && (
              <div style={{ marginTop: 10 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 15 }}>
                  <input type="checkbox" checked={!!bon.factuur} onChange={(e) => patchBon(bon.id, { factuur: e.target.checked })} />
                  🧾 Factuur voor deze verkoop
                </label>
                {bon.factuur && (
                  <div style={{ marginTop: 8, padding: 10, border: '1px solid #e5e7eb', borderRadius: 8, background: '#fafafa', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {/* Bestaand bedrijf (op rekening) of bewaarde klant kiezen; anders nieuwe klant invullen (wordt bewaard). */}
                    <select
                      value={bon.factuurBedrijfId ? `b:${bon.factuurBedrijfId}` : bon.factuurKlantId ? `k:${bon.factuurKlantId}` : ''}
                      onChange={(e) => {
                        const v = e.target.value;
                        patchBon(bon.id, { factuurBedrijfId: v.startsWith('b:') ? v.slice(2) : '', factuurKlantId: v.startsWith('k:') ? v.slice(2) : '' });
                      }}
                      style={{ padding: 9, fontSize: 15, borderRadius: 6, border: '1px solid #ccc' }}
                    >
                      <option value="">— kies een bestaande klant, of vul hieronder een nieuwe in —</option>
                      {rekeningBedrijven.length > 0 && (
                        <optgroup label="Bedrijven op rekening">
                          {rekeningBedrijven.map((rb) => <option key={rb.id} value={`b:${rb.id}`}>{rb.naam}{rb.btwNummer ? ` (${rb.btwNummer})` : ''}</option>)}
                        </optgroup>
                      )}
                      {/* Klant met BTW-nummer = bedrijf; zonder = particulier. */}
                      {factuurKlanten.some((k) => k.btwNummer) && (
                        <optgroup label="Bedrijven (klanten met BTW-nummer)">
                          {factuurKlanten.filter((k) => k.btwNummer).map((k) => <option key={k.id} value={`k:${k.id}`}>{k.naam} ({k.btwNummer})</option>)}
                        </optgroup>
                      )}
                      {factuurKlanten.some((k) => !k.btwNummer) && (
                        <optgroup label="Particulieren">
                          {factuurKlanten.filter((k) => !k.btwNummer).map((k) => <option key={k.id} value={`k:${k.id}`}>{k.naam}{k.telefoon ? ` · ${k.telefoon}` : ''}</option>)}
                        </optgroup>
                      )}
                    </select>
                    {!bon.factuurBedrijfId && !bon.factuurKlantId && (
                      <>
                        <input value={bon.factuurNaam ?? ''} onChange={(e) => patchBon(bon.id, { factuurNaam: e.target.value })} placeholder="Naam bedrijf / klant *" style={{ padding: 9, fontSize: 15, borderRadius: 6, border: bon.factuurNaam ? '1px solid #ccc' : '2px solid #f59e0b' }} />
                        <input value={bon.factuurBtw ?? ''} onChange={(e) => patchBon(bon.id, { factuurBtw: e.target.value })} placeholder="BTW-nummer (optioneel — met BTW-nr gaat de factuur naar Scrada)" style={{ padding: 9, fontSize: 15, borderRadius: 6, border: '1px solid #ccc' }} />
                        <input value={bon.factuurEmail ?? ''} onChange={(e) => patchBon(bon.id, { factuurEmail: e.target.value })} placeholder="E-mail (optioneel)" style={{ padding: 9, fontSize: 15, borderRadius: 6, border: '1px solid #ccc' }} />
                        <input value={bon.factuurAdres ?? ''} onChange={(e) => patchBon(bon.id, { factuurAdres: e.target.value })} placeholder="Adres (optioneel)" style={{ padding: 9, fontSize: 15, borderRadius: 6, border: '1px solid #ccc' }} />
                      </>
                    )}
                    <div style={{ fontSize: 12, color: '#6b7280' }}>
                      De gegevens worden als klant bewaard. Met BTW-nummer gaat de factuur als concept naar Scrada; zonder BTW-nummer (particulier) blijft het een rekening in de kassa.
                      Betaalt de klant nu (Bancontact, cash, …), dan staat dat vermeld; kies "Overschrijving" als hij later betaalt.
                    </div>
                  </div>
                )}
              </div>
            )}
            {bon.opRekening && (
              <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {/* Op rekening: bedrijf (met personeelslid), bewaarde klant, of nieuwe klant (volledige gegevens verplicht). */}
                <select
                  value={bon.rekeningBedrijfId ? `b:${bon.rekeningBedrijfId}` : bon.factuurKlantId ? `k:${bon.factuurKlantId}` : bon.rekeningNieuw ? 'nieuw' : ''}
                  onChange={(e) => {
                    const v = e.target.value;
                    patchBon(bon.id, {
                      rekeningBedrijfId: v.startsWith('b:') ? v.slice(2) : '', rekeningLidId: '',
                      factuurKlantId: v.startsWith('k:') ? v.slice(2) : '',
                      rekeningNieuw: v === 'nieuw',
                    });
                  }}
                  style={{
                    flexBasis: '100%', padding: 9, fontSize: 15, borderRadius: 6,
                    // Rood: particulier met een rekening die al langer dan een maand open staat.
                    ...(factuurKlanten.find((k) => k.id === bon.factuurKlantId)?.rekeningTeLaat
                      ? { border: '2px solid #dc2626', background: '#fef2f2', color: '#b91c1c', fontWeight: 700 }
                      : { border: bon.rekeningBedrijfId || bon.factuurKlantId || bon.rekeningNieuw ? '1px solid #ccc' : '2px solid #f59e0b' }),
                  }}
                >
                  <option value="">— wie koopt op rekening? —</option>
                  {rekeningBedrijven.length > 0 && (
                    <optgroup label="Bedrijven">
                      {rekeningBedrijven.map((rb) => <option key={rb.id} value={`b:${rb.id}`}>{rb.naam}</option>)}
                    </optgroup>
                  )}
                  {/* Klant met BTW-nummer = bedrijf (komt automatisch bij de bedrijven); zonder = particulier. */}
                  {factuurKlanten.some((k) => k.btwNummer) && (
                    <optgroup label="Bedrijven (klanten met BTW-nummer)">
                      {factuurKlanten.filter((k) => k.btwNummer).map((k) => <option key={k.id} value={`k:${k.id}`}>{k.naam} ({k.btwNummer})</option>)}
                    </optgroup>
                  )}
                  {factuurKlanten.some((k) => !k.btwNummer) && (
                    <optgroup label="Particulieren">
                      {factuurKlanten.filter((k) => !k.btwNummer).map((k) => <option key={k.id} value={`k:${k.id}`} style={k.rekeningTeLaat ? { color: '#b91c1c', fontWeight: 700 } : undefined}>{k.rekeningTeLaat ? '⚠ ' : ''}{k.naam}{k.telefoon ? ` · ${k.telefoon}` : ''}{k.rekeningTeLaat ? ' — rekening open > 1 maand' : ''}</option>)}
                    </optgroup>
                  )}
                  <option value="nieuw">+ Nieuwe klant…</option>
                </select>
                {/* Bewaarde klant gekozen: e-mail (voor de maandelijkse rekening) meteen aanvulbaar. */}
                {bon.factuurKlantId && (() => {
                  const k = factuurKlanten.find((x) => x.id === bon.factuurKlantId);
                  if (!k) return null;
                  const huidig = klantEmailBewerk[k.id] ?? k.email ?? '';
                  return (
                    <div style={{ flexBasis: '100%', display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <input
                        value={huidig} type="email" inputMode="email"
                        onChange={(e) => setKlantEmailBewerk({ ...klantEmailBewerk, [k.id]: e.target.value })}
                        onBlur={() => bewaarKlantEmail(k.id, huidig)}
                        placeholder={k.btwNummer ? 'E-mail (optioneel)' : 'E-mail voor de maandelijkse rekening'}
                        style={{ flex: 1, minWidth: 200, padding: 9, fontSize: 15, borderRadius: 6, border: !k.btwNummer && !huidig.trim() ? '2px solid #f59e0b' : '1px solid #ccc' }}
                      />
                      <span style={{ fontSize: 12, color: '#6b7280' }}>{k.btwNummer ? 'Bedrijf: factuur via Scrada/Peppol.' : 'Particulier: de rekening wordt maandelijks per e-mail verstuurd vanuit de kassa.'}</span>
                    </div>
                  );
                })()}
                {(() => {
                  const k = factuurKlanten.find((x) => x.id === bon.factuurKlantId);
                  if (!k || !k.rekeningTeLaat) return null;
                  return (
                    <div style={{ flexBasis: '100%', padding: '8px 10px', borderRadius: 6, background: '#fef2f2', border: '1px solid #fca5a5', color: '#b91c1c', fontWeight: 700, fontSize: 14 }}>
                      ⚠ {k.naam} heeft een openstaande rekening van € {(k.openBedrag ?? 0).toFixed(2)}{k.openSinds ? ` sinds ${new Date(k.openSinds).toLocaleDateString('nl-BE')}` : ''} — langer dan een maand open.
                    </div>
                  );
                })()}
                {bon.rekeningBedrijfId && (
                  <select value={bon.rekeningLidId} onChange={(e) => patchBon(bon.id, { rekeningLidId: e.target.value })} style={{ flex: 1, minWidth: 140, padding: 9, fontSize: 15, borderRadius: 6, border: bon.rekeningLidId ? '1px solid #ccc' : '2px solid #f59e0b' }}>
                    <option value="">— personeelslid —</option>
                    {(rekeningBedrijven.find((rb) => rb.id === bon.rekeningBedrijfId)?.leden ?? []).map((l) => <option key={l.id} value={l.id}>{l.naam}</option>)}
                  </select>
                )}
                {bon.rekeningNieuw && (
                  <div style={{ flexBasis: '100%', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 6 }}>
                    <input value={bon.factuurVoornaam ?? ''} onChange={(e) => patchBon(bon.id, { factuurVoornaam: e.target.value })} placeholder="Voornaam *" style={{ padding: 9, fontSize: 15, borderRadius: 6, border: bon.factuurVoornaam?.trim() ? '1px solid #ccc' : '2px solid #f59e0b' }} />
                    <input value={bon.factuurAchternaam ?? ''} onChange={(e) => patchBon(bon.id, { factuurAchternaam: e.target.value })} placeholder="Achternaam *" style={{ padding: 9, fontSize: 15, borderRadius: 6, border: bon.factuurAchternaam?.trim() ? '1px solid #ccc' : '2px solid #f59e0b' }} />
                    <input value={bon.factuurTelefoon ?? ''} onChange={(e) => patchBon(bon.id, { factuurTelefoon: e.target.value })} placeholder="Telefoonnummer *" inputMode="tel" style={{ padding: 9, fontSize: 15, borderRadius: 6, border: bon.factuurTelefoon?.trim() ? '1px solid #ccc' : '2px solid #f59e0b' }} />
                    <input value={bon.factuurAdres ?? ''} onChange={(e) => patchBon(bon.id, { factuurAdres: e.target.value })} placeholder="Adres *" style={{ padding: 9, fontSize: 15, borderRadius: 6, border: bon.factuurAdres?.trim() ? '1px solid #ccc' : '2px solid #f59e0b' }} />
                    <input value={bon.factuurEmail ?? ''} onChange={(e) => patchBon(bon.id, { factuurEmail: e.target.value })} type="email" inputMode="email" placeholder={bon.factuurBtw?.trim() ? 'E-mail (optioneel)' : 'E-mail (voor de maandelijkse rekening)'} style={{ padding: 9, fontSize: 15, borderRadius: 6, border: !bon.factuurBtw?.trim() && !bon.factuurEmail?.trim() ? '2px solid #f59e0b' : '1px solid #ccc' }} />
                    <input value={bon.factuurBtw ?? ''} onChange={(e) => patchBon(bon.id, { factuurBtw: e.target.value })} placeholder="BTW-nummer (enkel bedrijven)" style={{ padding: 9, fontSize: 15, borderRadius: 6, border: '1px solid #ccc' }} />
                    <div style={{ gridColumn: '1 / -1', fontSize: 12, color: '#6b7280' }}>
                      Voor- en achternaam, telefoon en adres zijn verplicht om op rekening te kopen. De klant wordt bewaard in de klantenlijst; de rekening verschijnt bij "Open rekeningen".
                      {bon.factuurBtw?.trim()
                        ? ' Met BTW-nummer wordt dit een bedrijf: de maandfactuur gaat via Scrada/Peppol.'
                        : ' Particulier: de maandelijkse rekening wordt per e-mail verstuurd vanuit de kassa — vul daarom het e-mailadres in.'}
                    </div>
                  </div>
                )}
                {/* Maandbudget van het gekozen personeelslid: wat er nog beschikbaar is (de server weigert bij overschrijding). */}
                {(() => {
                  const lid = rekeningBedrijven.find((rb) => rb.id === bon.rekeningBedrijfId)?.leden.find((l) => l.id === bon.rekeningLidId);
                  if (!lid || lid.budget == null) return null;
                  const rest = Math.round((lid.budget - (lid.verbruiktMaand ?? 0)) * 100) / 100;
                  const over = totaal > rest + 0.005;
                  return (
                    <div style={{ flexBasis: '100%', fontSize: 13, color: over ? '#b91c1c' : '#166534', fontWeight: over ? 700 : 500 }}>
                      Maandbudget {lid.naam}: nog € {Math.max(0, rest).toFixed(2)} van € {lid.budget.toFixed(2)}
                      {over && ` — dit ticket (€ ${totaal.toFixed(2)}) overschrijdt het budget`}
                    </div>
                  );
                })()}
              </div>
            )}
            {bon.gesplitst && (
              <div style={{ marginTop: 10, padding: 12, border: '1px solid #e5e7eb', borderRadius: 8, background: '#fafafa' }}>
                <div style={{ fontSize: 13, color: '#666', marginBottom: 8 }}>Vul per betaalwijze het betaalde bedrag in (een negatief bedrag = terugbetaald tegoed).</div>
                {([1, 2] as const).map((n) => {
                  const bw = n === 1 ? bon.split1Bw : bon.split2Bw;
                  const bedrag = n === 1 ? (bon.split1Bedrag ?? '') : (bon.split2Bedrag ?? '');
                  return (
                    <div key={n} style={{ display: 'flex', gap: 6, marginBottom: 8, alignItems: 'center' }}>
                      <select value={bw} onChange={(e) => patchBon(bon.id, n === 1 ? { split1Bw: e.target.value as Betaalwijze } : { split2Bw: e.target.value as Betaalwijze })}
                        style={{ flex: 1, padding: 8, fontSize: 15, borderRadius: 6, border: '1px solid #cbd5e1' }}>
                        {splitBetaalwijzen.map((b) => <option key={b} value={b}>{betaalNaam(b)}</option>)}
                      </select>
                      <input value={bedrag} onChange={(e) => patchBon(bon.id, n === 1 ? { split1Bedrag: e.target.value } : { split2Bedrag: e.target.value })}
                        inputMode="decimal" placeholder="0,00" style={{ width: 90, padding: 8, fontSize: 16, boxSizing: 'border-box', textAlign: 'right' }} />
                      <button onClick={() => setSplitKlavier(n)} title="Cijferklavier" style={{ padding: '8px 12px', fontSize: 16, borderRadius: 8, border: '1px solid #cbd5e1', background: '#eef2ff', cursor: 'pointer' }}>⌨</button>
                    </div>
                  );
                })}
                <button onClick={() => patchBon(bon.id, { split2Bedrag: (Math.round((totaal - splitBedrag1) * 100) / 100).toFixed(2) })}
                  style={{ ...knopMini, marginBottom: 8 }}>2e = rest (€ {(Math.round((totaal - splitBedrag1) * 100) / 100).toFixed(2)})</button>
                <div style={{ fontSize: 13, fontWeight: 600, color: splitOk ? '#166534' : '#b45309' }}>
                  Som € {(splitBedrag1 + splitBedrag2).toFixed(2)} · Te betalen € {totaal.toFixed(2)}
                  {!splitOk && <span> — verschil € {splitVerschil.toFixed(2)} {splitVerschil > 0 ? '(teveel)' : '(nog te betalen)'}</span>}
                </div>
              </div>
            )}
          </div>

          {!bon.opRekening && !bon.gesplitst && isTerugbetaling && (
            <div style={{ marginTop: 12, padding: 12, borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca' }}>
              <div style={{ fontSize: 13, color: '#b91c1c' }}>Terugbetaling — {betaalwijze === 'CADEAUBON' ? 'als tegoedbon (nummer komt op het ticket)' : 'cash uit de lade'}</div>
              <div style={{ fontSize: 24, fontWeight: 700, color: '#b91c1c' }}>Terug te geven: € {Math.abs(totaal).toFixed(2)}</div>
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button onClick={() => setBetaalwijze('CADEAUBON' as Betaalwijze)} style={{ flex: 1, padding: 10, borderRadius: 8, cursor: 'pointer', fontWeight: 700, border: betaalwijze === 'CADEAUBON' ? '2px solid #b91c1c' : '1px solid #fca5a5', background: betaalwijze === 'CADEAUBON' ? '#b91c1c' : '#fff', color: betaalwijze === 'CADEAUBON' ? '#fff' : '#b91c1c' }}>🎟 Tegoedbon</button>
                <button onClick={() => setBetaalwijze('CASH')} style={{ flex: 1, padding: 10, borderRadius: 8, cursor: 'pointer', fontWeight: 700, border: betaalwijze === 'CASH' ? '2px solid #b91c1c' : '1px solid #fca5a5', background: betaalwijze === 'CASH' ? '#b91c1c' : '#fff', color: betaalwijze === 'CASH' ? '#fff' : '#b91c1c' }}>Cash terug</button>
              </div>
            </div>
          )}

          {cashDeel != null && !isTerugbetaling && (
            <div style={{ marginTop: 12 }}>
              <label style={{ fontSize: 13, color: '#666' }}>{mcActief ? `Cash ontvangen voor de rest (€ ${cashDeel.toFixed(2)})` : 'Ontvangen'}</label>
              <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                <input
                  value={ontvangen}
                  onChange={(e) => setOntvangen(e.target.value)}
                  inputMode="decimal"
                  placeholder="0,00"
                  style={{ flex: 1, padding: 8, fontSize: 16, boxSizing: 'border-box' }}
                />
                <button
                  onClick={() => setOntvangstKlavier(true)}
                  title="Klavier"
                  style={{ padding: '8px 14px', fontSize: 18, borderRadius: 8, border: '1px solid #cbd5e1', background: '#eef2ff', cursor: 'pointer' }}
                >
                  ⌨
                </button>
              </div>
              {teruggeven != null && teruggeven >= 0 && (
                <div style={{ marginTop: 6, fontWeight: 600 }}>Teruggeven: € {teruggeven.toFixed(2)}</div>
              )}
              {cashTeWeinig && <div style={{ color: 'crimson', marginTop: 6 }}>Te weinig ontvangen.</div>}
              {cashTeVeel && (
                <div style={{ color: 'crimson', marginTop: 6 }}>
                  Cash boven € {CASH_LIMIET} mag niet (wettelijke limiet).
                </div>
              )}
            </div>
          )}

          {lijnen.length > 0 && !bon.verkoperId && (
            <div style={{ color: '#b45309', marginTop: 12, fontSize: 13 }}>Kies bovenaan de verkoper om af te rekenen.</div>
          )}
          <button
            onClick={afrekenenNu}
            disabled={nietAfrekenen}
            style={{
              width: '100%', marginTop: 12, padding: 14, fontSize: 18, fontWeight: 700,
              borderRadius: 8, border: 'none', cursor: 'pointer', color: '#fff',
              background: nietAfrekenen ? '#9ca3af' : '#16a34a',
            }}
          >
            {bezig ? 'Bezig…' : 'Afrekenen'}
          </button>
        </div>
      </div>

      {weegProduct && (
        <WeegModal
          product={weegProduct}
          onEtiket={(kg) => etiketAfdrukken(weegProduct, kg)}
          onBevestig={(kg) => { voegToe(weegProduct, kg, true); sluitWeeg(); }}
          onSluit={sluitWeeg}
        />
      )}

      {vrijProduct && (
        <BedragModal
          titel={vrijProduct.naam}
          subtitel={`Bedrag incl. ${Number(vrijProduct.btwTarief.percentage)}% BTW`}
          metAantal
          onBevestig={(bedrag, aantal) => voegVrijBedragToe(vrijProduct, bedrag, aantal)}
          onSluit={() => setVrijProduct(null)}
        />
      )}

      {ontvangstKlavier && (
        <BedragModal
          titel="Ontvangen (cash)"
          subtitel={`Te betalen: € ${(cashDeel ?? totaal).toFixed(2)}`}
          bevestigLabel="Bevestigen"
          onBevestig={(b) => { setOntvangen(b.toFixed(2)); setOntvangstKlavier(false); }}
          onSluit={() => setOntvangstKlavier(false)}
        />
      )}

      {mcKlavier && (
        <BedragModal
          titel="Met maaltijdcheques"
          subtitel={`Hooguit € ${(mcMaxCent / 100).toFixed(2)} op dit ticket`}
          bevestigLabel="Bevestigen"
          maximum={mcMaxCent / 100}
          onBevestig={(b) => { patchBon(bon.id, { mcCent: Math.round(b * 100), ontvangen: '' }); setMcKlavier(false); }}
          onSluit={() => setMcKlavier(false)}
        />
      )}

      {splitKlavier && (
        <BedragModal
          titel={`Bedrag betaalwijze ${splitKlavier}`}
          subtitel={`Te betalen: € ${totaal.toFixed(2)}`}
          bevestigLabel="Bevestigen"
          onBevestig={(b) => { patchBon(bon.id, splitKlavier === 1 ? { split1Bedrag: b.toFixed(2) } : { split2Bedrag: b.toFixed(2) }); setSplitKlavier(null); }}
          onSluit={() => setSplitKlavier(null)}
        />
      )}

      {kortingKlavier && (
        <BedragModal
          titel="Korting"
          subtitel="Percentage op de hele verkoop"
          eenheid="%"
          bevestigLabel="Toepassen"
          onBevestig={(p) => { patchBon(bon.id, { handkorting: p }); setKortingKlavier(false); }}
          onSluit={() => setKortingKlavier(false)}
        />
      )}

      {kortingLijn && (
        <BedragModal
          titel="Korting op artikel"
          subtitel={lijnen.find((l) => l.key === kortingLijn)?.naam}
          eenheid="%"
          bevestigLabel="Toepassen"
          onBevestig={(p) => { zetKorting(kortingLijn, String(p)); setKortingLijn(null); }}
          onSluit={() => setKortingLijn(null)}
        />
      )}

      {aantalLijn && (() => {
        const l = lijnen.find((x) => x.key === aantalLijn);
        if (!l) return null;
        const isKg = producten.find((p) => p.id === l.productId)?.eenheid === 'KG';
        const sluit = () => { setAantalLijn(null); inputRef.current?.focus(); };
        return (
          <BedragModal
            titel="Aantal"
            subtitel={l.naam}
            eenheid={isKg ? 'kg' : 'stuks'}
            bevestigLabel="Instellen"
            onBevestig={(waarde) => { zetAantal(l.key, String(waarde)); sluit(); }}
            onSluit={sluit}
          />
        );
      })()}

      {onbekendeBarcode && (
        <div
          onClick={() => setOnbekendeBarcode(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60 }}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, padding: 26, width: 360, maxWidth: '92vw', textAlign: 'center' }}>
            <div style={{ fontSize: 46, lineHeight: 1 }}>⚠️</div>
            <h3 style={{ margin: '10px 0 6px' }}>Onbekende barcode</h3>
            <p style={{ color: '#555', margin: '0 0 12px' }}>Dit product zit nog niet in het systeem.</p>
            <div style={{ fontFamily: 'monospace', fontSize: 18, fontWeight: 700, background: '#f3f4f6', borderRadius: 8, padding: '10px 12px', wordBreak: 'break-all' }}>
              {onbekendeBarcode}
            </div>
            <p style={{ color: '#6b7280', fontSize: 13, margin: '12px 0 16px' }}>
              Staat het artikel al in de kassa (bv. ingelezen van een factuur)? Koppel de code dan aan dat artikel.
              Anders voeg je het meteen toe (de barcode staat dan al ingevuld).
            </p>
            <button
              onClick={() => { const c = onbekendeBarcode; setOnbekendeBarcode(null); setKoppelCode(c); }}
              style={{ width: '100%', padding: 12, fontSize: 15, fontWeight: 600, borderRadius: 10, border: '1px solid #2563eb', cursor: 'pointer', color: '#1e40af', background: '#eff6ff', marginBottom: 8 }}
            >
              Koppel aan bestaand artikel
            </button>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                onClick={() => setOnbekendeBarcode(null)}
                style={{ flex: 1, padding: 14, fontSize: 16, borderRadius: 10, border: '1px solid #cbd5e1', cursor: 'pointer', background: '#fff' }}
              >
                Sluiten
              </button>
              <button
                onClick={() => { const c = onbekendeBarcode; setOnbekendeBarcode(null); setNieuwArtikel(c); }}
                autoFocus
                style={{ flex: 2, padding: 14, fontSize: 16, fontWeight: 700, borderRadius: 10, border: 'none', cursor: 'pointer', color: '#fff', background: '#16a34a' }}
              >
                + Artikel toevoegen
              </button>
            </div>
          </div>
        </div>
      )}

      {koppelCode !== null && (
        <KoppelBarcodeModal
          code={koppelCode}
          producten={producten}
          scanGenegeerd={koppelScan}
          onGekoppeld={codeGekoppeld}
          onSluit={() => { setKoppelCode(null); setKoppelScan(false); inputRef.current?.focus(); }}
        />
      )}

      {nieuwArtikel !== null && (
        <NieuwArtikelModal
          initBarcode={nieuwArtikel}
          afdelingen={afdelingen}
          categorieen={metaCategorieen}
          btwTarieven={btwTarieven}
          onAangemaakt={artikelAangemaakt}
          onSluit={() => setNieuwArtikel(null)}
        />
      )}
    </div>
  );
}

// Een onbekende streepjescode aan een bestaand artikel koppelen (bv. een artikel dat bij het inlezen
// van een factuur een eigen winkelcode kreeg): zoeken op naam, kiezen, bevestigen. Heeft het artikel
// al een echte streepjescode, dan eerst vragen of die vervangen mag worden.
function KoppelBarcodeModal({ code, producten, scanGenegeerd, onGekoppeld, onSluit }: {
  code: string;
  producten: ProductVol[];
  scanGenegeerd: boolean;
  onGekoppeld: (p: ProductVol) => void;
  onSluit: () => void;
}) {
  // Geen weegartikels: die worden gewogen (of via een weegetiket gescand); een vaste streepjescode
  // zou bij elke scan 1 kg aanrekenen.
  const kandidaten = useMemo(() => producten.filter((p) => p.actief !== false && !p.vrijePrijs && !p.isStatiegeld && p.eenheid !== 'KG'), [producten]);
  const index = useMemo(() => maakZoekIndex(kandidaten), [kandidaten]);
  const [tekst, setTekst] = useState('');
  const [gekozen, setGekozen] = useState<ProductVol | null>(null);
  const [vervangen, setVervangen] = useState(false);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState('');
  const res = useMemo(() => zoekOpNaam(index, tekst), [index, tekst]);
  const euroKort = (n: number | string) => `€ ${Number(n).toFixed(2).replace('.', ',')}`;

  async function koppel(vervang: boolean) {
    if (!gekozen || bezig) return;
    setBezig(true); setFout('');
    try {
      onGekoppeld(await zetProductBarcode(gekozen.id, code, vervang));
    } catch (e) {
      const f = e as ApiFout;
      if (f.code === 'BARCODE_VERVANGEN') setVervangen(true);
      else setFout(f.message || 'Koppelen mislukt');
    } finally {
      setBezig(false);
    }
  }
  function kies(p: ProductVol) { setGekozen(p); setVervangen(false); setFout(''); }

  const knop: CSSProperties = { flex: 1, padding: 12, fontSize: 15, borderRadius: 10, cursor: 'pointer' };
  return (
    <div onClick={() => { if (!bezig) onSluit(); }} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: 12 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, padding: 22, width: 460, maxWidth: '96vw', maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 style={{ margin: '0 0 6px' }}>Streepjescode koppelen</h3>
        <div style={{ fontFamily: 'monospace', fontSize: 16, fontWeight: 700, background: '#f3f4f6', borderRadius: 8, padding: '8px 10px', wordBreak: 'break-all' }}>{code}</div>
        {scanGenegeerd && (
          <p style={{ color: '#b45309', background: '#fef3c7', borderRadius: 8, padding: '6px 10px', fontSize: 13, margin: '8px 0 0' }}>
            Er werd intussen een product gescand: dat staat níet op het ticket. Werk eerst de koppeling af en scan het daarna opnieuw.
          </p>
        )}
        {!gekozen ? (
          <>
            <p style={{ color: '#6b7280', fontSize: 13, margin: '10px 0 6px' }}>Zoek het artikel op naam:</p>
            <input value={tekst} onChange={(e) => setTekst(e.target.value)} autoFocus placeholder="bv. cola zero"
              onKeyDown={(e) => { if (e.key === 'Enter' && res.enige) kies(res.enige); if (e.key === 'Escape') onSluit(); }}
              style={{ width: '100%', padding: 10, fontSize: 15, boxSizing: 'border-box', border: '1px solid #cbd5e1', borderRadius: 8 }} />
            <div style={{ marginTop: 6 }}>
              {zoektOpNaam(tekst) && res.treffers.length === 0 && <div style={{ padding: 8, fontSize: 13, color: '#6b7280' }}>Niets gevonden</div>}
              {res.treffers.slice(0, 8).map((p) => (
                <button key={p.id} onClick={() => kies(p)}
                  style={{ display: 'flex', justifyContent: 'space-between', gap: 10, width: '100%', padding: '9px 10px', border: 'none', borderBottom: '1px solid #f1f5f9', background: '#fff', cursor: 'pointer', textAlign: 'left', fontSize: 14 }}>
                  <span>{p.naam}{p.barcode ? <span style={{ color: '#9ca3af', fontSize: 12 }}> · {p.barcode}</span> : null}</span>
                  <span style={{ color: '#6b7280', whiteSpace: 'nowrap' }}>{euroKort(p.verkoopprijs)}</span>
                </button>
              ))}
            </div>
            <button onClick={onSluit} style={{ ...knop, width: '100%', marginTop: 12, border: '1px solid #cbd5e1', background: '#fff' }}>Annuleren</button>
          </>
        ) : (
          <>
            <p style={{ margin: '12px 0', fontSize: 15 }}>
              {vervangen
                ? <>"{gekozen.naam}" heeft al streepjescode <b>{gekozen.barcode}</b>. Vervangen door <b>{code}</b>?</>
                : <>Streepjescode koppelen aan <b>{gekozen.naam}</b> ({euroKort(gekozen.verkoopprijs)})? Daarna herkent de kassa het product bij elke scan.</>}
            </p>
            {fout && <p style={{ color: 'crimson', fontSize: 13 }}>{fout}</p>}
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => { setGekozen(null); setVervangen(false); }} disabled={bezig} style={{ ...knop, border: '1px solid #cbd5e1', background: '#fff' }}>Terug</button>
              {/* Geen autofocus: de Enter van een scanner zou anders deze knop indrukken. */}
              <button onClick={() => void koppel(vervangen)} disabled={bezig}
                style={{ ...knop, flex: 2, border: 'none', color: '#fff', fontWeight: 700, background: vervangen ? '#ea580c' : '#16a34a' }}>
                {bezig ? 'Bezig…' : vervangen ? 'Vervangen en op het ticket' : 'Koppelen en op het ticket'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// Nieuw artikel aanmaken vanuit de kassa: afdeling kiezen -> barcode scannen ->
// naam + prijs -> aanmaken (en eventueel meteen op het ticket).
function NieuwArtikelModal({
  initBarcode, afdelingen, categorieen, btwTarieven, onAangemaakt, onSluit,
}: {
  initBarcode: string;
  afdelingen: Afdeling[];
  categorieen: Categorie[];
  btwTarieven: BtwTarief[];
  onAangemaakt: (p: ProductVol, opTicket: boolean) => void;
  onSluit: () => void;
}) {
  const [afdId, setAfdId] = useState('');
  const [catId, setCatId] = useState('');
  const [barcode, setBarcode] = useState(initBarcode);
  const [naam, setNaam] = useState('');
  const [omschrijving, setOmschrijving] = useState('');
  const [prijs, setPrijs] = useState('');
  const [btwId, setBtwId] = useState(btwTarieven[0]?.id ?? '');
  const [eenheid, setEenheid] = useState('STUK');
  const [fout, setFout] = useState('');
  const [bezig, setBezig] = useState(false);
  const num = (s: string) => Number(s.replace(',', '.'));
  const cats = categorieen.filter((c) => c.afdelingId === afdId);

  async function aanmaken(opTicket: boolean) {
    setFout('');
    if (!afdId) { setFout('Kies eerst een afdeling.'); return; }
    if (!naam.trim()) { setFout('Geef een naam.'); return; }
    if (!(num(prijs) > 0)) { setFout('Geef een geldige prijs.'); return; }
    if (!btwId) { setFout('Kies een BTW-tarief.'); return; }
    setBezig(true);
    try {
      const input: ProductInput = {
        naam: naam.trim(),
        omschrijving: omschrijving.trim() || null,
        barcode: barcode.trim() || null,
        verkoopprijs: num(prijs),
        eenheid,
        btwTariefId: btwId,
        afdelingId: afdId,
        categorieId: catId || null,
      };
      const gemaakt = await createProduct(input);
      onAangemaakt(gemaakt as unknown as ProductVol, opTicket);
    } catch (e) {
      setFout(e instanceof Error ? e.message : 'Aanmaken mislukt');
    } finally { setBezig(false); }
  }

  const veldLabel: CSSProperties = { fontSize: 12, color: '#6b7280', fontWeight: 600, margin: '10px 0 3px' };
  const veld: CSSProperties = { width: '100%', padding: 10, fontSize: 15, boxSizing: 'border-box', border: '1px solid #cbd5e1', borderRadius: 8 };

  return (
    <div onClick={onSluit} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: 12 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, padding: 22, width: 440, maxWidth: '94vw', maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 style={{ margin: '0 0 4px' }}>Nieuw artikel</h3>

        <div style={veldLabel}>1. Kies de afdeling</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {afdelingen.map((a) => (
            <button key={a.id} onClick={() => { setAfdId(a.id); setCatId(''); }}
              style={{ padding: '8px 12px', borderRadius: 20, cursor: 'pointer', fontSize: 13,
                border: afdId === a.id ? '2px solid #16a34a' : '1px solid #cbd5e1',
                background: afdId === a.id ? '#ecfdf5' : '#fff', fontWeight: afdId === a.id ? 600 : 400 }}>
              {a.naam}
            </button>
          ))}
        </div>
        {cats.length > 0 && (
          <>
            <div style={veldLabel}>Categorie (optioneel)</div>
            <select value={catId} onChange={(e) => setCatId(e.target.value)} style={veld}>
              <option value="">—</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.naam}</option>)}
            </select>
          </>
        )}

        <div style={veldLabel}>2. Barcode (scan of typ)</div>
        <input autoFocus value={barcode} onChange={(e) => setBarcode(e.target.value)} placeholder="scan de barcode…" style={{ ...veld, fontFamily: 'monospace' }} />

        <div style={veldLabel}>Naam</div>
        <input value={naam} onChange={(e) => setNaam(e.target.value)} style={veld} />

        <div style={veldLabel}>Omschrijving (optioneel, ook zichtbaar in de webshop)</div>
        <textarea value={omschrijving} onChange={(e) => setOmschrijving(e.target.value)} maxLength={2000} rows={2} style={{ ...veld, resize: 'vertical', fontFamily: 'inherit' }} />

        <div style={{ display: 'flex', gap: 10 }}>
          <div style={{ flex: 1 }}>
            <div style={veldLabel}>Prijs (incl. BTW)</div>
            <input value={prijs} onChange={(e) => setPrijs(e.target.value)} inputMode="decimal" placeholder="0,00" style={veld} />
          </div>
          <div style={{ flex: 1 }}>
            <div style={veldLabel}>BTW</div>
            <select value={btwId} onChange={(e) => setBtwId(e.target.value)} style={veld}>
              {btwTarieven.map((t) => <option key={t.id} value={t.id}>{Number(t.percentage)}%</option>)}
            </select>
          </div>
          <div style={{ width: 100 }}>
            <div style={veldLabel}>Eenheid</div>
            <select value={eenheid} onChange={(e) => setEenheid(e.target.value)} style={veld}>
              <option value="STUK">Stuk</option>
              <option value="KG">Kg</option>
            </select>
          </div>
        </div>

        {fout && <p style={{ color: 'crimson', margin: '10px 0 0' }}>{fout}</p>}

        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <button onClick={onSluit} style={{ flex: 1, padding: 12, borderRadius: 10, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}>Annuleren</button>
          <button onClick={() => aanmaken(false)} disabled={bezig} style={{ flex: 1, padding: 12, borderRadius: 10, border: '1px solid #16a34a', background: '#fff', color: '#166534', cursor: 'pointer', fontWeight: 600 }}>Aanmaken</button>
          <button onClick={() => aanmaken(true)} disabled={bezig} style={{ flex: 2, padding: 12, borderRadius: 10, border: 'none', background: '#16a34a', color: '#fff', cursor: 'pointer', fontWeight: 700 }}>{bezig ? 'Bezig…' : 'Aanmaken + op ticket'}</button>
        </div>
      </div>
    </div>
  );
}

// Cijferklavier-pop-up voor een vrij bedrag (touchscreen-vriendelijk).
// Cent-voor-cent: tik 1 2 5 0 -> € 12,50.
function BedragModal({
  titel, subtitel, bevestigLabel = 'Toevoegen', eenheid = '€', metAantal = false, maximum, onBevestig, onSluit,
}: { titel: string; subtitel?: string; bevestigLabel?: string; eenheid?: '€' | 'kg' | '%' | 'stuks'; metAantal?: boolean; maximum?: number; onBevestig: (waarde: number, aantal: number) => void; onSluit: () => void }) {
  const [cijfers, setCijfers] = useState('');
  const [aantal, setAantal] = useState(1);
  const isKg = eenheid === 'kg';
  const isPct = eenheid === '%';
  const isStuks = eenheid === 'stuks';
  const deler = isPct || isStuks ? 1 : isKg ? 1000 : 100; // %/stuks : heel getal · kg : gram · € : cent
  const ruw = Number(cijfers || '0') / deler;
  const waarde = isPct ? Math.min(ruw, 100) : ruw; // korting begrensd op 100%
  const kan = waarde > 0 && (maximum == null || Math.round(waarde * 100) <= Math.round(maximum * 100));
  const weergave = isPct ? `${waarde} %` : isStuks ? `${waarde}` : isKg ? `${waarde.toFixed(3)} kg` : `€ ${waarde.toFixed(2)}`;

  function tik(d: string) {
    setCijfers((c) => {
      const n = (c + d).replace(/^0+(?=\d)/, '');
      return n.length > 8 ? c : n;
    });
  }
  function backspace() { setCijfers((c) => c.slice(0, -1)); }

  const toetsen = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0', '⌫'];
  return (
    <div onClick={onSluit} style={overlayStyle}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, padding: 20, width: 300, maxWidth: '92vw' }}>
        <h3 style={{ margin: '0 0 2px' }}>{titel}</h3>
        {subtitel && <div style={{ color: '#666', fontSize: 13, marginBottom: 12 }}>{subtitel}</div>}
        <div style={{ fontSize: 34, fontWeight: 800, textAlign: 'right', padding: '8px 12px', background: '#f3f4f6', borderRadius: 10, margin: subtitel ? '0 0 12px' : '10px 0 12px', fontVariantNumeric: 'tabular-nums' }}>
          {weergave}
        </div>
        {waarde > 0 && !kan && <div role="alert" style={{ color: '#b91c1c', fontWeight: 600, margin: '-4px 0 12px' }}>Dat is te veel: hooguit € {maximum!.toFixed(2)}.</div>}
        {metAantal && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <span style={{ fontSize: 14, color: '#374151', fontWeight: 600 }}>Aantal</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button onClick={() => setAantal((a) => Math.max(1, a - 1))} style={aantalTelKnop}>−</button>
              <span style={{ minWidth: 34, textAlign: 'center', fontSize: 22, fontWeight: 700 }}>{aantal}</span>
              <button onClick={() => setAantal((a) => a + 1)} style={aantalTelKnop}>+</button>
            </div>
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          {toetsen.map((t) => (
            <button
              key={t}
              onClick={() => (t === '⌫' ? backspace() : tik(t))}
              style={{ padding: '18px 0', fontSize: 22, fontWeight: 700, borderRadius: 10, cursor: 'pointer', border: '1px solid #cbd5e1', background: t === '⌫' ? '#f1f5f9' : '#fff' }}
            >
              {t}
            </button>
          ))}
          <button
            onClick={() => setCijfers('')}
            style={{ gridColumn: '1 / -1', padding: '12px 0', fontSize: 15, fontWeight: 700, borderRadius: 10, cursor: 'pointer', border: '1px solid #cbd5e1', background: '#f1f5f9', color: '#b91c1c' }}
          >
            Wissen (C)
          </button>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <button onClick={onSluit} style={{ flex: 1, padding: 14, borderRadius: 10, border: '1px solid #ccc', background: '#fff', cursor: 'pointer', fontSize: 16 }}>Annuleren</button>
          <button
            onClick={() => kan && onBevestig(isPct ? waarde : isStuks ? Math.round(waarde) : isKg ? Math.round(waarde * 1000) / 1000 : Math.round(waarde * 100) / 100, aantal)}
            disabled={!kan}
            style={{ flex: 2, padding: 14, borderRadius: 10, border: 'none', color: '#fff', fontWeight: 700, fontSize: 16, cursor: kan ? 'pointer' : 'not-allowed', background: kan ? '#16a34a' : '#9ca3af' }}
          >
            {bevestigLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

const aantalTelKnop: CSSProperties = {
  width: 44, height: 44, borderRadius: 10, fontSize: 22, fontWeight: 700, cursor: 'pointer',
  border: '1px solid #cbd5e1', background: '#fff',
};

const overlayStyle: CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50,
};

// Na het afrekenen van een cadeaubon: het nummer groot op het scherm, zodat de medewerker het
// op de bon kan schrijven. Sluit enkel met de knop (niet per ongeluk door ernaast te tikken).
function CadeaubonPopup({ bonnen, onOk }: { bonnen: { nummer: string; bedrag: number }[]; onOk: () => void }) {
  const meer = bonnen.length > 1;
  return (
    <div style={overlayStyle} role="dialog" aria-modal="true" aria-labelledby="cadeaubon-titel">
      <div style={{ background: '#fff', borderRadius: 14, padding: '22px 26px', width: 'min(440px, 92vw)', boxShadow: '0 10px 30px rgba(0,0,0,.25)', textAlign: 'center' }}>
        <div id="cadeaubon-titel" style={{ fontSize: 20, fontWeight: 800, marginBottom: 4 }}>{meer ? 'Cadeaubonnen verkocht' : 'Cadeaubon verkocht'}</div>
        <div style={{ color: '#374151', marginBottom: 14 }}>Schrijf {meer ? 'deze nummers elk op hun bon' : 'dit nummer op de cadeaubon'}:</div>
        {bonnen.map((b) => (
          <div key={b.nummer} style={{ border: '2px dashed #111', borderRadius: 10, padding: '10px 12px', margin: '8px 0' }}>
            <div style={{ fontFamily: 'monospace', fontSize: 34, fontWeight: 800, letterSpacing: 2 }}>{b.nummer}</div>
            <div style={{ fontSize: 18, fontWeight: 600 }}>€ {b.bedrag.toFixed(2)}</div>
          </div>
        ))}
        <div style={{ fontSize: 13, color: '#6b7280', margin: '10px 0 14px' }}>{meer ? 'De bonnen staan' : 'De bon staat'} in het cadeaubonregister en {meer ? 'de nummers staan' : 'het nummer staat'} ook op het ticket.</div>
        <button onClick={onOk} autoFocus style={{ width: '100%', padding: 14, fontSize: 17, fontWeight: 700, color: '#fff', background: '#2563eb', border: 'none', borderRadius: 8, cursor: 'pointer' }}>
          OK, genoteerd
        </button>
      </div>
    </div>
  );
}

// Weegflow: het gewicht komt (later) van de gekoppelde weegschaal; nu vult de
// medewerker het in of bevestigt de waarde. "Klopt dit?" vóór toevoegen.
function WeegModal({
  product, onBevestig, onEtiket, onSluit,
}: { product: ProductVol; onBevestig: (kg: number) => void; onEtiket: (kg: number) => void; onSluit: () => void }) {
  const [gewicht, setGewicht] = useState('');
  const kg = Number(gewicht.replace(',', '.'));
  const geldig = kg > 0 && !Number.isNaN(kg);
  // Hetzelfde bedrag als straks op het ticket (naar boven op 5 cent).
  const prijs = geldig ? lijnCent({ prijs: Number(product.verkoopprijs), aantal: kg, kortingPct: 0, vast: false, weeg: true }) / 100 : 0;
  return (
    <div
      onClick={onSluit}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 }}
    >
      <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 12, padding: 24, width: 320, maxWidth: '90vw' }}>
        <h3 style={{ margin: '0 0 4px' }}>{product.naam}</h3>
        <div style={{ color: '#666', fontSize: 13, marginBottom: 16 }}>⚖️ € {Number(product.verkoopprijs).toFixed(2)} per kg</div>
        <label style={{ fontSize: 13, color: '#666' }}>Gewicht (kg)</label>
        <input
          autoFocus
          value={gewicht}
          onChange={(e) => setGewicht(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && geldig) onBevestig(kg); }}
          inputMode="decimal"
          placeholder="bv. 0,750"
          style={{ width: '100%', padding: 10, fontSize: 18, boxSizing: 'border-box', marginTop: 4 }}
        />
        <div style={{ fontSize: 22, fontWeight: 700, marginTop: 12 }}>€ {prijs.toFixed(2)}</div>
        <div style={{ fontSize: 13, color: '#666', marginTop: 8 }}>Klopt dit gewicht?</div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button onClick={onSluit} style={{ flex: 1, padding: 12, borderRadius: 8, border: '1px solid #ccc', background: '#fff', cursor: 'pointer' }}>Annuleren</button>
          <button
            onClick={() => geldig && onBevestig(kg)}
            disabled={!geldig}
            style={{ flex: 2, padding: 12, borderRadius: 8, border: 'none', color: '#fff', fontWeight: 700, cursor: geldig ? 'pointer' : 'not-allowed', background: geldig ? '#16a34a' : '#9ca3af' }}
          >
            Ja, toevoegen
          </button>
        </div>
        <button
          onClick={() => geldig && onEtiket(kg)}
          disabled={!geldig}
          title="Etiket met barcode om op de verpakking te plakken"
          style={{ width: '100%', marginTop: 10, padding: 11, borderRadius: 8, border: '1px solid #0d4589', background: '#fff', color: '#0d4589', fontWeight: 600, cursor: geldig ? 'pointer' : 'not-allowed' }}
        >
          🏷️ Etiket afdrukken
        </button>
      </div>
    </div>
  );
}

const knopMini: CSSProperties = {
  border: '1px solid #ccc', background: '#fff', borderRadius: 4,
  width: 26, height: 26, cursor: 'pointer', fontSize: 16, lineHeight: 1,
};

const diversenKnop: CSSProperties = {
  padding: '10px 14px', borderRadius: 10, cursor: 'pointer', fontWeight: 600, fontSize: 14,
  border: '1px solid #c7d2fe', background: '#eef2ff', color: '#0d4589',
};

function ticketTab(actief: boolean): CSSProperties {
  return {
    display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderRadius: 10,
    cursor: 'pointer', userSelect: 'none',
    border: actief ? '1px solid #0d4589' : '1px solid #cbd5e1',
    background: actief ? '#0d4589' : '#fff',
    color: actief ? '#fff' : '#0d1c33',
  };
}

const tegelGrid: CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 8,
};
function tegel(bg: string, border: string): CSSProperties {
  return {
    textAlign: 'left', padding: '12px 10px', borderRadius: 10, cursor: 'pointer',
    border: `1px solid ${border}`, background: bg, minHeight: 56,
  };
}
function filterKnop(actief: boolean): CSSProperties {
  return {
    padding: '6px 12px', borderRadius: 20, cursor: 'pointer', fontSize: 13,
    border: actief ? '2px solid #2563eb' : '1px solid #ccc',
    background: actief ? '#eff6ff' : '#fff', fontWeight: actief ? 600 : 400,
  };
}

// Ticket met BTW-uitsplitsing, betaalwijze en (bij cash) teruggave.
export function TicketWeergave({ ticket, onNieuw, nieuwLabel = 'Nieuwe verkoop', autoPrint = true }: { ticket: TicketData; onNieuw: () => void; nieuwLabel?: string; autoPrint?: boolean }) {
  // Druk het ticket automatisch af zodra de verkoop klaar is (bonprinter).
  // Uit te zetten met localStorage 'kassa.autoprint' = 'uit', of per gebruik
  // met autoPrint={false} (bv. enkel bekijken, zoals bij de rekeningen).
  useEffect(() => {
    if (!autoPrint) return;
    if (localStorage.getItem('kassa.autoprint') === 'uit') return;
    const t = setTimeout(() => { try { window.print(); } catch { /* geen printer */ } }, 300);
    return () => clearTimeout(t);
  }, [autoPrint]);

  // Geen betaalwijze en geen deelbetalingen = verkoop "op rekening".
  const betaalLabel = ticket.betaalwijze ? betaalNaam(ticket.betaalwijze) : 'Op rekening';
  return (
    <div style={{ maxWidth: 380 }}>
      <style>{`
        @media print {
          @page { size: 80mm auto; margin: 0; }
          html, body { margin: 0 !important; padding: 0 !important; }
          nav { display: none !important; }
          body * { visibility: hidden; }
          .ticket-print, .ticket-print * { visibility: visible; }
          .ticket-print {
            position: absolute; left: 0; top: 0;
            width: 80mm; box-sizing: border-box; padding: 2mm 3mm 20mm 9mm !important;
            border: none !important; border-radius: 0 !important;
            font-family: monospace; color: #000;
          }
        }
      `}</style>
      {ticket.offline && (
        <div style={{ background: '#fef3c7', border: '1px solid #f59e0b', color: '#92400e', borderRadius: 8, padding: '8px 12px', marginBottom: 10, fontSize: 13 }}>
          ⚠ Offline bewaard — wordt automatisch verstuurd zodra er weer verbinding is.
          {ticket.cadeaubonVolgt && <div style={{ marginTop: 4, fontWeight: 700 }}>Cadeaubon of tegoedbon: het nummer krijg je pas als de verbinding terug is. Zoek het dan op bij Cadeaubons (bovenaan de lijst).</div>}
        </div>
      )}
      <div className="ticket-print" style={{ border: '1px solid #ddd', borderRadius: 8, padding: 20, fontFamily: 'monospace' }}>
        <div style={{ textAlign: 'center', fontWeight: 800, fontSize: 22, letterSpacing: '.03em', marginBottom: 2 }}>Marché</div>
        <div style={{ textAlign: 'center', fontSize: 11, color: '#666', letterSpacing: '.1em', marginBottom: 4 }}>KASSATICKET</div>
        <div style={{ textAlign: 'center', fontSize: 12, color: '#666' }}>
          {new Date(ticket.datum).toLocaleString('nl-BE')}
        </div>
        {ticket.verkoper && (
          <div style={{ textAlign: 'center', fontSize: 12, color: '#666' }}>
            Verkoper: {ticket.verkoper}
          </div>
        )}
        <hr />
        {ticket.lijnen.map((l, i) => (
          <div key={i}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start', fontSize: 13 }}>
              <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word' }}>{l.aantal} × {l.naam}</span>
              <span style={{ whiteSpace: 'nowrap', flex: 'none' }}>€ {l.totaal.toFixed(2)}</span>
            </div>
            {l.kortingPct != null && l.kortingPct > 0 && l.origineelTotaal != null && (
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11, color: '#166534' }}>
                <span>&nbsp;&nbsp;was <span style={{ textDecoration: 'line-through' }}>€ {l.origineelTotaal.toFixed(2)}</span> · korting −{l.kortingPct}%</span>
              </div>
            )}
          </div>
        ))}
        <hr />
        {ticket.verkoopKortingPct != null && ticket.verkoopKortingPct > 0 && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
              <span>Subtotaal</span>
              <span style={{ whiteSpace: 'nowrap' }}>€ {(ticket.subtotaal ?? ticket.totaal).toFixed(2)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13, color: '#166534' }}>
              <span>Korting −{ticket.verkoopKortingPct}%</span>
              <span style={{ whiteSpace: 'nowrap' }}>−€ {((ticket.subtotaal ?? ticket.totaal) - ticket.totaal).toFixed(2)}</span>
            </div>
          </>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: 700, fontSize: 16 }}>
          <span>TOTAAL</span>
          <span style={{ whiteSpace: 'nowrap' }}>€ {ticket.totaal.toFixed(2)}</span>
        </div>
        <div style={{ marginTop: 8, fontSize: 12, color: '#555' }}>
          {ticket.btwOverzicht.map((b) => (
            <div key={b.percentage} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ flex: 1, minWidth: 0 }}>BTW {b.percentage}% (maatstaf <span style={{ whiteSpace: 'nowrap' }}>€ {b.maatstaf.toFixed(2)}</span>)</span>
              <span style={{ whiteSpace: 'nowrap', flex: 'none' }}>€ {b.btw.toFixed(2)}</span>
            </div>
          ))}
        </div>
        <hr />
        {ticket.betalingen && ticket.betalingen.length > 0 ? (
          ticket.betalingen.map((b, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
              <span>Betaald ({betaalNaam(b.betaalwijze)})</span>
              <span style={{ whiteSpace: 'nowrap' }}>€ {b.bedrag.toFixed(2)}</span>
            </div>
          ))
        ) : (
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
            <span>Betaald ({betaalLabel})</span>
            <span style={{ whiteSpace: 'nowrap' }}>€ {ticket.totaal.toFixed(2)}</span>
          </div>
        )}
        {ticket.ontvangen != null && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
              <span>Ontvangen</span><span style={{ whiteSpace: 'nowrap' }}>€ {ticket.ontvangen.toFixed(2)}</span>
            </div>
            {ticket.teruggeven != null && (
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13, fontWeight: 700 }}>
                <span>Teruggegeven</span><span style={{ whiteSpace: 'nowrap' }}>€ {ticket.teruggeven.toFixed(2)}</span>
              </div>
            )}
          </>
        )}
        {ticket.tegoedbon && (
          <div style={{ margin: '10px 0', padding: 10, border: '2px dashed #111', textAlign: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: 15, letterSpacing: 1 }}>TEGOEDBON</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>€ {ticket.tegoedbon.bedrag.toFixed(2)}</div>
            <div style={{ fontFamily: 'monospace', fontSize: 16, fontWeight: 700 }}>{ticket.tegoedbon.nummer}</div>
            <div style={{ fontSize: 11, marginTop: 4 }}>Geldig als betaalmiddel in de winkel. Bewaar dit ticket; niet inwisselbaar voor geld.</div>
          </div>
        )}
        {(ticket.cadeaubonnen ?? []).map((b) => (
          <div key={b.nummer} style={{ margin: '10px 0', padding: 10, border: '2px dashed #111', textAlign: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: 15, letterSpacing: 1 }}>CADEAUBON{b.geannuleerd ? ' — VERVALLEN' : ''}</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>€ {b.bedrag.toFixed(2)}</div>
            <div style={{ fontFamily: 'monospace', fontSize: 16, fontWeight: 700 }}>{b.nummer}</div>
          </div>
        ))}
        <hr />
        <div style={{ textAlign: 'center', fontSize: 11, color: '#555', marginTop: 6, lineHeight: 1.5 }}>
          <div>Onderbossenaarstraat 1, Maarkedal</div>
          <div>BTW BE-0801311258</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <button onClick={() => window.print()} style={{ flex: 1, padding: 12, cursor: 'pointer' }}>
          Afdrukken
        </button>
        <button
          onClick={onNieuw}
          style={{ flex: 2, padding: 12, cursor: 'pointer', fontWeight: 700, color: '#fff', background: '#2563eb', border: 'none', borderRadius: 6 }}
        >
          {nieuwLabel}
        </button>
      </div>
    </div>
  );
}
