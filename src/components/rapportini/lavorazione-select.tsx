import { useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";
import {
  NON_ATTRIBUITO,
  etichettaLavorazione,
  raggruppaLavorazioni,
  type Lavorazione,
} from "@/lib/rapportini-lavorazioni";

const fmtOre = (n: number) => `${n.toLocaleString("it-IT", { maximumFractionDigits: 2 })} h`;

/** Selettore lavorazione con ricerca per codice/descrizione, raggruppato per macrovoce. Nessun dato economico. */
export function LavorazioneSelect({
  lavorazioni,
  value,
  onChange,
  fallbackLabel,
  disabled,
  id,
  className,
  mobile = false,
}: {
  lavorazioni: Lavorazione[];
  value: string | null;
  onChange: (id: string | null) => void;
  fallbackLabel?: string | null;
  disabled?: boolean;
  id?: string;
  className?: string;
  mobile?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const gruppi = useMemo(() => raggruppaLavorazioni(lavorazioni), [lavorazioni]);
  const sel = value ? lavorazioni.find((l) => l.id === value) : undefined;
  const label = value ? (sel ? etichettaLavorazione(sel) : fallbackLabel || "Lavorazione") : NON_ATTRIBUITO;
  const recenti = mobile ? [...lavorazioni].filter(l => l.ultimo_utilizzo).sort((a,b) => (b.ultimo_utilizzo ?? "").localeCompare(a.ultimo_utilizzo ?? "")).slice(0,5) : [];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label="Lavorazione"
          disabled={disabled}
          className={cn("w-full min-w-0 justify-between font-normal", !value && "text-muted-foreground", className)}
        >
          <span className="truncate">{label}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(92vw,28rem)] p-0" align="start">
        <Command>
          <CommandInput placeholder="Cerca per descrizione o codice…" />
          <CommandList className="max-h-72">
            <CommandEmpty>Nessuna lavorazione trovata.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                className={mobile ? "min-h-11" : undefined}
                value={`__none__ ${NON_ATTRIBUITO}`}
                onSelect={() => { onChange(null); setOpen(false); }}
              >
                <Check className={cn("mr-2 h-4 w-4", value ? "opacity-0" : "opacity-100")} />
                {NON_ATTRIBUITO}
              </CommandItem>
            </CommandGroup>
            {recenti.length > 0 && <CommandGroup heading="Usate di recente">
              {recenti.map(l => <CommandItem key={`recent-${l.id}`} className="min-h-11" value={`recente ${l.id} ${l.codice ?? ""} ${l.descrizione}`} onSelect={() => {onChange(l.id);setOpen(false);}}>
                <span className="min-w-0 flex-1 line-clamp-2">{etichettaLavorazione(l)}</span>
                <span className="ml-2 shrink-0 text-xs text-muted-foreground">fatte {fmtOre(l.ore_fatte ?? 0)}</span>
              </CommandItem>)}
            </CommandGroup>}
            {gruppi.map((g) => (
              <CommandGroup key={g.macrovoce} heading={g.macrovoce}>
                {g.voci.map((l) => (
                  <CommandItem
                    key={l.id}
                    className={mobile ? "min-h-11" : undefined}
                    value={`${l.id} ${l.codice ?? ""} ${l.descrizione} ${l.macrovoce}`}
                    onSelect={() => { onChange(l.id); setOpen(false); }}
                  >
                    <Check className={cn("mr-2 h-4 w-4 shrink-0", value === l.id ? "opacity-100" : "opacity-0")} />
                    <span className="min-w-0 flex-1 line-clamp-2">{etichettaLavorazione(l)}</span>
                    {l.ore_previste != null && (
                      <span className="ml-2 shrink-0 text-xs text-muted-foreground">prev. {fmtOre(Number(l.ore_previste))}</span>
                    )}
                    {mobile && <span className="ml-2 shrink-0 text-xs text-muted-foreground">fatte {fmtOre(l.ore_fatte ?? 0)}</span>}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
