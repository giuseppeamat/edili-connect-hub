import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  formatDataOraModifica,
  formatDiffModifica,
  type RapportinoModificaRow,
} from "@/lib/rapportini-modifiche";

export function StoricoModificheSection({
  modifiche,
  isLoading,
}: {
  modifiche: RapportinoModificaRow[];
  isLoading?: boolean;
}) {
  if (isLoading) {
    return (
      <Card className="mt-4">
        <CardContent className="p-4 text-sm text-muted-foreground">Caricamento storico…</CardContent>
      </Card>
    );
  }

  if (!modifiche.length) {
    return (
      <Card className="mt-4">
        <CardContent className="p-4 text-sm text-muted-foreground">
          Nessuna modifica registrata per questo rapportino.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="mt-4 space-y-3">
      {modifiche.map((m) => {
        const diff = formatDiffModifica(m.prima, m.dopo, {
          canSeeCosts: m.can_see_costs,
          primaEconomico: m.prima_economico,
          dopoEconomico: m.dopo_economico,
        });
        return (
          <Card key={m.id}>
            <CardContent className="p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                <div className="text-sm font-medium">{m.modificato_da_nome}</div>
                <div className="text-xs text-muted-foreground">
                  {formatDataOraModifica(m.modificato_at)}
                </div>
              </div>
              {m.motivo && (
                <div className="text-xs bg-muted/60 rounded px-2.5 py-1.5 text-foreground">
                  <span className="font-medium">Motivo:</span> {m.motivo}
                </div>
              )}
              {diff.length > 0 ? (
                <ul className="space-y-1 text-sm">
                  {diff.map((d, idx) => (
                    <li key={idx} className="flex flex-wrap items-center gap-2">
                      {d.kind === "economico" && (
                        <Badge variant="outline" className="text-[11px] font-normal">
                          Costo
                        </Badge>
                      )}
                      <span>{d.testo}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="text-xs text-muted-foreground">
                  Aggiornamento registrato senza variazioni sui campi riepilogati.
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}