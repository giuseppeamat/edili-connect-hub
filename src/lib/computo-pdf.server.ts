import {
  GatewayError,
  PaymentRequiredError,
  PermissionDeniedError,
  RateLimitError,
  streamResponse,
} from "@lovable.dev/ai-gateway";
import { z } from "zod";
import { parseItalianNumber } from "@/lib/computo-parser";
import { PRIMUS_MAX_PAGES, type AiExtractedPrimusItem } from "@/lib/computo-primus-parser";

/** Estrae il testo pagina per pagina da un PDF digitale con `unpdf` (nessun salvataggio). */
export async function extractPdfPagesText(bytes: Uint8Array): Promise<{
  totalPages: number;
  pages: string[];
}> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes);
  const totalPages = pdf.numPages ?? 0;
  if (totalPages === 0) {
    throw new Error("Il PDF non contiene pagine leggibili.");
  }
  if (totalPages > PRIMUS_MAX_PAGES) {
    throw new Error(
      `Il PDF ha ${totalPages} pagine (limite massimo: ${PRIMUS_MAX_PAGES} pagine). Suddividi il computo in file più piccoli.`,
    );
  }
  const extracted = await extractText(pdf, { mergePages: false });
  const rawPages = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text ?? "")];
  return { totalPages, pages: rawPages.map((p) => String(p ?? "")) };
}

function mapGatewayErrorToItalian(err: unknown): Error {
  if (err instanceof PaymentRequiredError) {
    return new Error("Crediti AI esauriti: aggiungi crediti o completa l'importazione manualmente.");
  }
  if (err instanceof RateLimitError) {
    return new Error("Troppi invii ravvicinati al servizio AI: attendi qualche secondo e riprova.");
  }
  if (err instanceof PermissionDeniedError) {
    return new Error("Accesso al modello AI non abilitato per questo workspace.");
  }
  if (err instanceof GatewayError) {
    return new Error("Servizio AI temporaneamente non disponibile per questo blocco.");
  }
  return err instanceof Error ? err : new Error("Errore durante l'analisi AI del computo.");
}

async function collectJsonResponse(params: {
  instructions: string;
  inputText: string;
  schemaName: string;
  schema: Record<string, unknown>;
}): Promise<string> {
  try {
    const stream = await streamResponse({
      model: "openai/gpt-6.1-sol",
      instructions: params.instructions,
      input: params.inputText,
      reasoning: { effort: "low" },
      text: {
        format: {
          type: "json_schema",
          name: params.schemaName,
          strict: true,
          schema: params.schema,
        },
      },
    });

    let accumulated = "";
    let finalText = "";
    let refusal = "";

    for await (const event of stream) {
      if (event.type === "response.output_text.delta") {
        accumulated += event.delta;
      } else if (event.type === "response.output_text.done") {
        finalText = event.text;
      } else if (event.type === "response.refusal.delta") {
        refusal += event.delta;
      } else if (event.type === "response.refusal.done") {
        refusal = event.refusal;
      }
    }

    if (refusal) {
      throw new Error("Il modello AI non ha potuto elaborare questo blocco del documento.");
    }

    const raw = (finalText || accumulated).trim();
    if (!raw) throw new Error("Risposta vuota dal servizio AI.");
    return raw;
  } catch (err) {
    throw mapGatewayErrorToItalian(err);
  }
}

const aiBlockResultSchema = z.object({
  items: z.array(
    z.object({
      categoria: z.string().nullable(),
      codice: z.string().nullable(),
      descrizione: z.string(),
      unita_misura: z.string().nullable(),
      quantita: z.string().nullable(),
      prezzo_unitario: z.string().nullable(),
      page_number: z.number().int().nullable(),
      confidence: z.enum(["media", "bassa"]),
    }),
  ),
});

