import { z } from "zod";
import { calcolaRiga, consuntivoSchema, marginePct, semaforo, type RigaCalcolata } from "@/lib/consuntivo-lavorazioni";

const metadatoSchema = z.object({
  id: z.string(), quantita: z.number().nullable(), unita_misura: z.string().nullable(), costo_stimato: z.boolean(),
  assegnata_id: z.string().nullable(), catalogo_id: z.string().nullable(), categoria_id: z.string().nullable(),
});
export const analisiSchema = z.object({
  can_assign: z.boolean(),
  macrovoci: z.array(z.object({ id: z.string(), nome: z.string(), archiviata: z.boolean() })),
  commesse: z.array(z.object({
    id: z.string(), codice: z.string(), titolo: z.string().nullable(), stato: z.string(), data_riferimento: z.string(),
    consuntivo: consuntivoSchema, metadati: z.array(metadatoSchema),
  })),
});
export type AnalisiRaw = z.infer<typeof analisiSchema>;
export type MetadatoAnalisi = z.infer<typeof metadatoSchema>;
export const DA_ASSEGNARE = "da-assegnare";
export function macrovoceAnalisi(m: MetadatoAnalisi): string {
  return m.assegnata_id ?? m.catalogo_id ?? m.categoria_id ?? DA_ASSEGNARE;
}
export function orePerUnita(ore: number, quantita: number | null, completata: boolean): number | null {
  return completata && quantita !== null && quantita > 0 ? ore / quantita : null;
}
export function costiDaVerificare(r: RigaCalcolata): boolean {
  return r.completata && Object.entries(r.dettaglio_previsto ?? {}).some(([categoria, previsto]) =>
    previsto > 0 && r.dettaglio_reale?.[categoria as keyof NonNullable<RigaCalcolata["dettaglio_reale"]>] === 0);
}
export interface RigaAnalisi extends RigaCalcolata {
  commessaId: string; commessa: string; gruppoId: string;
  quantita: number | null; unita: string | null; costoStimato: boolean;
  soloPrevisto: boolean; daVerificare: boolean; oreUnita: number | null; oreUnitaPreviste: number | null;
  assegnata: boolean;
}
export interface FiltriAnalisi { soloPreviste?: boolean; includiDaVerificare?: boolean; macrovoce?: string; semaforo?: string }
export function righeAnalisi(raw: AnalisiRaw): RigaAnalisi[] {
  return raw.commesse.flatMap((c) => {
    const meta = new Map(c.metadati.map((m) => [m.id, m]));
    return c.consuntivo.lavorazioni.map((l) => {
      const r = calcolaRiga(l);
      const m = meta.get(l.id);
      const q = m?.quantita ?? null;
      return { ...r, commessaId: c.id, commessa: `${c.codice} · ${c.titolo ?? ""}`,
        gruppoId: m ? macrovoceAnalisi(m) : DA_ASSEGNARE, quantita: q, unita: m?.unita_misura ?? null,
        costoStimato: m?.costo_stimato ?? false, assegnata: !!m?.assegnata_id,
        soloPrevisto: !r.completata && !(r.ore_fatte > 0 || r.reale > 0), daVerificare: costiDaVerificare(r),
        oreUnita: orePerUnita(r.ore_fatte, q, r.completata),
        oreUnitaPreviste: q !== null && q > 0 ? r.ore_previste / q : null };
    });
  });
}
/** Le quantità si aggregano solo per U.M., mai fra unità differenti. */
export function quantitaPerUnita(righe: RigaAnalisi[]): { unita: string; quantita: number }[] {
  const somme = new Map<string, number>();
  for (const r of righe) if (r.quantita !== null && r.unita) somme.set(r.unita, (somme.get(r.unita) ?? 0) + r.quantita);
  return [...somme].map(([unita, quantita]) => ({ unita, quantita }));
}
export function totaleAnalisi(righe: RigaAnalisi[], includiDaVerificare = false) {
  const ammesse = righe.filter((r) => r.ricavo > 0 && (includiDaVerificare || !r.daVerificare));
  const somma = (rs: RigaAnalisi[], k: "ricavo" | "reale" | "stima" | "ore_fatte" | "ore_previste") => rs.reduce((s, r) => s + r[k], 0);
  const ricavoMargine = somma(ammesse, "ricavo"), stimaMargine = somma(ammesse, "stima");
  const margine = marginePct(ricavoMargine, stimaMargine);
  return { ricavo: somma(righe, "ricavo"), reale: somma(righe, "reale"), stima: somma(righe, "stima"),
    ore_fatte: somma(righe, "ore_fatte"), ore_previste: somma(righe, "ore_previste"),
    ricavoMargine, stimaMargine, margine_pct: margine, semaforo: semaforo(margine),
    nd: righe.filter((r) => !(r.ricavo > 0)).length,
    escluse: includiDaVerificare ? 0 : righe.filter((r) => r.daVerificare).length,
    lavorazioni: righe.length, cantieri: new Set(righe.map((r) => r.commessaId)).size };
}
export function calcolaAnalisi(raw: AnalisiRaw, filtri: FiltriAnalisi = {}) {
  const nomi = new Map(raw.macrovoci.map((m) => [m.id, m.nome]));
  const righe = righeAnalisi(raw).filter((r) => (filtri.soloPreviste || !r.soloPrevisto) && (!filtri.macrovoce || r.gruppoId === filtri.macrovoce));
  const map = new Map<string, RigaAnalisi[]>();
  for (const r of righe) map.set(r.gruppoId, [...(map.get(r.gruppoId) ?? []), r]);
  const gruppi = [...map].map(([id, rs]) => ({ id, nome: nomi.get(id) ?? "Da assegnare", righe: rs,
    totale: totaleAnalisi(rs, filtri.includiDaVerificare), quantita: quantitaPerUnita(rs) }))
    .filter((g) => !filtri.semaforo || (filtri.semaforo === "rosse_gialle" ? ["rosso", "giallo"].includes(g.totale.semaforo) : g.totale.semaforo === filtri.semaforo))
    .sort((a, b) => (a.totale.margine_pct ?? Infinity) - (b.totale.margine_pct ?? Infinity) || a.nome.localeCompare(b.nome));
  const visibili = gruppi.flatMap((g) => g.righe);
  return { gruppi, totale: totaleAnalisi(visibili, filtri.includiDaVerificare),
    colori: { verdi: gruppi.filter((g) => g.totale.semaforo === "verde").length, gialle: gruppi.filter((g) => g.totale.semaforo === "giallo").length, rosse: gruppi.filter((g) => g.totale.semaforo === "rosso").length },
    nonAttribuiti: raw.commesse.map((c) => ({ id: c.id, nome: `${c.codice} · ${c.titolo ?? ""}`,
      ore: c.consuntivo.non_attribuito.ore_fatte, costo: c.consuntivo.non_attribuito.costo ?? 0 })) };
}
