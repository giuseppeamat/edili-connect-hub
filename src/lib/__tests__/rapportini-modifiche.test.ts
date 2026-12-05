import { describe, it, expect } from "vitest";
import { canEditRapportinoByState, type RapportinoRow, type PermCtx } from "@/lib/rapportini.permissions";
import { formatDiffModifica, formatUltimaModifica, type SnapshotOperativo } from "@/lib/rapportini-modifiche";

const baseRap = (overrides: Partial<RapportinoRow> = {}): RapportinoRow => ({
  id: "rap-1",
  stato: "bozza",
  user_id: "u-autore",
  created_by: "u-autore",
  cantiere_id: "cant-1",
  archived_at: null,
  commessa: { stato: "in_corso", closed_at: null, archived_at: null },
  ...overrides,
});

const ctx = (overrides: Partial<PermCtx> = {}): PermCtx => ({
  userId: "u-altro",
  roles: ["operaio"],
  canAccessCommessa: true,
  ...overrides,
});

describe("permessi modifica rapportini (Blocco F1)", () => {
  it("proprietario può modificare anche un rapportino approvato", () => {
    expect(canEditRapportinoByState(baseRap({ stato: "approvato" }), ctx({ roles: ["proprietario"] }))).toBe(true);
    expect(canEditRapportinoByState(baseRap({ stato: "inviato" }), ctx({ roles: ["proprietario"] }))).toBe(true);
    expect(canEditRapportinoByState(baseRap({ stato: "respinto" }), ctx({ roles: ["proprietario"] }))).toBe(true);
  });

  it("amministratore, amministrazione e responsabile commessa possono modificare un approvato", () => {
    expect(canEditRapportinoByState(baseRap({ stato: "approvato" }), ctx({ roles: ["amministratore"] }))).toBe(true);
    expect(canEditRapportinoByState(baseRap({ stato: "approvato" }), ctx({ roles: ["amministrazione"] }))).toBe(true);
    expect(
      canEditRapportinoByState(
        baseRap({ stato: "approvato" }),
        ctx({ roles: ["responsabile_commessa"], canAccessCommessa: true }),
      ),
    ).toBe(true);
    expect(
      canEditRapportinoByState(
        baseRap({ stato: "approvato" }),
        ctx({ roles: ["responsabile_commessa"], canAccessCommessa: false }),
      ),
    ).toBe(false);
  });

  it("capocantiere può modificare i propri solo prima dell'approvazione, mai dopo", () => {
    const capoOwn = ctx({ userId: "u-autore", roles: ["capocantiere"] });
    const capoAltro = ctx({ userId: "u-altro", roles: ["capocantiere"] });
    expect(canEditRapportinoByState(baseRap({ stato: "bozza" }), capoOwn)).toBe(true);
    expect(canEditRapportinoByState(baseRap({ stato: "inviato" }), capoOwn)).toBe(true);
    expect(canEditRapportinoByState(baseRap({ stato: "respinto" }), capoOwn)).toBe(true);
    expect(canEditRapportinoByState(baseRap({ stato: "approvato" }), capoOwn)).toBe(false);
    expect(canEditRapportinoByState(baseRap({ stato: "bozza" }), capoAltro)).toBe(false);
  });

  it("operaio mantiene le regole attuali (solo proprio in bozza)", () => {
    const opOwn = ctx({ userId: "u-autore", roles: ["operaio"] });
    expect(canEditRapportinoByState(baseRap({ stato: "bozza" }), opOwn)).toBe(true);
    expect(canEditRapportinoByState(baseRap({ stato: "inviato" }), opOwn)).toBe(false);
    expect(canEditRapportinoByState(baseRap({ stato: "approvato" }), opOwn)).toBe(false);
  });

  it("bloccato su rapportino annullato o archiviato anche per il proprietario", () => {
    const prop = ctx({ roles: ["proprietario"] });
    expect(canEditRapportinoByState(baseRap({ stato: "annullato" }), prop)).toBe(false);
    expect(canEditRapportinoByState(baseRap({ stato: "approvato", archived_at: "2026-12-01T10:00:00Z" }), prop)).toBe(
      false,
    );
  });

  it("bloccato su commessa chiusa, completata, annullata o archiviata", () => {
    const prop = ctx({ roles: ["proprietario"] });
    expect(
      canEditRapportinoByState(
        baseRap({ stato: "approvato", commessa: { stato: "in_corso", closed_at: "2026-11-30T10:00:00Z" } }),
        prop,
      ),
    ).toBe(false);
    expect(
      canEditRapportinoByState(baseRap({ stato: "bozza", commessa: { stato: "completata" } }), prop),
    ).toBe(false);
    expect(
      canEditRapportinoByState(baseRap({ stato: "bozza", commessa: { stato: "annullata" } }), prop),
    ).toBe(false);
    expect(
      canEditRapportinoByState(
        baseRap({ stato: "bozza", commessa: { stato: "in_corso", archived_at: "2026-11-30T10:00:00Z" } }),
        prop,
      ),
    ).toBe(false);
  });
});

