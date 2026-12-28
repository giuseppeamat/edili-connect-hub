import { normalizeCatalogoText, type CatalogoMacrovoce } from "@/lib/catalogo";

export type ComputoColumnKey =
  | "codice"
  | "descrizione"
  | "misure"
  | "unita_misura"
  | "quantita"
  | "prezzo"
  | "importo"
  | "totale";

export type ComputoColumnMapping = Record<ComputoColumnKey, number | null>;

export type ComputoDettaglioRow = {
  rowIndex: number;
  descrizione: string;
  misura: string | null;
  unita_misura: string | null;
  quantita: number | null;
  quantitaRaw: string;
  quantitaInvalida: boolean;
  prezzoRaw?: string;
  importoFile?: number | null;
  statoPrezzo?: "da_quotare" | "compreso";
};

export type ComputoVoceIssue =
  | "quantita_non_numerica"
  | "quantita_mancante"
  | "prezzo_mancante"
  | "prezzo_non_numerico"
  | "um_mancante"
  | "importo_discordante"
  | "ai_da_verificare";

export type ComputoConfidence = "alta" | "media" | "bassa";

export type ComputoParsedVoce = {
  key: string;
  rowIndex: number;
  faseIndex: number;
  faseTitolo: string;
  codice: string | null;
  titoloBreve: string;
  descrizione: string;
  unitaMisura: string | null;
  misura: string | null;
  quantita: number;
  quantitaRaw: string;
  prezzoUnitario: number | null;
  prezzoRaw: string;
  importoFile: number | null;
  importoCalcolato: number;
  dettagli: ComputoDettaglioRow[];
  issues: ComputoVoceIssue[];
  confidence?: ComputoConfidence;
  source?: "parser" | "ai";
  pageNumber?: number | null;
  numOrd?: number | null;
  statoPrezzo?: "da_quotare" | "compreso";
};

export type ComputoParsedFase = {
  index: number;
  rowIndex: number;
  codiceFase: string | null;
  titoloOriginale: string;
  titoloPulito: string;
  voci: ComputoParsedVoce[];
  totaleCalcolato: number;
  totaleFile: number | null;
  totaleCoerente: boolean;
  catNumber?: number | null;
  coerenzaNota?: string | null;
};

export type ComputoCoerenzaCategoria = {
  catNumber: number;
  titolo: string;
  vociLette: number;
  totaleCalcolato: number;
  totaleRiepilogo: number | null;
  inCorpo: boolean;
  inRiepilogo: boolean;
  coerente: boolean;
  nota: string | null;
};

export type ComputoCoerenzaRiepilogo = {
  categorieNelRiepilogo: number;
  categorieNelCorpo: number;
  vociTotaliLette: number;
  sommanoRilevati: number;
  numOrdMancanti: number[];
  totaleCalcolato: number;
  totaleRiepilogo: number | null;
  categorie: ComputoCoerenzaCategoria[];
  avvisi: string[];
};

export type ComputoMetadata = {
  progetto: string | null;
  committente: string | null;
  dataRiferimento: string | null;
};

export type ComputoParseResult = {
  metadata: ComputoMetadata;
  headerRowIndex: number;
  headers: string[];
  mapping: ComputoColumnMapping;
  fasi: ComputoParsedFase[];
  totaleCalcolato: number;
  totaliGeneraliFile: Array<{ label: string; valore: number }>;
  totaleFileCoerente: boolean;
  righeIgnorate: number;
  warnings: string[];
  sourceFormat?: "excel_csv" | "pdf_primus";
  totalPages?: number;
  coerenzaRiepilogo?: ComputoCoerenzaRiepilogo;
  codiciRipetuti?: string[];
};

export type ParsedItalianNumber = {
  value: number | null;
  invalid: boolean;
  isAccountingZero: boolean;
};

export const COMPUTO_MAX_VOCI = 2000;

export const COMPUTO_COLUMN_LABELS: Record<ComputoColumnKey, string> = {
  codice: "Codice",
  descrizione: "Descrizione",
  misure: "Misure",
  unita_misura: "U.M.",
  quantita: "Quantità",
  prezzo: "Prezzo unitario",
  importo: "Importo",
  totale: "Totale fase",
};

/** Rimuove spazi orizzontali superflui preservando gli a capo significativi. */
export function cleanCellMultiline(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n")
    .trim();
}

export function cleanCellInline(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\s+/g, " ").trim();
}

/** Genera un titolo breve leggibile per la lista partendo da una descrizione anche molto lunga. */
export function buildTitoloBreve(descrizione: string, maxLen = 110): string {
  const firstLine = (descrizione.split("\n")[0] ?? descrizione).replace(/\s+/g, " ").trim();
  if (firstLine.length <= maxLen) return firstLine;

  // Preferisci la prima proposizione fino a punto/due punti/punto e virgola se ragionevole
  const cutCandidates = [
    firstLine.indexOf(". "),
    firstLine.indexOf("; "),
    firstLine.indexOf(": "),
  ].filter((idx) => idx >= 24 && idx <= maxLen);
  if (cutCandidates.length > 0) {
    const best = Math.min(...cutCandidates);
    return firstLine.slice(0, best).trim();
  }

  const sliced = firstLine.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  const clean = lastSpace > 40 ? sliced.slice(0, lastSpace) : sliced;
  return `${clean.replace(/[,;:\-–—]+$/, "").trim()}…`;
}

