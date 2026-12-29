import { AlertTriangle } from "lucide-react";

/** Avviso: rapportini in bozza o inviati la cui manodopera non è ancora nei costi. */
export function AvvisoNonApprovati({ testo, className = "" }: { testo: string; className?: string }) {
  return (
    <div
      role="status"
      className={`grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200 ${className}`}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="min-w-0">{testo}</span>
    </div>
  );
}
