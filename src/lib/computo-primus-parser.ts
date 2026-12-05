import {
  buildTitoloBreve,
  cleanCellInline,
  cleanCellMultiline,
  emptyColumnMapping,
  parseItalianNumber,
  type ComputoCoerenzaCategoria,
  type ComputoCoerenzaRiepilogo,
  type ComputoConfidence,
  type ComputoMetadata,
  type ComputoParsedFase,
  type ComputoParsedVoce,
  type ComputoParseResult,
  type ComputoVoceIssue,
} from "@/lib/computo-parser";

export const PRIMUS_MAX_PAGES = 120;
export const PRIMUS_MAX_BYTES = 15 * 1024 * 1024;

export type PrimusAmbiguousBlock = {
  pageStart: number;
  pageEnd: number;
  reason: string;
  currentCategory: string | null;
  text: string;
};

export type PrimusParseOutput = {
  isScanned: boolean;
  result: ComputoParseResult;
  ambiguousBlocks: PrimusAmbiguousBlock[];
  parserVociCount: number;
  aiVociCount: number;
};

type PageLine = {
  pageNumber: number;
  lineIndex: number;
  text: string;
};

type SummaryCategory = {
  catNumber: number;
  titolo: string;
  totaleRiepilogo: number | null;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Rileva se il PDF è probabilmente scansionato (privo di testo digitale selezionabile). */
export function isScannedPdfPages(pages: string[]): boolean {
  if (pages.length === 0) return true;
  const totalNonWs = pages.reduce((acc, p) => acc + p.replace(/\s+/g, "").length, 0);
  if (totalNonWs < 80) return true;
  if (pages.length >= 2 && totalNonWs / pages.length < 25) return true;
  return false;
}

function normalizeHeaderSignature(line: string): string {
  return line
    .replace(/pag\.?\s*\d+/gi, "pag.")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Trova le intestazioni di pagina ripetute (es. intestazione studio tecnico su >= 3 pagine). */
function detectRepeatedTopHeaders(pages: string[]): Set<string> {
  const counts = new Map<string, number>();
  for (const page of pages) {
    const lines = page
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 4);
    const seenInPage = new Set<string>();
    for (const l of lines) {
      const sig = normalizeHeaderSignature(l);
      if (sig.length < 8 || seenInPage.has(sig)) continue;
      seenInPage.add(sig);
      counts.set(sig, (counts.get(sig) ?? 0) + 1);
    }
  }
  const threshold = Math.min(3, Math.max(2, Math.floor(pages.length / 2)));
  const repeated = new Set<string>();
  for (const [sig, count] of counts.entries()) {
    if (count >= threshold) repeated.add(sig);
  }
  return repeated;
}

function extractPrimusMetadata(pages: string[]): ComputoMetadata {
  const p1Lines = (pages[0] ?? "")
    .split(/\r?\n/)
    .map((l) => cleanCellInline(l))
    .filter(Boolean);

  let committente: string | null = null;
  let progetto: string | null = null;
  let dataRiferimento: string | null = null;

  // Cerca COMMITTENTE su tutte le pagine (nel piè di pagina PriMus è sempre esplicito)
  for (const page of pages) {
    for (const raw of page.split(/\r?\n/)) {
      const m = raw.trim().match(/^COMMITTENTE:\s*(.+)$/i);
      if (m && m[1]) {
        const cleaned = cleanCellInline(m[1].replace(/\[.*$/g, ""));
        if (cleaned) {
          committente = cleaned;
          break;
        }
      }
    }
    if (committente) break;
  }

  // Estrai data e oggetto dalla pagina 1
  for (let i = 0; i < p1Lines.length; i++) {
    const line = p1Lines[i] ?? "";
    const oggInline = line.match(/^OGGETTO:\s*(.+)$/i);
    if (oggInline && oggInline[1]) {
      progetto = cleanCellInline(oggInline[1]);
    }
    if (
      !dataRiferimento &&
      (/^[A-Za-zÀ-ÿ\s'.]+,\s*\d{1,2}\/\d{1,2}\/\d{4}$/.test(line) ||
        /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(line))
    ) {
      dataRiferimento = line;
    }
  }

  // Nei PDF PriMus "OGGETTO:" è spesso etichetta separata e il valore appare dopo data / "pag. 1"
  if (!progetto && p1Lines.length > 0) {
    const dateIdx = dataRiferimento ? p1Lines.indexOf(dataRiferimento) : -1;
    const computoIdx = p1Lines.findIndex((l) => /^COMPUTO\s+METRICO/i.test(l));
    const startIdx = Math.max(dateIdx, computoIdx) + 1;
    const candidates: string[] = [];
    for (let i = startIdx; i < p1Lines.length; i++) {
      const l = p1Lines[i] ?? "";
      if (/^(?:IL\s+TECNICO|pag\.\s*\d+|PriMus\s+by|OGGETTO:|COMMITTENTE:)/i.test(l)) continue;
      if (committente && l.toLowerCase() === committente.toLowerCase()) break;
      if (l.length >= 10) candidates.push(l);
    }
    if (candidates.length > 0) {
      progetto = candidates.join(" ");
    }
  }

  return { progetto, committente, dataRiferimento };
}

const NOISE_LINE_PATTERNS: RegExp[] = [
  /^PriMus\s+by\b/i,
  /^Num\.Ord\.\b/i,
  /^TARIFFA\s+DESIGNAZIONE\b/i,
  /^par\.ug\.\s+lung\.\s+larg\./i,
  /^R\s*I\s*P\s*O\s*R\s*T\s*O\b/i,
  /^A\s*R\s*I\s*P\s*O\s*R\s*T\s*A\s*R\s*E\b/i,
  /^COMMITTENTE:\s*/i,
  /^LAVORI\s+A\s+(?:MISURA|CORPO)\s*$/i,
  /^Parziale\s+LAVORI\b/i,
  /^T\s*O\s*T\s*A\s*L\s*E\s+euro\b/i,
  /^TOTALE$/i,
  /^-{5,}\s*$/,
  /^pag\.?\s*\d+$/i,
];

function isNoiseLine(line: string, repeatedHeaders: Set<string>): boolean {
  if (!line) return true;
  if (repeatedHeaders.has(normalizeHeaderSignature(line))) return true;
  return NOISE_LINE_PATTERNS.some((re) => re.test(line));
}

const CAT_HEADER_RE = /^(.+?)\s*\(\s*Cat\.?\s*(\d+)\s*\)\s*$/i;
const SOMMANO_SUBTOTAL_RE = /^Sommano\s+(?:positivi|negativi)\b/i;
const SOMMANO_LINE_RE = /^SOMMANO\s+(.+)$/;
const TRAILING_NUM_RE = /([+-]?\d[\d.´']*,\d+)/g;
const DATE_PREFIX_RE = /^(\d{2}\/\d{2}\/\d{4})(?:\s+(.*))?$/;
const ITEM_START_RE = /^(\d{1,4})\s+(.+)$/;

/** Verifica se un token all'inizio della riga 2 è un codice tariffa PriMus (es. 0, 033421b, SR5016, 16.02.F.05.A, 6.2.9). */
function extractTariffaPrefix(line: string): { tariffa: string; rest: string } | null {
  const m = line.match(/^([A-Za-z0-9][A-Za-z0-9._/-]{0,24})(?:\s+(.*))?$/);
  if (!m || !m[1]) return null;
  const tok = m[1];
  // Deve contenere almeno una cifra e non essere una data DD/MM/YYYY né un numero decimale con virgola
  if (!/\d/.test(tok)) return null;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(tok)) return null;
  if (tok.includes(",")) return null;
  // Escludi dimensioni tipo "110x110" o unità tipo "30mA" o "3F+N"
  if (/^\d+(?:mm|cm|mq|mc|kg|kw|v|a|hz|db)$/i.test(tok)) return null;
  return { tariffa: tok, rest: (m[2] ?? "").trim() };
}

/** Rileva righe di misura PriMus (numeriche, Vedi voce n°, Sommano positivi/negativi, misure etichettate). */
function isMeasurementLine(line: string): boolean {
  // Solo numeri/decimali/segni (es. "1,00", "2,00 10,40 2,950 61,36", "-2,00 3,50 2,300 3,000 -48,30")
  if (/^(?:[+-]?\d[\d.´']*,\d+\s*)+$/.test(line)) return true;
  if (/^Vedi\s+voce\s+n[°o.]?\s*\d+/i.test(line)) return true;
  if (/^Sommano\s+(?:positivi|negativi)\b/i.test(line)) return true;
  // Riga breve di misura con etichetta + numero decimale in coda (es. "piano terra 128,00", "mesi 18,00", "PT 2,00 10,40 2,950 61,36")
  if (
    line.length <= 95 &&
    /(?:^|\s)[+-]?\d[\d.´']*,\d{2,3}$/.test(line) &&
    !/[.;:]$/.test(line) &&
    !/\b(?:cm|mm|mq|mc|kg|kw|ml|euro|€)\s*[+-]?\d[\d.´']*,\d{2,3}$/i.test(line)
  ) {
    return true;
  }
  return false;
}

function parseSommanoLine(line: string): {
  unitaMisura: string | null;
  quantita: number | null;
  quantitaRaw: string;
  prezzoUnitario: number | null;
  prezzoRaw: string;
  importoFile: number | null;
  valid: boolean;
} {
  const m = line.match(SOMMANO_LINE_RE);
  if (!m || !m[1]) {
    return {
      unitaMisura: null,
      quantita: null,
      quantitaRaw: "",
      prezzoUnitario: null,
      prezzoRaw: "",
      importoFile: null,
      valid: false,
    };
  }
  const body = m[1].trim();
  // Estrai i numeri decimali alla fine della riga (1: qtà; 2: qtà+prezzo; 3: qtà+prezzo+importo)
  const tailMatch = body.match(/^(.*?)\s+((?:[+-]?\d[\d.´']*,\d+(?:\s+|$)){1,3})$/);
  if (!tailMatch) {
    // Fallback: anche interi senza virgola
    const intMatch = body.match(/^(.*?)\s+([+-]?\d[\d.´']*)$/);
    if (!intMatch) {
      return {
        unitaMisura: body || null,
        quantita: null,
        quantitaRaw: "",
        prezzoUnitario: null,
        prezzoRaw: "",
        importoFile: null,
        valid: false,
      };
    }
    const qParsed = parseItalianNumber(intMatch[2]);
    return {
      unitaMisura: cleanCellInline(intMatch[1]) || null,
      quantita: qParsed.value,
      quantitaRaw: intMatch[2] ?? "",
      prezzoUnitario: null,
      prezzoRaw: "",
      importoFile: null,
      valid: !qParsed.invalid && qParsed.value !== null,
    };
  }

  const um = cleanCellInline(tailMatch[1]) || null;
  const numsRaw = (tailMatch[2] ?? "").trim().split(/\s+/).filter(Boolean);
  const qRaw = numsRaw[0] ?? "";
  const qParsed = parseItalianNumber(qRaw);
  let prezzoUnitario: number | null = null;
  let prezzoRaw = "";
  let importoFile: number | null = null;

  if (numsRaw.length >= 3) {
    prezzoRaw = numsRaw[1] ?? "";
    const pParsed = parseItalianNumber(prezzoRaw);
    const iParsed = parseItalianNumber(numsRaw[2]);
    if (!pParsed.invalid && pParsed.value !== null) prezzoUnitario = pParsed.value;
    if (!iParsed.invalid && iParsed.value !== null) importoFile = iParsed.value;
  } else if (numsRaw.length === 2) {
    prezzoRaw = numsRaw[1] ?? "";
    const pParsed = parseItalianNumber(prezzoRaw);
    if (!pParsed.invalid && pParsed.value !== null) prezzoUnitario = pParsed.value;
  }

  return {
    unitaMisura: um,
    quantita: qParsed.value,
    quantitaRaw: qRaw,
    prezzoUnitario,
    prezzoRaw,
    importoFile,
    valid: !qParsed.invalid && qParsed.value !== null,
  };
}

function parseSummarySection(lines: PageLine[]): {
  categories: SummaryCategory[];
  totaleCategorie: number | null;
  totaleGenerale: number | null;
} {
  const categories: SummaryCategory[] = [];
  let totaleCategorie: number | null = null;
  let totaleGenerale: number | null = null;
  let inFinal = false;

  for (const l of lines) {
    const text = l.text;
    if (/^RIEPILOGO\s+FINALE/i.test(text)) {
      inFinal = true;
      continue;
    }
    const totCatM = text.match(/^Totale\s+CATEGORIE\s+euro\s*(.*)$/i);
    if (totCatM) {
      const numM = (totCatM[1] ?? "").match(TRAILING_NUM_RE);
      if (numM && numM[0]) {
        const parsed = parseItalianNumber(numM[0]);
        if (!parsed.invalid && parsed.value !== null) totaleCategorie = parsed.value;
      }
      continue;
    }
    const impLavM = text.match(/^(?:Importo\s+dei\s+Lavori|TOTALE\s+GENERALE)\s+euro\s*(.*)$/i);
    if (impLavM) {
      const numM = (impLavM[1] ?? "").match(TRAILING_NUM_RE);
      if (numM && numM[0]) {
        const parsed = parseItalianNumber(numM[0]);
        if (!parsed.invalid && parsed.value !== null) {
          if (/Importo\s+dei\s+Lavori/i.test(text) || totaleGenerale === null) {
            totaleGenerale = parsed.value;
          }
        }
      }
      continue;
    }
    if (inFinal) continue;

    const catM = text.match(/^(\d{2,3})\s+(.+?)(?:\s+([+-]?\d[\d.´']*,\d+))?\s*$/);
    if (catM && catM[1] && catM[2]) {
      const catNumber = Number(catM[1]);
      const titolo = cleanCellInline(catM[2]);
      let totaleRiepilogo: number | null = null;
      if (catM[3]) {
        const p = parseItalianNumber(catM[3]);
        if (!p.invalid && p.value !== null) totaleRiepilogo = p.value;
      }
      if (catNumber > 0 && titolo && !categories.some((c) => c.catNumber === catNumber)) {
        categories.push({ catNumber, titolo, totaleRiepilogo });
      }
    }
  }

  return { categories, totaleCategorie, totaleGenerale };
}

type WorkingVoce = {
  numOrd: number;
  pageNumber: number;
  lineIndex: number;
  faseIndex: number;
  faseTitolo: string;
  tariffa: string | null;
  dataTariffa: string | null;
  descLines: string[];
  inMeasurements: boolean;
  linesAfterStart: number;
  closed: boolean;
  unitaMisura: string | null;
  quantita: number | null;
  quantitaRaw: string;
  prezzoUnitario: number | null;
  prezzoRaw: string;
  importoFile: number | null;
  confidence: ComputoConfidence;
  source: "parser" | "ai";
};

type WorkingFase = {
  index: number;
  catNumber: number | null;
  pageNumber: number;
  titoloOriginale: string;
  titoloPulito: string;
  voci: WorkingVoce[];
};

/**
 * Parser deterministico per computi metrici esportati in PDF da PriMus (ACCA).
 * Estrae categorie "(Cat N)", voci (Num.Ord., tariffa, descrizione multi-riga/multi-pagina,
 * quantità da SOMMANO), controllo coerenza col Riepilogo CATEGORIE e segnala eventuali blocchi ambigui per fallback AI.
 */
export function parsePrimusPdfPages(pages: string[]): PrimusParseOutput {
  if (isScannedPdfPages(pages)) {
    return {
      isScanned: true,
      result: {
        metadata: { progetto: null, committente: null, dataRiferimento: null },
        headerRowIndex: 0,
        headers: [],
        mapping: emptyColumnMapping(),
        fasi: [],
        totaleCalcolato: 0,
        totaliGeneraliFile: [],
        totaleFileCoerente: true,
        righeIgnorate: 0,
        warnings: [
          "Questo PDF non contiene testo selezionabile (sembra una scansione). Carica un PDF esportato direttamente da PriMus oppure il file Excel/CSV.",
        ],
        sourceFormat: "pdf_primus",
        totalPages: pages.length,
      },
      ambiguousBlocks: [],
      parserVociCount: 0,
      aiVociCount: 0,
    };
  }

  const metadata = extractPrimusMetadata(pages);
  const repeatedHeaders = detectRepeatedTopHeaders(pages);

  // Trova pagina di inizio corpo e pagina di inizio Riepilogo CATEGORIE / FINALE
  let bodyStartPage = 0;
  let summaryStartPage = pages.length;

  for (let p = 0; p < pages.length; p++) {
    const txt = pages[p] ?? "";
    if (bodyStartPage === 0 && (/\(\s*Cat\.?\s*\d+\s*\)/i.test(txt) || /Num\.Ord\./i.test(txt))) {
      bodyStartPage = p;
    }
    if (/Riepilogo\s+CATEGORIE/i.test(txt) || /RIEPILOGO\s+FINALE/i.test(txt)) {
      summaryStartPage = Math.min(summaryStartPage, p);
    }
  }

  // Costruisci stream di righe pulite del corpo e del riepilogo
  const bodyLines: PageLine[] = [];
  const summaryLines: PageLine[] = [];
  let righeIgnorate = 0;
  let sommanoRilevati = 0;

  for (let p = bodyStartPage; p < pages.length; p++) {
    const rawLines = (pages[p] ?? "").split(/\r?\n/);
    const inSummary = p >= summaryStartPage;
    for (let li = 0; li < rawLines.length; li++) {
      const text = cleanCellInline(rawLines[li]);
      if (isNoiseLine(text, repeatedHeaders)) {
        righeIgnorate++;
        continue;
      }
      if (inSummary) {
        summaryLines.push({ pageNumber: p + 1, lineIndex: li, text });
      } else {
        if (!SOMMANO_SUBTOTAL_RE.test(text) && SOMMANO_LINE_RE.test(text)) sommanoRilevati++;
        bodyLines.push({ pageNumber: p + 1, lineIndex: li, text });
      }
    }
  }

  const summary = parseSummarySection(summaryLines);

  const fasi: WorkingFase[] = [];
  let currentFase: WorkingFase | null = null;
  let currentVoce: WorkingVoce | null = null;
  let lastNumOrd = 0;
  const ambiguousPageSet = new Set<number>();

  const openFase = (pageNumber: number, titoloOriginale: string, titoloPulito: string, catNumber: number | null) => {
    const f: WorkingFase = {
      index: fasi.length,
      catNumber,
      pageNumber,
      titoloOriginale,
      titoloPulito,
      voci: [],
    };
    fasi.push(f);
    currentFase = f;
    return f;
  };

  for (let i = 0; i < bodyLines.length; i++) {
    const entry = bodyLines[i]!;
    const line = entry.text;

    // 1. Intestazione categoria "(Cat N)"
    const catMatch = line.match(CAT_HEADER_RE);
    if (catMatch && catMatch[1] && catMatch[2]) {
      if (currentVoce && !currentVoce.closed) {
        // Voce precedente non chiusa da SOMMANO: segna pagina come ambigua
        currentVoce.confidence = "bassa";
        ambiguousPageSet.add(currentVoce.pageNumber);
        ambiguousPageSet.add(entry.pageNumber);
        currentVoce = null;
      }
      const catNum = Number(catMatch[2]);
      const cleanTitle = cleanCellInline(catMatch[1]);
      openFase(entry.pageNumber, `${cleanTitle} (Cat ${catNum})`, cleanTitle, catNum);
      continue;
    }

    // 2. Chiusura voce con SOMMANO
    if (!SOMMANO_SUBTOTAL_RE.test(line) && SOMMANO_LINE_RE.test(line)) {
      const parsedSom = parseSommanoLine(line);
      if (currentVoce) {
        currentVoce.unitaMisura = parsedSom.unitaMisura;
        currentVoce.quantita = parsedSom.quantita;
        currentVoce.quantitaRaw = parsedSom.quantitaRaw;
        currentVoce.prezzoUnitario = parsedSom.prezzoUnitario;
        currentVoce.prezzoRaw = parsedSom.prezzoRaw;
        currentVoce.importoFile = parsedSom.importoFile;
        currentVoce.closed = true;
        if (!parsedSom.valid) {
          currentVoce.confidence = "bassa";
          ambiguousPageSet.add(entry.pageNumber);
        }
        currentVoce = null;
      } else {
        // SOMMANO orfano
        ambiguousPageSet.add(entry.pageNumber);
      }
      continue;
    }

    // 3. Inizio nuova voce (Num.Ord. intero progressivo)
    const itemMatch = line.match(ITEM_START_RE);
    if (itemMatch && itemMatch[1] && itemMatch[2]) {
      const candidateNum = Number(itemMatch[1]);
      const candidateDesc = itemMatch[2].trim();
      const looksLikeNextItem =
        candidateNum >= 1 &&
        !isMeasurementLine(line) &&
        (currentVoce === null
          ? candidateNum > lastNumOrd && (lastNumOrd === 0 || candidateNum <= lastNumOrd + 15)
          : candidateNum === lastNumOrd + 1 &&
            extractTariffaPrefix(bodyLines[i + 1]?.text ?? "") !== null);

      if (looksLikeNextItem) {
        if (currentVoce && !currentVoce.closed) {
          currentVoce.confidence = "bassa";
          ambiguousPageSet.add(currentVoce.pageNumber);
        }
        const fase =
          currentFase ?? openFase(entry.pageNumber, "Lavorazioni computo", "Lavorazioni computo", null);
        const voce: WorkingVoce = {
          numOrd: candidateNum,
          pageNumber: entry.pageNumber,
          lineIndex: i,
          faseIndex: fase.index,
          faseTitolo: fase.titoloOriginale,
          tariffa: null,
          dataTariffa: null,
          descLines: [candidateDesc],
          inMeasurements: false,
          linesAfterStart: 0,
          closed: false,
          unitaMisura: null,
          quantita: null,
          quantitaRaw: "",
          prezzoUnitario: null,
          prezzoRaw: "",
          importoFile: null,
          confidence: "alta",
          source: "parser",
        };
        fase.voci.push(voce);
        currentVoce = voce;
        lastNumOrd = candidateNum;
        continue;
      }
    }

    // 4. Righe interne alla voce corrente (tariffa, data, descrizione, misure)
    if (currentVoce) {
      currentVoce.linesAfterStart++;

      // Data tariffa DD/MM/YYYY all'inizio della riga (es. riga 3 o dopo cambio pagina)
      if (!currentVoce.dataTariffa && currentVoce.linesAfterStart <= 3) {
        const dateM = line.match(DATE_PREFIX_RE);
        if (dateM && dateM[1]) {
          currentVoce.dataTariffa = dateM[1];
          const rest = (dateM[2] ?? "").trim();
          if (rest && !isMeasurementLine(rest) && !currentVoce.inMeasurements) {
            currentVoce.descLines.push(rest);
          } else if (rest && isMeasurementLine(rest)) {
            currentVoce.inMeasurements = true;
          }
          continue;
        }
      }

      // Codice tariffa sulla riga 2 (prima riga dopo Num.Ord.)
      if (!currentVoce.tariffa && currentVoce.linesAfterStart === 1) {
        const tarM = extractTariffaPrefix(line);
        if (tarM) {
          currentVoce.tariffa = tarM.tariffa;
          if (tarM.rest) {
            if (isMeasurementLine(tarM.rest)) {
              currentVoce.inMeasurements = true;
            } else {
              currentVoce.descLines.push(tarM.rest);
            }
          }
          continue;
        }
      }

      if (currentVoce.inMeasurements || isMeasurementLine(line)) {
        currentVoce.inMeasurements = true;
        righeIgnorate++;
        continue;
      }

      currentVoce.descLines.push(line);
      continue;
    }

    righeIgnorate++;
  }

  if (currentVoce && !currentVoce.closed) {
    currentVoce.confidence = "bassa";
    ambiguousPageSet.add(currentVoce.pageNumber);
  }

  // Trasforma in ComputoParsedFase / ComputoParsedVoce
  const parsedFasi: ComputoParsedFase[] = [];
  let grandTotal = 0;
  const allNumOrds: number[] = [];

  for (const f of fasi) {
    if (f.voci.length === 0) continue;
    const faseIdx = parsedFasi.length;
    let faseTot = 0;

    const vociOut: ComputoParsedVoce[] = f.voci.map((v, vIdx) => {
      allNumOrds.push(v.numOrd);
      const fullDesc = cleanCellMultiline(v.descLines.join(" "));
      const qty = v.quantita ?? 0;
      const prezzo = v.prezzoUnitario ?? 0;
      const importoCalcolato = round2(qty * prezzo);
      faseTot = round2(faseTot + importoCalcolato);

      const issues: ComputoVoceIssue[] = [];
      if (!v.closed || v.quantita === null) {
        issues.push("quantita_mancante");
      }
      if (v.prezzoUnitario === null) {
        issues.push("prezzo_mancante");
      }
      if (!v.unitaMisura) {
        issues.push("um_mancante");
      }

      const codice = v.tariffa ? `${v.numOrd} / ${v.tariffa}` : String(v.numOrd);

      return {
        key: `pdf-f${faseIdx}-v${vIdx}-n${v.numOrd}`,
        rowIndex: v.lineIndex,
        faseIndex: faseIdx,
        faseTitolo: f.titoloOriginale,
        codice,
        titoloBreve: buildTitoloBreve(fullDesc || codice),
        descrizione: fullDesc || codice,
        unitaMisura: v.unitaMisura,
        misura: null,
        quantita: qty,
        quantitaRaw: v.quantitaRaw,
        prezzoUnitario: v.prezzoUnitario,
        prezzoRaw: v.prezzoRaw,
        importoFile: v.importoFile,
        importoCalcolato,
        dettagli: [],
        issues,
        confidence: v.confidence,
        source: v.source,
        pageNumber: v.pageNumber,
        numOrd: v.numOrd,
      };
    });

    grandTotal = round2(grandTotal + faseTot);
    const sumMatch =
      f.catNumber !== null ? summary.categories.find((sc) => sc.catNumber === f.catNumber) : undefined;
    const totaleFile = sumMatch?.totaleRiepilogo ?? null;
    const totaleCoerente = totaleFile === null ? true : Math.abs(faseTot - totaleFile) <= 0.05;

    parsedFasi.push({
      index: faseIdx,
      rowIndex: f.pageNumber,
      codiceFase: f.catNumber !== null ? `Cat ${f.catNumber}` : null,
      titoloOriginale: f.titoloOriginale,
      titoloPulito: f.titoloPulito,
      voci: vociOut,
      totaleCalcolato: faseTot,
      totaleFile,
      totaleCoerente,
      catNumber: f.catNumber,
      coerenzaNota: !totaleCoerente
        ? `Totale calcolato ${faseTot.toFixed(2)} € diverso dal riepilogo (${totaleFile?.toFixed(2)} €)`
        : null,
    });
  }

  // Controllo coerenza completo (sequenza Num.Ord., conteggio SOMMANO, confronto Riepilogo CATEGORIE)
  const numOrdMancanti: number[] = [];
  if (allNumOrds.length > 0) {
    const maxOrd = Math.max(...allNumOrds);
    const present = new Set(allNumOrds);
    for (let n = 1; n <= maxOrd; n++) {
      if (!present.has(n)) numOrdMancanti.push(n);
    }
  }

  const coerenzaCategorie: ComputoCoerenzaCategoria[] = [];
  const seenCatNums = new Set<number>();
  const avvisiCoerenza: string[] = [];

  for (const sc of summary.categories) {
    seenCatNums.add(sc.catNumber);
    const bodyFase = parsedFasi.find((pf) => pf.catNumber === sc.catNumber);
    const vociLette = bodyFase?.voci.length ?? 0;
    const totCalc = bodyFase?.totaleCalcolato ?? 0;
    const coerenteTot =
      sc.totaleRiepilogo === null ? true : Math.abs(totCalc - sc.totaleRiepilogo) <= 0.05;
    const nota = !bodyFase
      ? sc.totaleRiepilogo && sc.totaleRiepilogo > 0
        ? `Cat ${sc.catNumber} (${sc.titolo}): presente nel riepilogo con importo ma 0 voci lette`
        : `Cat ${sc.catNumber} (${sc.titolo}): nel riepilogo senza lavorazioni nel computo`
      : !coerenteTot
        ? `Cat ${sc.catNumber} (${sc.titolo}): calcolato ${totCalc.toFixed(2)} € vs riepilogo ${sc.totaleRiepilogo?.toFixed(2)} €`
        : null;

    if (nota && (!bodyFase && sc.totaleRiepilogo && sc.totaleRiepilogo > 0 || !coerenteTot)) {
      avvisiCoerenza.push(nota);
    }

    coerenzaCategorie.push({
      catNumber: sc.catNumber,
      titolo: sc.titolo,
      vociLette,
      totaleCalcolato: totCalc,
      totaleRiepilogo: sc.totaleRiepilogo,
      inCorpo: Boolean(bodyFase),
      inRiepilogo: true,
      coerente: coerenteTot && (Boolean(bodyFase) || !(sc.totaleRiepilogo && sc.totaleRiepilogo > 0)),
      nota,
    });
  }

  for (const pf of parsedFasi) {
    if (pf.catNumber != null && seenCatNums.has(pf.catNumber)) continue;
    coerenzaCategorie.push({
      catNumber: pf.catNumber ?? 0,
      titolo: pf.titoloPulito,
      vociLette: pf.voci.length,
      totaleCalcolato: pf.totaleCalcolato,
      totaleRiepilogo: null,
      inCorpo: true,
      inRiepilogo: false,
      coerente: true,
      nota: summary.categories.length > 0 ? `Cat ${pf.catNumber ?? "?"} non elencata nel riepilogo finale` : null,
    });
  }

  const vociTotaliLette = parsedFasi.reduce((acc, f) => acc + f.voci.length, 0);
  if (sommanoRilevati > 0 && vociTotaliLette !== sommanoRilevati) {
    avvisiCoerenza.push(
      `Voci lette (${vociTotaliLette}) diverse dal numero di righe SOMMANO nel PDF (${sommanoRilevati}).`,
    );
  }
  if (numOrdMancanti.length > 0) {
    avvisiCoerenza.push(
      `Numeri d'ordine non rilevati nella sequenza: ${numOrdMancanti.slice(0, 12).join(", ")}${numOrdMancanti.length > 12 ? "…" : ""}.`,
    );
  }

  const totaleRiepilogo = summary.totaleCategorie ?? summary.totaleGenerale;
  const totaliGeneraliFile: Array<{ label: string; valore: number }> = [];
  if (totaleRiepilogo !== null) {
    totaliGeneraliFile.push({ label: "Totale Riepilogo PDF", valore: totaleRiepilogo });
  }
  const totaleFileCoerente =
    totaleRiepilogo === null ? true : Math.abs(grandTotal - totaleRiepilogo) <= 0.05;
  if (!totaleFileCoerente) {
    avvisiCoerenza.push(
      `Totale calcolato (${grandTotal.toFixed(2)} €) diverso dal riepilogo finale (${totaleRiepilogo?.toFixed(2)} €).`,
    );
  }

  const coerenzaRiepilogo: ComputoCoerenzaRiepilogo = {
    categorieNelRiepilogo: summary.categories.length,
    categorieNelCorpo: parsedFasi.length,
    vociTotaliLette,
    sommanoRilevati,
    numOrdMancanti,
    totaleCalcolato: grandTotal,
    totaleRiepilogo,
    categorie: coerenzaCategorie,
    avvisi: avvisiCoerenza,
  };

  // Costruisci eventuali blocchi ambigui da inviare al fallback AI (vuoto se il parser deterministico è pulito!)
  const ambiguousBlocks: PrimusAmbiguousBlock[] = [];
  if (vociTotaliLette === 0 && pages.length > 0) {
    // Layout non riconosciuto dal parser deterministico: suddividi il corpo in blocchi da 3 pagine
    const startIdx = bodyStartPage;
    const endIdx = Math.max(startIdx + 1, summaryStartPage);
    for (let p = startIdx; p < endIdx; p += 3) {
      const sliceEnd = Math.min(endIdx, p + 3);
      const text = pages
        .slice(p, sliceEnd)
        .map((txt, idx) => `--- PAGINA ${p + idx + 1} ---\n${txt}`)
        .join("\n\n")
        .slice(0, 24000);
      ambiguousBlocks.push({
        pageStart: p + 1,
        pageEnd: sliceEnd,
        reason: "Struttura PriMus non riconosciuta automaticamente",
        currentCategory: null,
        text,
      });
    }
  } else if (ambiguousPageSet.size > 0) {
    const sortedPages = Array.from(ambiguousPageSet).sort((a, b) => a - b);
    let groupStart = sortedPages[0]!;
    let groupEnd = groupStart;
    const groups: Array<[number, number]> = [];
    for (let i = 1; i < sortedPages.length; i++) {
      const pg = sortedPages[i]!;
      if (pg <= groupEnd + 1 && pg - groupStart < 3) {
        groupEnd = pg;
      } else {
        groups.push([groupStart, groupEnd]);
        groupStart = pg;
        groupEnd = pg;
      }
    }
    groups.push([groupStart, groupEnd]);

    for (const [ps, pe] of groups) {
      const catOnPage =
        parsedFasi
          .slice()
          .reverse()
          .find((f) => f.rowIndex <= ps)?.titoloOriginale ?? null;
      const text = pages
        .slice(ps - 1, pe)
        .map((txt, idx) => `--- PAGINA ${ps + idx} ---\n${txt}`)
        .join("\n\n")
        .slice(0, 24000);
      ambiguousBlocks.push({
        pageStart: ps,
        pageEnd: pe,
        reason: "Voci con chiusura SOMMANO o formato ambiguo",
        currentCategory: catOnPage,
        text,
      });
    }
  }

  return {
    isScanned: false,
    result: {
      metadata,
      headerRowIndex: 0,
      headers: [],
      mapping: emptyColumnMapping(),
      fasi: parsedFasi,
      totaleCalcolato: grandTotal,
      totaliGeneraliFile,
      totaleFileCoerente,
      righeIgnorate,
      warnings: avvisiCoerenza,
      sourceFormat: "pdf_primus",
      totalPages: pages.length,
      coerenzaRiepilogo,
    },
    ambiguousBlocks,
    parserVociCount: vociTotaliLette,
    aiVociCount: 0,
  };
}

export type AiExtractedPrimusItem = {
  categoria: string | null;
  codice: string | null;
  descrizione: string;
  unita_misura: string | null;
  quantita: number | null;
  prezzo_unitario: number | null;
  page_number: number | null;
  confidence: "media" | "bassa";
};

/** Unisce le voci estratte dal fallback AI nel risultato deterministico, evitando duplicati per pagina/codice. */
export function mergeAiExtractedItems(
  base: PrimusParseOutput,
  aiItems: AiExtractedPrimusItem[],
): PrimusParseOutput {
  if (aiItems.length === 0) return base;

  const fasi = base.result.fasi.map((f) => ({ ...f, voci: [...f.voci] }));
  let addedAi = 0;

  for (let i = 0; i < aiItems.length; i++) {
    const item = aiItems[i]!;
    const desc = cleanCellMultiline(item.descrizione);
    if (!desc) continue;

    const catTitle = cleanCellInline(item.categoria) || "Voci estratte con AI";
    const catM = catTitle.match(CAT_HEADER_RE);
    const cleanTitle = catM && catM[1] ? cleanCellInline(catM[1]) : catTitle;
    const catNum = catM && catM[2] ? Number(catM[2]) : null;

    let fase = fasi.find(
      (f) =>
        (catNum !== null && f.catNumber === catNum) ||
        f.titoloPulito.toLowerCase() === cleanTitle.toLowerCase(),
    );
    if (!fase) {
      fase = {
        index: fasi.length,
        rowIndex: item.page_number ?? 1,
        codiceFase: catNum !== null ? `Cat ${catNum}` : null,
        titoloOriginale: catTitle,
        titoloPulito: cleanTitle,
        voci: [],
        totaleCalcolato: 0,
        totaleFile: null,
        totaleCoerente: true,
        catNumber: catNum,
      };
      fasi.push(fase);
    }

    // Se esiste già una voce a bassa confidenza con lo stesso codice su quella pagina, sostituiscila
    const existingIdx = fase.voci.findIndex(
      (v) =>
        v.confidence === "bassa" &&
        ((item.codice && v.codice && v.codice.includes(item.codice)) ||
          (item.page_number && v.pageNumber === item.page_number && v.quantita === 0)),
    );

    const qty = Math.max(0, item.quantita ?? 0);
    const prezzo = item.prezzo_unitario !== null && item.prezzo_unitario >= 0 ? item.prezzo_unitario : null;
    const importoCalcolato = round2(qty * (prezzo ?? 0));
    const issues: ComputoVoceIssue[] = [];
    if (item.quantita === null) issues.push("quantita_mancante");
    if (prezzo === null) issues.push("prezzo_mancante");
    if (!item.unita_misura) issues.push("um_mancante");
    if (item.confidence === "bassa") issues.push("ai_da_verificare");

    const voce: ComputoParsedVoce = {
      key: `pdf-ai-${fase.index}-${fase.voci.length}-${i}`,
      rowIndex: item.page_number ?? 1,
      faseIndex: fase.index,
      faseTitolo: fase.titoloOriginale,
      codice: cleanCellInline(item.codice) || null,
      titoloBreve: buildTitoloBreve(desc),
      descrizione: desc,
      unitaMisura: cleanCellInline(item.unita_misura) || null,
      misura: null,
      quantita: qty,
      quantitaRaw: item.quantita !== null ? String(item.quantita) : "",
      prezzoUnitario: prezzo,
      prezzoRaw: prezzo !== null ? String(prezzo) : "",
      importoFile: null,
      importoCalcolato,
      dettagli: [],
      issues,
      confidence: item.confidence,
      source: "ai",
      pageNumber: item.page_number,
    };

    if (existingIdx >= 0) {
      fase.voci[existingIdx] = voce;
    } else {
      fase.voci.push(voce);
    }
    addedAi++;
  }

  let grandTotal = 0;
  for (const f of fasi) {
    f.totaleCalcolato = round2(f.voci.reduce((acc, v) => acc + v.importoCalcolato, 0));
    grandTotal = round2(grandTotal + f.totaleCalcolato);
    if (f.totaleFile !== null) {
      f.totaleCoerente = Math.abs(f.totaleCalcolato - f.totaleFile) <= 0.05;
    }
  }

  const totalParser = fasi
    .flatMap((f) => f.voci)
    .filter((v) => v.source !== "ai").length;
  const totalAi = fasi
    .flatMap((f) => f.voci)
    .filter((v) => v.source === "ai").length;

  return {
    ...base,
    result: {
      ...base.result,
      fasi,
      totaleCalcolato: grandTotal,
    },
    parserVociCount: totalParser,
    aiVociCount: totalAi > 0 ? totalAi : addedAi,
  };
}