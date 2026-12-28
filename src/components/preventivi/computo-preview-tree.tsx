import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertTriangle, Check, ChevronDown, ChevronRight, Plus, Sparkles } from "lucide-react";
import { normalizeCatalogoText, type CatalogoMacrovoce } from "@/lib/catalogo";
import type {
  ComputoConfidence,
  ComputoParsedFase,
  ComputoParsedVoce,
  ComputoVoceIssue,
} from "@/lib/computo-parser";
import { eur } from "@/lib/format";

const ISSUE_LABELS: Record<ComputoVoceIssue, { label: string; severity: "error" | "warn" }> = {
  quantita_non_numerica: { label: "Q.tà non numerica", severity: "error" },
  prezzo_non_numerico: { label: "Prezzo non numerico", severity: "error" },
  quantita_mancante: { label: "Q.tà mancante", severity: "warn" },
  prezzo_mancante: { label: "Prezzo vuoto", severity: "warn" },
  um_mancante: { label: "U.M. mancante", severity: "warn" },
  importo_discordante: { label: "Importo diverso dal file", severity: "warn" },
  ai_da_verificare: { label: "AI da verificare", severity: "error" },
};

export function voceNeedsReview(v: ComputoParsedVoce): boolean {
  if (v.confidence === "media" || v.confidence === "bassa") return true;
  return v.issues.some(
    (i) =>
      i === "quantita_non_numerica" ||
      i === "prezzo_non_numerico" ||
      i === "quantita_mancante" ||
      i === "um_mancante" ||
      i === "ai_da_verificare" ||
      i === "importo_discordante",
  );
}

export type FaseAiSuggestion = {
  macrovoceId: string;
  motivazione: string | null;
};

type Props = {
  fasi: ComputoParsedFase[];
  macrovociCatalogo: CatalogoMacrovoce[];
  faseMacroMap: Record<number, string | null>;
  voceMacroOverrides: Record<string, string | null>;
  excludedKeys: Set<string>;
  rememberPhaseMap: Record<number, boolean>;
  onlyNeedsReview?: boolean;
  aiSuggestions?: Record<number, FaseAiSuggestion>;
  onFaseMacroChange: (faseIndex: number, macroId: string | null) => void;
  onVoceMacroChange: (voceKey: string, macroId: string | null | undefined) => void;
  onToggleVoce: (voceKey: string) => void;
  onToggleFase: (fase: ComputoParsedFase, include: boolean) => void;
  onToggleRemember: (faseIndex: number, checked: boolean) => void;
  onCreateMacrovoce: (descrizione: string, faseIndex: number) => Promise<void>;
  creatingMacro: boolean;
};

