// Offline-buffer voor de kassa: de kassa moet blijven werken als het internet
// even wegvalt. We cachen de producten lokaal (scannen werkt offline) en zetten
// verkopen die niet verstuurd raken in een lokale wachtrij, die automatisch
// gesynchroniseerd wordt zodra de verbinding terug is. Elke verkoop draagt een
// idempotencyKey, zodat de server ze nooit dubbel boekt.

import { afrekenen, getProductenBeheer, type ApiFout, type ProductVol, type Betaalwijze } from './api/client';

const PROD_KEY = 'kassa.producten.cache';
const QUEUE_KEY = 'kassa.offline.queue';

export type WachtPayload = {
  lijnen: { productId: string; aantal: number; kortingPct?: number; bedrag?: number; prijs?: number }[];
  offline?: boolean; // de klant betaalde al: de prijzen hierboven blijven gelden, ook als ze intussen wijzigden
  betaalwijze?: Betaalwijze; // weglaten bij "op rekening" of gesplitste betaling
  betalingen?: { betaalwijze: Betaalwijze; bedrag: number }[]; // gesplitste betaling (max. 2)
  factuur?: { bedrijfId?: string; klantId?: string; klant?: { naam: string; btwNummer?: string; email?: string; adres?: string; telefoon?: string } }; // factuur/rekening op naam
  ontvangen?: number;
  gebruikerId?: string;
  kortingReden?: string;
  verkoopKortingPct?: number;
  rekeningBedrijfId?: string;
  rekeningLidId?: string;
  idempotencyKey: string;
};

export type WachtVerkoop = {
  idempotencyKey: string;
  payload: WachtPayload;
  tijd: number;
  // Om de verkoop te herkennen als de server ze weigert.
  totaal?: number;
  artikels?: string;
  fout?: string; // waarom de server ze weigerde: ze wacht dan tot iemand ze nakijkt
};

// --- Productcache (voor offline scannen én de tegel-kassa) ---
export function cacheProducten(list: ProductVol[]) {
  // Enkel echte lijsten bewaren — nooit een foutobject (bv. van een 401).
  if (Array.isArray(list)) localStorage.setItem(PROD_KEY, JSON.stringify(list));
}
export function getCachedProducten(): ProductVol[] {
  try {
    const v = JSON.parse(localStorage.getItem(PROD_KEY) || '[]');
    return Array.isArray(v) ? (v as ProductVol[]) : [];
  } catch {
    return [];
  }
}
export function getCachedProduct(barcode: string): ProductVol | undefined {
  return getCachedProducten().find((p) => p.barcode === barcode);
}
// Ververst de cache vanaf de server (stil falen als er geen verbinding is).
export async function ververCache(): Promise<void> {
  try {
    const list = await getProductenBeheer();
    if (Array.isArray(list)) cacheProducten(list); // negeer een foutantwoord
  } catch {
    /* offline — we werken verder met de bestaande cache */
  }
}

// --- Wachtrij van niet-verstuurde verkopen ---
export function getQueue(): WachtVerkoop[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]') as WachtVerkoop[];
  } catch {
    return [];
  }
}
function setQueue(q: WachtVerkoop[]) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
  window.dispatchEvent(new Event('offline-queue-changed'));
}
export function enqueue(v: WachtVerkoop) {
  setQueue([...getQueue(), v]);
}
// Wat nog vanzelf verstuurd wordt, en wat de server weigerde (dat lost iemand met de hand op).
export function queueCount(): number {
  return getQueue().filter((v) => !v.fout).length;
}
export function geweigerdeVerkopen(): WachtVerkoop[] {
  return getQueue().filter((v) => v.fout);
}
export async function probeerOpnieuw(sleutel: string): Promise<void> {
  setQueue(getQueue().map((v) => (v.idempotencyKey === sleutel ? { ...v, fout: undefined } : v)));
  await syncQueue();
}
export function wisGeweigerd(sleutel: string) {
  setQueue(getQueue().filter((v) => v.idempotencyKey !== sleutel));
}

// Een netwerkfout (server onbereikbaar) is in de browser een TypeError bij
// fetch; een echte serverfout komt als gewone Error (met boodschap).
function isNetwerkfout(e: unknown): boolean {
  return !navigator.onLine || e instanceof TypeError;
}
// De kassa kan de server nu niet gebruiken: geen netwerk, of de server herstart (502, 503, 504).
export function isOnbereikbaar(e: unknown): boolean {
  return isNetwerkfout(e) || [502, 503, 504].includes((e as ApiFout)?.status ?? 0);
}

let bezig = false;
// Probeert de wachtrij te versturen. Server onbereikbaar -> stoppen en later opnieuw. Weigert de
// server één verkoop, dan houdt ze de rest niet op maar blijft ze bewaard, met de reden erbij: de
// klant heeft betaald, dus ze mag nooit stil verdwijnen. Bij een tijdelijke fout (bv. opnieuw
// aanmelden) blijft ze gewoon in de rij.
const TIJDELIJK = [401, 403, 408, 429];
export async function syncQueue(): Promise<number> {
  if (bezig) return queueCount();
  bezig = true;
  try {
    for (const item of getQueue().filter((v) => !v.fout)) {
      try {
        await afrekenen(item.payload); // idempotent op de server
        setQueue(getQueue().filter((x) => x.idempotencyKey !== item.idempotencyKey));
      } catch (e) {
        if (isOnbereikbaar(e)) break;
        const { status, message } = e as ApiFout;
        if (status && status >= 400 && status < 500 && !TIJDELIJK.includes(status)) {
          setQueue(getQueue().map((x) => (x.idempotencyKey === item.idempotencyKey ? { ...x, fout: message || 'De server weigerde deze verkoop.' } : x)));
        }
      }
    }
  } finally {
    bezig = false;
  }
  return queueCount();
}

