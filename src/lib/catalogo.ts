import type { AppRole } from "@/hooks/use-current-user";

export type CatalogoSottovoce = {
  id: string;
  macrovoce_id: string;
  codice: string | null;
  descrizione: string;
  ordine: number;
  unita_misura: string | null;
  prezzo_riferimento: number | null;
  costo_riferimento: number | null;
  ore_per_unita: number | null;
  costo_materiali_unitario?: number | null;
  costo_noli_unitario?: number | null;
  costo_subappalti_unitario?: number | null;
  sinonimi: string[];
  archived_at: string | null;
  updated_at: string;
};

export type CatalogoMacrovoce = {
  id: string;
  codice: string | null;
  descrizione: string;
  ordine: number;
  sinonimi: string[];
  archived_at: string | null;
  updated_at: string;
  sottovoci: CatalogoSottovoce[];
};

export type CatalogoPayload = {
  can_see_costs: boolean;
  can_manage: boolean;
  macrovoci: CatalogoMacrovoce[];
};

export const CATALOGO_MANAGE_ROLES: readonly AppRole[] = [
  "proprietario",
  "amministratore",
  "ufficio_tecnico",
  "amministrazione",
];

export const CATALOGO_ECON_ROLES: readonly AppRole[] = [
  "proprietario",
  "amministratore",
  "amministrazione",
];

/** Normalizzazione speculare a `public.catalogo_normalize_text`. */
export function normalizeCatalogoText(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/** Parsing sinonimi separati da virgola, punto e virgola o a capo con deduplica normalizzata. */
export function parseSinonimiInput(raw: string): string[] {
  const parts = raw.split(/[,;\n]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const cleaned = part.trim().replace(/\s+/g, " ");
    if (!cleaned) continue;
    const norm = normalizeCatalogoText(cleaned);
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(cleaned);
  }
  return out;
}

export function canManageCatalogo(roles: AppRole[]): boolean {
  return CATALOGO_MANAGE_ROLES.some((r) => roles.includes(r));
}

export function canSeeCatalogoCosti(roles: AppRole[]): boolean {
  return CATALOGO_ECON_ROLES.some((r) => roles.includes(r));
}

export type CategoriaPreventivoLite = {
  id: string;
  titolo: string;
  catalogo_macrovoce_id?: string | null;
};

/**
 * Regola di riuso categoria in "Aggiungi da catalogo":
 * se nel preventivo esiste già una categoria collegata alla stessa macrovoce di catalogo la riusa,
 * altrimenti ne crea una nuova con il titolo della macrovoce.
 */
export function resolveCategoriaPerMacrovoce(
  categorieEsistenti: CategoriaPreventivoLite[],
  macrovoce: Pick<CatalogoMacrovoce, "id" | "descrizione">,
): { action: "reuse"; categoriaId: string; titolo: string } | { action: "create"; titolo: string } {
  const existing = categorieEsistenti.find((c) => c.catalogo_macrovoce_id === macrovoce.id);
  if (existing) {
    return { action: "reuse", categoriaId: existing.id, titolo: existing.titolo };
  }
  return { action: "create", titolo: macrovoce.descrizione };
}

/** Filtra macrovoci e sottovoci per codice, descrizione o sinonimi. */
export function filterCatalogo(macrovoci: CatalogoMacrovoce[], rawQuery: string): CatalogoMacrovoce[] {
  const q = normalizeCatalogoText(rawQuery);
  if (!q) return macrovoci;

  const matchesText = (fields: Array<string | null | undefined>, sinonimi?: string[]) => {
    for (const f of fields) {
      if (f && normalizeCatalogoText(f).includes(q)) return true;
    }
    for (const s of sinonimi ?? []) {
      if (normalizeCatalogoText(s).includes(q)) return true;
    }
    return false;
  };

  const result: CatalogoMacrovoce[] = [];
  for (const m of macrovoci) {
    const macroMatches = matchesText([m.codice, m.descrizione], m.sinonimi);
    const matchingSotto = m.sottovoci.filter((s) =>
      matchesText([s.codice, s.descrizione, s.unita_misura], s.sinonimi),
    );
    if (macroMatches) {
      result.push(m);
    } else if (matchingSotto.length > 0) {
      result.push({ ...m, sottovoci: matchingSotto });
    }
  }
  return result;
}