/** Fallback AI per un singolo blocco di pagine non lette con sicurezza dal parser deterministico. */
export async function extractPrimusBlockWithAi(input: {
  blockText: string;
  pageStart: number;
  pageEnd: number;
  currentCategory: string | null;
}): Promise<AiExtractedPrimusItem[]> {
  const instructions = `Sei un tecnico edile italiano esperto di computi metrici PriMus (ACCA).
Estrai SOLO le voci di lavorazione realmente presenti nel testo fornito.
Regole tassative:
- NON inventare valori: se prezzo o unità di misura mancano, usa null.
- Ignora righe RIPORTO, A RIPORTARE, intestazioni di pagina, piè di pagina, righe di misura parziali (par.ug., lung., larg., H/peso) e riepiloghi finali.
- Prendi la quantità finale da SOMMANO (o dal totale quantità della voce) in formato testo come nel documento (es. "137,46").
- Imposta confidence="media" se tutti i dati della voce sono chiari, "bassa" se la voce è incompleta o ambigua.`;

  const prompt = `Pagine ${input.pageStart}–${input.pageEnd}. Categoria corrente prima del blocco: ${
    input.currentCategory ?? "nessuna"
  }.\n\nTesto estratto:\n${input.blockText.slice(0, 24000)}`;

  const rawJson = await collectJsonResponse({
    instructions,
    inputText: prompt,
    schemaName: "primus_block_extraction",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["items"],
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: [
              "categoria",
              "codice",
              "descrizione",
              "unita_misura",
              "quantita",
              "prezzo_unitario",
              "page_number",
              "confidence",
            ],
            properties: {
              categoria: { type: ["string", "null"] },
              codice: { type: ["string", "null"] },
              descrizione: { type: "string" },
              unita_misura: { type: ["string", "null"] },
              quantita: { type: ["string", "null"] },
              prezzo_unitario: { type: ["string", "null"] },
              page_number: { type: ["integer", "null"] },
              confidence: { type: "string", enum: ["media", "bassa"] },
            },
          },
        },
      },
    },
  });

  const parsed = aiBlockResultSchema.parse(JSON.parse(rawJson));
  return parsed.items.map((it) => {
    const qParsed = parseItalianNumber(it.quantita);
    const pParsed = parseItalianNumber(it.prezzo_unitario);
    const hasInconsistency = qParsed.invalid || pParsed.invalid || qParsed.value === null;
    return {
      categoria: it.categoria?.trim() || input.currentCategory,
      codice: it.codice?.trim() || null,
      descrizione: it.descrizione.trim(),
      unita_misura: it.unita_misura?.trim() || null,
      quantita: !qParsed.invalid && qParsed.value !== null ? Math.max(0, qParsed.value) : null,
      prezzo_unitario: !pParsed.invalid && pParsed.value !== null ? Math.max(0, pParsed.value) : null,
      page_number: it.page_number ?? input.pageStart,
      confidence: hasInconsistency ? "bassa" : it.confidence,
    };
  });
}

const aiSuggestionsSchema = z.object({
  suggestions: z.array(
    z.object({
      fase_index: z.number().int(),
      macrovoce_id: z.string().nullable(),
      motivazione: z.string().nullable(),
    }),
  ),
});

/** Suggerisce (senza applicare automaticamente) una macrovoce del catalogo per categorie non abbinate. */
export async function suggestCatalogoMacrovociWithAi(input: {
  unmatched: Array<{ fase_index: number; titolo: string }>;
  macrovoci: Array<{ id: string; descrizione: string }>;
}): Promise<Array<{ fase_index: number; macrovoce_id: string; motivazione: string | null }>> {
  if (input.unmatched.length === 0 || input.macrovoci.length === 0) return [];

  const validIds = new Set(input.macrovoci.map((m) => m.id));
  const instructions = `Sei un assistente per imprese edili italiane.
Abbina ogni titolo di categoria di computo alla macrovoce di catalogo più coerente SOLO se c'è una reale affinità tecnica.
Se nessuna macrovoce è adatta, restituisci macrovoce_id = null.
Usa esclusivamente gli id presenti nella lista macrovoci fornita.`;

  const prompt = JSON.stringify({
    categorie_da_abbinare: input.unmatched,
    macrovoci_catalogo: input.macrovoci,
  });

  const rawJson = await collectJsonResponse({
    instructions,
    inputText: prompt,
    schemaName: "catalogo_macrovoci_suggestions",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["suggestions"],
      properties: {
        suggestions: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["fase_index", "macrovoce_id", "motivazione"],
            properties: {
              fase_index: { type: "integer" },
              macrovoce_id: { type: ["string", "null"] },
              motivazione: { type: ["string", "null"] },
            },
          },
        },
      },
    },
  });

  const parsed = aiSuggestionsSchema.parse(JSON.parse(rawJson));
  const out: Array<{ fase_index: number; macrovoce_id: string; motivazione: string | null }> = [];
  for (const s of parsed.suggestions) {
    if (s.macrovoce_id && validIds.has(s.macrovoce_id)) {
      out.push({
        fase_index: s.fase_index,
        macrovoce_id: s.macrovoce_id,
        motivazione: s.motivazione?.trim() || null,
      });
    }
  }
  return out;
}