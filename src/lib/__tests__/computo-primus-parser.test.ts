import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { matchMacrovoceCatalogo } from "@/lib/computo-parser";
import {
  isScannedPdfPages,
  mergeAiExtractedItems,
  parsePrimusPdfPages,
} from "@/lib/computo-primus-parser";

const PDF_FIXTURE_PATH = resolve(__dirname, "fixtures/COMPUTO_MONOFAMILIARE.pdf");

// Le 24 macrovoci standard del catalogo (seed A1)
const CATALOGO_24 = [
  { id: "m1", descrizione: "Accantieramento", sinonimi: ["allestimento cantiere", "oneri sicurezza", "accantieramento ed opere provvisionali"], archived_at: null },
  { id: "m2", descrizione: "Demolizioni", sinonimi: ["demolizione", "rimozioni"], archived_at: null },
  { id: "m3", descrizione: "Scavi, rinterri, drenaggi e vespai", sinonimi: ["scavi", "rinterri", "drenaggi", "vespai"], archived_at: null },
  { id: "m4", descrizione: "Opere strutturali in c.a. e acciaio", sinonimi: ["opere strutturali", "cemento armato"], archived_at: null },
  { id: "m5", descrizione: "Opere murarie", sinonimi: ["murature", "tramezze"], archived_at: null },
  { id: "m6", descrizione: "Intonaci", sinonimi: ["intonaco", "intonacature"], archived_at: null },
  { id: "m7", descrizione: "Tinteggi e verniciature", sinonimi: ["tinteggi", "pitturazioni"], archived_at: null },
  { id: "m8", descrizione: "Pavimenti e rivestimenti", sinonimi: ["pavimentazioni", "rivestimenti"], archived_at: null },
  { id: "m9", descrizione: "Pacchetti pavimenti (sottofondi, massetti, isolanti)", sinonimi: ["pacchetti pavimenti"], archived_at: null },
  { id: "m10", descrizione: "Soglie e bancali", sinonimi: ["soglie", "bancali"], archived_at: null },
  { id: "m11", descrizione: "Coibentazione", sinonimi: ["coibentazioni", "isolamento termico"], archived_at: null },
  { id: "m12", descrizione: "Opere in cartongesso", sinonimi: ["cartongesso"], archived_at: null },
  { id: "m13", descrizione: "Finitura copertura", sinonimi: ["copertura", "tetto"], archived_at: null },
  { id: "m14", descrizione: "Impermeabilizzazioni", sinonimi: ["impermeabilizzazione", "guaine"], archived_at: null },
  { id: "m15", descrizione: "Lattonerie", sinonimi: ["lattoneria", "grondaie"], archived_at: null },
  { id: "m16", descrizione: "Porte interne", sinonimi: ["porte", "serramenti interni"], archived_at: null },
  { id: "m17", descrizione: "Infissi esterni", sinonimi: ["serramenti esterni", "finestre"], archived_at: null },
  { id: "m18", descrizione: "Opere da fabbro", sinonimi: ["fabbro", "opere in ferro"], archived_at: null },
  { id: "m19", descrizione: "Fognature e utenze", sinonimi: ["fognature", "utenze"], archived_at: null },
  { id: "m20", descrizione: "Assistenza muraria agli impianti", sinonimi: ["assistenze murarie", "assistenza muraria"], archived_at: null },
  { id: "m21", descrizione: "Impianto elettrico", sinonimi: ["impianti elettrici"], archived_at: null },
  { id: "m22", descrizione: "Impianto idraulico/termico", sinonimi: ["impianto idraulico", "impianto termico"], archived_at: null },
  { id: "m23", descrizione: "Sistemazioni esterne", sinonimi: ["opere esterne"], archived_at: null },
  { id: "m24", descrizione: "Scala condominiale", sinonimi: ["scale", "scala"], archived_at: null },
];

async function loadFixturePages(): Promise<string[]> {
  const bytes = new Uint8Array(readFileSync(PDF_FIXTURE_PATH));
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: false });
  return Array.isArray(text) ? text : [String(text ?? "")];
}

