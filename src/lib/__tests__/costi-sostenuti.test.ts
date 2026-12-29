import { describe, it, expect } from "vitest";
import {
  applicaCosti,
  avvisoNonApprovati,
  costoAggiornato,
  derivaEconomia,
  indiceCosti,
  normalizzaCosti,
  ricaviAggiornatiManuale,
  totaleCosti,
  totaleManodopera,
  type CostiSostenutiRow,
} from "@/lib/costi-sostenuti";
import { commessaAlerts } from "@/lib/dashboard-model";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const riga = (p: Partial<CostiSostenutiRow>): CostiSostenutiRow => ({
  commessa_id: A, economico: true, budget_modalita: "manuale",
  manodopera: 0, materiali: 0, subappalti: 0, altri_costi: 0, totale: 0,
  rapportini_non_approvati: 0, ore_non_approvate: 0, ...p,
});

describe("costi sostenuti: lettura della fonte unica", () => {
  it("riporta le quattro voci e il totale così come arrivano", () => {
    const { costi } = normalizzaCosti(
      riga({ manodopera: "1000.00", materiali: 250.5, subappalti: 300, altri_costi: 49.5, totale: 1600 }),
    );
    expect(costi).toEqual({
      manodopera: 1000, materiali: 250.5, subappalti: 300, altriCosti: 49.5,
      daRapportini: 1550.5, totale: 1600,
    });
  });

  it("i resi arrivano già in negativo e riducono materiali e totale", () => {
    const { costi } = normalizzaCosti(riga({ manodopera: 100, materiali: -30, totale: 70 }));
    expect(costi?.materiali).toBe(-30);
    expect(costi?.daRapportini).toBe(70);
    expect(costi?.totale).toBe(70);
  });

  it("commessa senza costi: tutto a zero, non 'dato mancante'", () => {
    const { costi, nonApprovati } = normalizzaCosti(riga({}));
    expect(costi?.totale).toBe(0);
    expect(nonApprovati).toEqual({ numero: 0, ore: 0 });
  });

  it("senza permesso economico non espone importi, solo i rapportini non approvati", () => {
    const v = normalizzaCosti(
      riga({ economico: false, manodopera: null, materiali: null, subappalti: null, altri_costi: null, totale: null,
        rapportini_non_approvati: 3, ore_non_approvate: "24.50" }),
    );
    expect(v.costi).toBeNull();
    expect(v.nonApprovati).toEqual({ numero: 3, ore: 24.5 });
    const c = applicaCosti({ costi_sostenuti: null }, v);
    expect(c.costi_dettaglio).toBeNull();
    expect(c.costi_sostenuti_totale).toBeNull();
    expect("margine_aggiornato" in c).toBe(false);
  });

  it("somma solo le commesse richieste; quelle senza riga contano zero", () => {
    const idx = indiceCosti([
      riga({ commessa_id: A, manodopera: 100, totale: 150 }),
      riga({ commessa_id: B, manodopera: 40, totale: 60.25 }),
    ]);
    expect(totaleCosti(idx, [A, B, C])).toBe(210.25);
    expect(totaleCosti(idx, [B])).toBe(60.25);
    expect(totaleManodopera(idx, [A, B])).toBe(140);
  });
});

