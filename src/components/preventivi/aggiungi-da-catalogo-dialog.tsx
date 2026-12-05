import { useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { BookOpen, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { addVociDaCatalogoPreventivo } from "@/lib/catalogo.functions";
import {
  normalizeCatalogoText,
  resolveCategoriaPerMacrovoce,
  type CatalogoMacrovoce,
  type CategoriaPreventivoLite,
} from "@/lib/catalogo";
import { eur } from "@/lib/format";

export function AggiungiDaCatalogoDialog({
  preventivoId,
  macrovoci,
  categorieEsistenti,
  canSeeCosts,
  disabled,
  onDone,
}: {
  preventivoId: string;
  macrovoci: CatalogoMacrovoce[];
  categorieEsistenti: CategoriaPreventivoLite[];
  canSeeCosts: boolean;
  disabled?: boolean;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [macroId, setMacroId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const addFn = useServerFn(addVociDaCatalogoPreventivo);

  const activeMacros = useMemo(
    () => macrovoci.filter((m) => !m.archived_at),
    [macrovoci],
  );

  useEffect(() => {
    if (!open) return;
    setSearch("");
    setSelectedIds([]);
    if (!macroId || !activeMacros.some((m) => m.id === macroId)) {
      const withItems = activeMacros.find((m) => m.sottovoci.some((s) => !s.archived_at));
      setMacroId(withItems?.id ?? activeMacros[0]?.id ?? "");
    }
  }, [open, activeMacros, macroId]);

  const currentMacro = useMemo(
    () => activeMacros.find((m) => m.id === macroId) ?? null,
    [activeMacros, macroId],
  );

  const resolution = useMemo(
    () => (currentMacro ? resolveCategoriaPerMacrovoce(categorieEsistenti, currentMacro) : null),
    [categorieEsistenti, currentMacro],
  );

  const sottovoci = useMemo(() => {
    if (!currentMacro) return [];
    const active = currentMacro.sottovoci.filter((s) => !s.archived_at);
    const q = normalizeCatalogoText(search);
    if (!q) return active;
    return active.filter(
      (s) =>
        normalizeCatalogoText(s.descrizione).includes(q) ||
        normalizeCatalogoText(s.codice).includes(q) ||
        s.sinonimi.some((sin) => normalizeCatalogoText(sin).includes(q)),
    );
  }, [currentMacro, search]);

  const toggleId = (id: string) =>
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );

  const allSelected =
    sottovoci.length > 0 && sottovoci.every((s) => selectedIds.includes(s.id));

  const toggleAll = () => {
    if (allSelected) {
      const visible = new Set(sottovoci.map((s) => s.id));
      setSelectedIds((prev) => prev.filter((id) => !visible.has(id)));
    } else {
      const next = new Set(selectedIds);
      for (const s of sottovoci) next.add(s.id);
      setSelectedIds(Array.from(next));
    }
  };

  const add = useMutation({
    mutationFn: async () =>
      await addFn({
        data: {
          preventivo_id: preventivoId,
          macrovoce_id: macroId,
          sottovoci_ids: selectedIds,
        },
      }),
    onSuccess: (res) => {
      toast.success(
        res.categoria_riutilizzata
          ? `${res.voci_aggiunte} voci aggiunte alla categoria esistente`
          : `Categoria creata con ${res.voci_aggiunte} voci dal catalogo`,
      );
      setOpen(false);
      onDone();
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          <BookOpen className="h-4 w-4 mr-1" /> Aggiungi da catalogo
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Aggiungi lavorazioni da catalogo</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Macrovoce</Label>
            <Select
              value={macroId}
              onValueChange={(v) => {
                setMacroId(v);
                setSelectedIds([]);
                setSearch("");
              }}
            >
              <SelectTrigger><SelectValue placeholder="Seleziona macrovoce" /></SelectTrigger>
              <SelectContent>
                {activeMacros.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.codice ? `${m.codice} — ` : ""}{m.descrizione} ({m.sottovoci.filter((s) => !s.archived_at).length})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {resolution && (
              <p className="text-xs text-muted-foreground">
                {resolution.action === "reuse"
                  ? `La categoria "${resolution.titolo}" è già presente nel preventivo e verrà riutilizzata.`
                  : `Verrà creata la categoria "${resolution.titolo}" collegata al catalogo.`}
              </p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2 sm:items-center sm:justify-between">
            <div className="relative flex-1">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                className="pl-9"
                value={search}
                placeholder="Filtra sottovoci…"
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {sottovoci.length > 0 && (
              <Button type="button" size="sm" variant="ghost" onClick={toggleAll}>
                {allSelected ? "Deseleziona tutte" : "Seleziona tutte"}
              </Button>
            )}
          </div>

          <div className="border rounded-md divide-y max-h-72 overflow-y-auto">
            {sottovoci.length === 0 ? (
              <div className="p-4 text-sm text-muted-foreground text-center">
                Nessuna sottovoce disponibile in questa macrovoce. Puoi aggiungerle dalla pagina Catalogo lavorazioni.
              </div>
            ) : (
              sottovoci.map((s) => {
                const checked = selectedIds.includes(s.id);
                return (
                  <label
                    key={s.id}
                    className="flex items-start gap-3 p-3 hover:bg-muted/40 cursor-pointer"
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => toggleId(s.id)}
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        {s.codice && (
                          <span className="font-mono text-xs text-muted-foreground">{s.codice}</span>
                        )}
                        <span>{s.descrizione}</span>
                        {s.unita_misura && (
                          <Badge variant="outline" className="text-xs font-normal">{s.unita_misura}</Badge>
                        )}
                      </div>
                      {canSeeCosts && (s.prezzo_riferimento != null || s.costo_riferimento != null) && (
                        <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                          {s.prezzo_riferimento != null && <span>Prezzo rif.: {eur(s.prezzo_riferimento)}</span>}
                          {s.costo_riferimento != null && <span>Costo rif.: {eur(s.costo_riferimento)}</span>}
                        </div>
                      )}
                    </div>
                  </label>
                );
              })
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Descrizione, U.M. e valori di riferimento vengono copiati nel preventivo: potrai modificarli liberamente senza alterare il catalogo.
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Annulla</Button>
          <Button disabled={selectedIds.length === 0 || add.isPending} onClick={() => add.mutate()}>
            {add.isPending ? "Aggiunta…" : `Aggiungi (${selectedIds.length})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}