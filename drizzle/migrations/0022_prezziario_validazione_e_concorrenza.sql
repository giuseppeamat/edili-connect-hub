-- Limiti coerenti con le voci dei preventivi: descrizioni lunghe mai tagliate.
ALTER TABLE public.prezziario_voci ADD CONSTRAINT prezziario_voci_limiti_preventivo
 CHECK (length(descrizione) <= 10000 AND length(codice) <= 50 AND length(COALESCE(unita_misura, '')) <= 20);
ALTER TABLE public.prezziario_voci ADD CONSTRAINT prezziario_voci_prezzi_finiti
 CHECK (COALESCE(prezzo_listino_cciaa::text, '') NOT IN ('NaN', 'Infinity', '-Infinity')
    AND COALESCE(prezzo_minimo::text, '') NOT IN ('NaN', 'Infinity', '-Infinity')
    AND COALESCE(prezzo_preventivo::text, '') NOT IN ('NaN', 'Infinity', '-Infinity')
    AND COALESCE(prezzo_massimo_sconto::text, '') NOT IN ('NaN', 'Infinity', '-Infinity'));

-- Impronta dell'elenco attivo: usata per bloccare l'import se cambia l'anteprima.
CREATE FUNCTION public._prezziario_revisione(_org uuid)
RETURNS text LANGUAGE sql STABLE SET search_path TO 'public' AS $$
 SELECT md5(COALESCE(string_agg(v.id::text || ':' || v.updated_at::text || ':' || v.ordine::text, '|' ORDER BY v.id), ''))
 FROM public.prezziario_voci v WHERE v.organization_id = _org AND v.archived_at IS NULL
$$;
REVOKE ALL ON FUNCTION public._prezziario_revisione(uuid) FROM PUBLIC, anon, authenticated;

DO $$
DECLARE d text; old text;
BEGIN
 old := pg_get_functiondef('public.get_prezziario(boolean)'::regprocedure);
 d := replace(old, '''can_manage'', _manage, ''voci'', _voci', '''can_manage'', _manage, ''voci'', _voci, ''revisione'', public._prezziario_revisione(_org)');
 IF d=old THEN RAISE EXCEPTION 'Definizione lettura prezziario inattesa'; END IF;
 EXECUTE d;

 old := pg_get_functiondef('public.save_prezziario_voce(uuid,timestamptz,text,text,text,text,numeric,numeric,numeric,numeric)'::regprocedure);
 d := replace(old, 'PERFORM public._assert_can_manage_catalogo(_org);', 'PERFORM public._assert_can_manage_catalogo(_org); PERFORM pg_advisory_xact_lock(hashtextextended(''prezziario:'' || _org::text, 0));');
 d := replace(d, 'length(_desc) > 20000', 'length(_desc) > 10000');
 d := replace(d, 'max 20.000 caratteri', 'max 10.000 caratteri');
 d := replace(d, 'length(_cod) > 60', 'length(_cod) > 50');
 d := replace(d, 'max 60 caratteri', 'max 50 caratteri');
 d := replace(d, 'length(_um) > 30', 'length(_um) > 20');
 d := replace(d, 'max 30 caratteri', 'max 20 caratteri');
 d := replace(d, 'IF _econ AND (COALESCE(_prezzo_listino_cciaa,0) < 0', 'IF _econ AND (COALESCE(_prezzo_listino_cciaa::text, '''') IN (''NaN'',''Infinity'',''-Infinity'') OR COALESCE(_prezzo_minimo::text, '''') IN (''NaN'',''Infinity'',''-Infinity'') OR COALESCE(_prezzo_preventivo::text, '''') IN (''NaN'',''Infinity'',''-Infinity'') OR COALESCE(_prezzo_massimo_sconto::text, '''') IN (''NaN'',''Infinity'',''-Infinity'') OR COALESCE(_prezzo_listino_cciaa,0) < 0');
 IF d=old THEN RAISE EXCEPTION 'Definizione salvataggio prezziario inattesa'; END IF;
 EXECUTE d;

 old := pg_get_functiondef('public.archive_prezziario_voce(uuid,timestamptz,boolean)'::regprocedure);
 d := replace(old, 'PERFORM public._assert_can_manage_catalogo(_org);', 'PERFORM public._assert_can_manage_catalogo(_org); PERFORM pg_advisory_xact_lock(hashtextextended(''prezziario:'' || _org::text, 0));');
 IF d=old THEN RAISE EXCEPTION 'Definizione archiviazione prezziario inattesa'; END IF;
 EXECUTE d;

 old := pg_get_functiondef('public.import_prezziario(jsonb,boolean,jsonb)'::regprocedure);
 d := replace(old, 'length(i.descrizione) > 20000', 'length(i.descrizione) > 10000');
 d := replace(d, 'length(i.codice) > 60', 'length(i.codice) > 50');
 d := replace(d, 'length(COALESCE(i.unita_misura, '''')) > 30', 'length(COALESCE(i.unita_misura, '''')) > 20');
 d := replace(d, 'OR COALESCE(i.p_cciaa, 0) < 0', 'OR COALESCE(i.p_cciaa::text, '''') IN (''NaN'',''Infinity'',''-Infinity'') OR COALESCE(i.p_min::text, '''') IN (''NaN'',''Infinity'',''-Infinity'') OR COALESCE(i.p_prev::text, '''') IN (''NaN'',''Infinity'',''-Infinity'') OR COALESCE(i.p_max::text, '''') IN (''NaN'',''Infinity'',''-Infinity'') OR COALESCE(i.p_cciaa, 0) < 0');
 d := replace(d, 'PERFORM pg_advisory_xact_lock(hashtextextended(''prezziario:'' || _org::text, 0));',
 'PERFORM pg_advisory_xact_lock(hashtextextended(''prezziario:'' || _org::text, 0));
  IF _atteso IS NULL OR (_atteso->>''revisione'') IS DISTINCT FROM public._prezziario_revisione(_org) THEN
    RAISE EXCEPTION ''Il prezziario è cambiato dopo l''''anteprima. Ricarica il file e controlla di nuovo prima di confermare.'' USING ERRCODE=''40001'';
  END IF;');
 IF d=old OR position('_atteso->>''revisione''' in d)=0 THEN RAISE EXCEPTION 'Definizione import prezziario inattesa'; END IF;
 EXECUTE d;

 old := pg_get_functiondef('public.add_voci_da_prezziario_preventivo(uuid,uuid,text,jsonb)'::regprocedure);
 d := replace(old, 'IF _q <= 0 THEN', 'IF _q <= 0 OR _q > 99999999 OR _q::text IN (''NaN'',''Infinity'',''-Infinity'') THEN');
 d := replace(d, 'IF _prezzo < 0 THEN', 'IF _prezzo < 0 OR _prezzo > 9999999999 OR _prezzo::text IN (''NaN'',''Infinity'',''-Infinity'') THEN');
 IF d=old THEN RAISE EXCEPTION 'Definizione aggiunta prezziario inattesa'; END IF;
 EXECUTE d;
END $$;