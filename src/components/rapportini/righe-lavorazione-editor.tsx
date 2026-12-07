import { useMemo, useState } from "react";
import { Plus, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LavorazioneSelect } from "@/components/rapportini/lavorazione-select";
import {
  MAX_ORE_PERSONA_GIORNO,
  espandiMultiPersona,
  orePerPersona,
  riepilogoPerLavorazione,
  type Lavorazione,
} from "@/lib/rapportini-lavorazioni";

export type DraftRiga = {
  key: string;
  id?: string | null;
  membro_id: string;
  ore: string;
  lavorazione_id: string | null;
  lavorazione_label?: string | null;
  mansione: string;
  nota: string;
};

let seq = 0;
export const nuovaChiave = () => `n${Date.now().toString(36)}${(seq++).toString(36)}`;

export function draftDaRiga(r: any): DraftRiga {
  return {
    key: r.id ?? nuovaChiave(),
    id: r.id ?? null,
    membro_id: r.membro_id,
    ore: String(Number(r.ore ?? 0)),
    lavorazione_id: r.lavorazione_id ?? null,
    lavorazione_label: r.lavorazione_label ?? null,
    mansione: r.mansione ?? "",
    nota: r.nota ?? "",
  };
}

export function payloadRiga(d: DraftRiga) {
  return {
    id: d.id ?? null,
    membro_id: d.membro_id,
    ore: Number(String(d.ore).replace(",", ".")),
    lavorazione_id: d.lavorazione_id ?? null,
    mansione: d.mansione.trim() || null,
    nota: d.nota.trim() || null,
  };
}

const fmtOre = (n: number) => `${n.toLocaleString("it-IT", { maximumFractionDigits: 2 })} h`;
const nomeDi = (membri: any[], id: string) => {
  const m = membri.find((x) => x.id === id);
  return m ? [m.nome, m.cognome].filter(Boolean).join(" ") : "—";
};

/**
 * Righe "persona – ore – lavorazione": la stessa persona può comparire su più righe.
 * Mostra il totale ore per persona (avviso oltre 24) e il riepilogo ore per lavorazione.
 */
