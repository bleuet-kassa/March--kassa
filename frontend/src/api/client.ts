// Kleine helper om de centrale server aan te spreken.
const BASE = '/api';

export type BtwTarief = { id: string; naam: string; percentage: string };
export type Product = {
  id: string;
  naam: string;
  barcode: string | null;
  verkoopprijs: string; // incl. BTW (consumentenprijs)
  isAlcohol: boolean;
  btwTarief: BtwTarief;
};

export type Betaalwijze = 'CASH' | 'BANCONTACT' | 'KAART' | 'OVERSCHRIJVING' | 'QR' | 'EIGEN_REKENING' | 'CADEAUBON' | 'MAALTIJDCHEQUE';

// prijs = de stukprijs die de kassa toonde: intussen gewijzigd -> 409 PRIJS_GEWIJZIGD (niets afgerekend).
export type AfrekenLijn = { productId: string; aantal: number; kortingPct?: number; bedrag?: number; prijs?: number };

// "Diversen"/vrij-bedrag-knoppen voor de kassa (Diversen 6%/12%, Cadeaubon).
export type SpeciaalProduct = { id: string; naam: string; interneCode: string | null; btwTarief: BtwTarief; vrijePrijs: boolean };
export async function getSpeciaalProducten(): Promise<SpeciaalProduct[]> {
  return (await fetch(`${BASE}/producten/speciaal`)).json();
}

