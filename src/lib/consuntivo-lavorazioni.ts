/** Blocco D — previsto contro reale per lavorazione: regole pure, testate. */
import { z } from "zod";

export type Semaforo = "verde" | "giallo" | "rosso" | "nd";

export const SOGLIA_VERDE = 20;

/** Margine % = (ricavo − costo) / ricavo × 100; null se non c'è ricavo. */
export function marginePct(ricavo: number, costo: number): number | null {
  if (!(ricavo > 0)) return null;
  return ((ricavo - costo) / ricavo) * 100;
}

/** verde ≥ 20%; giallo 0–20%; rosso < 0; n.d. senza ricavo. */
export function semaforo(pct: number | null): Semaforo {
  if (pct === null || !Number.isFinite(pct)) return "nd";
  const p = Math.round(pct * 1e6) / 1e6;
  if (p >= SOGLIA_VERDE) return "verde";
  if (p >= 0) return "giallo";
  return "rosso";
}

/** Stima a finire: aperta = max(reale, previsto); completata = reale. */
export function stimaAFinire(reale: number, previsto: number, completata: boolean): number {
  return completata ? reale : Math.max(reale, previsto);
}

const costi = z.object({
  manodopera: z.number(), materiali: z.number(), noli: z.number(), subappalti: z.number(), altro: z.number(),
});
export type CostiTipo = z.infer<typeof costi>;

const lavorazioneSchema = z.object({
  id: z.string(),
  codice: z.string().nullable(),
  descrizione: z.string().nullable(),
  macrovoce: z.string(),
  macrovoce_posizione: z.number(),
  ordine: z.number(),
  ore_previste: z.number(),
  ore_fatte: z.number(),
  ricavo: z.number().optional(),
  completata: z.boolean().optional(),
  previsto: costi.optional(),
  reale: costi.optional(),
});
export const consuntivoSchema = z.object({
  economico: z.boolean(),
  can_complete: z.boolean(),
  contratto: z.number().nullable().optional(),
  extra_approvati: z.number().optional(),
  lavorazioni: z.array(lavorazioneSchema),
  non_attribuito: z.object({ ore_fatte: z.number(), costo: z.number().optional() }),
  non_collegati: z.object({ previsto: z.number(), costo: z.number(), voci: z.number(), stima: z.number() }).nullable(),
});
export type ConsuntivoRaw = z.infer<typeof consuntivoSchema>;
export type LavorazioneRaw = z.infer<typeof lavorazioneSchema>;

/** Toglie ogni campo economico: usato per i ruoli senza accesso economico. */
export function soloOre(raw: ConsuntivoRaw): ConsuntivoRaw {
  return {
    economico: false,
    can_complete: false,
    lavorazioni: raw.lavorazioni.map(({ ricavo: _r, completata: _c, previsto: _p, reale: _e, ...rest }) => rest),
    non_attribuito: { ore_fatte: raw.non_attribuito.ore_fatte },
    non_collegati: null,
  };
}

export const sommaCosti = (c?: CostiTipo) =>
  c ? c.manodopera + c.materiali + c.noli + c.subappalti + c.altro : 0;

export interface RigaCalcolata {
  id: string;
  codice: string | null;
  descrizione: string;
  macrovoce: string;
  ore_previste: number;
  ore_fatte: number;
  avanzamento_pct: number | null;
  ore_oltre: boolean;
  ricavo: number;
  previsto: number;
  reale: number;
  stima: number;
  completata: boolean;
  margine_pct: number | null;
  margine_previsto_pct: number | null;
  semaforo: Semaforo;
  dettaglio_previsto?: CostiTipo;
  dettaglio_reale?: CostiTipo;
}

export interface Aggregato {
  ricavo: number; previsto: number; reale: number; stima: number;
  ore_previste: number; ore_fatte: number;
  margine_pct: number | null; margine_previsto_pct: number | null; semaforo: Semaforo;
}

function aggrega(righe: Pick<RigaCalcolata, "ricavo" | "previsto" | "reale" | "stima" | "ore_previste" | "ore_fatte">[]): Aggregato {
  const s = righe.reduce(
    (a, r) => ({
      ricavo: a.ricavo + r.ricavo, previsto: a.previsto + r.previsto, reale: a.reale + r.reale,
      stima: a.stima + r.stima, ore_previste: a.ore_previste + r.ore_previste, ore_fatte: a.ore_fatte + r.ore_fatte,
    }),
    { ricavo: 0, previsto: 0, reale: 0, stima: 0, ore_previste: 0, ore_fatte: 0 },
  );
  const m = marginePct(s.ricavo, s.stima);
  return { ...s, margine_pct: m, margine_previsto_pct: marginePct(s.ricavo, s.previsto), semaforo: semaforo(m) };
}

