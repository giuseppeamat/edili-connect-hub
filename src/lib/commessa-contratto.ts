/**
 * Regole di modifica dell'importo del contratto di una commessa.
 * Unico punto con la logica, usato da `updateCommessa` e coperto dai test.
 */

/** Ruoli che vedono i dati economici della commessa (stessa lista di `getCommessaDetail`). */
export const COMMESSA_ECON_ROLES = [
  "proprietario",
  "amministratore",
  "amministrazione",
  "ufficio_tecnico",
  "responsabile_commessa",
] as const;

export function canSeeCommessaEcon(roles: readonly string[]): boolean {
  return COMMESSA_ECON_ROLES.some((r) => roles.includes(r));
}

export type ContrattoCorrente = {
  organization_id: string;
  importo_contratto: number | string | null;
  budget_modalita?: string | null;
};

export type ContrattoPatch = {
  /** Colonne da aggiornare; vuoto se l'importo non è stato toccato. */
  patch: { importo_contratto?: number | null; importo?: number; ricavi_previsti?: number | null };
  /** Valore prima e dopo, per lo storico; null se nulla è cambiato. */
  modifica: { prima: number | null; dopo: number | null } | null;
};

const toNum = (v: number | string | null | undefined): number | null =>
  v === null || v === undefined ? null : Number(v);

/**
 * @param nuovo `undefined` = campo non inviato (non toccato).
 */
export function contrattoPatch(args: {
  nuovo: number | null | undefined;
  corrente: ContrattoCorrente;
  organizationId: string;
  roles: readonly string[];
  /** true se la richiesta imposta esplicitamente anche i ricavi previsti. */
  ricaviPrevistiEspliciti?: boolean;
}): ContrattoPatch {
  const { nuovo, corrente, organizationId, roles } = args;
  if (nuovo === undefined) return { patch: {}, modifica: null };

  if (corrente.organization_id !== organizationId) {
    throw new Error("Commessa non trovata o non accessibile");
  }
  if (!canSeeCommessaEcon(roles)) {
    throw new Error("Non autorizzato a modificare l'importo del contratto");
  }

  const prima = toNum(corrente.importo_contratto);
  const dopo = toNum(nuovo);
  if (prima === dopo) return { patch: {}, modifica: null };

  const patch: ContrattoPatch["patch"] = {
    importo_contratto: dopo,
    importo: dopo ?? 0, // colonna legacy
  };
  // Budget analitico: i ricavi previsti vengono dalle voci di budget, non dal contratto.
  const analitico = corrente.budget_modalita === "analitico";
  if (!analitico && !args.ricaviPrevistiEspliciti) patch.ricavi_previsti = dopo;

  return { patch, modifica: { prima, dopo } };
}
