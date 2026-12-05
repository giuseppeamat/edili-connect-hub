import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { mapServerError } from "@/lib/server-error-mapper";
import { COMPUTO_MAX_VOCI, type ComputoColumnMapping } from "@/lib/computo-parser";

const uuid = z.string().uuid();

export type ComputoImportProfilo = {
  id: string;
  nome: string;
  is_default: boolean;
  mapping: ComputoColumnMapping;
  updated_at: string;
};

export const computoProfiliKeys = {
  all: ["computo-import-profili"] as const,
};

const columnMappingSchema = z.object({
  codice: z.number().int().min(0).max(200).nullable(),
  descrizione: z.number().int().min(0).max(200).nullable(),
  misure: z.number().int().min(0).max(200).nullable(),
  unita_misura: z.number().int().min(0).max(200).nullable(),
  quantita: z.number().int().min(0).max(200).nullable(),
  prezzo: z.number().int().min(0).max(200).nullable(),
  importo: z.number().int().min(0).max(200).nullable(),
  totale: z.number().int().min(0).max(200).nullable(),
});

export const listComputoImportProfili = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    try {
      const { data, error } = await context.supabase
        .from("computo_import_profili" as any)
        .select("id, nome, is_default, mapping, updated_at")
        .eq("formato", "excel_csv")
        .order("is_default", { ascending: false })
        .order("nome", { ascending: true });
      if (error) throw error;
      return (data ?? []) as unknown as ComputoImportProfilo[];
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });

export const saveComputoImportProfilo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: uuid.optional(),
        nome: z.string().trim().min(1, "Nome profilo obbligatorio").max(120),
        mapping: columnMappingSchema,
        is_default: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    try {
      const { data: res, error } = await context.supabase.rpc("save_computo_import_profilo" as any, {
        _id: data.id ?? null,
        _nome: data.nome,
        _mapping: data.mapping,
        _is_default: !!data.is_default,
      });
      if (error) throw error;
      const row = Array.isArray(res) ? res[0] : res;
      return row as { id: string; nome: string; is_default: boolean; updated_at: string };
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });

export const deleteComputoImportProfilo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: uuid }).parse(d))
  .handler(async ({ data, context }) => {
    try {
      const { error } = await context.supabase.rpc("delete_computo_import_profilo" as any, {
        _id: data.id,
      });
      if (error) throw error;
      return { ok: true };
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });

const importDettaglioSchema = z.object({
  descrizione: z.string().trim().min(1).max(500),
  misura: z.string().trim().max(100).nullable().optional(),
  unita_misura: z.string().trim().max(20).nullable().optional(),
  quantita: z.number().min(0),
});

const importRigaSchema = z.object({
  fase_titolo: z.string().trim().max(200),
  macrovoce_id: uuid.nullable(),
  codice: z.string().trim().max(50).nullable().optional(),
  titolo_breve: z.string().trim().max(240).nullable().optional(),
  descrizione: z.string().trim().min(1).max(10000),
  unita_misura: z.string().trim().max(20).nullable().optional(),
  quantita: z.number().min(0),
  prezzo_unitario: z.number().min(0),
  dettagli: z.array(importDettaglioSchema).max(200).optional(),
});

const importComputoSchema = z
  .object({
    preventivo_id: uuid.nullable().optional(),
    nuovo_preventivo: z
      .object({
        oggetto: z.string().trim().min(1, "Oggetto obbligatorio").max(500),
        titolo: z.string().trim().max(200).nullable().optional(),
        cliente_id: uuid.nullable().optional(),
        data_preventivo: z.string().optional(),
        iva_default_pct: z.number().min(0).max(100).optional(),
        note: z.string().max(4000).nullable().optional(),
      })
      .nullable()
      .optional(),
    nome_file: z.string().trim().max(255).nullable().optional(),
    aggiungi_al_catalogo: z.boolean().optional(),
    sinonimi_da_salvare: z
      .array(z.object({ macrovoce_id: uuid, sinonimo: z.string().trim().min(1).max(120) }))
      .max(200)
      .optional(),
    righe: z
      .array(importRigaSchema)
      .min(1, "Seleziona almeno una voce da importare")
      .max(COMPUTO_MAX_VOCI, `Limite massimo di ${COMPUTO_MAX_VOCI} voci per importazione`),
  })
  .refine((v) => Boolean(v.preventivo_id || v.nuovo_preventivo), {
    message: "Specifica un preventivo esistente oppure i dati per crearne uno nuovo",
  });

export type ImportComputoResult = {
  preventivo_id: string;
  numero: string;
  categorie_create: number;
  categorie_riutilizzate: number;
  voci_importate: number;
  dettagli_importati: number;
  sinonimi_aggiunti: number;
  sottovoci_catalogo_create: number;
};

export const importComputoExcelPreventivo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => importComputoSchema.parse(d))
  .handler(async ({ data, context }) => {
    try {
      const { data: res, error } = await context.supabase.rpc(
        "import_computo_excel_preventivo" as any,
        {
          _preventivo_id: data.preventivo_id ?? null,
          _nuovo_preventivo: data.nuovo_preventivo ?? null,
          _payload: {
            nome_file: data.nome_file ?? null,
            aggiungi_al_catalogo: !!data.aggiungi_al_catalogo,
            sinonimi_da_salvare: data.sinonimi_da_salvare ?? [],
            righe: data.righe,
          },
        },
      );
      if (error) throw error;
      const row = Array.isArray(res) ? res[0] : res;
      return row as ImportComputoResult;
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });