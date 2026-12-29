/**
 * Lettura del prezziario da Excel: riconosce la riga delle intestazioni dai
 * nomi delle colonne (non è la prima riga), i capitoli (righe con la sola
 * prima cella) e segnala ciò che va controllato prima di confermare.
 */
import { normalizzaRicerca } from "@/lib/ricerca-testo";
import { normalizzaCodice, umNonDisponibile, type DatiVocePrezziario, type PrezziPrezziario } from "@/lib/prezziario";

export type Cella = string | number | boolean | Date | null | undefined;

export type CampoImport = "codice" | "descrizione" | "unita_misura" | keyof PrezziPrezziario;

export const CAMPI_IMPORT: readonly { campo: CampoImport; etichetta: string; obbligatorio: boolean }[] = [
  { campo: "codice", etichetta: "Codice", obbligatorio: true },
  { campo: "descrizione", etichetta: "Descrizione", obbligatorio: true },
  { campo: "unita_misura", etichetta: "U.M.", obbligatorio: false },
  { campo: "prezzo_listino_cciaa", etichetta: "Prezzo CCIAA", obbligatorio: false },
  { campo: "prezzo_minimo", etichetta: "Prezzo minimo", obbligatorio: false },
  { campo: "prezzo_preventivo", etichetta: "Prezzo da preventivo", obbligatorio: false },
  { campo: "prezzo_massimo_sconto", etichetta: "Prezzo con massimo sconto", obbligatorio: false },
];
const CAMPI_PREZZO_IMPORT: (keyof PrezziPrezziario)[] = [
  "prezzo_listino_cciaa", "prezzo_minimo", "prezzo_preventivo", "prezzo_massimo_sconto",
];

export type MappaColonne = Partial<Record<CampoImport, number>>;

export const MAX_VOCI_IMPORT = 5000;
/** Stessi limiti delle voci di preventivo, così una voce aggiunta resta sempre modificabile. */
export const MAX_DESCRIZIONE = 10000;
export const MAX_CODICE = 50;
export const MAX_UM = 20;

const testo = (c: Cella): string => {
  if (c === null || c === undefined) return "";
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  return String(c).replace(/\r\n?/g, "\n").trim();
};

/** Dal nome di una colonna al campo del prezziario, null se non riconosciuto. */
export function riconosciColonna(intestazione: Cella): CampoImport | null {
  const t = normalizzaRicerca(testo(intestazione));
  if (!t) return null;
  const compatto = t.replace(/[^a-z0-9]/g, "");
  if (/massimo sconto|max\.? sconto|sconto massimo|sconto max/.test(t)) return "prezzo_massimo_sconto";
  if (/minim/.test(t)) return "prezzo_minimo";
  if (/cciaa|listino|camera di commercio/.test(t)) return "prezzo_listino_cciaa";
  if (/preventivo/.test(t)) return "prezzo_preventivo";
  if (/^cod(ice)?\b|^cod\.|^articolo/.test(t)) return "codice";
  if (/descrizione|^descr/.test(t)) return "descrizione";
  if (compatto === "um" || compatto === "udm" || compatto.startsWith("unita")) return "unita_misura";
  return null;
}

export type Intestazioni = { riga: number; colonne: MappaColonne };

/** Cerca, nelle prime righe, quella con più nomi di colonna riconosciuti. */
export function riconosciIntestazioni(righe: readonly Cella[][], maxRighe = 60): Intestazioni | null {
  let migliore: (Intestazioni & { punti: number }) | null = null;
  const limite = Math.min(righe.length, maxRighe);
  for (let r = 0; r < limite; r++) {
    const colonne = mappaDaRiga(righe[r] ?? []);
    const punti = Object.keys(colonne).length;
    const valida = (colonne.codice !== undefined && colonne.descrizione !== undefined) || punti >= 3;
    if (valida && (!migliore || punti > migliore.punti)) migliore = { riga: r, colonne, punti };
  }
  return migliore ? { riga: migliore.riga, colonne: migliore.colonne } : null;
}

export function mappaDaRiga(riga: readonly Cella[]): MappaColonne {
  const colonne: MappaColonne = {};
  riga.forEach((cella, i) => {
    const campo = riconosciColonna(cella);
    if (campo && colonne[campo] === undefined) colonne[campo] = i;
  });
  return colonne;
}

export type EsitoPrezzo = { valore: number | null; valido: boolean };

