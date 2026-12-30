import { createFileRoute } from "@tanstack/react-router";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PrezziarioTab } from "@/components/catalogo/prezziario-tab";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  RotateCcw,
  Search,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { eur, num } from "@/lib/format";
import {
  archiveCatalogoMacrovoce,
  archiveCatalogoSottovoce,
  catalogoKeys,
  getCatalogoLavorazioni,
  moveCatalogoMacrovoce,
  moveCatalogoSottovoce,
} from "@/lib/catalogo.functions";
import {
  filterCatalogo,
  type CatalogoMacrovoce,
  type CatalogoSottovoce,
} from "@/lib/catalogo";
import { MacrovoceDialog, SottovoceDialog } from "@/components/catalogo/catalogo-dialogs";

export const Route = createFileRoute("/_authenticated/catalogo-lavorazioni")({
  validateSearch: (search: Record<string, unknown>): { tab?: string } =>
    typeof search["tab"] === "string" && search["tab"] === "prezziario" ? { tab: "prezziario" } : {},
  head: () => ({
    meta: [
      { title: "Catalogo lavorazioni e Prezziario — CantiereOS" },
      { property: "og:title", content: "Catalogo lavorazioni e Prezziario — CantiereOS" },
      { property: "og:description", content: "Catalogo e prezziario aziendale per i preventivi." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      {
        name: "description",
        content: "Elenco macrovoci e sottovoci di lavorazione aziendali con sinonimi e valori di riferimento.",
      },
    ],
  }),
  component: CatalogoPage,
});

function CatalogoPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const tab = search.tab ?? "lavorazioni";
  return (
    <div className="min-w-0 space-y-4">
      <PageHeader title="Catalogo lavorazioni" description="Lavorazioni e prezziario dell'impresa: due elenchi separati." />
      <Tabs value={tab} onValueChange={(v) => navigate({ to: ".", search: v === "prezziario" ? { tab: v } : {} })}>
        <TabsList><TabsTrigger value="lavorazioni">Lavorazioni</TabsTrigger><TabsTrigger value="prezziario">Prezziario</TabsTrigger></TabsList>
        <TabsContent value="lavorazioni"><CatalogoLavorazioniPage /></TabsContent>
        <TabsContent value="prezziario"><PrezziarioTab /></TabsContent>
      </Tabs>
    </div>
  );
}