/** Parsing numeri in formato italiano (1.234,56, € 12,50, € -, celle vuote). */
export function parseItalianNumber(raw: string | number | null | undefined): ParsedItalianNumber {
  if (raw === null || raw === undefined) {
    return { value: null, invalid: false, isAccountingZero: false };
  }
  if (typeof raw === "number") {
    return Number.isFinite(raw)
      ? { value: raw, invalid: false, isAccountingZero: false }
      : { value: null, invalid: true, isAccountingZero: false };
  }

  const trimmed = raw.replace(/\u00A0/g, " ").trim();
  if (!trimmed) return { value: null, invalid: false, isAccountingZero: false };

  const noCurr = trimmed.replace(/(?:€|eur|euro)/gi, "").trim();
  if (noCurr === "-" || noCurr === "–" || noCurr === "—") {
    return { value: 0, invalid: false, isAccountingZero: true };
  }
  if (!noCurr) return { value: null, invalid: false, isAccountingZero: false };

  // Rimuove spazi e separatori migliaia tipici di PriMus (accento acuto ´ o apostrofo ')
  const compact = noCurr.replace(/[\s´'’]+/g, "");
  let normalized = compact;

  const hasComma = compact.includes(",");
  const hasDot = compact.includes(".");

  if (hasComma && hasDot) {
    if (compact.lastIndexOf(",") > compact.lastIndexOf(".")) {
      // Italiano: 1.234,56
      normalized = compact.replace(/\./g, "").replace(",", ".");
    } else {
      // Inglese: 1,234.56
      normalized = compact.replace(/,/g, "");
    }
  } else if (hasComma) {
    // In Italia la virgola è separatore decimale (anche 1,000)
    const commaCount = (compact.match(/,/g) ?? []).length;
    if (commaCount === 1) {
      normalized = compact.replace(",", ".");
    } else if (/^-?\d{1,3}(,\d{3})+$/.test(compact)) {
      normalized = compact.replace(/,/g, "");
    } else {
      return { value: null, invalid: true, isAccountingZero: false };
    }
  } else if (hasDot) {
    if (/^-?\d{1,3}(\.\d{3})+$/.test(compact)) {
      normalized = compact.replace(/\./g, "");
    }
  }

  if (!/^[+-]?\d+(?:\.\d+)?$/.test(normalized)) {
    return { value: null, invalid: true, isAccountingZero: false };
  }

  const num = Number(normalized);
  if (!Number.isFinite(num)) {
    return { value: null, invalid: true, isAccountingZero: false };
  }
  return { value: num, invalid: false, isAccountingZero: false };
}

function detectCsvDelimiter(text: string): string {
  const sample = text.slice(0, 8000);
  let inQuotes = false;
  let commas = 0;
  let semis = 0;
  let tabs = 0;
  let lines = 0;
  for (let i = 0; i < sample.length && lines < 25; i++) {
    const ch = sample[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ",") commas++;
      else if (ch === ";") semis++;
      else if (ch === "\t") tabs++;
      else if (ch === "\n") lines++;
    }
  }
  if (semis > commas && semis >= tabs) return ";";
  if (tabs > commas && tabs > semis) return "\t";
  return ",";
}

/** Parser RFC-4180 per CSV (gestisce BOM, ; o ,, virgolette e celle multilinea). */
export function parseCsvMatrix(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, "");
  const delimiter = detectCsvDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field);
        field = "";
      } else if (ch === "\r") {
        if (text[i + 1] === "\n") i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else if (ch === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function normalizeHeaderToken(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const HEADER_SYNONYMS: Record<ComputoColumnKey, string[]> = {
  codice: ["cod", "codice", "art", "articolo", "num ord", "n ord", "cod voce", "cod tariffa", "codice tariffa", "n"],
  descrizione: [
    "descrizione",
    "descrizione lavorazione",
    "descrizione lavori",
    "descrizione dei lavori",
    "lavori e somministrazioni",
    "lavori",
    "descrizione voce",
    "descrizione opera",
    "descrizione opere",
    "lavorazione",
    "voce",
    "designazione",
    "designazione dei lavori",
  ],
  misure: ["misure", "misura", "dimensioni", "misurazione", "qta parziale", "quantita parziale"],
  unita_misura: ["u m", "um", "unita", "unita misura", "unita di misura", "u misura"],
  quantita: ["quantita", "q ta", "qta", "qt", "quant", "q"],
  prezzo: ["prezzo", "prezzo unitario", "prezzo unit", "p u", "pu", "importo unitario", "prezzo cad", "unitario"],
  importo: ["importo", "importo totale", "importo riga", "totale voce", "totale riga", "importo parziale", "parziale"],
  totale: ["totale", "totale fase", "totale categoria", "subtotale"],
};

function matchHeaderColumn(cell: string): ComputoColumnKey | null {
  const norm = normalizeHeaderToken(cell);
  if (!norm) return null;
  for (const key of Object.keys(HEADER_SYNONYMS) as ComputoColumnKey[]) {
    if (HEADER_SYNONYMS[key].includes(norm)) return key;
  }
  // Match parziale per intestazioni leggermente diverse
  if (norm.startsWith("descrizion")) return "descrizione";
  if (norm.startsWith("quantit")) return "quantita";
  if (norm.startsWith("prezz")) return "prezzo";
  if (norm.startsWith("import")) return "importo";
  if (norm.startsWith("misur")) return "misure";
  if (norm.startsWith("codic") || norm === "cod") return "codice";
  if (norm === "u m" || norm === "um" || norm.includes("unita di misura")) return "unita_misura";
  if (norm.startsWith("total")) return "totale";
  return null;
}

export function emptyColumnMapping(): ComputoColumnMapping {
  return {
    codice: null,
    descrizione: null,
    misure: null,
    unita_misura: null,
    quantita: null,
    prezzo: null,
    importo: null,
    totale: null,
  };
}

export function detectHeaderAndMapping(rows: string[][]): {
  headerRowIndex: number;
  headers: string[];
  mapping: ComputoColumnMapping;
  matchedCount: number;
} {
  const limit = Math.min(rows.length, 45);
  let bestRowIdx = -1;
  let bestMapping = emptyColumnMapping();
  let bestScore = 0;

  for (let r = 0; r < limit; r++) {
    const row = rows[r] ?? [];
    const mapping = emptyColumnMapping();
    let score = 0;
    for (let c = 0; c < row.length; c++) {
      const key = matchHeaderColumn(row[c] ?? "");
      if (key && mapping[key] === null) {
        mapping[key] = c;
        score += key === "descrizione" || key === "quantita" || key === "codice" ? 2 : 1;
      }
    }
    const matchedCols = Object.values(mapping).filter((v) => v !== null).length;
    if (matchedCols >= 2 && score > bestScore) {
      bestScore = score;
      bestRowIdx = r;
      bestMapping = mapping;
    }
  }

  if (bestRowIdx === -1) {
    const fallbackHeaders = (rows[0] ?? []).map((c, idx) => cleanCellInline(c) || `Colonna ${idx + 1}`);
    return { headerRowIndex: 0, headers: fallbackHeaders, mapping: emptyColumnMapping(), matchedCount: 0 };
  }

  const maxCols = Math.max(
    (rows[bestRowIdx] ?? []).length,
    ...rows.slice(bestRowIdx, Math.min(rows.length, bestRowIdx + 30)).map((r) => r.length),
  );
  const rawHeaderRow = rows[bestRowIdx] ?? [];
  const headers = Array.from({ length: maxCols }, (_, idx) => {
    const label = cleanCellInline(rawHeaderRow[idx]);
    return label || `Colonna ${idx + 1}`;
  });
  const matchedCount = Object.values(bestMapping).filter((v) => v !== null).length;
  return { headerRowIndex: bestRowIdx, headers, mapping: bestMapping, matchedCount };
}

function extractMetadata(rows: string[][], headerRowIndex: number): ComputoMetadata {
  let progetto: string | null = null;
  let committente: string | null = null;
  let dataRiferimento: string | null = null;

  const firstNonEmpty = (row: string[] | undefined): { idx: number; text: string } | null => {
    if (!row) return null;
    for (let i = 0; i < row.length; i++) {
      const t = cleanCellMultiline(row[i]);
      if (t) return { idx: i, text: t };
    }
    return null;
  };

  for (let r = 0; r < headerRowIndex; r++) {
    const row = rows[r] ?? [];
    for (let c = 0; c < row.length; c++) {
      const cell = cleanCellMultiline(row[c]);
      if (!cell) continue;

      const projMatch = cell.match(/^(?:PROGETTO|OGGETTO|LAVORI|INTERVENTO)\s*:?\s*([\s\S]*)$/i);
      if (!progetto && projMatch && /^(?:PROGETTO|OGGETTO|LAVORI|INTERVENTO)\b/i.test(cell)) {
        let val = cleanCellInline(projMatch[1]);
        if (!val) {
          const right = cleanCellInline(row[c + 1]);
          if (right) val = right;
        }
        if (!val && r + 1 < headerRowIndex) {
          const next = firstNonEmpty(rows[r + 1]);
          if (next && !/^(?:COMMITTENTE|CLIENTE|DATA)\b/i.test(next.text)) {
            val = cleanCellInline(next.text);
          }
        }
        if (val) progetto = val;
        continue;
      }

      const commMatch = cell.match(/^(?:COMMITTENTE|CLIENTE)\s*:?\s*([\s\S]*)$/i);
      if (!committente && commMatch && /^(?:COMMITTENTE|CLIENTE)\b/i.test(cell)) {
        let val = cleanCellInline(commMatch[1]);
        if (!val) {
          const right = cleanCellInline(row[c + 1]);
          if (right) val = right;
        }
        if (!val && r + 1 < headerRowIndex) {
          const next = firstNonEmpty(rows[r + 1]);
          if (next && !/^(?:PROGETTO|OGGETTO|DATA)\b/i.test(next.text)) {
            val = cleanCellInline(next.text);
          }
        }
        if (val) committente = val;
        continue;
      }

      if (
        !dataRiferimento &&
        (/(?:gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)/i.test(
          cell,
        ) ||
          /^(?:DATA\s*:)/i.test(cell) ||
          /\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/.test(cell))
      ) {
        dataRiferimento = cleanCellInline(cell.replace(/^DATA\s*:\s*/i, ""));
      }
    }
  }

  return { progetto, committente, dataRiferimento };
}

const IGNORED_BANNER_RE =
  /^(?:edificio|fabbricato|computo(?:\s+metrico)?(?:\s+estimativo)?|riporto|a\s+riportare|segue|fine\s+computo|note|avvertenze|opere\s+escluse|esclusioni)$/i;

const EXPLICIT_PHASE_RE =
  /^(FASE|CATEGORIA|CAPITOLO|LOTTO|SEZIONE|PARTE|CAT\.?)\s*([0-9A-Za-z]+)?\s*(?:[-–—:.]+\s*(.+)|\s+(.+))?$/i;

const NOTE_CODE_RE = /^(?:NB\d*|NOTA\d*|N\.?B\.?\d*)$/i;

function isMostlyUppercaseTitle(text: string): boolean {
  const letters = text.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, "");
  if (letters.length < 4) return false;
  const upper = letters.replace(/[^A-ZÀ-ÖØ-Þ]/g, "").length;
  return upper / letters.length >= 0.85;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function statoPrezzo(prezzo: string, importo: string): ComputoParsedVoce["statoPrezzo"] {
  const text = `${prezzo} ${importo}`.toLowerCase();
  if (/\bda\s+quotare\b/.test(text)) return "da_quotare";
  if (/\bcompreso\b/.test(text)) return "compreso";
  return undefined;
}

/** Etichetta nel testo già persistito dalla RPC, senza nuovi campi economici. */
export function computoTestoConEtichetta(voce: ComputoParsedVoce, testo: string): string {
  return voce.statoPrezzo ? `[${voce.statoPrezzo === "da_quotare" ? "Da quotare" : "Compreso"}] ${testo}` : testo;
}

function extractRowTotalNumber(row: string[], mapping: ComputoColumnMapping): number | null {
  const candidates: number[] = [];
  if (mapping.totale !== null) candidates.push(mapping.totale);
  if (mapping.importo !== null) candidates.push(mapping.importo);
  for (let c = row.length - 1; c >= 0; c--) {
    if (!candidates.includes(c)) candidates.push(c);
  }
  for (const idx of candidates) {
    const raw = row[idx];
    if (!raw || !raw.trim()) continue;
    const parsed = parseItalianNumber(raw);
    if (!parsed.invalid && parsed.value !== null) {
      return parsed.value;
    }
  }
  return null;
}

type InternalVoce = ComputoParsedVoce & {
  prezzoMadre: number | null;
  hasOwnQty: boolean;
  hasOwnQtyInvalid: boolean;
  hasPrezzoInvalid: boolean;
  hasOwnMeasurementRow: boolean;
};

type InternalFase = Omit<ComputoParsedFase, "voci"> & {
  voci: InternalVoce[];
};

export type ParseComputoOptions = {
  headerRowIndex?: number;
  mapping?: ComputoColumnMapping;
};

/** Parsifica una matrice di celle (da CSV o Excel) in struttura gerarchica Fase → Voci → Dettagli. */
export function parseComputoMatrix(
  rows: string[][],
  options?: ParseComputoOptions,
): ComputoParseResult {
  const detected = detectHeaderAndMapping(rows);
  const headerRowIndex = options?.headerRowIndex ?? detected.headerRowIndex;
  const mapping: ComputoColumnMapping = options?.mapping ?? detected.mapping;
  const headers =
    options?.headerRowIndex !== undefined
      ? (rows[headerRowIndex] ?? []).map((c, idx) => cleanCellInline(c) || `Colonna ${idx + 1}`)
      : detected.headers;

  const metadata = extractMetadata(rows, headerRowIndex);
  const warnings: string[] = [];
  if (mapping.descrizione === null) {
    warnings.push("Colonna Descrizione non riconosciuta automaticamente: verifica la mappatura colonne.");
  }

  const getCol = (row: string[], key: ComputoColumnKey): string => {
    const idx = mapping[key];
    if (idx === null || idx < 0) return "";
    return row[idx] ?? "";
  };

  const fasi: InternalFase[] = [];
  const totaliGeneraliFile: Array<{ label: string; valore: number }> = [];
  const originalCounts = new Map<string, number>();
  let currentFase: InternalFase | null = null;
  let currentVoce: InternalVoce | null = null;
  let afterGrandTotal = false;
  let righeIgnorate = 0;

  const createFase = (
    rowIndex: number,
    titoloOriginale: string,
    titoloPulito: string,
    codiceFase: string | null,
  ): InternalFase => {
    const f: InternalFase = {
      index: fasi.length,
      rowIndex,
      codiceFase,
      titoloOriginale,
      titoloPulito,
      voci: [],
      totaleCalcolato: 0,
      totaleFile: null,
      totaleCoerente: true,
    };
    fasi.push(f);
    return f;
  };

  for (let r = headerRowIndex + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const nonEmptyCells = row
      .map((c, idx) => ({ idx, text: cleanCellMultiline(c), inline: cleanCellInline(c) }))
      .filter((c) => c.inline.length > 0);

    if (nonEmptyCells.length === 0) {
      righeIgnorate++;
      continue;
    }

    const codRaw = cleanCellInline(getCol(row, "codice"));
    const descMulti = cleanCellMultiline(getCol(row, "descrizione"));
    const descInline = cleanCellInline(descMulti);
    const misRaw = cleanCellInline(getCol(row, "misure"));
    const umRaw = cleanCellInline(getCol(row, "unita_misura"));
    const qtyRaw = cleanCellInline(getCol(row, "quantita"));
    const prezzoRaw = cleanCellInline(getCol(row, "prezzo"));
    const importoRaw = cleanCellInline(getCol(row, "importo"));
    const totaleRaw = cleanCellInline(getCol(row, "totale"));

    const hasMeasureData = Boolean(misRaw || umRaw || qtyRaw || prezzoRaw || importoRaw);

    // Un importo isolato è un totale, mai una misura della voce precedente.
    if (!codRaw && !descInline && !misRaw && !umRaw && !qtyRaw && !prezzoRaw && nonEmptyCells.length === 1) {
      const cell = nonEmptyCells[0]!;
      const value = parseItalianNumber(cell.inline).value;
      if (value !== null) {
        const moreItems = rows.slice(r + 1).some((candidate) => {
          const code = cleanCellInline(getCol(candidate, "codice"));
          return Boolean(code && !NOTE_CODE_RE.test(code));
        });
        const moreIsolatedTotals = rows.slice(r + 1).some((candidate) => {
          const populated = candidate.filter((c) => cleanCellInline(c));
          return populated.length === 1 && !getCol(candidate, "codice") &&
            !getCol(candidate, "descrizione") && !getCol(candidate, "quantita") &&
            !getCol(candidate, "unita_misura") && !getCol(candidate, "misure") &&
            !getCol(candidate, "prezzo") && parseItalianNumber(populated[0]).value !== null;
        });
        if (!moreItems && !moreIsolatedTotals) {
          totaliGeneraliFile.push({ label: "Totale generale", valore: value });
          afterGrandTotal = true;
        } else if (currentFase) currentFase.totaleFile = value;
        currentVoce = null;
        righeIgnorate++;
        continue;
      }
    }

    // 1. Righe TOTALE / SUBTOTALE
    const totalCell = nonEmptyCells.find((c) => /^(?:TOTALE|SUBTOTALE|IMPORTO\s+TOTALE)\b/i.test(c.inline));
    if (totalCell) {
      const totalVal = extractRowTotalNumber(row, mapping);
      const isPhaseTotalByCod = /^FASE\s*\d+/i.test(codRaw) || /^CAT(?:EGORIA)?\s*\d+/i.test(codRaw);
      const isGrandTotalLabel =
        /TOTALE\s+(?:GENERALE|COMPLESSIVO|COMPUTO|OPERE\s+EDILI|LAVORI|A\s+CORPO|FINALE)/i.test(totalCell.inline) ||
        (!isPhaseTotalByCod &&
          mapping.descrizione !== null &&
          totalCell.idx > mapping.descrizione);

      if (isPhaseTotalByCod || (currentFase && !isGrandTotalLabel && !afterGrandTotal)) {
        if (currentFase && totalVal !== null) {
          currentFase.totaleFile = totalVal;
        }
        currentVoce = null;
      } else {
        if (totalVal !== null) {
          totaliGeneraliFile.push({ label: totalCell.inline, valore: totalVal });
        }
        currentVoce = null;
        afterGrandTotal = true;
      }
      righeIgnorate++;
      continue;
    }

    // 2. Se siamo dopo il TOTALE GENERALE, ignora note/opere escluse in fondo a meno che inizi una nuova FASE esplicita
    const firstText = nonEmptyCells[0]?.inline ?? "";
    const explicitPhaseText = codRaw || descInline || firstText;
    const explicitPhaseMatch =
      !hasMeasureData && !totaleRaw ? explicitPhaseText.match(EXPLICIT_PHASE_RE) : null;

    if (afterGrandTotal && !explicitPhaseMatch) {
      righeIgnorate++;
      continue;
    }

    // 3. Banner / righe di servizio ignorate (es. "EDIFICIO", "RIPORTO")
    if (!hasMeasureData && !totaleRaw && nonEmptyCells.length === 1 && IGNORED_BANNER_RE.test(firstText)) {
      righeIgnorate++;
      continue;
    }

    // 4. Righe nota (NB01, NB02, NOTA...) senza dati di misura/prezzo
    if (codRaw && NOTE_CODE_RE.test(codRaw) && !hasMeasureData && !totaleRaw) {
      righeIgnorate++;
      currentVoce = null;
      continue;
    }

    // 5. Intestazione di fase / categoria esplicita (es. "FASE 00 - ACCANTIERAMENTO...")
    if (explicitPhaseMatch) {
      const prefix = cleanCellInline(`${explicitPhaseMatch[1] ?? ""} ${explicitPhaseMatch[2] ?? ""}`);
      const restFromCell = cleanCellInline(explicitPhaseMatch[3] ?? explicitPhaseMatch[4] ?? "");
      const rest = restFromCell || (codRaw && descInline ? descInline : "");
      const titoloPulito = rest || explicitPhaseText;
      const titoloOriginale = rest && prefix ? `${prefix} - ${rest}` : explicitPhaseText;
      afterGrandTotal = false;
      currentFase = createFase(r, titoloOriginale, titoloPulito, prefix || null);
      currentVoce = null;
      continue;
    }

    if (/^\d+$/.test(codRaw) && descInline && !hasMeasureData && !totaleRaw) {
      const next = rows.slice(r + 1).find((candidate) => cleanCellInline(getCol(candidate, "codice")));
      if (next && cleanCellInline(getCol(next, "codice")).startsWith(`${codRaw}.`)) {
        currentFase = createFase(r, `${codRaw} - ${descInline}`, descInline, codRaw);
        currentVoce = null;
        continue;
      }
    }

    // 6. Titolo di macrovoce in MAIUSCOLO senza codice e senza misure/quantità (quando non è una nota)
    if (
      !codRaw &&
      !hasMeasureData &&
      !totaleRaw &&
      descInline &&
      isMostlyUppercaseTitle(descInline) &&
      !currentVoce
    ) {
      currentFase = createFase(r, descInline, descInline, null);
      currentVoce = null;
      continue;
    }

    // 7. Nuova VOCE con codice
    if (codRaw) {
      originalCounts.set(codRaw, (originalCounts.get(codRaw) ?? 0) + 1);
      if (!currentFase) {
        currentFase = createFase(r, "Voci computo", "Voci computo", null);
      }
      const fase = currentFase;
      const descrizione = descMulti || codRaw;
      const qtyParsed = parseItalianNumber(qtyRaw);
      const prezzoParsed = parseItalianNumber(prezzoRaw);
      const impParsed = parseItalianNumber(importoRaw);
      const hasOwnQty = Boolean(qtyRaw) && !qtyParsed.invalid && qtyParsed.value !== null;
      const stato = statoPrezzo(prezzoRaw, importoRaw);

      const voce: InternalVoce = {
        key: `f${fase.index}-v${fase.voci.length}-r${r}`,
        rowIndex: r,
        faseIndex: fase.index,
        faseTitolo: fase.titoloOriginale,
        codice: codRaw,
        titoloBreve: buildTitoloBreve(descrizione),
        descrizione,
        unitaMisura: umRaw || null,
        misura: misRaw || null,
        quantita: hasOwnQty && qtyParsed.value !== null ? qtyParsed.value : 0,
        quantitaRaw: qtyRaw,
        prezzoUnitario:
          stato ? 0 : prezzoRaw && !prezzoParsed.invalid && prezzoParsed.value !== null
            ? prezzoParsed.value
            : null,
        prezzoRaw,
        importoFile:
          importoRaw && !impParsed.invalid && impParsed.value !== null ? impParsed.value : null,
        importoCalcolato: 0,
        dettagli: [],
        issues: [],
        ...(stato ? { statoPrezzo: stato } : {}),
        hasOwnQty,
        prezzoMadre: stato ? 0 : prezzoParsed.value,
        hasOwnQtyInvalid: Boolean(qtyRaw) && qtyParsed.invalid,
        hasPrezzoInvalid: !stato && Boolean(prezzoRaw) && prezzoParsed.invalid,
        hasOwnMeasurementRow: Boolean(qtyRaw || umRaw || misRaw),
      };
      fase.voci.push(voce);
      currentVoce = voce;
      continue;
    }

    // 8. Sotto-riga senza codice sotto una voce attiva
    if (currentVoce) {
      if (hasMeasureData) {
        const qtyParsed = parseItalianNumber(qtyRaw);
        const prezzoParsed = parseItalianNumber(prezzoRaw);
        const impParsed = parseItalianNumber(importoRaw);
        const stato = statoPrezzo(prezzoRaw, importoRaw);

        if (descInline) {
          // Riga di dettaglio/misura con descrizione (es. "Pareti esterne...", "Tramezze", "Piano terra")
          currentVoce.dettagli.push({
            rowIndex: r,
            descrizione: descInline,
            misura: misRaw || null,
            unita_misura: umRaw || null,
            quantita: !qtyParsed.invalid ? qtyParsed.value : null,
            quantitaRaw: qtyRaw,
            quantitaInvalida: Boolean(qtyRaw) && qtyParsed.invalid,
            prezzoRaw,
            importoFile: impParsed.value,
            ...(stato ? { statoPrezzo: stato } : {}),
          });
          if (!currentVoce.unitaMisura && umRaw) currentVoce.unitaMisura = umRaw;
          if (
            currentVoce.prezzoUnitario === null &&
            prezzoRaw &&
            !prezzoParsed.invalid &&
            prezzoParsed.value !== null
          ) {
            currentVoce.prezzoUnitario = prezzoParsed.value;
            currentVoce.prezzoRaw = prezzoRaw;
          } else if (!stato && prezzoRaw && prezzoParsed.invalid) {
            currentVoce.hasPrezzoInvalid = true;
          }
          if (importoRaw && !impParsed.invalid && impParsed.value !== null) {
            currentVoce.importoFile = round2((currentVoce.importoFile ?? 0) + impParsed.value);
          }
        } else {
          // Riga di misura/quantità senza descrizione (completa la voce soprastante)
          if (!currentVoce.hasOwnMeasurementRow) {
            if (umRaw) currentVoce.unitaMisura = umRaw;
            if (misRaw) currentVoce.misura = misRaw;
            if (qtyRaw) {
              currentVoce.quantitaRaw = qtyRaw;
              if (qtyParsed.invalid) {
                currentVoce.hasOwnQtyInvalid = true;
              } else if (qtyParsed.value !== null) {
                currentVoce.quantita = qtyParsed.value;
                currentVoce.hasOwnQty = true;
              }
            }
            if (stato) {
              currentVoce.statoPrezzo = stato;
              currentVoce.prezzoUnitario = 0;
            } else if (prezzoRaw) {
              currentVoce.prezzoRaw = prezzoRaw;
              if (prezzoParsed.invalid) {
                currentVoce.hasPrezzoInvalid = true;
              } else if (prezzoParsed.value !== null) {
                currentVoce.prezzoUnitario = prezzoParsed.value;
              }
            }
            if (importoRaw && !impParsed.invalid && impParsed.value !== null) {
              currentVoce.importoFile = impParsed.value;
            }
            currentVoce.hasOwnMeasurementRow = true;
          } else if (qtyRaw || misRaw) {
            // Ulteriore riga di misura anonima sulla stessa voce → conservala come dettaglio
            currentVoce.dettagli.push({
              rowIndex: r,
              descrizione: `Misura ${currentVoce.dettagli.length + 1}`,
              misura: misRaw || null,
              unita_misura: umRaw || currentVoce.unitaMisura,
              quantita: !qtyParsed.invalid ? qtyParsed.value : null,
              quantitaRaw: qtyRaw,
              quantitaInvalida: Boolean(qtyRaw) && qtyParsed.invalid,
              prezzoRaw,
              importoFile: impParsed.value,
              ...(stato ? { statoPrezzo: stato } : {}),
            });
          }
        }
        continue;
      }

      // Continuazione testuale della descrizione (es. seconda riga voce 023 FASE 06)
      if (descMulti && !isMostlyUppercaseTitle(descMulti)) {
        currentVoce.descrizione = `${currentVoce.descrizione}\n${descMulti}`;
        continue;
      }
    }

    // 9. Altro testo maiuscolo senza voce attiva → possibile macrovoce (verrà scartata se resta vuota)
    if (!codRaw && !hasMeasureData && !totaleRaw && nonEmptyCells.length === 1 && isMostlyUppercaseTitle(firstText)) {
      currentFase = createFase(r, firstText, firstText, null);
      currentVoce = null;
      continue;
    }

    righeIgnorate++;
  }

  // Post-processing: scarta fasi vuote (es. titoli/note in fondo senza voci), calcola somme e issue
  const nonEmptyFasi: ComputoParsedFase[] = [];
  let grandTotal = 0;

  for (const fase of fasi) {
    if (fase.voci.length === 0) {
      righeIgnorate++;
      continue;
    }
    const faseIdx = nonEmptyFasi.length;
    let faseTot = 0;

    fase.voci = fase.voci.flatMap((v) => {
      if (!v.dettagli.length) return [v];
      const signatures = new Set(v.dettagli.map((d) => JSON.stringify([
        d.unita_misura ?? v.unitaMisura,
        parseItalianNumber(d.prezzoRaw).value ?? v.prezzoMadre,
        d.statoPrezzo ?? v.statoPrezzo,
      ])));
      if (signatures.size <= 1 && !v.dettagli.some((d) => d.statoPrezzo === "da_quotare")) {
        const stato = v.dettagli[0]?.statoPrezzo ?? v.statoPrezzo;
        if (stato) { v.statoPrezzo = stato; v.prezzoUnitario = 0; v.hasPrezzoInvalid = false; }
        return [v];
      }
      return v.dettagli.map((d, index): InternalVoce => {
        const descrizione = `${v.descrizione}\n${d.descrizione}`;
        const stato = d.statoPrezzo ?? v.statoPrezzo;
        const parsedPrice = parseItalianNumber(d.prezzoRaw);
        return {
          ...v, rowIndex: d.rowIndex, codice: v.codice ? `${v.codice}.${index + 1}` : null,
          descrizione, titoloBreve: buildTitoloBreve(descrizione),
          unitaMisura: d.unita_misura ?? v.unitaMisura, misura: d.misura,
          quantita: d.quantita ?? 0, quantitaRaw: d.quantitaRaw,
          hasOwnQty: d.quantita !== null, hasOwnQtyInvalid: d.quantitaInvalida,
          prezzoUnitario: stato ? 0 : parsedPrice.value ?? v.prezzoMadre,
          prezzoRaw: d.prezzoRaw || (v.prezzoMadre !== null ? v.prezzoRaw : ""),
          hasPrezzoInvalid: !stato && (d.prezzoRaw ? parsedPrice.invalid : v.hasPrezzoInvalid),
          importoFile: d.importoFile ?? null, dettagli: [],
          ...(stato ? { statoPrezzo: stato } : {}),
        };
      });
    });

    const vociOut: ComputoParsedVoce[] = fase.voci.map((v, vIdx) => {
      let quantita = v.quantita;
      let hasQtyValue = v.hasOwnQty;

      if (v.dettagli.length > 0 && !v.hasOwnQty) {
        const validDettagli = v.dettagli.filter((d) => d.quantita !== null && !d.quantitaInvalida);
        if (validDettagli.length > 0) {
          quantita = round4(validDettagli.reduce((acc, d) => acc + (d.quantita ?? 0), 0));
          hasQtyValue = true;
        }
      }

      const prezzo = v.prezzoUnitario ?? 0;
      const importoCalcolato = round2(quantita * prezzo);
      faseTot = round2(faseTot + importoCalcolato);

      const issues: ComputoVoceIssue[] = [];
      if (v.hasOwnQtyInvalid || v.dettagli.some((d) => d.quantitaInvalida)) {
        issues.push("quantita_non_numerica");
      } else if (!hasQtyValue) {
        issues.push("quantita_mancante");
      }
      if (v.hasPrezzoInvalid) {
        issues.push("prezzo_non_numerico");
      } else if (v.prezzoUnitario === null) {
        issues.push("prezzo_mancante");
      }
      if (!v.unitaMisura) {
        issues.push("um_mancante");
      }
      if (v.importoFile !== null && Math.abs(round2(importoCalcolato - v.importoFile)) > 0.05) issues.push("importo_discordante");

      return {
        key: `f${faseIdx}-v${vIdx}-r${v.rowIndex}`,
        rowIndex: v.rowIndex,
        faseIndex: faseIdx,
        faseTitolo: fase.titoloOriginale,
        codice: v.codice,
        titoloBreve: v.titoloBreve,
        descrizione: v.descrizione,
        unitaMisura: v.unitaMisura,
        misura: v.misura,
        quantita,
        quantitaRaw: v.quantitaRaw,
        prezzoUnitario: v.prezzoUnitario,
        prezzoRaw: v.prezzoRaw,
        importoFile: v.importoFile,
        importoCalcolato,
        dettagli: v.dettagli,
        issues,
        ...(v.statoPrezzo ? { statoPrezzo: v.statoPrezzo } : {}),
      };
    });

    grandTotal = round2(grandTotal + faseTot);
    const totaleCoerente =
      fase.totaleFile === null ? true : Math.abs(faseTot - fase.totaleFile) <= 0.05;

    nonEmptyFasi.push({
      index: faseIdx,
      rowIndex: fase.rowIndex,
      codiceFase: fase.codiceFase,
      titoloOriginale: fase.titoloOriginale,
      titoloPulito: fase.titoloPulito,
      voci: vociOut,
      totaleCalcolato: faseTot,
      totaleFile: fase.totaleFile,
      totaleCoerente,
    });
  }

  const totaleFileCoerente =
    totaliGeneraliFile.length === 0
      ? true
      : totaliGeneraliFile.some((t) => Math.abs(grandTotal - t.valore) <= 0.05);

  const counts = new Map<string, number>();
  for (const v of nonEmptyFasi.flatMap((f) => f.voci)) if (v.codice) counts.set(v.codice, (counts.get(v.codice) ?? 0) + 1);
  const codiciRipetuti = [...new Set([...originalCounts, ...counts].filter(([, count]) => count > 1).map(([code]) => code))];
  if (codiciRipetuti.length) warnings.push(`Codici ripetuti: ${codiciRipetuti.join(", ")}. Tutte le voci saranno importate separatamente.`);

  return {
    metadata,
    headerRowIndex,
    headers,
    mapping,
    fasi: nonEmptyFasi,
    totaleCalcolato: grandTotal,
    totaliGeneraliFile,
    totaleFileCoerente,
    righeIgnorate,
    warnings,
    codiciRipetuti,
  };
}

function normCompact(text: string): string {
  return normalizeCatalogoText(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Abbina una fase del computo a una macrovoce attiva del catalogo
 * usando solo descrizione normalizzata e sinonimi (nessuna AI in A2).
 */
export function matchMacrovoceCatalogo(
  faseTitoloPulito: string,
  macrovoci: Array<Pick<CatalogoMacrovoce, "id" | "descrizione" | "sinonimi" | "archived_at">>,
): { macrovoceId: string; matchedBy: "descrizione" | "sinonimo" } | null {
  const targetExact = normalizeCatalogoText(faseTitoloPulito);
  const targetCompact = normCompact(faseTitoloPulito);
  if (!targetExact) return null;

  const active = macrovoci.filter((m) => !m.archived_at);

  // 1. Corrispondenza esatta su descrizione
  for (const m of active) {
    if (normalizeCatalogoText(m.descrizione) === targetExact || normCompact(m.descrizione) === targetCompact) {
      return { macrovoceId: m.id, matchedBy: "descrizione" };
    }
  }

  // 2. Corrispondenza esatta su sinonimi
  for (const m of active) {
    for (const s of m.sinonimi ?? []) {
      if (normalizeCatalogoText(s) === targetExact || normCompact(s) === targetCompact) {
        return { macrovoceId: m.id, matchedBy: "sinonimo" };
      }
    }
  }

  // 3. Corrispondenza parziale su descrizione o sinonimo più lungo (>= 5 caratteri)
  let best: { macrovoceId: string; matchedBy: "descrizione" | "sinonimo"; score: number } | null = null;
  for (const m of active) {
    const dComp = normCompact(m.descrizione);
    if (dComp.length >= 5 && (targetCompact.includes(dComp) || dComp.startsWith(targetCompact) && targetCompact.length >= 5)) {
      if (!best || dComp.length > best.score) {
        best = { macrovoceId: m.id, matchedBy: "descrizione", score: dComp.length };
      }
    }
    for (const s of m.sinonimi ?? []) {
      const sComp = normCompact(s);
      if (sComp.length >= 5 && (targetCompact.includes(sComp) || (sComp.includes(targetCompact) && targetCompact.length >= 5))) {
        if (!best || sComp.length > best.score) {
          best = { macrovoceId: m.id, matchedBy: "sinonimo", score: sComp.length };
        }
      }
    }
  }

  return best ? { macrovoceId: best.macrovoceId, matchedBy: best.matchedBy } : null;
}

/** Legge un File .csv, .xlsx o .xls nel browser restituendo i fogli come matrici di stringhe. */
export async function readSpreadsheetFile(file: File): Promise<{
  sheets: Array<{ name: string; rows: string[][] }>;
}> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".csv") || file.type === "text/csv") {
    const text = await file.text();
    return { sheets: [{ name: file.name, rows: parseCsvMatrix(text) }] };
  }

  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    const XLSX = await import("xlsx");
    const buffer = await file.arrayBuffer();
    const wb = XLSX.read(buffer, { type: "array", raw: false });
    const sheets = wb.SheetNames.map((name) => {
      const sheet = wb.Sheets[name];
      if (!sheet) return { name, rows: [] as string[][] };
      const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        raw: false,
        defval: "",
      });
      const rows = rawRows.map((r) =>
        Array.isArray(r) ? r.map((cell) => (cell == null ? "" : String(cell))) : [],
      );
      return { name, rows };
    }).filter((s) => s.rows.length > 0);

    if (sheets.length === 0) {
      throw new Error("Il file Excel non contiene fogli con dati.");
    }
    return { sheets };
  }

  throw new Error("Formato non supportato. Carica un file .xlsx, .xls o .csv.");
}