describe("valori derivati in lettura con il nuovo totale", () => {
  it("budget manuale: formula del budget applicata al totale", () => {
    const d = derivaEconomia(
      { budget_modalita: "manuale", costi_sostenuti: 0, costi_impegnati: 500, costi_residui_stimati: 200,
        costi_previsti: 2000, ricavi_acquisiti: 3000, ricavi_aggiornati: 3000, margine_previsto: 1000,
        margine_aggiornato: 2300 },
      800,
    );
    // costo aggiornato: 800 + 0 + 200 = 1000; margine: 3000 − 1000
    expect(d).toEqual({
      costo_aggiornato: 1000, ricavi_aggiornati: 3000, margine_aggiornato: 2000,
      margine_percentuale_aggiornato: 66.67, scostamento_costi: -1000, scostamento_margine: 1000,
      margine_aggiornato_nd: false,
    });
    expect(costoAggiornato(800, 500, 200)).toBe(1000);
  });

  it("budget analitico: la manodopera è già nelle voci, si aggiunge solo il resto", () => {
    // voci di budget: sostenuto 1000 (tutta manodopera), costo aggiornato 1500
    // fonte unica: manodopera 1000 + materiali 200 + subappalti 100 + altri 0 = 1300
    const d = derivaEconomia(
      { budget_modalita: "analitico", costi_sostenuti: 1000, costo_aggiornato: 1500, costi_previsti: 1400,
        ricavi_aggiornati: 2000, margine_previsto: 600, margine_aggiornato: 500 },
      1300,
    );
    expect(d?.costo_aggiornato).toBe(1800);
    expect(d?.margine_aggiornato).toBe(200);
    expect(d?.scostamento_costi).toBe(400);
    expect(d?.scostamento_margine).toBe(-400);
  });

  it("se il totale coincide con il valore registrato restano i valori salvati", () => {
    expect(derivaEconomia({ budget_modalita: "manuale", costi_sostenuti: 500, margine_aggiornato: 10 }, 500)).toBeNull();
    const c = applicaCosti(
      { budget_modalita: "manuale", costi_sostenuti: 500, margine_aggiornato: 10 },
      normalizzaCosti(riga({ altri_costi: 500, totale: 500 })),
    );
    expect(c.margine_aggiornato).toBe(10);
    expect(c.costi_sostenuti_totale).toBe(500);
  });

  it("la parte inserita a mano resta distinta e non viene sostituita dal totale", () => {
    const c = applicaCosti(
      { budget_modalita: "manuale", costi_sostenuti: 300, costi_impegnati: 0, costi_residui_stimati: 0,
        costi_previsti: 1000, ricavi_acquisiti: 1500, ricavi_aggiornati: 0, margine_previsto: 0,
        margine_aggiornato: -300 },
      normalizzaCosti(riga({ manodopera: 700, altri_costi: 300, totale: 1000 })),
    );
    expect(c.costi_sostenuti).toBe(300); // ciò che il modulo di modifica salva
    expect(c.costi_sostenuti_totale).toBe(1000);
    expect(c.costi_dettaglio?.altriCosti).toBe(300);
    expect(c.costi_dettaglio?.daRapportini).toBe(700);
    expect(c.margine_aggiornato).toBe(500);
  });

  it("avviso di superamento costi calcolato sul totale", () => {
    const base = { stato: "in_corso", responsabile_id: "x", costi_previsti: 1000, costi_sostenuti: 0 };
    expect(commessaAlerts(base).some((a) => a.code === "budget_superato")).toBe(false);
    const conTotale = { ...base, costi_sostenuti: 1200 };
    expect(commessaAlerts(conTotale).some((a) => a.code === "budget_superato")).toBe(true);
  });
});

