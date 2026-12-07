import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { mapServerError } from "@/lib/server-error-mapper";
import type { CatalogoPayload } from "@/lib/catalogo";

const uuid = z.string().uuid();

export const catalogoKeys = {
  all: ["catalogo-lavorazioni"] as const,
  list: (includeArchived: boolean) => [...catalogoKeys.all, { includeArchived }] as const,
};

export const getCatalogoLavorazioni = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ includeArchived: z.boolean().optional() }).parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    try {
      const { data: res, error } = await context.supabase.rpc("get_catalogo_lavorazioni" as any, {
        _include_archived: !!data.includeArchived,
      });
      if (error) throw error;
      return res as unknown as CatalogoPayload;
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });

export const saveCatalogoMacrovoce = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: uuid.optional(),
        expected_updated_at: z.string().nullable().optional(),
        codice: z.string().trim().max(40).nullable().optional(),
        descrizione: z.string().trim().min(1, "Descrizione obbligatoria").max(200),
        ordine: z.number().int().min(0).optional(),
        sinonimi: z.array(z.string().trim().max(120)).max(50).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    try {
      const { data: res, error } = await context.supabase.rpc("save_catalogo_macrovoce" as any, {
        _id: data.id ?? null,
        _expected_updated_at: data.expected_updated_at ?? null,
        _codice: data.codice ?? null,
        _descrizione: data.descrizione,
        _ordine: data.ordine ?? null,
        _sinonimi: data.sinonimi ?? [],
      });
      if (error) throw error;
      const row = Array.isArray(res) ? res[0] : res;
      return row as { id: string; updated_at: string };
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });

export const archiveCatalogoMacrovoce = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: uuid,
        expected_updated_at: z.string().min(1),
        restore: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    try {
      const { error } = await context.supabase.rpc("archive_catalogo_macrovoce" as any, {
        _id: data.id,
        _expected_updated_at: data.expected_updated_at,
        _restore: !!data.restore,
      });
      if (error) throw error;
      return { ok: true };
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });

export const moveCatalogoMacrovoce = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: uuid, direction: z.enum(["up", "down"]) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    try {
      const { error } = await context.supabase.rpc("move_catalogo_macrovoce" as any, {
        _id: data.id,
        _direction: data.direction,
      });
      if (error) throw error;
      return { ok: true };
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });

export const saveCatalogoSottovoce = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: uuid.optional(),
        expected_updated_at: z.string().nullable().optional(),
        macrovoce_id: uuid,
        codice: z.string().trim().max(50).nullable().optional(),
        descrizione: z.string().trim().min(1, "Descrizione obbligatoria").max(500),
        unita_misura: z.string().trim().max(20).nullable().optional(),
        prezzo_riferimento: z.number().min(0).nullable().optional(),
        costo_riferimento: z.number().min(0).nullable().optional(),
        ore_per_unita: z.number().min(0).nullable().optional(),
        costo_materiali_unitario: z.number().min(0).nullable().optional(),
        costo_noli_unitario: z.number().min(0).nullable().optional(),
        costo_subappalti_unitario: z.number().min(0).nullable().optional(),
        ordine: z.number().int().min(0).optional(),
        sinonimi: z.array(z.string().trim().max(120)).max(50).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    try {
      const { data: res, error } = await context.supabase.rpc("save_catalogo_sottovoce" as any, {
        _id: data.id ?? null,
        _expected_updated_at: data.expected_updated_at ?? null,
        _macrovoce_id: data.macrovoce_id,
        _codice: data.codice ?? null,
        _descrizione: data.descrizione,
        _unita_misura: data.unita_misura ?? null,
        _prezzo_riferimento: data.prezzo_riferimento ?? null,
        _costo_riferimento: data.costo_riferimento ?? null,
        _ore_per_unita: data.ore_per_unita ?? null,
        _ordine: data.ordine ?? null,
        _sinonimi: data.sinonimi ?? [],
      });
      if (error) throw error;
      const row = (Array.isArray(res) ? res[0] : res) as { id: string; updated_at: string };
      const hasPrevisti =
        data.costo_materiali_unitario !== undefined ||
        data.costo_noli_unitario !== undefined ||
        data.costo_subappalti_unitario !== undefined;
      if (hasPrevisti && row?.id) {
        const { data: upd, error: e2 } = await context.supabase.rpc("save_catalogo_sottovoce_previsti" as any, {
          _id: row.id,
          _expected_updated_at: row.updated_at,
          _costo_materiali_unitario: data.costo_materiali_unitario ?? null,
          _costo_noli_unitario: data.costo_noli_unitario ?? null,
          _costo_subappalti_unitario: data.costo_subappalti_unitario ?? null,
        });
        if (e2) throw e2;
        return { id: row.id, updated_at: (upd as unknown as string) ?? row.updated_at };
      }
      return row;
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });

export const archiveCatalogoSottovoce = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: uuid,
        expected_updated_at: z.string().min(1),
        restore: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    try {
      const { error } = await context.supabase.rpc("archive_catalogo_sottovoce" as any, {
        _id: data.id,
        _expected_updated_at: data.expected_updated_at,
        _restore: !!data.restore,
      });
      if (error) throw error;
      return { ok: true };
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });

export const moveCatalogoSottovoce = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: uuid, direction: z.enum(["up", "down"]) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    try {
      const { error } = await context.supabase.rpc("move_catalogo_sottovoce" as any, {
        _id: data.id,
        _direction: data.direction,
      });
      if (error) throw error;
      return { ok: true };
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });

export const addVociDaCatalogoPreventivo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        preventivo_id: uuid,
        macrovoce_id: uuid,
        sottovoci_ids: z.array(uuid).min(1, "Seleziona almeno una sottovoce").max(100),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    try {
      const { data: res, error } = await context.supabase.rpc(
        "add_voci_da_catalogo_preventivo" as any,
        {
          _preventivo_id: data.preventivo_id,
          _macrovoce_id: data.macrovoce_id,
          _sottovoci_ids: data.sottovoci_ids,
        },
      );
      if (error) throw error;
      const row = Array.isArray(res) ? res[0] : res;
      return row as {
        categoria_id: string;
        categoria_riutilizzata: boolean;
        voci_aggiunte: number;
      };
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });

export const linkCategoriaPreventivoCatalogo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        categoria_id: uuid,
        macrovoce_id: uuid.nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    try {
      const { error } = await context.supabase.rpc(
        "link_categoria_preventivo_catalogo" as any,
        {
          _categoria_id: data.categoria_id,
          _macrovoce_id: data.macrovoce_id,
        },
      );
      if (error) throw error;
      return { ok: true };
    } catch (e) {
      throw new Error(mapServerError(e));
    }
  });