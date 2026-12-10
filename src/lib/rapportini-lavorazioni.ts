/**
 * Ore per lavorazione nei rapportini (blocco C1) — regole pure.
 * Modello a righe "persona – ore – lavorazione": la stessa persona può comparire
 * su più righe; le sue ore del giorno sono la somma delle righe (max 24).
 * Specchio della logica SQL (_rp_valida_righe / _rp_apply_righe); l'autorità resta il database.
 */

export const MAX_ORE_PERSONA_GIORNO = 24;
export const MAX_ORE_RAPPORTINO = 240;
export const NON_ATTRIBUITO = "Non attribuito a lavorazione";

export type Lavorazione = {
  id: string;
  preventivo_voce_id?: string | null;
  codice?: string | null;
  descrizione: string;
  macrovoce: string;
  macrovoce_posizione?: number | null;
  voce_ordine?: number | null;
  unita_misura?: string | null;
  quantita?: number | null;
  ore_previste?: number | null;
  ore_fatte?: number;
  ultimo_utilizzo?: string | null;
};

export type RigaLavorazione = {
  /** id della riga esistente; assente per le righe nuove */
  id?: string | null;
  membro_id: string;
  ore: number;
  lavorazione_id?: string | null;
};

/** Ore totali per persona (somma delle sue righe). */
export function orePerPersona(righe: RigaLavorazione[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of righe) {
    if (!r.membro_id) continue;
    out[r.membro_id] = Math.round(((out[r.membro_id] ?? 0) + (Number(r.ore) || 0)) * 100) / 100;
  }
  return out;
}

/** Persone che superano 24 ore nel giorno. */
export function personeOltreLimite(righe: RigaLavorazione[]): string[] {
  return Object.entries(orePerPersona(righe))
    .filter(([, ore]) => ore > MAX_ORE_PERSONA_GIORNO)
    .map(([id]) => id);
}

/** Validazione client speculare al database; restituisce il primo errore o null. */
export function validaRigheLavorazione(
  righe: RigaLavorazione[],
  nomePersona: (id: string) => string = (id) => id,
): string | null {
  if (!Array.isArray(righe) || righe.length === 0) return "Aggiungi almeno una riga";
  const ids = new Set<string>();
  let tot = 0;
  for (const r of righe) {
    if (!r.membro_id) return "Persona non selezionata";
    const ore = Number(r.ore);
    if (!Number.isFinite(ore) || ore <= 0) return "Ore non valide: devono essere maggiori di zero";
    if (ore > MAX_ORE_PERSONA_GIORNO) return `Ore non valide: massimo ${MAX_ORE_PERSONA_GIORNO} per persona`;
    if (r.id) {
      if (ids.has(r.id)) return "La stessa riga è stata inserita due volte";
      ids.add(r.id);
    }
    tot += ore;
  }
  const oltre = personeOltreLimite(righe);
  if (oltre.length > 0) {
    const ore = orePerPersona(righe)[oltre[0]];
    return `${nomePersona(oltre[0])} ha ${ore} ore nel giorno: massimo ${MAX_ORE_PERSONA_GIORNO} per persona`;
  }
  if (tot > MAX_ORE_RAPPORTINO) return `Ore totali oltre il massimo consentito (${MAX_ORE_RAPPORTINO})`;
  return null;
}

/** Scorciatoia "stesse ore a più persone": una riga per ogni persona spuntata. */
export function espandiMultiPersona(
  membri: string[],
  ore: number,
  lavorazione_id: string | null,
): RigaLavorazione[] {
  const visti = new Set<string>();
  return membri
    .filter((m) => m && !visti.has(m) && (visti.add(m), true))
    .map((membro_id) => ({ membro_id, ore, lavorazione_id: lavorazione_id || null }));
}

export type RiepilogoLavorazione = {
  lavorazione_id: string | null;
  label: string;
  ore: number;
  persone: number;
  ore_previste: number | null;
};

