import { describe, it, expect } from "vitest";
import {
  canManageCatalogo,
  canSeeCatalogoCosti,
  filterCatalogo,
  normalizeCatalogoText,
  parseSinonimiInput,
  resolveCategoriaPerMacrovoce,
  type CatalogoMacrovoce,
} from "@/lib/catalogo";

describe("normalizzazione descrizioni e sinonimi del catalogo", () => {
  it("normalizza spazi multipli, maiuscole e bordi", () => {
    expect(normalizeCatalogoText("  Opere   Murarie \t ")).toBe("opere murarie");
    expect(normalizeCatalogoText("IMPIANTO IDRAULICO/TERMICO")).toBe("impianto idraulico/termico");
    expect(normalizeCatalogoText(null)).toBe("");
  });

  it("pulisce e deduplica i sinonimi in modo case-insensitive", () => {
    expect(
      parseSinonimiInput("Murature, nuove  opere; MURATURE\n Tramezze , , nuove opere"),
    ).toEqual(["Murature", "nuove opere", "Tramezze"]);
  });

  it("filtra macrovoci e sottovoci anche per sinonimi", () => {
    const macrovoci: CatalogoMacrovoce[] = [
      {
        id: "m1",
        codice: "02",
        descrizione: "Demolizioni",
        ordine: 20,
        sinonimi: ["rimozioni", "smontaggi"],
        archived_at: null,
        updated_at: "2026-12-05T00:00:00Z",
        sottovoci: [
          {
            id: "s1",
            macrovoce_id: "m1",
            codice: null,
            descrizione: "Rimozione sanitari",
            ordine: 10,
            unita_misura: "cad",
            prezzo_riferimento: null,
            costo_riferimento: null,
            ore_per_unita: null,
            sinonimi: ["bagno"],
            archived_at: null,
            updated_at: "2026-12-05T00:00:00Z",
          },
        ],
      },
      {
        id: "m2",
        codice: "05",
        descrizione: "Opere murarie",
        ordine: 50,
        sinonimi: ["tramezze", "nuove opere"],
        archived_at: null,
        updated_at: "2026-12-05T00:00:00Z",
        sottovoci: [],
      },
    ];

    expect(filterCatalogo(macrovoci, "TRAMEZZE").map((m) => m.id)).toEqual(["m2"]);
    expect(filterCatalogo(macrovoci, "bagno")[0]?.sottovoci.map((s) => s.id)).toEqual(["s1"]);
  });
});

describe("regola riuso categoria in Aggiungi da catalogo", () => {
  it("riusa la categoria esistente se già collegata alla stessa macrovoce di catalogo", () => {
    const res = resolveCategoriaPerMacrovoce(
      [
        { id: "cat-1", titolo: "Opere murarie", catalogo_macrovoce_id: "macro-5" },
        { id: "cat-2", titolo: "Demolizioni manuali", catalogo_macrovoce_id: null },
      ],
      { id: "macro-5", descrizione: "Opere murarie" },
    );
    expect(res).toEqual({ action: "reuse", categoriaId: "cat-1", titolo: "Opere murarie" });
  });

  it("crea una nuova categoria quando non esiste una categoria collegata alla macrovoce", () => {
    const res = resolveCategoriaPerMacrovoce(
      [{ id: "cat-2", titolo: "Demolizioni", catalogo_macrovoce_id: null }],
      { id: "macro-2", descrizione: "Demolizioni" },
    );
    expect(res).toEqual({ action: "create", titolo: "Demolizioni" });
  });
});

describe("permessi catalogo lavorazioni", () => {
  it("capocantiere e operaio non modificano il catalogo e non vedono prezzi/costi di riferimento", () => {
    expect(canManageCatalogo(["capocantiere"])).toBe(false);
    expect(canSeeCatalogoCosti(["capocantiere"])).toBe(false);
    expect(canManageCatalogo(["operaio"])).toBe(false);
    expect(canSeeCatalogoCosti(["operaio"])).toBe(false);
  });

  it("ufficio_tecnico modifica il catalogo ma non vede prezzi/costi di riferimento", () => {
    expect(canManageCatalogo(["ufficio_tecnico"])).toBe(true);
    expect(canSeeCatalogoCosti(["ufficio_tecnico"])).toBe(false);
  });

  it("proprietario, amministratore e amministrazione modificano il catalogo e vedono prezzi/costi", () => {
    for (const role of ["proprietario", "amministratore", "amministrazione"] as const) {
      expect(canManageCatalogo([role])).toBe(true);
      expect(canSeeCatalogoCosti([role])).toBe(true);
    }
  });
});