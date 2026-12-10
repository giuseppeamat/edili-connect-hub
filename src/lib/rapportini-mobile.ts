import { z } from "zod";
import { espandiMultiPersona, validaRigheLavorazione } from "./rapportini-lavorazioni";

const uuid = z.string().uuid();
export const mobileRigaSchema = z.object({
  key: z.string(),
  id: uuid.nullable().optional(),
  membro_id: z.union([uuid, z.literal("")]),
  ore: z.string().max(20),
  lavorazione_id: uuid.nullable(),
  lavorazione_label: z.string().nullable().optional(),
  mansione: z.string().max(100),
  nota: z.string().max(500),
});
export const mobileBozzaSchema = z.object({
  presenze: z.array(uuid).max(200),
  righe: z.array(mobileRigaSchema).max(200),
  lavorazione: uuid.nullable(),
  ore: z.string().max(20),
  persone: z.array(uuid).max(200),
  passo: z.number().int().min(0).max(3),
  descrizione: z.string().max(2000),
  data: z.string().optional(),
  commessa_id: uuid.optional(),
});
export type MobileBozza = z.infer<typeof mobileBozzaSchema>;
export type MobileRiga = z.infer<typeof mobileRigaSchema>;
export const mobileContextSchema = z.object({
  rapportino: z
    .object({
      id: uuid,
      commessa_id: uuid,
      data: z.string(),
      stato: z.string(),
      updated_at: z.string(),
      descrizione: z.string().nullable(),
      bozza: mobileBozzaSchema.nullable(),
      can_edit: z.boolean(),
    })
    .nullable(),
  righe: z.array(
    z.object({
      id: uuid,
      membro_id: uuid,
      ore: z.coerce.number(),
      lavorazione_id: uuid.nullable(),
      lavorazione_label: z.string().nullable(),
      mansione: z.string().nullable(),
      nota: z.string().nullable(),
    }),
  ),
  membri: z.array(
    z.object({
      id: uuid,
      nome: z.string().nullable(),
      cognome: z.string().nullable(),
      in_squadra: z.boolean(),
    }),
  ),
});
export type MobileContext = z.infer<typeof mobileContextSchema>;
export const nuovaBozzaMobile = (): MobileBozza => ({
  presenze: [],
  righe: [],
  lavorazione: null,
  ore: "8",
  persone: [],
  passo: 0,
  descrizione: "",
});
export function aggiungiGruppoMobile(bozza: MobileBozza, key: () => string): MobileBozza {
  const ore = Number(bozza.ore.replace(",", "."));
  return {
    ...bozza,
    righe: [
      ...bozza.righe,
      ...espandiMultiPersona(bozza.persone, ore, bozza.lavorazione).map((r) => ({
        key: key(),
        membro_id: r.membro_id,
        ore: String(r.ore),
        lavorazione_id: r.lavorazione_id ?? null,
        mansione: "",
        nota: "",
      })),
    ],
  };
}
export function righeNumericheMobile(bozza: MobileBozza) {
  return bozza.righe.map((r) => ({ ...r, ore: Number(r.ore.replace(",", ".")) }));
}
export function erroreMobile(bozza: MobileBozza, nome?: (id: string) => string) {
  return validaRigheLavorazione(righeNumericheMobile(bozza), nome);
}
/** Reconcile server-assigned row IDs so the next correction targets individual rows. */
export function allineaIdMobile(bozza: MobileBozza, righe: MobileContext["righe"]): MobileBozza {
  const used = new Set<string>();
  return {
    ...bozza,
    righe: bozza.righe.map((r) => {
      const found = righe.find(
        (x) =>
          !used.has(x.id) &&
          (r.id
            ? x.id === r.id
            : x.membro_id === r.membro_id &&
              x.lavorazione_id === r.lavorazione_id &&
              x.ore === Number(r.ore.replace(",", "."))),
      );
      if (!found) return r;
      used.add(found.id);
      return { ...r, id: found.id };
    }),
  };
}
