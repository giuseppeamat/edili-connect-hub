import { describe, it, expect } from "vitest";
import { calcolaConsuntivo, marginePct, semaforo, soloOre, stimaAFinire, filtraOrdina, fmtPct, type ConsuntivoRaw } from "@/lib/consuntivo-lavorazioni";

const c0 = { manodopera: 0, materiali: 0, noli: 0, subappalti: 0, altro: 0 };
const lav = (id: string, macro: string, ricavo: number, prev: number, real: number, completata = false, op = 10, of = 0) => ({
  id, codice: null, descrizione: id, macrovoce: macro, macrovoce_posizione: macro === "A" ? 1 : 2, ordine: 0,
  ore_previste: op, ore_fatte: of, ricavo, completata,
  previsto: { ...c0, manodopera: prev }, reale: { ...c0, materiali: real },
});
const raw: ConsuntivoRaw = {
  economico: true, can_complete: true,
  lavorazioni: [lav("v1", "A", 1000, 700, 500), lav("v2", "A", 1000, 900, 950, true, 10, 12), lav("v3", "B", 0, 100, 50)],
  non_attribuito: { ore_fatte: 8, costo: 200 },
  non_collegati: { previsto: 0, costo: 100, voci: 1 },
};

describe("semaforo ai bordi", () => {
  it("20% esatto = verde", () => expect(semaforo(marginePct(100, 80))).toBe("verde"));
  it("0% = giallo", () => expect(semaforo(marginePct(100, 100))).toBe("giallo"));
  it("−0,01% = rosso", () => expect(semaforo(marginePct(10000, 10001))).toBe("rosso"));
  it("ricavo 0 = n.d.", () => { expect(marginePct(0, 50)).toBeNull(); expect(semaforo(null)).toBe("nd"); });
  it("percentuale in italiano", () => expect(fmtPct(14.2)).toBe("14,2%"));
});

describe("stima a finire", () => {
  it("voce aperta = maggiore tra reale e previsto", () => { expect(stimaAFinire(500, 700, false)).toBe(700); expect(stimaAFinire(900, 700, false)).toBe(900); });
  it("voce completata = reale", () => expect(stimaAFinire(500, 700, true)).toBe(500));
});

describe("somme per macrovoce e commessa", () => {
  const c = calcolaConsuntivo(raw);
  it("macrovoce A", () => {
    const a = c.macrovoci.find((m) => m.nome === "A")!;
    expect(a.totale.ricavo).toBe(2000);
    expect(a.totale.stima).toBe(700 + 950);
    expect(a.totale.margine_pct).toBeCloseTo(17.5);
    expect(a.totale.semaforo).toBe("giallo");
  });
  it("commessa include speciali senza ricavo", () => {
    expect(c.totale.ricavo).toBe(2000);
    expect(c.totale.reale).toBe(500 + 950 + 50 + 200 + 100);
    expect(c.totale.stima).toBe(700 + 950 + 100 + 200 + 100);
    expect(c.totale.ore_fatte).toBe(12 + 8);
    expect(c.conteggio).toEqual({ verde: 1, giallo: 1, rosso: 0, nd: 1 });
  });
  it("riga non attribuito separata", () => expect(c.nonAttribuito).toEqual({ ore_fatte: 8, costo: 200 }));
  it("filtri e ordinamento", () => {
    const tutte = c.macrovoci.flatMap((m) => m.righe);
    expect(filtraOrdina(tutte, "gialle", "naturale").map((r) => r.id)).toEqual(["v2"]); expect(filtraOrdina(tutte, "rosse", "naturale")).toEqual([]);
    expect(filtraOrdina(tutte, "ore_oltre", "naturale").map((r) => r.id)).toEqual(["v2"]);
    expect(filtraOrdina(tutte, "tutte", "margine_asc").map((r) => r.id)).toEqual(["v2", "v1", "v3"]);
  });
});

describe("capocantiere", () => {
  it("nessun campo economico", () => {
    const s = JSON.stringify(soloOre(raw));
    for (const k of ["ricavo", "previsto", "reale", "costo", "completata", "margine"]) expect(s).not.toContain(`"${k}"`);
    const c = calcolaConsuntivo(soloOre(raw));
    expect(c.totale.ore_fatte).toBe(20);
    expect(c.economico).toBe(false);
  });
});
