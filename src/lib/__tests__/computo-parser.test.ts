import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as XLSX from "xlsx";
import {
  buildTitoloBreve,
  matchMacrovoceCatalogo,
  parseComputoMatrix,
  parseCsvMatrix,
  parseItalianNumber,
} from "@/lib/computo-parser";

const FIXTURE_PATH = resolve(__dirname, "fixtures/computo-esempio-cliente.csv");
const FIXTURE_CSV = readFileSync(FIXTURE_PATH, "utf-8");

// Subset rappresentativo del catalogo reale (24 macrovoci seedate in A1)
const SEED_MACROVOCI = [
  {
    id: "m-acc",
    descrizione: "Accantieramento",
    sinonimi: ["allestimento cantiere", "oneri sicurezza", "accantieramento ed opere provvisionali", "opere provvisionali"],
    archived_at: null,
  },
  {
    id: "m-mur",
    descrizione: "Opere murarie",
    sinonimi: ["murature", "nuove opere", "pareti esterne", "tramezze", "tramezzature", "pareti e finiture verticali"],
    archived_at: null,
  },
  {
    id: "m-pac",
    descrizione: "Pacchetti pavimenti (sottofondi, massetti, isolanti)",
    sinonimi: ["pacchetti pavimenti", "sottofondi", "massetti", "caldana", "caldane", "isolanti sotto pavimento"],
    archived_at: null,
  },
  {
    id: "m-pav",
    descrizione: "Pavimenti e rivestimenti",
    sinonimi: ["pavimentazioni", "rivestimenti", "piastrelle", "ceramiche"],
    archived_at: null,
  },
  {
    id: "m-por",
    descrizione: "Porte interne",
    sinonimi: ["porte", "serramenti interni", "bussole"],
    archived_at: null,
  },
  {
    id: "m-car",
    descrizione: "Opere in cartongesso",
    sinonimi: ["cartongesso", "controsoffitti", "contropareti in cartongesso", "pareti in cartongesso"],
    archived_at: null,
  },
  {
    id: "m-ass",
    descrizione: "Assistenza muraria agli impianti",
    sinonimi: ["assistenze murarie", "assistenza muraria", "tracce impianti"],
    archived_at: null,
  },
  {
    id: "m-est",
    descrizione: "Sistemazioni esterne",
    sinonimi: ["opere esterne", "pavimentazioni esterne", "recinzioni"],
    archived_at: null,
  },
];

describe("parseItalianNumber", () => {
  it("parsifica correttamente numeri italiani, valute, zeri contabili e celle vuote", () => {
    expect(parseItalianNumber("1.234,56")).toEqual({ value: 1234.56, invalid: false, isAccountingZero: false });
    expect(parseItalianNumber("€ 1.234,56")).toEqual({ value: 1234.56, invalid: false, isAccountingZero: false });
    expect(parseItalianNumber("25,08")).toEqual({ value: 25.08, invalid: false, isAccountingZero: false });
    expect(parseItalianNumber("425")).toEqual({ value: 425, invalid: false, isAccountingZero: false });
    expect(parseItalianNumber("€  -   ")).toEqual({ value: 0, invalid: false, isAccountingZero: true });
    expect(parseItalianNumber("  -   € ")).toEqual({ value: 0, invalid: false, isAccountingZero: true });
    expect(parseItalianNumber("")).toEqual({ value: null, invalid: false, isAccountingZero: false });
    expect(parseItalianNumber("non-numero")).toEqual({ value: null, invalid: true, isAccountingZero: false });
  });
});

