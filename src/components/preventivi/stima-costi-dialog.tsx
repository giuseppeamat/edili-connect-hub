import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { toast } from 'sonner';
import { stimaCostiPreventivo } from '@/lib/preventivi.functions';
import { anteprimaStima, type StimaVoce } from '@/lib/preventivo-stima';
import { parseNumeroIt } from '@/lib/previsti';
import { eur } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';

export function StimaCostiDialog({ preventivo, voci, categorie, costoStruttura, onDone }: {
  preventivo: { id: string; updated_at: string; totale_ricavo: number }; voci: StimaVoce[];
  categorie: { id: string; titolo: string }[]; costoStruttura: number; onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pct, setPct] = useState('');
  const [categoria, setCategoria] = useState('tutto');
  const [rimuovi, setRimuovi] = useState(false);
  const percentuale = parseNumeroIt(pct);
  const valido = rimuovi || (percentuale !== null && percentuale >= 0 && percentuale <= 100);
  const preview = valido ? anteprimaStima(voci, percentuale ?? 0, Number(preventivo.totale_ricavo), categoria === 'tutto' ? null : categoria, rimuovi) : null;
  const fn = useServerFn(stimaCostiPreventivo);
  const save = useMutation({ mutationFn: () => fn({ data: { id: preventivo.id, expected_updated_at: preventivo.updated_at,
    percentuale: percentuale ?? 0, categoria_id: categoria === 'tutto' ? null : categoria, rimuovi } }),
    onSuccess: () => { toast.success(rimuovi ? 'Stima rimossa' : 'Costi stimati'); setOpen(false); onDone(); },
    onError: (e: Error) => toast.error(e.message) });
  return <>
    <Button variant="outline" className="min-h-11" onClick={() => { setRimuovi(false); setOpen(true); }}>Stima costi in %</Button>
    <Button variant="outline" className="min-h-11" disabled={!voci.some(v => v.costo_stimato)} onClick={() => { setRimuovi(true); setOpen(true); }}>Rimuovi stima</Button>
    <Dialog open={open} onOpenChange={o => { if (!save.isPending) setOpen(o); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>{rimuovi ? 'Rimuovi stima' : 'Stima costi in %'}</DialogTitle>
          <DialogDescription>{rimuovi ? 'Azzera solo i costi stimati. Costi veri e previsti restano invariati.' : 'Stima solo le voci senza costi o già stimate. Costi veri e previsti restano invariati.'}</DialogDescription></DialogHeader>
        {!rimuovi && <div><Label htmlFor="stima-percentuale">Percentuale del prezzo netto (0–100)</Label><Input id="stima-percentuale" inputMode="decimal" className="min-h-11" value={pct} onChange={e => setPct(e.target.value)} /></div>}
        <div><Label htmlFor="stima-ambito">Applica a</Label><Select value={categoria} onValueChange={setCategoria}>
          <SelectTrigger id="stima-ambito" className="min-h-11 w-full min-w-0"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="tutto">Tutto il preventivo</SelectItem>{categorie.map(c => <SelectItem key={c.id} value={c.id}>{c.titolo}</SelectItem>)}</SelectContent>
        </Select></div>
        {preview ? <div className="space-y-2 rounded border p-3 text-sm" aria-live="polite">
          <p>{preview.voci} voci cambiano</p><p>Costo totale stimato: <strong>{eur(preview.costoStimato)}</strong></p>
          <p>Costi diretti risultanti: <strong>{eur(preview.costoTotale)}</strong></p><p>Margine lordo risultante: <strong>{eur(preview.margineLordo)}</strong></p>
        </div> : <p className="text-sm text-muted-foreground">Inserisci una percentuale tra 0 e 100.</p>}
        {costoStruttura > 0 && <p className="text-sm text-destructive">Controlla i costi di struttura per non contare due volte gli stessi costi</p>}
        <DialogFooter><Button variant="outline" className="min-h-11" disabled={save.isPending} onClick={() => setOpen(false)}>Annulla</Button>
          <Button className="min-h-11" disabled={!preview?.voci || save.isPending} onClick={() => save.mutate()}>{rimuovi ? 'Conferma rimozione' : 'Conferma stima'}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
