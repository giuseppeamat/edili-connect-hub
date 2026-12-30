import { describe, it, expect } from "vitest";
import { extractText } from "unpdf";
import {
  avvisoPrezzo, cercaPrezziario, copiaPrezziarioVoce, codiceBaseVariante, confrontaPrezziario, daCompletare, formatPrezzo,
  indicizzaPrezziario, prezzoNettoVoce, testiVarianti, titoloBreveVoce, type DatiVocePrezziario,
} from "@/lib/prezziario";
import {
  analizzaPrezziario, datiDaImportare, leggiPrezzo, riconosciColonna, riconosciIntestazioni, type Cella,
} from "@/lib/prezziario-import";
import { generatePreventivoPdf, type PreventivoPdfInput } from "@/lib/preventivi-pdf.server";

// Dati inventati: nessuna voce reale del cliente.
const LUNGA = `Fornitura e posa di intonaco premiscelato ${"a base di calce e cemento, applicato a macchina, ".repeat(120)}compresa la finitura.`;

const FOGLIO: Cella[][] = [
  ["PREZZIARIO INVENTATO 2026", null, null, null, null, null, null],
  [null, null, null, null, null, null, null],
  ["Prezzi IVA esclusa", null, null, null, null, null, null],
  ["Codice", "Descrizione", "U.M.", "Prezzo CCIAA 2026", "Prezzo minimo €", "Prezzo da preventivo", "Prezzo con massimo sconto"],
  ["CAPITOLO A - DEMOLIZIONI", null, null, null, null, null, null],
  ["A.01.010.a", "Demolizione di tramezzi in laterizio, compreso il trasporto a discarica: spessore fino a 8 cm", "mq", 18.5, 12.3456, 16.75, 14.2],
  ["A.01.010.b", "Demolizione di tramezzi in laterizio, compreso il trasporto a discarica: spessore da 8 a 12 cm", "mq", 21, 14, 19.1234, "17,5000"],
  ["A.01.020", "Rimozione di sanitari", "", 30, 20, 28, 24],
  ["A.01.030", "Rimozione di battiscopa", "n.d.", "€ 1.234,5678", 2, 3, null],
  [null, null, null, null, null, null, null],
  ["CAPITOLO B - INTONACI", null, null, null, null, null, null],
  ["B.02.010", LUNGA, "mq", 25, 18, 23, 20],
  ["A.01.020", "Rimozione di sanitari (voce ripetuta)", "cad", 31, 21, 29, 25],
  ["B.02.020", "Rasatura a gesso", "N.D.", 9, "abc", 8, 7],
  ["CAPITOLO C - VUOTO", null, null, null, null, null, null],
];

