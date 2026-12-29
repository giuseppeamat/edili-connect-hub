import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Plus, Pencil, Search, X, Check, ChevronsUpDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { corrispondeRicerca, filtraRicerca, ricercaAttiva } from "@/lib/ricerca-testo";
import { dateIt } from "@/lib/format";
import { useCurrentUser } from "@/hooks/use-current-user";
import { listMateriali, saveMateriale, listPrezziMateriali, savePrezzoMateriale } from "@/lib/materiali.functions";
import { listSoggetti } from "@/lib/subappaltatori.functions";
import { confrontoPrezzi, ultimiPrezziPerMateriale } from "@/lib/rapportini-extra";
import { extraKeys } from "@/lib/rapportini-extra.keys";


export const Route = createFileRoute("/_authenticated/materiali")({
  head: () => ({
    meta: [
      { title: "Materiali e prezzi — CantiereOS" },
      { name: "description", content: "Anagrafica materiali e storico prezzi per fornitore." },
    ],
  }),
  component: MaterialiPage,
});

const ALL = "__all__";

/** Barra di ricerca con lente e X per svuotare (stesso stile del Catalogo lavorazioni). */
function BarraRicerca({ value, onChange, placeholder, label, conteggio }: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  label: string;
  conteggio: string | null;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:flex sm:items-center sm:justify-between">
      <div className="relative min-w-0 flex-1 sm:max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          aria-label={label}
          className="pl-9 pr-10 [&::-webkit-search-cancel-button]:hidden"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
        {value !== "" && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Svuota ricerca"
            className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
            onClick={() => onChange("")}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>
      {conteggio && (
        <div aria-live="polite" className="shrink-0 text-sm tabular-nums text-muted-foreground">
          {conteggio}
        </div>
      )}
    </div>
  );
}

function NessunRisultato({ testo, onReset }: { testo: string; onReset: () => void }) {
  return (
    <div className="py-6 text-center text-muted-foreground">
      <div className="break-words">Nessun risultato per «{testo.trim()}»</div>
      <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onReset}>
        Azzera ricerca
      </Button>
    </div>
  );
}