describe("parseComputoMatrix — computo-esempio-cliente.csv", () => {
  const matrix = parseCsvMatrix(FIXTURE_CSV);
  const result = parseComputoMatrix(matrix);

  it("estrae i metadati di testata (progetto, committente, data)", () => {
    expect(result.metadata.progetto).toContain("INTERVENTO DI COMPLETAMENTO FABBRICATO RESIDENZIALE");
    expect(result.metadata.committente).toBe("BUFFAGNI ANDREA");
    expect(result.metadata.dataRiferimento).toContain("21 Ottobre 2026");
  });

  it("riconosce automaticamente intestazione colonne e tutte le 8 fasi (FASE 00–07) con 42 voci", () => {
    expect(result.mapping.codice).toBe(0);
    expect(result.mapping.descrizione).toBe(1);
    expect(result.mapping.misure).toBe(2);
    expect(result.mapping.unita_misura).toBe(3);
    expect(result.mapping.quantita).toBe(4);
    expect(result.mapping.prezzo).toBe(5);
    expect(result.mapping.importo).toBe(6);
    expect(result.mapping.totale).toBe(7);

    expect(result.fasi).toHaveLength(8);
    expect(result.fasi.map((f) => f.codiceFase)).toEqual([
      "FASE 00",
      "FASE 01",
      "FASE 02",
      "FASE 03",
      "FASE 04",
      "FASE 05",
      "FASE 06",
      "FASE 07",
    ]);

    const countsPerFase = result.fasi.map((f) => f.voci.length);
    expect(countsPerFase).toEqual([1, 5, 8, 5, 4, 4, 1, 14]);
    const totalVoci = countsPerFase.reduce((a, b) => a + b, 0);
    expect(totalVoci).toBe(42);

    // Verifica che NB01/NB02/NB03 e le righe finali non siano importate come voci
    const allCodes = result.fasi.flatMap((f) => f.voci.map((v) => v.codice));
    expect(allCodes).not.toContain("NB01");
    expect(allCodes).not.toContain("NB02");
    expect(allCodes).not.toContain("NB03");
  });

  it("associa correttamente le righe di dettaglio (Pareti esterne / Tramezze) alle voci 004 e 005 e somma le quantità", () => {
    const fase01 = result.fasi[1]!;
    const voce004 = fase01.voci.find((v) => v.codice === "004")!;
    const voce005 = fase01.voci.find((v) => v.codice === "005")!;

    expect(voce004.dettagli).toHaveLength(2);
    expect(voce004.dettagli[0]).toMatchObject({
      descrizione: "Pareti esterne e murature di spessore 30 cm",
      misura: "424,56",
      unita_misura: "mq.",
      quantita: 425,
    });
    expect(voce004.dettagli[1]).toMatchObject({
      descrizione: "Tramezze",
      misura: "547,50",
      unita_misura: "mq.",
      quantita: 548,
    });
    expect(voce004.quantita).toBe(973);
    expect(voce004.unitaMisura).toBe("mq.");

    expect(voce005.dettagli).toHaveLength(2);
    expect(voce005.dettagli[0]?.descrizione).toBe("Pareti esterne e murature di spessore 30 cm");
    expect(voce005.dettagli[1]?.descrizione).toBe("Tramezze");
    expect(voce005.quantita).toBe(973);

    // Totale righe dettaglio con descrizione nell'intero computo
    const totalDettagli = result.fasi.flatMap((f) => f.voci).reduce((acc, v) => acc + v.dettagli.length, 0);
    expect(totalDettagli).toBe(18);
  });

  it("conserva descrizioni multilinea e genera un titolo breve", () => {
    const voce00 = result.fasi[0]!.voci[0]!;
    expect(voce00.codice).toBe("00");
    expect(voce00.descrizione).toContain("cartello di cantiere");
    expect(voce00.descrizione).toContain("derivazione dell'acqua");
    expect(voce00.titoloBreve.length).toBeLessThanOrEqual(110);
    expect(voce00.quantita).toBe(1);
    expect(voce00.unitaMisura).toBe("a corpo");

    // Voce 023 FASE 06: unisce la riga di continuazione nella descrizione e mantiene 0 dettagli
    const voceAss = result.fasi[6]!.voci[0]!;
    expect(voceAss.codice).toBe("023");
    expect(voceAss.descrizione).toContain("Sarà inoltre compreso ogni altro onere");
    expect(voceAss.dettagli).toHaveLength(0);
    expect(voceAss.quantita).toBe(1);
    expect(voceAss.unitaMisura).toBe("a corpo");
  });

  it("verifica i totali contro le righe TOTALE del file e segnala prezzi mancanti", () => {
    expect(result.totaleCalcolato).toBe(0);
    expect(result.totaleFileCoerente).toBe(true);
    expect(result.totaliGeneraliFile).toHaveLength(2);
    for (const f of result.fasi) {
      expect(f.totaleFile).toBe(0);
      expect(f.totaleCoerente).toBe(true);
    }
    // Tutte le voci del file d'esempio hanno prezzo vuoto → issue prezzo_mancante
    expect(result.fasi[0]!.voci[0]!.issues).toContain("prezzo_mancante");
    expect(result.fasi[0]!.voci[0]!.issues).not.toContain("quantita_non_numerica");
  });

  it("abbina le 8 fasi del computo al catalogo tramite descrizione normalizzata e sinonimi", () => {
    const mapped = result.fasi.map((f) => matchMacrovoceCatalogo(f.titoloPulito, SEED_MACROVOCI)?.macrovoceId ?? null);
    expect(mapped).toEqual(["m-acc", "m-mur", "m-pac", "m-pav", "m-por", "m-car", "m-ass", "m-est"]);

    // Fase sconosciuta resta da assegnare (null)
    expect(matchMacrovoceCatalogo("OPERE SPECIALI NON CATALOGATE XYZ", SEED_MACROVOCI)).toBeNull();
  });
});

