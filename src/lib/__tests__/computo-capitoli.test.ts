import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { computoTestoConEtichetta, parseComputoMatrix, parseCsvMatrix } from "../computo-parser";

const header = ["ART.", "Lavori e somministrazioni", "U.M.", "QUANTITA'", "PREZZO", "IMPORTO", ""];
const parse = (rows: string[][]) => parseComputoMatrix([header, ...rows]);
const fixture = parseComputoMatrix(parseCsvMatrix(readFileSync(resolve(__dirname, "fixtures/computo-capitoli-anonimo.csv"), "utf8")));
const voci = fixture.fasi.flatMap((f) => f.voci);

describe("Import capitoli e sottovoci — fixture anonima", () => {
  it("legge 7 fasi, 115 voci e il totale di 212.108,20", () => {
    expect(fixture.fasi).toHaveLength(7);
    expect(voci).toHaveLength(115);
    expect(fixture.totaleCalcolato).toBe(212108.20);
    expect(fixture.fasi.map((f) => f.totaleCalcolato)).toEqual([8800, 34692.53, 131118.28, 0, 28943.39, 0, 8554]);
    expect(fixture.totaleFileCoerente).toBe(true);
    expect(fixture.fasi.every((f) => f.totaleCoerente)).toBe(true);
    expect(voci.some((v) => v.issues.includes("importo_discordante"))).toBe(false);
  });
  it("conserva 26 da quotare e un compreso, primo codice 5.2, tutti a zero", () => {
    expect(voci.filter((v) => v.statoPrezzo === "da_quotare")).toHaveLength(26);
    expect(voci.filter((v) => v.statoPrezzo === "compreso")).toHaveLength(1);
    expect(voci.find((v) => v.codice === "5.2")?.statoPrezzo).toBe("compreso");
    for (const voce of voci.filter((v) => v.statoPrezzo)) {
      expect(voce.prezzoUnitario).toBe(0);
      expect(voce.importoCalcolato).toBe(0);
      expect(voce.issues).not.toContain("prezzo_non_numerico");
      expect(computoTestoConEtichetta(voce, voce.titoloBreve)).toMatch(/^\[(Da quotare|Compreso)\]/);
      expect(computoTestoConEtichetta(voce, voce.descrizione)).toMatch(/^\[(Da quotare|Compreso)\]/);
    }
  });
  it("mantiene i sei codici ripetuti e tutte le voci", () => {
    expect(fixture.codiciRipetuti).toEqual(["3.17", "3.18", "3.25", "3.32", "5.2", "5.11"]);
    for (const code of fixture.codiciRipetuti!) expect(voci.filter((v) => v.codice === code)).toHaveLength(2);
    expect(new Set(voci.map((v) => v.key)).size).toBe(115);
  });
  it("spezza 2.10, 3.38 e 5.3, non importa le madri, conserva 2.8 omogenea", () => {
    for (const [code, count] of [["2.10", 7], ["3.38", 3], ["5.3", 4]] as const) {
      expect(voci.some((v) => v.codice === code)).toBe(false);
      expect(voci.filter((v) => v.codice?.startsWith(`${code}.`))).toHaveLength(count);
    }
    expect(voci.find((v) => v.codice === "2.8")?.dettagli).toHaveLength(2);
  });
  it("non incorpora totali o note nell'ultima voce", () => {
    expect(voci.at(-1)?.descrizione).not.toContain("Testo anonimo 151");
    expect(voci.at(-1)?.importoFile).toBe(54);
    expect(fixture.totaliGeneraliFile).toEqual([{ label: "Totale generale", valore: 212108.20 }]);
  });
});

