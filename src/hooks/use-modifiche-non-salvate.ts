import { useEffect, useId } from "react";
import { modificheNonSalvate } from "@/lib/rapportino-navigazione";

/** Segnala al registro che questa sezione ha modifiche non ancora salvate. */
export function useSegnalaModifiche(attive: boolean) {
  const chiave = useId();
  useEffect(() => {
    modificheNonSalvate.segnala(chiave, attive);
    return () => modificheNonSalvate.segnala(chiave, false);
  }, [chiave, attive]);
}
