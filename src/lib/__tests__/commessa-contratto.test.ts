import { describe, expect, it } from "vitest";
import { contrattoPatch } from "../commessa-contratto";

const ORG = "org-a";
const base = { organization_id: ORG, importo_contratto: 100000, budget_modalita: "manuale" };

describe("modifica importo contratto", () => {
  it("budget manuale: aggiorna contratto, importo legacy e ricavi previsti", () => {
    const r = contrattoPatch({ nuovo: 120000, corrente: base, organizationId: ORG, roles: ["amministratore"] });
    expect(r.patch).toEqual({ importo_contratto: 120000, importo: 120000, ricavi_previsti: 120000 });
    expect(r.modifica).toEqual({ prima: 100000, dopo: 120000 });
  });

  it("budget analitico: non tocca i ricavi previsti", () => {
    const r = contrattoPatch({
      nuovo: 120000,
      corrente: { ...base, budget_modalita: "analitico" },
      organizationId: ORG,
      roles: ["proprietario"],
    });
    expect(r.patch).toEqual({ importo_contratto: 120000, importo: 120000 });
    expect("ricavi_previsti" in r.patch).toBe(false);
    expect(r.modifica).toEqual({ prima: 100000, dopo: 120000 });
  });

  it("campo non toccato: nessun importo cambia e niente storico", () => {
    const nonInviato = contrattoPatch({ nuovo: undefined, corrente: base, organizationId: ORG, roles: ["amministratore"] });
    expect(nonInviato).toEqual({ patch: {}, modifica: null });
    const stessoValore = contrattoPatch({
      nuovo: 100000,
      corrente: { ...base, importo_contratto: "100000.00" },
      organizationId: ORG,
      roles: ["amministratore"],
    });
    expect(stessoValore).toEqual({ patch: {}, modifica: null });
  });

  it("capocantiere rifiutato", () => {
    expect(() =>
      contrattoPatch({ nuovo: 1, corrente: base, organizationId: ORG, roles: ["capocantiere"] }),
    ).toThrow("Non autorizzato a modificare l'importo del contratto");
  });

  it("commessa di un'altra azienda rifiutata", () => {
    expect(() =>
      contrattoPatch({ nuovo: 1, corrente: base, organizationId: "org-b", roles: ["proprietario"] }),
    ).toThrow("Commessa non trovata o non accessibile");
  });

  it("campo svuotato: contratto nullo, importo legacy a zero", () => {
    const r = contrattoPatch({ nuovo: null, corrente: base, organizationId: ORG, roles: ["amministratore"] });
    expect(r.patch).toEqual({ importo_contratto: null, importo: 0, ricavi_previsti: null });
    expect(r.modifica).toEqual({ prima: 100000, dopo: null });
  });
});