describe("Regole import Excel/CSV", () => {
  it.each(["Lavori e somministrazioni", "Lavori", "Descrizione dei lavori"])("riconosce %s", (label) => {
    const result = parseComputoMatrix([["Codice", label, "Quantità", "Prezzo"], ["1.1", "Opera", "2", "3"]]);
    expect(result.mapping.descrizione).toBe(1);
    expect(result.totaleCalcolato).toBe(6);
  });
  it("codice intero con misure resta voce, capitolo senza misure diventa fase", () => {
    const result = parse([["1", "Capitolo"], ["1.1", "Opera", "mq", "2", "3", "6"], ["2", "Voce intera", "mq", "1", "4", "4"]]);
    expect(result.fasi).toHaveLength(1);
    expect(result.fasi[0]?.voci.map((v) => v.codice)).toEqual(["1.1", "2"]);
  });
  it.each([
    [["", "Prima", "mq", "2", "3", "6"], ["", "Seconda", "ml", "2", "3", "6"]],
    [["", "Prima", "mq", "2", "3", "6"], ["", "Seconda", "mq", "2", "4", "8"]],
    [["", "Prima", "mq", "2", "", "da quotare"], ["", "Seconda", "mq", "2", "", "da quotare"]],
  ])("spezza sottorighe eterogenee o da quotare %#", (...children) => {
    const result = parse([["2.10", "Madre"], ...children]);
    expect(result.fasi[0]?.voci.map((v) => v.codice)).toEqual(["2.10.1", "2.10.2"]);
    expect(result.fasi[0]?.voci[0]?.descrizione).toBe("Madre\nPrima");
  });
  it("mantiene sottorighe con U.M. e prezzo uguali e somma quantità", () => {
    const voce = parse([["1.1", "Madre"], ["", "Prima", "mq", "2", "3", "6"], ["", "Seconda", "mq", "4", "3", "12"]]).fasi[0]?.voci[0];
    expect(voce?.dettagli).toHaveLength(2);
    expect(voce?.quantita).toBe(6);
    expect(voce?.importoCalcolato).toBe(18);
    expect(voce?.importoFile).toBe(18);
  });
  it("non copia il prezzo di una sottoriga a quella con prezzo mancante", () => {
    const items = parse([["1.1", "Madre"], ["", "Prima", "mq", "2", "3", "6"], ["", "Seconda", "mq", "4", "", ""]]).fasi[0]?.voci;
    expect(items).toHaveLength(2);
    expect(items?.[1]?.prezzoUnitario).toBeNull();
    expect(items?.[1]?.issues).toContain("prezzo_mancante");
  });
  it("un prezzo errato non rende errate tutte le altre sottorighe", () => {
    const items = parse([["1.1", "Madre"], ["", "Prima", "mq", "2", "errore", ""], ["", "Seconda", "ml", "4", "3", "12"]]).fasi[0]?.voci;
    expect(items?.[0]?.issues).toContain("prezzo_non_numerico");
    expect(items?.[1]?.issues).not.toContain("prezzo_non_numerico");
    expect(items?.[1]?.importoCalcolato).toBe(12);
  });
  it.each(["da quotare", "compreso"])("riconosce %s nella colonna prezzo", (marker) => {
    const voce = parse([["1.1", "Opera", "mq", "2", marker, ""]]).fasi[0]?.voci[0];
    expect(voce?.prezzoUnitario).toBe(0);
    expect(voce?.statoPrezzo).toBe(marker.replace(" ", "_"));
    expect(voce?.issues).not.toContain("prezzo_non_numerico");
  });
  it("segnala scarti oltre 0,05 euro ma non quelli uguali alla soglia", () => {
    const result = parse([["1.1", "Opera", "mq", "2", "3", "6,06"], ["1.2", "Opera", "mq", "2", "3", "6,05"]]);
    expect(result.fasi[0]?.voci[0]?.issues).toContain("importo_discordante");
    expect(result.fasi[0]?.voci[1]?.issues).not.toContain("importo_discordante");
    expect(result.fasi[0]?.voci[0]?.importoFile).toBe(6.06);
  });
  it("usa totali isolati solo per la coerenza", () => {
    const result = parse([["1", "Capitolo"], ["1.1", "Opera", "mq", "2", "3", "6"], ["", "", "", "", "", "", "7"], ["", "", "", "", "", "7"], ["", "Nota finale"]]);
    expect(result.fasi[0]?.totaleFile).toBe(7);
    expect(result.fasi[0]?.totaleCoerente).toBe(false);
    expect(result.totaleFileCoerente).toBe(false);
    expect(result.fasi[0]?.voci[0]?.importoFile).toBe(6);
    expect(result.fasi[0]?.voci[0]?.descrizione).toBe("Opera");
  });
  it("riconosce il subtotale in Importo prima del capitolo numerato successivo", () => {
    const result = parse([["1", "Capitolo"], ["1.1", "Opera", "mq", "2", "3", "6"], ["", "", "", "", "", "6"], ["2", "Secondo"], ["2.1", "Altra", "mq", "1", "4", "4"], ["", "", "", "", "", "10"]]);
    expect(result.fasi).toHaveLength(2);
    expect(result.fasi[0]?.totaleFile).toBe(6);
    expect(result.totaleCalcolato).toBe(10);
    expect(result.totaliGeneraliFile[0]?.valore).toBe(10);
  });
});