describe("prezziario: lettura da Excel", () => {
  it("riconosce le intestazioni anche se non sono in prima riga", () => {
    const h = riconosciIntestazioni(FOGLIO);
    expect(h?.riga).toBe(3);
    expect(h?.colonne).toEqual({
      codice: 0, descrizione: 1, unita_misura: 2, prezzo_listino_cciaa: 3,
      prezzo_minimo: 4, prezzo_preventivo: 5, prezzo_massimo_sconto: 6,
    });
    expect(riconosciColonna("Prezzo con MASSIMO sconto (€)")).toBe("prezzo_massimo_sconto");
    expect(riconosciColonna("Unità di misura")).toBe("unita_misura");
    expect(riconosciColonna("Note")).toBeNull();
  });

  it("le righe con la sola prima cella sono capitoli, con il numero di voci", () => {
    const a = analizzaPrezziario(FOGLIO);
    expect(a.capitoli).toEqual([
      { titolo: "CAPITOLO A - DEMOLIZIONI", voci: 4 },
      { titolo: "CAPITOLO B - INTONACI", voci: 3 },
      { titolo: "CAPITOLO C - VUOTO", voci: 0 },
    ]);
    expect(a.voci).toHaveLength(7);
    expect(a.voci[0]?.capitolo).toBe("CAPITOLO A - DEMOLIZIONI");
    expect(a.voci[4]?.capitolo).toBe("CAPITOLO B - INTONACI");
    expect(a.pronta).toBe(true);
  });

  it("unità mancanti o n.d.: importate lo stesso, segnalate da completare", () => {
    const a = analizzaPrezziario(FOGLIO);
    expect(a.senzaUm).toBe(1);
    expect(a.umNd).toBe(2);
    const sanitari = a.voci.find((v) => v.riga === 8);
    expect(sanitari).toMatchObject({ unita_misura: null, daCompletare: true, umMancante: true });
    expect(a.voci.find((v) => v.riga === 9)).toMatchObject({ unita_misura: null, daCompletare: true, umNd: true });
    expect(daCompletare({ unita_misura: "mq" })).toBe(false);
    expect(daCompletare({ unita_misura: "n.d." })).toBe(true);
  });

  it("prezzi fino a 4 decimali, numeri e testo all'italiana", () => {
    const a = analizzaPrezziario(FOGLIO);
    expect(a.voci[0]).toMatchObject({ prezzo_listino_cciaa: 18.5, prezzo_minimo: 12.3456, prezzo_preventivo: 16.75 });
    expect(a.voci[1]?.prezzo_preventivo).toBe(19.1234);
    expect(a.voci[1]?.prezzo_massimo_sconto).toBe(17.5);
    expect(a.voci[3]?.prezzo_listino_cciaa).toBe(1234.5678);
    expect(leggiPrezzo(12.345678)).toEqual({ valore: 12.3457, valido: true });
    expect(leggiPrezzo("-5")).toEqual({ valore: null, valido: false });
    expect(formatPrezzo(12.3456)).toContain("12,3456");
    expect(formatPrezzo(16.75)).toContain("16,75");
  });

  it("segnala codici doppi e prezzi mancanti o non validi senza scartare le voci", () => {
    const a = analizzaPrezziario(FOGLIO);
    expect(a.codiciDoppi).toEqual([{ codice: "A.01.020", righe: [8, 13] }]);
    expect(a.vociConPrezziMancanti).toBe(2);
    expect(a.voci[3]?.prezziMancanti).toEqual(["prezzo_massimo_sconto"]);
    expect(a.vociConPrezziNonValidi).toBe(1);
    expect(a.voci[6]).toMatchObject({ prezzo_minimo: null, prezziNonValidi: ["prezzo_minimo"] });
  });

  it("descrizioni lunghe oltre 5.000 caratteri non vengono tagliate", () => {
    expect(LUNGA.length).toBeGreaterThan(5000);
    const a = analizzaPrezziario(FOGLIO);
    expect(a.voci[4]?.descrizione).toBe(LUNGA);
    expect(a.descrizionePiuLunga).toBe(LUNGA.length);
    expect(datiDaImportare(a.voci)[4]?.descrizione).toHaveLength(LUNGA.length);
  });

  it("colonna non riconosciuta: si sceglie a mano", () => {
    const foglio = FOGLIO.map((r) => [...r]);
    foglio[3] = ["Rif.", "Descrizione", "U.M.", "CCIAA", "Minimo", "Da preventivo", "Massimo sconto"];
    const senza = analizzaPrezziario(foglio);
    expect(senza.rigaIntestazioni).toBe(3);
    expect(senza.colonneMancanti).toContain("codice");
    expect(senza.pronta).toBe(false);
    const conScelta = analizzaPrezziario(foglio, { colonne: { codice: 0 } });
    expect(conScelta.colonneMancanti).toEqual([]);
    expect(conScelta.voci).toHaveLength(7);
  });

  it("senza intestazioni riconoscibili non importa nulla", () => {
    const a = analizzaPrezziario([["a", "b"], ["c", "d"]]);
    expect(a.rigaIntestazioni).toBeNull();
    expect(a.pronta).toBe(false);
  });
});

const voce = (p: Partial<DatiVocePrezziario> & { codice: string }): DatiVocePrezziario & { id: string } => ({
  id: p.codice, capitolo: "Cap", descrizione: `Voce ${p.codice}`, unita_misura: "mq",
  prezzo_listino_cciaa: 10, prezzo_minimo: 6, prezzo_preventivo: 9, prezzo_massimo_sconto: 7, ...p,
});

