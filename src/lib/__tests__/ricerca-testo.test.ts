import { describe, it, expect } from "vitest";
import { corrispondeRicerca, filtraRicerca, normalizzaRicerca, ricercaAttiva } from "@/lib/ricerca-testo";

const materiali = [
  { nome: "Cemento Portland 32,5", codice: "CEM-325", categoria: "Leganti", descrizione: "Sacco da 25 kg", fornitore: "Edilizia Rossi" },
  { nome: "Malta bastarda", codice: "MAL-01", categoria: "Leganti", descrizione: null, fornitore: "Calcestruzzi Però" },
  { nome: "Tubo PVC Ø 100", codice: "TUB-100", categoria: "Idraulica", descrizione: "Barre da 3 m", fornitore: null },
];
const campi = (m: (typeof materiali)[number]) => [m.nome, m.codice, m.categoria, m.descrizione, m.fornitore];
const nomi = (q: string) => filtraRicerca(materiali, q, campi).map((m) => m.nome);

describe("ricerca nei materiali", () => {
  it("ignora maiuscole, accenti e spazi in più", () => {
    expect(normalizzaRicerca("  Calcestruzzi   PERÒ ")).toBe("calcestruzzi pero");
    expect(nomi("pero")).toEqual(["Malta bastarda"]);
    expect(nomi("  CEMENTO   ")).toEqual(["Cemento Portland 32,5"]);
  });
  it("con più parole devono esserci tutte, in qualsiasi ordine", () => {
    expect(nomi("leganti cemento")).toEqual(["Cemento Portland 32,5"]);
    expect(nomi("rossi cem-325")).toEqual(["Cemento Portland 32,5"]);
    expect(nomi("cemento idraulica")).toEqual([]);
  });
  it("cerca in nome, codice, categoria, descrizione e fornitore", () => {
    expect(nomi("tub-100")).toEqual(["Tubo PVC Ø 100"]);
    expect(nomi("leganti")).toHaveLength(2);
    expect(nomi("barre")).toEqual(["Tubo PVC Ø 100"]);
    expect(nomi("edilizia")).toEqual(["Cemento Portland 32,5"]);
  });
  it("il fornitore non conta se non viene passato tra i campi", () => {
    const senza = filtraRicerca(materiali, "rossi", (m) => [m.nome, m.codice, m.categoria, m.descrizione]);
    expect(senza).toEqual([]);
  });
  it("una parola non può comporsi a cavallo di due campi", () => {
    expect(corrispondeRicerca("legantisacco", ["Leganti", "Sacco"])).toBe(false);
  });
  it("ricerca vuota o di soli spazi: tutto l'elenco", () => {
    expect(nomi("   ")).toHaveLength(3);
    expect(ricercaAttiva("   ")).toBe(false);
    expect(ricercaAttiva(" a ")).toBe(true);
  });
});