describe("parsePrimusPdfPages — COMPUTO_MONOFAMILIARE.pdf (35 pagine)", () => {
  it("legge tutte le 20 categorie nel riepilogo, 19 nel corpo e 86/86 voci senza chiamate AI", async () => {
    const pages = await loadFixturePages();
    expect(pages).toHaveLength(35);

    const out = parsePrimusPdfPages(pages);
    expect(out.isScanned).toBe(false);
    expect(out.ambiguousBlocks).toHaveLength(0);
    expect(out.parserVociCount).toBe(86);
    expect(out.aiVociCount).toBe(0);

    expect(out.result.metadata.progetto).toContain("Ristrutturazione edilizia");
    expect(out.result.metadata.committente).toBe("Corrias Antonio Paolo");
    expect(out.result.metadata.dataRiferimento).toContain("25/09/2026");

    const coerenza = out.result.coerenzaRiepilogo!;
    expect(coerenza.categorieNelRiepilogo).toBe(20);
    expect(coerenza.categorieNelCorpo).toBe(19);
    expect(coerenza.vociTotaliLette).toBe(86);
    expect(coerenza.sommanoRilevati).toBe(86);
    expect(coerenza.numOrdMancanti).toEqual([]);
    expect(coerenza.avvisi).toEqual([]);

    // Cat 20 (Scala condominiale) è nel riepilogo con 0 voci nel corpo
    const cat20 = coerenza.categorie.find((c) => c.catNumber === 20);
    expect(cat20).toMatchObject({ titolo: "Scala condominiale", vociLette: 0, inCorpo: false, inRiepilogo: true });

    // Conteggio voci per categoria nel corpo
    const countsByCat = Object.fromEntries(out.result.fasi.map((f) => [f.catNumber, f.voci.length]));
    expect(countsByCat).toEqual({
      1: 7,
      2: 1,
      3: 3,
      4: 9,
      5: 2,
      6: 4,
      7: 2,
      8: 5,
      9: 2,
      10: 2,
      11: 4,
      12: 3,
      13: 7,
      14: 5,
      15: 11,
      16: 3,
      17: 12,
      18: 3,
      19: 1,
    });
  });

  it("estrae quantità da SOMMANO (incluse multi-pagina, separatore ´ e positivi/negativi) e ignora RIPORTO", async () => {
    const pages = await loadFixturePages();
    const out = parsePrimusPdfPages(pages);
    const allVoci = out.result.fasi.flatMap((f) => f.voci);

    const byNum = (n: number) => allVoci.find((v) => v.numOrd === n)!;

    expect(byNum(1)).toMatchObject({ unitaMisura: "a corpo", quantita: 1, pageNumber: 2, confidence: "alta" });
    expect(byNum(3)).toMatchObject({ unitaMisura: "cadauno", quantita: 18, pageNumber: 2, confidence: "alta" });
    expect(byNum(5)).toMatchObject({ unitaMisura: "cad", quantita: 18, pageNumber: 3, confidence: "alta" });
    // Separatore migliaia PriMus: 1´704,00 e 9´014,00
    expect(byNum(7)).toMatchObject({ unitaMisura: "m2", quantita: 1704, pageNumber: 4 });
    expect(byNum(15)).toMatchObject({ unitaMisura: "kg", quantita: 9014, pageNumber: 7 });
    // Voce 23: Sommano positivi (185,76) + Sommano negativi (-48,30) → SOMMANO m2 137,46
    expect(byNum(23)).toMatchObject({ unitaMisura: "m2", quantita: 137.46, pageNumber: 10 });
    expect(byNum(80)).toMatchObject({ unitaMisura: "mq.", quantita: 19.88, pageNumber: 29 });
    expect(byNum(86)).toMatchObject({ unitaMisura: "a corpo", quantita: 1, pageNumber: 31 });

    // Nessuna descrizione deve contenere RIPORTO o A RIPORTARE
    for (const v of allVoci) {
      expect(v.descrizione).not.toMatch(/\bR\s*I\s*P\s*O\s*R\s*T\s*O\b/);
      expect(v.descrizione).not.toMatch(/\bA\s*R\s*I\s*P\s*O\s*R\s*T\s*A\s*R\s*E\b/);
    }
  });

  it("abbina tutte le 19 categorie del PDF alle macrovoci del catalogo tramite nome/sinonimi", async () => {
    const pages = await loadFixturePages();
    const out = parsePrimusPdfPages(pages);
    const unmatched = out.result.fasi.filter((f) => matchMacrovoceCatalogo(f.titoloPulito, CATALOGO_24) === null);
    expect(unmatched).toHaveLength(0);
  });
});

