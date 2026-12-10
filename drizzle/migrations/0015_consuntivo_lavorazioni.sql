ALTER TABLE public.commessa_budget_voci
  ADD COLUMN IF NOT EXISTS completata_at timestamptz,
  ADD COLUMN IF NOT EXISTS completata_by uuid;
REVOKE INSERT (completata_at, completata_by), UPDATE (completata_at, completata_by) ON public.commessa_budget_voci FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public._consuntivo_assert(_commessa_id uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _org uuid;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  IF _org IS NULL OR NOT EXISTS (SELECT 1 FROM public.commesse c WHERE c.id = _commessa_id AND c.organization_id = _org)
     OR NOT public.can_access_commessa(_commessa_id) THEN
    RAISE EXCEPTION 'Commessa non trovata' USING ERRCODE='42501';
  END IF;
  RETURN _org;
END $$;
REVOKE ALL ON FUNCTION public._consuntivo_assert(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_consuntivo_lavorazioni(_commessa_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _org uuid; _econ boolean; _righe jsonb; _na jsonb; _nc jsonb;
BEGIN
  _org := public._consuntivo_assert(_commessa_id);
  _econ := public.can_see_econ(_org);

  WITH bv AS (
    SELECT b.* FROM public.commessa_budget_voci b
    WHERE b.commessa_id = _commessa_id AND b.organization_id = _org AND b.archived_at IS NULL AND b.tipo = 'costo'
  ), lav AS (
    SELECT bv.preventivo_voce_id AS pvid,
      SUM(COALESCE(bv.ore_previste,0)) AS ore_prev,
      SUM(bv.importo_previsto) FILTER (WHERE bv.categoria='manodopera') AS prev_man,
      SUM(bv.importo_previsto) FILTER (WHERE bv.categoria='materiali') AS prev_mat,
      SUM(bv.importo_previsto) FILTER (WHERE bv.categoria IN ('noleggi','mezzi')) AS prev_nol,
      SUM(bv.importo_previsto) FILTER (WHERE bv.categoria='subappalti') AS prev_sub,
      SUM(bv.importo_previsto) FILTER (WHERE bv.categoria NOT IN ('manodopera','materiali','noleggi','mezzi','subappalti')) AS prev_alt,
      SUM(bv.importo_sostenuto) FILTER (WHERE bv.categoria='materiali') AS real_mat,
      SUM(bv.importo_sostenuto) FILTER (WHERE bv.categoria IN ('noleggi','mezzi')) AS real_nol,
      SUM(bv.importo_sostenuto) FILTER (WHERE bv.categoria='subappalti') AS real_sub,
      SUM(bv.importo_sostenuto) FILTER (WHERE bv.categoria NOT IN ('manodopera','materiali','noleggi','mezzi','subappalti')) AS real_alt,
      bool_and(bv.completata_at IS NOT NULL) AS completata
    FROM bv WHERE bv.preventivo_voce_id IS NOT NULL GROUP BY bv.preventivo_voce_id
  ), ore AS (
    SELECT b.preventivo_voce_id AS pvid, SUM(rp.ore) AS ore
    FROM public.rapportini_personale rp
    JOIN public.rapportini r ON r.id = rp.rapportino_id
    JOIN public.commessa_budget_voci b ON b.id = rp.lavorazione_id
    WHERE r.commessa_id = _commessa_id AND r.organization_id = _org AND r.stato = 'approvato'
      AND r.archived_at IS NULL AND rp.annullato_at IS NULL
    GROUP BY 1
  ), man AS (
    SELECT b.preventivo_voce_id AS pvid, SUM(rc.costo_totale) AS costo
    FROM public.rapportini_costi rc
    JOIN public.commessa_budget_voci b ON b.id = rc.lavorazione_id
    WHERE rc.commessa_id = _commessa_id AND rc.organization_id = _org AND rc.stato = 'contabilizzato'
    GROUP BY 1
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', lav.pvid,
      'codice', NULLIF(pv.codice,''),
      'descrizione', COALESCE(NULLIF(pv.titolo_breve,''), pv.descrizione),
      'macrovoce', COALESCE(NULLIF(pc.titolo,''), NULLIF(pv.categoria,''), 'Senza macrovoce'),
      'macrovoce_posizione', COALESCE(pc.posizione, 999999),
      'ordine', COALESCE(pv.ordine, 0),
      'ore_previste', lav.ore_prev,
      'ore_fatte', COALESCE(ore.ore, 0)
    ) || CASE WHEN _econ THEN jsonb_build_object(
      'ricavo', COALESCE(pv.importo_netto, pv.totale, 0),
      'completata', COALESCE(lav.completata, false),
      'previsto', jsonb_build_object('manodopera', COALESCE(lav.prev_man,0), 'materiali', COALESCE(lav.prev_mat,0),
         'noli', COALESCE(lav.prev_nol,0), 'subappalti', COALESCE(lav.prev_sub,0), 'altro', COALESCE(lav.prev_alt,0)),
      'reale', jsonb_build_object('manodopera', COALESCE(man.costo,0), 'materiali', COALESCE(lav.real_mat,0),
         'noli', COALESCE(lav.real_nol,0), 'subappalti', COALESCE(lav.real_sub,0), 'altro', COALESCE(lav.real_alt,0))
    ) ELSE '{}'::jsonb END
    ORDER BY COALESCE(pc.posizione, 999999), COALESCE(pv.ordine,0)), '[]'::jsonb)
  INTO _righe
  FROM lav
  LEFT JOIN public.preventivo_voci pv ON pv.id = lav.pvid
  LEFT JOIN public.preventivo_categorie pc ON pc.id = pv.categoria_id
  LEFT JOIN ore ON ore.pvid = lav.pvid
  LEFT JOIN man ON man.pvid = lav.pvid;

  SELECT jsonb_build_object('ore_fatte', COALESCE((
      SELECT SUM(rp.ore) FROM public.rapportini_personale rp JOIN public.rapportini r ON r.id = rp.rapportino_id
      WHERE r.commessa_id = _commessa_id AND r.organization_id = _org AND r.stato = 'approvato'
        AND r.archived_at IS NULL AND rp.annullato_at IS NULL AND rp.lavorazione_id IS NULL), 0))
    || CASE WHEN _econ THEN jsonb_build_object('costo', COALESCE((
      SELECT SUM(rc.costo_totale) FROM public.rapportini_costi rc
      WHERE rc.commessa_id = _commessa_id AND rc.organization_id = _org AND rc.stato = 'contabilizzato'
        AND rc.lavorazione_id IS NULL), 0)) ELSE '{}'::jsonb END
  INTO _na;

  IF _econ THEN
    SELECT jsonb_build_object('previsto', COALESCE(SUM(b.importo_previsto),0), 'costo', COALESCE(SUM(b.importo_sostenuto),0), 'voci', COUNT(*))
    INTO _nc
    FROM public.commessa_budget_voci b
    WHERE b.commessa_id = _commessa_id AND b.organization_id = _org AND b.archived_at IS NULL
      AND b.tipo = 'costo' AND b.preventivo_voce_id IS NULL AND COALESCE(b.fonte,'') <> 'rapportino';
  END IF;

  RETURN jsonb_build_object('economico', _econ,
    'can_complete', public.has_any_role(_org, ARRAY['proprietario','amministratore']::app_role[]),
    'lavorazioni', _righe, 'non_attribuito', _na, 'non_collegati', _nc);
END $$;

CREATE OR REPLACE FUNCTION public.get_consuntivo_lavorazione_dettaglio(_commessa_id uuid, _preventivo_voce_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _org uuid; _econ boolean; _rap jsonb; _costi jsonb;
BEGIN
  _org := public._consuntivo_assert(_commessa_id);
  _econ := public.can_see_econ(_org);

  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'data' DESC), '[]'::jsonb) INTO _rap FROM (
    SELECT jsonb_build_object('id', r.id, 'data', r.data, 'ore', SUM(rp.ore),
      'persone', string_agg(DISTINCT trim(COALESCE(m.nome,'')||' '||COALESCE(m.cognome,'')), ', '))
      || CASE WHEN _econ THEN jsonb_build_object('costo', (
        SELECT COALESCE(SUM(rc.costo_totale),0) FROM public.rapportini_costi rc
        LEFT JOIN public.commessa_budget_voci lb ON lb.id = rc.lavorazione_id
        WHERE rc.rapportino_id = r.id AND rc.stato = 'contabilizzato'
          AND ((_preventivo_voce_id IS NULL AND rc.lavorazione_id IS NULL) OR lb.preventivo_voce_id = _preventivo_voce_id)))
        ELSE '{}'::jsonb END AS x
    FROM public.rapportini r
    JOIN public.rapportini_personale rp ON rp.rapportino_id = r.id AND rp.annullato_at IS NULL
    LEFT JOIN public.commessa_budget_voci b ON b.id = rp.lavorazione_id
    LEFT JOIN public.organization_members m ON m.id = rp.membro_id
    WHERE r.commessa_id = _commessa_id AND r.organization_id = _org AND r.stato = 'approvato' AND r.archived_at IS NULL
      AND ((_preventivo_voce_id IS NULL AND rp.lavorazione_id IS NULL) OR b.preventivo_voce_id = _preventivo_voce_id)
    GROUP BY r.id, r.data
  ) s;

  IF _econ AND _preventivo_voce_id IS NOT NULL THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', b.id, 'categoria', b.categoria, 'descrizione', b.descrizione,
      'previsto', b.importo_previsto, 'reale', b.importo_sostenuto, 'completata', b.completata_at IS NOT NULL) ORDER BY b.posizione), '[]'::jsonb)
    INTO _costi
    FROM public.commessa_budget_voci b
    WHERE b.commessa_id = _commessa_id AND b.organization_id = _org AND b.archived_at IS NULL
      AND b.tipo = 'costo' AND b.preventivo_voce_id = _preventivo_voce_id;
  END IF;

  RETURN jsonb_build_object('rapportini', _rap, 'costi', COALESCE(_costi, '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.set_lavorazione_completata(_commessa_id uuid, _preventivo_voce_id uuid, _completata boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _org uuid; _n int;
BEGIN
  _org := public._consuntivo_assert(_commessa_id);
  IF NOT public.has_any_role(_org, ARRAY['proprietario','amministratore']::app_role[]) THEN
    RAISE EXCEPTION 'Permesso negato' USING ERRCODE='42501';
  END IF;
  UPDATE public.commessa_budget_voci SET
    completata_at = CASE WHEN _completata THEN COALESCE(completata_at, now()) END,
    completata_by = CASE WHEN _completata THEN COALESCE(completata_by, auth.uid()) END
  WHERE commessa_id = _commessa_id AND organization_id = _org AND preventivo_voce_id = _preventivo_voce_id
    AND archived_at IS NULL;
  GET DIAGNOSTICS _n = ROW_COUNT;
  IF _n = 0 THEN RAISE EXCEPTION 'Lavorazione non trovata' USING ERRCODE='P0002'; END IF;
  PERFORM public._log_audit(_org, CASE WHEN _completata THEN 'budget.lavorazione_completata' ELSE 'budget.lavorazione_riaperta' END,
    'commessa_budget_voci', _preventivo_voce_id, jsonb_build_object('commessa_id', _commessa_id, 'voci', _n));
  RETURN _n;
END $$;

REVOKE ALL ON FUNCTION public.get_consuntivo_lavorazioni(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_consuntivo_lavorazione_dettaglio(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_lavorazione_completata(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_consuntivo_lavorazioni(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_consuntivo_lavorazione_dettaglio(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_lavorazione_completata(uuid, uuid, boolean) TO authenticated;