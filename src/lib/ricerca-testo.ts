/**
 * Ricerca testuale sui dati già caricati: ignora maiuscole, accenti e spazi
 * in più; con più parole devono esserci tutte, in qualsiasi ordine.
 */

export function normalizzaRicerca(v: unknown): string {
  return String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function paroleRicerca(testo: string): string[] {
  const t = normalizzaRicerca(testo);
  return t ? t.split(" ") : [];
}

/** True se tutte le parole cercate compaiono in almeno uno dei campi. */
export function corrispondeRicerca(testo: string, campi: readonly unknown[]): boolean {
  const parole = paroleRicerca(testo);
  if (parole.length === 0) return true;
  const dove = campi.map(normalizzaRicerca).filter(Boolean).join(" \u0001 ");
  return parole.every((p) => dove.includes(p));
}

export function filtraRicerca<T>(
  righe: readonly T[],
  testo: string,
  campi: (riga: T) => readonly unknown[],
): T[] {
  if (paroleRicerca(testo).length === 0) return [...righe];
  return righe.filter((r) => corrispondeRicerca(testo, campi(r)));
}

export function ricercaAttiva(testo: string): boolean {
  return paroleRicerca(testo).length > 0;
}
