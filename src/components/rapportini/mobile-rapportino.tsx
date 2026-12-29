import { useEffect, useRef, useState } from "react";
import { useSegnalaModifiche } from "@/hooks/use-modifiche-non-salvate";
import { invalidaCostiCommesse } from "@/lib/costi-sostenuti";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { LavorazioneSelect } from "./lavorazione-select";
import { nuovaChiave } from "./righe-lavorazione-editor";
import {
  getRapportinoMobile,
  getLavorazioniMobile,
  saveRapportinoMobile,
} from "@/lib/rapportini-mobile.functions";
import { listRapportinoAssignableCommesse } from "@/lib/rapportini.functions";
import {
  aggiungiGruppoMobile,
  allineaIdMobile,
  erroreMobile,
  nuovaBozzaMobile,
  righeNumericheMobile,
  type MobileBozza,
} from "@/lib/rapportini-mobile";
import { orePerPersona, riepilogoPerLavorazione } from "@/lib/rapportini-lavorazioni";
import { rapportiniKeys } from "@/lib/rapportini.keys";

const passi = ["Commessa e data", "Chi c’era", "Ripartisci ore", "Riepilogo"];
const fmt = (h: number) => `${h.toLocaleString("it-IT", { maximumFractionDigits: 2 })} h`;
const oggi = () => new Date().toLocaleDateString("sv-SE");
export function MobileRapportino({ rapportinoId, embedded }: {
  rapportinoId?: string;
  /** Dentro la commessa: resta nella pagina e torna all'elenco della commessa. */
  embedded?: { onExit: () => void };
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const read = useServerFn(getRapportinoMobile);
  const lavFn = useServerFn(getLavorazioniMobile);
  const write = useServerFn(saveRapportinoMobile);
  const commFn = useServerFn(listRapportinoAssignableCommesse);
  const [id, setId] = useState(rapportinoId ?? "");
  const [commessa, setCommessa] = useState("");
  const [data, setData] = useState(oggi);
  const [bozza, setBozza] = useState<MobileBozza>(nuovaBozzaMobile);
  const [ready, setReady] = useState(!rapportinoId);
  const [canEdit, setCanEdit] = useState(true);
  const [stato, setStato] = useState("bozza");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(rapportinoId ? "Caricamento…" : "Scegli la commessa");
  const [failure, setFailure] = useState("");
  const expected = useRef<string | null>(null);
  const saved = useRef("");
  const queue = useRef(Promise.resolve());
  const initialized = useRef(false);
  const shell = useRef<HTMLDivElement>(null);
  const { data: initial, error: readError } = useQuery({
    queryKey: ["rapportino-mobile", rapportinoId],
    queryFn: () => read({ data: { id: rapportinoId ?? null } }),
    enabled: !!rapportinoId,
  });
  const { data: context } = useQuery({
    queryKey: ["rapportino-mobile-membri", commessa],
    queryFn: () => read({ data: { commessa_id: commessa || null } }),
    enabled: ready,
  });
  const { data: commesse = [] } = useQuery({
    queryKey: rapportiniKeys.assignable.commesse(),
    queryFn: () => commFn(),
  });
  const { data: lavorazioni = [], error: lavError } = useQuery({
    queryKey: ["commessa", commessa, "lavorazioni-mobile"],
    queryFn: () => lavFn({ data: { commessa_id: commessa } }),
    enabled: !!commessa,
  });
  useEffect(() => {
    if (!id) setId(crypto.randomUUID());
  }, [id]);
  useEffect(() => {
    if (!initial?.rapportino || initialized.current) return;
    initialized.current = true;
    const r = initial.rapportino;
    const draft = r.bozza ?? {
      ...nuovaBozzaMobile(),
      descrizione: r.descrizione ?? "",
      presenze: [...new Set(initial.righe.map((x) => x.membro_id))],
      righe: initial.righe.map((x) => ({
        ...x,
        key: x.id,
        ore: String(x.ore),
        mansione: x.mansione ?? "",
        nota: x.nota ?? "",
      })),
    };
    const aligned = allineaIdMobile(draft, initial.righe);
    const draftComm = aligned.commessa_id ?? r.commessa_id;
    const draftDate = (aligned.data ?? r.data).slice(0, 10);
    setBozza(aligned);
    setCommessa(draftComm);
    setData(draftDate);
    setCanEdit(r.can_edit);
    setStato(r.stato);
    expected.current = r.updated_at;
    saved.current = JSON.stringify({ bozza: aligned, commessa: draftComm, data: draftDate });
    setStatus(
      r.can_edit
        ? "Bozza recuperata dal server"
        : r.stato === "approvato"
          ? "Approvato · sola lettura"
          : "Sola lettura",
    );
    setReady(true);
  }, [initial]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const resize = () => {
      shell.current?.style.setProperty(
        "--mobile-height",
        `${viewport?.height ?? window.innerHeight}px`,
      );
      shell.current?.style.setProperty("--mobile-top", `${viewport?.offsetTop ?? 0}px`);
    };
    resize();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    return () => {
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
    };
  }, []);
  const signature = JSON.stringify({ bozza, commessa, data });
  const latest = useRef(signature);
  latest.current = signature;
  useSegnalaModifiche(ready && canEdit && !!commessa && !!saved.current && signature !== saved.current);
  const persist = (finalizza = false, invia = false) => {
    const captured = signature;
    const snapshot = bozza;
    const task = queue.current.then(async () => {
      setSaving(true);
      setFailure("");
      setStatus("Salvataggio…");
      try {
        const res = await write({
          data: {
            id,
            commessa_id: commessa,
            data,
            bozza: snapshot,
            expected_updated_at: expected.current,
            finalizza,
            invia,
          },
        });
        const r = res.rapportino;
        if (!r) throw new Error("Salvataggio non riuscito");
        initialized.current = true;
        expected.current = r.updated_at;
        setStato(r.stato);
        setCanEdit(r.can_edit);
        const aligned = allineaIdMobile(snapshot, res.righe);
        if (latest.current === captured) {
          setBozza(aligned);
          saved.current = JSON.stringify({ bozza: aligned, commessa, data });
        } else saved.current = captured;
        setStatus(r.stato === "inviato" ? "Rapportino inviato" : "Bozza salvata sul server");
        qc.invalidateQueries({ queryKey: rapportiniKeys.all }); invalidaCostiCommesse(qc);
        if (!rapportinoId)
          await navigate({ to: "/rapportini/mobile", search: { id }, replace: true });
        if (finalizza || invia) toast.success(invia ? "Rapportino inviato" : "Bozza salvata");
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Salvataggio non riuscito";
        setFailure(msg);
        setStatus("Non salvato · riprova prima di uscire");
        if (finalizza || invia) toast.error(msg);
      } finally {
        setSaving(false);
      }
    });
    queue.current = task.catch(() => {});
    return task;
  };
  const persistRef = useRef(persist);
  persistRef.current = persist;
  useEffect(() => {
    if (!ready || !id || !commessa || !canEdit || signature === saved.current) return;
    const t = window.setTimeout(() => void persistRef.current(), 800);
    return () => window.clearTimeout(t);
  }, [signature, ready, id, commessa, canEdit]);
  useEffect(() => {
    const prevent = (e: BeforeUnloadEvent) => {
      if (commessa && canEdit && latest.current !== saved.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [commessa, canEdit]);
  const membri = [...(context?.membri ?? initial?.membri ?? [])].sort(
    (a, b) => Number(b.in_squadra) - Number(a.in_squadra),
  );
  const nome = (mid: string) => {
    const m = membri.find((x) => x.id === mid);
    return [m?.nome, m?.cognome].filter(Boolean).join(" ") || "Persona";
  };
  const numeriche = righeNumericheMobile(bozza);
  const perPersona = orePerPersona(numeriche);
  const riepilogo = riepilogoPerLavorazione(
    numeriche,
    lavorazioni,
    Object.fromEntries(
      bozza.righe
        .filter((r) => r.lavorazione_id && r.lavorazione_label)
        .map((r) => [r.lavorazione_id, r.lavorazione_label]),
    ),
  );
  const errore = erroreMobile(bozza, nome);
  const oreN = Number(bozza.ore.replace(",", "."));
  const batchValid = bozza.persone.length > 0 && Number.isFinite(oreN) && oreN > 0 && oreN <= 24;
  const patch = (p: Partial<MobileBozza>) => setBozza((b) => ({ ...b, ...p }));
  const changeRiga = (key: string, p: Partial<MobileBozza["righe"][number]>) =>
    setBozza((b) => ({ ...b, righe: b.righe.map((r) => (r.key === key ? { ...r, ...p } : r)) }));
  const toggle = (arr: string[], mid: string) =>
    arr.includes(mid) ? arr.filter((x) => x !== mid) : [...arr, mid];
  const sceltaPersone = (selected: string[], onToggle: (id: string) => void, list = membri) => (
    <div className="divide-y">
      {list.map((m) => (
        <label key={m.id} className="flex min-h-12 items-center gap-3 py-2">
          <Checkbox
            className="size-6"
            checked={selected.includes(m.id)}
            disabled={!canEdit}
            onCheckedChange={() => onToggle(m.id)}
          />
          <span className="min-w-0 flex-1 text-sm">
            {nome(m.id)}
            {m.in_squadra && (
              <span className="block text-xs text-muted-foreground">Squadra della commessa</span>
            )}
          </span>
        </label>
      ))}
    </div>
  );
  const exit = async () => {
    if (canEdit && commessa && latest.current !== saved.current) {
      await persistRef.current();
      if (latest.current !== saved.current) return;
    }
    if (embedded) embedded.onExit();
    else await navigate({ to: "/rapportini" });
  };
  if (readError)
    return (
      <div className="p-4 text-destructive">
        {readError.message}
        <Button
          variant="outline"
          onClick={() => (embedded ? embedded.onExit() : navigate({ to: "/rapportini" }))}
        >
          Indietro
        </Button>
      </div>
    );
  return (
    <div
      ref={shell}
      data-testid="rapportino-mobile"
      className={
        embedded
          ? "relative flex h-[calc(100dvh-6rem)] min-h-[30rem] w-full min-w-0 flex-col overflow-hidden rounded-md border bg-background"
          : "fixed inset-x-0 top-[var(--mobile-top,0px)] z-50 flex h-[var(--mobile-height,100dvh)] flex-col bg-background md:relative md:top-0 md:z-auto md:mx-auto md:h-[85dvh] md:max-w-xl md:border md:rounded-md"
      }
    >
      <header className="shrink-0 border-b px-4 py-3">
        <div className="flex items-center gap-3">
          <Button
            aria-label={embedded ? "Tutti i rapportini della commessa" : "Torna ai rapportini"}
            size="icon"
            variant="ghost"
            className="size-11 shrink-0"
            onClick={() => void exit()}
          >
            <ArrowLeft className="size-5" />
          </Button>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold">Rapportino del giorno</h1>
            <p
              aria-live="polite"
              className={`text-xs ${failure ? "text-destructive" : "text-muted-foreground"}`}
            >
              {status}
            </p>
          </div>
        </div>
        <nav aria-label="Passi rapportino" className="mt-2 flex justify-between gap-2">
          {passi.map((p, i) => (
            <Button
              key={p}
              variant={bozza.passo === i ? "default" : "outline"}
              className="size-11 shrink-0"
              aria-label={`${i + 1}. ${p}`}
              aria-current={bozza.passo === i ? "step" : undefined}
              disabled={!ready || (!commessa && i > 0)}
              onClick={() => patch({ passo: i })}
            >
              {i + 1}
            </Button>
          ))}
        </nav>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
        <h2 className="mb-4 text-lg font-semibold">
          {bozza.passo + 1}. {passi[bozza.passo]}
        </h2>
        {!ready ? (
          <p className="text-muted-foreground">Caricamento…</p>
        ) : (
          <>
            {bozza.passo === 0 && (
              <div className="space-y-5">
                <div className="space-y-2">
                  <Label>Commessa</Label>
                  <Select
                    value={commessa || undefined}
                    disabled={!canEdit}
                    onValueChange={(v) => {
                      setCommessa(v);
                      patch({ righe: [], presenze: [], persone: [], lavorazione: null });
                    }}
                  >
                    <SelectTrigger className="h-11">
                      <SelectValue placeholder="Scegli commessa" />
                    </SelectTrigger>
                    <SelectContent>
                      {commesse.map((c: any) => (
                        <SelectItem className="min-h-11" key={c.id} value={c.id}>
                          {c.codice} · {c.denominazione}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="mobile-data">Data</Label>
                  <Input
                    id="mobile-data"
                    type="date"
                    className="h-11 text-base"
                    value={data}
                    disabled={!canEdit}
                    onChange={(e) => setData(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="mobile-descrizione">Lavori della giornata</Label>
                  <Textarea
                    id="mobile-descrizione"
                    className="min-h-24 text-base"
                    maxLength={2000}
                    value={bozza.descrizione}
                    disabled={!canEdit}
                    onChange={(e) => patch({ descrizione: e.target.value })}
                  />
                </div>
              </div>
            )}
            {bozza.passo === 1 && (
              <>
                {sceltaPersone(bozza.presenze, (mid) => {
                  const next = toggle(bozza.presenze, mid);
                  patch({ presenze: next, persone: next });
                })}
                {membri.length === 0 && (
                  <p className="text-muted-foreground">Nessuna persona attiva disponibile.</p>
                )}
              </>
            )}
            {bozza.passo === 2 && (
              <div className="space-y-5">
                {canEdit && (
                  <section className="space-y-3 border-b pb-5">
                    <h3 className="font-medium">Stesse ore a più persone</h3>
                    <LavorazioneSelect
                      mobile
                      className="h-11"
                      lavorazioni={lavorazioni}
                      value={bozza.lavorazione}
                      onChange={(v) => patch({ lavorazione: v })}
                    />
                    <Label htmlFor="mobile-ore-gruppo">Ore a testa</Label>
                    <Input
                      id="mobile-ore-gruppo"
                      inputMode="decimal"
                      className="h-11 text-base"
                      value={bozza.ore}
                      onChange={(e) => patch({ ore: e.target.value })}
                    />
                    <div className="flex gap-2">
                      {[1, 2, 4, 8].map((h) => (
                        <Button
                          key={h}
                          className="h-11 flex-1"
                          variant={bozza.ore === String(h) ? "default" : "outline"}
                          onClick={() => patch({ ore: String(h) })}
                        >
                          {h} h
                        </Button>
                      ))}
                    </div>
                    {sceltaPersone(
                      bozza.persone,
                      (mid) => patch({ persone: toggle(bozza.persone, mid) }),
                      membri.filter((m) => bozza.presenze.includes(m.id)),
                    )}
                    <Button
                      className="h-11 w-full"
                      disabled={!batchValid}
                      onClick={() => setBozza((b) => aggiungiGruppoMobile(b, nuovaChiave))}
                    >
                      <Plus className="mr-2 size-4" />
                      Aggiungi {bozza.persone.length}{" "}
                      {bozza.persone.length === 1 ? "riga" : "righe"}
                    </Button>
                    {!bozza.lavorazione && (
                      <p className="text-xs text-muted-foreground">
                        Meglio scegliere la lavorazione.
                      </p>
                    )}
                  </section>
                )}
                {lavError && <p className="text-sm text-destructive">{lavError.message}</p>}
                {bozza.righe.map((r, i) => (
                  <section
                    key={r.key}
                    data-testid="riga-mobile"
                    className="space-y-3 border-b pb-4"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-medium">Riga {i + 1}</h3>
                      {canEdit && (
                        <Button
                          aria-label={`Rimuovi riga ${i + 1}`}
                          size="icon"
                          variant="ghost"
                          className="size-11"
                          onClick={() =>
                            patch({ righe: bozza.righe.filter((x) => x.key !== r.key) })
                          }
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </div>
                    <Select
                      value={r.membro_id || undefined}
                      disabled={!canEdit}
                      onValueChange={(v) => changeRiga(r.key, { membro_id: v })}
                    >
                      <SelectTrigger aria-label={`Persona riga ${i + 1}`} className="h-11">
                        <SelectValue placeholder="Persona" />
                      </SelectTrigger>
                      <SelectContent>
                        {membri.map((m) => (
                          <SelectItem key={m.id} className="min-h-11" value={m.id}>
                            {nome(m.id)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      aria-label={`Ore riga ${i + 1}`}
                      inputMode="decimal"
                      className="h-11 text-base"
                      disabled={!canEdit}
                      value={r.ore}
                      onChange={(e) => changeRiga(r.key, { ore: e.target.value })}
                    />
                    <LavorazioneSelect
                      mobile
                      className="h-11"
                      disabled={!canEdit}
                      lavorazioni={lavorazioni}
                      value={r.lavorazione_id}
                      fallbackLabel={r.lavorazione_label}
                      onChange={(v) =>
                        changeRiga(r.key, { lavorazione_id: v, lavorazione_label: null })
                      }
                    />
                    {!r.lavorazione_id && (
                      <p className="text-xs text-muted-foreground">
                        Meglio scegliere la lavorazione.
                      </p>
                    )}
                  </section>
                ))}
                {canEdit && (
                  <Button
                    variant="outline"
                    className="h-11 w-full"
                    onClick={() =>
                      patch({
                        righe: [
                          ...bozza.righe,
                          {
                            key: nuovaChiave(),
                            membro_id: bozza.presenze[0] ?? "",
                            ore: "8",
                            lavorazione_id: null,
                            mansione: "",
                            nota: "",
                          },
                        ],
                      })
                    }
                  >
                    <Plus className="mr-2 size-4" />
                    Aggiungi riga singola
                  </Button>
                )}
              </div>
            )}
            {bozza.passo === 3 && (
              <div className="space-y-6">
                <section>
                  <h3 className="mb-2 font-medium">Ore per persona</h3>
                  {Object.entries(perPersona).map(([mid, h]) => (
                    <div
                      key={mid}
                      className={`flex min-h-11 items-center justify-between gap-3 border-b text-sm ${h > 24 ? "font-semibold text-destructive" : ""}`}
                    >
                      <span>{nome(mid)}</span>
                      <span className="shrink-0">
                        {fmt(h)}
                        {h > 24 && " · oltre 24 h"}
                      </span>
                    </div>
                  ))}
                  {bozza.presenze
                    .filter((mid) => !perPersona[mid])
                    .map((mid) => (
                      <p key={mid} className="py-2 text-sm text-warning">
                        {nome(mid)} · nessuna ora ripartita
                      </p>
                    ))}
                </section>
                <section>
                  <h3 className="mb-2 font-medium">Ore per lavorazione</h3>
                  {riepilogo.map((r) => (
                    <div
                      key={r.lavorazione_id ?? "none"}
                      className="flex min-h-11 items-center justify-between gap-3 border-b text-sm"
                    >
                      <span className="min-w-0 break-words">{r.label}</span>
                      <span className="shrink-0">{fmt(r.ore)}</span>
                    </div>
                  ))}
                </section>
                <p className="font-semibold">
                  Totale del giorno:{" "}
                  {fmt(numeriche.reduce((s, r) => s + (Number.isFinite(r.ore) ? r.ore : 0), 0))}
                </p>
              </div>
            )}
          </>
        )}
      </main>
      <footer className="shrink-0 space-y-2 border-t bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {errore && bozza.righe.length > 0 && (
          <p role="alert" className="text-sm text-destructive">
            {errore}
          </p>
        )}
        {failure && (
          <p role="alert" className="line-clamp-2 text-xs text-destructive">
            {failure}
          </p>
        )}
        <div className="flex gap-2">
          {bozza.passo > 0 && (
            <Button
              variant="outline"
              className="h-11"
              aria-label="Passo precedente"
              onClick={() => patch({ passo: bozza.passo - 1 })}
            >
              <ChevronLeft className="size-5" />
            </Button>
          )}
          {bozza.passo < 3 ? (
            <Button
              className="h-11 flex-1"
              disabled={!ready || !commessa}
              onClick={() => patch({ passo: bozza.passo + 1 })}
            >
              Continua
              <ChevronRight className="ml-2 size-4" />
            </Button>
          ) : canEdit ? (
            <>
              <Button
                variant="outline"
                className="h-11 flex-1"
                disabled={saving || !!errore || !bozza.descrizione.trim()}
                onClick={() => void persist(true, false)}
              >
                {stato === "bozza" ? "Salva bozza" : "Salva correzione"}
              </Button>
              {stato === "bozza" && (
                <Button
                  className="h-11 flex-1"
                  disabled={saving || !!errore || !bozza.descrizione.trim()}
                  onClick={() => void persist(true, true)}
                >
                  <Check className="mr-2 size-4" />
                  Invia
                </Button>
              )}
            </>
          ) : (
            <Button className="h-11 flex-1" variant="outline" onClick={() => void exit()}>
              Torna ai rapportini
            </Button>
          )}
        </div>
        {failure && canEdit && (
          <Button
            variant="ghost"
            className="h-11 w-full"
            disabled={saving}
            onClick={() => void persist()}
          >
            Riprova salvataggio bozza
          </Button>
        )}
      </footer>
    </div>
  );
}
