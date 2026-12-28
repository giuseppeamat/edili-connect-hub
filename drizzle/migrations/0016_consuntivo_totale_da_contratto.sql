DO $migration$
DECLARE def text;
BEGIN
  SELECT pg_get_functiondef('public.get_consuntivo_lavorazioni(uuid)'::regprocedure) INTO def;
  IF strpos(def, '''voci'', COUNT(*)') = 0 OR strpos(def, '''non_collegati'', _nc);') = 0 THEN
    RAISE EXCEPTION 'Definizione consuntivo non corrispondente: migrazione interrotta';
  END IF;
  def := replace(def, '''voci'', COUNT(*)', '''voci'', COUNT(*), ''stima'', COALESCE(SUM(GREATEST(COALESCE(b.importo_previsto,0), COALESCE(b.importo_sostenuto,0))),0)');
  def := replace(def, '''non_collegati'', _nc);', '''non_collegati'', _nc) || CASE WHEN _econ THEN (
    SELECT jsonb_build_object(''contratto'', COALESCE(c.importo_contratto,c.importo), ''extra_approvati'', COALESCE(c.extra_approvati,0))
    FROM public.commesse c WHERE c.id = _commessa_id AND c.organization_id = _org
  ) ELSE ''{}''::jsonb END;');
  EXECUTE def;
END $migration$;
REVOKE ALL ON FUNCTION public.get_consuntivo_lavorazioni(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_consuntivo_lavorazioni(uuid) TO authenticated;