describe("formato confronto prima/dopo storico modifiche", () => {
  const snapBase: SnapshotOperativo = {
    data: "2026-12-03",
    commessa_id: "c1",
    commessa_label: "COM-01 — Ristrutturazione",
    cantiere_id: "k1",
    cantiere_label: "CAN-01 — Nord",
    fase_id: "f1",
    fase_label: "Demolizioni",
    ore: 8,
    descrizione_lavori: "Demolizione tramezzi",
    note: "Nessuna criticità",
    stato: "approvato",
    personale: [
      { membro_id: "m1", membro_nome: "Mario Rossi", ore: 8 },
      { membro_id: "m2", membro_nome: "Paolo Verdi", ore: 4 },
    ],
  };

  it("formatta cambio data, ore persona, aggiunta e rimozione in italiano leggibile", () => {
    const dopo: SnapshotOperativo = {
      ...snapBase,
      data: "2026-12-05",
      ore: 14,
      personale: [
        { membro_id: "m1", membro_nome: "Mario Rossi", ore: 6 },
        { membro_id: "m3", membro_nome: "Luca Bianchi", ore: 8 },
      ],
    };

    const testi = formatDiffModifica(snapBase, dopo).map((d) => d.testo);
    expect(testi).toContain("Data: 03/12 → 05/12");
    expect(testi).toContain("Mario Rossi: 8 h → 6 h");
    expect(testi).toContain("Aggiunto Luca Bianchi 8 h");
    expect(testi).toContain("Rimosso Paolo Verdi 4 h");
  });

  it("include l'anno nel cambio data quando cambia l'anno", () => {
    const testi = formatDiffModifica(
      { ...snapBase, data: "2025-12-28" },
      { ...snapBase, data: "2026-01-03" },
    ).map((d) => d.testo);
    expect(testi).toContain("Data: 28/12/2025 → 03/01/2026");
  });

  it("mostra la variazione di costo solo se canSeeCosts è true", () => {
    const opts = {
      primaEconomico: { costo_totale: 200 },
      dopoEconomico: { costo_totale: 150 },
    };
    const senzaCosti = formatDiffModifica(snapBase, snapBase, { ...opts, canSeeCosts: false });
    expect(senzaCosti.some((d) => d.kind === "economico")).toBe(false);

    const conCosti = formatDiffModifica(snapBase, snapBase, { ...opts, canSeeCosts: true });
    const eco = conCosti.find((d) => d.kind === "economico");
    expect(eco).toBeDefined();
    expect(eco?.testo).toContain("Costo manodopera:");
    expect(eco?.testo).toContain("200,00");
    expect(eco?.testo).toContain("150,00");
  });

  it("formatta l'intestazione dell'ultima modifica con nome, data e ora", () => {
    const label = formatUltimaModifica("Mario Rossi", "2026-12-12T17:30:00.000Z");
    expect(label).toMatch(/^Modificato da Mario Rossi il 12\/12\/2026 alle \d{2}:\d{2}$/);
  });
});