/** Riepilogo ore del giorno per lavorazione; "non attribuito" sempre in fondo. */
export function riepilogoPerLavorazione(
  righe: RigaLavorazione[],
  lavorazioni: Lavorazione[] = [],
  labelFallback: Record<string, string> = {},
): RiepilogoLavorazione[] {
  const byId = new Map(lavorazioni.map((l) => [l.id, l]));
  const acc = new Map<string, { ore: number; persone: Set<string> }>();
  for (const r of righe) {
    const k = r.lavorazione_id || "";
    const cur = acc.get(k) ?? { ore: 0, persone: new Set<string>() };
    cur.ore = Math.round((cur.ore + (Number(r.ore) || 0)) * 100) / 100;
    if (r.membro_id) cur.persone.add(r.membro_id);
    acc.set(k, cur);
  }
  const out: RiepilogoLavorazione[] = [];
  for (const [k, v] of acc) {
    const l = k ? byId.get(k) : undefined;
    out.push({
      lavorazione_id: k || null,
      label: k ? (l ? etichettaLavorazione(l) : labelFallback[k] ?? "Lavorazione") : NON_ATTRIBUITO,
      ore: v.ore,
      persone: v.persone.size,
      ore_previste: l?.ore_previste != null ? Number(l.ore_previste) : null,
    });
  }
  return out.sort((a, b) => {
    if (!a.lavorazione_id) return 1;
    if (!b.lavorazione_id) return -1;
    return a.label.localeCompare(b.label, "it");
  });
}

export function etichettaLavorazione(l: Pick<Lavorazione, "codice" | "descrizione">): string {
  return [l.codice?.trim(), l.descrizione?.trim()].filter(Boolean).join(" — ");
}

/** Raggruppa per macrovoce mantenendo l'ordine del preventivo. */
export function raggruppaLavorazioni(lavorazioni: Lavorazione[]): Array<{ macrovoce: string; voci: Lavorazione[] }> {
  const ordinate = [...lavorazioni].sort(
    (a, b) =>
      (a.macrovoce_posizione ?? 999999) - (b.macrovoce_posizione ?? 999999) ||
      a.macrovoce.localeCompare(b.macrovoce, "it") ||
      (a.voce_ordine ?? 0) - (b.voce_ordine ?? 0),
  );
  const gruppi: Array<{ macrovoce: string; voci: Lavorazione[] }> = [];
  for (const l of ordinate) {
    const g = gruppi[gruppi.length - 1];
    if (g && g.macrovoce === l.macrovoce) g.voci.push(l);
    else gruppi.push({ macrovoce: l.macrovoce, voci: [l] });
  }
  return gruppi;
}

/** Ricerca per descrizione o codice (senza distinzione di maiuscole e accenti). */
export function filtraLavorazioni(lavorazioni: Lavorazione[], q: string): Lavorazione[] {
  const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const t = norm(q.trim());
  if (!t) return lavorazioni;
  return lavorazioni.filter((l) => norm(`${l.codice ?? ""} ${l.descrizione} ${l.macrovoce}`).includes(t));
}

/** Costo di una riga: ore × tariffa valida alla data, arrotondato al centesimo. */
export function costoRigaLavorazione(ore: number, tariffaAllaData: number | null | undefined): number | null {
  if (tariffaAllaData == null) return null;
  return Math.round(ore * tariffaAllaData * 100) / 100;
}

/** Tariffa valida a una data fra più periodi (valido_dal incluso, valido_al incluso o aperto). */
export function tariffaAllaData(
  tariffe: Array<{ costo_orario: number; valido_dal: string; valido_al?: string | null }>,
  data: string,
): number | null {
  const valide = tariffe.filter((t) => t.valido_dal <= data && (!t.valido_al || t.valido_al >= data));
  return valide.length === 1 ? Number(valide[0].costo_orario) : null;
}

/** Righe di un rapportino esistente: quelle senza lavorazione finiscono in "non attribuito". */
export function normalizzaRigheEsistenti<T extends { lavorazione_id?: string | null }>(righe: T[]): T[] {
  return righe.map((r) => ({ ...r, lavorazione_id: r.lavorazione_id ?? null }));
}

/**
 * Esito di una correzione su una riga già contabilizzata: storno + ricalcolo
 * quando cambiano ore, persona o lavorazione (stessa regola di _rp_apply_righe).
 */
export function richiedeStornoRiga(
  prima: { ore: number; membro_id: string; lavorazione_id?: string | null; stato_contabilizzazione?: string },
  dopo: { ore: number; membro_id: string; lavorazione_id?: string | null },
): boolean {
  return (
    prima.stato_contabilizzazione === "contabilizzato" &&
    (Number(prima.ore) !== Number(dopo.ore) ||
      prima.membro_id !== dopo.membro_id ||
      (prima.lavorazione_id ?? null) !== (dopo.lavorazione_id ?? null))
  );
}

/** Verifica locale: la lavorazione appartiene all'elenco della commessa del rapportino. */
export function lavorazioneAmmessa(lavorazione_id: string | null | undefined, lavorazioniCommessa: Lavorazione[]): boolean {
  if (!lavorazione_id) return true;
  return lavorazioniCommessa.some((l) => l.id === lavorazione_id);
}
