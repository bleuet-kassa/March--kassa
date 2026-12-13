// Gedeelde oproep naar de server: duidelijke foutmeldingen, ook zonder verbinding. Het token gaat
// automatisch mee (auth.ts). kanForceren = het scherm mag "toch doen" voorstellen.
export class ApiFout extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null, readonly kanForceren: boolean) { super(message); }
}

export async function roep<T>(methode: string, pad: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${pad}`, { method: methode, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch {
    throw new ApiFout('Geen verbinding met de server. Kijk je internet na en probeer opnieuw.', 0, null, false);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiFout(Array.isArray(data?.message) ? data.message.join(', ') : data?.message ?? `Er ging iets mis (fout ${res.status}).`, res.status, data?.code ?? null, data?.kanForceren === true);
  return data as T;
}
