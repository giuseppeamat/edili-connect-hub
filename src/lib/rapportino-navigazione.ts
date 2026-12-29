/**
 * Navigazione dei rapportini dentro la commessa: posizione nell'elenco,
 * schede valide e stato nell'indirizzo della pagina. Modulo puro e testabile.
 */

export const COMMESSA_TABS = [
  "panoramica", "fasi", "cantieri", "team", "lavorazioni", "rapportini", "documenti", "budget", "storico",
] as const;
export type CommessaTab = (typeof COMMESSA_TABS)[number];

export const RAPPORTINO_TABS = [
  "riepilogo", "personale", "bolle", "subappalti", "documenti", "storico",
] as const;
export type RapportinoTab = (typeof RAPPORTINO_TABS)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CommessaSearch = { tab?: string; rapportino?: string; rtab?: string };

/** Legge lo stato dall'indirizzo: valori sconosciuti vengono ignorati, mai errori. */
export function leggiCommessaSearch(s: Record<string, unknown>): CommessaSearch {
  const out: CommessaSearch = {};
  const tab = s["tab"];
  if (typeof tab === "string" && (COMMESSA_TABS as readonly string[]).includes(tab) && tab !== "panoramica")
    out.tab = tab;
  const rap = s["rapportino"];
  if (typeof rap === "string" && UUID.test(rap)) {
    out.rapportino = rap;
    out.tab = "rapportini";
    const rtab = s["rtab"];
    if (typeof rtab === "string" && (RAPPORTINO_TABS as readonly string[]).includes(rtab) && rtab !== "riepilogo")
      out.rtab = rtab;
  }
  return out;
}

export function tabCommessa(search: CommessaSearch, opts: { budgetVisibile: boolean }): CommessaTab {
  const t = (search.tab ?? "panoramica") as CommessaTab;
  if (t === "budget" && !opts.budgetVisibile) return "panoramica";
  return t;
}

export function tabRapportino(search: CommessaSearch): RapportinoTab {
  return (search.rtab ?? "riepilogo") as RapportinoTab;
}

/** Indirizzo di un rapportino aperto dentro la commessa, mantenendo la scheda interna. */
export function searchRapportino(rapportinoId: string, rtab?: string | null): CommessaSearch {
  return {
    tab: "rapportini",
    rapportino: rapportinoId,
    ...(rtab && rtab !== "riepilogo" ? { rtab } : {}),
  };
}

export type PosizioneRapportino = {
  /** Posizione a partire da 1; 0 se il rapportino non è nell'elenco. */
  posizione: number;
  totale: number;
  precedenteId: string | null;
  successivoId: string | null;
  etichetta: string;
};

/** Precedente/successivo nell'ordine dell'elenco della commessa. */
export function posizioneRapportino(ids: readonly string[], id: string): PosizioneRapportino {
  const i = ids.indexOf(id);
  if (i < 0) {
    return { posizione: 0, totale: ids.length, precedenteId: null, successivoId: null, etichetta: "" };
  }
  return {
    posizione: i + 1,
    totale: ids.length,
    precedenteId: i > 0 ? (ids[i - 1] ?? null) : null,
    successivoId: i < ids.length - 1 ? (ids[i + 1] ?? null) : null,
    etichetta: `${i + 1} di ${ids.length}`,
  };
}

/** True se la navigazione lascia il rapportino aperto (altro rapportino, elenco o altra pagina). */
export function lasciaRapportino(
  current: { pathname: string; search: unknown },
  next: { pathname: string; search: unknown },
): boolean {
  const a = (current.search as CommessaSearch | undefined)?.rapportino ?? null;
  const b = (next.search as CommessaSearch | undefined)?.rapportino ?? null;
  return current.pathname !== next.pathname || a !== b;
}

/** Registro delle sezioni con modifiche non salvate (personale, bozza da telefono). */
const aperte = new Set<string>();
export const modificheNonSalvate = {
  segnala(chiave: string, attive: boolean) {
    if (attive) aperte.add(chiave);
    else aperte.delete(chiave);
  },
  presenti: () => aperte.size > 0,
  azzera: () => aperte.clear(),
};
