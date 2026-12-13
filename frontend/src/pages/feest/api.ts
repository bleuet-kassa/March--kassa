import type { Ticket as KassaTicketData } from '../../api/client';

// Koppeling met de server voor de feestbestellingen. Het token gaat automatisch mee (auth.ts).

export type Lijn = { id?: string; productId: string | null; naam: string; aantal: number; eenheid: string; prijs: number; totaal: number; isExtra: boolean; geschat: boolean };
export type Betaling = {
  id: string; bedrag: number; datum: string; wijze: string | null; inKassa: boolean; verkoopId: string | null;
  ticket: { datum: string; totaal: number; betaalwijze: string | null; hier: boolean } | null; notitie: string | null; door: string | null; probleem: string | null;
};
export type Status = 'NIEUW' | 'BEVESTIGD' | 'KLAAR' | 'AFGEHAALD' | 'GEANNULEERD';
export type Bestelling = {
  id: string; nummer: string; naam: string; telefoon: string | null; email: string | null; personen: number | null; allergieen: string | null; opmerking: string | null;
  origineel: string | null; herkomst: string; afhaalDag: string | null; afhaalTijd: string | null; status: Status; versie: number;
  bevestigdOp: string | null; bevestigdVia: string | null; bevestigingVerouderd: boolean; mailFout: string | null; afgehaaldOp: string | null;
  aangemaaktDoor: string | null; gewijzigdDoor: string | null; createdAt: string; updatedAt: string;
  lijnen: Lijn[]; betalingen: Betaling[]; totaal: number; betaald: number; saldo: number; betaalstatus: 'OPEN' | 'VOORSCHOT' | 'BETAALD' | 'TE_VEEL' | 'TERUG';
  geschat: boolean; ticketZoeken: boolean; nietInKassa: boolean;
  logboek?: { moment: string; door: string | null; tekst: string }[];
};
export type Artikel = { id: string; naam: string; prijs: number; eenheid: string; foto: string | null; feest: boolean; categorie: string };
export type Dag = {
  iso: string; open: boolean; van: string | null; tot: string | null; slotMinuten: number; maxPerSlot: number; aangepast: boolean;
  bestellingen: number; personen: number; zonderUur: number; slots: { tijd: string; tot: string; bezet: number; max: number }[]; buitenSlots: { tijd: string; bezet: number }[];
};
export type Ticket = {
  id: string; datum: string; dag: string; totaal: number; betaalwijze: string | null; verkoper: string | null; klant: string | null; artikels: string; feest: boolean;
  lijnen: { productId: string; naam: string; aantal: number; eenheid: string; prijs: number }[]; gekoppeld: number; bestellingen: string[]; zelfdeBedrag?: boolean;
};
export type Extra = { id: string; productId: string | null; titel: string; perPersoon: boolean; groep: string; inMail: boolean; trefwoord: string | null };
export type Instellingen = { naam: string; adres: string; plaats: string; telefoon: string; email: string; slotMinuten: number; maxPerSlot: number; wijzigDagen: number; extras: Extra[]; nieuw?: boolean };
export type Bevestiging = { onderwerp: string; html: string; tekst: string; kort: string; whatsapp: string | null; sms: string | null; mailto: string | null };
export type Keuken = {
  van: string; tot: string; bestellingen: number; personen: number;
  rijen: { naam: string; eenheid: string; groep: string; aantal: number; extra: number; geschat: boolean; bestellingen: number }[];
  aandacht: { id: string; nummer: string; naam: string; dag: string | null; tijd: string | null; allergieen: string | null; opmerking: string | null }[];
};
export type BetalingInvoer = { bedrag: number | string; datum?: string; wijze?: string | null; inKassa?: boolean; verkoopId?: string | null; notitie?: string; sleutel?: string; forceer?: boolean };

export type InnenInvoer = { bedrag?: number; saldo?: number; betalingId?: string; betalingen: { betaalwijze: string; bedrag: number }[]; sleutel: string; meegeven?: boolean; forceer?: boolean };
export type MailInstelling = { werkt: boolean; bron: 'KASSA' | 'RENDER' | null; afzender: string | null; opnieuw: boolean; host: string; port: number; mailbox: string; naam: string; op: string | null; door: string | null; combell: { host: string; port: number } };

// Fout van de server; kanForceren = het scherm mag "toch doen" voorstellen.
export class FeestFout extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null, readonly kanForceren: boolean) { super(message); }
}