/** Numero di Excel o testo all'italiana ("1.234,5678", "€ 12,50"), fino a 4 decimali. */
export function leggiPrezzo(c: Cella): EsitoPrezzo {
  if (c === null || c === undefined || c === "") return { valore: null, valido: true };
  let x: number;
  if (typeof c === "number") x = c;
  else {
    let t = testo(c).replace(/€|eur(o)?/gi, "").replace(/\s/g, "");
    if (t === "" || t === "-" || t === "–" || umNonDisponibile(t)) return { valore: null, valido: true };
    if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
    else if ((t.match(/\./g) ?? []).length > 1) t = t.replace(/\./g, "");
    if (!/^-?\d+(\.\d+)?$/.test(t)) return { valore: null, valido: false };
    x = Number(t);
  }
  if (!Number.isFinite(x) || x < 0) return { valore: null, valido: false };
  return { valore: Math.round(x * 10000) / 10000, valido: true };
}

export type VoceImport = DatiVocePrezziario & {
  /** Numero di riga nel foglio Excel (parte da 1). */
  riga: number;
  /** Unità di misura mancante oppure "n.d.": si importa, segnalata "da completare". */
  daCompletare: boolean;
  umMancante: boolean;
  umNd: boolean;
  prezziMancanti: (keyof PrezziPrezziario)[];
  prezziNonValidi: (keyof PrezziPrezziario)[];
};

export type AnalisiPrezziario = {
  rigaIntestazioni: number | null;
  colonne: MappaColonne;
  /** Testi della riga delle intestazioni, per la scelta a mano delle colonne. */
  intestazioni: string[];
  /** Campi senza colonna: vanno scelti a mano (codice e descrizione sono obbligatori). */
  colonneMancanti: CampoImport[];
  pronta: boolean;
  voci: VoceImport[];
  capitoli: { titolo: string; voci: number }[];
  senzaCapitolo: number;
  senzaUm: number;
  umNd: number;
  senzaCodice: number;
  codiciDoppi: { codice: string; righe: number[] }[];
  vociConPrezziMancanti: number;
  vociConPrezziNonValidi: number;
  scartate: { riga: number; motivo: string }[];
  descrizionePiuLunga: number;
};

export type OpzioniAnalisi = { rigaIntestazioni?: number; colonne?: MappaColonne };

export function analizzaPrezziario(righe: readonly Cella[][], opzioni: OpzioniAnalisi = {}): AnalisiPrezziario {
  const auto = riconosciIntestazioni(righe);
  const rigaIntestazioni = opzioni.rigaIntestazioni ?? auto?.riga ?? null;
  const base = rigaIntestazioni === null
    ? {}
    : opzioni.rigaIntestazioni !== undefined && opzioni.rigaIntestazioni !== auto?.riga
      ? mappaDaRiga(righe[rigaIntestazioni] ?? [])
      : auto?.colonne ?? {};
  const colonne: MappaColonne = { ...base, ...(opzioni.colonne ?? {}) };
  for (const k of Object.keys(colonne) as CampoImport[]) {
    const i = colonne[k];
    if (i === undefined || i < 0) delete colonne[k];
  }
  const intestazioni = rigaIntestazioni === null ? [] : (righe[rigaIntestazioni] ?? []).map(testo);
  const colonneMancanti = CAMPI_IMPORT.filter((c) => colonne[c.campo] === undefined).map((c) => c.campo);

  const out: AnalisiPrezziario = {
    rigaIntestazioni, colonne, intestazioni, colonneMancanti,
    pronta: false, voci: [], capitoli: [], senzaCapitolo: 0, senzaUm: 0, umNd: 0, senzaCodice: 0,
    codiciDoppi: [], vociConPrezziMancanti: 0, vociConPrezziNonValidi: 0, scartate: [], descrizionePiuLunga: 0,
  };
  const iCod = colonne.codice;
  const iDesc = colonne.descrizione;
  if (rigaIntestazioni === null || iCod === undefined || iDesc === undefined) return out;

  const primaColonna = Math.min(iCod, iDesc);
  let capitolo: { titolo: string; voci: number } | null = null;
  const righePerCodice = new Map<string, { codice: string; righe: number[] }>();

  for (let r = rigaIntestazioni + 1; r < righe.length; r++) {
    const riga = righe[r] ?? [];
    const piene: number[] = [];
    riga.forEach((c, i) => { if (testo(c) !== "") piene.push(i); });
    if (piene.length === 0) continue;
    const numero = r + 1;

    // Capitolo: riga con la sola prima cella.
    const unica = piene[0];
    if (piene.length === 1 && unica !== undefined && unica <= primaColonna) {
      capitolo = { titolo: testo(riga[unica]).replace(/\s+/g, " "), voci: 0 };
      out.capitoli.push(capitolo);
      continue;
    }

    const codice = testo(riga[iCod]).replace(/\s+/g, " ");
    const descrizione = testo(riga[iDesc]);
    if (!descrizione) {
      out.scartate.push({ riga: numero, motivo: codice ? `Codice ${codice} senza descrizione` : "Riga non riconosciuta" });
      continue;
    }
    if (descrizione.length > MAX_DESCRIZIONE) {
      out.scartate.push({ riga: numero, motivo: `Descrizione oltre ${MAX_DESCRIZIONE.toLocaleString("it-IT")} caratteri` });
      continue;
    }

    const umTesto = colonne.unita_misura === undefined ? "" : testo(riga[colonne.unita_misura]);
    if (codice.length > MAX_CODICE || umTesto.length > MAX_UM) {
      out.scartate.push({
        riga: numero,
        motivo: codice.length > MAX_CODICE ? `Codice oltre ${MAX_CODICE} caratteri` : `Unità di misura oltre ${MAX_UM} caratteri`,
      });
      continue;
    }
    const umNd = umTesto !== "" && umNonDisponibile(umTesto);
    const umMancante = umTesto === "";
    const voce: VoceImport = {
      riga: numero, codice, capitolo: capitolo?.titolo ?? null, descrizione,
      unita_misura: umMancante || umNd ? null : umTesto,
      prezzo_listino_cciaa: null, prezzo_minimo: null, prezzo_preventivo: null, prezzo_massimo_sconto: null,
      daCompletare: umMancante || umNd, umMancante, umNd, prezziMancanti: [], prezziNonValidi: [],
    };
    for (const campo of CAMPI_PREZZO_IMPORT) {
      const i = colonne[campo];
      const esito = i === undefined ? { valore: null, valido: true } : leggiPrezzo(riga[i]);
      voce[campo] = esito.valore;
      if (!esito.valido) voce.prezziNonValidi.push(campo);
      if (esito.valore === null) voce.prezziMancanti.push(campo);
    }

    out.voci.push(voce);
    if (capitolo) capitolo.voci += 1; else out.senzaCapitolo += 1;
    if (umMancante) out.senzaUm += 1;
    if (umNd) out.umNd += 1;
    if (!codice) out.senzaCodice += 1;
    if (voce.prezziMancanti.length > 0) out.vociConPrezziMancanti += 1;
    if (voce.prezziNonValidi.length > 0) out.vociConPrezziNonValidi += 1;
    if (descrizione.length > out.descrizionePiuLunga) out.descrizionePiuLunga = descrizione.length;
    if (codice) {
      const k = normalizzaCodice(codice);
      const g = righePerCodice.get(k);
      if (g) g.righe.push(numero); else righePerCodice.set(k, { codice, righe: [numero] });
    }
  }

  out.codiciDoppi = [...righePerCodice.values()].filter((g) => g.righe.length > 1);
  out.pronta = out.voci.length > 0 && out.voci.length <= MAX_VOCI_IMPORT;
  return out;
}

