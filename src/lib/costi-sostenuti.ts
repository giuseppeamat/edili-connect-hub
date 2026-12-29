/**
 * Costi sostenuti di una commessa: unica fonte = RPC `get_costi_sostenuti_commesse`.
 *
 * La somma (manodopera + materiali + subappalti + altri costi), le esclusioni
 * (annullati, archiviati, resi in negativo) e la regola anti doppio conteggio
 * del budget analitico stanno nella RPC. Qui ci sono solo la normalizzazione
 * e i valori derivati calcolati in lettura (costo aggiornato, margine
 * aggiornato, scostamenti) a partire dal nuovo totale.
 */

export type CostiSostenutiRow = {
  commessa_id: string;
  economico?: boolean | null;
  budget_modalita?: string | null;
  manodopera?: number | string | null;
  materiali?: number | string | null;
  subappalti?: number | string | null;
  altri_costi?: number | string | null;
  totale?: number | string | null;
  rapportini_non_approvati?: number | string | null;
  ore_non_approvate?: number | string | null;
};

export type CostiSostenuti = {
  manodopera: number;
  materiali: number;
  subappalti: number;
  /** Parte inserita a mano (o nelle voci di budget), senza la manodopera dei rapportini. */
  altriCosti: number;
  /** Manodopera + materiali + subappalti: tutto ciò che arriva dai rapportini. */
  daRapportini: number;
  totale: number;
};

export type RapportiniNonApprovati = { numero: number; ore: number };

export type CostiCommessa = {
  /** null quando l'utente non può vedere i dati economici. */
  costi: CostiSostenuti | null;
  nonApprovati: RapportiniNonApprovati;
};

const n = (v: unknown): number => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Una riga della RPC → valori numerici; importi solo se la riga è "economica". */
export function normalizzaCosti(row: CostiSostenutiRow | null | undefined): CostiCommessa {
  const nonApprovati = {
    numero: n(row?.rapportini_non_approvati),
    ore: round2(n(row?.ore_non_approvate)),
  };
  if (!row || row.economico !== true || row.totale === null || row.totale === undefined) {
    return { costi: null, nonApprovati };
  }
  const manodopera = round2(n(row.manodopera));
  const materiali = round2(n(row.materiali));
  const subappalti = round2(n(row.subappalti));
  return {
    costi: {
      manodopera,
      materiali,
      subappalti,
      altriCosti: round2(n(row.altri_costi)),
      daRapportini: round2(manodopera + materiali + subappalti),
      totale: round2(n(row.totale)),
    },
    nonApprovati,
  };
}

export function indiceCosti(rows: CostiSostenutiRow[] | null | undefined): Map<string, CostiCommessa> {
  const out = new Map<string, CostiCommessa>();
  for (const r of rows ?? []) if (r?.commessa_id) out.set(r.commessa_id, normalizzaCosti(r));
  return out;
}

/** Somma dei totali delle commesse indicate (quelle senza riga contano zero). */
export function totaleCosti(index: Map<string, CostiCommessa>, commessaIds: readonly string[]): number {
  let tot = 0;
  for (const id of commessaIds) tot += index.get(id)?.costi?.totale ?? 0;
  return round2(tot);
}

export function totaleManodopera(index: Map<string, CostiCommessa>, commessaIds: readonly string[]): number {
  let tot = 0;
  for (const id of commessaIds) tot += index.get(id)?.costi?.manodopera ?? 0;
  return round2(tot);
}

export type EconomiaCommessa = {
  budget_modalita?: string | null;
  importo?: number | string | null;
  importo_contratto?: number | string | null;
  ricavi_acquisiti?: number | string | null;
  extra_approvati?: number | string | null;
  costi_sostenuti?: number | string | null;
  costi_impegnati?: number | string | null;
  costi_residui_stimati?: number | string | null;
  costo_aggiornato?: number | string | null;
  costi_previsti?: number | string | null;
  ricavi_aggiornati?: number | string | null;
  margine_previsto?: number | string | null;
  margine_aggiornato?: number | string | null;
  margine_percentuale_aggiornato?: number | string | null;
  scostamento_costi?: number | string | null;
  scostamento_margine?: number | string | null;
};

