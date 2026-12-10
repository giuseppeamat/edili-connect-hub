import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { mobileBozzaSchema, mobileContextSchema } from "./rapportini-mobile";
import { mapServerError } from "./server-error-mapper";
const uuid = z.string().uuid();
export const getRapportinoMobile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: uuid.nullable().optional(), commessa_id: uuid.nullable().optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase.rpc("get_rapportino_mobile" as any, {
      _id: data.id ?? null,
      _commessa_id: data.commessa_id ?? null,
    });
    if (error) throw new Error(mapServerError(error));
    return mobileContextSchema.parse(rows);
  });
export const getLavorazioniMobile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ commessa_id: uuid }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase.rpc(
      "get_lavorazioni_commessa_mobile" as any,
      { _commessa_id: data.commessa_id },
    );
    if (error) throw new Error(mapServerError(error));
    return z
      .array(
        z.object({
          id: uuid,
          preventivo_voce_id: uuid.nullable(),
          codice: z.string().nullable(),
          descrizione: z.string(),
          macrovoce: z.string(),
          macrovoce_posizione: z.coerce.number(),
          voce_ordine: z.coerce.number(),
          unita_misura: z.string().nullable(),
          quantita: z.coerce.number().nullable(),
          ore_previste: z.coerce.number().nullable(),
          ore_fatte: z.coerce.number(),
          ultimo_utilizzo: z.string().nullable(),
        }),
      )
      .parse(rows);
  });
export const saveRapportinoMobile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: uuid,
        commessa_id: uuid,
        data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        bozza: mobileBozzaSchema,
        expected_updated_at: z.string().nullable(),
        finalizza: z.boolean(),
        invia: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase.rpc("save_rapportino_mobile" as any, {
      _id: data.id,
      _commessa_id: data.commessa_id,
      _data: data.data,
      _bozza: data.bozza,
      _expected_updated_at: data.expected_updated_at,
      _finalizza: data.finalizza,
      _invia: data.invia,
    });
    if (error) throw new Error(mapServerError(error));
    return mobileContextSchema.parse(rows);
  });
