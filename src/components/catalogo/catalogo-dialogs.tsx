import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  catalogoKeys,
  saveCatalogoMacrovoce,
  saveCatalogoSottovoce,
} from "@/lib/catalogo.functions";
import {
  parseSinonimiInput,
  type CatalogoMacrovoce,
  type CatalogoSottovoce,
} from "@/lib/catalogo";

function numOrNull(raw: string): number | null {
  const s = raw.trim().replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : Number.NaN;
}

export function MacrovoceDialog({
  macrovoce,
  open,
  onOpenChange,
}: {
  macrovoce: CatalogoMacrovoce | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const saveFn = useServerFn(saveCatalogoMacrovoce);
  const [codice, setCodice] = useState("");
  const [descrizione, setDescrizione] = useState("");
  const [sinonimiRaw, setSinonimiRaw] = useState("");

  useEffect(() => {
    if (!open) return;
    setCodice(macrovoce?.codice ?? "");
    setDescrizione(macrovoce?.descrizione ?? "");
    setSinonimiRaw((macrovoce?.sinonimi ?? []).join(", "));
  }, [open, macrovoce]);

  const save = useMutation({
    mutationFn: async () =>
      await saveFn({
        data: {
          ...(macrovoce ? { id: macrovoce.id, expected_updated_at: macrovoce.updated_at } : {}),
          codice: codice.trim() || null,
          descrizione: descrizione.trim(),
          sinonimi: parseSinonimiInput(sinonimiRaw),
        },
      }),
    onSuccess: () => {
      toast.success(macrovoce ? "Macrovoce aggiornata" : "Macrovoce creata");
      qc.invalidateQueries({ queryKey: catalogoKeys.all });
      onOpenChange(false);
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{macrovoce ? "Modifica macrovoce" : "Nuova macrovoce"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <Label>Codice</Label>
              <Input
                value={codice}
                maxLength={40}
                placeholder="Es. 25"
                onChange={(e) => setCodice(e.target.value)}
              />
            </div>
            <div className="sm:col-span-3">
              <Label>Descrizione *</Label>
              <Input
                value={descrizione}
                maxLength={200}
                placeholder="Es. Opere murarie"
                onChange={(e) => setDescrizione(e.target.value)}
              />
            </div>
          </div>
          <div>
            <Label>Sinonimi (separati da virgola)</Label>
            <Textarea
              rows={2}
              value={sinonimiRaw}
              placeholder="Es. murature, nuove opere, pareti esterne, tramezze"
              onChange={(e) => setSinonimiRaw(e.target.value)}
            />
            <p className="text-xs text-muted-foreground mt-1">
              Usati per la ricerca e per riconoscere le categorie nei computi importati.
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Annulla</Button>
          <Button disabled={!descrizione.trim() || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Salvataggio…" : "Salva"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SottovoceDialog({
  sottovoce,
  defaultMacrovoceId,
  macrovoci,
  canSeeCosts,
  open,
  onOpenChange,
}: {
  sottovoce: CatalogoSottovoce | null;
  defaultMacrovoceId: string | null;
  macrovoci: CatalogoMacrovoce[];
  canSeeCosts: boolean;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const saveFn = useServerFn(saveCatalogoSottovoce);
  const [macroId, setMacroId] = useState("");
  const [codice, setCodice] = useState("");
  const [descrizione, setDescrizione] = useState("");
  const [um, setUm] = useState("");
  const [prezzo, setPrezzo] = useState("");
  const [costo, setCosto] = useState("");
  const [ore, setOre] = useState("");
  const [mat, setMat] = useState("");
  const [noli, setNoli] = useState("");
  const [sub, setSub] = useState("");
  const [sinonimiRaw, setSinonimiRaw] = useState("");

  useEffect(() => {
    if (!open) return;
    setMacroId(sottovoce?.macrovoce_id ?? defaultMacrovoceId ?? macrovoci[0]?.id ?? "");
    setCodice(sottovoce?.codice ?? "");
    setDescrizione(sottovoce?.descrizione ?? "");
    setUm(sottovoce?.unita_misura ?? "");
    setPrezzo(sottovoce?.prezzo_riferimento != null ? String(sottovoce.prezzo_riferimento) : "");
    setCosto(sottovoce?.costo_riferimento != null ? String(sottovoce.costo_riferimento) : "");
    setOre(sottovoce?.ore_per_unita != null ? String(sottovoce.ore_per_unita) : "");
    const sv: any = sottovoce;
    setMat(sv?.costo_materiali_unitario != null ? String(sv.costo_materiali_unitario) : "");
    setNoli(sv?.costo_noli_unitario != null ? String(sv.costo_noli_unitario) : "");
    setSub(sv?.costo_subappalti_unitario != null ? String(sv.costo_subappalti_unitario) : "");
    setSinonimiRaw((sottovoce?.sinonimi ?? []).join(", "));
  }, [open, sottovoce, defaultMacrovoceId, macrovoci]);

  const pVal = numOrNull(prezzo);
  const cVal = numOrNull(costo);
  const oVal = numOrNull(ore);
  const mVal = numOrNull(mat);
  const nVal = numOrNull(noli);
  const sVal = numOrNull(sub);
  const bad = (v: number | null) => v !== null && (Number.isNaN(v) || v < 0);
  const numInvalid =
    canSeeCosts &&
    (bad(mVal) || bad(nVal) || bad(sVal) || (pVal !== null && (Number.isNaN(pVal) || pVal < 0)) ||
      (cVal !== null && (Number.isNaN(cVal) || cVal < 0)) ||
      (oVal !== null && (Number.isNaN(oVal) || oVal < 0)));

  const save = useMutation({
    mutationFn: async () =>
      await saveFn({
        data: {
          ...(sottovoce ? { id: sottovoce.id, expected_updated_at: sottovoce.updated_at } : {}),
          macrovoce_id: macroId,
          codice: codice.trim() || null,
          descrizione: descrizione.trim(),
          unita_misura: um.trim() || null,
          ...(canSeeCosts
            ? {
                prezzo_riferimento: pVal,
                costo_riferimento: cVal,
                ore_per_unita: oVal,
                costo_materiali_unitario: mVal,
                costo_noli_unitario: nVal,
                costo_subappalti_unitario: sVal,
              }
            : {}),
          sinonimi: parseSinonimiInput(sinonimiRaw),
        },
      }),
    onSuccess: () => {
      toast.success(sottovoce ? "Sottovoce aggiornata" : "Sottovoce aggiunta");
      qc.invalidateQueries({ queryKey: catalogoKeys.all });
      onOpenChange(false);
    },
    onError: (e: any) => toast.error(e.message),
  });

  const activeMacros = macrovoci.filter((m) => !m.archived_at || m.id === macroId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{sottovoce ? "Modifica sottovoce" : "Nuova sottovoce"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Macrovoce *</Label>
            <Select value={macroId} onValueChange={setMacroId}>
              <SelectTrigger><SelectValue placeholder="Seleziona macrovoce" /></SelectTrigger>
              <SelectContent>
                {activeMacros.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.codice ? `${m.codice} — ` : ""}{m.descrizione}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label>Codice</Label>
              <Input value={codice} maxLength={50} placeholder="Facoltativo" onChange={(e) => setCodice(e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <Label>Unità di misura</Label>
              <Input value={um} maxLength={20} placeholder="Es. mq, ml, cad, corpo" onChange={(e) => setUm(e.target.value)} />
            </div>
          </div>
          <div>
            <Label>Descrizione *</Label>
            <Textarea
              rows={2}
              value={descrizione}
              maxLength={500}
              placeholder="Es. Rimozione sanitari"
              onChange={(e) => setDescrizione(e.target.value)}
            />
          </div>
          {canSeeCosts && (
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label>Prezzo rif. (€)</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={prezzo}
                  placeholder="—"
                  onChange={(e) => setPrezzo(e.target.value)}
                />
              </div>
              <div>
                <Label>Costo rif. (€)</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={costo}
                  placeholder="—"
                  onChange={(e) => setCosto(e.target.value)}
                />
              </div>
              <div>
                <Label>Ore / unità</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={ore}
                  placeholder="—"
                  onChange={(e) => setOre(e.target.value)}
                />
              </div>
            </div>
          )}
          {canSeeCosts && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">
                Previsti di default per unità di misura (usati quando aggiungi la voce a un preventivo, moltiplicati per la quantità)
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                {([["Materiali €/unità", mat, setMat], ["Noli €/unità", noli, setNoli], ["Subappalti €/unità", sub, setSub]] as const).map(([lbl, val, set]) => (
                  <div key={lbl}>
                    <Label>{lbl}</Label>
                    <Input type="number" min="0" step="0.01" inputMode="decimal" value={val} placeholder="—" onChange={(e) => set(e.target.value)} />
                  </div>
                ))}
              </div>
            </div>
          )}
          {numInvalid && (
            <p className="text-xs text-destructive">Prezzo, costo e ore devono essere numeri maggiori o uguali a zero.</p>
          )}
          <div>
            <Label>Sinonimi (separati da virgola)</Label>
            <Input
              value={sinonimiRaw}
              placeholder="Es. smontaggio sanitari, demolizione sanitari"
              onChange={(e) => setSinonimiRaw(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Annulla</Button>
          <Button
            disabled={!macroId || !descrizione.trim() || numInvalid || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? "Salvataggio…" : "Salva"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}