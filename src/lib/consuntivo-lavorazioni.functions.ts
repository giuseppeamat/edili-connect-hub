import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { mapServerError } from "@/lib/server-error-mapper";
import { consuntivoSchema, soloOre } from "@/lib/consuntivo-lavorazioni";

const uuid = z.string().uuid();

export const getConsuntivoLavorazioni = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ commessaId: uuid }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: res, error } = await context.supabase.rpc("get_consuntivo_lavorazioni", { _commessa_id: data.commessaId });
    if (error) throw new Error(mapServerError(error));
    const parsed = consuntivoSchema.parse(res);
    return parsed.economico ? parsed : soloOre(parsed);
  });

const dettaglioSchema = z.object({
  rapportini: z.array(z.object({
    id: z.string(), data: z.string(), ore: z.number(), persone: z.string().nullable(), costo: z.number().optional(),
  })),
  costi: z.array(z.object({
    id: z.string(), categoria: z.string().nullable(), descrizione: z.string().nullable(),
    previsto: z.number(), reale: z.number(), completata: z.boolean(),
  })),
});

export const getConsuntivoDettaglio = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ commessaId: uuid, voceId: uuid.nullable() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: res, error } = await context.supabase.rpc("get_consuntivo_lavorazione_dettaglio", {
      _commessa_id: data.commessaId, _preventivo_voce_id: data.voceId as string,
    });
    if (error) throw new Error(mapServerError(error));
    return dettaglioSchema.parse(res);
  });

export const setLavorazioneCompletata = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ commessaId: uuid, voceId: uuid, completata: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.rpc("set_lavorazione_completata", {
      _commessa_id: data.commessaId, _preventivo_voce_id: data.voceId, _completata: data.completata,
    });
    if (error) throw new Error(mapServerError(error));
    return { ok: true };
  });