// --- Agenda van de zaak (manuele bestellingen/agendapunten + webshopbestellingen) ---
export type AgendaItem = {
  id: string; dag: string; tijd: string | null; soort: string; bron: string; titel: string; omschrijving: string | null;
  klantNaam: string | null; klantTelefoon: string | null; klantEmail: string | null; bedrag: number | null;
  locatie: string | null; categorie: string | null; status: string; verkoopId: string | null; aangemaaktDoor: string | null; createdAt: string; updatedAt: string;
  // webshopbestelling: ongelezen tot iemand op "Gelezen" klikt; dan verhuist ze naar afhaalDag/afhaalTijd
  gelezen: boolean; afhaalDag: string | null; afhaalTijd: string | null;
  herhalingId?: string | null; // komt uit een terugkerende activiteit
};
// Terugkerende activiteiten (wekelijks / om de 2 weken / maandelijks); elke dag wordt een gewoon agendapunt.
export type AgendaHerhaling = {
  id: string; titel: string; soort: string; categorie: string | null; locatie: string | null; tijd: string | null; omschrijving: string | null; klantNaam: string | null;
  frequentie: 'WEKELIJKS' | 'TWEEWEKELIJKS' | 'MAANDELIJKS'; weekdagen: number[]; dagVanMaand: number | null; start: string; einde: string | null; actief: boolean;
};
export type HerhalingInput = Omit<AgendaHerhaling, 'id'>;
export async function getAgendaHerhalingen(): Promise<AgendaHerhaling[]> {
  return jsonOrThrow(await fetch(`${BASE}/agenda/herhalingen`));
}
export async function maakAgendaHerhaling(input: HerhalingInput): Promise<AgendaHerhaling> {
  return jsonOrThrow(await fetch(`${BASE}/agenda/herhalingen`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function wijzigAgendaHerhaling(id: string, input: Partial<HerhalingInput>): Promise<AgendaHerhaling> {
  return jsonOrThrow(await fetch(`${BASE}/agenda/herhalingen/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function verwijderAgendaHerhaling(id: string): Promise<{ ok: true }> {
  return jsonOrThrow(await fetch(`${BASE}/agenda/herhalingen/${id}`, { method: 'DELETE' }));
}
export async function markeerAgendaGelezen(id: string): Promise<AgendaItem> {
  return jsonOrThrow(await fetch(`${BASE}/agenda/${id}/gelezen`, { method: 'POST' }));
}
export type AgendaInput = { dag: string; tijd?: string | null; soort?: string; titel: string; omschrijving?: string | null; klantNaam?: string | null; klantTelefoon?: string | null; klantEmail?: string | null; bedrag?: number | null; locatie?: string | null; categorie?: string | null; status?: string };
export async function getAgenda(van: string, tot: string): Promise<AgendaItem[]> {
  return jsonOrThrow(await fetch(`${BASE}/agenda?van=${van}&tot=${tot}`));
}
export async function maakAgendaItem(input: AgendaInput): Promise<AgendaItem> {
  return jsonOrThrow(await fetch(`${BASE}/agenda`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function wijzigAgendaItem(id: string, input: Partial<AgendaInput>): Promise<AgendaItem> {
  return jsonOrThrow(await fetch(`${BASE}/agenda/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function verwijderAgendaItem(id: string): Promise<{ ok: true }> {
  return jsonOrThrow(await fetch(`${BASE}/agenda/${id}`, { method: 'DELETE' }));
}
// Excel-export: haalt het bestand op (met token) en start de download in de browser.
// categorie leeg = alles (tabblad per categorie); anders enkel die categorie.
export async function downloadAgendaExcel(van: string, tot: string, categorie = ''): Promise<void> {
  const res = await fetch(`${BASE}/agenda/export.xlsx?van=${van}&tot=${tot}${categorie ? `&categorie=${categorie}` : ''}`);
  if (!res.ok) { const body = await res.json().catch(() => null); throw new Error(body?.message ?? 'Export mislukt'); }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `agenda${categorie ? '-' + categorie.toLowerCase() : ''}-${van}-tot-${tot}.xlsx`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// --- Spreuk van de dag (startscherm kassa) ---
export type Spreuk = { id: string; tekst: string; auteur: string | null; emoji: string | null; bron: string; actief: boolean; createdAt: string };
export async function getSpreukVanDaag(): Promise<{ vandaag: Spreuk | null; carrousel: Spreuk[]; datum: string }> {
  return jsonOrThrow(await fetch(`${BASE}/spreuken/vandaag`));
}
export async function getSpreuken(): Promise<{ spreuken: Spreuk[]; aiBeschikbaar: boolean; laatsteAanvulling: { datum: string; door: string; toegevoegd: number } | null; planning: string }> {
  return jsonOrThrow(await fetch(`${BASE}/spreuken`));
}
export async function voegSpreukToe(input: { tekst: string; auteur?: string; emoji?: string }): Promise<Spreuk> {
  return jsonOrThrow(await fetch(`${BASE}/spreuken`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function zetSpreukActief(id: string, actief: boolean): Promise<Spreuk> {
  return jsonOrThrow(await fetch(`${BASE}/spreuken/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actief }) }));
}
export async function verwijderSpreuk(id: string): Promise<{ ok: true }> {
  return jsonOrThrow(await fetch(`${BASE}/spreuken/${id}`, { method: 'DELETE' }));
}
export async function vulSpreukenAan(aantal = 7): Promise<{ toegevoegd: number; spreuken: { tekst: string; auteur: string }[] }> {
  return jsonOrThrow(await fetch(`${BASE}/spreuken/aanvullen`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aantal }) }));
}

// rechten = toegangen per functionaliteit (zie src/rechten.ts); beheerders hebben alles.
export type Gebruiker = { id: string; naam: string; rol: string; rechten?: string[] };
export async function getIk(): Promise<Gebruiker> {
  return jsonOrThrow(await fetch(`${BASE}/auth/ik`));
}

export type Ticket = {
  id: string;
  datum: string;
  betaalwijze: Betaalwijze | null; // null bij "op rekening" of gesplitste betaling
  betalingen?: { betaalwijze: Betaalwijze; bedrag: number }[]; // gesplitste betaling
  verkoper: string | null;
  offline?: boolean; // true = lokaal bewaard, nog te synchroniseren
  kortingReden?: string | null; // verkoopbrede korting (bv. "Korting 10%")
  verkoopKortingPct?: number | null; // verkoopbrede korting (%)
  subtotaal?: number; // som van de lijnen vóór de verkoopbrede korting
  totaal: number;
  ontvangen: number | null;
  teruggeven: number | null;
  lijnen: {
    naam: string;
    aantal: number;
    eenheidsprijs: number;
    btwPercentage: number;
    totaal: number;
    kortingPct?: number | null; // lijnkorting (%)
    origineelTotaal?: number | null; // lijntotaal vóór de lijnkorting
  }[];
  btwOverzicht: { percentage: number; maatstaf: number; btw: number }[];
  tegoedbon?: { nummer: string; bedrag: number } | null; // terugbetaling als tegoedbon (bv. leeggoed)
  cadeaubonnen?: { nummer: string; bedrag: number; geannuleerd?: boolean }[]; // verkochte cadeaubonnen (nummer op de bon schrijven)
  cadeaubonVolgt?: boolean; // offline verkochte cadeaubon: het nummer komt pas na de synchronisatie
};

export async function getProductByBarcode(barcode: string): Promise<Product> {
  const res = await fetch(`${BASE}/producten/barcode/${encodeURIComponent(barcode)}`);
  if (!res.ok) throw new Error('Product niet gevonden');
  return res.json();
}

export async function getProducten(): Promise<Product[]> {
  const res = await fetch(`${BASE}/producten`);
  return res.json();
}

// Factuur gewenst bij een kassaverkoop: bestaand bedrijf (op-rekening-lijst) of nieuwe klant met BTW-nr.
export type FactuurKeuze = { bedrijfId?: string; klantId?: string; klant?: { naam: string; btwNummer?: string; email?: string; adres?: string; telefoon?: string } };
export async function afrekenen(input: {
  lijnen: AfrekenLijn[];
  betaalwijze?: Betaalwijze; // weglaten bij "op rekening"
  betalingen?: { betaalwijze: Betaalwijze; bedrag: number }[]; // gesplitste betaling (max. 2)
  factuur?: FactuurKeuze; // factuur volgt (per ticket), betaald of openstaand
  ontvangen?: number;
  gebruikerId?: string;
  kortingReden?: string;
  verkoopKortingPct?: number;
  rekeningBedrijfId?: string; // "op rekening": geboekt op bedrijf + lid
  rekeningLidId?: string;
  idempotencyKey?: string;
  offline?: boolean; // uit de wachtrij: de prijzen van toen blijven gelden
}): Promise<Ticket> {
  const res = await fetch(`${BASE}/verkopen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    // Met de code en de status van de server: de kassa (bv. PRIJS_GEWIJZIGD) en de offline-wachtrij
    // reageren daar zelf op.
    const body = await res.json().catch(() => null);
    const fout: ApiFout = new Error(body?.message ?? 'Afrekenen mislukt');
    if (typeof body?.code === 'string') fout.code = body.code;
    if (Array.isArray(body?.prijzen)) fout.prijzen = body.prijzen;
    fout.status = res.status;
    throw fout;
  }
  return res.json();
}

// --- Verkopen terugvinden / ticket herafdrukken ---
export type VerkoopKort = {
  id: string; datum: string; totaal: number;
  betaalwijze: Betaalwijze | null; kanaal: string; leverwijze: string | null;
  betalingen?: { betaalwijze: Betaalwijze; bedrag: number }[]; // de delen, met hun bedrag
  verkoper: string | null; aantalLijnen: number;
  afgesloten?: boolean; geannuleerd?: boolean;
  // Op rekening / factuur: status die meebeweegt (nog te factureren → factuur X → betaald).
  opRekening?: boolean; klantNaam?: string | null; factuurGewenst?: boolean;
  factuur?: { id: string; nummer: string; bron: string; betaalstatus: string; betaalwijze: string | null; betaald: number; totaal: number; naarScrada: boolean; inScrada: boolean } | null;
};
export async function getVerkopen(datum?: string): Promise<VerkoopKort[]> {
  const q = datum ? `?datum=${encodeURIComponent(datum)}` : '';
  return jsonOrThrow(await fetch(`${BASE}/verkopen${q}`));
}
export async function getTicket(id: string): Promise<Ticket> {
  return jsonOrThrow(await fetch(`${BASE}/verkopen/${id}/ticket`));
}
// Een verkoop annuleren/schrappen (admin): telt niet meer mee in de dagafsluiting,
// de voorraad wordt teruggeboekt.
export async function annuleerVerkoop(id: string, reden?: string): Promise<Ticket> {
  return jsonOrThrow(await fetch(`${BASE}/verkopen/${id}/annuleer`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reden }),
  }));
}
// De betaalwijze van een bestaande verkoop wijzigen (beheerderswachtwoord vereist).
// betalingen: in twee delen (bv. een stuk met maaltijdcheques), samen het totaal van de verkoop.
// dagafsluiting: zat de verkoop in een afgesloten dag, schoof die mee (aangepast) of niet, en waarom niet.
// afwijking: zoveel telt die dag meer (+) of minder (-) dan haar verkopen, los van deze correctie.
export type BetaalwijzeDag = {
  boekdatum: string; aangepast: boolean; afwijking?: { betaalwijze: string; bedrag: number }[];
  reden?: 'IN_SCRADA' | 'VOOR_STARTDATUM' | 'GEEN_ONTVANGST' | 'BEDRIJF_OP_FACTUUR' | 'ONGEWIJZIGD';
} | null;
export async function wijzigVerkoopBetaalwijze(id: string, betaalwijze: Betaalwijze, wachtwoord: string, betalingen?: { betaalwijze: Betaalwijze; bedrag: number }[]): Promise<Ticket & { dagafsluiting?: BetaalwijzeDag }> {
  return jsonOrThrow(await fetch(`${BASE}/verkopen/${id}/betaalwijze`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ betaalwijze, wachtwoord, betalingen }),
  }));
}
// Een verkoop volledig verwijderen (harde delete). De server laat dit enkel toe
// voor een ingelogde beheerder (rol BEHEER/BEHEERDER); geen wachtwoord nodig.
export async function verwijderVerkoop(id: string): Promise<{ ok: true; id: string }> {
  return jsonOrThrow(await fetch(`${BASE}/verkopen/${id}`, { method: 'DELETE' }));
}

// --- Auth (verkoper) ---
// rechten = effectieve toegangen; rechtenIngesteld = false zolang de standaard geldt.
export type Personeelslid = { id: string; naam: string; email: string; rol: string; actief: boolean; rechten: string[]; rechtenIngesteld: boolean; tankkaart: boolean; tankkaartNummer: string | null; tankkaartHeeftCode: boolean };
// --- Klantrekeningen: overzicht per klant + uittreksel met lopend saldo ---
export type RekeningKlant = { sleutel: string; naam: string; btwNummer: string | null; telefoon: string | null; aankopen: number; aantal: number; betaald: number; nogTeFactureren: number; saldo: number; laatste: string; isBedrijf: boolean };
export type UittrekselRegel = {
  datum: string; soort: 'AANKOOP' | 'FACTUUR' | 'BETALING'; omschrijving: string; detail: string; verkoopId: string | null; bedrag: number; status: string; saldo: number;
  lid?: string | null; artikels?: string | null; factuurNummer?: string | null;
  gefactureerd?: boolean; factuurRef?: string | null; // handmatig als gefactureerd aangeduid (buiten de kassa)
  btw?: { pct: number; incl: number; btw: number }[]; // per BTW-tarief (enkel aankopen die meetellen)
};
export type Uittreksel = {
  sleutel: string;
  klant: { naam: string; btwNummer: string | null; adres: string | null; email: string | null; telefoon: string | null; isBedrijf: boolean };
  van: string | null; tot: string | null; vorigSaldo: number | null;
  regels: UittrekselRegel[];
  totalen: { aankopen: number; betalingen: number; aantalAankopen: number; eindSaldo: number; nogTeFactureren: number };
  opmerking: string | null;
};
export async function getRekeningKlanten(): Promise<RekeningKlant[]> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/rekening-klanten`));
}
export async function getRekeningUittreksel(sleutel: string, van?: string, tot?: string): Promise<Uittreksel> {
  const q = new URLSearchParams({ sleutel });
  if (van) q.set('van', van);
  if (tot) q.set('tot', tot);
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/rekening-uittreksel?${q.toString()}`));
}

// --- Uurroosters (planning) ---
export type Dienst = { id: string; gebruikerId: string; dag: string; start: string; eind: string; pauzeMin: number; locatie: string | null; opmerking: string | null; uren: number };
export type DienstInput = { gebruikerId: string; dag: string; start: string; eind: string; pauzeMin?: number; locatie?: string | null; opmerking?: string | null };
export type PlanningMedewerker = { id: string; naam: string; afdelingen: string[]; statuut: string | null; urenPerWeek: number | null; maxUrenDag: number; maxUrenWeek: number };
// Een categorie (ploeg) van het personeel, bv. Keuken restaurant; locatie = waar die ploeg werkt.
export type PlanningCategorie = { id: string; naam: string; locatie: string; actief: boolean };
export async function getPlanning(van: string, tot: string): Promise<{ categorieen: PlanningCategorie[]; diensten: Dienst[]; medewerkers: PlanningMedewerker[] }> {
  return jsonOrThrow(await fetch(`${BASE}/planning?van=${van}&tot=${tot}`));
}
export async function maakDienst(input: DienstInput): Promise<Dienst> {
  return jsonOrThrow(await fetch(`${BASE}/planning`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function wijzigDienst(id: string, input: Partial<DienstInput>): Promise<Dienst> {
  return jsonOrThrow(await fetch(`${BASE}/planning/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function verwijderDienst(id: string): Promise<{ ok: true }> {
  return jsonOrThrow(await fetch(`${BASE}/planning/${id}`, { method: 'DELETE' }));
}
export async function kopieerPlanningWeek(van: string, naar: string): Promise<{ gekopieerd: number; overgeslagen: number }> {
  return jsonOrThrow(await fetch(`${BASE}/planning/kopieer-week`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ van, naar }) }));
}
// Eigen rooster voor de komende weken (elke ingelogde medewerker).
export async function getMijnRooster(weken = 4): Promise<{ naam: string; van: string; tot: string; vandaag: string; urenPerWeek: number | null; diensten: Dienst[] }> {
  return jsonOrThrow(await fetch(`${BASE}/planning/mijn?weken=${weken}`));
}

// --- Personeelsdossier per medewerker (enkel beheerders) ---
export type PersoneelsProfiel = {
  voornaam: string | null; achternaam: string | null; telefoon: string | null; privEmail: string | null; adres: string | null;
  geboortedatum: string | null; noodcontactNaam: string | null; noodcontactTelefoon: string | null;
  rijksregisterMasker: string | null; ibanMasker: string | null;
  statuut: string | null; ondernemingId: string | null; functie: string | null; afdelingen: string[]; verantwoordelijkVoor: string[];
  inDienst: string | null; uitDienst: string | null;
  urenPerWeek: number | null; urenPerDag: number | null; maxUrenDag: number | null; maxUrenWeek: number | null; maxUrenMaand: number | null; jaarContingent: number | null;
  verlofdagenJaar: number | null; verlofdagenSaldo: number | null; recupUrenSaldo: number | null;
  maatBovenstuk: string | null; maatBroek: string | null; maatJas: string | null; maatSchort: string | null; maatSchoenen: string | null; kledijOpmerking: string | null;
  notities: string | null; updatedAt: string | null;
};
export type PersoneelsDossier = {
  account: { id: string; naam: string; email: string; rol: string; actief: boolean; rechten: string[]; createdAt: string; tankkaart: boolean; tankkaartNummer: string | null; tankkaartHeeftCode: boolean };
  profiel: PersoneelsProfiel;
  omzet: { maand: { totaal: number; tickets: number }; jaar: { totaal: number; tickets: number }; laatsteVerkoop: string | null };
};
export type ProfielInput = Partial<Omit<PersoneelsProfiel, 'rijksregisterMasker' | 'ibanMasker' | 'updatedAt'>> & { rijksregister?: string | null; iban?: string | null };
export async function getPersoneelsDossier(id: string): Promise<PersoneelsDossier> {
  return jsonOrThrow(await fetch(`${BASE}/personeel/${id}`));
}
export async function zetPersoneelsDossier(id: string, input: ProfielInput): Promise<PersoneelsDossier> {
  return jsonOrThrow(await fetch(`${BASE}/personeel/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
// Categorieën (ploegen) van het personeel: Winkel, Keuken restaurant, Zaal restaurant... (enkel beheerders).
export type Personeelscategorie = PlanningCategorie & { volgorde: number; medewerkers: number; verantwoordelijken: number };
export type CategorieInput = { naam?: string; locatie?: string; volgorde?: number; actief?: boolean };
export async function getPersoneelCategorieen(): Promise<Personeelscategorie[]> {
  return jsonOrThrow(await fetch(`${BASE}/personeel/categorieen`));
}
export async function maakPersoneelCategorie(input: CategorieInput): Promise<Personeelscategorie[]> {
  return jsonOrThrow(await fetch(`${BASE}/personeel/categorieen`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function wijzigPersoneelCategorie(id: string, input: CategorieInput): Promise<Personeelscategorie[]> {
  return jsonOrThrow(await fetch(`${BASE}/personeel/categorieen/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function verwijderPersoneelCategorie(id: string): Promise<Personeelscategorie[]> {
  return jsonOrThrow(await fetch(`${BASE}/personeel/categorieen/${encodeURIComponent(id)}`, { method: 'DELETE' }));
}
export async function getPersoneelGevoelig(id: string): Promise<{ rijksregister: string | null; iban: string | null }> {
  return jsonOrThrow(await fetch(`${BASE}/personeel/${id}/gevoelig`));
}

// Pincode van de tankkaart (enkel beheerders).
export async function getTankkaartCode(id: string): Promise<{ code: string | null }> {
  return jsonOrThrow(await fetch(`${BASE}/auth/personeel/${id}/tankkaart-code`));
}

// Actieve verkopers (voor de verkoper-keuze per ticket aan de kassa).
export async function getGebruikers(): Promise<Gebruiker[]> {
  return (await fetch(`${BASE}/auth/gebruikers`)).json();
}
// Volledig personeelsbeheer (incl. niet-actieve accounts).
export async function getPersoneel(): Promise<Personeelslid[]> {
  return (await fetch(`${BASE}/auth/personeel`)).json();
}
export async function nieuwPersoneelslid(input: { naam: string; email: string; wachtwoord: string; rol?: string; rechten?: string[] }): Promise<Personeelslid> {
  return jsonOrThrow(
    await fetch(`${BASE}/auth/personeel`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    }),
  );
}
export async function updatePersoneelslid(id: string, input: { naam?: string; rol?: string; actief?: boolean; wachtwoord?: string; rechten?: string[] | null; tankkaart?: boolean; tankkaartNummer?: string | null; tankkaartCode?: string | null }): Promise<Personeelslid> {
  return jsonOrThrow(
    await fetch(`${BASE}/auth/personeel/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    }),
  );
}

export async function login(email: string, wachtwoord: string): Promise<Gebruiker & { token: string }> {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, wachtwoord }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.message ?? 'Inloggen mislukt');
  }
  return res.json();
}

// --- Dagontvangsten (wettelijk dagrapport) ---
export type BtwRij = { percentage: number; maatstaf: number; btw: number };
export type Dagrapport = {
  id?: string;
  volgnummer: number | null;
  onderneming: { naam: string; ondernemingsnummer: string; btwNummer: string | null; adres: string | null } | null;
  locatie: string;
  verkoper: string | null;
  vanaf: string | null;
  tot: string | null;
  boekdatum?: string | null; // kassadag YYYY-MM-DD (afsluiten na middernacht = nog de vorige dag)
  maandtotaal?: { maand: string; totaal: number; dagen: number } | null; // dagontvangsten van de maand t.e.m. deze dag
  // Aankopen op rekening van bedrijven (op factuur): NIET in de dagontvangsten, komen op de factuur.
  bedrijvenOpFactuur?: { aantal: number; incl: number; perBedrijf: { naam: string; incl: number }[] } | null;
  // Vergeten dagen: elke kassadag wordt apart afgesloten. openDagen = latere dagen die
  // nog open staan (voorbeeld); resterendeDagen = na deze afsluiting nog open;
  // extraAfsluitingen = bij bevestiging op de telefoon ook afgesloten dagen.
  openDagen?: string[];
  resterendeDagen?: string[];
  extraAfsluitingen?: { id: string; boekdatum: string; volgnummer: number | null; totaal: number }[];
  dagontvangsten: {
    aantal: number;
    perBetaalwijze: Record<string, number>;
    perBtwTarief: BtwRij[];
    perCategorie: { categorie: string; omzetIncl: number }[];
    totaalExcl: number;
    totaalBtw: number;
    totaalIncl: number;
  };
  eigenGebruik?: { aantal: number; incl: number };
  facturen: { ref: string; datum: string; klant: string; btwNummer: string | null; excl: number; btw: number; incl: number }[];
  facturenTotaal: { aantal: number; excl: number; btw: number; incl: number };
  algemeenTotaalIncl: number;
  // Betaalwijze achteraf gecorrigeerd (vóór de dag naar Scrada ging): per betaalwijze hierboven is al bijgewerkt.
  correcties?: { op: string; door: string | null; ingelogd?: string; verkoopId: string; ticketOp: string; bedrag: number; van: { betaalwijze: string; bedrag: number }[]; naar: { betaalwijze: string; bedrag: number }[]; afwijking?: { betaalwijze: string; bedrag: number }[] }[];
};
export type AfsluitingKort = { id: string; volgnummer: number | null; tot: string; boekdatum?: string | null; totaal: string; aantalVerkopen: number };

export async function getDagoverzicht(): Promise<Dagrapport> {
  return jsonOrThrow(await fetch(`${BASE}/dagafsluiting/overzicht`));
}
export async function dagAfsluiten(gebruikerId?: string): Promise<Dagrapport> {
  return jsonOrThrow(
    await fetch(`${BASE}/dagafsluiting`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gebruikerId }),
    }),
  );
}
export async function getAfsluitingen(maand?: string): Promise<AfsluitingKort[]> {
  return jsonOrThrow(await fetch(`${BASE}/dagafsluiting${maand ? `?maand=${encodeURIComponent(maand)}` : ''}`));
}
// De maanden met afsluitingen (nieuwste eerst), met het aantal dagen en het maandtotaal.
export type AfsluitingMaand = { maand: string; aantal: number; totaal: number };
export async function getAfsluitingMaanden(): Promise<AfsluitingMaand[]> {
  return jsonOrThrow(await fetch(`${BASE}/dagafsluiting/maanden`));
}
export async function getDagRapport(id: string): Promise<Dagrapport> {
  return jsonOrThrow(await fetch(`${BASE}/dagafsluiting/${id}`));
}
// CSV van één afsluiting: ophalen mét het token (een gewone link geeft dat niet mee) en bewaren. Met
// het UTF-8-merkteken vooraan, zodat Excel de accenten juist toont.
export async function downloadDagafsluitingCsv(id: string, dag: string): Promise<void> {
  const res = await fetch(`${BASE}/dagafsluiting/${id}/csv`);
  if (!res.ok) { const body = await res.json().catch(() => null); throw new Error(body?.message ?? 'CSV ophalen mislukt'); }
  const url = URL.createObjectURL(new Blob(['\uFEFF', await res.blob()], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = `dagontvangsten-${dag}.csv`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export async function updateOnderneming(input: { naam?: string; btwNummer?: string; adres?: string }) {
  return jsonOrThrow(
    await fetch(`${BASE}/meta/onderneming`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
  );
}
export async function getOndernemingen(): Promise<Onderneming[]> {
  return (await fetch(`${BASE}/meta/ondernemingen`)).json();
}
export async function updateOndernemingById(
  id: string,
  input: { naam?: string; ondernemingsnummer?: string; btwNummer?: string; adres?: string },
): Promise<Onderneming> {
  return jsonOrThrow(
    await fetch(`${BASE}/meta/onderneming/${id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
  );
}

// --- Managementrapporten (admin) ---
export type MaandRij = { jaar: number; maand: number; aantal: number; omzetIncl: number };
export type CategorieRij = { categorie: string; omzetExcl: number; inkoop: number; marge: number; margePct: number; aandeelPct: number };
export type CategorieRapport = { totaal: { omzetExcl: number; inkoop: number; marge: number; margePct: number }; categorieen: CategorieRij[] };

export async function getMaandoverzicht(): Promise<MaandRij[]> {
  return (await fetch(`${BASE}/rapporten/maandoverzicht`)).json();
}
export async function getCategorieRapport(van?: string, tot?: string): Promise<CategorieRapport> {
  const q = new URLSearchParams();
  if (van) q.set('van', van);
  if (tot) q.set('tot', tot);
  return (await fetch(`${BASE}/rapporten/categorie?${q.toString()}`)).json();
}

export type KassaVsFacturen = {
  kasticket: { aantal: number; omzetIncl: number };
  facturen: { aantal: number; omzetIncl: number };
  webshop: { aantal: number; omzetIncl: number };
};
export async function getKassaVsFacturen(van?: string, tot?: string): Promise<KassaVsFacturen> {
  const q = new URLSearchParams();
  if (van) q.set('van', van);
  if (tot) q.set('tot', tot);
  return (await fetch(`${BASE}/rapporten/kassa-facturen?${q.toString()}`)).json();
}

// --- Cadeaubonnen ---
export type Cadeaubon = {
  id: string; nummer: string; bedrag: string; datumUitgifte: string;
  ingewisseld: boolean; ingewisseldOp: string | null;
  soort: string; // CADEAUBON of TEGOED
  verkoopId: string | null; // verkocht aan de kassa (of tegoedbon uit een terugbetaling)
  geannuleerd: boolean; geannuleerdOp: string | null; // vervallen: de verkoop werd geannuleerd
  gebruiker: { naam: string } | null;
};
export async function getCadeaubonnen(zoek = ''): Promise<Cadeaubon[]> {
  return (await fetch(`${BASE}/cadeaubonnen?zoek=${encodeURIComponent(zoek)}`)).json();
}
export async function getNieuwBonNummer(): Promise<string> {
  return (await (await fetch(`${BASE}/cadeaubonnen/nieuw-nummer`)).json()).nummer;
}
export async function createCadeaubon(input: { nummer?: string; bedrag: number; datumUitgifte?: string; gebruikerId?: string }): Promise<Cadeaubon> {
  return jsonOrThrow(
    await fetch(`${BASE}/cadeaubonnen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
  );
}
export async function bonInwisselen(id: string): Promise<Cadeaubon> {
  return jsonOrThrow(await fetch(`${BASE}/cadeaubonnen/${id}/inwisselen`, { method: 'POST' }));
}
// Enkel een beheerder (de server controleert dat ook).
export async function verwijderCadeaubon(id: string): Promise<{ ok: true; nummer: string }> {
  return jsonOrThrow(await fetch(`${BASE}/cadeaubonnen/${id}`, { method: 'DELETE' }));
}

// --- Beheer: producten, meta, voorraad ---
export type Afdeling = { id: string; naam: string; volgorde: number };
export type Categorie = { id: string; naam: string; afdelingId: string | null };
export type Leverancier = { id: string; naam: string };
export type Locatie = { id: string; naam: string; type: string };
export type Onderneming = { id: string; naam: string; ondernemingsnummer: string; btwNummer: string | null; adres: string | null; isImporteur?: boolean };
export type Meta = {
  btwTarieven: BtwTarief[];
  afdelingen: Afdeling[];
  categorieen: Categorie[];
  leveranciers: Leverancier[];
  locaties: Locatie[];
  onderneming: Onderneming | null;
};

export type ProductVol = Product & {
  omschrijving?: string | null;
  interneCode: string | null;
  inkoopprijs: string | null;
  eenheid: string;
  allergenen: string | null;
  actief: boolean;
  webshopZichtbaar: boolean;
  vrijePrijs: boolean;
  weegNummer: number | null;
  fotoUrl: string | null;
  afdeling: Afdeling | null;
  categorie: Categorie | null;
  leverancier: Leverancier | null;
  btwTariefId: string;
  afdelingId: string | null;
  categorieId: string | null;
  leverancierId: string | null;
  voorraad: { locatieId: string; aantal: string; locatie?: Locatie }[];
  // Statiegeld: een statiegeldsoort is zelf een product (isStatiegeld); een artikel verwijst ernaar.
  isStatiegeld?: boolean;
  statiegeldProductId?: string | null;
  thtNodig?: boolean; // THT verplicht bij ontvangst
  factor?: string | null; // vaste prijsfactor: verkoopprijs = aankoopprijs × factor
  maaltijdcheque?: boolean | null; // met maaltijdcheques te betalen: altijd, nooit of (leeg) vanzelf
  mcReden?: string | null; // waarom het niet met maaltijdcheques kan (null = het kan; enkel in de artikellijst)
};

// Statiegeldsoorten (vaste bedragen, 0% BTW) — aan te maken vanuit kassa en beheer.
export type StatiegeldSoort = { id: string; naam: string; verkoopprijs: string; btwTarief: BtwTarief };
export async function getStatiegeldSoorten(): Promise<StatiegeldSoort[]> {
  return jsonOrThrow(await fetch(`${BASE}/producten/statiegeld`));
}
export async function maakStatiegeldSoort(naam: string, bedrag: number): Promise<StatiegeldSoort> {
  return jsonOrThrow(await fetch(`${BASE}/producten/statiegeld`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ naam, bedrag }) }));
}
export async function wijzigStatiegeldSoort(id: string, input: { naam?: string; bedrag?: number }): Promise<StatiegeldSoort> {
  return jsonOrThrow(await fetch(`${BASE}/producten/statiegeld/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}

export type ProductInput = {
  naam: string;
  omschrijving?: string | null;
  barcode?: string | null;
  interneCode?: string | null;
  verkoopprijs: number;
  inkoopprijs?: number | null;
  isAlcohol?: boolean;
  eenheid?: string;
  allergenen?: string | null;
  webshopZichtbaar?: boolean;
  fotoUrl?: string | null;
  btwTariefId: string;
  afdelingId?: string | null;
  categorieId?: string | null;
  leverancierId?: string | null;
  statiegeldProductId?: string | null; // statiegeldsoort die bij dit artikel hoort
  thtNodig?: boolean; // THT verplicht bij ontvangst
  maaltijdcheque?: boolean | null; // altijd, nooit of (null) vanzelf
  factor?: number | null; // vaste prijsfactor (leeg = verkoopprijs met de hand)
  // De prijzen waarmee het formulier opende: zijn ze intussen gewijzigd, dan zet de server ze niet stil terug.
  prijsbasis?: { inkoopprijs: number | null; verkoopprijs: number; factor: number | null };
};

// --- Voorraad: ontvangen met datum en THT, afboeken, tellen, centrale lijst, THT-alarm ---
export type VoorraadLocatie = { id: string; naam: string; type: string };
export type ThtStatus = 'VERLOPEN' | 'BIJNA' | 'OK';
export type VoorraadRij = {
  id: string; naam: string; eenheid: string; thtNodig: boolean; afdeling: string | null;
  perLocatie: Record<string, number>; totaal: number;
  eerstvolgendeTht: string | null; dagenTotTht: number | null; status: ThtStatus | null;
  laatsteOntvangst: string | null; zonderOntvangst: number; negatief: boolean;
  zonderTht: number; // ligt er zonder gekende THT (geen ontvangst, of een ontvangst zonder THT)
};
export type VoorraadLijst = { locaties: VoorraadLocatie[]; alarmDagen: number; telling: { verlopen: number; bijna: number }; rijen: VoorraadRij[]; afgekapt: boolean };
export type VoorraadLot = {
  id: string; locatie: string; ontvangenOp: string; tht: string | null; aantal: number; rest: number;
  aankoopprijs: number | null; bron: string; door: string | null; opmerking: string | null; // bron: MANUEEL | FACTUUR | BESTAAND
  status: ThtStatus | null; dagenTotTht: number | null;
  geannuleerd: boolean; geannuleerdOp: string | null; geannuleerdDoor: string | null;
  thtInvulbaar: boolean; // zonder THT, en mag er nog een krijgen (niet al gedekt door "THT van wat er ligt")
  geteldNa: boolean; // na deze ontvangst geteld: annuleren verandert de voorraad niet meer
};
export type VoorraadArtikel = {
  product: {
    id: string; naam: string; eenheid: string; thtNodig: boolean; heeftVoorraad: boolean; afdeling: string | null;
    inkoopprijs: number | null; verkoopprijs: number; factor: number | null;
  };
  // Na een ontvangst met een hogere aankoopprijs: wat er veranderde.
  prijsWijziging?: { oudeInkoop: number | null; inkoopprijs: number; oudeVerkoop: number; verkoopprijs: number } | null;
  locaties: (VoorraadLocatie & { aantal: number; zonderOntvangst: number; zonderTht: number })[];
  totaal: number;
  loten: VoorraadLot[];
  correcties: { id: string; locatie: string; aantal: number; reden: string; opmerking: string | null; door: string | null; op: string }[];
  alarmDagen: number;
};
export type VoorraadAlarm = { verlopen: number; bijna: number; alarmDagen: number; laatsteControle: { datum: string; moment: string; verlopen: number; bijna: number; verstuurd?: number } | null };
const jsonPost = (pad: string, body: unknown, method = 'POST') =>
  fetch(`${BASE}${pad}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(jsonOrThrow);
export async function getVoorraad(zoek = '', afdelingId = '', filter = ''): Promise<VoorraadLijst> {
  const q = new URLSearchParams({ zoek, afdelingId, filter });
  return jsonOrThrow(await fetch(`${BASE}/voorraad?${q}`));
}
export async function getVoorraadAlarm(): Promise<VoorraadAlarm> {
  return jsonOrThrow(await fetch(`${BASE}/voorraad/alarm`));
}
export async function getVoorraadArtikel(productId: string): Promise<VoorraadArtikel> {
  return jsonOrThrow(await fetch(`${BASE}/voorraad/artikel/${productId}`));
}
// bestaand: enkel de THT registreren van wat er al ligt (de voorraad blijft gelijk).
// thtBevestigd: na de vraag "Klopt die THT?" (fout met code THT_BEVESTIGEN).
export function voorraadOntvangen(input: { productId: string; locatieId?: string; aantal: string; ontvangenOp?: string; tht?: string; aankoopprijs?: string; opmerking?: string; bestaand?: boolean; thtBevestigd?: boolean }): Promise<VoorraadArtikel> {
  return jsonPost('/voorraad/ontvangst', input);
}
export function wijzigOntvangst(id: string, input: { tht?: string; ontvangenOp?: string; opmerking?: string; thtBevestigd?: boolean }): Promise<VoorraadArtikel> {
  return jsonPost(`/voorraad/ontvangst/${id}`, input, 'PATCH');
}
export function annuleerOntvangst(id: string): Promise<VoorraadArtikel> {
  return jsonPost(`/voorraad/ontvangst/${id}/annuleer`, {});
}
export function voorraadAfboeken(input: { productId: string; locatieId?: string; aantal: string; reden: string; opmerking?: string }): Promise<VoorraadArtikel> {
  return jsonPost('/voorraad/afboeken', input);
}
export function voorraadTellen(input: { productId: string; locatieId?: string; geteld: string; opmerking?: string }): Promise<VoorraadArtikel> {
  return jsonPost('/voorraad/tellen', input);
}
export function zetThtNodig(productId: string, thtNodig: boolean): Promise<VoorraadArtikel> {
  return jsonPost(`/voorraad/artikel/${productId}/tht`, { thtNodig }, 'PATCH');
}
export function zetVoorraadInstellingen(alarmDagen: number): Promise<{ alarmDagen: number }> {
  return jsonPost('/voorraad/instellingen', { alarmDagen }, 'PUT');
}
export function controleerTht(): Promise<{ verlopen: unknown[]; bijna: unknown[]; verstuurd: number }> {
  return jsonPost('/voorraad/controleer', {});
}

// Fout van de server: de melding, plus (soms) een code zoals THT_BEVESTIGEN.
export type ApiFout = Error & { code?: string; status?: number; prijzen?: { productId: string; prijs: number }[] }; // prijzen: bij PRIJS_GEWIJZIGD aan de kassa
async function jsonOrThrow(res: Response) {
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const fout: ApiFout = new Error(body?.message ?? 'Bewerking mislukt');
    if (typeof body?.code === 'string') fout.code = body.code;
    fout.status = res.status;
    throw fout;
  }
  return res.json();
}

export async function getMeta(): Promise<Meta> {
  return (await fetch(`${BASE}/meta`)).json();
}

export async function getProductenBeheer(zoek = ''): Promise<ProductVol[]> {
  const res = await fetch(`${BASE}/producten?zoek=${encodeURIComponent(zoek)}`);
  return res.json();
}

export async function getProduct(id: string): Promise<ProductVol> {
  return jsonOrThrow(await fetch(`${BASE}/producten/${id}`));
}

export async function nieuweBarcode(): Promise<string> {
  return (await (await fetch(`${BASE}/producten/nieuwe-barcode`)).json()).barcode;
}

export async function createProduct(input: ProductInput): Promise<ProductVol> {
  return jsonOrThrow(
    await fetch(`${BASE}/producten`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
  );
}

export async function updateProduct(id: string, input: ProductInput): Promise<ProductVol> {
  return jsonOrThrow(
    await fetch(`${BASE}/producten/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
  );
}

// Snel een product in/uit de webshop zetten (webshop-assortiment).
// Snel van categorie veranderen (alle medewerkers); de afdeling volgt de categorie.
export async function zetProductCategorie(id: string, categorieId: string | null): Promise<ProductVol> {
  return jsonOrThrow(await fetch(`${BASE}/producten/${id}/categorie`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ categorieId }) }));
}
// Product verwijderen (alle medewerkers). Met verkoophistoriek wordt het gedeactiveerd i.p.v. gewist.
export async function verwijderProduct(id: string): Promise<{ ok: true; verwijderd: boolean; naam: string; melding: string }> {
  return jsonOrThrow(await fetch(`${BASE}/producten/${id}`, { method: 'DELETE' }));
}

export async function setProductWebshop(id: string, zichtbaar: boolean): Promise<ProductVol> {
  return jsonOrThrow(
    await fetch(`${BASE}/producten/${id}/webshop`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ zichtbaar }),
    }),
  );
}

// Aan de kassa: een onbekende streepjescode aan een bestaand artikel koppelen. Heeft het artikel al
// een echte code, dan 409 BARCODE_VERVANGEN (opnieuw met vervang: true).
export async function zetProductBarcode(id: string, barcode: string, vervang = false): Promise<ProductVol> {
  return jsonOrThrow(await fetch(`${BASE}/producten/${encodeURIComponent(id)}/barcode`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ barcode, vervang }),
  }));
}

export async function setProductAllergenen(id: string, allergenen: string): Promise<ProductVol> {
  return jsonOrThrow(
    await fetch(`${BASE}/producten/${id}/allergenen`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ allergenen }),
    }),
  );
}

// --- Publieke webshop-catalogus (enkel actief + webshopZichtbaar) ---
export type WebshopProduct = {
  id: string; naam: string; omschrijving?: string | null; verkoopprijs: string; isAlcohol: boolean; eenheid: string;
  allergenen: string | null; afdelingId: string | null; fotoUrl: string | null;
  afdeling: { id: string; naam: string; volgorde: number } | null;
  categorie: { id: string; naam: string } | null;
  statiegeld: { id: string; naam: string; verkoopprijs: string } | null;
  webshopFilters: { filterId: string }[];
};
export type WebshopAfdeling = { id: string; naam: string; volgorde: number; aantal: number };

// Zoekfilters die de zaak zelf aanmaakt (bv. "Vegetarisch") en aan artikels toekent.
export type WebshopFilter = { id: string; naam: string };
export async function getWebshopFilters(): Promise<WebshopFilter[]> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/filters`));
}
export type FilterBeheer = WebshopFilter & { volgorde: number; productIds: string[] };
export async function getFiltersBeheer(): Promise<FilterBeheer[]> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/filters/beheer`));
}
export async function maakFilter(naam: string): Promise<WebshopFilter> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/filters`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ naam }) }));
}
export async function wijzigFilter(id: string, input: { naam?: string; omhoog?: boolean; omlaag?: boolean }): Promise<FilterBeheer[]> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/filters/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function verwijderFilter(id: string): Promise<{ ok: boolean }> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/filters/${id}`, { method: 'DELETE' }));
}
export async function zetFilterProduct(id: string, productId: string, aan: boolean): Promise<{ ok: boolean }> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/filters/${id}/producten/${productId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aan }) }));
}

// Leverkosten: per km in vogelvlucht of een forfait, met maximaal 4 uitzonderingsregels.
export type Leveradres = { straat: string; postcode: string; gemeente: string };
export type LeverRegel = { actief: boolean; naam: string; vanafBedrag: number | null; vanafKm: number | null; totKm: number | null; soort: 'KM' | 'FORFAIT' | 'NIET'; bedrag: number | null };
export type LeverInstellingen = {
  vertrekadres: Leveradres | null; vertrekpunt: { lat: number; lon: number } | null;
  standaard: { soort: 'KM' | 'FORFAIT'; bedrag: number | null }; regels: LeverRegel[];
};
export async function berekenLeverkost(lijnen: { productId: string; aantal: number }[], adres: Leveradres): Promise<{ km: number; bedrag: number; regel: string | null; subtotaal: number; totaal: number }> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/leverkost`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lijnen, adres }) }));
}
export async function getLeverInstellingen(): Promise<LeverInstellingen & { klaar: boolean }> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/levering`));
}
export async function zetLeverInstellingen(input: LeverInstellingen): Promise<LeverInstellingen> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/levering`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function testLevering(adres: Leveradres, bedrag: number): Promise<{ ok: boolean; km?: number; bedrag?: number; regel?: string | null; melding?: string }> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/levering/test`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ adres, bedrag }) }));
}

// Dagen waarop een klant kan afhalen of laten leveren (vanaf het minimum aantal dagen vooraf).
// van/tot = openingsuren, enkel op gewone open dagen.
export type WebshopDag = { iso: string; afhalen: boolean; leveren: boolean; van: string | null; tot: string | null };
export async function getWebshopDagen(): Promise<{ dagenVooraf: number; dagen: WebshopDag[] }> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/dagen`));
}
// Webshopkalender (beheer): per dag afhalen en leveren aan of uit.
export type KalenderDag = WebshopDag & { winkelOpen: boolean; afhalenAangepast: boolean; leverenAangepast: boolean };
export async function getWebshopKalender(maand: string): Promise<{ dagenVooraf: number; dagen: KalenderDag[] }> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/kalender?maand=${encodeURIComponent(maand)}`));
}
export async function zetWebshopDag(datum: string, input: { afhalen?: boolean; leveren?: boolean }): Promise<KalenderDag> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/kalender/${datum}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }));
}
export async function zetDagenVooraf(dagenVooraf: number): Promise<{ dagenVooraf: number }> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/dagen-vooraf`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dagenVooraf }),
  }));
}

