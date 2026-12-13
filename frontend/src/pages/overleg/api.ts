import { roep } from '../../api/roep';

export type Lid = { id: string; naam: string };
export type Soort = 'BERICHT' | 'VRAAG' | 'AANPASSING' | 'STATUS';
export type Status = 'OPEN' | 'BEZIG' | 'KLAAR';
export type Bericht = {
  id: string; nr: number; soort: Soort; tekst: string; ingetrokken: boolean; bewerktOp: string | null;
  status: Status | null; statusDoor: string | null; statusOp: string | null; voorId: string | null; doorId: string; door: string; createdAt: string;
  onderwerpId: string | null; onderwerp: { id: string; nr: number; soort: Soort; door: string; tekst: string } | null;
};
export type Draad = Bericht & { reacties: Bericht[] };
export type Stand = { ongelezen: number; open: number; voorMij: number; gelezenTot: number };
export type Lijst = 'OPEN' | 'MIJN' | 'KLAAR' | 'ZOEK';
export type Nieuw = { tekst: string; soort: Soort; voorId: string | null; onderwerpId: string | null; sleutel: string };

const q = encodeURIComponent;
export const overleg = {
  gesprek: (voor?: number) => roep<{ berichten: Bericht[]; meer: boolean; leden: Lid[]; stand: Stand; nu: string }>('GET', `/overleg${voor ? `?voor=${voor}` : ''}`),
  nieuw: (sinds: string) => roep<{ berichten: Bericht[]; stand: Stand; nu: string }>('GET', `/overleg/nieuw?sinds=${q(sinds)}`),
  stand: () => roep<Stand>('GET', '/overleg/stand'),
  onderwerpen: (lijst: Lijst, zoek = '') => roep<{ onderwerpen: Draad[] }>('GET', `/overleg/onderwerpen?lijst=${lijst}&zoek=${q(zoek)}`),
  plaats: (b: Nieuw) => roep<Bericht>('POST', '/overleg', b),
  wijzig: (id: string, b: { tekst?: string; status?: Status; voorId?: string | null; soort?: Soort }) => roep<Bericht>('PATCH', `/overleg/${id}`, b),
  trekIn: (id: string) => roep<Bericht>('DELETE', `/overleg/${id}`),
  gelezen: (tot: number) => roep<Stand>('POST', '/overleg/gelezen', { tot }),
};

// De teller in het menu en het venster houden elkaar op de hoogte.
export const meldStand = (s: Stand) => window.dispatchEvent(new CustomEvent<Stand>('overleg-stand', { detail: s }));
