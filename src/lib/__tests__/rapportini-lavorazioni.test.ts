import { describe, it, expect } from "vitest";
import {
  orePerPersona, validaRigheLavorazione, espandiMultiPersona, riepilogoPerLavorazione,
  costoRigaLavorazione, tariffaAllaData, normalizzaRigheEsistenti, richiedeStornoRiga,
  lavorazioneAmmessa, filtraLavorazioni, raggruppaLavorazioni, NON_ATTRIBUITO, type Lavorazione,
} from "@/lib/rapportini-lavorazioni";
import { formatDiffModifica } from "@/lib/rapportini-modifiche";

const LAV: Lavorazione[] = [
  { id: "L1", descrizione: "Rimozione serramenti esterni", macrovoce: "Demolizioni", macrovoce_posizione: 1, voce_ordine: 1, ore_previste: 12 },
  { id: "L2", codice: "002", descrizione: "Rimozione termosifoni", macrovoce: "Demolizioni", macrovoce_posizione: 1, voce_ordine: 2 },
  { id: "L3", descrizione: "Tramezze", macrovoce: "Opere murarie", macrovoce_posizione: 2, voce_ordine: 1 },
];

describe("ore per persona e limite 24", () => {
  it("somma le righe della stessa persona", () => {
    expect(orePerPersona([
      { membro_id: "A", ore: 2, lavorazione_id: "L1" },
      { membro_id: "A", ore: 6, lavorazione_id: "L2" },
      { membro_id: "B", ore: 8 },
    ])).toEqual({ A: 8, B: 8 });
  });
  it("accetta più righe per persona fino a 24 ore", () => {
    expect(validaRigheLavorazione([{ membro_id: "A", ore: 20, lavorazione_id: "L1" }, { membro_id: "A", ore: 4 }])).toBeNull();
  });
  it("rifiuta oltre 24 ore per persona sommando le righe", () => {
    const err = validaRigheLavorazione(
      [{ membro_id: "A", ore: 20 }, { membro_id: "A", ore: 6, lavorazione_id: "L1" }],
      () => "Mario Rossi",
    );
    expect(err).toBe("Mario Rossi ha 26 ore nel giorno: massimo 24 per persona");
  });
});

describe("scorciatoia stesse ore a più persone", () => {
  it("crea una riga per ogni persona spuntata con lavorazione e ore", () => {
    expect(espandiMultiPersona(["A", "B", "C", "A"], 2, "L1")).toEqual([
      { membro_id: "A", ore: 2, lavorazione_id: "L1" },
      { membro_id: "B", ore: 2, lavorazione_id: "L1" },
      { membro_id: "C", ore: 2, lavorazione_id: "L1" },
    ]);
  });
  it("esempio cliente: 3 persone × 8h, 2h a testa su due lavorazioni", () => {
    const righe = [
      ...espandiMultiPersona(["A", "B", "C"], 2, "L1"),
      ...espandiMultiPersona(["A", "B", "C"], 2, "L2"),
      ...espandiMultiPersona(["A", "B", "C"], 4, null),
    ];
    expect(orePerPersona(righe)).toEqual({ A: 8, B: 8, C: 8 });
    const r = riepilogoPerLavorazione(righe, LAV);
    expect(r.map((x) => [x.label, x.ore, x.persone])).toEqual([
      ["002 — Rimozione termosifoni", 6, 3],
      ["Rimozione serramenti esterni", 6, 3],
      [NON_ATTRIBUITO, 12, 3],
    ]);
  });
});

describe("costo per riga con tariffa alla data", () => {
  const tariffe = [
    { costo_orario: 45, valido_dal: "2026-01-01", valido_al: "2026-11-30" },
    { costo_orario: 50, valido_dal: "2026-12-01", valido_al: null },
  ];
  it("usa la tariffa valida alla data del rapportino", () => {
    expect(costoRigaLavorazione(2, tariffaAllaData(tariffe, "2026-11-20"))).toBe(90);
    expect(costoRigaLavorazione(2, tariffaAllaData(tariffe, "2026-12-03"))).toBe(100);
  });
  it("tariffa mancante → nessun costo", () => {
    expect(costoRigaLavorazione(8, tariffaAllaData(tariffe, "2025-06-01"))).toBeNull();
  });
  it("a parità di ore il totale non cambia dividendo in righe", () => {
    const t = 45;
    expect((costoRigaLavorazione(2, t) ?? 0) + (costoRigaLavorazione(6, t) ?? 0)).toBe(costoRigaLavorazione(8, t));
  });
});

