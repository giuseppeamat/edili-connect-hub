CREATE OR REPLACE FUNCTION public.save_catalogo_sottovoce_previsti(
  _id uuid, _expected_updated_at timestamptz,
  _costo_materiali_unitario numeric, _costo_noli_unitario numeric, _costo_subappalti_unitario numeric
) RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _org uuid; s public.catalogo_sottovoci%ROWTYPE; _new timestamptz;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  PERFORM public._assert_can_manage_catalogo(_org);
  IF NOT public.can_see_econ(_org) THEN
    RAISE EXCEPTION 'Non autorizzato a modificare i costi di riferimento' USING ERRCODE='42501';
  END IF;
  IF COALESCE(_costo_materiali_unitario,0) < 0 OR COALESCE(_costo_noli_unitario,0) < 0 OR COALESCE(_costo_subappalti_unitario,0) < 0 THEN
    RAISE EXCEPTION 'I costi di riferimento non possono essere negativi' USING ERRCODE='22023';
  END IF;
  SELECT * INTO s FROM public.catalogo_sottovoci WHERE id = _id AND organization_id = _org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sottovoce non trovata' USING ERRCODE='42501'; END IF;
  IF _expected_updated_at IS NOT NULL AND s.updated_at <> _expected_updated_at THEN
    RAISE EXCEPTION 'La sottovoce è stata modificata da un altro utente. Ricarica i dati.' USING ERRCODE='40001';
  END IF;
  UPDATE public.catalogo_sottovoci SET
    costo_materiali_unitario = _costo_materiali_unitario,
    costo_noli_unitario = _costo_noli_unitario,
    costo_subappalti_unitario = _costo_subappalti_unitario,
    updated_by = auth.uid()
  WHERE id = _id RETURNING updated_at INTO _new;
  PERFORM public._log_audit(_org, 'catalogo.sottovoce_previsti_aggiornati', 'catalogo_sottovoci', _id,
    jsonb_build_object('materiali', _costo_materiali_unitario, 'noli', _costo_noli_unitario, 'subappalti', _costo_subappalti_unitario));
  RETURN _new;
END;
$$;