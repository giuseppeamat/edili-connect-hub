import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { mapServerError } from "@/lib/server-error-mapper";
import type { PrezziPrezziario, PrezziarioPayload } from "@/lib/prezziario";

const uuid = z.string().uuid();
const prezzo = z.number().min(0).max(9_999_999_999).nullable();

export const prezziarioKeys = {
  all: ["prezziario"] as const,
  list: (includeArchived: boolean) => [...prezziarioKeys.all, { includeArchived }] as const,
  preventivo: (id: string) => ["preventivo-prezziario", id] as const,
};

/** I messaggi delle RPC del prezziario sono già in italiano: non vanno sostituiti con quelli generici. */
function errore(e: unknown): Error {
  const raw = String((e as { message?: string } | null)?.message ?? "");
  const code = (e as { code?: string } | null)?.code;
  const chiaro = raw && !/^ERROR:|constraint|permission denied|relation ".*"|violates|syntax/i.test(raw);
  if (chiaro && (code === "22023" || code === "40001" || code === "42501" || code === "P0001")) {
    return new Error(raw.trim());
  }
  return new Error(mapServerError(e));
}

const datiVoce = {
  codice: z.string().trim().max(50),
  capitolo: z.string().trim().max(300).nullable(),
  descrizione: z.string().trim().min(1, "Descrizione obbligatoria").max(10000),
  unita_misura: z.string().trim().max(20).nullable(),
  prezzo_listino_cciaa: prezzo,
  prezzo_minimo: prezzo,
  prezzo_preventivo: prezzo,
  prezzo_massimo_sconto: prezzo,
};

export const getPrezziario = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ includeArchived: z.boolean().optional() }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { data: res, error } = await context.supabase.rpc("get_prezziario" as any, {
      _include_archived: !!data.includeArchived,
    });
    if (error) throw errore(error);
    return res as unknown as PrezziarioPayload;
  });

export const savePrezziarioVoce = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: uuid.optional(), expected_updated_at: z.string().nullable().optional(), ...datiVoce }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: res, error } = await context.supabase.rpc("save_prezziario_voce" as any, {
      _id: data.id ?? null,
      _expected_updated_at: data.expected_updated_at ?? null,
      _codice: data.codice,
      _capitolo: data.capitolo,
      _descrizione: data.descrizione,
      _unita_misura: data.unita_misura,
      _prezzo_listino_cciaa: data.prezzo_listino_cciaa,
      _prezzo_minimo: data.prezzo_minimo,
      _prezzo_preventivo: data.prezzo_preventivo,
      _prezzo_massimo_sconto: data.prezzo_massimo_sconto,
    });
    if (error) throw errore(error);
    const row = Array.isArray(res) ? res[0] : res;
    return row as { id: string; updated_at: string };
  });

export const archivePrezziarioVoce = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: uuid, expected_updated_at: z.string().min(1), restore: z.boolean().optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.rpc("archive_prezziario_voce" as any, {
      _id: data.id, _expected_updated_at: data.expected_updated_at, _restore: !!data.restore,
    });
    if (error) throw errore(error);
    return { ok: true };
  });

export type EsitoImportPrezziario = {
  voci_nel_file: number; nuove: number; modificate: number; invariate: number; non_presenti: number; archiviate: number;
};

/** Importazione tutto-o-niente: una sola RPC, una sola transazione. */
export const importPrezziario = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      voci: z.array(z.object(datiVoce)).min(1, "Il file non contiene voci").max(5000, "Massimo 5.000 voci per file"),
      archivia_assenti: z.boolean(),
      atteso: z.object({
        nuove: z.number().int().min(0), modificate: z.number().int().min(0), assenti: z.number().int().min(0), revisione: z.string().min(1),
      }),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: res, error } = await context.supabase.rpc("import_prezziario" as any, {
      _voci: data.voci, _archivia_assenti: data.archivia_assenti, _atteso: data.atteso,
    });
    if (error) throw errore(error);
    return res as unknown as EsitoImportPrezziario;
  });

export const addVociDaPrezziario = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      preventivo_id: uuid,
      categoria_id: uuid.nullable(),
      nuova_categoria: z.string().trim().max(200).nullable(),
      righe: z.array(z.object({
        prezziario_voce_id: uuid,
        quantita: z.number().positive("La quantità deve essere maggiore di zero").max(99_999_999),
        prezzo_unitario: z.number().min(0).max(9_999_999_999).nullable(),
        titolo_breve: z.string().trim().max(240).nullable(),
      })).min(1, "Seleziona almeno una voce").max(200),
    }).refine((v) => v.categoria_id !== null || !!v.nuova_categoria, "Indica la categoria in cui mettere le voci").parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: res, error } = await context.supabase.rpc("add_voci_da_prezziario_preventivo" as any, {
      _preventivo_id: data.preventivo_id,
      _categoria_id: data.categoria_id,
      _nuova_categoria: data.nuova_categoria,
      _righe: data.righe,
    });
    if (error) throw errore(error);
    return res as unknown as { categoria_id: string; categoria_nuova: boolean; voci_aggiunte: number };
  });

export type PrezziVocePreventivo = PrezziPrezziario & {
  voce_id: string; snapshot_id: string; prezziario_voce_id: string | null;
};

/** Copia dei prezzi del prezziario salvata sulle voci: importi solo a chi vede i dati economici. */
export const getPreventivoPrezziario = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ preventivo_id: z.string() }).parse(d))
  .handler(async ({ data, context }) => {
    if (!uuid.safeParse(data.preventivo_id).success) return { can_see_prices: false, voci: [] as PrezziVocePreventivo[] };
    const { data: res, error } = await context.supabase.rpc("get_preventivo_prezziario" as any, {
      _preventivo_id: data.preventivo_id,
    });
    if (error) throw errore(error);
    return res as unknown as { can_see_prices: boolean; voci: PrezziVocePreventivo[] };
  });
