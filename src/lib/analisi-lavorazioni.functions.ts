import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { mapServerError } from "@/lib/server-error-mapper";
import { analisiSchema } from "@/lib/analisi-lavorazioni";

export const getAnalisiLavorazioni = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ stato: z.string().optional(), dal: z.string().date().optional(), al: z.string().date().optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: res, error } = await context.supabase.rpc("get_analisi_lavorazioni", {
      ...(data.stato ? { _stato: data.stato } : {}), ...(data.dal ? { _dal: data.dal } : {}), ...(data.al ? { _al: data.al } : {}),
    });
    if (error) throw new Error(mapServerError(error));
    return analisiSchema.parse(res);
  });
export const setAnalisiMacrovoce = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ righe: z.array(z.object({ commessa_id: z.string().uuid(), voce_id: z.string().uuid() })).min(1).max(500), macrovoceId: z.string().uuid().nullable() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.rpc("set_analisi_macrovoce", {
      _righe: data.righe, _macrovoce_id: data.macrovoceId as string,
    });
    if (error) throw new Error(mapServerError(error));
    return { ok: true };
  });
