import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AlertTriangle, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TimeSlotSelect, PausaSlotSelect } from "@/components/rapportini/time-slot-select";
import { rapportiniKeys } from "@/lib/rapportini.keys";
import { extraKeys } from "@/lib/rapportini-extra.keys";
import {
  correggiRapportino,
  listRapportinoAssignableCantieri,
  listRapportinoAssignableCommesse,
  listRapportinoAssignableFasi,
  previewCorreggiRapportino,
} from "@/lib/rapportini.functions";
import { listAssignableMembers } from "@/lib/organization-members.functions";
import { getRapportinoPersonale } from "@/lib/rapportini-personale.functions";
import { validaRighe, type RigaPersonale } from "@/lib/rapportini-personale";
import { formatMeseCompetenza, type PreviewCorreggiResult } from "@/lib/rapportini-modifiche";
import { eur } from "@/lib/format";

type DraftPersonale = { membro_id: string; ore: string; mansione: string; nota: string };

function trimTime(t: string | null | undefined): string {
  if (!t) return "";
  return t.slice(0, 5);
}

export function ModificaRapportinoDialog({
  rapportino,
  canViewEcon,
  open,
  onOpenChange,
}: {
  rapportino: any;
  canViewEcon: boolean;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const commesseFn = useServerFn(listRapportinoAssignableCommesse);
  const cantieriFn = useServerFn(listRapportinoAssignableCantieri);
  const fasiFn = useServerFn(listRapportinoAssignableFasi);
  const membriFn = useServerFn(listAssignableMembers);
  const personaleFn = useServerFn(getRapportinoPersonale);
  const previewFn = useServerFn(previewCorreggiRapportino);
  const saveFn = useServerFn(correggiRapportino);

  const tomorrowIso = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  }, []);

  const [commessaId, setCommessaId] = useState<string>(rapportino.commessa_id);
  const [cantiereId, setCantiereId] = useState<string | undefined>(rapportino.cantiere_id ?? undefined);
  const [faseId, setFaseId] = useState<string | undefined>(rapportino.fase_id ?? undefined);
  const [dataValue, setDataValue] = useState<string>(String(rapportino.data ?? "").slice(0, 10));
  const [oraInizio, setOraInizio] = useState<string>(trimTime(rapportino.ora_inizio));
  const [oraFine, setOraFine] = useState<string>(trimTime(rapportino.ora_fine));
  const [pausaMin, setPausaMin] = useState<number>(Number(rapportino.pausa_minuti ?? 0));
  const [oreValue, setOreValue] = useState<string>(String(Number(rapportino.ore ?? 0)));
  const [descrizione, setDescrizione] = useState<string>(
    rapportino.descrizione_lavori ?? rapportino.lavorazione ?? "",
  );
  const [noteVal, setNoteVal] = useState<string>(rapportino.note ?? "");
  const [motivo, setMotivo] = useState<string>("");
  const [personale, setPersonale] = useState<DraftPersonale[]>([]);
  const [personaleInit, setPersonaleInit] = useState(false);

  const { data: commesse = [] } = useQuery({
    queryKey: rapportiniKeys.assignable.commesse(),
    queryFn: async () => await commesseFn(),
    enabled: open,
  });
  const { data: cantieri = [] } = useQuery({
    queryKey: rapportiniKeys.assignable.cantieri(commessaId),
    queryFn: async () => (commessaId ? await cantieriFn({ data: { commessa_id: commessaId } }) : []),
    enabled: open && !!commessaId,
  });
  const { data: fasi = [] } = useQuery({
    queryKey: rapportiniKeys.assignable.fasi(commessaId, cantiereId ?? null),
    queryFn: async () =>
      commessaId ? await fasiFn({ data: { commessa_id: commessaId, cantiere_id: cantiereId ?? null } }) : [],
    enabled: open && !!commessaId,
  });
  const { data: membri = [] } = useQuery({
    queryKey: ["organization-members", "assignable"],
    queryFn: async () => await membriFn(),
    enabled: open,
  });
  const { data: righeEsistenti = [], isFetched: righeLoaded } = useQuery({
    queryKey: [...rapportiniKeys.detail(rapportino.id), "personale"],
    queryFn: async () => (await personaleFn({ data: { rapportino_id: rapportino.id } })) as RigaPersonale[],
    enabled: open,
  });

  useEffect(() => {
    if (!open) {
      setPersonaleInit(false);
      return;
    }
    setCommessaId(rapportino.commessa_id);
    setCantiereId(rapportino.cantiere_id ?? undefined);
    setFaseId(rapportino.fase_id ?? undefined);
    setDataValue(String(rapportino.data ?? "").slice(0, 10));
    setOraInizio(trimTime(rapportino.ora_inizio));
    setOraFine(trimTime(rapportino.ora_fine));
    setPausaMin(Number(rapportino.pausa_minuti ?? 0));
    setOreValue(String(Number(rapportino.ore ?? 0)));
    setDescrizione(rapportino.descrizione_lavori ?? rapportino.lavorazione ?? "");
    setNoteVal(rapportino.note ?? "");
    setMotivo("");
  }, [open, rapportino]);

  useEffect(() => {
    if (!open || !righeLoaded || personaleInit) return;
    const attive = (righeEsistenti as any[]).filter(
      (r) => !r.annullato_at && r.stato_contabilizzazione !== "annullato",
    );
    setPersonale(
      attive.map((r) => ({
        membro_id: r.membro_id,
        ore: String(Number(r.ore ?? 0)),
        mansione: r.mansione ?? "",
        nota: r.nota ?? "",
      })),
    );
    setPersonaleInit(true);
  }, [open, righeLoaded, righeEsistenti, personaleInit]);

  const personaleValidForPreview = useMemo(() => {
    const valid = personale
      .filter((p) => p.membro_id && Number(p.ore) > 0 && Number(p.ore) <= 24)
      .map((p) => ({ membro_id: p.membro_id, ore: Number(p.ore) }));
    const seen = new Set<string>();
    return valid.filter((p) => (seen.has(p.membro_id) ? false : (seen.add(p.membro_id), true)));
  }, [personale]);

  const orePersonale = personale.reduce((s, p) => s + (Number(p.ore) || 0), 0);
  const oreEffettive = personale.length > 0 ? orePersonale : Number(oreValue.replace(",", ".") || "0");
  const isDateValid = /^\d{4}-\d{2}-\d{2}$/.test(dataValue) && dataValue <= tomorrowIso;

  const { data: preview } = useQuery({
    queryKey: [
      "rapportino-preview-correggi",
      rapportino.id,
      dataValue,
      personaleValidForPreview,
      personale.length === 0 ? oreEffettive : null,
    ],
    queryFn: async () =>
      (await previewFn({
        data: {
          id: rapportino.id,
          new_data: dataValue,
          righe_personale: personale.length > 0 ? personaleValidForPreview : [],
          ore: personale.length === 0 && oreEffettive > 0 ? oreEffettive : null,
        },
      })) as PreviewCorreggiResult | null,
    enabled: open && canViewEcon && rapportino.stato === "approvato" && isDateValid && personaleInit,
  });

  const membriUsati = new Set(personale.map((p) => p.membro_id));
  const personaleError = personale.length
    ? validaRighe(personale.map((p) => ({ membro_id: p.membro_id, ore: Number(p.ore) })))
    : null;

  const save = useMutation({
    mutationFn: async () =>
      await saveFn({
        data: {
          id: rapportino.id,
          expected_updated_at: rapportino.updated_at,
          commessa_id: commessaId,
          cantiere_id: cantiereId ?? null,
          clear_cantiere: !cantiereId,
          fase_id: faseId ?? null,
          clear_fase: !faseId,
          data: dataValue,
          ora_inizio: oraInizio || null,
          clear_ora_inizio: !oraInizio,
          ora_fine: oraFine || null,
          clear_ora_fine: !oraFine,
          pausa_minuti: pausaMin,
          ore: personale.length > 0 ? orePersonale : oreEffettive,
          descrizione_lavori: descrizione.trim(),
          note: noteVal.trim() || null,
          clear_note: !noteVal.trim(),
          righe_personale: personale.map((p) => ({
            membro_id: p.membro_id,
            ore: Number(p.ore),
            mansione: p.mansione.trim() || null,
            nota: p.nota.trim() || null,
          })),
          motivo: motivo.trim() || null,
        },
      }),
    onSuccess: (res) => {
      toast.success("Rapportino aggiornato");
      if (res.righe_tariffa_mancante > 0 || res.righe_conflitto > 0) {
        toast.warning(
          `${res.righe_tariffa_mancante + res.righe_conflitto} righe personale senza tariffa valida alla nuova data (stato aggiornato).`,
        );
      }
      qc.invalidateQueries({ queryKey: rapportiniKeys.all });
      qc.invalidateQueries({ queryKey: rapportiniKeys.modifiche(rapportino.id) });
      qc.invalidateQueries({ queryKey: ["rapportino", rapportino.id, "costi"] });
      qc.invalidateQueries({ queryKey: extraKeys.riepilogo(rapportino.id) });
      qc.invalidateQueries({ queryKey: ["commesse-board"] });
      qc.invalidateQueries({ queryKey: ["commessa-detail"] });
      qc.invalidateQueries({ queryKey: ["commessa-budget-summary"] });
      qc.invalidateQueries({ queryKey: ["commessa-budget-voci"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      onOpenChange(false);
    },
    onError: (e: any) => toast.error(e.message),
  });

  const hasCostChange =
    !!preview?.visibile &&
    preview.gia_contabilizzato &&
    preview.costo_prima != null &&
    preview.costo_dopo != null &&
    Math.round(Number(preview.costo_prima) * 100) !== Math.round(Number(preview.costo_dopo) * 100);
  const showEconAlert =
    !!preview?.visibile &&
    preview.gia_contabilizzato &&
    (preview.cambio_periodo || hasCostChange || preview.righe_tariffa_mancante > 0 || preview.righe_conflitto > 0);

  const canSubmit =
    isDateValid &&
    descrizione.trim().length > 0 &&
    !personaleError &&
    oreEffettive > 0 &&
    oreEffettive <= (personale.length > 0 ? 240 : 24) &&
    !(oraInizio && oraFine && oraFine < oraInizio) &&
    !save.isPending;

  const commesseList = useMemo(() => {
    const list = [...(commesse as any[])];
    if (rapportino.commessa && !list.some((c) => c.id === rapportino.commessa_id)) {
      list.unshift(rapportino.commessa);
    }
    return list;
  }, [commesse, rapportino]);

  const cantieriList = useMemo(() => {
    const list = [...(cantieri as any[])];
    if (
      commessaId === rapportino.commessa_id &&
      rapportino.cantiere &&
      !list.some((c) => c.id === rapportino.cantiere_id)
    ) {
      list.unshift(rapportino.cantiere);
    }
    return list;
  }, [cantieri, commessaId, rapportino]);

  const fasiList = useMemo(() => {
    const list = [...(fasi as any[])];
    if (
      commessaId === rapportino.commessa_id &&
      rapportino.fase &&
      !list.some((f) => f.id === rapportino.fase_id)
    ) {
      list.unshift(rapportino.fase);
    }
    return list;
  }, [fasi, commessaId, rapportino]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Modifica rapportino</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label>Data *</Label>
              <Input
                type="date"
                max={tomorrowIso}
                value={dataValue}
                onChange={(e) => setDataValue(e.target.value)}
              />
              {!isDateValid && (
                <p className="text-xs text-destructive mt-1">Data non valida o oltre il limite consentito.</p>
              )}
            </div>
            <div className="sm:col-span-2">
              <Label>Commessa *</Label>
              <Select
                value={commessaId}
                onValueChange={(v) => {
                  setCommessaId(v);
                  setCantiereId(undefined);
                  setFaseId(undefined);
                }}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {commesseList.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.codice} — {c.denominazione}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>Cantiere</Label>
              <Select
                value={cantiereId ?? "__none__"}
                onValueChange={(v) => {
                  setCantiereId(v === "__none__" ? undefined : v);
                  setFaseId(undefined);
                }}
              >
                <SelectTrigger><SelectValue placeholder="— Nessuno —" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">— Nessuno —</SelectItem>
                  {cantieriList.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.codice} — {c.nome}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Fase</Label>
              <Select value={faseId ?? "__none__"} onValueChange={(v) => setFaseId(v === "__none__" ? undefined : v)}>
                <SelectTrigger><SelectValue placeholder="— Nessuna —" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">— Nessuna —</SelectItem>
                  {fasiList.map((f) => (
                    <SelectItem key={f.id} value={f.id}>{f.titolo}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-3 grid-cols-3">
            <div>
              <Label>Ora inizio</Label>
              <TimeSlotSelect value={oraInizio} onChange={setOraInizio} ariaLabel="Ora inizio" />
            </div>
            <div>
              <Label>Ora fine</Label>
              <TimeSlotSelect value={oraFine} onChange={setOraFine} ariaLabel="Ora fine" />
            </div>
            <div>
              <Label>Pausa</Label>
              <PausaSlotSelect value={pausaMin} onChange={setPausaMin} />
            </div>
          </div>

          <div className="rounded border p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <Label>Personale e ore</Label>
                <p className="text-xs text-muted-foreground">
                  Totale: {oreEffettive.toFixed(2)} h{personale.length > 0 ? ` · ${personale.length} persone` : ""}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setPersonale((arr) => [...arr, { membro_id: "", ore: "8", mansione: "", nota: "" }])}
              >
                <Plus className="h-4 w-4 mr-1" /> Aggiungi persona
              </Button>
            </div>

            {personale.length === 0 ? (
              <div className="max-w-xs">
                <Label className="text-xs">Ore complessive *</Label>
                <Input
                  type="number"
                  min="0.5"
                  max="24"
                  step="0.5"
                  value={oreValue}
                  onChange={(e) => setOreValue(e.target.value)}
                />
              </div>
            ) : (
              <div className="space-y-2">
                {personale.map((p, i) => (
                  <div key={`${p.membro_id || "new"}-${i}`} className="grid gap-2 sm:grid-cols-12 items-end">
                    <div className="sm:col-span-5">
                      <Label className="text-xs">Persona</Label>
                      <Select
                        value={p.membro_id || undefined}
                        onValueChange={(v) =>
                          setPersonale((arr) => arr.map((x, j) => (j === i ? { ...x, membro_id: v } : x)))
                        }
                      >
                        <SelectTrigger><SelectValue placeholder="Seleziona persona" /></SelectTrigger>
                        <SelectContent>
                          {(membri as any[])
                            .filter((m) => m.id === p.membro_id || !membriUsati.has(m.id))
                            .map((m) => (
                              <SelectItem key={m.id} value={m.id}>
                                {[m.nome, m.cognome].filter(Boolean).join(" ")}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="sm:col-span-2">
                      <Label className="text-xs">Ore</Label>
                      <Input
                        type="number"
                        min="0.5"
                        max="24"
                        step="0.5"
                        value={p.ore}
                        onChange={(e) =>
                          setPersonale((arr) => arr.map((x, j) => (j === i ? { ...x, ore: e.target.value } : x)))
                        }
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <Label className="text-xs">Mansione</Label>
                      <Input
                        value={p.mansione}
                        maxLength={100}
                        placeholder="Facoltativa"
                        onChange={(e) =>
                          setPersonale((arr) => arr.map((x, j) => (j === i ? { ...x, mansione: e.target.value } : x)))
                        }
                      />
                    </div>
                    <div className="sm:col-span-1 flex justify-end">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label="Rimuovi persona"
                        onClick={() => setPersonale((arr) => arr.filter((_, j) => j !== i))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
                {personaleError && <p className="text-xs text-destructive">{personaleError}</p>}
              </div>
            )}
          </div>

          <div>
            <Label>Descrizione lavori *</Label>
            <Textarea value={descrizione} onChange={(e) => setDescrizione(e.target.value)} rows={3} maxLength={2000} />
          </div>

          <div>
            <Label>Note</Label>
            <Textarea value={noteVal} onChange={(e) => setNoteVal(e.target.value)} rows={2} maxLength={4000} />
          </div>

          <div>
            <Label>Motivo della modifica (facoltativo)</Label>
            <Input
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              maxLength={1000}
              placeholder="Es. corretta data di inserimento o ore effettive"
            />
          </div>

          {showEconAlert && preview && (
            <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 space-y-1.5">
              <div className="flex items-center gap-2 font-medium">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                <span>Impatto sui costi contabilizzati</span>
              </div>
              {preview.cambio_periodo && (
                <div>
                  Cambio mese di competenza:{" "}
                  <strong>{formatMeseCompetenza(preview.periodo_prima)}</strong> →{" "}
                  <strong>{formatMeseCompetenza(preview.periodo_dopo)}</strong>. Il budget manodopera di entrambi i
                  mesi verrà ricalcolato.
                </div>
              )}
              {hasCostChange && (
                <div>
                  Costo manodopera: <strong>{eur(preview.costo_prima)}</strong> →{" "}
                  <strong>{eur(preview.costo_dopo)}</strong> (
                  {Number(preview.costo_dopo ?? 0) - Number(preview.costo_prima ?? 0) >= 0 ? "+" : ""}
                  {eur(Number(preview.costo_dopo ?? 0) - Number(preview.costo_prima ?? 0))})
                </div>
              )}
              {(preview.righe_tariffa_mancante > 0 || preview.righe_conflitto > 0) && (
                <div className="text-xs text-amber-900">
                  Attenzione: alla data selezionata{" "}
                  {preview.righe_tariffa_mancante > 0 && `${preview.righe_tariffa_mancante} righe senza tariffa valida`}
                  {preview.righe_tariffa_mancante > 0 && preview.righe_conflitto > 0 && " e "}
                  {preview.righe_conflitto > 0 && `${preview.righe_conflitto} righe con conflitto tariffa`}. Lo stato
                  approvato resterà invariato.
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="mt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Annulla</Button>
          <Button disabled={!canSubmit} onClick={() => save.mutate()}>
            {save.isPending ? "Salvataggio…" : "Salva modifiche"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}