import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { prezziarioKeys, savePrezziarioVoce } from "@/lib/prezziario.functions";
import { CAMPI_PREZZO, type PrezziPrezziario, type VocePrezziario } from "@/lib/prezziario";
import { leggiPrezzo, MAX_CODICE, MAX_DESCRIZIONE, MAX_UM } from "@/lib/prezziario-import";

type Form = {
  codice: string; capitolo: string; descrizione: string; unita_misura: string;
} & Record<keyof PrezziPrezziario, string>;

const prezzoTesto = (v: number | null) => (v === null || v === undefined ? "" : String(v).replace(".", ","));

function formDa(v: VocePrezziario | null, capitolo: string): Form {
  return {
    codice: v?.codice ?? "", capitolo: v?.capitolo ?? capitolo, descrizione: v?.descrizione ?? "",
    unita_misura: v?.unita_misura ?? "",
    prezzo_listino_cciaa: prezzoTesto(v?.prezzo_listino_cciaa ?? null),
    prezzo_minimo: prezzoTesto(v?.prezzo_minimo ?? null),
    prezzo_preventivo: prezzoTesto(v?.prezzo_preventivo ?? null),
    prezzo_massimo_sconto: prezzoTesto(v?.prezzo_massimo_sconto ?? null),
  };
}

export function PrezziarioVoceDialog({ voce, capitoli, capitoloPredefinito, canSeePrices, open, onOpenChange }: {
  voce: VocePrezziario | null;
  capitoli: string[];
  capitoloPredefinito: string;
  canSeePrices: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const saveFn = useServerFn(savePrezziarioVoce);
  const [f, setF] = useState<Form>(() => formDa(voce, capitoloPredefinito));
  useEffect(() => { if (open) setF(formDa(voce, capitoloPredefinito)); }, [open, voce, capitoloPredefinito]);

  const prezzi = CAMPI_PREZZO.map((c) => ({ ...c, esito: leggiPrezzo(f[c.campo]) }));
  const prezziValidi = prezzi.every((p) => p.esito.valido);
  const valido = f.descrizione.trim() !== "" && prezziValidi;

  const salva = useMutation({
    mutationFn: async () =>
      await saveFn({
        data: {
          ...(voce ? { id: voce.id, expected_updated_at: voce.updated_at } : {}),
          codice: f.codice.trim(),
          capitolo: f.capitolo.trim() || null,
          descrizione: f.descrizione.trim(),
          unita_misura: f.unita_misura.trim() || null,
          prezzo_listino_cciaa: prezzi[0]?.esito.valore ?? null,
          prezzo_minimo: prezzi[1]?.esito.valore ?? null,
          prezzo_preventivo: prezzi[2]?.esito.valore ?? null,
          prezzo_massimo_sconto: prezzi[3]?.esito.valore ?? null,
        },
      }),
    onSuccess: () => {
      toast.success(voce ? "Voce del prezziario aggiornata" : "Voce aggiunta al prezziario");
      qc.invalidateQueries({ queryKey: prezziarioKeys.all });
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{voce ? "Modifica voce del prezziario" : "Nuova voce del prezziario"}</DialogTitle>
          <DialogDescription>
            Prezzi di vendita, IVA esclusa. Le modifiche non cambiano i preventivi già fatti.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => { e.preventDefault(); if (valido && !salva.isPending) salva.mutate(); }}
        >
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem]">
            <div className="space-y-1.5">
              <Label htmlFor="prz-codice">Codice</Label>
              <Input id="prz-codice" value={f.codice} maxLength={MAX_CODICE} className="font-mono"
                onChange={(e) => setF({ ...f, codice: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="prz-capitolo">Capitolo</Label>
              <Input id="prz-capitolo" value={f.capitolo} maxLength={300} list="prz-capitoli"
                onChange={(e) => setF({ ...f, capitolo: e.target.value })} />
              <datalist id="prz-capitoli">{capitoli.map((c) => <option key={c} value={c} />)}</datalist>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="prz-um">U.M.</Label>
              <Input id="prz-um" value={f.unita_misura} maxLength={MAX_UM}
                onChange={(e) => setF({ ...f, unita_misura: e.target.value })} />
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor="prz-descrizione">Descrizione completa *</Label>
              <span className="text-xs tabular-nums text-muted-foreground">
                {f.descrizione.length.toLocaleString("it-IT")} / {MAX_DESCRIZIONE.toLocaleString("it-IT")}
              </span>
            </div>
            <Textarea id="prz-descrizione" rows={8} value={f.descrizione} maxLength={MAX_DESCRIZIONE}
              onChange={(e) => setF({ ...f, descrizione: e.target.value })} />
          </div>
          {canSeePrices ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {prezzi.map((p) => (
                <div key={p.campo} className="space-y-1.5">
                  <Label htmlFor={`prz-${p.campo}`} className="text-xs">{p.etichetta} (€)</Label>
                  <Input id={`prz-${p.campo}`} inputMode="decimal" className="text-right tabular-nums"
                    value={f[p.campo]} aria-invalid={!p.esito.valido}
                    onChange={(e) => setF({ ...f, [p.campo]: e.target.value })} />
                  {!p.esito.valido && <p className="text-xs text-destructive">Prezzo non valido</p>}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              I prezzi sono visibili e modificabili solo da chi vede i dati economici: salvando, restano quelli attuali.
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Annulla</Button>
            <Button type="submit" disabled={!valido || salva.isPending}>
              {salva.isPending ? "Salvataggio…" : "Salva"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