// UIT = geen Mollie-sleutel (er kan niet besteld worden), TEST = testsleutel (geen echt geld).
export type BetaalModus = 'UIT' | 'TEST' | 'LIVE';
export async function getWebshopInstellingen(): Promise<{ betalen: BetaalModus }> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/instellingen`));
}

export async function getWebshopProducten(afdelingId?: string): Promise<WebshopProduct[]> {
  const q = afdelingId ? `?afdelingId=${encodeURIComponent(afdelingId)}` : '';
  return (await fetch(`${BASE}/webshop/producten${q}`)).json();
}
export async function getWebshopAfdelingen(): Promise<WebshopAfdeling[]> {
  return (await fetch(`${BASE}/webshop/afdelingen`)).json();
}

// Een webshop-bestelling starten: de klant gaat daarna naar de betaalpagina van Mollie.
export type BestellingKlant = { naam: string; email: string; telefoon?: string } & Partial<Leveradres>; // leveradres enkel bij leveren
// De server rekent nooit iets anders aan dan het totaal dat de klant zag; wijkt het af, dan
// antwoordt hij met 409 en deze fout.
export class TotaalGewijzigd extends Error {}
export async function plaatsBestelling(input: { lijnen: { productId: string; aantal: number }[]; klant: BestellingKlant; leverwijze: 'AFHALEN' | 'LEVEREN'; gewensteDag: string; gewensteTijd?: string; verwachtTotaal: number }): Promise<{ betaalUrl: string }> {
  const res = await fetch(`${BASE}/webshop/bestelling`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  if (res.status === 409) {
    const body = await res.json().catch(() => null);
    throw new TotaalGewijzigd(body?.message ?? 'Het totaal is intussen gewijzigd. Kijk je bestelling na en bestel opnieuw.');
  }
  return jsonOrThrow(res);
}
// De klant komt terug van Mollie: hoe staat het met de betaling?
export type BestelStatus = {
  status: 'OPEN' | 'BETAALD' | 'MISLUKT' | 'FOUT'; // FOUT = betaald, maar de bestelling moet nog nagekeken worden
  bestelnummer: string; totaal: number; leverwijze: string; gewensteDag: string; gewensteTijd: string | null;
  lijnen: { productId: string; naam: string; aantal: number; eenheidsprijs: number; totaal: number; isStatiegeld: boolean; isLevering?: boolean }[];
  naam: string; email: string; telefoon?: string | null; adres?: string | null;
  bevestigingPerMail: boolean;
};
export async function getBestelStatus(sleutel: string): Promise<BestelStatus> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/bestelling/${encodeURIComponent(sleutel)}`));
}
// De herroepingsfunctie van de website.
export type HerroepingBevestiging = { ok: boolean; ontvangenOp: string; bevestigingPerMail: boolean };
export async function plaatsHerroeping(input: { naam: string; email: string; bestelling: string; toelichting?: string }): Promise<HerroepingBevestiging> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/herroeping`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }));
}

// Beheer van webshop-bestellingen.
export type WebshopOrder = {
  id: string; bestelnummer: string; datum: string; totaal: string; leverwijze: string | null; status: string | null; kortingReden: string | null;
  betaald: boolean; betaalRef: string | null; testBetaling: boolean; geannuleerd: boolean; gewensteDag?: string | null; gewensteTijd?: string | null;
  bestelNaam: string | null; bestelEmail: string | null; bestelTelefoon: string | null; bestelAdres: string | null;
  klant: { naam: string; email: string | null; telefoon: string | null; adres: string | null } | null; // enkel nog bij oudere bestellingen
  lijnen: { productId: string; aantal: string; eenheidsprijs: string; product: { naam: string; eenheid: string; isStatiegeld: boolean; interneCode: string | null } }[];
  kanTerugbetalen: boolean; terugbetaald: number; terugPerProduct: Record<string, number>;
  bevestigdOp: string | null; bevestigingFout: string | null; // bevestigingsmail naar de klant
};
// Bevestigingsmail: kan er gemaild worden, en (opnieuw) versturen naar de klant.
export async function getWebshopMailStatus(): Promise<{ geconfigureerd: boolean }> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/mail-status`));
}
// Zonder "opnieuw" vertrekt er niets als de klant de bevestiging intussen al kreeg (alVerstuurd).
export async function mailBestelBevestiging(id: string, opnieuw: boolean): Promise<{ ok: boolean; bevestigdOp: string; alVerstuurd: boolean }> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/bestellingen/${encodeURIComponent(id)}/bevestiging`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ opnieuw }),
  }));
}
// Wie een mail krijgt bij elke nieuwe bestelling (standaard het e-mailadres van de website).
export type WebshopMeldingen = {
  aan: boolean; email: string | null; standaard: string | null; naar: string[]; mailIngesteld: boolean; afzender: string | null;
  gewijzigdDoor: string | null; gewijzigdOp: string | null;
};
export async function getWebshopMeldingen(): Promise<WebshopMeldingen> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/meldingen`));
}
export async function zetWebshopMeldingen(input: { aan: boolean; email: string | null }): Promise<WebshopMeldingen> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/meldingen`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export type MailVoorbeeld = { onderwerp: string; html: string; tekst: string };
export async function getBevestigingVoorbeeld(): Promise<{ klant: MailVoorbeeld; winkel: MailVoorbeeld }> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/bevestiging-voorbeeld`));
}
export async function terugbetaalBestelling(id: string, lijnen: { productId: string; aantal: number }[]): Promise<{ ok: boolean; bedrag: number; volledig: boolean; mollieStatus: string }> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/bestellingen/${id}/terugbetalen`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lijnen }),
  }));
}
// Controlelijst om de webshop live te zetten (enkel beheerders).
export type LivegangStatus = 'OK' | 'ONTBREEKT' | 'LET_OP' | 'INFO';
export type LivegangPunt = {
  sleutel: string; titel: string; status: LivegangStatus; uitleg: string; waar: string | null; nodig: boolean;
  handmatig?: { bevestigd: boolean; door: string | null; op: string | null }; details?: string[];
};
export type Livegang = { klaar: boolean; open: number; punten: LivegangPunt[]; gecontroleerdOp: string };
export async function getLivegang(): Promise<Livegang> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/livegang`));
}
export async function zetLivegang(sleutel: string, bevestigd: boolean): Promise<Livegang> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/livegang/${encodeURIComponent(sleutel)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bevestigd }) }));
}