describe("parsePrimusPdfPages — casi limite, scansioni, prezzi e fallback AI", () => {
  it("rileva PDF scansionati privi di testo digitale senza chiamare l'AI", () => {
    expect(isScannedPdfPages(["", "   \n  ", "pag. 3"])).toBe(true);
    const out = parsePrimusPdfPages(["", "   "]);
    expect(out.isScanned).toBe(true);
    expect(out.ambiguousBlocks).toHaveLength(0);
    expect(out.result.warnings[0]).toContain("scansione");
  });

  it("calcola totali su computo PriMus prezzato e segnala discrepanza col riepilogo", () => {
    const page1 = `PriMus by Guido Cianciulli\nCOMPUTO METRICO\npag. 1\nSassuolo, 01/10/2026\nManutenzione copertura condominio\nCondominio Alfa`;
    const page2 = [
      "Num.Ord. D I M E N S I O N I I M P O R T I",
      "TARIFFA DESIGNAZIONE DEI LAVORI Quantità",
      "par.ug. lung. larg. H/peso unitario TOTALE",
      "R I P O R T O",
      "Demolizioni (Cat 1)",
      "1 Rimozione manto di copertura esistente",
      "01.01.001 comprensiva di calo in basso",
      "10/01/2026",
      "1,00 10,00 10,00 100,00",
      "SOMMANO m2 100,00 25,50 2´550,00",
      "A R I P O R T A R E 2´550,00",
    ].join("\n");
    const page3 = [
      "Riepilogo CATEGORIE",
      "001 Demolizioni 3´000,00",
      "Totale CATEGORIE euro 3´000,00",
    ].join("\n");

    const out = parsePrimusPdfPages([page1, page2, page3]);
    expect(out.isScanned).toBe(false);
    expect(out.result.fasi).toHaveLength(1);
    expect(out.result.fasi[0]?.voci[0]?.importoCalcolato).toBe(2550);
    expect(out.result.fasi[0]?.totaleFile).toBe(3000);
    expect(out.result.fasi[0]?.totaleCoerente).toBe(false);
    expect(out.result.totaleFileCoerente).toBe(false);
    expect(out.result.coerenzaRiepilogo?.avvisi.length).toBeGreaterThan(0);
  });

  it("segnala pagine ambigue senza SOMMANO e integra le voci del fallback AI con confidenza media/bassa", () => {
    const p1 = "COMPUTO METRICO\nProgetto di test per blocco ambiguo con testo sufficiente ad evitare scansione.";
    const p2 = [
      "Num.Ord. D I M E N S I O N I",
      "Opere murarie (Cat 5)",
      "1 Muratura con riga sommano troncata dal PDF originale",
      "01.02.003 descrizione lunga di muratura",
      "20/05/2026",
      "2,00 5,00 3,00 30,00",
    ].join("\n");

    const base = parsePrimusPdfPages([p1, p2]);
    expect(base.ambiguousBlocks.length).toBeGreaterThan(0);

    const merged = mergeAiExtractedItems(base, [
      {
        categoria: "Opere murarie (Cat 5)",
        codice: "1 / 01.02.003",
        descrizione: "Muratura con riga sommano troncata dal PDF originale",
        unita_misura: "m2",
        quantita: 30,
        prezzo_unitario: 40,
        page_number: 2,
        confidence: "media",
      },
    ]);
    expect(merged.aiVociCount).toBe(1);
    const voce = merged.result.fasi[0]?.voci[0]!;
    expect(voce.source).toBe("ai");
    expect(voce.confidence).toBe("media");
    expect(voce.quantita).toBe(30);
    expect(voce.importoCalcolato).toBe(1200);
  });
});