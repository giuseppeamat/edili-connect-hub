import { useMemo, useState } from "react";
import { searchRapportino } from "@/lib/rapportino-navigazione";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, SlidersHorizontal } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useIsMobile } from "@/hooks/use-mobile";
import { eur, num, dateIt } from "@/lib/format";
import {
  calcolaConsuntivo, filtraOrdina, fmtPct, SEMAFORO_LABEL,
  type FiltroConsuntivo, type OrdineConsuntivo, type RigaCalcolata, type Semaforo,
} from "@/lib/consuntivo-lavorazioni";
import {
  getConsuntivoDettaglio, getConsuntivoLavorazioni, setLavorazioneCompletata,
} from "@/lib/consuntivo-lavorazioni.functions";

const SEM_CLS: Record<Semaforo, string> = {
  verde: "bg-emerald-100 text-emerald-800 border-emerald-300",
  giallo: "bg-amber-100 text-amber-800 border-amber-300",
  rosso: "bg-red-100 text-red-800 border-red-300",
  nd: "bg-muted text-muted-foreground border-border",
};
const DOT: Record<Semaforo, string> = { verde: "bg-emerald-500", giallo: "bg-amber-500", rosso: "bg-red-500", nd: "bg-muted-foreground/40" };

export function SemaforoBadge({ s, pct }: { s: Semaforo; pct: number | null }) {
  return (
    <span data-testid="semaforo" className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${SEM_CLS[s]}`}>
      <span className={`h-2 w-2 rounded-full ${DOT[s]}`} aria-hidden />
      {s === "nd" ? "n.d." : `${SEMAFORO_LABEL[s]} ${fmtPct(pct)}`}
    </span>
  );
}

const ore = (n: number) => `${num(n, n % 1 ? 1 : 0)} h`;
const FILTRI: { v: FiltroConsuntivo; l: string }[] = [
  { v: "tutte", l: "Tutte" }, { v: "rosse", l: "Solo rosse" }, { v: "gialle", l: "Solo gialle" }, { v: "ore_oltre", l: "Ore oltre il previsto" },
];
const ORDINI: { v: OrdineConsuntivo; l: string }[] = [
  { v: "naturale", l: "Ordine del preventivo" }, { v: "margine_asc", l: "Margine: peggiori prima" }, { v: "margine_desc", l: "Margine: migliori prima" },
];

export function LavorazioniTab({ commessaId }: { commessaId: string }) {
  const isMobile = useIsMobile();
  const fetchFn = useServerFn(getConsuntivoLavorazioni);
  const q = useQuery({ queryKey: ["consuntivo-lavorazioni", commessaId], queryFn: () => fetchFn({ data: { commessaId } }) });
  const [filtro, setFiltro] = useState<FiltroConsuntivo>("tutte");
  const [ordine, setOrdine] = useState<OrdineConsuntivo>("naturale");
  const [chiuse, setChiuse] = useState<Set<string>>(new Set());
  const [dettaglio, setDettaglio] = useState<{ id: string | null; titolo: string } | null>(null);
  const [filtriOpen, setFiltriOpen] = useState(false);
  const c = useMemo(() => (q.data ? calcolaConsuntivo(q.data) : null), [q.data]);

  if (q.isLoading) return <div className="p-6 text-center text-muted-foreground">Caricamento…</div>;
  if (q.error || !c) return <div className="p-6 text-center text-destructive">{(q.error as Error)?.message ?? "Errore"}</div>;
  const econ = c.economico;

  const gruppi = c.macrovoci
    .map((m) => ({ ...m, visibili: filtraOrdina(m.righe, econ ? filtro : filtro === "ore_oltre" ? "ore_oltre" : "tutte", econ ? ordine : "naturale") }))
    .filter((m) => m.visibili.length > 0 || filtro === "tutte");
  const toggle = (n: string) => setChiuse((s) => { const x = new Set(s); x.has(n) ? x.delete(n) : x.add(n); return x; });

  const controlli = (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtri">
        {FILTRI.filter((f) => econ || f.v === "tutte" || f.v === "ore_oltre").map((f) => (
          <Button key={f.v} size={isMobile ? "lg" : "sm"} className={isMobile ? "h-11 text-base" : undefined} variant={filtro === f.v ? "default" : "outline"} onClick={() => setFiltro(f.v)} aria-pressed={filtro === f.v}>{f.l}</Button>
        ))}
      </div>
      {econ && (
        <Select value={ordine} onValueChange={(v) => setOrdine(v as OrdineConsuntivo)}>
          <SelectTrigger className="h-11 sm:h-9 sm:w-60" aria-label="Ordinamento"><SelectValue /></SelectTrigger>
          <SelectContent>{ORDINI.map((o) => <SelectItem key={o.v} value={o.v}>{o.l}</SelectItem>)}</SelectContent>
        </Select>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      {econ ? <Totali c={c} /> : (
        <Card><CardContent className="p-4 text-sm">
          Ore fatte <strong>{ore(c.totale.ore_fatte)}</strong> su <strong>{ore(c.totale.ore_previste)}</strong> previste (rapportini approvati).
        </CardContent></Card>
      )}

      {isMobile ? (
        <>
          <Button variant="outline" className="h-11 w-full" onClick={() => setFiltriOpen(true)}>
            <SlidersHorizontal className="mr-2 h-4 w-4" />Filtri e ordinamento{filtro !== "tutte" ? " · 1 attivo" : ""}
          </Button>
          <Sheet open={filtriOpen} onOpenChange={setFiltriOpen}>
            <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto">
              <SheetHeader><SheetTitle>Filtri e ordinamento</SheetTitle></SheetHeader>
              <div className="p-4 text-base">{controlli}</div>
              <div className="p-4 pt-0"><Button className="h-11 w-full" onClick={() => setFiltriOpen(false)}>Mostra risultati</Button></div>
            </SheetContent>
          </Sheet>
        </>
      ) : controlli}

      {c.macrovoci.length === 0 && (
        <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">
          Nessuna lavorazione: importa il budget da un preventivo per vedere le voci.
        </CardContent></Card>
      )}

      {gruppi.map((m) => {
        const aperta = !chiuse.has(m.nome);
        return (
          <Card key={m.nome} className="overflow-hidden">
            <button type="button" onClick={() => toggle(m.nome)} aria-expanded={aperta}
              className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 bg-muted/40 px-4 py-3 text-left sm:flex">
              <span className="flex min-w-0 items-center gap-2 font-semibold sm:flex-1">
                {aperta ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                <span className="truncate">{m.nome}</span>
                <span className="shrink-0 text-xs font-normal text-muted-foreground">({m.righe.length})</span>
              </span>
              <span className="flex shrink-0 items-center gap-3 text-sm">
                {econ && <span className="hidden text-muted-foreground sm:inline">{eur(m.totale.ricavo)} · stima {eur(m.totale.stima)}</span>}
                <span className="text-muted-foreground">{ore(m.totale.ore_fatte)} / {ore(m.totale.ore_previste)}</span>
                {econ && <SemaforoBadge s={m.totale.semaforo} pct={m.totale.margine_pct} />}
              </span>
            </button>
            {aperta && (isMobile
              ? <div className="divide-y">{m.visibili.map((r) => <RigaCard key={r.id} r={r} econ={econ} onOpen={() => setDettaglio({ id: r.id, titolo: r.descrizione })} />)}</div>
              : <RigheTabella righe={m.visibili} econ={econ} commessaId={commessaId} canComplete={c.canComplete} onOpen={(r) => setDettaglio({ id: r.id, titolo: r.descrizione })} />)}
            {aperta && m.visibili.length === 0 && <div className="p-4 text-sm text-muted-foreground">Nessuna voce con questo filtro.</div>}
          </Card>
        );
      })}

      <Card>
        <CardContent className="divide-y p-0">
          <button type="button" className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-2 px-4 py-3 text-left text-sm sm:flex sm:justify-between" onClick={() => setDettaglio({ id: null, titolo: "Non attribuito a lavorazione" })}>
            <span className="min-w-0"><span className="font-medium">Non attribuito a lavorazione</span><span className="block text-xs text-muted-foreground">Rapportini senza lavorazione, compresi i vecchi</span></span>
            <span className="shrink-0 text-right">{ore(c.nonAttribuito.ore_fatte)}{econ && <span className="block font-medium">{eur(c.nonAttribuito.costo)}</span>}</span>
          </button>
          {econ && c.nonCollegati && (
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 px-4 py-3 text-sm sm:flex sm:justify-between">
              <span className="min-w-0"><span className="font-medium">Costi non collegati a voci</span><span className="block text-xs text-muted-foreground">{c.nonCollegati.voci} voci di budget senza lavorazione · previsto {eur(c.nonCollegati.previsto)}</span></span>
              <span className="shrink-0 font-medium">{eur(c.nonCollegati.costo)}</span>
            </div>
          )}
        </CardContent>
      </Card>

      <DettaglioSheet commessaId={commessaId} econ={econ} isMobile={isMobile} d={dettaglio} onClose={() => setDettaglio(null)} />
    </div>
  );
}

function Totali({ c }: { c: ReturnType<typeof calcolaConsuntivo> }) {
  const t = c.totale;
  const kpi = [
    ["Costo previsto", eur(t.previsto)], ["Costo reale", eur(t.reale)], ["Stima a finire", eur(t.stima)],
  ];
  return (
    <Card><CardContent className="space-y-3 p-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">Ricavo da contratto</div>
          <div className="font-semibold tabular-nums">{c.contrattoDisponibile ? eur(t.ricavo) : "n.d."}</div>
          {c.extraApprovati > 0 && <div className="text-xs text-muted-foreground">di cui extra approvati {eur(c.extraApprovati)}</div>}
          <div className="text-xs text-muted-foreground">Ricavo delle lavorazioni: {eur(c.ricavoLavorazioni)}</div>
        </div>
        {kpi.map(([l, v]) => <div key={l} className="min-w-0"><div className="text-xs text-muted-foreground">{l}</div><div className="font-semibold tabular-nums">{v}</div></div>)}
        <div className="col-span-2 lg:col-span-1">
          <div className="text-xs text-muted-foreground">Margine stimato</div>
          <div className="flex flex-wrap items-center gap-2"><SemaforoBadge s={t.semaforo} pct={t.margine_pct} />
            <span className="text-xs text-muted-foreground">previsto {fmtPct(t.margine_previsto_pct)}</span></div>
          {t.previsto === 0 && <p className="text-xs text-muted-foreground">Calcolato solo sui costi già registrati</p>}
        </div>
      </div>
      {!c.contrattoDisponibile && <p className="text-sm text-muted-foreground">Inserisci l'importo del contratto per vedere il margine della commessa</p>}
      <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
        <span><span className={`mr-1 inline-block h-2 w-2 rounded-full ${DOT.verde}`} />{c.conteggio.verde} verdi</span>
        <span><span className={`mr-1 inline-block h-2 w-2 rounded-full ${DOT.giallo}`} />{c.conteggio.giallo} gialle</span>
        <span><span className={`mr-1 inline-block h-2 w-2 rounded-full ${DOT.rosso}`} />{c.conteggio.rosso} rosse</span>
        {c.conteggio.nd > 0 && <span>{c.conteggio.nd} senza ricavo</span>}
        <span>· Ore {ore(t.ore_fatte)} / {ore(t.ore_previste)}</span>
      </div>
    </CardContent></Card>
  );
}

function Avanz({ r }: { r: RigaCalcolata }) {
  return <span className={r.ore_oltre ? "font-medium text-red-700" : ""}>{ore(r.ore_fatte)} / {ore(r.ore_previste)}{r.avanzamento_pct !== null && ` · ${fmtPct(r.avanzamento_pct)}`}</span>;
}

function useCompleta(commessaId: string) {
  const fn = useServerFn(setLavorazioneCompletata);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { voceId: string; completata: boolean }) => fn({ data: { commessaId, ...v } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["consuntivo-lavorazioni", commessaId] }),
    onError: (e) => toast.error((e as Error).message),
  });
}

function RigheTabella({ righe, econ, commessaId, canComplete, onOpen }: {
  righe: RigaCalcolata[]; econ: boolean; commessaId: string; canComplete: boolean; onOpen: (r: RigaCalcolata) => void;
}) {
  const m = useCompleta(commessaId);
  return (
    <table className="w-full table-fixed text-sm">
      <thead className="text-xs text-muted-foreground">
        <tr className="border-b">
          <th className="w-[30%] px-4 py-2 text-left font-medium">Lavorazione</th>
          <th className="px-2 py-2 text-right font-medium">Ore fatte / previste</th>
          {econ && <>
            <th className="px-2 py-2 text-right font-medium">Ricavo</th>
            <th className="px-2 py-2 text-right font-medium">Previsto</th>
            <th className="px-2 py-2 text-right font-medium">Reale</th>
            <th className="px-2 py-2 text-right font-medium">Stima</th>
            <th className="w-40 px-2 py-2 text-left font-medium">Margine</th>
            <th className="w-24 px-2 py-2 text-center font-medium">Completata</th>
          </>}
        </tr>
      </thead>
      <tbody>
        {righe.map((r) => (
          <tr key={r.id} className="cursor-pointer border-b last:border-0 hover:bg-muted/30" onClick={() => onOpen(r)}>
            <td className="px-4 py-2"><div className="truncate" title={r.descrizione}>{r.codice && <span className="mr-1 font-mono text-xs text-muted-foreground">{r.codice}</span>}{r.descrizione}</div></td>
            <td className="px-2 py-2 text-right tabular-nums"><Avanz r={r} /></td>
            {econ && <>
              <td className="px-2 py-2 text-right tabular-nums">{eur(r.ricavo)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{eur(r.previsto)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{eur(r.reale)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{eur(r.stima)}</td>
              <td className="px-2 py-2"><SemaforoBadge s={r.semaforo} pct={r.margine_pct} /><div className="text-[11px] text-muted-foreground">prev. {fmtPct(r.margine_previsto_pct)}</div></td>
              <td className="px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                <Checkbox aria-label={`Completata: ${r.descrizione}`} checked={r.completata} disabled={!canComplete || m.isPending}
                  onCheckedChange={(v) => m.mutate({ voceId: r.id, completata: v === true })} />
              </td>
            </>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RigaCard({ r, econ, onOpen }: { r: RigaCalcolata; econ: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="block w-full space-y-2 px-4 py-3 text-left">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <span className="min-w-0 font-medium">{r.codice && <span className="mr-1 font-mono text-xs text-muted-foreground">{r.codice}</span>}{r.descrizione}</span>
        {econ && <SemaforoBadge s={r.semaforo} pct={r.margine_pct} />}
      </div>
      <div className="text-sm text-muted-foreground">Ore <Avanz r={r} /></div>
      {econ && (
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
          <span className="text-muted-foreground">Ricavo</span><span className="text-right tabular-nums">{eur(r.ricavo)}</span>
          <span className="text-muted-foreground">Previsto</span><span className="text-right tabular-nums">{eur(r.previsto)}</span>
          <span className="text-muted-foreground">Reale</span><span className="text-right tabular-nums">{eur(r.reale)}</span>
          <span className="text-muted-foreground">Stima a finire{r.completata ? " (completata)" : ""}</span><span className="text-right tabular-nums">{eur(r.stima)}</span>
        </div>
      )}
    </button>
  );
}

function DettaglioSheet({ commessaId, econ, isMobile, d, onClose }: {
  commessaId: string; econ: boolean; isMobile: boolean; d: { id: string | null; titolo: string } | null; onClose: () => void;
}) {
  const fn = useServerFn(getConsuntivoDettaglio);
  const q = useQuery({
    queryKey: ["consuntivo-dettaglio", commessaId, d?.id ?? "na"],
    queryFn: () => fn({ data: { commessaId, voceId: d!.id } }),
    enabled: !!d,
  });
  return (
    <Sheet open={!!d} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side={isMobile ? "bottom" : "right"} className={isMobile ? "max-h-[90dvh] overflow-y-auto" : "w-full overflow-y-auto sm:max-w-lg"}>
        <SheetHeader><SheetTitle className="pr-6">{d?.titolo}</SheetTitle></SheetHeader>
        <div className="space-y-4 p-4 text-sm">
          {q.isLoading && <div className="text-muted-foreground">Caricamento…</div>}
          {q.data && <>
            <section>
              <h3 className="mb-2 font-semibold">Rapportini approvati</h3>
              {q.data.rapportini.length === 0 ? <p className="text-muted-foreground">Nessun rapportino.</p> : (
                <ul className="divide-y rounded-md border">
                  {q.data.rapportini.map((r) => (
                    <li key={r.id}>
                      <Link to="/commesse/$commessaId" params={{ commessaId }} search={searchRapportino(r.id)} className="grid min-h-11 grid-cols-[minmax(0,1fr)_auto] gap-2 px-3 py-2 hover:bg-muted/40">
                        <span className="min-w-0"><span className="font-medium">{dateIt(r.data)}</span><span className="block truncate text-xs text-muted-foreground">{r.persone || "—"}</span></span>
                        <span className="shrink-0 text-right tabular-nums">{ore(r.ore)}{econ && r.costo !== undefined && <span className="block text-xs">{eur(r.costo)}</span>}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {econ && d?.id && (
              <section>
                <h3 className="mb-2 font-semibold">Voci di budget collegate</h3>
                <ul className="divide-y rounded-md border">
                  {q.data.costi.map((x) => (
                    <li key={x.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 px-3 py-2">
                      <span className="min-w-0"><span className="capitalize">{x.categoria ?? "—"}</span><span className="block truncate text-xs text-muted-foreground">{x.descrizione}</span></span>
                      <span className="shrink-0 text-right tabular-nums text-xs">prev. {eur(x.previsto)}<span className="block">sost. {eur(x.reale)}</span></span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">La manodopera reale viene dai rapportini; materiali, noli e subappalti dagli importi sostenuti sulle voci di budget.</p>
              </section>
            )}
          </>}
        </div>
      </SheetContent>
    </Sheet>
  );
}