export type MollieStatus = { modus: BetaalModus; methoden: string[]; trageMethoden: string[]; fout: string | null };
export async function getMollieStatus(): Promise<MollieStatus> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/mollie-status`));
}
export async function getBestellingen(): Promise<WebshopOrder[]> {
  return (await fetch(`${BASE}/webshop/bestellingen`)).json();
}
export async function updateBestellingStatus(id: string, status: string): Promise<any> {
  return jsonOrThrow(await fetch(`${BASE}/webshop/bestellingen/${id}/status`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }),
  }));
}

export async function createCategorie(naam: string, afdelingId?: string | null): Promise<Categorie> {
  return jsonOrThrow(
    await fetch(`${BASE}/meta/categorie`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ naam, afdelingId: afdelingId ?? null }),
    }),
  );
}
export async function createAfdeling(naam: string): Promise<Afdeling> {
  return jsonOrThrow(
    await fetch(`${BASE}/meta/afdeling`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ naam }),
    }),
  );
}
export async function categorieNaarAfdeling(categorieId: string, afdelingId: string | null): Promise<Categorie> {
  return jsonOrThrow(
    await fetch(`${BASE}/meta/categorie/afdeling`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ categorieId, afdelingId }),
    }),
  );
}

export async function createLeverancier(naam: string): Promise<Leverancier> {
  return jsonOrThrow(
    await fetch(`${BASE}/meta/leverancier`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ naam }),
    }),
  );
}

// --- Factuur-import ---
export type FactuurRegel = {
  omschrijving: string;
  aantal: number;
  eenheidsprijs: number; // aankoopprijs zoals gefactureerd (per stuk, of per tray/doos), zonder btw
  perVerpakking?: number; // stuks per tray/doos als dat op de factuur staat
  btwPercentage?: number;
  ean?: string; // streepjescode van het product, als die op het document staat
  artikelnummer?: string; // artikelnummer van de leverancier
};
// Een ingelezen regel, met wat de kassa er al van weet.
export type InleesRegel = FactuurRegel & {
  // keuze van een vorige factuur; zelfdeLeverancier false = bij een andere leverancier (enkel een voorstel);
  // viaNummer = enkel herkend op het artikelnummer (andere omschrijving): ook een voorstel
  koppeling: { productId: string | null; nietVoorWinkel: boolean; perVerpakking: number; zelfdeLeverancier: boolean; viaNummer?: boolean } | null;
  voorstellen: { productId: string; score: number }[]; // artikels met een gelijkaardige naam, beste eerst
  opBarcode?: string | null; // het artikel met de streepjescode van het document
};
export type InleesResultaat = {
  bron: 'ai' | 'lokaal';
  leverancier?: string;
  leverancierId: string | null;
  factuurnummer: string | null;
  factuurdatum: string | null;
  regels: InleesRegel[];
  waarschuwing?: string;
  sleutel: string; // deze inleesbeurt (één keer verwerken, ook bij een dubbele klik)
  bestandHash: string;
  eerderVerwerkt: { op: string; door: string | null; nieuw: number; bijgeboekt: number; factuurnummer: string | null } | null;
};
export type VerwerkRegel = {
  omschrijving: string; // zoals op de factuur
  voorWinkel: boolean; // false = niet in de kassa en niet in de voorraad (onthouden)
  productId: string | null; // bestaand artikel; leeg = nieuw artikel
  aantal: string; // zoals gefactureerd (bv. 2 trays)
  inkoopprijs: string; // zoals gefactureerd (per tray), zonder btw
  perVerpakking: string; // stuks per tray/doos (1 = per stuk): de server rekent om naar stuks
  tht: string | null;
  artikelnummer?: string | null; // van de leverancier (wordt onthouden)
  // bestaand artikel: kassaFactor = vanaf nu deze factor; kassaPrijs = deze kassaprijs (enkel nu);
  // niets = de marge behouden. verwachtVerkoop = de getoonde nieuwe kassaprijs (server kijkt na).
  kassaFactor?: string | null;
  kassaPrijs?: string | null;
  verwachtVerkoop?: number | null;
  // nieuw artikel:
  naam?: string;
  verkoopprijs?: string | null;
  factor?: string | null;
  barcode?: string | null; // streepjescode van het product; leeg = eigen winkelcode
  btwTariefId?: string;
  afdelingId?: string | null;
  isAlcohol?: boolean;
};
export type VerwerkInput = {
  sleutel: string;
  bestandHash: string | null;
  leverancierId: string | null;
  factuurnummer: string | null;
  factuurdatum: string | null;
  locatieId: string;
  ontvangenOp: string;
  toch?: boolean; // toch verwerken, al werd deze factuur al eens verwerkt
  prijsBevestigd?: boolean; // fors hogere aankoopprijzen zijn nagekeken
  regels: VerwerkRegel[];
};
export type Prijswijziging = {
  naam: string; oudeInkoop: number | null; inkoopprijs: number; oudeVerkoop: number; verkoopprijs: number;
  factor?: number | null; bron?: 'FACTOR' | 'MARGE' | 'INGEGEVEN' | 'GEEN'; factorBewaard?: number | null;
};
export type VerwerkResultaat = { alVerwerkt: boolean; nieuw: number; bijgeboekt: number; overgeslagen: number; zonderTht: number; prijswijzigingen: Prijswijziging[] };

export async function factuurInlezen(file: File): Promise<InleesResultaat> {
  const fd = new FormData();
  fd.append('file', file);
  return jsonOrThrow(await fetch(`${BASE}/facturen/inlezen`, { method: 'POST', body: fd }));
}

// Fout met code AL_VERWERKT (409): deze factuur werd al verwerkt; opnieuw met toch: true.
// Fout met code PRIJS_BEVESTIGEN (409): fors hogere aankoopprijs; opnieuw met prijsBevestigd: true.
export async function factuurVerwerken(input: VerwerkInput): Promise<VerwerkResultaat> {
  return jsonOrThrow(
    await fetch(`${BASE}/facturen/verwerken`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
  );
}

// --- Scrada (facturatie/kasboek/Peppol) ---
export type ScradaStatus = {
  modus: 'test' | 'live';
  NIET_VERSTUURD: number;
  VERSTUURD: number;
  FOUT: number;
};
export type ScradaFactuur = {
  type: 'peppol_factuur' | 'kasticket';
  ticketRef: string;
  datum: string;
  onderneming: { naam: string; ondernemingsnummer: string; btwNummer: string | null };
  klant: { naam: string; btwNummer: string | null } | null;
  kanaal: string;
  betaalwijze: string | null;
  lijnen: { omschrijving: string; aantal: number; eenheidsprijsInclBtw: number; btwPercentage: number; btwBedrag: number; totaalInclBtw: number }[];
  btwPerTarief: { percentage: number; maatstaf: number; btw: number }[];
  totaalExclBtw: number;
  totaalBtw: number;
  totaalInclBtw: number;
};
export type OpenstaandeVerkoop = {
  id: string; datum: string; totaal: string; kanaal: string; betaalwijze: string | null; scradaStatus: string;
  klant: { naam: string } | null;
};

// Verslag van de laatste automatische synchronisatie (dagelijks om autoSync, Europe/Brussels).
export type ScradaSyncVerslag = {
  datum: string; moment: string; modus?: string; // 'herinnering' = melding gestuurd, niets verstuurd
  dagen?: number; gevonden?: number; verstuurd?: number; mislukt?: number; geweigerd?: boolean; melding?: string; fout?: string;
  push?: { verstuurd: number; toestellen: number };
};
export async function getScradaStatus(): Promise<ScradaStatus & { geconfigureerd?: ScradaConfig; vanaf?: string | null; overgeslagen?: number; autoSync?: string; laatsteSync?: ScradaSyncVerslag | null }> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/status`));
}
// Welke Scrada-instellingen op de server aanwezig zijn (nooit de waarden zelf).
export type ScradaConfig = { sleutel: boolean; wachtwoord: boolean; bedrijf: boolean; basis: string; test: boolean };
export type ScradaVerbinding = { ok: boolean; modus: string; geconfigureerd: ScradaConfig; status?: number; bedrijf?: string | null; melding?: string };
// Test de verbinding met Scrada (API-sleutel/wachtwoord/bedrijf) — enkel beheerder.
export async function getScradaVerbinding(): Promise<ScradaVerbinding> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/verbinding`));
}
// Startdatum: enkel verkopen vanaf die dag gaan naar Scrada (het verleden nooit).
export async function zetScradaVanaf(vanaf: string): Promise<{ ok: true; vanaf: string }> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/instellingen`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ vanaf }) }));
}
// Verzendstatus vanaf de startdatum terug op "niet verstuurd" (na testen, vóór live).
export async function scradaResetStatus(): Promise<{ ok: true; dagen: number; tickets: number }> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/reset-status`, { method: 'POST' }));
}

// --- Scrada dagontvangstenboek: per afgesloten dag één dagboeking ---
export type ScradaDagboekInstellingen = {
  journalID: string | null; journalNaam: string | null;
  vatMap: Record<string, string>;   // ons BTW-tarief ("6", "21", ...) -> Scrada BTW-categorie-ID
  pmMap: Record<string, string>;    // onze betaalwijze -> Scrada betaalmethode-ID
  betalingen: boolean;              // betaalmethoden meesturen
};
export type ScradaDagboek = { id: string; naam: string; actief: boolean; startDatum: string | null; laatsteDatum: string | null };
export type ScradaCategorie = { id: string; naam: string; vatTypeID: string | null; pct?: number | null; positie?: number | null };
export type ScradaBetaalmethode = { id: string; naam: string; cash: boolean; maaltijdcheques?: boolean; positie?: number | null };
export type ScradaDag = {
  id: string; volgnummer: number | null; datum: string; tot: string; totaal: number; aantalVerkopen: number;
  scradaStatus: string; scradaRef: string | null; scradaVerstuurdOp: string | null; scradaFout: string | null; inAanmerking: boolean;
};
export type ScradaDagPreview = {
  id: string; volgnummer: number | null; datum: string; totaal: number; ontbreekt: string[]; status: string; ref: string | null; fout: string | null;
  boeking: { date: string; lines: { vatPerc: number; amount: number; categoryID: string; remark: string }[]; paymentMethods?: { paymentMethodID: string; amount: number }[] };
};
export async function getScradaDagboekInstellingen(): Promise<ScradaDagboekInstellingen> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/dagboek/instellingen`));
}
export async function zetScradaDagboekInstellingen(input: Partial<ScradaDagboekInstellingen>): Promise<ScradaDagboekInstellingen> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/dagboek/instellingen`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function getScradaDagboeken(): Promise<ScradaDagboek[]> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/dagboek/dagboeken`));
}
export async function getScradaCategorieen(journalID: string): Promise<ScradaCategorie[]> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/dagboek/dagboeken/${encodeURIComponent(journalID)}/categorieen`));
}
export async function getScradaBetaalmethoden(journalID: string): Promise<ScradaBetaalmethode[]> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/dagboek/dagboeken/${encodeURIComponent(journalID)}/betaalmethoden`));
}
export async function getScradaDagen(): Promise<ScradaDag[]> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/dagboek/dagen`));
}
export async function getScradaDagPreview(id: string): Promise<ScradaDagPreview> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/dagboek/dagen/${id}/preview`));
}
export async function scradaVerstuurDag(id: string): Promise<{ verstuurd: boolean; ref?: string | null; melding?: string; fout?: string; modus?: string; aangevuld?: number }> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/dagboek/dagen/${id}/verstuur`, { method: 'POST' }));
}
export async function scradaVerstuurDagen(): Promise<{ modus: string; gevonden: number; verstuurd: number; mislukt: number; geweigerd?: boolean; melding?: string; fout?: string }> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/dagboek/verstuur`, { method: 'POST' }));
}