describe("parseComputoMatrix — totali con prezzi italiani, anomalie e formato Excel", () => {
  it("calcola importi italiani, rileva discrepanze rispetto al TOTALE del file e anomalie riga", () => {
    const csv = [
      "COD.;DESCRIZIONE;MISURE;U.M.;QUANTITA';PREZZO;IMPORTO;TOTALE",
      "FASE 01 - DEMOLIZIONI;;;;;;;",
      "001;Demolizione tramezzi;100,00;mq;100,00;€ 12,50;€ 1.250,00;",
      "002;Voce con quantità errata;;mq;abc;10,00;;",
      "FASE 1;TOTALE DEMOLIZIONI;;;;;;€ 1.500,00",
    ].join("\n");

    const res = parseComputoMatrix(parseCsvMatrix(csv));
    expect(res.fasi).toHaveLength(1);
    const f = res.fasi[0]!;
    expect(f.voci[0]?.importoCalcolato).toBe(1250);
    expect(f.totaleCalcolato).toBe(1250);
    expect(f.totaleFile).toBe(1500);
    expect(f.totaleCoerente).toBe(false);
    expect(f.voci[1]?.issues).toContain("quantita_non_numerica");
  });

  it("parsifica un foglio .xlsx tramite SheetJS senza perdita di struttura", () => {
    const aoa = [
      ["COD.", "DESCRIZIONE", "MISURE", "U.M.", "QUANTITA'", "PREZZO", "IMPORTO"],
      ["FASE 00 - ACCANTIERAMENTO ED OPERE PROVVISIONALI"],
      ["01", "Allestimento cantiere", "1,00", "a corpo", "1,00", "1.200,50", "1.200,50"],
      ["FASE 0", "TOTALE ACCANTIERAMENTO", "", "", "", "", "1.200,50"],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Computo");
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" });
    const readWb = XLSX.read(buf, { type: "array", raw: false });
    const sheet = readWb.Sheets["Computo"]!;
    const rows = XLSX.utils
      .sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: "" })
      .map((r) => r.map((c) => (c == null ? "" : String(c))));

    const res = parseComputoMatrix(rows);
    expect(res.fasi).toHaveLength(1);
    expect(res.fasi[0]?.voci[0]?.importoCalcolato).toBe(1200.5);
    expect(res.fasi[0]?.totaleCoerente).toBe(true);
    expect(buildTitoloBreve("Test breve")).toBe("Test breve");
  });
});