export function calcolaRiga(l: LavorazioneRaw): RigaCalcolata {
  const ricavo = l.ricavo ?? 0;
  const previsto = sommaCosti(l.previsto);
  const reale = sommaCosti(l.reale);
  const completata = !!l.completata;
  const stima = stimaAFinire(reale, previsto, completata);
  const m = marginePct(ricavo, stima);
  return {
    id: l.id, codice: l.codice, descrizione: l.descrizione ?? "—", macrovoce: l.macrovoce,
    ore_previste: l.ore_previste, ore_fatte: l.ore_fatte,
    avanzamento_pct: l.ore_previste > 0 ? (l.ore_fatte / l.ore_previste) * 100 : null,
    ore_oltre: l.ore_previste > 0 && l.ore_fatte > l.ore_previste,
    ricavo, previsto, reale, stima, completata,
    margine_pct: m, margine_previsto_pct: marginePct(ricavo, previsto), semaforo: semaforo(m),
    dettaglio_previsto: l.previsto, dettaglio_reale: l.reale,
  };
}

export interface Macrovoce { nome: string; righe: RigaCalcolata[]; totale: Aggregato }

export interface Consuntivo {
  economico: boolean;
  canComplete: boolean;
  macrovoci: Macrovoce[];
  nonAttribuito: { ore_fatte: number; costo: number };
  nonCollegati: { previsto: number; costo: number; voci: number; stima: number } | null;
  contrattoDisponibile: boolean;
  extraApprovati: number;
  ricavoLavorazioni: number;
  totale: Aggregato;
  conteggio: Record<Semaforo, number>;
}

/** Il totale usa il contratto; le lavorazioni mantengono i propri ricavi. */
export function calcolaConsuntivo(raw: ConsuntivoRaw): Consuntivo {
  const righe = raw.lavorazioni
    .slice()
    .sort((a, b) => a.macrovoce_posizione - b.macrovoce_posizione || a.macrovoce.localeCompare(b.macrovoce) || a.ordine - b.ordine)
    .map(calcolaRiga);
  const map = new Map<string, RigaCalcolata[]>();
  for (const r of righe) map.set(r.macrovoce, [...(map.get(r.macrovoce) ?? []), r]);
  const macrovoci = [...map.entries()].map(([nome, rr]) => ({ nome, righe: rr, totale: aggrega(rr) }));
  const na = { ore_fatte: raw.non_attribuito.ore_fatte, costo: raw.non_attribuito.costo ?? 0 };
  const nc = raw.non_collegati;
  const speciali = [
    { ricavo: 0, previsto: 0, reale: na.costo, stima: na.costo, ore_previste: 0, ore_fatte: na.ore_fatte },
    ...(nc ? [{ ricavo: 0, previsto: nc.previsto, reale: nc.costo, stima: nc.stima, ore_previste: 0, ore_fatte: 0 }] : []),
  ];
  const somme = aggrega([...righe, ...speciali]);
  const contrattoDisponibile = (raw.contratto ?? 0) > 0;
  const extraApprovati = raw.extra_approvati ?? 0;
  const ricavo = contrattoDisponibile ? raw.contratto! + extraApprovati : 0;
  const margine = marginePct(ricavo, somme.stima);
  const totale = { ...somme, ricavo, margine_pct: margine,
    margine_previsto_pct: marginePct(ricavo, somme.previsto), semaforo: semaforo(margine) };
  const conteggio: Record<Semaforo, number> = { verde: 0, giallo: 0, rosso: 0, nd: 0 };
  for (const r of righe) conteggio[r.semaforo]++;
  return {
    economico: raw.economico, canComplete: raw.can_complete, macrovoci,
    nonAttribuito: na, nonCollegati: nc, totale, conteggio,
    contrattoDisponibile, extraApprovati, ricavoLavorazioni: somme.ricavo,
  };
}

export type FiltroConsuntivo = "tutte" | "rosse" | "gialle" | "ore_oltre";
export type OrdineConsuntivo = "naturale" | "margine_asc" | "margine_desc";

export function filtraOrdina(righe: RigaCalcolata[], filtro: FiltroConsuntivo, ordine: OrdineConsuntivo): RigaCalcolata[] {
  let r = righe.filter((x) =>
    filtro === "rosse" ? x.semaforo === "rosso" : filtro === "gialle" ? x.semaforo === "giallo" : filtro === "ore_oltre" ? x.ore_oltre : true,
  );
  if (ordine !== "naturale") {
    const k = (x: RigaCalcolata) => x.margine_pct ?? (ordine === "margine_asc" ? Infinity : -Infinity);
    r = r.slice().sort((a, b) => (ordine === "margine_asc" ? k(a) - k(b) : k(b) - k(a)));
  }
  return r;
}

export const SEMAFORO_LABEL: Record<Semaforo, string> = { verde: "verde", giallo: "giallo", rosso: "rosso", nd: "n.d." };

export function fmtPct(p: number | null): string {
  if (p === null) return "n.d.";
  return new Intl.NumberFormat("it-IT", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(p) + "%";
}