// --- Verkoopfacturen uit de kassa (per ticket / maandfactuur per bedrijf) -> Scrada concept ---
// prefix leeg = nummering <jaar><volgnummer>, bv. 20260001; volgend/voorbeeld = eerstvolgend nummer (alleen-lezen).
// iban/mailTekst: voor de rekening die particulieren per e-mail krijgen (niet via Scrada/Peppol).
export type FactuurInstellingen = { prefix: string; verkoopdagboek: string; vervaldagen: number; iban?: string; mailTekst?: string; jaar?: string; volgend?: number; voorbeeld?: string };
export type Verkoopfactuur = {
  id: string; nummer: string; datum: string; vervaldatum: string | null; bron: 'TICKET' | 'MAANDFACTUUR' | string; periode: string | null;
  klantNaam: string; klantBtw: string | null; totaalExcl: number; totaalBtw: number; totaalIncl: number;
  betaalstatus: 'OPENSTAAND' | 'BETAALD' | string; betaaldOp: string | null; betaalwijze: string | null;
  scradaStatus: string; scradaRef: string | null; scradaVerstuurdOp: string | null; scradaFout: string | null;
  correctieStatus: string; correctieFout: string | null; aantalTickets: number;
  samenvatten: boolean; omschrijving: string | null; // enkel totalen per BTW-tarief naar Scrada
  klantEmail?: string | null; gemaildOp?: string | null; gemaildNaar?: string | null; // rekening per e-mail (particulieren)
};
// Klantgegevens bijwerken vanuit de kassa (e-mail voor de maandelijkse rekening, telefoon, adres).
export async function zetKlantGegevens(id: string, input: { email?: string | null; telefoon?: string | null; adres?: string | null }): Promise<FactuurKlant> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/klanten/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function getMailStatus(): Promise<{ geconfigureerd: boolean; afzender: string | null; host: string | null }> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/mail-status`));
}
// Rekening per e-mail naar de klant (particulier, niet via Scrada).
export async function mailRekening(id: string, naar?: string): Promise<{ ok: true; naar: string; nummer: string }> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/${id}/mail`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ naar }) }));
}
export async function mailOpenRekeningen(): Promise<{ verstuurd: number; resultaten: { nummer: string; naam: string; naar?: string; fout?: string }[] }> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/mail-rekeningen`, { method: 'POST' }));
}
export type FactuurOverzicht = { openstaand: number; openstaandBedrag: number; teVersturen: number; ticketsZonderFactuur: number; teFactureren?: number; teFacturerenBedrag?: number };
// Te factureren: per klant/bedrijf de open aankopen op rekening die nog in geen factuur zitten.
export type TeFactureren = { sleutel: string; naam: string; btwNummer: string | null; telefoon: string | null; aantal: number; totaal: number; oudste: string; laatste: string; naarScrada: boolean };
export async function getTeFactureren(): Promise<TeFactureren[]> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/te-factureren`));
}
// Factureren: bedrijf = één factuur per afgelopen kalendermaand (lopende maand enkel met
// lopendeMaand); particulier = één rekening met alle open aankopen.
export type GemaakteFactuur = { id: string; nummer: string; periode: string | null; totaal: number };
export async function factureerRekening(sleutel: string, lopendeMaand = false): Promise<{ aantal: number; totaal: number; factuur: { id: string; nummer: string }; facturen: GemaakteFactuur[] }> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/factureer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sleutel, lopendeMaand }) }));
}
// Een maand handmatig als (niet) gefactureerd aanduiden (factuur buiten de kassa).
export async function markeerMaandGefactureerd(sleutel: string, maand: string, gefactureerd: boolean, referentie?: string): Promise<{ aantal: number }> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/markeer-maand`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sleutel, maand, gefactureerd, referentie }) }));
}
// Maandafsluiting: elke open rekening factureren (bedrijven: per afgelopen maand).
export async function factureerAlleRekeningen(): Promise<{ aantal: number; resultaten: { sleutel: string; naam: string; nummer?: string; totaal?: number; fout?: string; overgeslagen?: string }[] }> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/factureer-alles`, { method: 'POST' }));
}
export type FactuurVerzendResultaat = { modus: string; aangemaakt: number; gevonden?: number; verstuurd: number; mislukt: number; correcties: number; geweigerd?: boolean; melding?: string; fout?: string };
export async function getVerkoopfacturen(): Promise<Verkoopfactuur[]> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen`));
}
// Facturen gevraagd aan de kassa ("Factuur voor deze verkoop"), voor Klant factuur: eerst wat nog
// naar de klant moet (Scrada voor bedrijven met BTW-nummer, e-mail voor particulieren).
export type KassaFactuur = {
  id: string; nummer: string; datum: string; verkoopId: string | null; verkoopDatum: string;
  klantNaam: string; klantBtw: string | null; klantEmail: string | null; totaalIncl: number;
  betaalstatus: string; betaalwijze: string | null; naarScrada: boolean; verstuurd: boolean;
  verkoopGeannuleerd: boolean; // verkoop achteraf geannuleerd: niet versturen
  verkoopOntbreekt: boolean; // geen ticket meer gekoppeld (verwijderd of dubbele factuur): niet versturen
  scradaStatus: string; scradaVerstuurdOp: string | null; scradaFout: string | null; gemaildOp: string | null; gemaildNaar: string | null;
};
export type KassaFacturen = {
  facturen: KassaFactuur[];
  zonderFactuur: { verkoopId: string; datum: string; totaal: number; klantNaam: string | null; fout: string }[]; // factuur kon niet gemaakt worden
};
export async function getKassaFacturen(ookVerstuurd = false): Promise<KassaFacturen> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/kassa-facturen${ookVerstuurd ? '?alle=1' : ''}`));
}
export async function getFactuurOverzicht(): Promise<FactuurOverzicht> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/overzicht`));
}
// Bewaarde factuurklanten (B2B), om aan de kassa te kiezen bij "Factuur".
// openBedrag/openSinds: wat nog open staat; rekeningTeLaat = particulier met een rekening ouder dan 1 maand (kassa toont rood).
export type FactuurKlant = { id: string; naam: string; btwNummer: string | null; email: string | null; adres: string | null; telefoon?: string | null; openBedrag?: number; openSinds?: string | null; rekeningTeLaat?: boolean };
export async function getFactuurKlanten(): Promise<FactuurKlant[]> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/klanten`));
}

