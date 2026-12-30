import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import {
  updatePreventivoHeader,
  upsertCategoria,
  deleteCategoria,
  moveCategoria,
  upsertVoce,
  deleteVoce,
  moveVoce,
  duplicateVoce,
  changeStato,
  createNuovaVersione,
  duplicatePreventivo,
  convertToCommessa,
  generatePreventivoPdfFn,
  getCostoOrarioMedioPrevisto,
} from "@/lib/preventivi.functions";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { VocePrevistoPanel, PrevistiRiepilogo } from "@/components/preventivi/voce-previsto";
import { calcPrevistiVoce, subtotaliPrevisti, fmtNumIt } from "@/lib/previsti";
import {
  catalogoKeys,
  getCatalogoLavorazioni,
  linkCategoriaPreventivoCatalogo,
} from "@/lib/catalogo.functions";
import { CercaPrezziarioDialog } from "@/components/preventivi/cerca-prezziario-dialog";
import { getPreventivoPrezziario, prezziarioKeys } from "@/lib/prezziario.functions";
import { avvisoPrezzo, formatPrezzo } from "@/lib/prezziario";
import { AggiungiDaCatalogoDialog } from "@/components/preventivi/aggiungi-da-catalogo-dialog";
import { ImportaComputoDialog } from "@/components/preventivi/importa-computo-dialog";
import { StimaCostiDialog } from "@/components/preventivi/stima-costi-dialog";
import { marginiPreventivo, haPrevistiStima } from "@/lib/preventivo-stima";
import { useCurrentUser } from "@/hooks/use-current-user";
import { PreventivoCostoStruttura } from "@/components/costi-struttura/preventivo-costo-struttura";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ArrowLeft, Plus, Save, Trash2, ArrowUp, ArrowDown, Copy, FileText, HardHat, GitBranch, Link2 } from "lucide-react";
import { eur } from "@/lib/format";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/preventivi/$id")({
  head: ({ params }) => ({
    meta: [
      { title: `Preventivo ${params.id.slice(0, 8)} — CantiereOS` },
      { name: "description", content: "Editor preventivo: categorie, voci, condizioni e stato." },
    ],
  }),
  component: PreventivoEditor,
});

const STATI = ["bozza", "in_revisione", "pronto", "inviato", "accettato", "rifiutato", "scaduto", "annullato"] as const;
const statoLabel: Record<string, string> = {
  bozza: "Bozza", in_revisione: "In revisione", pronto: "Pronto",
  inviato: "Inviato", accettato: "Accettato", rifiutato: "Rifiutato",
  scaduto: "Scaduto", convertito: "Convertito", annullato: "Annullato",
};

