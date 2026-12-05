CREATE OR REPLACE FUNCTION public.add_voci_da_catalogo_preventivo(
  _preventivo_id uuid,
  _macrovoce_id uuid,
  _sottovoci_ids uuid[]
)
RETURNS TABLE(categoria_id uuid, categoria_riutilizzata boolean, voci_aggiunte integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  _org UUID;
  _econ BOOLEAN;
  _p public.preventivi%ROWTYPE;
  _macro public.catalogo_macrovoci%ROWTYPE;
  _cat_id UUID;
  _reused BOOLEAN := false;
  _pos INT;
  _ord INT;
  _s RECORD;
  _cnt INT := 0;
BEGIN
  SELECT pr.organization_id INTO _org FROM public._rap_current_profile() pr;
  PERFORM public._assert_can_manage_catalogo(_org);
  _econ := public.can_see_econ(_org);

  SELECT * INTO _p FROM public.preventivi WHERE id = _preventivo_id FOR UPDATE;
  IF NOT FOUND OR _p.organization_id <> _org THEN
    RAISE EXCEPTION 'Preventivo non trovato' USING ERRCODE='42501';
  END IF;
  IF NOT _p.is_current_version THEN
    RAISE EXCEPTION 'Versione non modificabile' USING ERRCODE='22023';
  END IF;
  IF _p.stato <> 'bozza' THEN
    RAISE EXCEPTION 'Aggiungi da catalogo è disponibile solo su preventivi in bozza' USING ERRCODE='22023';
  END IF;

  SELECT * INTO _macro FROM public.catalogo_macrovoci
    WHERE id = _macrovoce_id AND organization_id = _org AND archived_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Macrovoce di catalogo non trovata o archiviata' USING ERRCODE='22023';
  END IF;

  IF _sottovoci_ids IS NULL OR array_length(_sottovoci_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Seleziona almeno una sottovoce dal catalogo' USING ERRCODE='22023';
  END IF;

  SELECT pc.id INTO _cat_id
    FROM public.preventivo_categorie pc
    WHERE pc.preventivo_id = _preventivo_id
      AND pc.organization_id = _org
      AND pc.catalogo_macrovoce_id = _macrovoce_id
    ORDER BY pc.posizione ASC
    LIMIT 1;

  IF _cat_id IS NOT NULL THEN
    _reused := true;
  ELSE
    SELECT COALESCE(MAX(pc.posizione), -1) + 1 INTO _pos
      FROM public.preventivo_categorie pc WHERE pc.preventivo_id = _preventivo_id;

    INSERT INTO public.preventivo_categorie (
      organization_id, preventivo_id, titolo, posizione, catalogo_macrovoce_id
    ) VALUES (
      _org, _preventivo_id, _macro.descrizione, _pos, _macrovoce_id
    ) RETURNING id INTO _cat_id;
  END IF;

  SELECT COALESCE(MAX(pv.ordine), -1) INTO _ord
    FROM public.preventivo_voci pv WHERE pv.categoria_id = _cat_id;

  FOR _s IN
    SELECT s.*
    FROM unnest(_sottovoci_ids) WITH ORDINALITY AS u(sid, pos)
    JOIN public.catalogo_sottovoci s
      ON s.id = u.sid
     AND s.organization_id = _org
     AND s.macrovoce_id = _macrovoce_id
     AND s.archived_at IS NULL
    ORDER BY u.pos
  LOOP
    _ord := _ord + 1;
    INSERT INTO public.preventivo_voci (
      organization_id, preventivo_id, categoria_id, ordine,
      codice, descrizione, unita_misura, quantita,
      costo_unitario, prezzo_unitario, ricarico_pct, sconto_pct, maggiorazione_pct,
      iva_pct, catalogo_sottovoce_id
    ) VALUES (
      _org, _preventivo_id, _cat_id, _ord,
      _s.codice, _s.descrizione, _s.unita_misura, 1,
      CASE WHEN _econ THEN COALESCE(_s.costo_riferimento, 0) ELSE 0 END,
      CASE WHEN _econ THEN COALESCE(_s.prezzo_riferimento, 0) ELSE 0 END,
      0, 0, 0,
      COALESCE(_p.iva_default_pct, 22), _s.id
    );
    _cnt := _cnt + 1;
  END LOOP;

  IF _cnt = 0 THEN
    RAISE EXCEPTION 'Nessuna sottovoce valida selezionata per questa macrovoce' USING ERRCODE='22023';
  END IF;

  PERFORM public._log_audit(_org, 'preventivo.voci_aggiunte_da_catalogo', 'preventivi', _preventivo_id,
    jsonb_build_object('macrovoce_id', _macrovoce_id, 'categoria_id', _cat_id, 'riutilizzata', _reused, 'voci_aggiunte', _cnt));

  RETURN QUERY SELECT _cat_id, _reused, _cnt;
END;
$function$;