// --- Open rekeningen (alle medewerkers): openstaand per klant + betaling ontvangen aan de kassa ---
// bron OPEN_AANKOOP = aankoop op rekening die nog in geen factuur zit (wordt gebundeld bij betaling of maandelijks).
export type OpenRekeningItem = { id: string; nummer: string; datum: string; bron: string; periode: string | null; omschrijving?: string; totaal: number; betaald: number; rest: number; naarScrada: boolean };
export type OpenRekening = { sleutel: string; naam: string; btwNummer: string | null; telefoon?: string | null; adres?: string | null; open: number; oudste?: string | null; items: OpenRekeningItem[] };
export async function getOpenRekeningen(): Promise<OpenRekening[]> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/open-rekeningen`));
}
// Betaling van een rekening: één of twee echte betaalwijzen (nooit opnieuw "op rekening"); oudste-eerst toegewezen.
export async function registreerRekeningBetaling(sleutel: string, betalingen: { betaalwijze: string; bedrag: number }[]): Promise<{ ok: true; totaal: number; toegewezen: { factuurId: string; nummer: string; bedrag: number }[]; nieuweFactuur?: { id: string; nummer: string } | null; restNaBetaling: number }> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/betaling`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sleutel, betalingen }) }));
}
export async function getFactuurInstellingen(): Promise<FactuurInstellingen> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/instellingen`));
}
export async function zetFactuurInstellingen(input: Partial<FactuurInstellingen> & { volgendeVolgnummer?: number }): Promise<FactuurInstellingen> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/instellingen`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function getVerkoopfactuur(id: string): Promise<Verkoopfactuur & { lijnen: unknown; perBtw: unknown; scrada: unknown; verkopen: { id: string; datum: string; totaal: string }[] }> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/${id}`));
}
export async function maakTicketFactuur(verkoopId: string): Promise<Verkoopfactuur> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/ticket/${verkoopId}`, { method: 'POST' }));
}
export async function verstuurFactuurNaarScrada(id: string): Promise<{ verstuurd: boolean; ref?: string | null; melding?: string; fout?: string; modus?: string; correctie?: { status: string; melding?: string; fout?: string } }> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/${id}/verstuur`, { method: 'POST' }));
}
export async function verstuurFacturenNaarScrada(): Promise<FactuurVerzendResultaat> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/verstuur`, { method: 'POST' }));
}
// Weergave naar Scrada (vóór verzending): enkel totalen per BTW-tarief met eigen omschrijving.
export async function zetFactuurWeergave(id: string, input: { samenvatten?: boolean; omschrijving?: string | null }): Promise<Verkoopfactuur> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/${id}/weergave`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
// Factuur verwijderen (bv. testfacturen); tickets worden losgemaakt, laatste nummer komt vrij.
export async function verwijderVerkoopfactuur(id: string): Promise<{ ok: true; nummer: string; inScrada: boolean }> {
  return jsonOrThrow(await fetch(`${BASE}/verkoopfacturen/${id}`, { method: 'DELETE' }));
}
export async function getScradaOpenstaande(): Promise<OpenstaandeVerkoop[]> {
  return (await fetch(`${BASE}/scrada/openstaande`)).json();
}
export async function getScradaPreview(id: string): Promise<ScradaFactuur> {
  return (await fetch(`${BASE}/scrada/preview/${id}`)).json();
}
export async function scradaVerstuurEen(id: string): Promise<any> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/verstuur/${id}`, { method: 'POST' }));
}
export async function scradaVerstuurAlles(): Promise<{ modus: string; gevonden: number; verstuurd: number; mislukt: number; geweigerd?: boolean; melding?: string; fout?: string }> {
  return jsonOrThrow(await fetch(`${BASE}/scrada/verstuur`, { method: 'POST' }));
}

