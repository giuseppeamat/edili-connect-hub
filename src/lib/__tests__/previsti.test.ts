import { describe, it, expect } from "vitest";
import { calcPrevistiVoce, subtotaliPrevisti, subtotaliPerCategoria, previstiDaCatalogo, budgetCostiDaVoce, parseNumeroIt, margineAPct } from "../previsti";

describe("costo previsto voce", () => {
  it("somma le quattro componenti, manodopera = ore × costo orario", () => {
    const c = calcPrevistiVoce({ quantita: 10, costo_unitario: 0, ore_previste: 8, costo_orario_previsto: 30, costo_materiali_previsto: 100, costo_noli_previsto: 20, costo_subappalti_previsto: 50 });
    expect(c.manodopera).toBe(240);
    expect(c.totalePrevisto).toBe(410);
    expect(c.costoVoce).toBe(410);
    expect(c.costoUnitario).toBe(41);
  });
  it("override manuale del costo manodopera ignora ore × tariffa", () => {
    const c = calcPrevistiVoce({ quantita: 1, costo_unitario: 0, ore_previste: 8, costo_orario_previsto: 30, costo_manodopera_previsto: 500, costo_manodopera_manuale: true });
    expect(c.manodopera).toBe(500);
    expect(c.totalePrevisto).toBe(500);
  });
  it("voce senza previsti: costo come oggi (costo unitario × quantità)", () => {
    const c = calcPrevistiVoce({ quantita: 3, costo_unitario: 12.5 });
    expect(c.hasPrevisti).toBe(false);
    expect(c.totalePrevisto).toBeNull();
    expect(c.costoVoce).toBe(37.5);
  });
  it("solo ore senza costo orario non crea costo previsto", () => {
    const c = calcPrevistiVoce({ quantita: 1, costo_unitario: 10, ore_previste: 5 });
    expect(c.hasPrevisti).toBe(false);
    expect(c.costoVoce).toBe(10);
  });
});

describe("subtotali e margine", () => {
  const voci = [
    { categoria_id: "A", quantita: 1, costo_unitario: 0, importo_netto: 1000, ore_previste: 10, costo_orario_previsto: 30, costo_materiali_previsto: 200 },
    { categoria_id: "A", quantita: 2, costo_unitario: 50, importo_netto: 300 },
    { categoria_id: "B", quantita: 1, costo_unitario: 0, importo_netto: 100, costo_subappalti_previsto: 120 },
  ];
  it("subtotali per macrovoce", () => {
    const s = subtotaliPerCategoria(voci);
    expect(s.A.ore).toBe(10);
    expect(s.A.manodopera).toBe(300);
    expect(s.A.materiali).toBe(200);
    expect(s.A.costoNonRipartito).toBe(100);
    expect(s.A.costoTotale).toBe(600);
    expect(s.A.margine).toBe(700);
    expect(s.A.marginePct).toBe(53.8);
    expect(s.B.margine).toBe(-20);
    expect(s.B.marginePct).toBe(-20);
  });
  it("totali preventivo", () => {
    const t = subtotaliPrevisti(voci);
    expect(t.costoTotale).toBe(720);
    expect(t.ricavo).toBe(1400);
    expect(t.marginePct).toBe(48.6);
  });
  it("margine % non definito senza ricavo", () => {
    expect(margineAPct(0, 10)).toBeNull();
  });
});

describe("default da catalogo", () => {
  it("moltiplica i default per la quantità", () => {
    const p = previstiDaCatalogo({ ore_per_unita: 0.5, costo_materiali_unitario: 12, costo_noli_unitario: null, costo_subappalti_unitario: 3 }, 40, 28);
    expect(p).toEqual({ ore_previste: 20, costo_orario_previsto: 28, costo_materiali_previsto: 480, costo_noli_previsto: null, costo_subappalti_previsto: 120 });
    expect(calcPrevistiVoce({ quantita: 40, costo_unitario: 0, ...p }).totalePrevisto).toBe(1160);
  });
});

describe("trasferimento nel budget commessa", () => {
  it("una voce di costo per tipo collegata alla voce preventivo", () => {
    const rows = budgetCostiDaVoce({ id: "v1", quantita: 10, unita_misura: "mq", costo_unitario: 0, ore_previste: 8, costo_orario_previsto: 30, costo_materiali_previsto: 100, costo_noli_previsto: 0, costo_subappalti_previsto: 50 });
    expect(rows.map((r) => r.categoria)).toEqual(["manodopera", "materiali", "subappalti"]);
    expect(rows[0]).toMatchObject({ importo_previsto: 240, ore_previste: 8, unita_misura: "h", preventivo_voce_id: "v1" });
    expect(rows.every((r) => r.preventivo_voce_id === "v1")).toBe(true);
  });
  it("voce vecchia senza previsti: una sola voce di costo come oggi", () => {
    const rows = budgetCostiDaVoce({ id: "v2", quantita: 2, costo_unitario: 50, costo_totale: 100, categoria: null });
    expect(rows).toEqual([{ categoria: "altro", importo_previsto: 100, ore_previste: null, quantita: 2, unita_misura: null, preventivo_voce_id: "v2" }]);
  });
});

describe("numeri italiani", () => {
  it("interpreta virgola e punti delle migliaia", () => {
    expect(parseNumeroIt("1.234,5")).toBe(1234.5);
    expect(parseNumeroIt("8")).toBe(8);
    expect(parseNumeroIt("")).toBeNull();
  });
});