function CatalogoLavorazioniPage() {
  const qc = useQueryClient();
  const getFn = useServerFn(getCatalogoLavorazioni);
  const archMacroFn = useServerFn(archiveCatalogoMacrovoce);
  const moveMacroFn = useServerFn(moveCatalogoMacrovoce);
  const archSottoFn = useServerFn(archiveCatalogoSottovoce);
  const moveSottoFn = useServerFn(moveCatalogoSottovoce);

  const [search, setSearch] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [macroDialog, setMacroDialog] = useState<{ open: boolean; item: CatalogoMacrovoce | null }>({
    open: false,
    item: null,
  });
  const [sottoDialog, setSottoDialog] = useState<{
    open: boolean;
    item: CatalogoSottovoce | null;
    macroId: string | null;
  }>({ open: false, item: null, macroId: null });

  const { data, isLoading } = useQuery({
    queryKey: catalogoKeys.list(includeArchived),
    queryFn: async () => await getFn({ data: { includeArchived } }),
  });

  const macrovoci = data?.macrovoci ?? [];
  const canManage = data?.can_manage === true;
  const canSeeCosts = data?.can_see_costs === true;
  const filtered = useMemo(() => filterCatalogo(macrovoci, search), [macrovoci, search]);

  const invalidate = () => qc.invalidateQueries({ queryKey: catalogoKeys.all });

  const archMacro = useMutation({
    mutationFn: async (p: { m: CatalogoMacrovoce; restore: boolean }) =>
      await archMacroFn({
        data: { id: p.m.id, expected_updated_at: p.m.updated_at, restore: p.restore },
      }),
    onSuccess: (_, p) => {
      toast.success(p.restore ? "Macrovoce ripristinata" : "Macrovoce archiviata");
      invalidate();
    },
    onError: (e: any) => toast.error(e.message),
  });

  const moveMacro = useMutation({
    mutationFn: async (p: { id: string; direction: "up" | "down" }) =>
      await moveMacroFn({ data: p }),
    onSuccess: invalidate,
    onError: (e: any) => toast.error(e.message),
  });

  const archSotto = useMutation({
    mutationFn: async (p: { s: CatalogoSottovoce; restore: boolean }) =>
      await archSottoFn({
        data: { id: p.s.id, expected_updated_at: p.s.updated_at, restore: p.restore },
      }),
    onSuccess: (_, p) => {
      toast.success(p.restore ? "Sottovoce ripristinata" : "Sottovoce archiviata");
      invalidate();
    },
    onError: (e: any) => toast.error(e.message),
  });

  const moveSotto = useMutation({
    mutationFn: async (p: { id: string; direction: "up" | "down" }) =>
      await moveSottoFn({ data: p }),
    onSuccess: invalidate,
    onError: (e: any) => toast.error(e.message),
  });

  const totalSottovoci = useMemo(
    () => macrovoci.reduce((s, m) => s + m.sottovoci.length, 0),
    [macrovoci],
  );

  const isExpanded = (id: string) => (search.trim() ? true : !!expanded[id]);
  const toggleExpand = (id: string) =>
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Lavorazioni"
        description={`${macrovoci.length} macrovoci · ${totalSottovoci} sottovoci`}
        actions={
          canManage && (
            <Button onClick={() => setMacroDialog({ open: true, item: null })}>
              <Plus className="h-4 w-4 mr-1" /> Nuova macrovoce
            </Button>
          )
        }
      />

      <Card>
        <CardContent className="p-4 flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              className="pl-9"
              value={search}
              placeholder="Cerca macrovoce, sottovoce, codice o sinonimo…"
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {canManage && (
            <div className="flex items-center gap-2">
              <Switch
                id="cat-show-arch"
                checked={includeArchived}
                onCheckedChange={setIncludeArchived}
              />
              <Label htmlFor="cat-show-arch" className="text-sm cursor-pointer">
                Mostra archiviate
              </Label>
            </div>
          )}
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="text-sm text-muted-foreground p-4">Caricamento catalogo…</div>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            Nessuna lavorazione trovata.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {filtered.map((m) => {
            const open = isExpanded(m.id);
            const isArch = !!m.archived_at;
            return (
              <Card key={m.id} className={isArch ? "opacity-65" : undefined}>
                <div className="p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => toggleExpand(m.id)}
                    className="flex items-start sm:items-center gap-2 text-left flex-1 min-w-0"
                  >
                    {open ? (
                      <ChevronDown className="h-4 w-4 shrink-0 mt-0.5 sm:mt-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 mt-0.5 sm:mt-0 text-muted-foreground" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {m.codice && (
                          <span className="font-mono text-xs text-muted-foreground">{m.codice}</span>
                        )}
                        <span className="font-medium break-words">{m.descrizione}</span>
                        <Badge variant="secondary" className="text-xs font-normal">
                          {m.sottovoci.length}
                        </Badge>
                        {isArch && <Badge variant="outline">Archiviata</Badge>}
                      </div>
                      {m.sinonimi.length > 0 && (
                        <div className="text-xs text-muted-foreground mt-1 truncate">
                          Sinonimi: {m.sinonimi.join(", ")}
                        </div>
                      )}
                    </div>
                  </button>

                  {canManage && (
                    <div className="flex flex-wrap items-center gap-1 shrink-0 pl-6 sm:pl-0">
                      {!isArch && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setExpanded((prev) => ({ ...prev, [m.id]: true }));
                              setSottoDialog({ open: true, item: null, macroId: m.id });
                            }}
                          >
                            <Plus className="h-3.5 w-3.5 mr-1" /> Sottovoce
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Sposta su"
                            onClick={() => moveMacro.mutate({ id: m.id, direction: "up" })}
                          >
                            <ArrowUp className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Sposta giù"
                            onClick={() => moveMacro.mutate({ id: m.id, direction: "down" })}
                          >
                            <ArrowDown className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Modifica macrovoce"
                            onClick={() => setMacroDialog({ open: true, item: m })}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Archivia macrovoce"
                            onClick={() => archMacro.mutate({ m, restore: false })}
                          >
                            <Archive className="h-4 w-4" />
                          </Button>
                        </>
                      )}
                      {isArch && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => archMacro.mutate({ m, restore: true })}
                        >
                          <RotateCcw className="h-3.5 w-3.5 mr-1" /> Ripristina
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                {open && (
                  <CardContent className="pt-0 pb-3 px-3 sm:px-4 border-t bg-muted/20">
                    {m.sottovoci.length === 0 ? (
                      <div className="py-3 text-xs text-muted-foreground">
                        Nessuna sottovoce in questa macrovoce.
                      </div>
                    ) : (
                      <div className="divide-y">
                        {m.sottovoci.map((s) => {
                          const sArch = !!s.archived_at;
                          return (
                            <div
                              key={s.id}
                              className={`py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${sArch ? "opacity-60" : ""}`}
                            >
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2 text-sm">
                                  {s.codice && (
                                    <span className="font-mono text-xs text-muted-foreground">
                                      {s.codice}
                                    </span>
                                  )}
                                  <span className="break-words">{s.descrizione}</span>
                                  {s.unita_misura && (
                                    <Badge variant="outline" className="text-xs font-normal">
                                      {s.unita_misura}
                                    </Badge>
                                  )}
                                  {sArch && <Badge variant="outline">Archiviata</Badge>}
                                </div>
                                {canSeeCosts &&
                                  (s.prezzo_riferimento != null ||
                                    s.costo_riferimento != null ||
                                    s.ore_per_unita != null) && (
                                    <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                                      {s.prezzo_riferimento != null && (
                                        <span>Prezzo rif.: {eur(s.prezzo_riferimento)}</span>
                                      )}
                                      {s.costo_riferimento != null && (
                                        <span>Costo rif.: {eur(s.costo_riferimento)}</span>
                                      )}
                                      {s.ore_per_unita != null && (
                                        <span>Ore/unità: {num(s.ore_per_unita, 2)} h</span>
                                      )}
                                    </div>
                                  )}
                                {s.sinonimi.length > 0 && (
                                  <div className="text-xs text-muted-foreground">
                                    Sinonimi: {s.sinonimi.join(", ")}
                                  </div>
                                )}
                              </div>

                              {canManage && (
                                <div className="flex items-center gap-1 shrink-0">
                                  {!sArch ? (
                                    <>
                                      <Button
                                        size="icon"
                                        variant="ghost"
                                        aria-label="Sposta sottovoce su"
                                        onClick={() => moveSotto.mutate({ id: s.id, direction: "up" })}
                                      >
                                        <ArrowUp className="h-3.5 w-3.5" />
                                      </Button>
                                      <Button
                                        size="icon"
                                        variant="ghost"
                                        aria-label="Sposta sottovoce giù"
                                        onClick={() => moveSotto.mutate({ id: s.id, direction: "down" })}
                                      >
                                        <ArrowDown className="h-3.5 w-3.5" />
                                      </Button>
                                      <Button
                                        size="icon"
                                        variant="ghost"
                                        aria-label="Modifica sottovoce"
                                        onClick={() =>
                                          setSottoDialog({ open: true, item: s, macroId: m.id })
                                        }
                                      >
                                        <Pencil className="h-3.5 w-3.5" />
                                      </Button>
                                      <Button
                                        size="icon"
                                        variant="ghost"
                                        aria-label="Archivia sottovoce"
                                        onClick={() => archSotto.mutate({ s, restore: false })}
                                      >
                                        <Archive className="h-3.5 w-3.5" />
                                      </Button>
                                    </>
                                  ) : (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => archSotto.mutate({ s, restore: true })}
                                    >
                                      <RotateCcw className="h-3.5 w-3.5 mr-1" /> Ripristina
                                    </Button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </CardContent>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <MacrovoceDialog
        macrovoce={macroDialog.item}
        open={macroDialog.open}
        onOpenChange={(open) => setMacroDialog((prev) => ({ ...prev, open }))}
      />

      <SottovoceDialog
        sottovoce={sottoDialog.item}
        defaultMacrovoceId={sottoDialog.macroId}
        macrovoci={macrovoci}
        canSeeCosts={canSeeCosts}
        open={sottoDialog.open}
        onOpenChange={(open) => setSottoDialog((prev) => ({ ...prev, open }))}
      />
    </div>
  );
}