export type Derivati = {
  costo_aggiornato: number;
  /** Solo budget manuale: ricavi usati per il margine (null = non disponibili). */
  ricavi_aggiornati?: number | null;
  /** null = "n.d.": mancano sia i ricavi acquisiti sia il contratto. */
  margine_aggiornato: number | null;
  margine_percentuale_aggiornato: number | null;
  scostamento_costi: number;
  scostamento_margine: number | null;
  /** true quando il margine aggiornato non si può calcolare e va mostrato "n.d.". */
  margine_aggiornato_nd: boolean;
};

/** Formula del budget: sostenuto + impegnato non ancora sostenuto + residuo stimato. */
export function costoAggiornato(sostenuti: number, impegnati: number, residui: number): number {
  return round2(sostenuti + Math.max(impegnati - sostenuti, 0) + residui);
}

/** Importo presente e maggiore di zero, altrimenti null ("vuoto"). */
const pieno = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? x : null;
};

/**
 * Ricavi aggiornati del budget manuale, calcolati in lettura:
 * ricavi acquisiti + extra approvati; se i ricavi acquisiti sono vuoti si usa
 * l'importo del contratto (o l'importo della commessa) + extra approvati.
 * null quando mancano sia i ricavi acquisiti sia il contratto.
 */
export function ricaviAggiornatiManuale(c: EconomiaCommessa): number | null {
  const base = pieno(c.ricavi_acquisiti) ?? pieno(c.importo_contratto) ?? pieno(c.importo);
  if (base === null) return null;
  return round2(base + n(c.extra_approvati));
}

/**
 * Valori derivati con il nuovo totale dei costi sostenuti, senza toccare i dati.
 * - Budget manuale: costo aggiornato con la formula del budget applicata al
 *   totale; margine aggiornato = ricavi aggiornati (vedi sopra) − costo
 *   aggiornato, percentuale sugli stessi ricavi; "n.d." se i ricavi mancano.
 * - Budget analitico: il costo aggiornato è la somma voce per voce, quindi si
 *   aggiunge solo la parte che le voci non contengono (materiali e subappalti);
 *   margine e scostamenti si spostano dello stesso aumento di costo.
 * Restituisce null quando il totale coincide con il valore registrato (nessun
 * costo dai rapportini): in quel caso restano validi i valori salvati.
 */
export function derivaEconomia(c: EconomiaCommessa, totale: number): Derivati | null {
  const registrati = n(c.costi_sostenuti);
  if (round2(totale) === round2(registrati)) return null;
  const imp = n(c.costi_impegnati);
  const res = n(c.costi_residui_stimati);

  if (c.budget_modalita !== "analitico") {
    const dopo = costoAggiornato(totale, imp, res);
    const ricavi = ricaviAggiornatiManuale(c);
    const margine = ricavi === null ? null : round2(ricavi - dopo);
    return {
      costo_aggiornato: dopo,
      ricavi_aggiornati: ricavi,
      margine_aggiornato: margine,
      margine_percentuale_aggiornato:
        margine === null || ricavi === null ? null : round2((margine / ricavi) * 100),
      scostamento_costi: round2(dopo - n(c.costi_previsti)),
      scostamento_margine: margine === null ? null : round2(margine - n(c.margine_previsto)),
      margine_aggiornato_nd: margine === null,
    };
  }

  const prima = c.costo_aggiornato === null || c.costo_aggiornato === undefined
    ? costoAggiornato(registrati, imp, res)
    : n(c.costo_aggiornato);
  const dopo = round2(prima + (totale - registrati));
  const delta = dopo - prima;
  const ricavi = n(c.ricavi_aggiornati);
  const margPrima = c.margine_aggiornato === null || c.margine_aggiornato === undefined
    ? ricavi - prima
    : n(c.margine_aggiornato);
  const margine = round2(margPrima - delta);
  return {
    costo_aggiornato: dopo,
    margine_aggiornato: margine,
    margine_percentuale_aggiornato: ricavi > 0 ? round2((margine / ricavi) * 100) : 0,
    scostamento_costi: round2(dopo - n(c.costi_previsti)),
    scostamento_margine: round2(margine - n(c.margine_previsto)),
    margine_aggiornato_nd: false,
  };
}

