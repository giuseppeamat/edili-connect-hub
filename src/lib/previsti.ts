// Ore e costi previsti per voce di preventivo (blocco B).
// Rispecchia il trigger SQL tg_calc_voce: usato per anteprima UI e test.

export type PrevistiInput = {
  quantita: number;
  costo_unitario: number;
  ore_previste?: number | null;
  costo_orario_previsto?: number | null;
  costo_manodopera_previsto?: number | null;
  costo_manodopera_manuale?: boolean | null;
  costo_materiali_previsto?: number | null;
  costo_noli_previsto?: number | null;
  costo_subappalti_previsto?: number | null;
};

export type PrevistiCalc = {
  hasPrevisti: boolean;
  manodopera: number | null;
  materiali: number | null;
  noli: number | null;
  subappalti: number | null;
  totalePrevisto: number | null;
  /** Costo della voce usato per il margine (uguale a oggi se non ci sono previsti). */
  costoVoce: number;
  costoUnitario: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

export function calcPrevistiVoce(v: PrevistiInput): PrevistiCalc {
  const ore = num(v.ore_previste);
  const tar = num(v.costo_orario_previsto);
  let manodopera: number | null;
  if (v.costo_manodopera_manuale) manodopera = num(v.costo_manodopera_previsto);
  else manodopera = ore !== null && tar !== null ? r2(ore * tar) : null;
  const materiali = num(v.costo_materiali_previsto);
  const noli = num(v.costo_noli_previsto);
  const subappalti = num(v.costo_subappalti_previsto);
  const hasPrevisti = [manodopera, materiali, noli, subappalti].some((x) => x !== null);
  const qty = Number(v.quantita) || 0;
  if (!hasPrevisti) {
    const cu = Number(v.costo_unitario) || 0;
    return { hasPrevisti, manodopera, materiali, noli, subappalti, totalePrevisto: null, costoVoce: r2(cu * qty), costoUnitario: cu };
  }
  const tot = r2((manodopera ?? 0) + (materiali ?? 0) + (noli ?? 0) + (subappalti ?? 0));
  const cu = qty > 0 ? r4(tot / qty) : Number(v.costo_unitario) || 0;
  return { hasPrevisti, manodopera, materiali, noli, subappalti, totalePrevisto: tot, costoVoce: tot, costoUnitario: cu };
}

export type VoceTotali = PrevistiInput & { importo_netto?: number | null; categoria_id?: string | null };

export type Subtotali = {
  ore: number;
  manodopera: number;
  materiali: number;
  noli: number;
  subappalti: number;
  costoNonRipartito: number;
  costoTotale: number;
  ricavo: number;
  margine: number;
  marginePct: number | null;
};

export function subtotaliPrevisti(voci: VoceTotali[]): Subtotali {
  const s: Subtotali = { ore: 0, manodopera: 0, materiali: 0, noli: 0, subappalti: 0, costoNonRipartito: 0, costoTotale: 0, ricavo: 0, margine: 0, marginePct: null };
  for (const v of voci) {
    const c = calcPrevistiVoce(v);
    s.ore += Number(v.ore_previste) || 0;
    s.manodopera += c.manodopera ?? 0;
    s.materiali += c.materiali ?? 0;
    s.noli += c.noli ?? 0;
    s.subappalti += c.subappalti ?? 0;
    if (!c.hasPrevisti) s.costoNonRipartito += c.costoVoce;
    s.costoTotale += c.costoVoce;
    s.ricavo += Number(v.importo_netto) || 0;
  }
  for (const k of ["ore", "manodopera", "materiali", "noli", "subappalti", "costoNonRipartito", "costoTotale", "ricavo"] as const) s[k] = r2(s[k]);
  s.margine = r2(s.ricavo - s.costoTotale);
  s.marginePct = margineAPct(s.ricavo, s.costoTotale);
  return s;
}

export function margineAPct(ricavo: number, costo: number): number | null {
  if (!(ricavo > 0)) return null;
  return Math.round(((ricavo - costo) / ricavo) * 1000) / 10;
}

export function subtotaliPerCategoria(voci: VoceTotali[]): Record<string, Subtotali> {
  const groups: Record<string, VoceTotali[]> = {};
  for (const v of voci) (groups[v.categoria_id ?? "_"] ??= []).push(v);
  return Object.fromEntries(Object.entries(groups).map(([k, vs]) => [k, subtotaliPrevisti(vs)]));
}

export type CatalogoDefaults = {
  ore_per_unita?: number | null;
  costo_materiali_unitario?: number | null;
  costo_noli_unitario?: number | null;
  costo_subappalti_unitario?: number | null;
};

/** Previsti di partenza da sottovoce di catalogo × quantità (come trigger tg_voce_previsti_da_catalogo). */
export function previstiDaCatalogo(s: CatalogoDefaults, quantita: number, costoOrarioMedio: number | null) {
  const q = Number(quantita) || 0;
  const m = (x: number | null | undefined) => (x === null || x === undefined ? null : r2(Number(x) * q));
  const ore = m(s.ore_per_unita);
  return {
    ore_previste: ore,
    costo_orario_previsto: ore !== null ? costoOrarioMedio : null,
    costo_materiali_previsto: m(s.costo_materiali_unitario),
    costo_noli_previsto: m(s.costo_noli_unitario),
    costo_subappalti_previsto: m(s.costo_subappalti_unitario),
  };
}

export type BudgetCostoRow = {
  categoria: "manodopera" | "materiali" | "noleggi" | "subappalti" | string;
  importo_previsto: number;
  ore_previste: number | null;
  quantita: number | null;
  unita_misura: string | null;
  preventivo_voce_id: string;
};

/** Voci di costo del budget create da una voce di preventivo (come import_budget_from_preventivo). */
export function budgetCostiDaVoce(v: PrevistiInput & { id: string; unita_misura?: string | null; categoria?: string | null; costo_totale?: number | null }): BudgetCostoRow[] {
  const c = calcPrevistiVoce(v);
  const ore = num(v.ore_previste);
  if (c.hasPrevisti || (ore ?? 0) > 0) {
    const parts: Array<[string, number | null, number | null]> = [
      ["manodopera", c.manodopera, ore],
      ["materiali", c.materiali, null],
      ["noleggi", c.noli, null],
      ["subappalti", c.subappalti, null],
    ];
    return parts
      .filter(([, imp, o]) => (imp ?? 0) > 0 || (o ?? 0) > 0)
      .map(([cat, imp, o]) => ({
        categoria: cat,
        importo_previsto: imp ?? 0,
        ore_previste: cat === "manodopera" ? o : null,
        quantita: cat === "manodopera" ? o : v.quantita,
        unita_misura: cat === "manodopera" ? "h" : v.unita_misura ?? null,
        preventivo_voce_id: v.id,
      }));
  }
  const costo = v.costo_totale ?? c.costoVoce;
  if (!(costo > 0)) return [];
  const cat = (v.categoria ?? "").toLowerCase();
  const categoria = cat.includes("manodop") ? "manodopera" : cat.includes("materia") ? "materiali" : cat.includes("subapp") ? "subappalti" : cat.includes("noleg") ? "noleggi" : cat.includes("mezz") ? "mezzi" : cat.includes("trasp") ? "trasporti" : cat.includes("sicur") ? "sicurezza" : "altro";
  return [{ categoria, importo_previsto: costo, ore_previste: null, quantita: v.quantita, unita_misura: v.unita_misura ?? null, preventivo_voce_id: v.id }];
}

/** Parsing numeri in formato italiano ("1.234,5" → 1234.5). Vuoto → null. */
export function parseNumeroIt(s: string | number | null | undefined): number | null {
  if (s === null || s === undefined) return null;
  if (typeof s === "number") return Number.isFinite(s) ? s : null;
  const t = s.trim().replace(/\s|€/g, "");
  if (!t) return null;
  const norm = t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
  const n = Number(norm);
  return Number.isFinite(n) ? n : null;
}

export const fmtNumIt = (n: number | null | undefined, d = 2) =>
  n === null || n === undefined ? "" : Number(n).toLocaleString("it-IT", { maximumFractionDigits: d });