/** Menu materiale in cui si può scrivere per cercare (nome, codice, categoria). */
function MaterialeCombobox({ materiali, value, onChange, tutti, placeholder, label }: {
  materiali: any[];
  value: string;
  onChange: (v: string) => void;
  /** Voce iniziale "Tutti i materiali" (per il filtro). */
  tutti?: { value: string; label: string };
  placeholder: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const [testo, setTesto] = useState("");
  const sel = materiali.find((m) => m.id === value);
  const mostrati = useMemo(
    () => filtraRicerca(materiali, testo, (m) => [m.nome, m.codice, m.categoria, m.descrizione]),
    [materiali, testo],
  );
  const etichetta = sel ? sel.nome : tutti && value === tutti.value ? tutti.label : placeholder;
  const scegli = (v: string) => { onChange(v); setOpen(false); setTesto(""); };
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setTesto(""); }}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          className={`w-full min-w-0 justify-between font-normal ${sel || (tutti && value === tutti.value) ? "" : "text-muted-foreground"}`}
        >
          <span className="truncate">{etichetta}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(92vw,28rem)] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Cerca per nome o codice…" value={testo} onValueChange={setTesto} />
          <CommandList className="max-h-72">
            <CommandEmpty>Nessun materiale trovato.</CommandEmpty>
            {tutti && corrispondeRicerca(testo, [tutti.label]) && (
              <CommandGroup>
                <CommandItem value={tutti.value} className="min-h-11 md:min-h-9" onSelect={() => scegli(tutti.value)}>
                  <Check className={`mr-2 h-4 w-4 shrink-0 ${value === tutti.value ? "opacity-100" : "opacity-0"}`} />
                  {tutti.label}
                </CommandItem>
              </CommandGroup>
            )}
            {mostrati.length > 0 && (
              <CommandGroup>
                {mostrati.map((m) => (
                  <CommandItem key={m.id} value={m.id} className="min-h-11 md:min-h-9" onSelect={() => scegli(m.id)}>
                    <Check className={`mr-2 h-4 w-4 shrink-0 ${value === m.id ? "opacity-100" : "opacity-0"}`} />
                    <span className="min-w-0 flex-1 line-clamp-2">{m.nome}</span>
                    {m.codice && (
                      <span className="ml-2 shrink-0 font-mono text-xs text-muted-foreground">{m.codice}</span>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function MaterialiPage() {
  const qc = useQueryClient();
  const user = useCurrentUser();
  const canSeeEcon = user.has("proprietario", "amministratore", "amministrazione");
  const canManage = user.has("proprietario", "amministratore", "ufficio_tecnico", "amministrazione");

  const listFn = useServerFn(listMateriali);
  const saveFn = useServerFn(saveMateriale);
  const prezziFn = useServerFn(listPrezziMateriali);
  const savePrezzoFn = useServerFn(savePrezzoMateriale);
  const fornFn = useServerFn(listSoggetti);

  const { data: materiali = [] } = useQuery({
    queryKey: extraKeys.materiali(),
    queryFn: async () => (await listFn()) as any[],
  });
  const { data: fornitori = [] } = useQuery({
    queryKey: extraKeys.fornitori("fornitore"),
    queryFn: async () => (await fornFn({ data: { tipo: "fornitore" as const } })) as any[],
  });

  const [materialeFilter, setMaterialeFilter] = useState(ALL);
  const [fornitoreFilter, setFornitoreFilter] = useState(ALL);

  const prezziFilters = {
    materiale_id: materialeFilter === ALL ? null : materialeFilter,
    fornitore_id: fornitoreFilter === ALL ? null : fornitoreFilter,
  };
  const { data: prezzi = [] } = useQuery({
    queryKey: extraKeys.prezzi(prezziFilters),
    enabled: canSeeEcon,
    queryFn: async () => (await prezziFn({ data: prezziFilters })) as any[],
  });

  // Tutti i prezzi (senza filtri) per la colonna "Ultimo prezzo" in anagrafica.
  const { data: tuttiPrezzi = [] } = useQuery({
    queryKey: extraKeys.prezzi({ scope: "all" }),
    enabled: canSeeEcon,
    queryFn: async () => (await prezziFn({ data: {} })) as any[],
  });
  const ultimiPrezzi = useMemo(() => ultimiPrezziPerMateriale(tuttiPrezzi as any[]), [tuttiPrezzi]);

  const confronto = useMemo(
    () =>
      materialeFilter === ALL
        ? []
        : confrontoPrezzi(
            (prezzi as any[]).map((p) => ({
              fornitore_id: p.fornitore_id,
              fornitore_nome: p.fornitore_nome,
              prezzo_unitario: p.prezzo_unitario,
              data_prezzo: p.data_prezzo,
            })),
          ),
    [prezzi, materialeFilter],
  );

  // Ricerca sui dati già caricati (non cambia le richieste al server).
  const [cercaAnagrafica, setCercaAnagrafica] = useState("");
  const [cercaPrezzi, setCercaPrezzi] = useState("");
  const materialiMostrati = useMemo(
    () =>
      filtraRicerca(materiali as any[], cercaAnagrafica, (m) => [
        m.nome, m.codice, m.categoria, m.descrizione,
        canSeeEcon ? ultimiPrezzi[m.id]?.fornitore : null,
      ]),
    [materiali, cercaAnagrafica, canSeeEcon, ultimiPrezzi],
  );
  const materialiPerId = useMemo(
    () => new Map((materiali as any[]).map((m) => [m.id, m])),
    [materiali],
  );
  const prezziMostrati = useMemo(
    () =>
      filtraRicerca(prezzi as any[], cercaPrezzi, (p) => {
        const m = p.materiale_id ? materialiPerId.get(p.materiale_id) : null;
        return [p.materiale_nome, m?.nome, p.codice, m?.codice, p.descrizione, m?.descrizione, p.fornitore_nome, p.note];
      }),
    [prezzi, cercaPrezzi, materialiPerId],
  );

  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<any>(null);
  const [prezzoOpen, setPrezzoOpen] = useState(false);
  const [prezzoMateriale, setPrezzoMateriale] = useState<string>("");
  const [prezzoFornitore, setPrezzoFornitore] = useState<string>("");
  const [formFornitore, setFormFornitore] = useState<string>("");

  const today = new Date().toISOString().slice(0, 10);

  const invalidaPrezzi = () => {
    qc.invalidateQueries({ queryKey: extraKeys.materiali() });
    qc.invalidateQueries({ queryKey: ["materiali", "prezzi"] });
  };

  const save = useMutation({
    mutationFn: async (payload: any) => await saveFn({ data: payload }),
    onSuccess: () => {
      toast.success("Materiale salvato");
      setOpen(false);
      setEdit(null);
      setFormFornitore("");
      invalidaPrezzi();
    },
    onError: (e: any) => toast.error(e.message),
  });

  const savePrezzo = useMutation({
    mutationFn: async (payload: any) => await savePrezzoFn({ data: payload }),
    onSuccess: () => {
      toast.success("Prezzo registrato");
      setPrezzoOpen(false);
      setPrezzoMateriale("");
      setPrezzoFornitore("");
      invalidaPrezzi();
    },
    onError: (e: any) => toast.error(e.message),
  });

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const prezzoRaw = String(fd.get("prezzo_unitario") ?? "").replace(",", ".").trim();
    const prezzoNum = prezzoRaw === "" ? null : Number(prezzoRaw);
    if (prezzoRaw !== "" && (!Number.isFinite(prezzoNum) || (prezzoNum as number) < 0)) {
      toast.error("Prezzo non valido");
      return;
    }
    if (prezzoNum !== null && !formFornitore) {
      toast.error("Seleziona il fornitore per registrare il prezzo");
      return;
    }
    save.mutate({
      id: edit?.id ?? null,
      nome: String(fd.get("nome") ?? "").trim(),
      codice: (fd.get("codice") as string) || null,
      categoria: (fd.get("categoria") as string) || null,
      unita_misura_predefinita: (fd.get("unita_misura_predefinita") as string) || null,
      descrizione: (fd.get("descrizione") as string) || null,
      prezzo:
        prezzoNum !== null && formFornitore
          ? {
              fornitore_id: formFornitore,
              prezzo_unitario: prezzoNum,
              data_prezzo: String(fd.get("data_prezzo") || today),
              unita_misura: (fd.get("unita_misura_predefinita") as string) || null,
              note: (fd.get("prezzo_note") as string) || null,
            }
          : null,
    });
  };

  const onSubmitPrezzo = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const prezzoNum = Number(String(fd.get("prezzo_unitario") ?? "").replace(",", "."));
    if (!prezzoMateriale || !prezzoFornitore) {
      toast.error("Materiale e fornitore sono obbligatori");
      return;
    }
    if (!Number.isFinite(prezzoNum) || prezzoNum < 0) {
      toast.error("Prezzo non valido");
      return;
    }
    savePrezzo.mutate({
      materiale_id: prezzoMateriale,
      fornitore_id: prezzoFornitore,
      prezzo_unitario: prezzoNum,
      data_prezzo: String(fd.get("data_prezzo") || today),
      unita_misura: (fd.get("unita_misura") as string) || null,
      note: (fd.get("note") as string) || null,
    });
  };


  return (
    <div>
      <PageHeader
        title="Materiali e prezzi"
        description={`${(materiali as any[]).length} materiali in anagrafica`}
        actions={
          canManage ? (
            <Button onClick={() => { setEdit(null); setOpen(true); }}>
              <Plus className="h-4 w-4 mr-1" /> Nuovo materiale
            </Button>
          ) : null
        }
      />

      <Tabs defaultValue="anagrafica">
        <TabsList>
          <TabsTrigger value="anagrafica">Anagrafica</TabsTrigger>
          {canSeeEcon && <TabsTrigger value="prezzi">Storico prezzi</TabsTrigger>}
        </TabsList>

        <TabsContent value="anagrafica">
          <Card>
            <div className="p-4">
              <BarraRicerca
                label="Cerca nei materiali"
                value={cercaAnagrafica}
                onChange={setCercaAnagrafica}
                placeholder={
                  canSeeEcon
                    ? "Cerca per nome, codice, categoria, descrizione o fornitore…"
                    : "Cerca per nome, codice, categoria o descrizione…"
                }
                conteggio={
                  ricercaAttiva(cercaAnagrafica)
                    ? `${materialiMostrati.length} di ${(materiali as any[]).length}`
                    : null
                }
              />
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nome</TableHead>
                  <TableHead className="hidden md:table-cell">Codice</TableHead>
                  <TableHead>Categoria</TableHead>
                  <TableHead className="hidden md:table-cell">U.M.</TableHead>
                  {canSeeEcon && <TableHead>Ultimo prezzo</TableHead>}
                  <TableHead className="w-16"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {materialiMostrati.map((m) => {
                  const up = ultimiPrezzi[m.id];
                  return (
                  <TableRow key={m.id}>
                    <TableCell className="font-medium">{m.nome}</TableCell>
                    <TableCell className="hidden md:table-cell font-mono text-xs">{m.codice ?? "—"}</TableCell>
                    <TableCell>{m.categoria && <Badge variant="secondary">{m.categoria}</Badge>}</TableCell>
                    <TableCell className="hidden md:table-cell">{m.unita_misura_predefinita ?? "—"}</TableCell>
                    {canSeeEcon && (
                      <TableCell>
                        {up ? (
                          <div className="text-sm">
                            <div className="font-medium">€ {up.prezzo.toFixed(2)}</div>
                            <div className="text-xs text-muted-foreground">
                              {up.fornitore} · {dateIt(up.data)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    )}
                    <TableCell className="text-right">
                      {canManage && (
                        <Button size="icon" variant="ghost" aria-label="Modifica materiale" onClick={() => { setEdit(m); setFormFornitore(""); setOpen(true); }}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                  );
                })}
                {(materiali as any[]).length > 0 && materialiMostrati.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={canSeeEcon ? 6 : 5}>
                      <NessunRisultato testo={cercaAnagrafica} onReset={() => setCercaAnagrafica("")} />
                    </TableCell>
                  </TableRow>
                )}
                {(materiali as any[]).length === 0 && (
                  <TableRow>
                    <TableCell colSpan={canSeeEcon ? 6 : 5} className="text-center text-muted-foreground py-8">
                      Nessun materiale. I materiali possono essere creati anche registrando una bolla.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>

            </Table>
          </Card>
        </TabsContent>

        {canSeeEcon && (
          <TabsContent value="prezzi">
            <Card className="mb-4">
              <CardContent className="p-4 grid gap-3 md:grid-cols-2">
                <div>
                  <Label className="text-xs">Materiale</Label>
                  <MaterialeCombobox
                    label="Filtro materiale"
                    materiali={materiali as any[]}
                    value={materialeFilter}
                    onChange={setMaterialeFilter}
                    tutti={{ value: ALL, label: "Tutti i materiali" }}
                    placeholder="Tutti i materiali"
                  />
                </div>
                <div>
                  <Label className="text-xs">Fornitore</Label>
                  <Select value={fornitoreFilter} onValueChange={setFornitoreFilter}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>Tutti i fornitori</SelectItem>
                      {(fornitori as any[]).map((f) => (
                        <SelectItem key={f.id} value={f.id}>{f.ragione_sociale}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </CardContent>
            </Card>

            {confronto.length > 0 && (
              <Card className="mb-4">
                <CardContent className="p-4">
                  <div className="text-sm font-medium mb-2">Confronto fornitori</div>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Fornitore</TableHead>
                        <TableHead>Ultimo</TableHead>
                        <TableHead>Minimo</TableHead>
                        <TableHead>Massimo</TableHead>
                        <TableHead>Medio</TableHead>
                        <TableHead>Rilevazioni</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {confronto.map((c) => (
                        <TableRow key={c.fornitore_id}>
                          <TableCell className="font-medium">{c.fornitore_nome}</TableCell>
                          <TableCell>€ {c.ultimo.toFixed(2)}</TableCell>
                          <TableCell>€ {c.minimo.toFixed(2)}</TableCell>
                          <TableCell>€ {c.massimo.toFixed(2)}</TableCell>
                          <TableCell>€ {c.medio.toFixed(2)}</TableCell>
                          <TableCell>{c.rilevazioni}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )}

            <Card>
              <div className="p-4 pb-0">
                <BarraRicerca
                  label="Cerca nelle rilevazioni prezzo"
                  value={cercaPrezzi}
                  onChange={setCercaPrezzi}
                  placeholder="Cerca per materiale, codice, descrizione, fornitore o note…"
                  conteggio={
                    ricercaAttiva(cercaPrezzi)
                      ? `${prezziMostrati.length} di ${(prezzi as any[]).length}`
                      : null
                  }
                />
              </div>
              <div className="p-4 flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-medium">Rilevazioni prezzo</div>
                {canManage && (
                  <Button size="sm" onClick={() => { setPrezzoMateriale(materialeFilter === ALL ? "" : materialeFilter); setPrezzoFornitore(fornitoreFilter === ALL ? "" : fornitoreFilter); setPrezzoOpen(true); }}>
                    <Plus className="h-4 w-4 mr-1" /> Nuova rilevazione
                  </Button>
                )}
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Data</TableHead>
                    <TableHead>Materiale</TableHead>
                    <TableHead>Fornitore</TableHead>
                    <TableHead>Prezzo</TableHead>
                    <TableHead className="hidden md:table-cell">U.M.</TableHead>
                    <TableHead className="hidden md:table-cell">Origine</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {prezziMostrati.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>{dateIt(p.data_prezzo)}</TableCell>
                      <TableCell className="font-medium">{p.materiale_nome ?? p.descrizione ?? "—"}</TableCell>
                      <TableCell>{p.fornitore_nome ?? "—"}</TableCell>
                      <TableCell>€ {Number(p.prezzo_unitario ?? 0).toFixed(2)}</TableCell>
                      <TableCell className="hidden md:table-cell">{p.unita_misura ?? "—"}</TableCell>
                      <TableCell className="hidden md:table-cell">
                        <Badge variant={p.origine === "manuale" ? "outline" : "secondary"}>
                          {p.origine === "manuale" ? "Manuale" : "Bolla"}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                  {(prezzi as any[]).length > 0 && prezziMostrati.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6}>
                        <NessunRisultato testo={cercaPrezzi} onReset={() => setCercaPrezzi("")} />
                      </TableCell>
                    </TableRow>
                  )}
                  {(prezzi as any[]).length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                        Nessuna rilevazione di prezzo. Puoi registrarne una manualmente oppure caricare una bolla.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </Card>

          </TabsContent>
        )}
      </Tabs>

      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setEdit(null); setFormFornitore(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{edit ? "Modifica materiale" : "Nuovo materiale"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={onSubmit} className="grid gap-3 md:grid-cols-2" key={edit?.id ?? "new"}>
            <div className="md:col-span-2">
              <Label>Nome *</Label>
              <Input name="nome" required defaultValue={edit?.nome ?? ""} maxLength={200} />
            </div>
            <div><Label>Codice</Label><Input name="codice" defaultValue={edit?.codice ?? ""} maxLength={60} /></div>
            <div><Label>Categoria</Label><Input name="categoria" defaultValue={edit?.categoria ?? ""} maxLength={100} /></div>
            <div><Label>Unità di misura</Label><Input name="unita_misura_predefinita" defaultValue={edit?.unita_misura_predefinita ?? ""} maxLength={20} /></div>
            <div className="md:col-span-2"><Label>Descrizione</Label><Input name="descrizione" defaultValue={edit?.descrizione ?? ""} maxLength={1000} /></div>

            {canSeeEcon && (
              <>
                <div className="md:col-span-2 border-t pt-3">
                  <div className="text-sm font-medium">Prezzo iniziale (facoltativo)</div>
                  <p className="text-xs text-muted-foreground">
                    Se compili prezzo e fornitore viene creata una rilevazione nello storico prezzi.
                  </p>
                </div>
                <div>
                  <Label>Fornitore</Label>
                  <Select value={formFornitore} onValueChange={setFormFornitore}>
                    <SelectTrigger><SelectValue placeholder="Seleziona fornitore" /></SelectTrigger>
                    <SelectContent>
                      {(fornitori as any[]).map((f) => (
                        <SelectItem key={f.id} value={f.id}>{f.ragione_sociale}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div><Label>Prezzo unitario (€)</Label><Input name="prezzo_unitario" type="number" step="0.01" min="0" inputMode="decimal" /></div>
                <div><Label>Data prezzo</Label><Input name="data_prezzo" type="date" defaultValue={today} /></div>
                <div><Label>Note prezzo</Label><Input name="prezzo_note" maxLength={500} /></div>
              </>
            )}

            <DialogFooter className="md:col-span-2">
              <Button type="submit" disabled={save.isPending}>Salva</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={prezzoOpen} onOpenChange={setPrezzoOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nuova rilevazione prezzo</DialogTitle>
          </DialogHeader>
          <form onSubmit={onSubmitPrezzo} className="grid gap-3 md:grid-cols-2">
            <div className="md:col-span-2">
              <Label>Materiale *</Label>
              <MaterialeCombobox
                label="Materiale"
                materiali={materiali as any[]}
                value={prezzoMateriale}
                onChange={setPrezzoMateriale}
                placeholder="Seleziona materiale"
              />
            </div>
            <div className="md:col-span-2">
              <Label>Fornitore *</Label>
              <Select value={prezzoFornitore} onValueChange={setPrezzoFornitore}>
                <SelectTrigger><SelectValue placeholder="Seleziona fornitore" /></SelectTrigger>
                <SelectContent>
                  {(fornitori as any[]).map((f) => (
                    <SelectItem key={f.id} value={f.id}>{f.ragione_sociale}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div><Label>Prezzo unitario (€) *</Label><Input name="prezzo_unitario" type="number" step="0.01" min="0" required inputMode="decimal" /></div>
            <div><Label>Data prezzo *</Label><Input name="data_prezzo" type="date" required defaultValue={today} /></div>
            <div><Label>Unità di misura</Label><Input name="unita_misura" maxLength={20} /></div>
            <div><Label>Note</Label><Input name="note" maxLength={500} /></div>
            <DialogFooter className="md:col-span-2">
              <Button type="submit" disabled={savePrezzo.isPending}>Registra prezzo</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>

  );
}
