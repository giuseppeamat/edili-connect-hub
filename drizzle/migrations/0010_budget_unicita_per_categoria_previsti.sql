CREATE UNIQUE INDEX uq_cbv_prev_voce_tipo_cat_active ON public.commessa_budget_voci (commessa_id, preventivo_voce_id, tipo, categoria)
  WHERE fonte = 'preventivo' AND preventivo_voce_id IS NOT NULL AND archived_at IS NULL;
DROP INDEX public.uq_cbv_prev_voce_tipo_active;
-- i ricavi restano unici per voce
CREATE UNIQUE INDEX uq_cbv_prev_voce_ricavo_active ON public.commessa_budget_voci (commessa_id, preventivo_voce_id)
  WHERE fonte = 'preventivo' AND preventivo_voce_id IS NOT NULL AND archived_at IS NULL AND tipo = 'ricavo';