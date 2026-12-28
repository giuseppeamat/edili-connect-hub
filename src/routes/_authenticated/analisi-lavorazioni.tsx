import { createFileRoute, Link, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { SlidersHorizontal, BarChart3, ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LavorazioniTab, SemaforoBadge } from "@/components/commesse/lavorazioni-tab";
import { useIsMobile } from "@/hooks/use-mobile";
import { eur, num } from "@/lib/format";
import { calcolaAnalisi, DA_ASSEGNARE, type AnalisiRaw, type RigaAnalisi } from "@/lib/analisi-lavorazioni";
import { getAnalisiLavorazioni, setAnalisiMacrovoce } from "@/lib/analisi-lavorazioni.functions";

function validateSearch(s: Record<string, unknown>): { stato?: string; dal?: string; al?: string; macrovoce?: string; colore?: string; commessa?: string; previste?: boolean; verifica?: boolean } {
  const out: { stato?: string; dal?: string; al?: string; macrovoce?: string; colore?: string; commessa?: string; previste?: boolean; verifica?: boolean } = {};
  for (const k of ["stato", "macrovoce", "colore", "commessa"] as const) if (typeof s[k] === "string" && s[k]) out[k] = s[k];
  for (const k of ["dal", "al"] as const) if (typeof s[k] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s[k]) && !Number.isNaN(Date.parse(s[k]))) out[k] = s[k];
  if (s["previste"] === true) out.previste = true;
  if (s["verifica"] === true) out.verifica = true;
  return out;
}
const opts = (data: { stato?: string; dal?: string; al?: string }) => queryOptions({
  queryKey: ["analisi-lavorazioni", data], queryFn: () => getAnalisiLavorazioni({ data }),
});
export const Route = createFileRoute("/_authenticated/analisi-lavorazioni")({
  validateSearch,
  loaderDeps: ({ search }) => ({ ...(search.stato ? { stato: search.stato } : {}), ...(search.dal ? { dal: search.dal } : {}), ...(search.al ? { al: search.al } : {}) }),
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(opts(deps)),
  head: () => ({ meta: [
    { title: "Analisi lavorazioni — CantiereOS" },
    { name: "description", content: "Confronta margini e ore delle lavorazioni su tutte le commesse accessibili." },
    { property: "og:title", content: "Analisi lavorazioni — CantiereOS" },
    { property: "og:description", content: "Confronto per macrovoce, dati reali e stima a finire." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: AnalisiPage,
  errorComponent: AnalisiError,
  notFoundComponent: () => <div className="p-6">Report non trovato.</div>,
});
function AnalisiError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  return <Card><CardContent className="space-y-4 p-6"><h1 className="text-xl font-semibold">Analisi lavorazioni non disponibile</h1><p>{error instanceof Error ? error.message : "Non autorizzato ai dati economici"}</p><Button onClick={async () => { await router.invalidate(); reset(); }}>Riprova</Button><Button asChild variant="outline"><Link to="/commesse">Torna alle commesse</Link></Button></CardContent></Card>;
}
const STATI = [{ v: "bozza", l: "Bozza" }, { v: "pianificata", l: "Pianificata" }, { v: "in_corso", l: "In corso" }, { v: "sospesa", l: "Sospesa" }, { v: "completata", l: "Completata" }, { v: "annullata", l: "Annullata" }];
const ore = (n: number) => `${num(n, 1)} h`;
function AnalisiPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const deps = Route.useLoaderDeps();
  const { data: raw } = useSuspenseQuery(opts(deps));
  const mobile = useIsMobile();
  const [filtriOpen, setFiltriOpen] = useState(false);
  const [gruppoId, setGruppoId] = useState<string | null>(null);
  const c = calcolaAnalisi(raw, { soloPreviste: !!search.previste, includiDaVerificare: !!search.verifica, ...(search.macrovoce ? { macrovoce: search.macrovoce } : {}), ...(search.colore ? { semaforo: search.colore } : {}) });
  const gruppo = c.gruppi.find((g) => g.id === gruppoId);
  const commessaAperta = raw.commesse.find((x) => x.id === search.commessa);
  const aggiorna = (patch: Partial<typeof search>) => navigate({ to: ".", search: (prev) => ({ ...prev, ...patch }), replace: true });
  const controlli = <div className="grid min-w-0 gap-4 md:grid-cols-3">
    <div><Label>Stato della commessa</Label><Select value={search.stato || "tutti"} onValueChange={(v) => aggiorna({ stato: v === "tutti" ? "" : v })}><SelectTrigger className="h-11 w-full" aria-label="Stato della commessa"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="tutti">Tutti gli stati</SelectItem>{STATI.map((s) => <SelectItem key={s.v} value={s.v}>{s.l}</SelectItem>)}</SelectContent></Select></div>
    <div className="min-w-0"><Label htmlFor="analisi-dal">Inizio commessa da</Label><Input className="h-11 min-w-0 max-w-full" id="analisi-dal" type="date" value={search.dal || ""} onChange={(e) => aggiorna({ dal: e.target.value })} /></div>
    <div className="min-w-0"><Label htmlFor="analisi-al">Inizio commessa fino a</Label><Input className="h-11 min-w-0 max-w-full" id="analisi-al" type="date" value={search.al || ""} onChange={(e) => aggiorna({ al: e.target.value })} /></div>
    <div><Label>Macrovoce</Label><Select value={search.macrovoce || "tutte"} onValueChange={(v) => aggiorna({ macrovoce: v === "tutte" ? "" : v })}><SelectTrigger className="h-11 w-full" aria-label="Macrovoce"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="tutte">Tutte le macrovoci</SelectItem><SelectItem value={DA_ASSEGNARE}>Da assegnare</SelectItem>{raw.macrovoci.map((m) => <SelectItem key={m.id} value={m.id}>{m.nome}</SelectItem>)}</SelectContent></Select></div>
    <div><Label>Semaforo</Label><Select value={search.colore || "tutti"} onValueChange={(v) => aggiorna({ colore: v === "tutti" ? "" : v })}><SelectTrigger className="h-11 w-full" aria-label="Semaforo"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="tutti">Tutti i colori</SelectItem><SelectItem value="rosse_gialle">Solo rosse e gialle</SelectItem><SelectItem value="rosso">Solo rosse</SelectItem><SelectItem value="giallo">Solo gialle</SelectItem></SelectContent></Select></div>
    <Button variant="outline" className="h-11 md:self-end" onClick={() => navigate({ to: ".", search: {}, replace: true })}>Reset filtri</Button>
    <Label className="flex min-h-11 items-center gap-3"><Switch checked={!!search.previste} onCheckedChange={(v) => aggiorna({ previste: v })} />Includi anche solo previste</Label>
    <Label className="flex min-h-11 items-center gap-3 md:col-span-2"><Switch checked={!!search.verifica} onCheckedChange={(v) => aggiorna({ verifica: v })} />Includi costi da verificare nel margine</Label>
    <p className="text-xs text-muted-foreground md:col-span-3">Periodo sulla data di inizio della commessa; se manca si usa la data di creazione.</p>
  </div>;
  return <div className="min-w-0 space-y-5">
    <PageHeader title={<h1>Analisi lavorazioni</h1>} description="Quali lavorazioni rendono, quali sono al limite e quali perdono." />
    <p className="rounded-md border bg-muted/40 p-3 text-sm">Margine prima dei costi di struttura. Verde da 20%, giallo 0-20%, rosso sotto 0</p>
    <div className="grid gap-3 sm:grid-cols-3">
      <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Commesse e lavorazioni considerate</p><p className="mt-1 text-xl font-semibold">{c.totale.cantieri} commesse · {c.totale.lavorazioni} lavorazioni</p></CardContent></Card>
      <Card><CardContent className="space-y-2 p-4"><p className="text-sm text-muted-foreground">Margine complessivo ponderato</p><SemaforoBadge s={c.totale.semaforo} pct={c.totale.margine_pct} /><p className="text-xs text-muted-foreground">{c.totale.escluse} escluse per costi da verificare · {c.totale.nd} n.d. senza ricavo</p></CardContent></Card>
      <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Macrovoci</p><p className="mt-1 text-lg font-semibold">{c.colori.verdi} verdi · {c.colori.gialle} gialle · {c.colori.rosse} rosse</p></CardContent></Card>
    </div>
    {mobile ? <><Button className="h-11 w-full" variant="outline" onClick={() => setFiltriOpen(true)}><SlidersHorizontal className="mr-2 h-4 w-4" />Filtri del report</Button><Sheet open={filtriOpen} onOpenChange={setFiltriOpen}><SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto"><SheetHeader><SheetTitle>Filtri del report</SheetTitle><SheetDescription>Confronta le commesse e le macrovoci che ti interessano.</SheetDescription></SheetHeader><div className="p-4">{controlli}</div><div className="sticky bottom-0 bg-background p-4"><Button className="h-11 w-full" onClick={() => setFiltriOpen(false)}>Mostra risultati</Button></div></SheetContent></Sheet></> : <Card><CardContent className="p-4">{controlli}</CardContent></Card>}
    {c.gruppi.length === 0 ? <Card><CardContent className="space-y-3 p-6 text-center"><BarChart3 className="mx-auto h-8 w-8 text-muted-foreground" /><h2 className="font-semibold">Nessuna lavorazione da confrontare</h2><p className="text-sm text-muted-foreground">Servono un preventivo convertito in commessa, il budget importato e i rapportini con le lavorazioni. Puoi anche includere le voci solo previste o modificare i filtri.</p></CardContent></Card> : <>
      {!mobile && <div className="grid grid-cols-[minmax(0,2fr)_repeat(5,minmax(0,1fr))] gap-3 px-4 text-xs text-muted-foreground"><span>Macrovoce · lavorazioni / cantieri</span><span>Ricavo</span><span>Costo reale</span><span>Stima a finire</span><span>Ore fatte / previste</span><span>Margine</span></div>}
      <div className="space-y-3">{c.gruppi.map((g) => <Card key={g.id}><CardContent className="p-0"><button className="grid w-full min-w-0 gap-3 p-4 text-left md:grid-cols-[minmax(0,2fr)_repeat(5,minmax(0,1fr))] md:items-center" onClick={() => setGruppoId(g.id)} aria-label={`Apri macrovoce ${g.nome}`}>
        <div className="min-w-0"><h2 className="flex items-center gap-2 font-semibold"><span className="min-w-0 break-words">{g.nome}</span><ArrowRight className="h-4 w-4 shrink-0" /></h2><p className="text-xs text-muted-foreground">{g.righe.length} lavorazioni · {g.totale.cantieri} cantieri</p>{g.righe.length === 1 && <p className="mt-1 text-xs text-muted-foreground">Un solo cantiere: dato poco indicativo</p>}{g.totale.escluse > 0 && <p className="mt-1 text-xs text-destructive">{g.totale.escluse} escluse dal margine · Costi da verificare</p>}{g.totale.nd > 0 && <p className="text-xs text-muted-foreground">{g.totale.nd} n.d. senza ricavo</p>}</div>
        <div className="text-sm"><span className="text-muted-foreground md:hidden">Ricavo: </span>{eur(g.totale.ricavo)}</div><div className="text-sm"><span className="text-muted-foreground md:hidden">Costo reale: </span>{eur(g.totale.reale)}</div><div className="text-sm"><span className="text-muted-foreground md:hidden">Stima a finire: </span>{eur(g.totale.stima)}</div><div className="text-sm">{ore(g.totale.ore_fatte)} / {ore(g.totale.ore_previste)}</div><div><SemaforoBadge s={g.totale.semaforo} pct={g.totale.margine_pct} /></div>
      </button></CardContent></Card>)}</div>
      <p className="text-xs text-muted-foreground">Ricavi e costi mostrano tutte le lavorazioni considerate. Il margine esclude quelle senza ricavo e, salvo scelta esplicita, quelle con costi da verificare. Non è la media delle percentuali.</p>
    </>}
    <Card><CardContent className="space-y-3 p-4"><h2 className="font-semibold">Non attribuiti a lavorazione</h2><p className="text-sm text-muted-foreground">Ore e costi delle commesse filtrate: non entrano nel confronto.</p>{c.nonAttribuiti.length === 0 ? <p className="text-sm">Nessuna commessa con questi filtri.</p> : c.nonAttribuiti.map((n) => <div key={n.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-t pt-3 text-sm"><span className="min-w-0 break-words">{n.nome}</span><span className="text-right">{ore(n.ore)}<br />{eur(n.costo)}</span></div>)}</CardContent></Card>
    <Sheet open={!!commessaAperta} onOpenChange={(open) => { if (!open) aggiorna({ commessa: "" }); }}><SheetContent side={mobile ? "bottom" : "right"} className={mobile ? "max-h-[90dvh] overflow-y-auto" : "w-full overflow-y-auto sm:max-w-5xl"}><SheetHeader><SheetTitle>Lavorazioni · {commessaAperta?.codice}</SheetTitle><SheetDescription>La stessa scheda Lavorazioni della commessa, senza calcoli diversi.</SheetDescription></SheetHeader>{commessaAperta && <div className="min-w-0 p-4"><Button asChild variant="outline" className="mb-4"><Link to="/commesse/$commessaId" params={{ commessaId: commessaAperta.id }}>Apri commessa</Link></Button><LavorazioniTab commessaId={commessaAperta.id} /></div>}</SheetContent></Sheet>
    <Sheet open={!!gruppo} onOpenChange={(open) => { if (!open) setGruppoId(null); }}><SheetContent side={mobile ? "bottom" : "right"} className={mobile ? "max-h-[90dvh] overflow-y-auto" : "w-full overflow-y-auto sm:max-w-2xl"}><SheetHeader><SheetTitle className="break-words">{gruppo?.nome}</SheetTitle><SheetDescription>Lavorazioni per commessa. Ore per unità reali solo per lavorazioni completate.</SheetDescription></SheetHeader>{gruppo && <Dettaglio key={gruppo.id} righe={gruppo.righe} raw={raw} includiVerifica={!!search.verifica} quantita={gruppo.quantita} onOpenCommessa={() => setGruppoId(null)} />}</SheetContent></Sheet>
  </div>;
}
function Dettaglio({ righe, raw, includiVerifica, quantita, onOpenCommessa }: { righe: RigaAnalisi[]; raw: AnalisiRaw; includiVerifica: boolean; quantita: { unita: string; quantita: number }[]; onOpenCommessa: () => void }) {
  const [selezionate, setSelezionate] = useState<Set<string>>(new Set());
  const [macro, setMacro] = useState("");
  const qc = useQueryClient();
  const save = useServerFn(setAnalisiMacrovoce);
  const mutation = useMutation({ mutationFn: save, onSuccess: async () => { toast.success("Assegnazione aggiornata solo per l'analisi"); setSelezionate(new Set()); await qc.invalidateQueries({ queryKey: ["analisi-lavorazioni"] }); }, onError: (e: Error) => toast.error(e.message) });
  const chiave = (r: RigaAnalisi) => `${r.commessaId}:${r.id}`;
  return <div className="space-y-4 p-4">
    {quantita.length > 0 && <p className="text-sm text-muted-foreground">Quantità per U.M.: {quantita.map((q) => `${num(q.quantita)} ${q.unita}`).join(" · ")}</p>}
    {raw.can_assign && <div className="space-y-3 rounded-md border bg-muted/30 p-3"><p className="text-sm">Seleziona le lavorazioni e assegna, cambia o togli la macrovoce. Il preventivo e il budget non cambiano.</p><Label className="flex min-h-11 items-center gap-2"><Checkbox checked={selezionate.size === righe.length && righe.length > 0} onCheckedChange={(v) => setSelezionate(v ? new Set(righe.slice(0, 500).map(chiave)) : new Set())} />Seleziona tutte (massimo 500)</Label><Select value={macro} onValueChange={setMacro}><SelectTrigger className="h-11 w-full" aria-label="Macrovoce da assegnare"><SelectValue placeholder="Scegli macrovoce" /></SelectTrigger><SelectContent>{raw.macrovoci.filter((m) => !m.archiviata).map((m) => <SelectItem key={m.id} value={m.id}>{m.nome}</SelectItem>)}</SelectContent></Select><div className="flex flex-col gap-2 sm:flex-row"><Button className="h-11" disabled={!macro || !selezionate.size || mutation.isPending} onClick={() => mutation.mutate({ data: { righe: righe.filter((r) => selezionate.has(chiave(r))).map((r) => ({ commessa_id: r.commessaId, voce_id: r.id })), macrovoceId: macro } })}>Assegna macrovoce ({selezionate.size})</Button><Button variant="outline" className="h-11" disabled={!selezionate.size || mutation.isPending} onClick={() => mutation.mutate({ data: { righe: righe.filter((r) => selezionate.has(chiave(r))).map((r) => ({ commessa_id: r.commessaId, voce_id: r.id })), macrovoceId: null } })}>Togli assegnazione</Button></div></div>}
    {righe.map((r) => <Card key={chiave(r)}><CardContent className="min-w-0 space-y-3 p-4">
      <div className="flex items-start gap-2">{raw.can_assign && <Label className="flex min-h-11 shrink-0 items-center"><Checkbox aria-label={`Seleziona ${r.descrizione} · ${r.commessa}`} checked={selezionate.has(chiave(r))} disabled={!selezionate.has(chiave(r)) && selezionate.size >= 500} onCheckedChange={(v) => setSelezionate((s) => { const next = new Set(s); v ? next.add(chiave(r)) : next.delete(chiave(r)); return next; })} /></Label>}<div className="min-w-0"><h3 className="break-words font-medium">{r.codice ? `${r.codice} · ` : ""}{r.descrizione}</h3><p className="break-words text-sm text-muted-foreground">{r.commessa}</p></div></div>
      <div className="flex flex-wrap gap-2">{r.soloPrevisto && <Badge variant="secondary">{r.costoStimato ? "Costo stimato" : "Solo previsto"}</Badge>}{r.daVerificare && <Badge variant="destructive">Costi da verificare{!includiVerifica ? " · esclusa dal margine" : ""}</Badge>}{r.completata && <Badge variant="outline">Completata</Badge>}{r.assegnata && <Badge variant="outline">Assegnazione del report</Badge>}<SemaforoBadge s={r.semaforo} pct={r.margine_pct} /></div>
      <dl className="grid grid-cols-2 gap-3 text-sm"><div><dt className="text-muted-foreground">Quantità</dt><dd>{r.quantita === null ? "n.d." : num(r.quantita)} {r.unita}</dd></div><div><dt className="text-muted-foreground">Ore fatte / previste</dt><dd>{ore(r.ore_fatte)} / {ore(r.ore_previste)}</dd></div><div><dt className="text-muted-foreground">Ore per unità · reale</dt><dd>{r.oreUnita === null ? "n.d." : num(r.oreUnita)} {r.oreUnita !== null ? `h/${r.unita ?? "unità"}` : ""}</dd></div><div><dt className="text-muted-foreground">Ore per unità · previsto</dt><dd>{r.oreUnitaPreviste === null ? "n.d." : num(r.oreUnitaPreviste)} {r.oreUnitaPreviste !== null ? `h/${r.unita ?? "unità"}` : ""}</dd></div><div><dt className="text-muted-foreground">Ricavo</dt><dd>{eur(r.ricavo)}</dd></div><div><dt className="text-muted-foreground">Costo reale / stima</dt><dd>{eur(r.reale)} / {eur(r.stima)}</dd></div></dl>
      <Button asChild variant="outline" className="h-11 w-full"><Link to="/analisi-lavorazioni" search={{ commessa: r.commessaId }} onClick={onOpenCommessa}>Apri Lavorazioni della commessa<ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
    </CardContent></Card>)}
  </div>;
}