function PreventivoEditor() {
  const { id } = Route.useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { roles } = useCurrentUser();
  const canStima = roles.some(r => ["proprietario", "amministratore", "ufficio_tecnico"].includes(r));

  const updateHeaderFn = useServerFn(updatePreventivoHeader);
  const upsertCatFn = useServerFn(upsertCategoria);
  const deleteCatFn = useServerFn(deleteCategoria);
  const moveCatFn = useServerFn(moveCategoria);
  const upsertVoceFn = useServerFn(upsertVoce);
  const deleteVoceFn = useServerFn(deleteVoce);
  const moveVoceFn = useServerFn(moveVoce);
  const duplicateVoceFn = useServerFn(duplicateVoce);
  const changeStatoFn = useServerFn(changeStato);
  const newVersioneFn = useServerFn(createNuovaVersione);
  const duplicatePrevFn = useServerFn(duplicatePreventivo);
  const convertFn = useServerFn(convertToCommessa);
  const generatePdfFn = useServerFn(generatePreventivoPdfFn);
  const getCatalogoFn = useServerFn(getCatalogoLavorazioni);
  const getPrezziVoceFn = useServerFn(getPreventivoPrezziario);
  const { data: prezziVoce } = useQuery({
    queryKey: prezziarioKeys.preventivo(id),
    queryFn: () => getPrezziVoceFn({ data: { preventivo_id: id } }),
  });
  const linkCatCatalogoFn = useServerFn(linkCategoriaPreventivoCatalogo);
  const getTariffaFn = useServerFn(getCostoOrarioMedioPrevisto);
  const { data: tariffaData } = useQuery({
    queryKey: ["costo-orario-medio-previsto"],
    queryFn: () => getTariffaFn(),
    staleTime: 5 * 60_000,
  });
  const defaultTariffa = tariffaData?.costo_orario_medio ?? null;

  const { data: preventivo, isLoading } = useQuery({
    queryKey: ["preventivo", id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("preventivi")
        .select("*, clienti!preventivi_cliente_id_fkey(id, denominazione, ragione_sociale)")
        .eq("id", id).maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const { data: categorie = [] } = useQuery({
    queryKey: ["preventivo-cat", id],
    queryFn: async () =>
      (await supabase.from("preventivo_categorie").select("*").eq("preventivo_id", id).order("posizione")).data ?? [],
  });

  const { data: voci = [] } = useQuery({
    queryKey: ["preventivo-voci", id],
    queryFn: async () =>
      (await supabase.from("preventivo_voci").select("*").eq("preventivo_id", id).order("ordine")).data ?? [],
  });

  const { data: vociDettagli = [] } = useQuery({
    queryKey: ["preventivo-voci-dettagli", id],
    queryFn: async () =>
      (
        await supabase
          .from("preventivo_voci_dettagli" as any)
          .select("id, voce_id, ordine, descrizione, misura, unita_misura, quantita")
          .eq("preventivo_id", id)
          .order("ordine")
      ).data ?? [],
  });

  const { data: clientiList = [] } = useQuery({
    queryKey: ["clienti-lite"],
    queryFn: async () => (await supabase.from("clienti").select("id, denominazione, ragione_sociale").order("denominazione")).data ?? [],
  });

  const { data: catalogo } = useQuery({
    queryKey: catalogoKeys.list(false),
    queryFn: async () => await getCatalogoFn({ data: { includeArchived: false } }),
  });

  // Local header state (only sends changed on save)
  const [header, setHeader] = useState<any>({});
  useEffect(() => { if (preventivo) setHeader(preventivo); }, [preventivo]);

  const readOnly = !preventivo?.is_current_version || preventivo?.stato === "convertito" || preventivo?.stato === "annullato";

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ["preventivo", id] });
    qc.invalidateQueries({ queryKey: ["preventivo-cat", id] });
    qc.invalidateQueries({ queryKey: ["preventivo-voci", id] });
    qc.invalidateQueries({ queryKey: prezziarioKeys.preventivo(id) });
    qc.invalidateQueries({ queryKey: ["preventivo-voci-dettagli", id] });
    qc.invalidateQueries({ queryKey: ["preventivi"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const saveHeader = useMutation({
    mutationFn: async () => {
      const patch: any = {
        titolo: header.titolo ?? null,
        oggetto: header.oggetto,
        cliente_id: header.cliente_id ?? null,
        data_preventivo: header.data_preventivo,
        data_validita: header.data_validita ?? null,
        sconto_globale_pct: Number(header.sconto_globale_pct ?? 0),
        maggiorazione_globale_pct: Number(header.maggiorazione_globale_pct ?? 0),
        spese_accessorie: Number(header.spese_accessorie ?? 0),
        iva_default_pct: Number(header.iva_default_pct ?? 22),
        condizioni_pagamento: header.condizioni_pagamento ?? null,
        tempi_esecuzione: header.tempi_esecuzione ?? null,
        esclusioni: header.esclusioni ?? null,
        garanzie: header.garanzie ?? null,
        condizioni_generali: header.condizioni_generali ?? null,
        note: header.note ?? null,
      };
      if (!preventivo?.updated_at) throw new Error("Preventivo non caricato");
      return updateHeaderFn({ data: { id, expected_updated_at: preventivo.updated_at, patch } });
    },
    onSuccess: () => { toast.success("Salvato"); invalidateAll(); },
    onError: (e: any) => toast.error(e?.message ?? "Errore salvataggio"),
  });

  const savePatch = useMutation({
    mutationFn: async (patch: Record<string, unknown>) => {
      if (!preventivo?.updated_at) throw new Error("Preventivo non caricato");
      return updateHeaderFn({ data: { id, expected_updated_at: preventivo.updated_at, patch: patch as any } });
    },
    onSuccess: () => { toast.success("Salvato"); invalidateAll(); },
    onError: (e: any) => toast.error(e?.message ?? "Errore salvataggio"),
  });

  if (isLoading) return <div className="p-6 text-muted-foreground">Caricamento…</div>;
  if (!preventivo) return (
    <div className="p-6">
      <p className="text-muted-foreground mb-4">Preventivo non trovato.</p>
      <Button asChild variant="outline"><Link to="/preventivi">Torna alla lista</Link></Button>
    </div>
  );

  const margini = marginiPreventivo(preventivo);
  const senzaCosti = voci.filter(v => Number(v.prezzo_unitario) > 0 && Number(v.costo_unitario) === 0 && !haPrevistiStima(v) && !v.costo_stimato).length;
  const stimati = voci.filter(v => v.costo_stimato).length;
  const pctLabel = (n: number | null) => n === null ? "n.d." : `${fmtNumIt(n, 1)}%`;

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title={
          <div className="flex items-center gap-2 flex-wrap">
            <Button asChild variant="ghost" size="sm"><Link to="/preventivi"><ArrowLeft className="h-4 w-4 mr-1" />Preventivi</Link></Button>
            <span className="font-mono">{preventivo.numero}</span>
            <span className="text-muted-foreground text-sm">v{preventivo.versione}</span>
            <Badge variant="outline">{statoLabel[preventivo.stato] ?? preventivo.stato}</Badge>
            {!preventivo.is_current_version && <Badge variant="destructive">Versione superata</Badge>}
          </div>
        }
        description={preventivo.titolo || preventivo.oggetto}
        actions={
          <div className="flex flex-wrap gap-2">
            <Select
              value={preventivo.stato}
              onValueChange={(v) => changeStatoFn({ data: { id, nuovo_stato: v as any } }).then(() => { toast.success("Stato aggiornato"); invalidateAll(); }).catch((e: any) => toast.error(e?.message ?? "Transizione non consentita"))}
            >
              <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATI.map(s => <SelectItem key={s} value={s}>{statoLabel[s]}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" onClick={() => generatePdfFn({ data: { id } }).then((r: any) => { toast.success("PDF pronto"); if (r?.signed_url) window.open(r.signed_url, "_blank", "noopener,noreferrer"); }).catch((e: any) => toast.error(e?.message ?? "Errore PDF"))}>
              <FileText className="h-4 w-4 mr-1" />PDF
            </Button>
            <Button variant="outline" size="sm" onClick={() => newVersioneFn({ data: { id } }).then((r: any) => { toast.success("Nuova versione creata"); qc.invalidateQueries({ queryKey: ["preventivi"] }); qc.invalidateQueries({ queryKey: ["preventivo", id] }); navigate({ to: "/preventivi/$id", params: { id: r.id } }); }).catch((e: any) => toast.error(e?.message))}>
              <GitBranch className="h-4 w-4 mr-1" />Nuova versione
            </Button>
            <Button variant="outline" size="sm" onClick={() => duplicatePrevFn({ data: { id } }).then((r: any) => { toast.success("Duplicato"); navigate({ to: "/preventivi/$id", params: { id: r.id } }); }).catch((e: any) => toast.error(e?.message))}>
              <Copy className="h-4 w-4 mr-1" />Duplica
            </Button>
            {preventivo.stato === "accettato" && (
              <ConvertDialog onConvert={(data) => convertFn({ data: { id, ...data } }).then((r: any) => { toast.success("Commessa creata"); navigate({ to: "/commesse" }); void r; }).catch((e: any) => toast.error(e?.message))} />
            )}
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Card><CardContent className="pt-6"><div className="text-xs text-muted-foreground">Imponibile</div><div className="text-xl font-bold">{eur(preventivo.totale_ricavo)}</div></CardContent></Card>
        <Card><CardContent className="pt-6"><div className="text-xs text-muted-foreground">IVA</div><div className="text-xl font-bold">{eur(preventivo.totale_iva)}</div></CardContent></Card>
        <Card><CardContent className="pt-6"><div className="text-xs text-muted-foreground">Totale</div><div className="text-xl font-bold">{eur(preventivo.totale)}</div></CardContent></Card>
        <Card><CardContent className="pt-6"><div className="text-xs text-muted-foreground">Margine lordo</div><div className={`text-xl font-bold ${margini.lordo < 0 ? "text-destructive" : ""}`}>{eur(margini.lordo)}</div><div className="text-sm">{pctLabel(margini.lordoPct)}</div><p className="text-xs text-muted-foreground">prima dei costi di struttura</p></CardContent></Card>
        <Card><CardContent className="pt-6"><div className="text-xs text-muted-foreground">Margine netto</div>{margini.netto === null ? <p className="mt-2 text-sm text-muted-foreground">Costi di struttura non inseriti</p> : <><div className={`text-xl font-bold ${margini.netto < 0 ? "text-destructive" : ""}`}>{eur(margini.netto)}</div><div className="text-sm">{pctLabel(margini.nettoPct)}</div><p className="text-xs text-muted-foreground">Costo struttura: {eur(margini.struttura)}</p></>}</CardContent></Card>
      </div>
      {senzaCosti > 0 && <p className="text-sm text-destructive">{senzaCosti} voci senza costi: il margine reale sarà più basso</p>}
      {stimati > 0 && <p className="text-sm text-muted-foreground">{stimati} voci con costo stimato</p>}

      <PrevistiRiepilogo s={subtotaliPrevisti(voci as any[])} titolo="Previsto del preventivo (somma delle voci, prima di sconti e spese globali)" />

      <Tabs defaultValue="voci">
        <TabsList className="h-auto w-full flex-wrap justify-start">
          <TabsTrigger value="voci">Categorie & Voci</TabsTrigger>
          <TabsTrigger value="header">Intestazione</TabsTrigger>
          <TabsTrigger value="struttura">Costi struttura</TabsTrigger>
          <TabsTrigger value="condizioni">Condizioni</TabsTrigger>
        </TabsList>

        {/* ------ COSTI STRUTTURA ------ */}
        <TabsContent value="struttura">
          <PreventivoCostoStruttura
            preventivo={preventivo}
            readOnly={readOnly}
            saving={savePatch.isPending}
            onSave={(patch) => savePatch.mutate(patch)}
          />
        </TabsContent>


        {/* ------ VOCI ------ */}
        <TabsContent value="voci" className="space-y-4">
          {readOnly && <p className="text-sm text-muted-foreground">Questa versione non è modificabile.</p>}
          <div className="flex flex-wrap gap-2">
            {!readOnly && preventivo.stato === "bozza" && canStima && <StimaCostiDialog preventivo={preventivo} voci={voci} categorie={categorie} costoStruttura={margini.struttura} onDone={invalidateAll} />}
            <AddCategoriaButton preventivoId={id} disabled={readOnly} onDone={invalidateAll} upsertFn={upsertCatFn} />
            {!readOnly && preventivo.stato === "bozza" && (
              <>
                <AggiungiDaCatalogoDialog
                  preventivoId={id}
                  macrovoci={catalogo?.macrovoci ?? []}
                  categorieEsistenti={categorie as any[]}
                  canSeeCosts={catalogo?.can_see_costs === true}
                  onDone={invalidateAll}
                />
                {canStima && <CercaPrezziarioDialog preventivoId={id} categorie={categorie as { id: string; titolo: string }[]} onDone={invalidateAll} />}
                <ImportaComputoDialog
                  mode="existing"
                  preventivoId={id}
                  onImported={invalidateAll}
                />
              </>
            )}
          </div>

          {categorie.length === 0 && <Card><CardContent className="py-8 text-center text-muted-foreground">Nessuna categoria. Aggiungine una per iniziare.</CardContent></Card>}

          {categorie.map((cat: any) => (
            <CategoriaCard
              key={cat.id}
              cat={cat}
              voci={voci.filter((v: any) => v.categoria_id === cat.id)}
              dettagliByVoce={vociDettagli}
              prezziVoce={prezziVoce?.can_see_prices ? prezziVoce.voci : []}
              macrovociCatalogo={catalogo?.macrovoci ?? []}
              onLinkCatalogo={(macroId: string | null) =>
                linkCatCatalogoFn({ data: { categoria_id: cat.id, macrovoce_id: macroId } })
                  .then(() => {
                    toast.success(macroId ? "Categoria collegata al catalogo" : "Collegamento al catalogo rimosso");
                    invalidateAll();
                  })
                  .catch((e: any) => toast.error(e?.message))
              }
              preventivoId={id}
              readOnly={readOnly}
              defaultTariffa={defaultTariffa}
              defaultIva={Number(preventivo.iva_default_pct ?? 22)}
              onChanged={invalidateAll}
              onDeleteCat={() => confirm("Eliminare la categoria e tutte le sue voci?") && deleteCatFn({ data: { id: cat.id } }).then(() => { toast.success("Categoria eliminata"); invalidateAll(); }).catch((e: any) => toast.error(e?.message))}
              onMoveCat={(dir: "up" | "down") => moveCatFn({ data: { id: cat.id, direction: dir } }).then(invalidateAll)}
              upsertCatFn={upsertCatFn}
              upsertVoceFn={upsertVoceFn}
              deleteVoceFn={deleteVoceFn}
              moveVoceFn={moveVoceFn}
              duplicateVoceFn={duplicateVoceFn}
            />
          ))}
        </TabsContent>

        {/* ------ HEADER ------ */}
        <TabsContent value="header">
          <Card><CardContent className="pt-6 grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2"><Label>Oggetto *</Label><Input value={header.oggetto ?? ""} onChange={e => setHeader({ ...header, oggetto: e.target.value })} disabled={readOnly} /></div>
            <div className="md:col-span-2"><Label>Titolo</Label><Input value={header.titolo ?? ""} onChange={e => setHeader({ ...header, titolo: e.target.value })} disabled={readOnly} /></div>
            <div>
              <Label>Cliente</Label>
              <Select value={header.cliente_id ?? ""} onValueChange={v => setHeader({ ...header, cliente_id: v || null })} disabled={readOnly}>
                <SelectTrigger><SelectValue placeholder="Seleziona..." /></SelectTrigger>
                <SelectContent>
                  {clientiList.map((c: any) => <SelectItem key={c.id} value={c.id}>{c.denominazione || c.ragione_sociale}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div><Label>Data preventivo</Label><Input type="date" value={header.data_preventivo ?? ""} onChange={e => setHeader({ ...header, data_preventivo: e.target.value })} disabled={readOnly} /></div>
            <div><Label>Validità (data)</Label><Input type="date" value={header.data_validita ?? ""} onChange={e => setHeader({ ...header, data_validita: e.target.value || null })} disabled={readOnly} /></div>
            <div><Label>IVA default %</Label><Input type="number" step="0.01" value={header.iva_default_pct ?? 22} onChange={e => setHeader({ ...header, iva_default_pct: e.target.value })} disabled={readOnly} /></div>
            <div><Label>Sconto globale %</Label><Input type="number" step="0.01" value={header.sconto_globale_pct ?? 0} onChange={e => setHeader({ ...header, sconto_globale_pct: e.target.value })} disabled={readOnly} /></div>
            <div><Label>Maggiorazione globale %</Label><Input type="number" step="0.01" value={header.maggiorazione_globale_pct ?? 0} onChange={e => setHeader({ ...header, maggiorazione_globale_pct: e.target.value })} disabled={readOnly} /></div>
            <div><Label>Spese accessorie €</Label><Input type="number" step="0.01" value={header.spese_accessorie ?? 0} onChange={e => setHeader({ ...header, spese_accessorie: e.target.value })} disabled={readOnly} /></div>
            <div className="md:col-span-2"><Label>Note interne</Label><Textarea rows={3} value={header.note ?? ""} onChange={e => setHeader({ ...header, note: e.target.value })} disabled={readOnly} /></div>
            <div className="md:col-span-2 flex justify-end">
              <Button onClick={() => saveHeader.mutate()} disabled={readOnly || saveHeader.isPending}>
                <Save className="h-4 w-4 mr-1" />Salva intestazione
              </Button>
            </div>
          </CardContent></Card>
        </TabsContent>

        {/* ------ CONDIZIONI ------ */}
        <TabsContent value="condizioni">
          <Card><CardContent className="pt-6 space-y-4">
            {[
              ["condizioni_pagamento", "Condizioni di pagamento"],
              ["tempi_esecuzione", "Tempi di esecuzione"],
              ["esclusioni", "Esclusioni"],
              ["garanzie", "Garanzie"],
              ["condizioni_generali", "Condizioni generali"],
            ].map(([k, lbl]) => (
              <div key={k}><Label>{lbl}</Label><Textarea rows={3} value={header[k] ?? ""} onChange={e => setHeader({ ...header, [k]: e.target.value })} disabled={readOnly} /></div>
            ))}
            <div className="flex justify-end">
              <Button onClick={() => saveHeader.mutate()} disabled={readOnly || saveHeader.isPending}>
                <Save className="h-4 w-4 mr-1" />Salva condizioni
              </Button>
            </div>
          </CardContent></Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

/* ============ Sub-components ============ */

function AddCategoriaButton({ preventivoId, disabled, onDone, upsertFn }: any) {
  const [open, setOpen] = useState(false);
  const [titolo, setTitolo] = useState("");
  const [descrizione, setDescrizione] = useState("");
  const submit = async () => {
    if (!titolo.trim()) { toast.error("Titolo obbligatorio"); return; }
    try {
      await upsertFn({ data: { preventivo_id: preventivoId, titolo: titolo.trim(), descrizione: descrizione || null } });
      toast.success("Categoria aggiunta");
      setTitolo(""); setDescrizione(""); setOpen(false); onDone();
    } catch (e: any) { toast.error(e?.message ?? "Errore"); }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button disabled={disabled}><Plus className="h-4 w-4 mr-1" />Aggiungi categoria</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Nuova categoria</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Titolo *</Label><Input value={titolo} onChange={e => setTitolo(e.target.value)} placeholder="Es. Opere murarie" /></div>
          <div><Label>Descrizione</Label><Textarea rows={2} value={descrizione} onChange={e => setDescrizione(e.target.value)} /></div>
        </div>
        <DialogFooter><Button onClick={submit}>Crea</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CategoriaCard({ cat, voci, dettagliByVoce, prezziVoce = [], macrovociCatalogo, onLinkCatalogo, preventivoId, readOnly, defaultTariffa, defaultIva, onChanged, onDeleteCat, onMoveCat, upsertVoceFn, deleteVoceFn, moveVoceFn, duplicateVoceFn }: any) {
  const linkedMacro = (macrovociCatalogo ?? []).find((m: any) => m.id === cat.catalogo_macrovoce_id);
  return (
    <Card>
      <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 space-y-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-base">{cat.titolo}</CardTitle>
            {linkedMacro && (
              <Badge variant="secondary" className="text-xs font-normal">
                <Link2 className="h-3 w-3 mr-1" />
                {linkedMacro.descrizione}
              </Badge>
            )}
          </div>
          {cat.descrizione && <p className="text-sm text-muted-foreground mt-1">{cat.descrizione}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {!readOnly && <>
            <Select
              value={cat.catalogo_macrovoce_id ?? "__none__"}
              onValueChange={(v) => onLinkCatalogo(v === "__none__" ? null : v)}
            >
              <SelectTrigger className="h-8 w-[190px] text-xs" aria-label="Collega a macrovoce catalogo">
                <SelectValue placeholder="Collega a catalogo" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">— Nessun collegamento —</SelectItem>
                {(macrovociCatalogo ?? [])
                  .filter((m: any) => !m.archived_at || m.id === cat.catalogo_macrovoce_id)
                  .map((m: any) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.codice ? `${m.codice} — ` : ""}{m.descrizione}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <Button size="icon" variant="ghost" onClick={() => onMoveCat("up")}><ArrowUp className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" onClick={() => onMoveCat("down")}><ArrowDown className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" onClick={onDeleteCat}><Trash2 className="h-4 w-4 text-destructive" /></Button>
          </>}
        </div>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
        <Table className="min-w-[900px] table-fixed">
          <colgroup>
            <col className="w-[26%]" />
            <col className="w-[6%]" />
            <col className="w-[7%]" />
            <col className="w-[9%]" />
            <col className="w-[9%]" />
            <col className="w-[5%]" />
            <col className="w-[9%]" />
            <col className="w-[7%]" />
            <col className="w-[9%]" />
            <col className="w-[13%]" />
          </colgroup>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[35%]">Descrizione</TableHead>
              <TableHead>UM</TableHead>
              <TableHead className="text-right">Q.tà</TableHead>
              <TableHead className="text-right">Costo</TableHead>
              <TableHead className="text-right">Prezzo</TableHead>
              <TableHead className="text-right">Sc.%</TableHead>
              <TableHead className="text-right">Netto</TableHead>
              <TableHead className="text-right">Ore prev.</TableHead>
              <TableHead className="text-right">Costo prev.</TableHead>
              <TableHead></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {voci.map((v: any) => (
              <VoceRow
                key={v.id} v={v} readOnly={readOnly} defaultTariffa={defaultTariffa}
                prezzi={(prezziVoce as any[]).find((p) => p.voce_id === v.id) ?? null}
                dettagli={(dettagliByVoce ?? []).filter((d: any) => d.voce_id === v.id)}
                onSave={(patch: any) => upsertVoceFn({ data: {
                  id: v.id, preventivo_id: preventivoId, categoria_id: cat.id,
                  descrizione: v.descrizione, unita_misura: v.unita_misura ?? null, quantita: Number(v.quantita),
                  costo_unitario: Number(v.costo_unitario), prezzo_unitario: Number(v.prezzo_unitario),
                  sconto_pct: Number(v.sconto_pct), iva_pct: Number(v.iva_pct ?? defaultIva),
                  ricarico_pct: Number(v.ricarico_pct ?? 0), maggiorazione_pct: Number(v.maggiorazione_pct ?? 0),
                  codice: v.codice ?? null, note: v.note ?? null,
                  ...patch } }).then(() => { toast.success("Voce aggiornata"); onChanged(); }).catch((e: any) => { toast.error(e?.message); throw e; })}
                onDelete={() => confirm("Eliminare la voce?") && deleteVoceFn({ data: { id: v.id } }).then(() => { toast.success("Eliminata"); onChanged(); })}
                onMove={(dir: "up" | "down") => moveVoceFn({ data: { id: v.id, direction: dir } }).then(onChanged)}
                onDuplicate={() => duplicateVoceFn({ data: { id: v.id } }).then(() => { toast.success("Duplicata"); onChanged(); })}
              />
            ))}
            {!readOnly && <NewVoceRow defaultIva={defaultIva} onAdd={(patch: any) => upsertVoceFn({ data: { preventivo_id: preventivoId, categoria_id: cat.id, ...patch } }).then(() => { toast.success("Voce aggiunta"); onChanged(); }).catch((e: any) => toast.error(e?.message))} />}
            {voci.length === 0 && readOnly && <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground py-4">Nessuna voce</TableCell></TableRow>}
          </TableBody>
        </Table>
        </div>
        <div className="mt-2 text-right text-sm text-muted-foreground">
          Subtotale categoria: <span className="font-semibold text-foreground">{eur(cat.subtotale_ricavo)}</span>
        </div>
        {voci.length > 0 && <PrevistiRiepilogo s={subtotaliPrevisti(voci)} compact />}
      </CardContent>
    </Card>
  );
}

function VoceRow({ v, prezzi = null, dettagli = [], readOnly, defaultTariffa, onSave, onDelete, onMove, onDuplicate }: any) {
  const [edit, setEdit] = useState(false);
  const [showPrev, setShowPrev] = useState(false);
  const isMobile = useIsMobile();
  const prev = calcPrevistiVoce(v);
  const [showFullDesc, setShowFullDesc] = useState(false);
  const [showDettagli, setShowDettagli] = useState(false);
  const [f, setF] = useState<any>(v);
  useEffect(() => setF(v), [v]);
  const avviso = avvisoPrezzo(edit ? f.prezzo_unitario : v.prezzo_unitario, edit ? f.sconto_pct : v.sconto_pct, prezzi);
  const ripristinabile = prezzi?.prezzo_preventivo !== null && prezzi?.prezzo_preventivo !== undefined;
  const hasLongDesc = Boolean(v.titolo_breve && v.descrizione && v.descrizione !== v.titolo_breve);
  if (!edit) {
    return (
      <>
      <TableRow>
        <TableCell className="align-top space-y-1">
          <div className="flex flex-wrap items-baseline gap-1.5">
            {v.codice && (
              <Badge variant="outline" className="font-mono text-[11px] px-1.5 py-0">
                {v.codice}
              </Badge>
            )}
            <span>{hasLongDesc && !showFullDesc ? v.titolo_breve : v.descrizione}</span>
            {v.costo_stimato && <Badge variant="secondary">Costo stimato</Badge>}
          </div>
          {avviso && <p className={`text-xs ${avviso.livello === "minimo" ? "font-semibold text-destructive" : "text-amber-700 dark:text-amber-400"}`}>{avviso.testo}</p>}
          {!readOnly && ripristinabile && (
            <button type="button" className="text-xs underline text-muted-foreground" onClick={() => onSave({ prezzo_unitario: prezzi.prezzo_preventivo })?.catch?.(() => {})}>
              Ripristina prezzo del prezziario
            </button>
          )}
          {(
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <button type="button" onClick={() => setShowPrev((s) => !s)} className="underline hover:text-foreground" aria-expanded={showPrev}>
                {showPrev ? "Chiudi previsto" : prev.hasPrevisti || v.ore_previste != null ? "Previsto" : "+ Previsto"}
              </button>
              {hasLongDesc && (
                <button type="button" onClick={() => setShowFullDesc((s) => !s)} className="underline hover:text-foreground">
                  {showFullDesc ? "Riduci testo" : "Descrizione completa"}
                </button>
              )}
              {dettagli.length > 0 && (
                <button type="button" onClick={() => setShowDettagli((s) => !s)} className="underline hover:text-foreground">
                  {showDettagli ? `Nascondi misure (${dettagli.length})` : `Misure / dettagli (${dettagli.length})`}
                </button>
              )}
            </div>
          )}
          {showDettagli && dettagli.length > 0 && (
            <div className="mt-1 rounded border bg-muted/30 p-2 space-y-1 text-xs">
              {dettagli.map((d: any) => (
                <div key={d.id} className="flex flex-wrap justify-between gap-2 border-t first:border-t-0 pt-1 first:pt-0">
                  <span>{d.descrizione}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {d.misura ? `Misura: ${d.misura} · ` : ""}
                    Q.tà: <strong className="text-foreground">{Number(d.quantita).toLocaleString("it-IT", { maximumFractionDigits: 2 })}</strong> {d.unita_misura ?? v.unita_misura ?? ""}
                  </span>
                </div>
              ))}
            </div>
          )}
        </TableCell>
        <TableCell>{v.unita_misura ?? "—"}</TableCell>
        <TableCell className="text-right">{Number(v.quantita).toFixed(2)}</TableCell>
        <TableCell className="text-right">{eur(v.costo_unitario)}</TableCell>
        <TableCell className="text-right">{v.prezziario_snapshot_id ? formatPrezzo(Number(v.prezzo_unitario)) : eur(v.prezzo_unitario)}</TableCell>
        <TableCell className="text-right">{Number(v.sconto_pct).toFixed(0)}</TableCell>
        <TableCell className="text-right font-medium">{eur(v.importo_netto)}</TableCell>
        <TableCell className="text-right tabular-nums">{v.ore_previste != null ? `${fmtNumIt(Number(v.ore_previste))} h` : "—"}</TableCell>
        <TableCell className="text-right tabular-nums">{prev.hasPrevisti ? eur(prev.totalePrevisto) : <span className="text-muted-foreground">—</span>}</TableCell>
        <TableCell className="text-right">
          {!readOnly && <div className="flex gap-1 justify-end">
            <Button size="icon" variant="ghost" onClick={() => onMove("up")}><ArrowUp className="h-3.5 w-3.5" /></Button>
            <Button size="icon" variant="ghost" onClick={() => onMove("down")}><ArrowDown className="h-3.5 w-3.5" /></Button>
            <Button size="icon" variant="ghost" onClick={onDuplicate}><Copy className="h-3.5 w-3.5" /></Button>
            <Button size="sm" variant="outline" onClick={() => setEdit(true)}>Modifica</Button>
            <Button size="icon" variant="ghost" onClick={onDelete}><Trash2 className="h-3.5 w-3.5 text-destructive" /></Button>
          </div>}
        </TableCell>
      </TableRow>
      {showPrev && isMobile && (
        <Sheet open onOpenChange={(o) => { if (!o) setShowPrev(false); }}>
          <SheetContent side="bottom" className="flex max-h-[90dvh] flex-col gap-0 p-0">
            <SheetHeader className="shrink-0 border-b px-4 py-3 pr-12 text-left">
              <SheetTitle className="truncate text-base">Previsto · {v.descrizione}</SheetTitle>
              <SheetDescription className="sr-only">Ore e costi previsti della voce</SheetDescription>
            </SheetHeader>
            <VocePrevistoPanel mobile voce={v} defaultTariffa={defaultTariffa} readOnly={readOnly} onSave={onSave} onClose={() => setShowPrev(false)} />
          </SheetContent>
        </Sheet>
      )}
      {showPrev && !isMobile && (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={10} className="pt-0">
            <VocePrevistoPanel voce={v} defaultTariffa={defaultTariffa} readOnly={readOnly} onSave={onSave} onClose={() => setShowPrev(false)} />
          </TableCell>
        </TableRow>
      )}
      </>
    );
  }
  return (
    <TableRow>
      <TableCell>
        <Textarea rows={2} value={f.descrizione ?? ""} onChange={e => setF({ ...f, descrizione: e.target.value })} />
        {avviso && <p className={`mt-1 text-xs ${avviso.livello === "minimo" ? "font-semibold text-destructive" : "text-amber-700 dark:text-amber-400"}`}>{avviso.testo}</p>}
      </TableCell>
      <TableCell><Input value={f.unita_misura ?? ""} onChange={e => setF({ ...f, unita_misura: e.target.value })} className="w-full text-center" /></TableCell>
      <TableCell><Input type="number" step="0.01" value={f.quantita ?? 0} onChange={e => setF({ ...f, quantita: e.target.value })} className="w-full text-right" /></TableCell>
      <TableCell><Input type="number" step="0.01" value={f.costo_unitario ?? 0} disabled={prev.hasPrevisti} title={prev.hasPrevisti ? "Calcolato dal previsto" : undefined} onChange={e => setF({ ...f, costo_unitario: e.target.value, costo_stimato: false })} className="w-full text-right" /></TableCell>
      <TableCell>
        <Input type="number" inputMode="decimal" step="0.0001" value={f.prezzo_unitario ?? 0} onChange={e => setF({ ...f, prezzo_unitario: e.target.value })} className="w-full text-right" />
        {ripristinabile && <button type="button" className="mt-1 text-xs underline text-muted-foreground" onClick={() => setF({ ...f, prezzo_unitario: prezzi.prezzo_preventivo })}>Ripristina prezzo del prezziario</button>}
      </TableCell>
      <TableCell><Input type="number" step="0.01" value={f.sconto_pct ?? 0} onChange={e => setF({ ...f, sconto_pct: e.target.value })} className="w-full text-right" /></TableCell>
      <TableCell className="text-right text-muted-foreground text-xs">auto</TableCell>
      <TableCell className="text-right text-muted-foreground text-xs">{v.ore_previste != null ? `${fmtNumIt(Number(v.ore_previste))} h` : "—"}</TableCell>
      <TableCell className="text-right text-muted-foreground text-xs">{prev.hasPrevisti ? eur(prev.totalePrevisto) : "—"}</TableCell>
      <TableCell className="text-right">
        <div className="flex gap-1 justify-end">
          <Button size="sm" onClick={() => { onSave({
            descrizione: f.descrizione, unita_misura: f.unita_misura || null,
            quantita: Number(f.quantita), costo_unitario: Number(f.costo_unitario),
            ...(v.costo_stimato && f.costo_stimato === false ? { costo_stimato: false } : {}),
            prezzo_unitario: Number(f.prezzo_unitario), sconto_pct: Number(f.sconto_pct),
            iva_pct: Number(f.iva_pct ?? 22),
          })?.catch?.(() => {}); setEdit(false); }}>Salva</Button>
          <Button size="sm" variant="ghost" onClick={() => { setF(v); setEdit(false); }}>Annulla</Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

function NewVoceRow({ defaultIva, onAdd }: any) {
  const [f, setF] = useState<any>({ descrizione: "", unita_misura: "", quantita: 1, costo_unitario: 0, prezzo_unitario: 0, sconto_pct: 0, iva_pct: defaultIva });
  const submit = async () => {
    if (!f.descrizione.trim()) { toast.error("Descrizione obbligatoria"); return; }
    await onAdd({
      descrizione: f.descrizione.trim(), unita_misura: f.unita_misura || null,
      quantita: Number(f.quantita) || 0, costo_unitario: Number(f.costo_unitario) || 0,
      prezzo_unitario: Number(f.prezzo_unitario) || 0, sconto_pct: Number(f.sconto_pct) || 0,
      iva_pct: Number(f.iva_pct) || defaultIva,
    });
    setF({ descrizione: "", unita_misura: "", quantita: 1, costo_unitario: 0, prezzo_unitario: 0, sconto_pct: 0, iva_pct: defaultIva });
  };
  return (
    <TableRow className="bg-muted/30">
      <TableCell><Input value={f.descrizione} placeholder="Nuova voce…" onChange={e => setF({ ...f, descrizione: e.target.value })} /></TableCell>
      <TableCell><Input value={f.unita_misura} placeholder="mq" onChange={e => setF({ ...f, unita_misura: e.target.value })} className="w-full text-center" /></TableCell>
      <TableCell><Input type="number" step="0.01" value={f.quantita} onChange={e => setF({ ...f, quantita: e.target.value })} className="w-full text-right" /></TableCell>
      <TableCell><Input type="number" step="0.01" value={f.costo_unitario} onChange={e => setF({ ...f, costo_unitario: e.target.value })} className="w-full text-right" /></TableCell>
      <TableCell><Input type="number" step="0.01" value={f.prezzo_unitario} onChange={e => setF({ ...f, prezzo_unitario: e.target.value })} className="w-full text-right" /></TableCell>
      <TableCell><Input type="number" step="0.01" value={f.sconto_pct} onChange={e => setF({ ...f, sconto_pct: e.target.value })} className="w-full text-right" /></TableCell>
      <TableCell></TableCell>
      <TableCell></TableCell>
      <TableCell></TableCell>
      <TableCell className="text-right"><Button size="sm" onClick={submit}><Plus className="h-4 w-4 mr-1" />Aggiungi</Button></TableCell>
    </TableRow>
  );
}

function ConvertDialog({ onConvert }: { onConvert: (data: any) => void }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<any>({ data_inizio: new Date().toISOString().slice(0, 10) });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm"><HardHat className="h-4 w-4 mr-1" />Converti in commessa</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Converti in commessa</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Data inizio</Label><Input type="date" value={f.data_inizio} onChange={e => setF({ ...f, data_inizio: e.target.value })} /></div>
          <div><Label>Data fine prevista</Label><Input type="date" value={f.data_fine_prevista ?? ""} onChange={e => setF({ ...f, data_fine_prevista: e.target.value || null })} /></div>
          <div><Label>Indirizzo cantiere</Label><Input value={f.indirizzo_cantiere ?? ""} onChange={e => setF({ ...f, indirizzo_cantiere: e.target.value })} /></div>
          <div><Label>Note</Label><Textarea rows={2} value={f.note ?? ""} onChange={e => setF({ ...f, note: e.target.value })} /></div>
        </div>
        <DialogFooter><Button onClick={() => { onConvert(f); setOpen(false); }}>Conferma</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
