import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { eur } from "@/lib/format";
import { calcPrevistiVoce, fmtNumIt, parseNumeroIt, type Subtotali } from "@/lib/previsti";

type Props = {
  voce: any;
  defaultTariffa: number | null;
  readOnly: boolean;
  onSave: (patch: Record<string, number | boolean | null>) => Promise<unknown> | void;
  onClose: () => void;
  /** Layout per pannello mobile a tutta larghezza: footer fisso, target 44px, niente scorciatoie Invio/Esc */
  mobile?: boolean;
};

const FIELDS = [
  ["ore_previste", "Ore previste"],
  ["costo_orario_previsto", "Costo orario medio €/h"],
  ["costo_manodopera_previsto", "Manodopera €"],
  ["costo_materiali_previsto", "Materiali €"],
  ["costo_noli_previsto", "Noli €"],
  ["costo_subappalti_previsto", "Subappalti €"],
] as const;

type Key = (typeof FIELDS)[number][0];

export function VocePrevistoPanel({ voce, defaultTariffa, readOnly, onSave, onClose, mobile = false }: Props) {
  const init = () => {
    const o: Record<string, string> = {};
    for (const [k] of FIELDS) o[k] = voce[k] == null ? "" : fmtNumIt(Number(voce[k]), 4);
    if (!o.costo_orario_previsto && defaultTariffa != null) o.costo_orario_previsto = fmtNumIt(defaultTariffa, 2);
    return o;
  };
  const [f, setF] = useState<Record<string, string>>(init);
  const [manuale, setManuale] = useState<boolean>(Boolean(voce.costo_manodopera_manuale));
  const [saving, setSaving] = useState(false);
  useEffect(() => { setF(init()); setManuale(Boolean(voce.costo_manodopera_manuale)); }, [voce.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps

  const vals = Object.fromEntries(FIELDS.map(([k]) => [k, parseNumeroIt(f[k])])) as Record<Key, number | null>;
  const invalid = FIELDS.some(([k]) => f[k].trim() !== "" && (vals[k] === null || (vals[k] as number) < 0));
  // Se ci sono solo il costo orario di default e nessuna ora, non si crea nessun previsto
  const tariffa = vals.ore_previste === null && !voce.costo_orario_previsto ? null : vals.costo_orario_previsto;
  const calc = calcPrevistiVoce({
    quantita: Number(voce.quantita) || 0,
    costo_unitario: Number(voce.costo_unitario) || 0,
    ...vals,
    costo_orario_previsto: tariffa,
    costo_manodopera_manuale: manuale,
  });
  const ricavo = Number(voce.importo_netto) || 0;
  const margine = ricavo - calc.costoVoce;

  const save = async () => {
    if (invalid || readOnly) return;
    setSaving(true);
    try {
      await onSave({
        ore_previste: vals.ore_previste,
        costo_orario_previsto: tariffa,
        costo_manodopera_manuale: manuale,
        costo_manodopera_previsto: manuale ? vals.costo_manodopera_previsto : null,
        costo_materiali_previsto: vals.costo_materiali_previsto,
        costo_noli_previsto: vals.costo_noli_previsto,
        costo_subappalti_previsto: vals.costo_subappalti_previsto,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={mobile ? "flex min-h-0 flex-1 flex-col" : "rounded-md border bg-muted/30 p-3 space-y-3"}
      onKeyDown={mobile ? undefined : (e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } if (e.key === "Escape") onClose(); }}
    >
      <div className={mobile ? "min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3" : "contents"}>
      <div className={mobile ? "grid gap-3 grid-cols-2" : "grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6"}>
        {FIELDS.map(([k, label]) => {
          const isMano = k === "costo_manodopera_previsto";
          const disabled = readOnly || (isMano && !manuale);
          const shown = isMano && !manuale ? (calc.manodopera == null ? "" : fmtNumIt(calc.manodopera)) : f[k];
          return (
            <div key={k} className="min-w-0">
              <Label htmlFor={`${voce.id}-${k}`} className="text-xs">{label}</Label>
              <Input
                id={`${voce.id}-${k}`}
                inputMode="decimal"
                autoComplete="off"
                className={`${mobile ? "h-11 text-base" : "h-9"} text-right tabular-nums`}
                placeholder={isMano && !manuale ? "ore × €/h" : "—"}
                value={shown}
                disabled={disabled}
                onChange={(e) => setF({ ...f, [k]: e.target.value })}
              />
            </div>
          );
        })}
      </div>
      <label className={`flex items-center gap-2 text-xs ${mobile ? "min-h-11" : ""}`}>
        <Checkbox className={mobile ? "h-5 w-5" : undefined} checked={manuale} disabled={readOnly} onCheckedChange={(c) => setManuale(c === true)} />
        Inserisco a mano il costo manodopera (invece di ore × costo orario)
      </label>
      {invalid && <p className="text-xs text-destructive">I valori devono essere numeri maggiori o uguali a zero (es. 1.234,50).</p>}
      </div>
      <div className={mobile ? "shrink-0 space-y-2 border-t bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-sm" : "flex flex-wrap items-center justify-between gap-2 text-sm"}>
        <div className="text-muted-foreground" aria-live="polite">
          Costo previsto voce: <strong className="text-foreground">{calc.hasPrevisti ? eur(calc.totalePrevisto) : "—"}</strong>
          {calc.hasPrevisti && (
            <> · Margine previsto: <strong className={margine < 0 ? "text-destructive" : "text-foreground"}>{eur(margine)}</strong>
              {ricavo > 0 && <> ({fmtNumIt((margine / ricavo) * 100, 1)}%)</>}</>
          )}
          {!calc.hasPrevisti && <span className="ml-1">(se lasci vuoto resta il costo unitario attuale)</span>}
        </div>
        {!readOnly && (
          <div className={mobile ? "grid grid-cols-2 gap-2" : "flex gap-2"}>
            <Button size="sm" className={mobile ? "h-11" : undefined} variant={mobile ? "outline" : "ghost"} onClick={onClose}>{mobile ? "Annulla" : "Chiudi"}</Button>
            <Button size="sm" className={mobile ? "h-11" : undefined} onClick={() => void save()} disabled={invalid || saving}>{saving ? "Salvataggio…" : "Salva previsto"}</Button>
          </div>
        )}
      </div>
    </div>
  );
}

export function PrevistiRiepilogo({ s, titolo, compact }: { s: Subtotali; titolo?: string; compact?: boolean }) {
  const pct = s.marginePct;
  const items: Array<[string, string]> = [
    ["Ore previste", `${fmtNumIt(s.ore)} h`],
    ["Manodopera", eur(s.manodopera)],
    ["Materiali", eur(s.materiali)],
    ["Noli", eur(s.noli)],
    ["Subappalti", eur(s.subappalti)],
  ];
  if (s.costoNonRipartito > 0) items.push(["Costo non ripartito", eur(s.costoNonRipartito)]);
  items.push(["Costo previsto", eur(s.costoTotale)]);
  const body = (
    <div className="space-y-2">
      {titolo && <div className="text-sm font-medium">{titolo}</div>}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4 lg:grid-cols-8">
        {items.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-muted-foreground truncate">{k}</dt>
            <dd className="font-medium tabular-nums">{v}</dd>
          </div>
        ))}
        <div className="min-w-0">
          <dt className="text-muted-foreground truncate">Margine previsto</dt>
          <dd className={`font-semibold tabular-nums ${s.margine < 0 ? "text-destructive" : ""}`}>
            {eur(s.margine)}{pct != null && ` (${fmtNumIt(pct, 1)}%)`}
          </dd>
        </div>
      </dl>
    </div>
  );
  if (compact) return <div className="mt-2 rounded-md border bg-muted/20 p-2">{body}</div>;
  return <Card><CardContent className="pt-4">{body}</CardContent></Card>;
}