// --- Weeg-etiket ---
export type WeegEtiket = {
  productId: string; naam: string; weegNummer: number; eenheidsprijs: number;
  gewicht: number; gram: number; prijs: number; barcode: string; zpl: string;
};
export async function getWeegEtiket(productId: string, gewicht: number): Promise<WeegEtiket> {
  return jsonOrThrow(
    await fetch(`${BASE}/weeg/etiket`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId, gewicht }),
    }),
  );
}

// --- Kortingen (personeel / friends & family) ---
export type Kortingsregeling = { id: string; naam: string; pct: string; actief: boolean; _count?: { begunstigden: number } };
export type Begunstigde = {
  id: string;
  email: string;
  naam: string | null;
  regelingId: string;
  regeling?: Kortingsregeling;
};

export async function getKortingsregelingen(): Promise<Kortingsregeling[]> {
  return (await fetch(`${BASE}/kortingen/regelingen`)).json();
}
export async function nieuweKortingsregeling(input: { naam: string; pct: number }): Promise<Kortingsregeling> {
  return jsonOrThrow(
    await fetch(`${BASE}/kortingen/regelingen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
  );
}
export async function getBegunstigden(zoek?: string): Promise<Begunstigde[]> {
  const q = zoek ? `?zoek=${encodeURIComponent(zoek)}` : '';
  return (await fetch(`${BASE}/kortingen/begunstigden${q}`)).json();
}
export async function nieuweBegunstigde(input: { email: string; naam?: string; regelingId: string }): Promise<Begunstigde> {
  return jsonOrThrow(
    await fetch(`${BASE}/kortingen/begunstigden`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
  );
}
export async function verwijderBegunstigde(id: string): Promise<any> {
  return jsonOrThrow(await fetch(`${BASE}/kortingen/begunstigden/${id}`, { method: 'DELETE' }));
}
// Kortingsgroep verwijderen (enkel een beheerder); de e-mailadressen erin gaan mee weg.
export async function verwijderKortingsregeling(id: string): Promise<{ ok: boolean; naam: string; begunstigden: number }> {
  return jsonOrThrow(await fetch(`${BASE}/kortingen/regelingen/${id}`, { method: 'DELETE' }));
}
export async function kortingVoorEmail(email: string): Promise<Kortingsregeling | null> {
  return (await fetch(`${BASE}/kortingen/voor-email?email=${encodeURIComponent(email)}`)).json();
}

// --- Website-inhoud (publieke site, zelf aanpasbaar) ---
export type Openingsuur = { id: string; dag: number; gesloten: boolean; van: string | null; tot: string | null };
export type SitePartner = { id: string; naam: string; website: string | null; logoUrl: string | null; volgorde: number };
export type SiteOnderneming = { naam: string; ondernemingsnummer: string; btwNummer: string | null; adres: string | null };
export type SiteInhoud = { teksten: Record<string, string>; openingsuren: Openingsuur[]; partners: SitePartner[]; onderneming: SiteOnderneming | null };

export async function getSiteInhoud(): Promise<SiteInhoud> {
  return (await fetch(`${BASE}/site/inhoud`)).json();
}
export async function zetSiteTeksten(teksten: Record<string, string>): Promise<SiteInhoud> {
  return jsonOrThrow(await fetch(`${BASE}/site/teksten`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(teksten),
  }));
}
export async function zetOpeningsuren(openingsuren: { dag: number; gesloten: boolean; van?: string | null; tot?: string | null }[]): Promise<Openingsuur[]> {
  return jsonOrThrow(await fetch(`${BASE}/site/openingsuren`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ openingsuren }),
  }));
}
export async function nieuwePartner(input: { naam: string; website?: string | null; volgorde?: number }): Promise<SitePartner> {
  return jsonOrThrow(await fetch(`${BASE}/site/partners`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }));
}
export async function updatePartner(id: string, input: { naam?: string; website?: string | null; logoUrl?: string | null; volgorde?: number }): Promise<SitePartner> {
  return jsonOrThrow(await fetch(`${BASE}/site/partners/${id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }));
}
export async function verwijderPartner(id: string): Promise<any> {
  return jsonOrThrow(await fetch(`${BASE}/site/partners/${id}`, { method: 'DELETE' }));
}
// Afbeelding uploaden -> { id, url }. url is te gebruiken als <img src>.
export async function uploadSiteAfbeelding(bestand: File): Promise<{ id: string; url: string }> {
  const fd = new FormData();
  fd.append('bestand', bestand);
  return jsonOrThrow(await fetch(`${BASE}/site/afbeelding`, { method: 'POST', body: fd }));
}