export function RigheLavorazioneEditor({
  righe,
  onChange,
  membri,
  lavorazioni,
  readOnly,
  renderStato,
}: {
  righe: DraftRiga[];
  onChange: (next: DraftRiga[]) => void;
  membri: any[];
  lavorazioni: Lavorazione[];
  readOnly?: boolean;
  renderStato?: (d: DraftRiga) => React.ReactNode;
}) {
  const [multiOpen, setMultiOpen] = useState(false);
  const numeriche = righe.map((d) => ({
    membro_id: d.membro_id,
    ore: Number(String(d.ore).replace(",", ".")) || 0,
    lavorazione_id: d.lavorazione_id,
  }));
  const perPersona = orePerPersona(numeriche);
  const labelFallback = useMemo(
    () => Object.fromEntries(righe.filter((r) => r.lavorazione_id && r.lavorazione_label).map((r) => [r.lavorazione_id!, r.lavorazione_label!])),
    [righe],
  );
  const riepilogo = riepilogoPerLavorazione(numeriche, lavorazioni, labelFallback);
  const update = (key: string, patch: Partial<DraftRiga>) =>
    onChange(righe.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <div className="space-y-3">
      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            className="h-10"
            onClick={() => onChange([...righe, { key: nuovaChiave(), membro_id: "", ore: "8", lavorazione_id: null, mansione: "", nota: "" }])}
          >
            <Plus className="mr-1 h-4 w-4" /> Aggiungi riga
          </Button>
          <Button type="button" size="sm" variant="outline" className="h-10" onClick={() => setMultiOpen(true)}>
            <Users className="mr-1 h-4 w-4" /> Stesse ore a più persone
          </Button>
        </div>
      )}

      {righe.length === 0 ? (
        <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Nessuna riga inserita.</div>
      ) : (
        <div className="space-y-2">
          {righe.map((d) => {
            const oltre = d.membro_id && (perPersona[d.membro_id] ?? 0) > MAX_ORE_PERSONA_GIORNO;
            return (
              <div key={d.key} data-testid="riga-lavorazione" className="grid grid-cols-2 gap-2 border-b pb-2 md:grid-cols-12 md:items-end">
                <div className="col-span-2 md:col-span-3">
                  <Label className="text-xs">Persona</Label>
                  <Select value={d.membro_id || undefined} disabled={readOnly} onValueChange={(v) => update(d.key, { membro_id: v })}>
                    <SelectTrigger aria-label="Persona" className="h-10"><SelectValue placeholder="Seleziona persona" /></SelectTrigger>
                    <SelectContent>
                      {membri.map((m) => (
                        <SelectItem key={m.id} value={m.id}>{[m.nome, m.cognome].filter(Boolean).join(" ")}</SelectItem>
                      ))}
                      {membri.length === 0 && <SelectItem value="__none__" disabled>Nessun membro disponibile</SelectItem>}
                    </SelectContent>
                  </Select>
                </div>
                <div className="col-span-1 md:col-span-1">
                  <Label className="text-xs">Ore</Label>
                  <Input
                    aria-label="Ore"
                    type="number" inputMode="decimal" min="0.5" max="24" step="0.5"
                    className={`h-10 ${oltre ? "border-destructive" : ""}`}
                    value={d.ore} disabled={readOnly}
                    onChange={(e) => update(d.key, { ore: e.target.value })}
                  />
                </div>
                <div className="col-span-2 md:col-span-4 min-w-0">
                  <Label className="text-xs">Lavorazione</Label>
                  <LavorazioneSelect
                    className="h-10"
                    lavorazioni={lavorazioni}
                    value={d.lavorazione_id}
                    fallbackLabel={d.lavorazione_label}
                    disabled={readOnly}
                    onChange={(id) => update(d.key, { lavorazione_id: id, lavorazione_label: null })}
                  />
                </div>
                <div className="col-span-1 md:col-span-2">
                  <Label className="text-xs">Mansione</Label>
                  <Input
                    className="h-10" value={d.mansione} disabled={readOnly} maxLength={100}
                    placeholder={membri.find((m) => m.id === d.membro_id)?.qualifica ?? "es. muratore"}
                    onChange={(e) => update(d.key, { mansione: e.target.value })}
                  />
                </div>
                <div className="col-span-2 flex items-end justify-between gap-2 md:col-span-2">
                  <div className="min-w-0 text-xs">{renderStato?.(d)}</div>
                  {!readOnly && (
                    <Button
                      type="button" size="icon" variant="ghost" className="h-10 w-10 shrink-0"
                      aria-label="Rimuovi riga"
                      onClick={() => onChange(righe.filter((r) => r.key !== d.key))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {righe.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-md border bg-muted/30 p-3" data-testid="totale-ore-persona">
            <div className="mb-1 text-xs font-medium">Ore per persona</div>
            <ul className="space-y-0.5 text-sm">
              {Object.entries(perPersona).map(([id, ore]) => (
                <li key={id} className={`flex justify-between gap-2 ${ore > MAX_ORE_PERSONA_GIORNO ? "text-destructive font-medium" : ""}`}>
                  <span className="truncate">{nomeDi(membri, id)}</span>
                  <span className="shrink-0 tabular-nums">
                    {fmtOre(ore)}{ore > MAX_ORE_PERSONA_GIORNO && " · oltre 24 h"}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-md border bg-muted/30 p-3" data-testid="riepilogo-lavorazioni">
            <div className="mb-1 text-xs font-medium">Ore per lavorazione (giorno)</div>
            <ul className="space-y-0.5 text-sm">
              {riepilogo.map((r) => (
                <li key={r.lavorazione_id ?? "none"} className="flex justify-between gap-2">
                  <span className={`min-w-0 truncate ${r.lavorazione_id ? "" : "text-muted-foreground"}`} title={r.label}>{r.label}</span>
                  <span className="shrink-0 tabular-nums">
                    {fmtOre(r.ore)}{r.ore_previste != null && <span className="text-muted-foreground"> / prev. {fmtOre(r.ore_previste)}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <MultiPersonaDialog
        open={multiOpen}
        onOpenChange={setMultiOpen}
        membri={membri}
        lavorazioni={lavorazioni}
        onConfirm={(nuove) => {
          onChange([
            ...righe,
            ...nuove.map((r) => ({ key: nuovaChiave(), membro_id: r.membro_id, ore: String(r.ore), lavorazione_id: r.lavorazione_id ?? null, mansione: "", nota: "" })),
          ]);
          setMultiOpen(false);
        }}
      />
    </div>
  );
}

function MultiPersonaDialog({
  open, onOpenChange, membri, lavorazioni, onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  membri: any[];
  lavorazioni: Lavorazione[];
  onConfirm: (righe: ReturnType<typeof espandiMultiPersona>) => void;
}) {
  const [lav, setLav] = useState<string | null>(null);
  const [ore, setOre] = useState("2");
  const [sel, setSel] = useState<string[]>([]);
  const oreN = Number(ore.replace(",", "."));
  const reset = () => { setSel([]); setLav(null); setOre("2"); };
  const valido = sel.length > 0 && Number.isFinite(oreN) && oreN > 0 && oreN <= 24;
  return (
    <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (!v) reset(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>Stesse ore a più persone</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div>
            <Label className="text-xs">Lavorazione</Label>
            <LavorazioneSelect className="h-10" lavorazioni={lavorazioni} value={lav} onChange={setLav} />
          </div>
          <div>
            <Label htmlFor="multi-ore" className="text-xs">Ore a testa</Label>
            <Input id="multi-ore" className="h-10" type="number" inputMode="decimal" min="0.5" max="24" step="0.5" value={ore} onChange={(e) => setOre(e.target.value)} />
          </div>
          <div>
            <div className="mb-1 text-xs font-medium">Persone</div>
            <div className="grid max-h-64 gap-1 overflow-y-auto">
              {membri.map((m) => (
                <label key={m.id} className="flex min-h-11 items-center gap-2 rounded px-1 text-sm hover:bg-muted">
                  <Checkbox
                    checked={sel.includes(m.id)}
                    onCheckedChange={(c) => setSel((s) => (c === true ? [...s, m.id] : s.filter((x) => x !== m.id)))}
                  />
                  {[m.nome, m.cognome].filter(Boolean).join(" ")}
                </label>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Annulla</Button>
          <Button disabled={!valido} onClick={() => { onConfirm(espandiMultiPersona(sel, oreN, lav)); reset(); }}>
            Aggiungi {sel.length === 1 ? "1 riga" : sel.length > 1 ? `${sel.length} righe` : "righe"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
