import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { ChevronDown, ChevronRight, Save, SlidersHorizontal, Trash2 } from "lucide-react";
import {
  COMPUTO_COLUMN_LABELS,
  type ComputoColumnKey,
  type ComputoColumnMapping,
} from "@/lib/computo-parser";
import type { ComputoImportProfilo } from "@/lib/computo-import.functions";

const COLUMN_KEYS: ComputoColumnKey[] = [
  "codice",
  "descrizione",
  "misure",
  "unita_misura",
  "quantita",
  "prezzo",
  "importo",
  "totale",
];

type Props = {
  sheets: Array<{ name: string; rows: string[][] }>;
  sheetIndex: number;
  onSheetChange: (idx: number) => void;
  headerRowIndex: number;
  onHeaderRowChange: (idx: number) => void;
  headers: string[];
  mapping: ComputoColumnMapping;
  onMappingChange: (next: ComputoColumnMapping) => void;
  onResetAuto: () => void;
  profili: ComputoImportProfilo[];
  selectedProfiloId: string | null;
  onSelectProfilo: (profilo: ComputoImportProfilo | null) => void;
  onSaveProfilo: (nome: string, isDefault: boolean) => Promise<void>;
  onDeleteProfilo: (id: string) => Promise<void>;
  savingProfilo: boolean;
};

export function ComputoColumnMappingBar({
  sheets,
  sheetIndex,
  onSheetChange,
  headerRowIndex,
  onHeaderRowChange,
  headers,
  mapping,
  onMappingChange,
  onResetAuto,
  profili,
  selectedProfiloId,
  onSelectProfilo,
  onSaveProfilo,
  onDeleteProfilo,
  savingProfilo,
}: Props) {
  const [open, setOpen] = useState(false);
  const [nomeProfilo, setNomeProfilo] = useState("");
  const [isDefault, setIsDefault] = useState(false);

  const handleSave = async () => {
    if (!nomeProfilo.trim()) return;
    await onSaveProfilo(nomeProfilo.trim(), isDefault);
    setNomeProfilo("");
    setIsDefault(false);
  };

  const activeProfilo = profili.find((p) => p.id === selectedProfiloId) ?? null;

  return (
    <div className="rounded-lg border bg-muted/20">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-sm font-medium hover:bg-muted/40 transition-colors"
      >
        <span className="flex items-center gap-2">
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          <SlidersHorizontal className="h-4 w-4 text-muted-foreground" />
          Mappatura colonne e profili organizzazione
          {activeProfilo && <Badge variant="secondary" className="text-xs font-normal">{activeProfilo.nome}</Badge>}
        </span>
        <span className="text-xs text-muted-foreground">
          Intestazione riga {headerRowIndex + 1}
        </span>
      </button>

      {open && (
        <div className="border-t px-3 py-3 space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            {sheets.length > 1 && (
              <div className="min-w-[160px]">
                <Label className="text-xs">Foglio Excel</Label>
                <Select value={String(sheetIndex)} onValueChange={(v) => onSheetChange(Number(v))}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {sheets.map((s, idx) => (
                      <SelectItem key={s.name} value={String(idx)}>{s.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="w-[120px]">
              <Label className="text-xs">Riga intestazione</Label>
              <Input
                type="number"
                min={1}
                max={Math.max(1, (sheets[sheetIndex]?.rows.length ?? 1))}
                value={headerRowIndex + 1}
                onChange={(e) => {
                  const v = Math.max(1, Number(e.target.value) || 1);
                  onHeaderRowChange(v - 1);
                }}
                className="h-8 text-xs"
              />
            </div>

            <div className="min-w-[200px] flex-1">
              <Label className="text-xs">Profilo salvato</Label>
              <div className="flex items-center gap-1">
                <Select
                  value={selectedProfiloId ?? "__auto__"}
                  onValueChange={(v) => {
                    if (v === "__auto__") {
                      onSelectProfilo(null);
                      onResetAuto();
                    } else {
                      const found = profili.find((p) => p.id === v) ?? null;
                      onSelectProfilo(found);
                    }
                  }}
                >
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Rilevamento automatico" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__auto__">Rilevamento automatico</SelectItem>
                    {profili.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.nome}{p.is_default ? " (predefinito)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {activeProfilo && (
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 shrink-0"
                    title="Elimina profilo"
                    onClick={() => void onDeleteProfilo(activeProfilo.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-destructive" />
                  </Button>
                )}
              </div>
            </div>

            <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={onResetAuto}>
              Ripristina auto
            </Button>
          </div>

          <div className="grid gap-2 grid-cols-2 sm:grid-cols-4">
            {COLUMN_KEYS.map((key) => (
              <div key={key}>
                <Label className="text-xs">{COMPUTO_COLUMN_LABELS[key]}</Label>
                <Select
                  value={mapping[key] === null ? "__none__" : String(mapping[key])}
                  onValueChange={(v) =>
                    onMappingChange({
                      ...mapping,
                      [key]: v === "__none__" ? null : Number(v),
                    })
                  }
                >
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">— Non mappata —</SelectItem>
                    {headers.map((h, idx) => (
                      <SelectItem key={`${idx}-${h}`} value={String(idx)}>
                        Col {idx + 1}: {h}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t">
            <Input
              value={nomeProfilo}
              onChange={(e) => setNomeProfilo(e.target.value)}
              placeholder="Nome profilo (es. Computo Google Sheet standard)"
              className="h-8 text-xs flex-1 min-w-[200px]"
              maxLength={120}
            />
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
              />
              Predefinito
            </label>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-8 text-xs"
              disabled={!nomeProfilo.trim() || savingProfilo}
              onClick={handleSave}
            >
              <Save className="h-3.5 w-3.5 mr-1" />
              Salva profilo
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}