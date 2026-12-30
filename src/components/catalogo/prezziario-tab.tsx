import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Archive, FileSpreadsheet, Pencil, Plus, RotateCcw, Search, X } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { archivePrezziarioVoce, getPrezziario, prezziarioKeys } from "@/lib/prezziario.functions";
import {
  CAMPI_PREZZO, capitoliPrezziario, cercaPrezziario, daCompletare, formatPrezzo, indicizzaPrezziario,
  SENZA_CAPITOLO, type VocePrezziario,
} from "@/lib/prezziario";
import { ricercaAttiva } from "@/lib/ricerca-testo";
import { PrezziarioVoceDialog } from "@/components/catalogo/prezziario-voce-dialog";
import { PrezziarioImportDialog } from "@/components/catalogo/prezziario-import-dialog";

const TUTTI = "__tutti__";
const PASSO = 50;

export function PrezziarioTab() {
  const qc = useQueryClient();
  const getFn = useServerFn(getPrezziario);
  const archFn = useServerFn(archivePrezziarioVoce);
  const [testo, setTesto] = useState("");
  const [capitolo, setCapitolo] = useState(TUTTI);
  const [archiviate, setArchiviate] = useState(false);
  const [soloDaCompletare, setSoloDaCompletare] = useState(false);
  const [limite, setLimite] = useState(PASSO);
  const [aperte, setAperte] = useState<Record<string, boolean>>({});
  const [voceDialog, setVoceDialog] = useState<{ open: boolean; voce: VocePrezziario | null }>({ open: false, voce: null });
  const [importOpen, setImportOpen] = useState(false);

  const { data, isLoading, error } = useQuery({
    queryKey: prezziarioKeys.list(archiviate),
    queryFn: async () => await getFn({ data: { includeArchived: archiviate } }),
  });
  const voci = useMemo(() => data?.voci ?? [], [data]);
  const canManage = data?.can_manage === true;
  const canSeePrices = data?.can_see_prices === true;

  const indice = useMemo(() => indicizzaPrezziario(voci), [voci]);
  const capitoli = useMemo(() => capitoliPrezziario(voci), [voci]);
  const cerca = useDeferredValue(testo);
  const filtrate = useMemo(() => {
    const r = cercaPrezziario(indice, cerca, capitolo === TUTTI ? null : capitolo);
    return soloDaCompletare ? r.filter(daCompletare) : r;
  }, [indice, cerca, capitolo, soloDaCompletare]);
  useEffect(() => setLimite(PASSO), [cerca, capitolo, soloDaCompletare, archiviate]);

  const attive = voci.filter((v) => !v.archived_at);
  const nDaCompletare = attive.filter(daCompletare).length;
  const filtroAttivo = ricercaAttiva(testo) || capitolo !== TUTTI || soloDaCompletare;

  const archivia = useMutation({
    mutationFn: async (p: { v: VocePrezziario; restore: boolean }) =>
      await archFn({ data: { id: p.v.id, expected_updated_at: p.v.updated_at, restore: p.restore } }),
    onSuccess: (_, p) => {
      toast.success(p.restore ? "Voce ripristinata" : "Voce archiviata");
      qc.invalidateQueries({ queryKey: prezziarioKeys.all });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="min-w-0 space-y-4">
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
            <div className="relative min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input type="search" aria-label="Cerca nel prezziario" value={testo}
                className="pl-9 pr-10 [&::-webkit-search-cancel-button]:hidden"
                placeholder="Cerca per codice o descrizione…" onChange={(e) => setTesto(e.target.value)} />
              {testo !== "" && (
                <Button type="button" size="icon" variant="ghost" aria-label="Svuota ricerca"
                  className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2" onClick={() => setTesto("")}>
                  <X className="h-4 w-4" />
                </Button>
              )}
            </div>
            <Select value={capitolo} onValueChange={setCapitolo}>
              <SelectTrigger aria-label="Capitolo" className="min-w-0"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={TUTTI}>Tutti i capitoli</SelectItem>
                {capitoli.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="flex min-h-9 items-center gap-2">
                <Switch id="prz-da-completare" checked={soloDaCompletare} onCheckedChange={setSoloDaCompletare} />
                <Label htmlFor="prz-da-completare" className="cursor-pointer text-sm">Solo da completare ({nDaCompletare})</Label>
              </div>
              {canManage && (
                <div className="flex min-h-9 items-center gap-2">
                  <Switch id="prz-archiviate" checked={archiviate} onCheckedChange={setArchiviate} />
                  <Label htmlFor="prz-archiviate" className="cursor-pointer text-sm">Mostra archiviate</Label>
                </div>
              )}
            </div>
            {canManage && (
              <div className="flex flex-wrap gap-2">
                {canSeePrices && (
                  <Button variant="outline" onClick={() => setImportOpen(true)}>
                    <FileSpreadsheet className="mr-1 h-4 w-4" /> Importa da Excel
                  </Button>
                )}
                <Button onClick={() => setVoceDialog({ open: true, voce: null })}>
                  <Plus className="mr-1 h-4 w-4" /> Nuova voce
                </Button>
              </div>
            )}
          </div>
          <div aria-live="polite" className="text-sm tabular-nums text-muted-foreground">
            {filtroAttivo ? `${filtrate.length} di ${voci.length}` : `${attive.length} voci · ${capitoli.length} capitoli`}
            {!canSeePrices && data ? " · prezzi visibili solo a chi vede i dati economici" : ""}
          </div>
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="p-4 text-sm text-muted-foreground">Caricamento prezziario…</div>
      ) : error ? (
        <Card><CardContent className="py-8 text-center text-sm text-destructive">{(error as Error).message}</CardContent></Card>
      ) : voci.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            Il prezziario è vuoto.{canManage && canSeePrices ? " Importalo da Excel oppure aggiungi la prima voce." : ""}
          </CardContent>
        </Card>
      ) : filtrate.length === 0 ? (
        <Card>
          <CardContent className="py-6 text-center text-muted-foreground">
            <div className="break-words">
              {ricercaAttiva(testo) ? `Nessun risultato per «${testo.trim()}»` : "Nessuna voce con questi filtri"}
            </div>
            <Button type="button" variant="outline" size="sm" className="mt-3"
              onClick={() => { setTesto(""); setCapitolo(TUTTI); setSoloDaCompletare(false); }}>
              Azzera ricerca
            </Button>
          </CardContent>
        </Card>
      ) : (
        <ul className="space-y-2" aria-label="Voci del prezziario">
          {filtrate.slice(0, limite).map((v) => {
            const aperta = !!aperte[v.id];
            const lunga = v.descrizione.length > 220;
            return (
              <li key={v.id}>
                <Card className={v.archived_at ? "opacity-60" : ""}>
                  <CardContent className="space-y-2 p-3">
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="break-all font-mono text-xs font-medium">{v.codice || "(senza codice)"}</span>
                          {daCompletare(v)
                            ? <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">Da completare</Badge>
                            : <Badge variant="outline" className="font-normal">{v.unita_misura}</Badge>}
                          {v.archived_at && <Badge variant="secondary">Archiviata</Badge>}
                        </div>
                        <div className="break-words text-xs text-muted-foreground">{v.capitolo ?? SENZA_CAPITOLO}</div>
                      </div>
                      {canManage && (
                        <div className="flex shrink-0 gap-1">
                          {!v.archived_at && (
                            <Button size="icon" variant="ghost" aria-label={`Modifica ${v.codice}`} onClick={() => setVoceDialog({ open: true, voce: v })}>
                              <Pencil className="h-4 w-4" />
                            </Button>
                          )}
                          <Button size="icon" variant="ghost" disabled={archivia.isPending}
                            aria-label={v.archived_at ? `Ripristina ${v.codice}` : `Archivia ${v.codice}`}
                            onClick={() => archivia.mutate({ v, restore: !!v.archived_at })}>
                            {v.archived_at ? <RotateCcw className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                          </Button>
                        </div>
                      )}
                    </div>
                    <p className={`whitespace-pre-line break-words text-sm ${lunga && !aperta ? "line-clamp-3" : ""}`}>{v.descrizione}</p>
                    {lunga && (
                      <button type="button" className="text-xs underline text-muted-foreground hover:text-foreground"
                        aria-expanded={aperta} onClick={() => setAperte((p) => ({ ...p, [v.id]: !aperta }))}>
                        {aperta ? "Riduci testo" : "Testo completo"}
                      </button>
                    )}
                    {canSeePrices && (
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 border-t pt-2 text-xs sm:grid-cols-4">
                        {CAMPI_PREZZO.map((c) => (
                          <div key={c.campo} className="min-w-0">
                            <dt className="text-muted-foreground">{c.etichetta}</dt>
                            <dd className={`tabular-nums ${c.campo === "prezzo_preventivo" ? "font-semibold" : ""}`}>{formatPrezzo(v[c.campo])}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      {filtrate.length > limite && (
        <div className="text-center">
          <Button variant="outline" onClick={() => setLimite((l) => l + PASSO)}>
            Mostra altre voci ({filtrate.length - limite} rimanenti)
          </Button>
        </div>
      )}

      <PrezziarioVoceDialog
        voce={voceDialog.voce} capitoli={capitoli.filter((c) => c !== SENZA_CAPITOLO)}
        capitoloPredefinito={capitolo === TUTTI || capitolo === SENZA_CAPITOLO ? "" : capitolo}
        canSeePrices={canSeePrices} open={voceDialog.open}
        onOpenChange={(open) => setVoceDialog((p) => ({ ...p, open }))}
      />
      {canManage && canSeePrices && (
        <PrezziarioImportDialog attuali={attive} revisione={data?.revisione ?? ""} open={importOpen} onOpenChange={setImportOpen} />
      )}
    </div>
  );
}
