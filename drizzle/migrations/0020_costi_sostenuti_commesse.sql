CREATE OR REPLACE FUNCTION public.get_costi_sostenuti_commesse(_commessa_ids uuid[] DEFAULT NULL)
RETURNS TABLE(
  commessa_id uuid,
  economico boolean,
  budget_modalita text,
  manodopera numeric,
  materiali numeric,
  subappalti numeric,
  altri_costi numeric,
  totale numeric,
  rapportini_non_approvati integer,
  ore_non_approvate numeric
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE _org uuid; _econ boolean;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  _econ := COALESCE(public.can_see_econ(_org), false);

  RETURN QUERY
  WITH cc AS (
    SELECT c.id, c.budget_modalita AS modalita, COALESCE(c.costi_sostenuti, 0) AS registrati
    FROM public.commesse c
    WHERE c.organization_id = _org
      AND (_commessa_ids IS NULL OR c.id = ANY(_commessa_ids))
      AND public.can_access_commessa(c.id)
  ),
  mo AS (
    SELECT rc.commessa_id AS cid, SUM(rc.costo_totale) AS v
    FROM public.rapportini_costi rc
    JOIN public.rapportini r ON r.id = rc.rapportino_id
    WHERE _econ AND rc.organization_id = _org
      AND rc.stato = 'contabilizzato' AND rc.stornato_at IS NULL
      AND r.archived_at IS NULL AND r.stato <> 'annullato'
      AND rc.commessa_id IN (SELECT id FROM cc)
    GROUP BY rc.commessa_id
  ),
  ma AS (
    SELECT b.commessa_id AS cid, SUM(b.imponibile) AS v
    FROM public.rapportini_bolle b
    LEFT JOIN public.rapportini r ON r.id = b.rapportino_id
    WHERE _econ AND b.organization_id = _org
      AND b.stato <> 'annullata' AND b.archived_at IS NULL
      AND (r.id IS NULL OR (r.archived_at IS NULL AND r.stato <> 'annullato'))
      AND b.commessa_id IN (SELECT id FROM cc)
    GROUP BY b.commessa_id
  ),
  su AS (
    SELECT s.commessa_id AS cid, SUM(s.importo_congelato) AS v
    FROM public.rapportini_subappaltatori s
    JOIN public.rapportini r ON r.id = s.rapportino_id
    WHERE _econ AND s.organization_id = _org
      AND s.annullato_at IS NULL
      AND r.archived_at IS NULL AND r.stato <> 'annullato'
      AND s.commessa_id IN (SELECT id FROM cc)
    GROUP BY s.commessa_id
  ),
  pe AS (
    SELECT r.commessa_id AS cid, COUNT(*)::int AS n, COALESCE(SUM(r.ore), 0) AS ore
    FROM public.rapportini r
    WHERE r.organization_id = _org
      AND r.archived_at IS NULL AND r.stato IN ('bozza', 'inviato')
      AND r.commessa_id IN (SELECT id FROM cc)
    GROUP BY r.commessa_id
  ),
  x AS (
    SELECT cc.id, cc.modalita,
           COALESCE(mo.v, 0) AS mo, COALESCE(ma.v, 0) AS ma, COALESCE(su.v, 0) AS su,
           CASE WHEN cc.modalita = 'analitico'
                THEN GREATEST(cc.registrati - COALESCE(mo.v, 0), 0)
                ELSE cc.registrati END AS altri,
           COALESCE(pe.n, 0) AS n, COALESCE(pe.ore, 0) AS ore
    FROM cc
    LEFT JOIN mo ON mo.cid = cc.id
    LEFT JOIN ma ON ma.cid = cc.id
    LEFT JOIN su ON su.cid = cc.id
    LEFT JOIN pe ON pe.cid = cc.id
  )
  SELECT x.id, _econ,
         CASE WHEN _econ THEN x.modalita END,
         CASE WHEN _econ THEN round(x.mo, 2) END,
         CASE WHEN _econ THEN round(x.ma, 2) END,
         CASE WHEN _econ THEN round(x.su, 2) END,
         CASE WHEN _econ THEN round(x.altri, 2) END,
         CASE WHEN _econ THEN round(x.mo + x.ma + x.su + x.altri, 2) END,
         x.n, round(x.ore, 2)
  FROM x;
END $function$;

REVOKE ALL ON FUNCTION public.get_costi_sostenuti_commesse(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_costi_sostenuti_commesse(uuid[]) TO authenticated, service_role;

-- Riepilogo "Costi dai rapportini": stesse esclusioni della lettura unica.
CREATE OR REPLACE FUNCTION public.get_commessa_costi_extra(_commessa_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE org uuid; ma numeric := 0; su numeric := 0; mo numeric := 0; per_cant jsonb;
BEGIN
  SELECT organization_id INTO org FROM public.commesse WHERE id = _commessa_id;
  IF org IS NULL OR org <> public.current_organization_id() THEN RAISE EXCEPTION 'Commessa non trovata'; END IF;
  IF NOT public.can_access_commessa(_commessa_id) THEN RAISE EXCEPTION 'Accesso negato alla commessa'; END IF;
  IF NOT public.can_see_econ(org) THEN RETURN jsonb_build_object('visibile', false); END IF;

  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'cantiere'), '[]'::jsonb),
         COALESCE(SUM((x->>'materiali')::numeric), 0),
         COALESCE(SUM((x->>'subappalti')::numeric), 0),
         COALESCE(SUM((x->>'manodopera')::numeric), 0)
    INTO per_cant, ma, su, mo
  FROM (
    SELECT jsonb_build_object(
             'cantiere_id', t.cantiere_id,
             'cantiere', COALESCE(k.nome, 'Senza cantiere'),
             'materiali', round(SUM(t.ma),2),
             'subappalti', round(SUM(t.su),2),
             'manodopera', round(SUM(t.mo),2),
             'totale', round(SUM(t.ma + t.su + t.mo),2)) AS x
    FROM (
      SELECT b.cantiere_id, SUM(b.imponibile) AS ma, 0::numeric AS su, 0::numeric AS mo
        FROM public.rapportini_bolle b
        LEFT JOIN public.rapportini r ON r.id = b.rapportino_id
        WHERE b.commessa_id = _commessa_id AND b.stato <> 'annullata' AND b.archived_at IS NULL
          AND (r.id IS NULL OR (r.archived_at IS NULL AND r.stato <> 'annullato'))
        GROUP BY b.cantiere_id
      UNION ALL
      SELECT s.cantiere_id, 0, SUM(s.importo_congelato), 0
        FROM public.rapportini_subappaltatori s
        JOIN public.rapportini r ON r.id = s.rapportino_id
        WHERE s.commessa_id = _commessa_id AND s.annullato_at IS NULL
          AND r.archived_at IS NULL AND r.stato <> 'annullato'
        GROUP BY s.cantiere_id
      UNION ALL
      SELECT rc.cantiere_id, 0, 0, SUM(rc.costo_totale)
        FROM public.rapportini_costi rc
        JOIN public.rapportini r ON r.id = rc.rapportino_id
        WHERE rc.commessa_id = _commessa_id AND rc.stato = 'contabilizzato' AND rc.stornato_at IS NULL
          AND r.archived_at IS NULL AND r.stato <> 'annullato'
        GROUP BY rc.cantiere_id
    ) t
    LEFT JOIN public.cantieri k ON k.id = t.cantiere_id
    GROUP BY t.cantiere_id, k.nome
  ) agg;

  RETURN jsonb_build_object('visibile', true, 'materiali', round(ma,2),
    'subappalti', round(su,2), 'manodopera', round(mo,2),
    'totale', round(ma + su + mo, 2), 'per_cantiere', per_cant);
END $function$;