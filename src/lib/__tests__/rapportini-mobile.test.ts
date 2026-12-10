import { describe, it, expect } from "vitest";
import {
  aggiungiGruppoMobile,
  nuovaBozzaMobile,
  erroreMobile,
  righeNumericheMobile,
  mobileContextSchema,
  allineaIdMobile,
} from "../rapportini-mobile";
import { orePerPersona, riepilogoPerLavorazione } from "../rapportini-lavorazioni";
import { canEditRapportinoByState, type RapportinoRow } from "../rapportini.permissions";
const A = "00000000-0000-4000-8000-000000000001",
  B = "00000000-0000-4000-8000-000000000002",
  L = "00000000-0000-4000-8000-000000000003";
const base: RapportinoRow = {
  id: A,
  stato: "bozza",
  user_id: A,
  created_by: A,
  cantiere_id: null,
  archived_at: null,
};
describe("C2 flusso mobile", () => {
  it("stesse ore a più persone crea due righe da 2,5 ore con lavorazione", () => {
    let n = 0;
    const b = aggiungiGruppoMobile(
      { ...nuovaBozzaMobile(), persone: [A, B], ore: "2,5", lavorazione: L },
      () => String(++n),
    );
    expect(b.righe.map((r) => [r.membro_id, r.ore, r.lavorazione_id])).toEqual([
      [A, "2.5", L],
      [B, "2.5", L],
    ]);
  });
  it("somma 2 e 6 ore della stessa persona", () => {
    const b = aggiungiGruppoMobile({ ...nuovaBozzaMobile(), persone: [A], ore: "2" }, () => "1");
    const next = aggiungiGruppoMobile({ ...b, ore: "6" }, () => "2");
    expect(orePerPersona(righeNumericheMobile(next))).toEqual({ [A]: 8 });
  });
  it("blocca 25 ore complessive, anche se ogni riga è sotto 24", () => {
    const b = aggiungiGruppoMobile({ ...nuovaBozzaMobile(), persone: [A], ore: "20" }, () => "1");
    const next = aggiungiGruppoMobile({ ...b, ore: "5" }, () => "2");
    expect(erroreMobile(next, () => "Mario Rossi")).toBe(
      "Mario Rossi ha 25 ore nel giorno: massimo 24 per persona",
    );
  });
  it("accetta 24 ore per persona", () => {
    const b = aggiungiGruppoMobile({ ...nuovaBozzaMobile(), persone: [A], ore: "24" }, () => "1");
    expect(erroreMobile(b)).toBeNull();
  });
  it("consente la riga non attribuita e la riepiloga", () => {
    const b = aggiungiGruppoMobile(
      { ...nuovaBozzaMobile(), persone: [A], ore: "4", lavorazione: null },
      () => "1",
    );
    expect(erroreMobile(b)).toBeNull();
    expect(riepilogoPerLavorazione(righeNumericheMobile(b))[0]).toMatchObject({
      lavorazione_id: null,
      ore: 4,
      label: "Non attribuito a lavorazione",
    });
  });
  it("il contratto mobile non restituisce campi economici nemmeno se presenti nell'origine", () => {
    const c = mobileContextSchema.parse({
      rapportino: {
        id: A,
        commessa_id: B,
        data: "2026-12-10",
        stato: "bozza",
        updated_at: "2026-12-10T00:00:00Z",
        descrizione: "Lavori",
        bozza: null,
        can_edit: true,
        costo_totale: 90,
      },
      righe: [
        {
          id: A,
          membro_id: B,
          ore: 2,
          lavorazione_id: null,
          lavorazione_label: null,
          mansione: null,
          nota: null,
          costo_congelato: 90,
          tariffa_oraria_congelata: 45,
        },
      ],
      membri: [],
    });
    expect(c.rapportino).not.toHaveProperty("costo_totale");
    expect(c.righe[0]).not.toHaveProperty("costo_congelato");
    expect(c.righe[0]).not.toHaveProperty("tariffa_oraria_congelata");
  });
  it("riusa gli ID assegnati dal server per correggere la singola riga", () => {
    const b = aggiungiGruppoMobile({ ...nuovaBozzaMobile(), persone: [A], ore: "2" }, () => "1");
    expect(
      allineaIdMobile(b, [
        {
          id: B,
          membro_id: A,
          ore: 2,
          lavorazione_id: null,
          lavorazione_label: null,
          mansione: null,
          nota: null,
        },
      ]).righe[0]?.id,
    ).toBe(B);
  });
  it("capocantiere corregge il proprio prima dell'approvazione", () => {
    expect(canEditRapportinoByState(base, { userId: A, roles: ["capocantiere"] })).toBe(true);
    expect(
      canEditRapportinoByState(
        { ...base, stato: "inviato" },
        { userId: A, roles: ["capocantiere"] },
      ),
    ).toBe(true);
  });
  it("capocantiere non corregge dopo approvazione né rapportini altrui", () => {
    expect(
      canEditRapportinoByState(
        { ...base, stato: "approvato" },
        { userId: A, roles: ["capocantiere"] },
      ),
    ).toBe(false);
    expect(canEditRapportinoByState(base, { userId: B, roles: ["capocantiere"] })).toBe(false);
  });
  it("proprietario può correggere dopo approvazione", () => {
    expect(
      canEditRapportinoByState(
        { ...base, stato: "approvato" },
        { userId: A, roles: ["proprietario"] },
      ),
    ).toBe(true);
  });
});