// --- Lopende rekeningen (B2B "op rekening") ---
// budget = maximaal maandbedrag; verbruikt = openstaand (niet gefactureerd); verbruiktMaand = deze kalendermaand.
export type RekeningLid = { id: string; naam: string; budget?: number | null; actief?: boolean; verbruikt?: number; verbruiktMaand?: number };
export type RekeningBedrijf = {
  id: string; naam: string; btwNummer?: string | null; adres?: string | null; email?: string | null;
  actief?: boolean; openstaand?: number; leden: RekeningLid[];
};
export type RekeningVerkoop = {
  id: string; datum: string; totaal: number; gefactureerd: boolean; geannuleerd?: boolean;
  lid: string | null; lidId?: string | null; artikels: string[];
  lijnen?: { naam: string; aantal: number; eenheidsprijs: number; totaal: number }[]; // lijndetail
};

export async function getRekeningenKassa(): Promise<RekeningBedrijf[]> {
  return (await fetch(`${BASE}/rekeningen/kassa`)).json();
}
export async function getRekeningOverzicht(): Promise<RekeningBedrijf[]> {
  return (await fetch(`${BASE}/rekeningen/overzicht`)).json();
}
export async function nieuwRekeningBedrijf(input: { naam: string; btwNummer?: string; adres?: string; email?: string }): Promise<RekeningBedrijf> {
  return jsonOrThrow(await fetch(`${BASE}/rekeningen/bedrijven`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function updateRekeningBedrijf(id: string, input: any): Promise<RekeningBedrijf> {
  return jsonOrThrow(await fetch(`${BASE}/rekeningen/bedrijven/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function nieuwRekeningLid(input: { bedrijfId: string; naam: string; budget?: number }): Promise<RekeningLid> {
  return jsonOrThrow(await fetch(`${BASE}/rekeningen/leden`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function updateRekeningLid(id: string, input: any): Promise<RekeningLid> {
  return jsonOrThrow(await fetch(`${BASE}/rekeningen/leden/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
// Verkopen op rekening van een bedrijf. Standaard enkel de openstaande; met
// alle=true ook het verleden (gefactureerd), optioneel per periode en personeelslid.
export async function getBedrijfVerkopen(id: string, opties: { alle?: boolean; van?: string; tot?: string; lidId?: string } = {}): Promise<RekeningVerkoop[]> {
  const q = new URLSearchParams();
  if (opties.alle) q.set('alle', '1');
  if (opties.van) q.set('van', opties.van);
  if (opties.tot) q.set('tot', opties.tot);
  if (opties.lidId) q.set('lidId', opties.lidId);
  const qs = q.toString();
  return jsonOrThrow(await fetch(`${BASE}/rekeningen/bedrijven/${id}/verkopen${qs ? '?' + qs : ''}`));
}
export async function factureerBedrijf(id: string, lopendeMaand = false): Promise<{ aantal: number; totaal: number; factuur?: { id: string; nummer: string }; facturen?: GemaakteFactuur[] }> {
  return jsonOrThrow(await fetch(`${BASE}/rekeningen/bedrijven/${id}/factureer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lopendeMaand }) }));
}
// Een (nog niet gefactureerde) verkoop verschuiven naar een andere rekening (bedrijf + lid).
export async function verplaatsRekeningVerkoop(verkoopId: string, bedrijfId: string, lidId: string): Promise<{ ok: true }> {
  return jsonOrThrow(await fetch(`${BASE}/rekeningen/verkopen/${verkoopId}/verplaats`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bedrijfId, lidId }) }));
}

// --- Pushmeldingen (beheerder-smartphone) ---
export async function getVapidPublicKey(): Promise<{ publicKey: string }> {
  return jsonOrThrow(await fetch(`${BASE}/push/vapid`));
}
export async function getPushStatus(): Promise<{ mijnToestellen: number; totaal: number }> {
  return jsonOrThrow(await fetch(`${BASE}/push/status`));
}
export async function abonneerPush(abonnement: unknown, toestel?: string): Promise<{ ok: true }> {
  return jsonOrThrow(await fetch(`${BASE}/push/abonneer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ abonnement, toestel }) }));
}
export async function verwijderPushAbonnement(endpoint: string): Promise<{ ok: true }> {
  return jsonOrThrow(await fetch(`${BASE}/push/abonneer`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint }) }));
}
export async function stuurPushTest(): Promise<{ verstuurd: number; toestellen: number }> {
  return jsonOrThrow(await fetch(`${BASE}/push/test`, { method: 'POST' }));
}

// --- Dagafsluiting op afstand bevestigen ---
// De kassa vraagt aan; de beheerder bevestigt op de telefoon (geheime link).
// Zoals de kassa ze krijgt: zonder bedragen (de dagomzet is enkel voor de beheerders).
export type AfsluitAanvraagKort = {
  id: string;
  status: 'OPEN' | 'BEVESTIGD' | 'GEWEIGERD' | 'VERLOPEN' | string;
  aangevraagdDoor: string | null;
  aangevraagdOp: string;
  verlooptOp: string;
  bevestigdOp: string | null;
  dagafsluitingId: string | null;
};
// Op de bevestigpagina van de beheerder (met de geheime link): ook het dagtotaal.
export type AfsluitAanvraag = AfsluitAanvraagKort & { totaal: number; aantalVerkopen: number };
export async function vraagDagafsluitingAan(): Promise<AfsluitAanvraagKort & { push: { verstuurd: number; toestellen: number }; herinnering: boolean }> {
  return jsonOrThrow(await fetch(`${BASE}/dagafsluiting/aanvraag`, { method: 'POST' }));
}
export async function getOpenAfsluitAanvraag(): Promise<{ aanvraag: AfsluitAanvraagKort | null }> {
  return jsonOrThrow(await fetch(`${BASE}/dagafsluiting/aanvraag/open`));
}
// Scrada-status van de afgesloten dag (dagontvangstenboek), zoals de bevestigpagina die toont.
export type AfsluitScrada = { status: string; ref: string | null; fout: string | null; inAanmerking: boolean; gekoppeld: boolean };
export async function getAfsluitAanvraag(token: string): Promise<AfsluitAanvraag & { rapport: Dagrapport | null; scrada?: AfsluitScrada | null }> {
  return jsonOrThrow(await fetch(`${BASE}/dagafsluiting/bevestig/${encodeURIComponent(token)}`));
}
// Op de telefoon: de afgesloten dag naar het Scrada-dagontvangstenboek sturen (beheerder bevestigt zelf).
export async function stuurAfsluitingNaarScrada(token: string): Promise<{ verstuurd: boolean; ref?: string | null; melding?: string; fout?: string; modus?: string; aangevuld?: number; facturen?: { aangemaakt: number; verstuurd: number; mislukt: number; correcties: number; geweigerd?: boolean; melding?: string; fout?: string } }> {
  return jsonOrThrow(await fetch(`${BASE}/dagafsluiting/bevestig/${encodeURIComponent(token)}/scrada`, { method: 'POST' }));
}
export async function bevestigAfsluitAanvraag(token: string): Promise<AfsluitAanvraag & { rapport: Dagrapport }> {
  return jsonOrThrow(await fetch(`${BASE}/dagafsluiting/bevestig/${encodeURIComponent(token)}`, { method: 'POST' }));
}
export async function weigerAfsluitAanvraag(token: string): Promise<AfsluitAanvraag> {
  return jsonOrThrow(await fetch(`${BASE}/dagafsluiting/weiger/${encodeURIComponent(token)}`, { method: 'POST' }));
}