/**
 * Aggiunge a una commessa il dettaglio dei costi e i valori derivati.
 * `costi_sostenuti` resta la parte registrata sulla commessa (è ciò che il
 * modulo di modifica del budget salva); il totale sta in `costi_sostenuti_totale`.
 */
type ValoriDerivati = {
  [K in Exclude<keyof Derivati, "margine_aggiornato_nd">]?: number | string | null;
} & { margine_aggiornato_nd?: boolean };

export type CommessaConCosti<T> = Omit<T, keyof Derivati> & ValoriDerivati & {
  costi_sostenuti_totale: number | null;
  costi_dettaglio: CostiSostenuti | null;
  rapportini_non_approvati: RapportiniNonApprovati;
};

export function applicaCosti<T extends EconomiaCommessa>(
  commessa: T,
  voce: CostiCommessa | null | undefined,
): CommessaConCosti<T> {
  const nonApprovati = voce?.nonApprovati ?? { numero: 0, ore: 0 };
  if (!voce?.costi) {
    return { ...commessa, costi_sostenuti_totale: null, costi_dettaglio: null, rapportini_non_approvati: nonApprovati } as CommessaConCosti<T>;
  }
  const derivati = derivaEconomia(commessa, voce.costi.totale);
  return {
    ...commessa,
    ...(derivati ?? {}),
    costi_sostenuti_totale: voce.costi.totale,
    costi_dettaglio: voce.costi,
    rapportini_non_approvati: nonApprovati,
  } as CommessaConCosti<T>;
}

const oreIt = (v: number) =>
  v.toLocaleString("it-IT", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** Avviso mostrato in Panoramica e nella scheda Rapportini; null se non serve. */
export function avvisoNonApprovati(p: RapportiniNonApprovati | null | undefined): string | null {
  if (!p || p.numero <= 0) return null;
  const rap = p.numero === 1 ? "1 rapportino" : `${p.numero} rapportini`;
  const ore = p.ore === 1 ? "1 ora" : `${oreIt(p.ore)} ore`;
  const verbo = p.numero === 1 ? "non ancora approvato" : "non ancora approvati";
  return `${rap} (${ore}) ${verbo}: la manodopera non è conteggiata`;
}

/** Chiavi di cache da aggiornare quando cambia un costo di commessa. */
export const COSTI_COMMESSA_QUERY_KEYS = [
  ["costi-sostenuti"],
  ["commesse-board"],
  ["commesse"],
  ["commessa-detail"],
  ["commessa-budget-summary"],
  ["dashboard"],
] as const;

export function invalidaCostiCommesse(qc: {
  invalidateQueries: (o: { queryKey: readonly unknown[] }) => unknown;
}) {
  for (const queryKey of COSTI_COMMESSA_QUERY_KEYS) qc.invalidateQueries({ queryKey });
}

/**
 * Legge i costi sostenuti dalla RPC unica (da usare lato server con il client
 * dell'utente). La RPC applica da sola azienda, accesso alla commessa e
 * permessi economici: chi non può vedere gli importi riceve soltanto numero e
 * ore dei rapportini non approvati.
 */
export async function fetchCostiSostenuti(
  supabase: any,
  commessaIds: readonly string[] | null,
): Promise<Map<string, CostiCommessa>> {
  if (commessaIds && commessaIds.length === 0) return new Map();
  const { data, error } = await supabase.rpc("get_costi_sostenuti_commesse", {
    _commessa_ids: commessaIds ? [...commessaIds] : null,
  });
  if (error) throw error;
  return indiceCosti((data ?? []) as CostiSostenutiRow[]);
}
