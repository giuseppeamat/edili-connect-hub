import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Plus, Trash2, Pencil, Ban } from "lucide-react";
import { dateIt, eur } from "@/lib/format";
import { useCurrentUser } from "@/hooks/use-current-user";
import { listSoggetti } from "@/lib/subappaltatori.functions";
import { listMateriali } from "@/lib/materiali.functions";
import {
  getRapportinoBolle,
  saveRapportinoBolla,
  annullaRapportinoBolla,
} from "@/lib/bolle.functions";
import type { EsitoEstrazione } from "@/lib/bolle-estrazione.functions";
import { BollaImportDialog } from "@/components/bolle/bolla-import-dialog";
import { BollaFormDialog } from "@/components/bolle/bolla-form-dialog";
import {
  STATO_BOLLA_LABEL,
  totaliBolla,
  totaleRiga,
  validaRigheBolla,
  validaTestataBolla,
  type TipoRigaBolla,
} from "@/lib/rapportini-extra";
import { extraKeys, invalidaCostiExtra } from "@/lib/rapportini-extra.keys";

const NONE = "__none__";

type RigaDraft = {
  materiale_id: string;
  descrizione: string;
  codice_articolo: string;
  quantita: string;
  unita_misura: string;
  prezzo_unitario: string;
  sconto_pct: string;
  iva_pct: string;
  tipo_riga: TipoRigaBolla;
};

const rigaVuota = (tipo: TipoRigaBolla = "normale"): RigaDraft => ({
  materiale_id: NONE,
  descrizione: "",
  codice_articolo: "",
  quantita: "1",
  unita_misura: "",
  prezzo_unitario: "",
  sconto_pct: "0",
  iva_pct: "22",
  tipo_riga: tipo,
});