describe("margine aggiornato del budget manuale", () => {
  const base = {
    budget_modalita: "manuale", costi_sostenuti: 0, costi_impegnati: 0, costi_residui_stimati: 0,
    costi_previsti: 800, margine_previsto: 200,
  };
  const rapportini = normalizzaCosti(riga({ manodopera: 400, materiali: 100, totale: 500 }));

  it("ricavi acquisiti presenti: acquisiti + extra approvati − costo aggiornato", () => {
    const c = applicaCosti(
      { ...base, ricavi_acquisiti: 900, extra_approvati: 100, importo_contratto: 5000, ricavi_aggiornati: 1000,
        margine_aggiornato: 1000 },
      rapportini,
    );
    expect(c.ricavi_aggiornati).toBe(1000);
    expect(c.costo_aggiornato).toBe(500);
    expect(c.margine_aggiornato).toBe(500);
    expect(c.margine_percentuale_aggiornato).toBe(50);
    expect(c.margine_aggiornato_nd).toBe(false);
  });

  it("ricavi acquisiti vuoti: contratto + extra approvati, anche se i ricavi salvati sono 0", () => {
    const c = applicaCosti(
      { ...base, ricavi_acquisiti: null, extra_approvati: 200, importo_contratto: 1800, importo: 9999,
        ricavi_aggiornati: 0, margine_aggiornato: 0 },
      rapportini,
    );
    expect(c.ricavi_aggiornati).toBe(2000);
    expect(c.margine_aggiornato).toBe(1500); // commessa in utile: non esce negativo
    expect(c.margine_percentuale_aggiornato).toBe(75);
    expect(c.scostamento_margine).toBe(1300);
  });

  it("senza contratto usa l'importo della commessa", () => {
    expect(ricaviAggiornatiManuale({ ricavi_acquisiti: null, importo_contratto: null, importo: 700, extra_approvati: 50 })).toBe(750);
    expect(ricaviAggiornatiManuale({ ricavi_acquisiti: 0, importo_contratto: "1200.00", extra_approvati: null })).toBe(1200);
  });

  it("costi oltre i ricavi: il margine negativo resta negativo", () => {
    const c = applicaCosti(
      { ...base, ricavi_acquisiti: 300, extra_approvati: 100, importo_contratto: 5000 },
      rapportini,
    );
    expect(c.margine_aggiornato).toBe(-100);
    expect(c.margine_percentuale_aggiornato).toBe(-25);
    expect(commessaAlerts({ stato: "in_corso", responsabile_id: "x", ...c }).some((a) => a.code === "margine_negativo")).toBe(true);
  });

  it("senza costi dai rapportini restano i valori salvati", () => {
    const c = applicaCosti(
      { ...base, ricavi_acquisiti: null, importo_contratto: 1000, ricavi_aggiornati: null, margine_aggiornato: 200,
        margine_percentuale_aggiornato: null },
      normalizzaCosti(riga({})),
    );
    expect(c.margine_aggiornato).toBe(200);
    expect(c.ricavi_aggiornati).toBeNull();
    expect(c.margine_aggiornato_nd).toBeUndefined();
  });

  it("mancano ricavi acquisiti e contratto: n.d., mai un margine negativo, nessun avviso", () => {
    const c = applicaCosti(
      { ...base, ricavi_acquisiti: null, importo_contratto: null, importo: 0, extra_approvati: 300,
        ricavi_aggiornati: 0, margine_aggiornato: 0 },
      rapportini,
    );
    expect(c.margine_aggiornato_nd).toBe(true);
    expect(c.margine_aggiornato).toBeNull();
    expect(c.margine_percentuale_aggiornato).toBeNull();
    expect(c.scostamento_margine).toBeNull();
    expect(c.costo_aggiornato).toBe(500);
    expect(commessaAlerts({ stato: "in_corso", responsabile_id: "x", ...c }).some((a) => a.code === "margine_negativo")).toBe(false);
  });

  it("budget analitico: resta la regola di prima, i ricavi non vengono ricalcolati", () => {
    const c = applicaCosti(
      { ...base, budget_modalita: "analitico", costi_sostenuti: 400, costo_aggiornato: 600, importo_contratto: 9000,
        ricavi_acquisiti: null, ricavi_aggiornati: 1000, margine_aggiornato: 400 },
      normalizzaCosti(riga({ budget_modalita: "analitico", manodopera: 400, materiali: 100, totale: 500 })),
    );
    expect(c.ricavi_aggiornati).toBe(1000);
    expect(c.costo_aggiornato).toBe(700);
    expect(c.margine_aggiornato).toBe(300);
    expect(c.margine_aggiornato_nd).toBe(false);
  });
});

describe("avviso rapportini non approvati", () => {
  it("non compare se non ce ne sono", () => {
    expect(avvisoNonApprovati({ numero: 0, ore: 0 })).toBeNull();
    expect(avvisoNonApprovati(null)).toBeNull();
  });
  it("riporta numero e ore", () => {
    expect(avvisoNonApprovati({ numero: 23, ore: 407 })).toBe(
      "23 rapportini (407 ore) non ancora approvati: la manodopera non è conteggiata",
    );
    expect(avvisoNonApprovati({ numero: 1, ore: 7.5 })).toBe(
      "1 rapportino (7,5 ore) non ancora approvato: la manodopera non è conteggiata",
    );
  });
});
