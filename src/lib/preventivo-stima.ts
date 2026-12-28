import { calcolaCostoStrutturaPreventivo, type CsModalita } from './costi-struttura';
import { type PrevistiInput } from './previsti';

export type StimaVoce = PrevistiInput & {
  id: string; categoria_id?: string | null; prezzo_unitario: number;
  sconto_pct?: number | null; maggiorazione_pct?: number | null;
  costo_stimato?: boolean; costo_totale?: number | null;
};
const round = (n: number, d = 2) => Math.round((n + Number.EPSILON) * 10 ** d) / 10 ** d;
export function haPrevistiStima(v: PrevistiInput) {
  return [v.ore_previste, v.costo_orario_previsto, v.costo_manodopera_previsto,
    v.costo_materiali_previsto, v.costo_noli_previsto, v.costo_subappalti_previsto]
    .some(x => x != null) || v.costo_manodopera_manuale === true;
}
export function anteprimaStima(voci: StimaVoce[], percentuale: number, imponibile: number, categoriaId: string | null = null, rimuovi = false) {
  if (!Number.isFinite(percentuale) || percentuale < 0 || percentuale > 100) throw new Error('Inserisci una percentuale tra 0 e 100');
  const righe = voci.filter(v => (!categoriaId || v.categoria_id === categoriaId) && !haPrevistiStima(v)
    && (rimuovi ? v.costo_stimato : v.prezzo_unitario > 0 && (Number(v.costo_unitario) === 0 || v.costo_stimato)))
    .map(v => ({ id: v.id, costo_unitario: rimuovi ? 0 : round(Number(v.prezzo_unitario) * (1 - Number(v.sconto_pct ?? 0) / 100)
      * (1 + Number(v.maggiorazione_pct ?? 0) / 100) * percentuale / 100, 4), quantita: Number(v.quantita) }));
  const nuovi = new Map(righe.map(v => [v.id, round(v.costo_unitario * v.quantita)]));
  const costoTotale = round(voci.reduce((s, v) => s + (nuovi.get(v.id) ?? Number(v.costo_totale ?? round(v.costo_unitario * v.quantita))), 0));
  return { righe, voci: righe.length, costoStimato: round([...nuovi.values()].reduce((s, n) => s + n, 0)), costoTotale,
    margineLordo: round(imponibile - costoTotale) };
}
export function marginiPreventivo(p: {
  totale_ricavo?: number | null; margine?: number | null;
  costo_struttura_modalita?: CsModalita | null; costo_struttura_ore?: number | null;
  costo_struttura_tariffa?: number | null; costo_struttura_pct?: number | null; costo_struttura_importo?: number | null;
}) {
  const base = Number(p.totale_ricavo ?? 0);
  const lordo = Number(p.margine ?? 0);
  const struttura = calcolaCostoStrutturaPreventivo({ modalita: p.costo_struttura_modalita ?? 'nessuno',
    ore: Number(p.costo_struttura_ore ?? 0), tariffa: Number(p.costo_struttura_tariffa ?? 0),
    percentuale: Number(p.costo_struttura_pct ?? 0), importo_manuale: Number(p.costo_struttura_importo ?? 0), base_imponibile: base });
  const netto = !p.costo_struttura_modalita || p.costo_struttura_modalita === 'nessuno' ? null : round(lordo - struttura);
  return { lordo, netto, struttura, lordoPct: base > 0 ? lordo / base * 100 : null,
    nettoPct: base > 0 && netto !== null ? netto / base * 100 : null };
}