export function BolleSection({
  rapportinoId,
  readOnlyBolle,
  stato,
  commessaId,
  cantiereId,
}: {
  rapportinoId: string;
  readOnlyBolle?: boolean;
  stato?: string | null;
  commessaId?: string | null;
  cantiereId?: string | null;
}) {


  const qc = useQueryClient();
  const user = useCurrentUser();
  const canSeeEcon = user.has("proprietario", "amministratore", "amministrazione");

  const listFn = useServerFn(getRapportinoBolle);
  const fornFn = useServerFn(listSoggetti);
  const matFn = useServerFn(listMateriali);
  const saveFn = useServerFn(saveRapportinoBolla);
  const annullaFn = useServerFn(annullaRapportinoBolla);

  const { data: bolle = [], isLoading } = useQuery({
    queryKey: extraKeys.bolle(rapportinoId),
    queryFn: async () => (await listFn({ data: { rapportino_id: rapportinoId } })) as any[],
  });
  const { data: fornitori = [] } = useQuery({
    queryKey: extraKeys.fornitori("fornitore"),
    queryFn: async () => (await fornFn({ data: { tipo: "fornitore" as const } })) as any[],
  });
  const { data: materiali = [] } = useQuery({
    queryKey: extraKeys.materiali(),
    queryFn: async () => (await matFn()) as any[],
  });

  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [fornitoreId, setFornitoreId] = useState("");
  const [numero, setNumero] = useState("");
  const [dataBolla, setDataBolla] = useState("");
  const [dataConsegna, setDataConsegna] = useState("");
  const [note, setNote] = useState("");
  const [isReso, setIsReso] = useState(false);
  const [righe, setRighe] = useState<RigaDraft[]>([rigaVuota()]);
  const [annullaTarget, setAnnullaTarget] = useState<any | null>(null);
  const [annullaMotivo, setAnnullaMotivo] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [estrazione, setEstrazione] = useState<{ esito: EsitoEstrazione; file: File } | null>(null);

  const apriNuova = () => {
    setEditId(null);
    setFornitoreId("");
    setNumero("");
    setDataBolla(new Date().toISOString().slice(0, 10));
    setDataConsegna("");
    setNote("");
    setIsReso(false);
    setRighe([rigaVuota()]);
    setOpen(true);
  };

  const apriModifica = (b: any) => {
    const bollaReso = Boolean(b.is_reso);
    setEditId(b.id);
    setFornitoreId(b.fornitore_id ?? "");
    setNumero(b.numero_bolla ?? "");
    setDataBolla(b.data_bolla ?? "");
    setDataConsegna(b.data_consegna ?? "");
    setNote(b.note ?? "");
    setIsReso(bollaReso);
    setRighe(
      (b.righe ?? []).map((r: any) => ({
        materiale_id: r.materiale_id ?? NONE,
        descrizione: r.descrizione ?? "",
        codice_articolo: r.codice_articolo ?? "",
        quantita: String(r.quantita ?? ""),
        unita_misura: r.unita_misura ?? "",
        prezzo_unitario: r.prezzo_unitario != null ? String(r.prezzo_unitario) : "",
        sconto_pct: String(r.sconto_pct ?? 0),
        iva_pct: r.iva_pct != null ? String(r.iva_pct) : "",
        tipo_riga: bollaReso || r.tipo_riga === "reso" ? "reso" : "normale",
      })),
    );
    if (!(b.righe ?? []).length) setRighe([rigaVuota(bollaReso ? "reso" : "normale")]);
    setOpen(true);
  };

  const totali = useMemo(() => totaliBolla(righe, isReso), [righe, isReso]);
  const errore =
    validaTestataBolla({ fornitore_id: fornitoreId, numero_bolla: numero, data_bolla: dataBolla }) ??
    validaRigheBolla(righe);

  const save = useMutation({
    mutationFn: async () =>
      await saveFn({
        data: {
          rapportino_id: rapportinoId,
          bolla: {
            id: editId,
            fornitore_id: fornitoreId,
            numero_bolla: numero.trim(),
            data_bolla: dataBolla,
            data_consegna: dataConsegna || null,
            note: note.trim() || null,
            is_reso: isReso,
          },
          righe: righe.map((r) => ({
            materiale_id: r.materiale_id === NONE ? null : r.materiale_id,
            descrizione: r.descrizione.trim(),
            codice_articolo: r.codice_articolo.trim() || null,
            quantita: Number(r.quantita),
            unita_misura: r.unita_misura.trim() || null,
            prezzo_unitario: canSeeEcon && r.prezzo_unitario !== "" ? Number(r.prezzo_unitario) : null,
            sconto_pct: r.sconto_pct !== "" ? Number(r.sconto_pct) : 0,
            iva_pct: r.iva_pct !== "" ? Number(r.iva_pct) : null,
            tipo_riga: isReso ? "reso" : r.tipo_riga,
          })),
        },
      }),
    onSuccess: () => {
      toast.success(editId ? "Bolla aggiornata" : "Bolla registrata");
      setOpen(false);
      invalidaCostiExtra(qc, rapportinoId);
    },
    onError: (e: any) => toast.error(e.message),
  });

  const annulla = useMutation({
    mutationFn: async () =>
      await annullaFn({ data: { id: annullaTarget.id, motivo: annullaMotivo.trim() } }),
    onSuccess: () => {
      toast.success("Bolla annullata");
      setAnnullaTarget(null);
      setAnnullaMotivo("");
      invalidaCostiExtra(qc, rapportinoId);
    },
    onError: (e: any) => toast.error(e.message),
  });

  const totaleMateriali = (bolle as any[])
    .filter((b) => b.stato !== "annullata")
    .reduce((s, b) => s + Number(b.imponibile ?? 0), 0);

  return (
    <Card className="mt-4">
      <CardContent className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-medium">Bolle e materiali</div>
            <div className="text-xs text-muted-foreground">
              {(bolle as any[]).length} bolle
              {canSeeEcon && (
                <span className={totaleMateriali < 0 ? " text-destructive font-medium" : ""}>
                  {` · ${eur(totaleMateriali)} di materiali`}
                </span>
              )}
            </div>
            {stato === "approvato" && !readOnlyBolle && (
              <div className="mt-1 text-xs text-amber-700 bg-amber-50 dark:bg-amber-950/30 px-2 py-1 rounded">
                Rapportino approvato: puoi registrare nuove bolle, ma i subappalti restano bloccati.
              </div>
            )}
          </div>

          {!readOnlyBolle && (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
                Carica PDF
              </Button>
              <Button size="sm" onClick={apriNuova}>
                <Plus className="h-4 w-4 mr-1" /> Nuova bolla
              </Button>
            </div>
          )}


        </div>

        {isLoading ? (
          <div className="text-sm text-muted-foreground">Caricamento…</div>
        ) : (bolle as any[]).length === 0 ? (
          <div className="text-sm text-muted-foreground">Nessuna bolla registrata in questa giornata.</div>
        ) : (
          <div className="space-y-3">
            {(bolle as any[]).map((b) => {
              const haResi = (b.righe ?? []).some((r: any) => r.tipo_riga === "reso");
              return (
              <div key={b.id} className="rounded-md border p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {b.fornitore_nome ?? "—"} · n. {b.numero_bolla}
                      {b.is_reso ? (
                        <Badge variant="destructive">DDT di reso</Badge>
                      ) : haResi ? (
                        <Badge variant="destructive">Con resi</Badge>
                      ) : null}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {dateIt(b.data_bolla)}
                      {b.data_consegna ? ` · consegna ${dateIt(b.data_consegna)}` : ""}
                      {` · ${(b.righe ?? []).length} righe`}
                      {canSeeEcon && b.imponibile != null && (
                        <span className={Number(b.imponibile) < 0 ? " text-destructive font-medium" : ""}>
                          {` · ${eur(Number(b.imponibile))}`}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">{STATO_BOLLA_LABEL[b.stato] ?? b.stato}</Badge>
                    {!readOnlyBolle && b.stato !== "annullata" && (
                      <>
                        <Button size="icon" variant="ghost" aria-label="Modifica bolla" onClick={() => apriModifica(b)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button size="icon" variant="ghost" aria-label="Annulla bolla" onClick={() => setAnnullaTarget(b)}>
                          <Ban className="h-4 w-4" />
                        </Button>
                      </>
                    )}

                  </div>
                </div>
                <div className="mt-2 space-y-1 text-xs">
                  {(b.righe ?? []).map((r: any) => {
                    const isResoRiga = Boolean(b.is_reso) || r.tipo_riga === "reso";
                    return (
                    <div key={r.id} className="flex justify-between gap-2 border-b py-1 last:border-0">
                      <span className="flex items-center gap-1.5 truncate">
                        {isResoRiga && (
                          <Badge variant="destructive" className="text-[10px] px-1.5 py-0">
                            Reso
                          </Badge>
                        )}
                        {r.descrizione}
                        {r.unita_misura ? ` · ${r.unita_misura}` : ""}
                      </span>
                      <span className="shrink-0 text-muted-foreground">
                        {Number(r.quantita).toFixed(2)}
                        {canSeeEcon && r.totale_riga != null && (
                          <span className={Number(r.totale_riga) < 0 ? " text-destructive font-medium" : ""}>
                            {` · ${eur(Number(r.totale_riga))}`}
                          </span>
                        )}
                      </span>
                    </div>
                    );
                  })}
                </div>
              </div>
              );
            })}
          </div>
        )}
      </CardContent>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editId ? "Modifica bolla" : "Nuova bolla"}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 md:grid-cols-4">
            <div className="md:col-span-2">
              <Label className="text-xs">Fornitore *</Label>
              <Select value={fornitoreId || undefined} onValueChange={setFornitoreId}>
                <SelectTrigger><SelectValue placeholder="Seleziona fornitore" /></SelectTrigger>
                <SelectContent>
                  {(fornitori as any[]).map((f) => (
                    <SelectItem key={f.id} value={f.id}>{f.ragione_sociale}</SelectItem>
                  ))}
                  {(fornitori as any[]).length === 0 && (
                    <SelectItem value={NONE} disabled>Nessun fornitore in anagrafica</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Numero bolla *</Label>
              <Input value={numero} onChange={(e) => setNumero(e.target.value)} maxLength={100} />
            </div>
            <div>
              <Label className="text-xs">Data bolla *</Label>
              <Input type="date" value={dataBolla} onChange={(e) => setDataBolla(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Data consegna</Label>
              <Input type="date" value={dataConsegna} onChange={(e) => setDataConsegna(e.target.value)} />
            </div>
            <div className="md:col-span-3">
              <Label className="text-xs">Note</Label>
              <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
            <div>
              <div className="flex items-center gap-2">
                <Label htmlFor="rap-bolla-reso" className="text-sm font-medium cursor-pointer">
                  DDT di reso
                </Label>
                {isReso && <Badge variant="destructive">Reso</Badge>}
              </div>
              <p className="text-xs text-muted-foreground">
                Segna l'intera bolla come reso: inserisci quantità e prezzi positivi, gli importi
                risulteranno negativi.
              </p>
            </div>
            <Switch
              id="rap-bolla-reso"
              checked={isReso}
              onCheckedChange={(checked) => {
                setIsReso(checked);
                setRighe((arr) =>
                  arr.map((x) => ({ ...x, tipo_riga: checked ? "reso" : "normale" })),
                );
              }}
            />
          </div>

          <div className="mt-2 space-y-2">
            {righe.map((r, i) => {
              const rigaReso = isReso || r.tipo_riga === "reso";
              const totRiga = totaleRiga(r, isReso);
              return (
              <div
                key={i}
                className={`rounded-md border p-2 space-y-2 ${rigaReso ? "border-destructive/50 bg-destructive/5" : ""}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-muted-foreground">Riga {i + 1}</span>
                    {rigaReso && <Badge variant="destructive">Reso</Badge>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Select
                      value={rigaReso ? "reso" : "normale"}
                      disabled={isReso}
                      onValueChange={(v) =>
                        setRighe((arr) =>
                          arr.map((x, j) => (j === i ? { ...x, tipo_riga: v as TipoRigaBolla } : x)),
                        )
                      }
                    >
                      <SelectTrigger className="h-7 w-28 text-xs" aria-label={`Tipo riga ${i + 1}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="normale">Normale</SelectItem>
                        <SelectItem value="reso">Reso</SelectItem>
                      </SelectContent>
                    </Select>
                    <Button
                      size="icon" variant="ghost" aria-label="Rimuovi riga"
                      onClick={() => setRighe((arr) => (arr.length === 1 ? arr : arr.filter((_, j) => j !== i)))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <div className="grid gap-2 md:grid-cols-12 items-end">
                <div className="md:col-span-3">
                  <Label className="text-xs">Materiale</Label>
                  <Select
                    value={r.materiale_id}
                    onValueChange={(v) =>
                      setRighe((arr) =>
                        arr.map((x, j) => {
                          if (j !== i) return x;
                          const m = (materiali as any[]).find((mm) => mm.id === v);
                          return {
                            ...x,
                            materiale_id: v,
                            descrizione: x.descrizione || (m?.nome ?? ""),
                            unita_misura: x.unita_misura || (m?.unita_misura_predefinita ?? ""),
                          };
                        }),
                      )
                    }
                  >
                    <SelectTrigger><SelectValue placeholder="Libero" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Descrizione libera</SelectItem>
                      {(materiali as any[]).map((m) => (
                        <SelectItem key={m.id} value={m.id}>{m.nome}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="md:col-span-3">
                  <Label className="text-xs">Descrizione *</Label>
                  <Input
                    value={r.descrizione}
                    onChange={(e) => setRighe((arr) => arr.map((x, j) => (j === i ? { ...x, descrizione: e.target.value } : x)))}
                  />
                </div>
                <div className="md:col-span-1">
                  <Label className="text-xs">Q.tà *</Label>
                  <Input
                    type="number" min="0" step="0.001" value={r.quantita}
                    onChange={(e) => setRighe((arr) => arr.map((x, j) => (j === i ? { ...x, quantita: e.target.value } : x)))}
                  />
                </div>
                <div className="md:col-span-1">
                  <Label className="text-xs">U.M.</Label>
                  <Input
                    value={r.unita_misura} maxLength={20}
                    onChange={(e) => setRighe((arr) => arr.map((x, j) => (j === i ? { ...x, unita_misura: e.target.value } : x)))}
                  />
                </div>
                {canSeeEcon && (
                  <>
                    <div className="md:col-span-1">
                      <Label className="text-xs">Prezzo</Label>
                      <Input
                        type="number" min="0" step="0.0001" value={r.prezzo_unitario}
                        onChange={(e) => setRighe((arr) => arr.map((x, j) => (j === i ? { ...x, prezzo_unitario: e.target.value } : x)))}
                      />
                    </div>
                    <div className="md:col-span-1">
                      <Label className="text-xs">Sc. %</Label>
                      <Input
                        type="number" min="0" max="100" step="0.1" value={r.sconto_pct}
                        onChange={(e) => setRighe((arr) => arr.map((x, j) => (j === i ? { ...x, sconto_pct: e.target.value } : x)))}
                      />
                    </div>
                    <div className="md:col-span-1">
                      <Label className="text-xs">IVA %</Label>
                      <Input
                        type="number" min="0" max="100" step="0.1" value={r.iva_pct}
                        onChange={(e) => setRighe((arr) => arr.map((x, j) => (j === i ? { ...x, iva_pct: e.target.value } : x)))}
                      />
                    </div>
                    <div
                      className={`md:col-span-1 text-xs ${totRiga != null && totRiga < 0 ? "text-destructive font-medium" : "text-muted-foreground"}`}
                    >
                      {totRiga != null ? eur(totRiga) : "—"}
                    </div>
                  </>
                )}
                </div>
              </div>
              );
            })}
            <Button
              size="sm"
              variant="outline"
              onClick={() => setRighe((a) => [...a, rigaVuota(isReso ? "reso" : "normale")])}
            >
              <Plus className="h-4 w-4 mr-1" /> Aggiungi riga
            </Button>
          </div>

          {canSeeEcon && (
            <div className="mt-3 text-sm">
              Imponibile{" "}
              <strong className={totali.imponibile < 0 ? "text-destructive" : undefined}>
                {eur(totali.imponibile)}
              </strong>{" "}
              · IVA{" "}
              <span className={totali.iva < 0 ? "text-destructive" : undefined}>
                {eur(totali.iva)}
              </span>{" "}
              · Totale{" "}
              <strong className={totali.totale < 0 ? "text-destructive" : undefined}>
                {eur(totali.totale)}
              </strong>
            </div>
          )}

          <DialogFooter>
            {errore && <span className="text-xs text-destructive mr-auto">{errore}</span>}
            <Button variant="outline" onClick={() => setOpen(false)}>Annulla</Button>
            <Button disabled={!!errore || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? "Salvataggio…" : "Salva bolla"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!annullaTarget} onOpenChange={(v) => { if (!v) setAnnullaTarget(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Annulla bolla</DialogTitle></DialogHeader>
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              La bolla resta nello storico ma non concorre più ai costi della commessa.
            </p>
            <Label>Motivazione *</Label>
            <Textarea value={annullaMotivo} onChange={(e) => setAnnullaMotivo(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAnnullaTarget(null)}>Chiudi</Button>
            <Button
              disabled={annullaMotivo.trim().length < 3 || annulla.isPending}
              onClick={() => annulla.mutate()}
            >
              Conferma annullamento
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <BollaImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onEstratto={(payload) => setEstrazione(payload)}
      />
      <BollaFormDialog
        open={!!estrazione}
        onOpenChange={(v) => {
          if (!v) {
            setEstrazione(null);
            invalidaCostiExtra(qc, rapportinoId);
          }
        }}
        canSeeEcon={canSeeEcon}
        estrazione={estrazione}
        preset={{
          rapportino_id: rapportinoId,
          commessa_id: commessaId ?? null,
          cantiere_id: cantiereId ?? null,
        }}
      />
    </Card>
  );
}