describe("prezziario: nuovo import, confronto per codice", () => {
  const attuali = [voce({ codice: "A.1" }), voce({ codice: "A.2" }), voce({ codice: "A.3" }), voce({ codice: "X.9" })];

  it("mostra voci nuove, modificate (prezzo vecchio e nuovo) e non più presenti", () => {
    const file = [
      voce({ codice: "a.1", descrizione: "Voce A.1" }),
      voce({ codice: "A.2", prezzo_preventivo: 9.5555, prezzo_minimo: 6.5 }),
      voce({ codice: "A.3", descrizione: "Voce A.3 aggiornata" }),
      voce({ codice: "N.1" }),
    ];
    const c = confrontaPrezziario(attuali, file);
    expect(c.nuove.map((v) => v.codice)).toEqual(["N.1"]);
    expect(c.invariate).toBe(0);
    expect(c.modificate.map((m) => m.campi)).toEqual([
      ["codice"], ["prezzo_minimo", "prezzo_preventivo"], ["descrizione"],
    ]);
    const prezzo = c.modificate[1];
    expect(prezzo?.attuale.prezzo_preventivo).toBe(9);
    expect(prezzo?.nuova.prezzo_preventivo).toBe(9.5555);
    expect(c.assenti.map((v) => v.codice)).toEqual(["X.9"]);
  });

  it("stesso file: nessuna differenza; differenze oltre il quarto decimale ignorate", () => {
    const c = confrontaPrezziario(attuali, attuali.map((v) => ({ ...v, prezzo_minimo: 6.00001 })));
    expect(c).toMatchObject({ invariate: 4, nuove: [], modificate: [], assenti: [] });
  });

  it("codici doppi: abbinati nell'ordine di comparsa, senza perderne", () => {
    const doppi = [voce({ codice: "D.1", descrizione: "prima" }), voce({ codice: "D.1", descrizione: "seconda" })];
    const c = confrontaPrezziario(doppi, [doppi[0]!, doppi[1]!, voce({ codice: "D.1", descrizione: "terza" })]);
    expect(c.invariate).toBe(2);
    expect(c.nuove.map((v) => v.descrizione)).toEqual(["terza"]);
    expect(confrontaPrezziario(doppi, [doppi[0]!]).assenti.map((v) => v.descrizione)).toEqual(["seconda"]);
  });
});

describe("prezziario: varianti e ricerca", () => {
  const voci = [
    { id: "1", codice: "A.01.010.a", capitolo: "Demolizioni", descrizione: "Demolizione di tramezzi in laterizio, compreso il trasporto a discarica: spessore fino a 8 cm" },
    { id: "2", codice: "A.01.010.b", capitolo: "Demolizioni", descrizione: "Demolizione di tramezzi in laterizio, compreso il trasporto a discarica: spessore da 8 a 12 cm" },
    { id: "3", codice: "A.01.020", capitolo: "Demolizioni", descrizione: "Rimozione di sanitari" },
    { id: "4", codice: "B.02.010", capitolo: "Intonaci", descrizione: "Intonaco civile per interni a più strati, tirato a frattazzo fine" },
  ];

  it("riconosce le varianti dal codice con lettera finale", () => {
    expect(codiceBaseVariante("A.01.010.a")).toBe("A.01.010");
    expect(codiceBaseVariante("A.01.010 B")).toBe("A.01.010");
    expect(codiceBaseVariante("A.01.020")).toBeNull();
    expect(codiceBaseVariante("ABC")).toBeNull();
  });

  it("mette in evidenza la parte finale che distingue la variante", () => {
    const t = testiVarianti(voci);
    expect(t.get("1")).toEqual({
      inizio: "Demolizione di tramezzi in laterizio, compreso il trasporto a discarica: spessore",
      distintiva: "fino a 8 cm",
    });
    expect(t.get("2")?.distintiva).toBe("da 8 a 12 cm");
    expect(t.get("3")).toEqual({ inizio: "Rimozione di sanitari", distintiva: null });
  });

  it("il titolo breve comprende la parte distintiva; assente se uguale alla descrizione", () => {
    const t = testiVarianti(voci);
    expect(titoloBreveVoce(voci[1]!.descrizione, t.get("2"))).toBe(
      "Demolizione di tramezzi in laterizio, compreso il trasporto a discarica: spessore — da 8 a 12 cm",
    );
    expect(titoloBreveVoce(voci[2]!.descrizione, t.get("3"))).toBeNull();
    const lungo = titoloBreveVoce(LUNGA, { inizio: LUNGA.slice(0, 100), distintiva: null });
    expect(lungo!.length).toBeLessThanOrEqual(160);
    expect(lungo!.endsWith("…")).toBe(true);
  });

  it("cerca per codice e descrizione: più parole in qualsiasi ordine, senza accenti e maiuscole", () => {
    const idx = indicizzaPrezziario(voci);
    expect(cercaPrezziario(idx, "LATERIZIO demolizione").map((v) => v.id)).toEqual(["1", "2"]);
    expect(cercaPrezziario(idx, "piu strati").map((v) => v.id)).toEqual(["4"]);
    expect(cercaPrezziario(idx, "a.01.010.b").map((v) => v.id)).toEqual(["2"]);
    expect(cercaPrezziario(idx, "12 cm tramezzi").map((v) => v.id)).toEqual(["2"]);
    expect(cercaPrezziario(idx, "", "Intonaci").map((v) => v.id)).toEqual(["4"]);
    expect(cercaPrezziario(idx, "demolizione", "Intonaci")).toEqual([]);
    expect(cercaPrezziario(idx, "zzz")).toEqual([]);
  });

  it("resta veloce con 550 voci dalle descrizioni lunghe", () => {
    const tante = Array.from({ length: 550 }, (_, i) => ({
      id: String(i), codice: `Z.${i}`, capitolo: "Cap", descrizione: `${LUNGA} variante ${i}`,
    }));
    const idx = indicizzaPrezziario(tante);
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) cercaPrezziario(idx, "premiscelato variante 549 calce");
    expect((performance.now() - t0) / 20).toBeLessThan(50);
    expect(cercaPrezziario(idx, "premiscelato variante 549")).toHaveLength(1);
  });
});

