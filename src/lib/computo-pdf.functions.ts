import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { mapServerError } from "@/lib/server-error-mapper";
import { PRIMUS_MAX_BYTES, type AiExtractedPrimusItem } from "@/lib/computo-primus-parser";

const MANAGE_ROLES = ["proprietario", "amministratore", "ufficio_tecnico", "amministrazione"] as const;

async function assertCanImportComputo(context: any): Promise<void> {
  const [{ data: prof }, { data: roles }] = await Promise.all([
    context.supabase
      .from("profiles")
      .select("organization_id, is_active")
      .eq("id", context.userId)
      .maybeSingle(),
    context.supabase.from("user_roles").select("role").eq("user_id", context.userId),
  ]);
  if (!prof?.organization_id) throw new Error("Organizzazione non trovata");
  if (prof.is_active === false) throw new Error("Utente disattivato");
  const userRoles = (roles ?? []).map((r: any) => String(r.role));
  if (!MANAGE_ROLES.some((r) => userRoles.includes(r))) {
    throw new Error("Non sei autorizzato a importare computi nei preventivi");
  }
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Estrae il testo pagina per pagina di un computo PDF (nessun dato salvato lato server, nessuna chiamata AI).
 */
export const extractComputoPdfPages = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        file_base64: z.string().min(1, "File PDF vuoto"),
        file_name: z.string().min(1).max(300),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ totalPages: number; pages: string[] }> => {
    try {
      await assertCanImportComputo(context);
      if (!data.file_name.toLowerCase().endsWith(".pdf")) {
        throw new Error("Formato non valido: seleziona un file .pdf");
      }
      const bytes = base64ToBytes(data.file_base64);
      if (bytes.byteLength === 0) throw new Error("Il file PDF selezionato è vuoto.");
      if (bytes.byteLength > PRIMUS_MAX_BYTES) {
        throw new Error("File PDF troppo grande: dimensione massima consentita 15 MB.");
      }
      const { extractPdfPagesText } = await import("@/lib/computo-pdf.server");
      return await extractPdfPagesText(bytes);
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });

/**
 * Fallback AI su un singolo blocco di pagine ambigue del computo PDF (richiamato solo se il parser deterministico non basta).
 */
export const parseComputoPdfAiBlock = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        block_text: z.string().min(1).max(25000),
        page_start: z.number().int().min(1).max(500),
        page_end: z.number().int().min(1).max(500),
        current_category: z.string().max(200).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ items: AiExtractedPrimusItem[] }> => {
    try {
      await assertCanImportComputo(context);
      const { extractPrimusBlockWithAi } = await import("@/lib/computo-pdf.server");
      const items = await extractPrimusBlockWithAi({
        blockText: data.block_text,
        pageStart: data.page_start,
        pageEnd: data.page_end,
        currentCategory: data.current_category ?? null,
      });
      return { items };
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });

/**
 * Suggerimenti AI non automatici per categorie PriMus senza corrispondenza diretta nel catalogo.
 */
export const suggestComputoMacrovociAi = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        unmatched: z
          .array(z.object({ fase_index: z.number().int().min(0), titolo: z.string().min(1).max(200) }))
          .min(1)
          .max(50),
        macrovoci: z
          .array(z.object({ id: z.string().uuid(), descrizione: z.string().min(1).max(200) }))
          .min(1)
          .max(200),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    try {
      await assertCanImportComputo(context);
      const { suggestCatalogoMacrovociWithAi } = await import("@/lib/computo-pdf.server");
      const suggestions = await suggestCatalogoMacrovociWithAi({
        unmatched: data.unmatched,
        macrovoci: data.macrovoci,
      });
      return { suggestions };
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });