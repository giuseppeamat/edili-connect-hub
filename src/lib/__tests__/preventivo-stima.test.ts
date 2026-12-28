import { describe, it, expect } from 'vitest';
import { anteprimaStima, marginiPreventivo, type StimaVoce } from '../preventivo-stima';
import { budgetCostiDaVoce } from '../previsti';
const voce = (patch: Partial<StimaVoce> = {}): StimaVoce => ({ id: 'a', categoria_id: 'cat1', quantita: 2, prezzo_unitario: 100, costo_unitario: 0, costo_totale: 0, ...patch });
describe('margine lordo e netto', () => {
  const p = { totale_ricavo: 1000, margine: 700 };
  it('struttura assente non ripete il lordo', () => expect(marginiPreventivo(p)).toMatchObject({ lordo: 700, lordoPct: 70, netto: null, struttura: 0 }));
  it('percentuale su imponibile corrente non importo memorizzato', () => expect(marginiPreventivo({ ...p, costo_struttura_modalita: 'percentuale', costo_struttura_pct: 10, costo_struttura_importo: 5 })).toMatchObject({ struttura: 100, netto: 600, nettoPct: 60 }));
  it('percentuale si aggiorna dopo modifica voce', () => expect(marginiPreventivo({ ...p, totale_ricavo: 2000, costo_struttura_modalita: 'percentuale', costo_struttura_pct: 10 }).struttura).toBe(200));
  it('struttura oraria', () => expect(marginiPreventivo({ ...p, costo_struttura_modalita: 'orario', costo_struttura_ore: 5, costo_struttura_tariffa: 20 }).netto).toBe(600));
  it('struttura manuale', () => expect(marginiPreventivo({ ...p, costo_struttura_modalita: 'manuale', costo_struttura_importo: 150 }).netto).toBe(550));
  it('imponibile zero non divide', () => expect(marginiPreventivo({ totale_ricavo: 0, margine: -50, costo_struttura_modalita: 'percentuale', costo_struttura_pct: 10 })).toMatchObject({ struttura: 0, netto: -50, nettoPct: null, lordoPct: null }));
});
describe('stima costi', () => {
  it('tutto il preventivo', () => expect(anteprimaStima([voce(),voce({ id:'b',categoria_id:'cat2' })],50,400)).toMatchObject({ voci:2, costoStimato:200, margineLordo:200 }));
  it('una sola categoria', () => expect(anteprimaStima([voce(),voce({ id:'b',categoria_id:'cat2' })],50,400,'cat1')).toMatchObject({ voci:1,costoStimato:100,margineLordo:300 }));
  it('seconda stima sostituisce e non somma', () => expect(anteprimaStima([voce({ costo_stimato:true,costo_unitario:50,costo_totale:100 })],60,200)).toMatchObject({ costoStimato:120,margineLordo:80 }));
  it('costi veri intatti', () => expect(anteprimaStima([voce({ costo_unitario:35,costo_totale:70 })],50,200)).toMatchObject({ voci:0,costoTotale:70 }));
  it.each(['ore_previste','costo_orario_previsto','costo_manodopera_previsto','costo_materiali_previsto','costo_noli_previsto','costo_subappalti_previsto'] as const)('previsto %s anche zero escluso', key => expect(anteprimaStima([voce({ [key]:0 })],50,200).voci).toBe(0));
  it('prezzo zero escluso', () => expect(anteprimaStima([voce({ prezzo_unitario:0 })],50,200).voci).toBe(0));
  it('sconto di riga incluso', () => expect(anteprimaStima([voce({ sconto_pct:20 })],50,160)).toMatchObject({ costoStimato:80,margineLordo:80 }));
  it('maggiorazione di riga inclusa', () => expect(anteprimaStima([voce({ sconto_pct:20,maggiorazione_pct:10 })],50,176).costoStimato).toBe(88));
  it('rimuove solo stimati anche a prezzo zero', () => expect(anteprimaStima([voce({ costo_stimato:true,costo_unitario:50,costo_totale:100,prezzo_unitario:0 }),voce({ id:'b',costo_unitario:30,costo_totale:60 })],0,200,null,true)).toMatchObject({ voci:1,costoStimato:0,costoTotale:60,margineLordo:140 }));
  it.each([-1,101,NaN])('percentuale %s rifiutata', n => expect(() => anteprimaStima([voce()],n,200)).toThrow());
  it('stima arriva al budget con costo e collegamento esistenti', () => {
    const v=voce(); const stima=anteprimaStima([v],50,200).righe[0]!;
    expect(budgetCostiDaVoce({ ...v,costo_unitario:stima.costo_unitario,costo_totale:100 })).toEqual([{ categoria:'altro',importo_previsto:100,ore_previste:null,quantita:2,unita_misura:null,preventivo_voce_id:'a' }]);
  });
});