describe("rapportino vecchio e correzioni", () => {
  it("le righe senza lavorazione finiscono in non attribuito", () => {
    const righe = normalizzaRigheEsistenti([{ membro_id: "A", ore: 8 } as { membro_id: string; ore: number; lavorazione_id?: string | null }]);
    expect(righe[0].lavorazione_id).toBeNull();
    expect(riepilogoPerLavorazione(righe, LAV)).toEqual([
      { lavorazione_id: null, label: NON_ATTRIBUITO, ore: 8, persone: 1, ore_previste: null },
    ]);
  });
  it("spostare ore su un'altra lavorazione di una riga contabilizzata richiede storno e ricalcolo", () => {
    const prima = { ore: 2, membro_id: "A", lavorazione_id: "L1", stato_contabilizzazione: "contabilizzato" };
    expect(richiedeStornoRiga(prima, { ore: 2, membro_id: "A", lavorazione_id: "L2" })).toBe(true);
    expect(richiedeStornoRiga(prima, { ore: 2, membro_id: "A", lavorazione_id: "L1" })).toBe(false);
    expect(richiedeStornoRiga({ ...prima, stato_contabilizzazione: "da_contabilizzare" }, { ore: 3, membro_id: "A" })).toBe(false);
  });
  it("una lavorazione di un'altra commessa è rifiutata", () => {
    expect(lavorazioneAmmessa("ALTRA", LAV)).toBe(false);
    expect(lavorazioneAmmessa("L1", LAV)).toBe(true);
    expect(lavorazioneAmmessa(null, LAV)).toBe(true);
  });
  it("lo storico mostra il cambio di lavorazione della riga", () => {
    const base = { data: "2026-12-03", ore: 2 };
    const items = formatDiffModifica(
      { ...base, personale: [{ riga_id: "r1", membro_id: "A", membro_nome: "Mario Rossi", ore: 2, lavorazione_id: "L1", lavorazione_label: "Rimozione serramenti esterni" }] },
      { ...base, personale: [{ riga_id: "r1", membro_id: "A", membro_nome: "Mario Rossi", ore: 2, lavorazione_id: "L2", lavorazione_label: "Rimozione termosifoni" }] },
    );
    expect(items.map((i) => i.testo)).toContain("Mario Rossi (lavorazione): Rimozione serramenti esterni → Rimozione termosifoni");
  });
  it("lo storico distingue le righe della stessa persona", () => {
    const items = formatDiffModifica(
      { ore: 2, personale: [{ riga_id: "r1", membro_id: "A", membro_nome: "Mario Rossi", ore: 2, lavorazione_label: "Tramezze" }] },
      { ore: 4, personale: [
        { riga_id: "r1", membro_id: "A", membro_nome: "Mario Rossi", ore: 2, lavorazione_label: "Tramezze" },
        { riga_id: "r2", membro_id: "A", membro_nome: "Mario Rossi", ore: 2, lavorazione_label: null },
      ] },
    );
    expect(items.map((i) => i.testo)).toEqual(["Aggiunto Mario Rossi · non attribuito 2 h"]);
  });
});

describe("selezione lavorazioni", () => {
  it("raggruppa per macrovoce e cerca per codice o descrizione", () => {
    expect(raggruppaLavorazioni(LAV).map((g) => [g.macrovoce, g.voci.length])).toEqual([["Demolizioni", 2], ["Opere murarie", 1]]);
    expect(filtraLavorazioni(LAV, "002").map((l) => l.id)).toEqual(["L2"]);
    expect(filtraLavorazioni(LAV, "TERMO").map((l) => l.id)).toEqual(["L2"]);
  });
});