describe("prezziario: avvisi sul prezzo netto dopo lo sconto della voce", () => {
  const prezzi = { prezzo_minimo: 12.5, prezzo_massimo_sconto: 14 };

  it("nessun avviso se il netto è sopra il massimo sconto", () => {
    expect(avvisoPrezzo(16.75, 0, prezzi)).toBeNull();
    expect(avvisoPrezzo(14, 0, prezzi)).toBeNull();
  });

  it("sotto il massimo sconto per effetto dello sconto di riga", () => {
    expect(prezzoNettoVoce(16.75, 20)).toBe(13.4);
    const a = avvisoPrezzo(16.75, 20, prezzi);
    expect(a?.livello).toBe("massimo_sconto");
    expect(a?.testo).toBe(`Sotto il massimo sconto (${formatPrezzo(14)})`);
  });

  it("sotto il prezzo minimo ha la precedenza", () => {
    const a = avvisoPrezzo(16.75, 30, prezzi);
    expect(a?.livello).toBe("minimo");
    expect(a?.testo).toBe(`Sotto il prezzo minimo (${formatPrezzo(12.5)})`);
  });

  it("senza prezzi del prezziario (voce non collegata o utente senza dati economici) non avvisa", () => {
    expect(avvisoPrezzo(1, 0, null)).toBeNull();
    expect(avvisoPrezzo(1, 0, { prezzo_minimo: null, prezzo_massimo_sconto: null })).toBeNull();
  });
});

it("il PDF cliente non contiene prezzi interni né avvisi del prezziario", async () => {
  const input: PreventivoPdfInput = {
    preventivo: { numero: "TEST", versione: 1, titolo: "Lavori", oggetto: "Lavori", data_preventivo: "2026-12-29", data_validita: null,
      stato: "bozza", is_current_version: true, sconto_globale_pct: 0, maggiorazione_globale_pct: 0, spese_accessorie: 0,
      iva_default_pct: 22, totale_ricavo: 26.8, totale_iva: 5.9, totale: 32.7, condizioni_pagamento: null, tempi_esecuzione: null,
      esclusioni: null, garanzie: null, condizioni_generali: null, note: null },
    organizzazione: { nome: "Impresa test" }, cliente: null,
    categorie: [{ id: "c", titolo: "Demolizioni", descrizione: null, posizione: 0, subtotale_ricavo: 26.8,
      voci: [{ ordine: 0, descrizione: "Demolizione di tramezzi", unita_misura: "mq", quantita: 2, prezzo_unitario: 16.75,
        sconto_pct: 20, maggiorazione_pct: 0, importo_netto: 26.8, iva_pct: 22 }] }],
  };
  // Dati interni forniti apposta: il PDF deve ignorarli.
  Object.assign(input.categorie[0]!.voci[0]!, {
    prezziario_snapshot_id: "11111111-1111-4111-8111-111111111111",
    prezzo_listino_cciaa: 18.5731, prezzo_minimo: 12.3456, prezzo_massimo_sconto: 14.2987,
    avviso_prezzo: "Sotto il massimo sconto (€ 14,2987)",
  });
  const { text } = await extractText(await generatePreventivoPdf(input), { mergePages: true });
  expect(text).toContain("Demolizione di tramezzi");
  expect(text).not.toMatch(/18,57|12,34|14,29|massimo sconto|prezzo minimo|CCIAA|listino|prezziario|11111111/i);
});

describe("prezziario: copia delle voci nei preventivi", () => {
  it("duplicazione: conserva collegamento ai quattro prezzi originali e titolo distintivo", () => {
    const originale = { prezziario_snapshot_id: "copiaprezzi-originale", titolo_breve: "Demolizione — spessore da 8 a 12 cm" };
    expect(copiaPrezziarioVoce(originale)).toEqual(originale);
  });
  it("una voce vecchia non riceve collegamenti o prezzi dal listino", () => {
    expect(copiaPrezziarioVoce({})).toEqual({ prezziario_snapshot_id: null, titolo_breve: null });
  });
});