export function ComputoPreviewTree({
  fasi,
  macrovociCatalogo,
  faseMacroMap,
  voceMacroOverrides,
  excludedKeys,
  rememberPhaseMap,
  onlyNeedsReview = false,
  aiSuggestions = {},
  onFaseMacroChange,
  onVoceMacroChange,
  onToggleVoce,
  onToggleFase,
  onToggleRemember,
  onCreateMacrovoce,
  creatingMacro,
}: Props) {
  const [collapsedFasi, setCollapsedFasi] = useState<Record<number, boolean>>({});
  const [expandedDesc, setExpandedDesc] = useState<Record<string, boolean>>({});
  const [expandedDettagli, setExpandedDettagli] = useState<Record<string, boolean>>({});
  const [creatingForFase, setCreatingForFase] = useState<number | null>(null);
  const [newMacroName, setNewMacroName] = useState("");

  const activeMacrovoci = macrovociCatalogo.filter((m) => !m.archived_at);

  const canRememberAssociation = (fase: ComputoParsedFase, macroId: string | null): boolean => {
    if (!macroId) return false;
    const macro = activeMacrovoci.find((m) => m.id === macroId);
    if (!macro) return false;
    const target = normalizeCatalogoText(fase.titoloPulito);
    if (!target) return false;
    if (normalizeCatalogoText(macro.descrizione) === target) return false;
    if ((macro.sinonimi ?? []).some((s) => normalizeCatalogoText(s) === target)) return false;
    return true;
  };

  const handleCreateMacro = async (faseIndex: number) => {
    const name = newMacroName.trim();
    if (!name) return;
    await onCreateMacrovoce(name, faseIndex);
    setCreatingForFase(null);
    setNewMacroName("");
  };

  return (
    <div className="space-y-3">
      {fasi.map((fase) => {
        const visibleVoci = onlyNeedsReview
          ? fase.voci.filter(voceNeedsReview)
          : fase.voci;
        if (onlyNeedsReview && visibleVoci.length === 0) return null;

        const collapsed = !!collapsedFasi[fase.index];
        const includedCount = fase.voci.filter((v) => !excludedKeys.has(v.key)).length;
        const allIncluded = includedCount === fase.voci.length && fase.voci.length > 0;
        const assignedMacroId = faseMacroMap[fase.index] ?? null;
        const suggestion = !assignedMacroId ? aiSuggestions[fase.index] : undefined;
        const suggestedMacro = suggestion
          ? activeMacrovoci.find((m) => m.id === suggestion.macrovoceId) ?? null
          : null;
        const showRemember = canRememberAssociation(fase, assignedMacroId);
        const includedTotal = fase.voci
          .filter((v) => !excludedKeys.has(v.key))
          .reduce((acc, v) => acc + v.importoCalcolato, 0);

        return (
          <div key={fase.index} className="rounded-lg border bg-card">
            <div className="p-3 bg-muted/30 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={allIncluded}
                    onChange={(e) => onToggleFase(fase, e.target.checked)}
                    aria-label={`Seleziona tutte le voci di ${fase.titoloOriginale}`}
                  />
                  <button
                    type="button"
                    onClick={() => setCollapsedFasi((s) => ({ ...s, [fase.index]: !collapsed }))}
                    className="flex items-center gap-1.5 text-left font-medium text-sm min-w-0"
                  >
                    {collapsed ? <ChevronRight className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
                    <span className="truncate">{fase.titoloOriginale}</span>
                  </button>
                  <Badge variant="outline" className="text-xs shrink-0">
                    {includedCount}/{fase.voci.length} voci
                  </Badge>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-medium">Totale: {eur(includedTotal)}</span>
                  {fase.totaleFile !== null && !fase.totaleCoerente && (
                    <Badge variant="destructive" className="text-xs">
                      <AlertTriangle className="h-3 w-3 mr-1" />
                      File: {eur(fase.totaleFile)}
                    </Badge>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pl-6">
                <span className="text-xs text-muted-foreground">Macrovoce catalogo:</span>
                <Select
                  value={assignedMacroId ?? "__unassigned__"}
                  onValueChange={(v) => onFaseMacroChange(fase.index, v === "__unassigned__" ? null : v)}
                >
                  <SelectTrigger className="h-7 w-[240px] max-w-full text-xs">
                    <SelectValue placeholder="Da assegnare" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__unassigned__">— Da assegnare (mantieni titolo fase) —</SelectItem>
                    {activeMacrovoci.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.codice ? `${m.codice} — ` : ""}{m.descrizione}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {!assignedMacroId && (
                  <Badge variant="outline" className="text-xs bg-warning/20 text-warning-foreground border-warning/50">
                    Da assegnare
                  </Badge>
                )}

                {suggestedMacro && (
                  <div className="flex items-center gap-1.5 rounded border border-primary/30 bg-primary/5 px-2 py-0.5 text-xs">
                    <Sparkles className="h-3 w-3 text-primary shrink-0" />
                    <span>
                      Suggerito: <strong>{suggestedMacro.descrizione}</strong>
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="h-5 px-1.5 text-[11px]"
                      onClick={() => onFaseMacroChange(fase.index, suggestedMacro.id)}
                    >
                      <Check className="h-3 w-3 mr-0.5" />
                      Conferma
                    </Button>
                  </div>
                )}

                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 text-xs px-2"
                  onClick={() => {
                    setCreatingForFase(creatingForFase === fase.index ? null : fase.index);
                    setNewMacroName(fase.titoloPulito);
                  }}
                >
                  <Plus className="h-3 w-3 mr-1" />
                  Nuova macrovoce
                </Button>

                {showRemember && (
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!rememberPhaseMap[fase.index]}
                      onChange={(e) => onToggleRemember(fase.index, e.target.checked)}
                    />
                    Ricorda questa associazione
                  </label>
                )}
              </div>

              {creatingForFase === fase.index && (
                <div className="flex flex-wrap items-center gap-2 pl-6 pt-1">
                  <Input
                    value={newMacroName}
                    onChange={(e) => setNewMacroName(e.target.value)}
                    placeholder="Nome nuova macrovoce nel catalogo"
                    className="h-7 text-xs flex-1 min-w-[200px]"
                    maxLength={200}
                  />
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 text-xs"
                    disabled={!newMacroName.trim() || creatingMacro}
                    onClick={() => void handleCreateMacro(fase.index)}
                  >
                    Crea nel catalogo
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    onClick={() => setCreatingForFase(null)}
                  >
                    Annulla
                  </Button>
                </div>
              )}
            </div>

            {!collapsed && (
              <div className="divide-y">
                {visibleVoci.map((voce) => (
                  <VocePreviewItem
                    key={voce.key}
                    voce={voce}
                    included={!excludedKeys.has(voce.key)}
                    phaseMacroId={assignedMacroId}
                    overrideMacroId={voceMacroOverrides[voce.key]}
                    activeMacrovoci={activeMacrovoci}
                    descExpanded={!!expandedDesc[voce.key]}
                    dettagliExpanded={expandedDettagli[voce.key] ?? voce.dettagli.length > 0}
                    onToggleInclude={() => onToggleVoce(voce.key)}
                    onToggleDesc={() =>
                      setExpandedDesc((s) => ({ ...s, [voce.key]: !s[voce.key] }))
                    }
                    onToggleDettagli={() =>
                      setExpandedDettagli((s) => ({
                        ...s,
                        [voce.key]: !(s[voce.key] ?? voce.dettagli.length > 0),
                      }))
                    }
                    onMacroOverride={(val) => onVoceMacroChange(voce.key, val)}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
      {onlyNeedsReview && fasi.every((f) => f.voci.filter(voceNeedsReview).length === 0) && (
        <div className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          Nessuna voce richiede verifiche particolari.
        </div>
      )}
    </div>
  );
}

function VocePreviewItem({
  voce,
  included,
  phaseMacroId,
  overrideMacroId,
  activeMacrovoci,
  descExpanded,
  dettagliExpanded,
  onToggleInclude,
  onToggleDesc,
  onToggleDettagli,
  onMacroOverride,
}: {
  voce: ComputoParsedVoce;
  included: boolean;
  phaseMacroId: string | null;
  overrideMacroId: string | null | undefined;
  activeMacrovoci: CatalogoMacrovoce[];
  descExpanded: boolean;
  dettagliExpanded: boolean;
  onToggleInclude: () => void;
  onToggleDesc: () => void;
  onToggleDettagli: () => void;
  onMacroOverride: (val: string | null | undefined) => void;
}) {
  const hasLongDesc = voce.descrizione.length > voce.titoloBreve.length + 5;
  const hasBlockingError = voce.issues.some((i) => ISSUE_LABELS[i].severity === "error");
  const effectiveMacroValue =
    overrideMacroId === undefined ? "__inherit__" : overrideMacroId ?? "__unassigned__";

  return (
    <div className={`px-3 py-2 text-xs space-y-1.5 ${!included ? "opacity-50 bg-muted/20" : hasBlockingError ? "bg-destructive/5" : ""}`}>
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0 flex-1">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={included}
            onChange={onToggleInclude}
            aria-label={`Includi voce ${voce.codice ?? voce.titoloBreve}`}
          />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {voce.codice && (
                <Badge variant="outline" className="font-mono text-[11px] px-1.5 py-0">
                  {voce.codice}
                </Badge>
              )}
              {voce.pageNumber != null && (
                <Badge variant="secondary" className="text-[10px] px-1.5 py-0 font-normal">
                  pag. {voce.pageNumber}
                </Badge>
              )}
              <ConfidenceBadge confidence={voce.confidence} source={voce.source} />
              {voce.statoPrezzo && <Badge variant="outline">{voce.statoPrezzo === "da_quotare" ? "Da quotare" : "Compreso"}</Badge>}
              <span className="font-medium text-foreground">{voce.titoloBreve}</span>
              {voce.issues.map((issue) => {
                const meta = ISSUE_LABELS[issue];
                return (
                  <Badge
                    key={issue}
                    variant={meta.severity === "error" ? "destructive" : "outline"}
                    className={
                      meta.severity === "warn"
                        ? "text-[10px] px-1.5 py-0 bg-warning/20 text-warning-foreground border-warning/50"
                        : "text-[10px] px-1.5 py-0"
                    }
                  >
                    {meta.label}
                  </Badge>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
              {hasLongDesc && (
                <button type="button" onClick={onToggleDesc} className="underline hover:text-foreground">
                  {descExpanded ? "Nascondi testo completo" : "Mostra descrizione completa"}
                </button>
              )}
              {voce.dettagli.length > 0 && (
                <button type="button" onClick={onToggleDettagli} className="underline hover:text-foreground">
                  {dettagliExpanded
                    ? `Nascondi ${voce.dettagli.length} righe dettaglio`
                    : `Mostra ${voce.dettagli.length} righe dettaglio`}
                </button>
              )}
              <Select
                value={effectiveMacroValue}
                onValueChange={(v) => {
                  if (v === "__inherit__") onMacroOverride(undefined);
                  else if (v === "__unassigned__") onMacroOverride(null);
                  else onMacroOverride(v);
                }}
              >
                <SelectTrigger className="h-6 w-[195px] text-[11px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__inherit__">
                    Come fase ({phaseMacroId ? activeMacrovoci.find((m) => m.id === phaseMacroId)?.descrizione ?? "—" : "da assegnare"})
                  </SelectItem>
                  <SelectItem value="__unassigned__">— Nessuna macrovoce —</SelectItem>
                  {activeMacrovoci.map((m) => (
                    <SelectItem key={m.id} value={m.id}>{m.descrizione}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {descExpanded && (
              <p className="whitespace-pre-line text-[11px] text-muted-foreground bg-muted/40 rounded p-2">
                {voce.descrizione}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 pl-6 sm:pl-0 shrink-0 tabular-nums text-right">
          <div>
            <div className="text-[10px] text-muted-foreground">Q.tà / U.M.</div>
            <div className="font-medium">
              {voce.quantita.toLocaleString("it-IT", { maximumFractionDigits: 2 })} {voce.unitaMisura ?? "—"}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">Prezzo</div>
            <div>{voce.prezzoUnitario !== null ? eur(voce.prezzoUnitario) : "—"}</div>
          </div>
          <div className="min-w-[74px]">
            <div className="text-[10px] text-muted-foreground">Importo</div>
            <div className="font-semibold">{eur(voce.importoCalcolato)}</div>
            {voce.issues.includes("importo_discordante") && voce.importoFile !== null && (
              <div className="text-destructive">File: {eur(voce.importoFile)} · Δ {eur(voce.importoCalcolato - voce.importoFile)}</div>
            )}
          </div>
        </div>
      </div>

      {voce.dettagli.length > 0 && dettagliExpanded && (
        <div className="ml-6 rounded border bg-muted/20 p-2 space-y-1">
          <div className="text-[11px] font-medium text-muted-foreground">
            Righe di dettaglio / misura ({voce.dettagli.length})
          </div>
          {voce.dettagli.map((d, idx) => (
            <div
              key={`${voce.key}-d-${idx}`}
              className="flex flex-wrap items-center justify-between gap-2 text-[11px] border-t first:border-t-0 pt-1 first:pt-0"
            >
              <span className="text-foreground">{d.descrizione}</span>
              <span className="text-muted-foreground tabular-nums">
                {d.misura ? `Misura: ${d.misura} · ` : ""}
                {d.quantitaInvalida ? (
                  <span className="text-destructive font-medium">Q.tà non valida ({d.quantitaRaw})</span>
                ) : (
                  <>
                    Q.tà: <strong className="text-foreground">{d.quantita ?? "—"}</strong> {d.unita_misura ?? voce.unitaMisura ?? ""}
                  </>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ConfidenceBadge({ confidence, source }: { confidence?: ComputoConfidence; source?: "parser" | "ai" }) {
  if (!confidence) return null;
  if (confidence === "alta") {
    return (
      <Badge variant="outline" className="text-[10px] px-1.5 py-0 text-success border-success/40">
        Alta
      </Badge>
    );
  }
  if (confidence === "media") {
    return (
      <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-warning/20 text-warning-foreground border-warning/50">
        Media{source === "ai" ? " (AI)" : ""}
      </Badge>
    );
  }
  return (
    <Badge variant="destructive" className="text-[10px] px-1.5 py-0">
      Bassa{source === "ai" ? " (AI)" : ""}
    </Badge>
  );
}