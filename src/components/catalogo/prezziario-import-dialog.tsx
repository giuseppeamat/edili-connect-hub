import { useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AlertTriangle, FileSpreadsheet, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { importPrezziario, prezziarioKeys } from "@/lib/prezziario.functions";
import { CAMPI_PREZZO, confrontaPrezziario, formatPrezzo, type VocePrezziario } from "@/lib/prezziario";
import {
  analizzaPrezziario, CAMPI_IMPORT, datiDaImportare, foglioMigliore, leggiFilePrezziario, MAX_VOCI_IMPORT,
  type CampoImport, type FoglioPrezziario, type MappaColonne,
} from "@/lib/prezziario-import";

const NESSUNA = "__nessuna__";
const lettera = (i: number) => {
  let s = ""; let n = i;
  do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return s;
};
const ETICHETTE_CAMPO: Record<string, string> = {
  codice: "Codice", capitolo: "Capitolo", descrizione: "Descrizione", unita_misura: "U.M.",
  ...Object.fromEntries(CAMPI_PREZZO.map((c) => [c.campo, c.etichetta])),
};

function Numero({ n, testo, tono }: { n: number; testo: string; tono?: "avviso" | "ok" }) {
  return (
    <div className="rounded-md border p-2">
      <div className={`text-lg font-semibold tabular-nums ${tono === "avviso" && n > 0 ? "text-destructive" : ""}`}>
        {n.toLocaleString("it-IT")}
      </div>
      <div className="text-xs leading-tight text-muted-foreground">{testo}</div>
    </div>
  );
}

export function PrezziarioImportDialog({ attuali, revisione, open, onOpenChange }: {
  /** Voci attive del prezziario, con i prezzi: servono al confronto per codice. */
  attuali: VocePrezziario[];
  revisione: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const importFn = useServerFn(importPrezziario);
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [fogli, setFogli] = useState<FoglioPrezziario[]>([]);
  const [foglio, setFoglio] = useState(0);
  const [rigaManuale, setRigaManuale] = useState<number | undefined>(undefined);
  const [colonneManuali, setColonneManuali] = useState<MappaColonne>({});
  const [archivia, setArchivia] = useState(false);
  const [lettura, setLettura] = useState(false);
  const [limiteVoci, setLimiteVoci] = useState(30);

  const reset = () => {
    setFileName(""); setFogli([]); setFoglio(0); setRigaManuale(undefined); setColonneManuali({}); setArchivia(false); setLimiteVoci(30);
    if (input.current) input.current.value = "";
  };

  const righe = fogli[foglio]?.righe ?? null;
  const analisi = useMemo(
    () => (righe ? analizzaPrezziario(righe, {
      ...(rigaManuale !== undefined ? { rigaIntestazioni: rigaManuale } : {}), colonne: colonneManuali,
    }) : null),
    [righe, rigaManuale, colonneManuali],
  );
  const confronto = useMemo(
    () => (analisi?.pronta ? confrontaPrezziario(attuali.filter((v) => !v.archived_at), analisi.voci) : null),
    [analisi, attuali],
  );

  const carica = async (file: File | undefined) => {
    if (!file) return;
    setLettura(true);
    try {
      const letti = await leggiFilePrezziario(file);
      setFogli(letti); setFoglio(foglioMigliore(letti)); setFileName(file.name);
      setRigaManuale(undefined); setColonneManuali({}); setArchivia(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Impossibile leggere il file");
      reset();
    } finally { setLettura(false); }
  };

  const conferma = useMutation({
    mutationFn: async () => {
      if (!analisi || !confronto) throw new Error("Carica prima un file");
      return await importFn({
        data: {
          voci: datiDaImportare(analisi.voci),
          archivia_assenti: archivia,
          atteso: { nuove: confronto.nuove.length, modificate: confronto.modificate.length, assenti: confronto.assenti.length, revisione },
        },
      });
    },
    onSuccess: (r) => {
      toast.success(
        `Prezziario importato: ${r.nuove} nuove, ${r.modificate} modificate, ${r.invariate} invariate` +
          (r.archiviate > 0 ? `, ${r.archiviate} archiviate` : ""),
      );
      qc.invalidateQueries({ queryKey: prezziarioKeys.all });
      reset();
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const intestazioni = analisi?.intestazioni ?? [];
  const larghezza = Math.max(intestazioni.length, ...(righe ?? []).slice(0, 60).map((r) => r.length), 0);
  const scegliColonna = (campo: CampoImport, v: string) =>
    setColonneManuali((prev) => ({ ...prev, [campo]: v === NESSUNA ? -1 : Number(v) }));

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}>
      <DialogContent className="flex max-h-[92dvh] max-w-3xl flex-col gap-0 p-0">
        <DialogHeader className="shrink-0 border-b p-4 pr-12 text-left">
          <DialogTitle>Importa prezziario da Excel</DialogTitle>
          <DialogDescription>
            Controlla l'anteprima prima di confermare. Il confronto con il prezziario attuale è per codice;
            i preventivi già fatti non cambiano.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <div>
            <input ref={input} type="file" className="sr-only" id="prz-file" aria-label="File Excel del prezziario"
              accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
              onChange={(e) => void carica(e.target.files?.[0])} />
            <Button type="button" variant="outline" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left"
              disabled={lettura} onClick={() => input.current?.click()}>
              {fileName ? <FileSpreadsheet className="mr-2 h-4 w-4 shrink-0" /> : <Upload className="mr-2 h-4 w-4 shrink-0" />}
              <span className="min-w-0 break-words">
                {lettura ? "Lettura del file…" : fileName || "Seleziona il file Excel (.xlsx, .xls)"}
              </span>
            </Button>
          </div>

          {analisi && righe && (
            <>
              {fogli.length > 1 && (
                <div className="space-y-1.5">
                  <Label>Foglio</Label>
                  <Select value={String(foglio)} onValueChange={(v) => { setFoglio(Number(v)); setRigaManuale(undefined); setColonneManuali({}); }}>
                    <SelectTrigger aria-label="Foglio"><SelectValue /></SelectTrigger>
                    <SelectContent>{fogli.map((f, i) => <SelectItem key={f.nome} value={String(i)}>{f.nome}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              )}

              <section className="space-y-2 rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">Colonne</h3>
                  <span className="text-xs text-muted-foreground">
                    {analisi.rigaIntestazioni === null
                      ? "Riga delle intestazioni non riconosciuta"
                      : `Intestazioni alla riga ${analisi.rigaIntestazioni + 1}`}
                  </span>
                </div>
                {(analisi.rigaIntestazioni === null || rigaManuale !== undefined) && (
                  <div className="space-y-1.5">
                    <Label>Riga delle intestazioni</Label>
                    <Select value={rigaManuale === undefined ? "" : String(rigaManuale)} onValueChange={(v) => { setRigaManuale(Number(v)); setColonneManuali({}); }}>
                      <SelectTrigger aria-label="Riga delle intestazioni"><SelectValue placeholder="Scegli la riga con i nomi delle colonne" /></SelectTrigger>
                      <SelectContent>
                        {righe.slice(0, 40).map((r, i) => {
                          const t = r.filter((c) => c !== null && c !== "").map(String).join(" · ");
                          return t ? <SelectItem key={i} value={String(i)}>{`Riga ${i + 1}: ${t.slice(0, 70)}`}</SelectItem> : null;
                        })}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {analisi.rigaIntestazioni !== null && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {CAMPI_IMPORT.map((c) => {
                      const scelta = analisi.colonne[c.campo];
                      return (
                        <div key={c.campo} className="space-y-1">
                          <Label className="text-xs">
                            {c.etichetta}{c.obbligatorio ? " *" : ""}
                            {scelta === undefined && <span className="ml-1 text-destructive">— da scegliere</span>}
                          </Label>
                          <Select value={scelta === undefined ? NESSUNA : String(scelta)} onValueChange={(v) => scegliColonna(c.campo, v)}>
                            <SelectTrigger aria-label={`Colonna ${c.etichetta}`} className="min-h-10"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NESSUNA}>Nessuna colonna</SelectItem>
                              {Array.from({ length: larghezza }, (_, i) => (
                                <SelectItem key={i} value={String(i)}>
                                  {`${lettera(i)} — ${(intestazioni[i] || "senza nome").slice(0, 50)}`}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      );
                    })}
                  </div>
                )}
                {(analisi.colonne.codice === undefined || analisi.colonne.descrizione === undefined) && analisi.rigaIntestazioni !== null && (
                  <p className="text-sm text-destructive">Scegli almeno le colonne Codice e Descrizione per vedere l'anteprima.</p>
                )}
              </section>

              {analisi.voci.length > MAX_VOCI_IMPORT && (
                <p className="text-sm text-destructive">Il file contiene più di {MAX_VOCI_IMPORT.toLocaleString("it-IT")} voci: dividilo in più file.</p>
              )}

              {analisi.pronta && confronto && (
                <>
                  <section className="space-y-2" aria-label="Anteprima del file">
                    <h3 className="text-sm font-medium">Nel file</h3>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <Numero n={analisi.voci.length} testo="voci" />
                      <Numero n={analisi.capitoli.length} testo="capitoli" />
                      <Numero n={analisi.senzaUm} testo="senza unità di misura" tono="avviso" />
                      <Numero n={analisi.umNd} testo={'con unità "n.d."'} tono="avviso" />
                      <Numero n={analisi.codiciDoppi.length} testo="codici doppi" tono="avviso" />
                      <Numero n={analisi.vociConPrezziMancanti} testo="voci con prezzi mancanti" tono="avviso" />
                      <Numero n={analisi.senzaCodice} testo="voci senza codice" tono="avviso" />
                      <Numero n={analisi.scartate.length} testo="righe non importabili" tono="avviso" />
                    </div>
                    <ul className="divide-y rounded-md border text-sm">
                      {analisi.capitoli.map((c, i) => (
                        <li key={`${c.titolo}-${i}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 px-3 py-1.5">
                          <span className="break-words">{c.titolo}</span>
                          <span className="tabular-nums text-muted-foreground">{c.voci} voci</span>
                        </li>
                      ))}
                      {analisi.senzaCapitolo > 0 && (
                        <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 px-3 py-1.5">
                          <span>Senza capitolo</span>
                          <span className="tabular-nums text-muted-foreground">{analisi.senzaCapitolo} voci</span>
                        </li>
                      )}
                    </ul>
                    {(analisi.senzaUm + analisi.umNd > 0) && (
                      <p className="text-sm text-muted-foreground">
                        Le {analisi.senzaUm + analisi.umNd} voci senza unità di misura vengono importate lo stesso, segnalate{" "}
                        <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">Da completare</Badge>.
                      </p>
                    )}
                    {analisi.colonneMancanti.filter((c) => c.startsWith("prezzo_") || c === "unita_misura").length > 0 && (
                      <p className="flex items-start gap-2 text-sm text-amber-700 dark:text-amber-400">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>Colonne non scelte: {analisi.colonneMancanti.map((c) => ETICHETTE_CAMPO[c]).join(", ")}. Questi valori resteranno vuoti.</span>
                      </p>
                    )}
                    {analisi.codiciDoppi.length > 0 && (
                      <details className="rounded-md border px-3 py-2 text-sm">
                        <summary className="cursor-pointer">Codici doppi ({analisi.codiciDoppi.length}): vengono importati tutti</summary>
                        <ul className="mt-2 space-y-1 text-muted-foreground">
                          {analisi.codiciDoppi.slice(0, 100).map((d) => (
                            <li key={d.codice}><span className="font-mono">{d.codice}</span> — righe {d.righe.join(", ")}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {(analisi.scartate.length > 0 || analisi.vociConPrezziNonValidi > 0) && <p className="text-sm text-destructive">Correggi nel file le righe non importabili o i prezzi non validi, poi ricaricalo: non verrà salvata nessuna voce finché ci sono errori.</p>}
                    {analisi.scartate.length > 0 && (
                      <details className="rounded-md border border-destructive/40 px-3 py-2 text-sm">
                        <summary className="cursor-pointer text-destructive">Righe non importabili ({analisi.scartate.length})</summary>
                        <ul className="mt-2 space-y-1 text-muted-foreground">
                          {analisi.scartate.slice(0, 100).map((s) => <li key={s.riga}>Riga {s.riga}: {s.motivo}</li>)}
                        </ul>
                      </details>
                    )}
                  </section>

                  <details className="rounded-md border px-3 py-2 text-sm">
                    <summary className="cursor-pointer">Vedi le voci del file ({analisi.voci.length})</summary>
                    <ul className="mt-2 divide-y">
                      {analisi.voci.slice(0, limiteVoci).map((v) => (
                        <li key={v.riga} className="space-y-1 py-2">
                          <div className="flex flex-wrap justify-between gap-2"><span className="font-mono text-xs">{v.codice || "(senza codice)"}</span><span className="text-xs text-muted-foreground">Riga {v.riga} · {v.unita_misura ?? "U.M. da completare"}</span></div>
                          <p className="text-xs text-muted-foreground">{v.capitolo}</p>
                          <details><summary className="cursor-pointer break-words text-xs">{v.descrizione.slice(0, 150)}{v.descrizione.length > 150 ? "…" : ""}</summary><p className="mt-1 whitespace-pre-line break-words text-sm">{v.descrizione}</p></details>
                          <dl className="grid grid-cols-2 gap-1 text-xs sm:grid-cols-4">{CAMPI_PREZZO.map((c) => <div key={c.campo}><dt className="text-muted-foreground">{c.etichetta}</dt><dd className="tabular-nums">{formatPrezzo(v[c.campo])}</dd></div>)}</dl>
                          {v.daCompletare && <Badge variant="outline">Da completare</Badge>}
                        </li>
                      ))}
                    </ul>
                    {analisi.voci.length > limiteVoci && <Button variant="outline" className="mt-2" onClick={() => setLimiteVoci((n) => n + 30)}>Mostra altre voci del file</Button>}
                  </details>
                  <section className="space-y-2" aria-label="Confronto con il prezziario attuale">
                    <h3 className="text-sm font-medium">Rispetto al prezziario attuale</h3>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <Numero n={confronto.nuove.length} testo="voci nuove" />
                      <Numero n={confronto.modificate.length} testo="voci modificate" />
                      <Numero n={confronto.invariate} testo="voci invariate" />
                      <Numero n={confronto.assenti.length} testo="non più presenti" tono="avviso" />
                    </div>
                    {confronto.modificate.length > 0 && (
                      <details className="rounded-md border px-3 py-2 text-sm" open={confronto.modificate.length <= 8}>
                        <summary className="cursor-pointer">Voci modificate ({confronto.modificate.length})</summary>
                        <ul className="mt-2 divide-y">
                          {confronto.modificate.slice(0, 200).map((m, i) => (
                            <li key={`${m.nuova.riga}-${i}`} className="space-y-0.5 py-1.5">
                              <div className="font-mono text-xs">{m.nuova.codice || "(senza codice)"}</div>
                              {m.campi.map((c) => (
                                <div key={c} className="text-xs text-muted-foreground">
                                  {ETICHETTE_CAMPO[c]}:{" "}
                                  {c.startsWith("prezzo_") ? (
                                    <span className="tabular-nums text-foreground">
                                      {formatPrezzo(m.attuale[c] as number | null)} → {formatPrezzo(m.nuova[c] as number | null)}
                                    </span>
                                  ) : c === "descrizione" ? (
                                    <span className="text-foreground">testo aggiornato</span>
                                  ) : (
                                    <span className="break-words text-foreground">{String(m.attuale[c] ?? "—")} → {String(m.nuova[c] ?? "—")}</span>
                                  )}
                                </div>
                              ))}
                            </li>
                          ))}
                        </ul>
                        {confronto.modificate.length > 200 && <p className="mt-2 text-xs text-muted-foreground">Mostrate le prime 200.</p>}
                      </details>
                    )}
                    {confronto.nuove.length > 0 && attuali.length > 0 && (
                      <details className="rounded-md border px-3 py-2 text-sm">
                        <summary className="cursor-pointer">Voci nuove ({confronto.nuove.length})</summary>
                        <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                          {confronto.nuove.slice(0, 200).map((v) => (
                            <li key={v.riga}><span className="font-mono text-foreground">{v.codice || "(senza codice)"}</span> — {v.descrizione.slice(0, 90)}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {confronto.assenti.length > 0 && (
                      <div className="space-y-2 rounded-md border border-amber-500/40 p-3 text-sm">
                        <details>
                          <summary className="cursor-pointer">Voci del prezziario che nel file non ci sono più ({confronto.assenti.length})</summary>
                          <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                            {confronto.assenti.slice(0, 200).map((v) => (
                              <li key={v.id}><span className="font-mono text-foreground">{v.codice || "(senza codice)"}</span> — {v.descrizione.slice(0, 90)}</li>
                            ))}
                          </ul>
                        </details>
                        <div className="flex min-h-11 items-center gap-2">
                          <Checkbox id="prz-archivia" checked={archivia} onCheckedChange={(c) => setArchivia(c === true)} />
                          <Label htmlFor="prz-archivia" className="cursor-pointer font-normal">
                            Archivia le {confronto.assenti.length} voci non più presenti
                          </Label>
                        </div>
                        {!archivia && <p className="text-xs text-muted-foreground">Senza questa conferma restano nel prezziario così come sono.</p>}
                      </div>
                    )}
                  </section>
                </>
              )}
            </>
          )}
        </div>

        <DialogFooter className="shrink-0 border-t p-4">
          <Button type="button" variant="outline" onClick={() => { reset(); onOpenChange(false); }}>Annulla</Button>
          <Button type="button" disabled={!analisi?.pronta || analisi.scartate.length > 0 || analisi.vociConPrezziNonValidi > 0 || !confronto || conferma.isPending} onClick={() => conferma.mutate()}>
            {conferma.isPending ? "Importazione…" : analisi?.pronta ? `Conferma importazione (${analisi.voci.length} voci)` : "Conferma importazione"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