async function roep<T>(methode: string, pad: string, body?: unknown, basis = '/api/feest'): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${basis}${pad}`, { method: methode, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch {
    throw new FeestFout('Geen verbinding met de server. Kijk je internet na en probeer opnieuw.', 0, null, false);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new FeestFout(Array.isArray(data?.message) ? data.message.join(', ') : data?.message ?? `Er ging iets mis (fout ${res.status}).`, res.status, data?.code ?? null, data?.kanForceren === true);
  return data as T;
}

const q = encodeURIComponent;
export const feest = {
  lijst: () => roep<Bestelling[]>('GET', ''),
  een: (id: string) => roep<Bestelling>('GET', `/${q(id)}`),
  maak: (b: unknown) => roep<Bestelling>('POST', '', b),
  wijzig: (id: string, b: unknown) => roep<Bestelling>('PUT', `/${q(id)}`, b),
  status: (id: string, status: string, forceer = false) => roep<Bestelling>('POST', `/${q(id)}/status`, { status, forceer }),
  extra: (id: string, productId: string, aantal: number) => roep<Bestelling>('POST', `/${q(id)}/extra`, { productId, aantal }),
  innen: (id: string, i: InnenInvoer) => roep<{ bestelling: Bestelling; ticket: KassaTicketData }>('POST', `/${q(id)}/innen`, i),
  betaal: (id: string, b: BetalingInvoer) => roep<Bestelling>('POST', `/${q(id)}/betalingen`, b),
  wijzigBetaling: (id: string, bid: string, b: { inKassa?: boolean; verkoopId?: string | null; forceer?: boolean }) => roep<Bestelling>('PATCH', `/${q(id)}/betalingen/${q(bid)}`, b),
  wisBetaling: (id: string, bid: string) => roep<Bestelling>('DELETE', `/${q(id)}/betalingen/${q(bid)}`),
  bevestiging: (id: string) => roep<{ problemen: string[]; bevestiging: Bevestiging | null; mailAan: boolean }>('GET', `/${q(id)}/bevestiging`),
  mail: (id: string) => roep<Bestelling>('POST', `/${q(id)}/mail`),
  testMail: (id: string, naar: string) => roep<{ ok: true }>('POST', `/${q(id)}/testmail`, { naar }),
  bevestigd: (id: string, via: string) => roep<Bestelling>('POST', `/${q(id)}/bevestigd`, { via }),
  instellingen: () => roep<Instellingen>('GET', '/instellingen'),
  zetInstellingen: (i: Instellingen) => roep<Instellingen>('PUT', '/instellingen', i),
  mailStatus: () => roep<{ geconfigureerd: boolean }>('GET', '/mailstatus'),
  artikels: (zoek = '') => roep<Artikel[]>('GET', `/artikels${zoek ? `?zoek=${q(zoek)}` : ''}`),
  dagen: (van: string, aantal: number) => roep<Dag[]>('GET', `/dagen?van=${van}&aantal=${aantal}`),
  zetDag: (datum: string, d: unknown) => roep<{ ok: true }>('PUT', `/dagen/${datum}`, d),
  verdeel: (datum: string) => roep<{ id: string; nummer: string; naam: string; tijd: string | null }[]>('GET', `/dagen/${datum}/verdeel`),
  verdeelToepassen: (datum: string, toewijzen: { id: string; tijd: string | null }[]) => roep<{ gedaan: number; niet: string[] }>('POST', `/dagen/${datum}/verdeel`, { toewijzen }),
  keuken: (van: string, tot: string) => roep<Keuken>('GET', `/keuken?van=${van}&tot=${tot}`),
  tickets: (bedrag: string) => roep<Ticket[]>('GET', `/tickets?bedrag=${q(bedrag)}`),
  openTickets: () => roep<Ticket[]>('GET', '/tickets/open'),
  ticketGewoon: (id: string, gewoon: boolean) => roep<{ ok: true }>('POST', `/tickets/${q(id)}/gewoon`, { gewoon }),
};

// De mailbox van de kassa (enkel beheerder).
export const mailbox = {
  lees: () => roep<MailInstelling>('GET', '/instelling', undefined, '/api/mail'),
  bewaar: (i: { mailbox: string; wachtwoord: string; naam: string; host: string; port: number; testNaar: string }) => roep<MailInstelling>('PUT', '/instelling', i, '/api/mail'),
  wis: () => roep<MailInstelling>('DELETE', '/instelling', undefined, '/api/mail'),
};

export async function downloadExcel(): Promise<void> {
  const res = await fetch('/api/feest/export.xlsx');
  if (!res.ok) throw new Error('Het Excel-bestand kon niet gemaakt worden.');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url; a.download = 'feestbestellingen.xlsx'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
