import { it, expect } from 'vitest';
import { extractText } from 'unpdf';
import { generatePreventivoPdf, type PreventivoPdfInput } from '../preventivi-pdf.server';
it('PDF cliente non mostra costi, margini o etichette interne', async () => {
  const input: PreventivoPdfInput = {
    preventivo: { numero:'TEST',versione:1,titolo:'Lavori',oggetto:'Lavori',data_preventivo:'2026-12-28',data_validita:null,
      stato:'bozza',is_current_version:true,sconto_globale_pct:0,maggiorazione_globale_pct:0,spese_accessorie:0,
      iva_default_pct:22,totale_ricavo:200,totale_iva:44,totale:244,condizioni_pagamento:null,tempi_esecuzione:null,
      esclusioni:null,garanzie:null,condizioni_generali:null,note:null },
    organizzazione:{ nome:'Impresa test' },cliente:null,
    categorie:[{ id:'c',titolo:'Categoria',descrizione:null,posizione:0,subtotale_ricavo:200,
      voci:[{ ordine:0,descrizione:'Voce edile',unita_misura:'m2',quantita:2,prezzo_unitario:100,
        sconto_pct:0,maggiorazione_pct:0,importo_netto:200,iva_pct:22 }] }],
  };
  // Extra economic fields deliberately supplied: the renderer must ignore them.
  Object.assign(input.preventivo,{ margine:137.29,totale_costo:62.71,costo_struttura_importo:31.41 });
  Object.assign(input.categorie[0]!.voci[0]!,{ costo_stimato:true,costo_unitario:31.355 });
  const { text } = await extractText(await generatePreventivoPdf(input),{ mergePages:true });
  expect(text).toContain('Voce edile');
  expect(text).not.toMatch(/Costo stimato|Margine|Costi diretti|Costi struttura|62,71|137,29|31,41/i);
});
