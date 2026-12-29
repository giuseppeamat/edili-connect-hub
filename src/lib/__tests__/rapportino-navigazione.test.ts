import { describe, it, expect, beforeEach } from "vitest";
import {
  lasciaRapportino,
  leggiCommessaSearch,
  modificheNonSalvate,
  posizioneRapportino,
  searchRapportino,
  tabCommessa,
  tabRapportino,
} from "@/lib/rapportino-navigazione";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ids = [id(1), id(2), id(3), id(4)];

describe("precedente / successivo nell'ordine dell'elenco", () => {
  it("in mezzo all'elenco", () => {
    expect(posizioneRapportino(ids, id(3))).toEqual({
      posizione: 3, totale: 4, precedenteId: id(2), successivoId: id(4), etichetta: "3 di 4",
    });
  });
  it("al primo non c'è precedente, all'ultimo non c'è successivo", () => {
    expect(posizioneRapportino(ids, id(1)).precedenteId).toBeNull();
    expect(posizioneRapportino(ids, id(1)).successivoId).toBe(id(2));
    expect(posizioneRapportino(ids, id(4)).successivoId).toBeNull();
    expect(posizioneRapportino(ids, id(4)).precedenteId).toBe(id(3));
  });
  it("un solo rapportino: entrambi disattivati", () => {
    const p = posizioneRapportino([id(9)], id(9));
    expect([p.precedenteId, p.successivoId, p.etichetta]).toEqual([null, null, "1 di 1"]);
  });
  it("rapportino che non è nell'elenco", () => {
    const p = posizioneRapportino(ids, id(99));
    expect(p.posizione).toBe(0);
    expect(p.precedenteId).toBeNull();
    expect(p.successivoId).toBeNull();
  });
});

describe("stato nell'indirizzo della pagina", () => {
  it("rapportino e scheda interna", () => {
    const s = leggiCommessaSearch({ tab: "rapportini", rapportino: id(2), rtab: "personale" });
    expect(s).toEqual({ tab: "rapportini", rapportino: id(2), rtab: "personale" });
    expect(tabRapportino(s)).toBe("personale");
  });
  it("un rapportino aperto porta sempre sulla scheda Rapportini", () => {
    expect(leggiCommessaSearch({ tab: "budget", rapportino: id(2) }).tab).toBe("rapportini");
  });
  it("valori sconosciuti ignorati senza errori", () => {
    expect(leggiCommessaSearch({ tab: "boh", rapportino: "non-un-id", rtab: "x" })).toEqual({});
    expect(leggiCommessaSearch({ rtab: "personale" })).toEqual({});
    expect(tabCommessa({}, { budgetVisibile: true })).toBe("panoramica");
  });
  it("la scheda Budget non si apre a chi non la può vedere", () => {
    expect(tabCommessa({ tab: "budget" }, { budgetVisibile: false })).toBe("panoramica");
    expect(tabCommessa({ tab: "budget" }, { budgetVisibile: true })).toBe("budget");
  });
  it("cambiando rapportino resta la stessa scheda interna", () => {
    expect(searchRapportino(id(3), "bolle")).toEqual({ tab: "rapportini", rapportino: id(3), rtab: "bolle" });
    expect(searchRapportino(id(3), "riepilogo")).toEqual({ tab: "rapportini", rapportino: id(3) });
  });
});

describe("conferma con modifiche non salvate", () => {
  beforeEach(() => modificheNonSalvate.azzera());
  const loc = (rapportino?: string, rtab?: string, pathname = "/commesse/x") => ({
    pathname, search: { tab: "rapportini", ...(rapportino ? { rapportino } : {}), ...(rtab ? { rtab } : {}) },
  });
  it("cambiare scheda interna non lascia il rapportino", () => {
    expect(lasciaRapportino(loc(id(1)), loc(id(1), "personale"))).toBe(false);
  });
  it("altro rapportino, elenco o altra pagina sì", () => {
    expect(lasciaRapportino(loc(id(1)), loc(id(2)))).toBe(true);
    expect(lasciaRapportino(loc(id(1)), loc())).toBe(true);
    expect(lasciaRapportino(loc(id(1)), loc(id(1), undefined, "/rapportini"))).toBe(true);
  });
  it("il registro segnala e libera le sezioni modificate", () => {
    expect(modificheNonSalvate.presenti()).toBe(false);
    modificheNonSalvate.segnala("personale", true);
    expect(modificheNonSalvate.presenti()).toBe(true);
    modificheNonSalvate.segnala("personale", false);
    expect(modificheNonSalvate.presenti()).toBe(false);
  });
});