/** Solo i dati da salvare (senza le segnalazioni dell'anteprima). */
export function datiDaImportare(voci: readonly VoceImport[]): DatiVocePrezziario[] {
  return voci.map((v) => ({
    codice: v.codice, capitolo: v.capitolo, descrizione: v.descrizione, unita_misura: v.unita_misura,
    prezzo_listino_cciaa: v.prezzo_listino_cciaa, prezzo_minimo: v.prezzo_minimo,
    prezzo_preventivo: v.prezzo_preventivo, prezzo_massimo_sconto: v.prezzo_massimo_sconto,
  }));
}

export type FoglioPrezziario = { nome: string; righe: Cella[][] };

/** Legge un file .xlsx/.xls nel browser mantenendo i numeri così come sono (4 decimali compresi). */
export async function leggiFilePrezziario(file: File): Promise<FoglioPrezziario[]> {
  const nome = file.name.toLowerCase();
  if (!nome.endsWith(".xlsx") && !nome.endsWith(".xls")) {
    throw new Error("Formato non supportato. Carica un file Excel (.xlsx o .xls).");
  }
  if (file.size > 20 * 1024 * 1024) throw new Error("Il file supera i 20 MB.");
  const XLSX = await import("xlsx");
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const fogli: FoglioPrezziario[] = [];
  for (const n of wb.SheetNames) {
    const sheet = wb.Sheets[n];
    if (!sheet) continue;
    const righe = XLSX.utils.sheet_to_json<Cella[]>(sheet, { header: 1, raw: true, defval: null, blankrows: true });
    if (righe.some((r) => Array.isArray(r) && r.some((c) => c !== null && c !== ""))) {
      fogli.push({ nome: n, righe: righe.map((r) => (Array.isArray(r) ? r : [])) });
    }
  }
  if (fogli.length === 0) throw new Error("Il file Excel non contiene fogli con dati.");
  return fogli;
}

/** Tra più fogli sceglie quello in cui si riconoscono più voci. */
export function foglioMigliore(fogli: readonly FoglioPrezziario[]): number {
  let migliore = 0;
  let max = -1;
  fogli.forEach((f, i) => {
    const n = analizzaPrezziario(f.righe).voci.length;
    if (n > max) { max = n; migliore = i; }
  });
  return migliore;
}
