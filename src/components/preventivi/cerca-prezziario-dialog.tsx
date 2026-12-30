import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { addVociDaPrezziario, getPrezziario, prezziarioKeys } from "@/lib/prezziario.functions";
import {
  capitoliPrezziario, cercaPrezziario, daCompletare, formatPrezzo, indicizzaPrezziario,
  testiVarianti, titoloBreveVoce, type VocePrezziario,
} from "@/lib/prezziario";
import { leggiPrezzo } from "@/lib/prezziario-import";

const TUTTI = "__tutti__";
const NUOVA = "__nuova__";
const PASSO = 40;
type Scelta = { quantita: string; prezzo: string };

export function CercaPrezziarioDialog({ preventivoId, categorie, onDone }: {
  preventivoId: string;
  categorie: { id: string; titolo: string }[];
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [testo, setTesto] = useState("");
  const [capitolo, setCapitolo] = useState(TUTTI);
  const [categoria, setCategoria] = useState("");
  const [nuovaCategoria, setNuovaCategoria] = useState("");
  const [scelte, setScelte] = useState<Record<string, Scelta>>({});
  const [limite, setLimite] = useState(PASSO);
  const [complete, setComplete] = useState<Record<string, boolean>>({});
  const getFn = useServerFn(getPrezziario);
  const addFn = useServerFn(addVociDaPrezziario);

  const { data, isLoading, error } = useQuery({
    queryKey: prezziarioKeys.list(false),
    queryFn: () => getFn({ data: { includeArchived: false } }),
    enabled: open,
  });
  const voci = useMemo(() => data?.voci ?? [], [data]);
  const canSeePrices = data?.can_see_prices === true;
  const indice = useMemo(() => indicizzaPrezziario(voci), [voci]);
  const capitoli = useMemo(() => capitoliPrezziario(voci), [voci]);
  const varianti = useMemo(() => testiVarianti(voci), [voci]);
  const cerca = useDeferredValue(testo);
  const risultati = useMemo(
    () => cercaPrezziario(indice, cerca, capitolo === TUTTI ? null : capitolo),
    [indice, cerca, capitolo],
  );
  useEffect(() => setLimite(PASSO), [cerca, capitolo]);
  useEffect(() => {
    if (!open) return;
    setTesto(""); setCapitolo(TUTTI); setScelte({}); setComplete({}); setNuovaCategoria("");
    setCategoria(categorie[0]?.id ?? NUOVA);
  }, [open]);

  const selezionate = useMemo(() => voci.filter((v) => scelte[v.id] !== undefined), [voci, scelte]);
  const sceltaValida = (s: Scelta) => {
    const q = leggiPrezzo(s.quantita);
    const p = leggiPrezzo(s.prezzo);
    return q.valido && q.valore !== null && q.valore > 0 && (!canSeePrices || (p.valido && p.valore !== null));
  };
  const valide = selezionate.length > 0 && selezionate.length <= 200 &&
    selezionate.every((v) => { const s = scelte[v.id]; return !!s && sceltaValida(s); }) &&
    (categoria !== NUOVA ? !!categoria : nuovaCategoria.trim() !== "");

  const toggle = (v: VocePrezziario) => setScelte((p) => {
    const n = { ...p };
    if (n[v.id]) delete n[v.id];
    else n[v.id] = { quantita: "1", prezzo: v.prezzo_preventivo === null ? "" : String(v.prezzo_preventivo).replace(".", ",") };
    return n;
  });
  const cambia = (id: string, patch: Partial<Scelta>) => setScelte((p) => {
    const s = p[id]; return s ? { ...p, [id]: { ...s, ...patch } } : p;
  });

  const aggiungi = useMutation({
    mutationFn: async () => await addFn({
      data: {
        preventivo_id: preventivoId,
        categoria_id: categoria === NUOVA ? null : categoria,
        nuova_categoria: categoria === NUOVA ? nuovaCategoria.trim() : null,
        righe: selezionate.map((v) => {
          const s = scelte[v.id];
          return {
            prezziario_voce_id: v.id,
            quantita: leggiPrezzo(s?.quantita ?? "1").valore ?? 1,
            prezzo_unitario: canSeePrices ? leggiPrezzo(s?.prezzo ?? "").valore : null,
            titolo_breve: titoloBreveVoce(v.descrizione, varianti.get(v.id)),
          };
        }),
      },
    }),
    onSuccess: (r) => {
      toast.success(`${r.voci_aggiunte} voci del prezziario aggiunte al preventivo`);
      setOpen(false); onDone();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const risultatiId = new Set(risultati.slice(0, limite).map((v) => v.id));
  const nonVisibili = selezionate.filter((v) => !risultatiId.has(v.id));
  const campiScelta = (v: VocePrezziario) => {
    const s = scelte[v.id];
    if (!s) return null;
    const q = leggiPrezzo(s.quantita);
    const p = leggiPrezzo(s.prezzo);
    return (
      <div className="grid grid-cols-2 gap-3 border-t pt-2">
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`prz-q-${v.id}`} className="text-xs">Quantità</Label>
          <Input id={`prz-q-${v.id}`} inputMode="decimal" className="min-h-11 text-right" value={s.quantita}
            aria-invalid={!q.valido || q.valore === null || q.valore <= 0}
            onChange={(e) => cambia(v.id, { quantita: e.target.value })} />
        </div>
        {canSeePrices && (
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`prz-p-${v.id}`} className="text-xs">Prezzo unitario (€)</Label>
            <Input id={`prz-p-${v.id}`} inputMode="decimal" className="min-h-11 text-right" value={s.prezzo}
              aria-invalid={!p.valido || p.valore === null}
              onChange={(e) => cambia(v.id, { prezzo: e.target.value })} />
          </div>
        )}
        {!sceltaValida(s) && <p className="col-span-2 text-xs text-destructive">Inserisci una quantità maggiore di zero{canSeePrices ? " e un prezzo valido (anche zero)" : ""}.</p>}
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline"><Search className="mr-1 h-4 w-4" />Cerca nel prezziario</Button></DialogTrigger>
      <DialogContent className="flex max-h-[92dvh] max-w-3xl flex-col gap-0 p-0">
        <DialogHeader className="shrink-0 border-b p-4 pr-12 text-left">
          <DialogTitle>Cerca nel prezziario</DialogTitle>
          <DialogDescription>Seleziona le voci, indica quantità e prezzo e scegli la categoria. I prezzi sono IVA esclusa e restano modificabili nel preventivo.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)]">
            <div className="relative min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input type="search" aria-label="Ricerca nel prezziario" value={testo} placeholder="Codice o descrizione…"
                className="min-h-11 pl-9 pr-10 [&::-webkit-search-cancel-button]:hidden" onChange={(e) => setTesto(e.target.value)} />
              {testo !== "" && <Button variant="ghost" size="icon" aria-label="Svuota ricerca" className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2" onClick={() => setTesto("")}><X className="h-4 w-4" /></Button>}
            </div>
            <Select value={capitolo} onValueChange={setCapitolo}>
              <SelectTrigger aria-label="Filtro capitolo" className="min-h-11 min-w-0"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={TUTTI}>Tutti i capitoli</SelectItem>{capitoli.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid gap-2 rounded-md border p-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>Categoria del preventivo</Label>
              <Select value={categoria} onValueChange={setCategoria}>
                <SelectTrigger aria-label="Categoria del preventivo" className="min-h-11 min-w-0"><SelectValue /></SelectTrigger>
                <SelectContent>{categorie.map((c) => <SelectItem key={c.id} value={c.id}>{c.titolo}</SelectItem>)}<SelectItem value={NUOVA}>+ Nuova categoria</SelectItem></SelectContent>
              </Select>
            </div>
            {categoria === NUOVA && <div className="space-y-1"><Label htmlFor="prz-nuova-cat">Nome della nuova categoria</Label><Input id="prz-nuova-cat" maxLength={200} value={nuovaCategoria} className="min-h-11" onChange={(e) => setNuovaCategoria(e.target.value)} /></div>}
          </div>
          {isLoading ? <p className="text-sm text-muted-foreground">Caricamento prezziario…</p> : error ? <p className="text-sm text-destructive">{(error as Error).message}</p> : <>
            <p aria-live="polite" className="text-xs tabular-nums text-muted-foreground">{risultati.length} di {voci.length} voci · {selezionate.length} selezionate</p>
            {voci.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">Il prezziario è vuoto. Importalo dalla scheda Prezziario nel Catalogo lavorazioni.</p> : risultati.length === 0 ? <div className="py-4 text-center text-sm text-muted-foreground"><p>Nessun risultato per «{testo.trim()}»</p><Button variant="outline" className="mt-2" onClick={() => { setTesto(""); setCapitolo(TUTTI); }}>Azzera ricerca</Button></div> :
              <ul className="space-y-2" aria-label="Risultati prezziario">
                {risultati.slice(0, limite).map((v) => {
                  const scelta = scelte[v.id]; const t = varianti.get(v.id); const completo = !!complete[v.id];
                  return <li key={v.id} className={`min-w-0 space-y-2 rounded-md border p-3 ${scelta ? "border-primary/50 bg-primary/5" : ""}`}>
                    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3">
                      <Checkbox className="mt-1" aria-label={`Seleziona ${v.codice}`} checked={!!scelta} onCheckedChange={() => toggle(v)} />
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2"><span className="break-all font-mono text-xs font-semibold">{v.codice || "(senza codice)"}</span><span className="text-xs tabular-nums">{v.unita_misura ?? "U.M. da completare"}{canSeePrices ? ` · ${formatPrezzo(v.prezzo_preventivo)}` : ""}</span></div>
                        <div className="text-xs text-muted-foreground">{v.capitolo}</div>
                        {completo ? <p className="whitespace-pre-line break-words text-sm">{v.descrizione}</p> : <><p className="break-words text-sm">{t?.inizio ?? v.descrizione.slice(0, 110)}</p>{t?.distintiva && <p className="break-words text-sm font-semibold text-primary">{t.distintiva}</p>}</>}
                        <button type="button" className="min-h-9 text-xs underline text-muted-foreground" aria-expanded={completo} onClick={() => setComplete((p) => ({ ...p, [v.id]: !completo }))}>{completo ? "Riduci testo" : "Testo completo"}</button>
                        {daCompletare(v) && <Badge variant="outline" className="ml-2 font-normal">Da completare</Badge>}
                      </div>
                    </div>
                    {campiScelta(v)}
                  </li>;
                })}
              </ul>
            }
            {risultati.length > limite && <div className="text-center"><Button variant="outline" onClick={() => setLimite((n) => n + PASSO)}>Mostra altre voci ({risultati.length - limite} rimanenti)</Button></div>}
            {nonVisibili.length > 0 && <section className="space-y-2" aria-label="Selezionate fuori dai risultati"><h3 className="text-xs font-medium">Selezionate fuori dai risultati ({nonVisibili.length})</h3>{nonVisibili.map((v) => <div key={v.id} className="space-y-2 rounded-md border p-3"><div className="flex items-center justify-between gap-2"><span className="font-mono text-xs">{v.codice}</span><Button variant="ghost" size="sm" onClick={() => toggle(v)}>Rimuovi</Button></div>{campiScelta(v)}</div>)}</section>}
          </>}
          <p className="text-xs text-muted-foreground">Si copia la descrizione completa e i quattro prezzi di questo momento: gli aggiornamenti del prezziario non cambieranno le voci aggiunte. Nessun costo o ora prevista viene compilato.</p>
        </div>
        <DialogFooter className="shrink-0 border-t p-4">
          <Button variant="outline" onClick={() => setOpen(false)}>Annulla</Button>
          <Button disabled={!valide || aggiungi.isPending} onClick={() => aggiungi.mutate()}>{aggiungi.isPending ? "Aggiunta…" : `Aggiungi (${selezionate.length})`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
