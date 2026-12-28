import { describe, expect, it } from "vitest";
import { calcolaAnalisi, righeAnalisi, macrovoceAnalisi, orePerUnita, DA_ASSEGNARE, type AnalisiRaw, type MetadatoAnalisi } from "../analisi-lavorazioni";
import { calcolaConsuntivo, calcolaRiga, type LavorazioneRaw } from "../consuntivo-lavorazioni";
const costi = (altro = 0) => ({ manodopera: 0, materiali: 0, noli: 0, subappalti: 0, altro });
const lav = (id: string, ricavo = 1000, reale = 900, extra: Partial<LavorazioneRaw> = {}): LavorazioneRaw => ({
  id, codice: id, descrizione: "Lavorazione", macrovoce: "Fonte D", macrovoce_posizione: 0, ordine: 0,
  ore_previste: 20, ore_fatte: 10, ricavo, completata: false, previsto: costi(100), reale: costi(reale), ...extra,
});
const meta = (id: string, extra: Partial<MetadatoAnalisi> = {}): MetadatoAnalisi => ({ id, quantita: 5, unita_misura: "mq", costo_stimato: false, assegnata_id: null, catalogo_id: "macro", categoria_id: null, ...extra });
const raw = (righe: LavorazioneRaw[] = [lav("uno"), lav("due", 3000, 2100)]): AnalisiRaw => ({
  can_assign: true, macrovoci: [{ id: "macro", nome: "Demolizioni", archiviata: false }],
  commesse: righe.map((r, i) => ({ id: `c${i}`, codice: `C${i}`, titolo: "Cantiere", stato: "in_corso", data_riferimento: "2026-01-01",
    metadati: [meta(r.id)], consuntivo: { economico: true, can_complete: true, contratto: 90000, extra_approvati: 0,
      lavorazioni: [r], non_attribuito: { ore_fatte: 30, costo: 300 }, non_collegati: null } })),
});
describe("Analisi lavorazioni: regole del cliente", () => {
  it("due commesse: margine ponderato 25%, non media 20%", () => {
    const c = calcolaAnalisi(raw());
    expect(c.totale.margine_pct).toBe(25); expect(c.gruppi[0]?.totale.margine_pct).toBe(25);
    expect(c.totale.cantieri).toBe(2); expect(c.totale.ricavo).toBe(4000); expect(c.totale.stima).toBe(3000);
  });
  it("ricavo, previsto, reale, stima, ore e semaforo coincidono con D", () => {
    const data = raw([lav("uno", 1000, 500, { completata: true })]);
    const fonte = data.commesse[0]!;
    const d = calcolaConsuntivo(fonte.consuntivo).macrovoci[0]!.righe[0]!;
    const e = righeAnalisi(data)[0]!;
    for (const k of ["ricavo", "previsto", "reale", "stima", "ore_fatte", "ore_previste", "semaforo", "margine_pct"] as const) expect(e[k]).toBe(d[k]);
    expect(e).toMatchObject(calcolaRiga(fonte.consuntivo.lavorazioni[0]!));
  });
  it("solo previste escluse di partenza e incluse con interruttore", () => {
    const data = raw([lav("uno", 1000, 0, { ore_fatte: 0 })]);
    expect(calcolaAnalisi(data).totale.lavorazioni).toBe(0);
    expect(calcolaAnalisi(data, { soloPreviste: true }).totale.lavorazioni).toBe(1);
    expect(righeAnalisi(data)[0]?.soloPrevisto).toBe(true);
  });
  it("costo stimato senza dati reali escluso di partenza e riconoscibile", () => {
    const data = raw([lav("uno", 1000, 0, { ore_fatte: 0 })]); data.commesse[0]!.metadati[0]!.costo_stimato = true;
    expect(calcolaAnalisi(data).gruppi).toHaveLength(0);
    expect(calcolaAnalisi(data, { soloPreviste: true }).gruppi[0]?.righe[0]?.costoStimato).toBe(true);
  });
  it("con ore reali o costo reale una voce aperta conta", () => {
    expect(calcolaAnalisi(raw([lav("ore", 1000, 0), lav("costo", 1000, 500, { ore_fatte: 0 })])).totale.lavorazioni).toBe(2);
  });
  it("completata con materiale previsto non registrato: visibile ma esclusa dal margine", () => {
    const data = raw([lav("uno", 1000, 500, { completata: true, previsto: { ...costi(), materiali: 300 }, reale: costi(500) })]);
    const c = calcolaAnalisi(data); expect(c.totale.lavorazioni).toBe(1); expect(c.totale.escluse).toBe(1); expect(c.totale.margine_pct).toBeNull();
    const incluso = calcolaAnalisi(data, { includiDaVerificare: true }); expect(incluso.totale.margine_pct).toBe(50); expect(incluso.totale.escluse).toBe(0);
  });
  it("non segnala costi da verificare su voce non completata", () => {
    expect(righeAnalisi(raw([lav("uno", 1000, 0)]))[0]?.daVerificare).toBe(false);
  });
  it("se tutte le categorie previste hanno reale non zero non esclude", () => {
    expect(righeAnalisi(raw([lav("uno", 1000, 100, { completata: true })]))[0]?.daVerificare).toBe(false);
  });
  it("priorità macrovoce: report, catalogo sottovoce, categoria, Da assegnare", () => {
    expect(macrovoceAnalisi(meta("x", { assegnata_id: "report", categoria_id: "cat" }))).toBe("report");
    expect(macrovoceAnalisi(meta("x", { categoria_id: "cat" }))).toBe("macro");
    expect(macrovoceAnalisi(meta("x", { catalogo_id: null, categoria_id: "cat" }))).toBe("cat");
    expect(macrovoceAnalisi(meta("x", { catalogo_id: null }))).toBe(DA_ASSEGNARE);
  });
  it("ore per unità reali solo se completata e quantità positiva", () => {
    expect(orePerUnita(10, 5, true)).toBe(2); expect(orePerUnita(10, 5, false)).toBeNull();
    expect(orePerUnita(10, 0, true)).toBeNull(); expect(orePerUnita(10, null, true)).toBeNull();
  });
  it("mostra il previsto per unità anche su voce aperta", () => { expect(righeAnalisi(raw())[0]?.oreUnitaPreviste).toBe(4); });
  it("non somma quantità con U.M. diverse", () => {
    const data = raw(); data.commesse[1]!.metadati[0]!.unita_misura = "mc";
    expect(calcolaAnalisi(data).gruppi[0]?.quantita).toEqual([{ unita: "mq", quantita: 5 }, { unita: "mc", quantita: 5 }]);
  });
  it("ricavo zero n.d. fuori dal margine, costi ancora visibili", () => {
    const c = calcolaAnalisi(raw([lav("uno", 1000, 500), lav("zero", 0, 9000)]));
    expect(c.totale.margine_pct).toBe(50); expect(c.totale.nd).toBe(1); expect(c.totale.reale).toBe(9500);
  });
  it("non attribuiti non entrano nel confronto e restano separati", () => {
    const c = calcolaAnalisi(raw()); expect(c.totale.ore_fatte).toBe(20); expect(c.totale.reale).toBe(3000); expect(c.nonAttribuiti[0]?.costo).toBe(300);
  });
  it("peggiori prima e filtro rosse/gialle sul gruppo", () => {
    const data = raw([lav("uno", 1000, 1100), lav("due", 1000, 900)]);
    data.macrovoci.push({ id: "seconda", nome: "Altra", archiviata: false }); data.commesse[1]!.metadati[0]!.catalogo_id = "seconda";
    const c = calcolaAnalisi(data, { semaforo: "rosse_gialle" }); expect(c.gruppi.map((g) => g.totale.semaforo)).toEqual(["rosso", "giallo"]);
    expect(calcolaAnalisi(data, { semaforo: "rosso" }).totale.lavorazioni).toBe(1);
  });
  it("filtro macrovoce prima del totale", () => { expect(calcolaAnalisi(raw(), { macrovoce: "inesistente" }).totale.lavorazioni).toBe(0); });
});
