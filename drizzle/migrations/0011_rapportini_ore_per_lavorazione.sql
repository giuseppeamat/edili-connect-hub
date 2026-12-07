-- C1: ore per lavorazione nel rapportino (righe persona–ore–lavorazione)

ALTER TABLE public.rapportini_personale
  ADD COLUMN IF NOT EXISTS lavorazione_id uuid NULL REFERENCES public.commessa_budget_voci(id) ON DELETE SET NULL;
ALTER TABLE public.rapportini_costi
  ADD COLUMN IF NOT EXISTS lavorazione_id uuid NULL REFERENCES public.commessa_budget_voci(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.rapportini_personale.lavorazione_id IS 'Lavorazione (voce di budget collegata alla sottovoce del preventivo); NULL = non attribuito a lavorazione';
COMMENT ON COLUMN public.rapportini_costi.lavorazione_id IS 'Lavorazione a cui è attribuito il costo manodopera della riga; NULL = non attribuito';

-- La stessa persona può comparire su più righe (lavorazioni diverse)
DROP INDEX IF EXISTS public.uq_rp_rapportino_membro;
CREATE INDEX IF NOT EXISTS idx_rp_rapportino_membro ON public.rapportini_personale (rapportino_id, membro_id) WHERE annullato_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_rp_lavorazione ON public.rapportini_personale (lavorazione_id) WHERE lavorazione_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rc_lavorazione ON public.rapportini_costi (lavorazione_id) WHERE lavorazione_id IS NOT NULL;

-- Etichetta leggibile della lavorazione (codice — descrizione della sottovoce)
CREATE OR REPLACE FUNCTION public._lavorazione_label(_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT NULLIF(TRIM(
    COALESCE(NULLIF(COALESCE(pv.codice, b.codice), '') || ' — ', '') ||
    COALESCE(NULLIF(pv.descrizione, ''), b.descrizione, '')), '')
  FROM public.commessa_budget_voci b
  LEFT JOIN public.preventivo_voci pv ON pv.id = b.preventivo_voce_id
  WHERE b.id = _id
$$;
REVOKE ALL ON FUNCTION public._lavorazione_label(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._lavorazione_label(uuid) TO service_role;

-- Vincolo: la lavorazione appartiene alla stessa azienda e commessa del rapportino
CREATE OR REPLACE FUNCTION public._rp_check_lavorazione()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _b public.commessa_budget_voci%ROWTYPE; _comm uuid;
BEGIN
  IF NEW.lavorazione_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO _b FROM public.commessa_budget_voci WHERE id = NEW.lavorazione_id;
  SELECT commessa_id INTO _comm FROM public.rapportini WHERE id = NEW.rapportino_id;
  IF _b.id IS NULL OR _b.organization_id IS DISTINCT FROM NEW.organization_id
     OR _b.commessa_id IS DISTINCT FROM _comm OR _b.tipo <> 'costo' OR _b.preventivo_voce_id IS NULL THEN
    RAISE EXCEPTION 'La lavorazione selezionata non appartiene alla commessa del rapportino' USING ERRCODE='22023';
  END IF;
  IF _b.archived_at IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.lavorazione_id IS DISTINCT FROM OLD.lavorazione_id) THEN
    RAISE EXCEPTION 'Lavorazione archiviata: non selezionabile' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._rp_check_lavorazione() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS trg_rp_check_lavorazione ON public.rapportini_personale;
CREATE TRIGGER trg_rp_check_lavorazione BEFORE INSERT OR UPDATE OF lavorazione_id ON public.rapportini_personale
  FOR EACH ROW EXECUTE FUNCTION public._rp_check_lavorazione();

-- Vincolo: massimo 24 ore per persona nel rapportino (somma delle sue righe), verificato a fine transazione
CREATE OR REPLACE FUNCTION public._rp_check_ore_persona()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _tot numeric; _nome text;
BEGIN
  IF NEW.annullato_at IS NOT NULL THEN RETURN NULL; END IF;
  SELECT COALESCE(SUM(ore), 0) INTO _tot FROM public.rapportini_personale
    WHERE rapportino_id = NEW.rapportino_id AND membro_id = NEW.membro_id AND annullato_at IS NULL;
  IF _tot > 24 THEN
    SELECT TRIM(COALESCE(nome,'') || ' ' || COALESCE(cognome,'')) INTO _nome FROM public.organization_members WHERE id = NEW.membro_id;
    RAISE EXCEPTION 'Ore non valide: % ha % ore nel giorno, massimo 24 per persona', COALESCE(_nome, 'una persona'), _tot USING ERRCODE='22023';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public._rp_check_ore_persona() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS trg_rp_ore_persona ON public.rapportini_personale;
CREATE CONSTRAINT TRIGGER trg_rp_ore_persona AFTER INSERT OR UPDATE OF ore, membro_id, annullato_at ON public.rapportini_personale
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public._rp_check_ore_persona();

-- Validazione righe (persona, ore, lavorazione); restituisce numero righe e ore totali
CREATE OR REPLACE FUNCTION public._rp_valida_righe(_org uuid, _righe jsonb)
RETURNS TABLE(n integer, ore_tot numeric) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _el jsonb; _membro uuid; _ore numeric; _mans text; _m public.organization_members%ROWTYPE;
  _rid uuid; _ids uuid[] := ARRAY[]::uuid[]; _n int := 0; _tot numeric := 0; _p record;
BEGIN
  IF _righe IS NULL OR jsonb_typeof(_righe) <> 'array' THEN
    RAISE EXCEPTION 'Righe personale non valide' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(_righe) > 200 THEN
    RAISE EXCEPTION 'Troppe righe nel rapportino (max 200)' USING ERRCODE='22023';
  END IF;
  FOR _el IN SELECT * FROM jsonb_array_elements(_righe) LOOP
    _membro := NULLIF(_el->>'membro_id','')::uuid;
    _ore := NULLIF(_el->>'ore','')::numeric;
    _mans := NULLIF(btrim(COALESCE(_el->>'mansione','')),'');
    _rid := NULLIF(_el->>'id','')::uuid;
    PERFORM NULLIF(_el->>'lavorazione_id','')::uuid;
    IF _membro IS NULL THEN RAISE EXCEPTION 'Persona non selezionata' USING ERRCODE='22023'; END IF;
    IF _ore IS NULL OR _ore <= 0 THEN RAISE EXCEPTION 'Ore non valide: devono essere maggiori di zero' USING ERRCODE='22023'; END IF;
    IF _ore > 24 THEN RAISE EXCEPTION 'Ore non valide: massimo 24 per persona' USING ERRCODE='22023'; END IF;
    IF _mans IS NOT NULL AND length(_mans) > 100 THEN
      RAISE EXCEPTION 'Mansione troppo lunga (max 100 caratteri)' USING ERRCODE='22023';
    END IF;
    IF _rid IS NOT NULL THEN
      IF _rid = ANY(_ids) THEN RAISE EXCEPTION 'La stessa riga è stata inserita due volte' USING ERRCODE='22023'; END IF;
      _ids := array_append(_ids, _rid);
    END IF;
    SELECT * INTO _m FROM public.organization_members WHERE id = _membro;
    IF NOT FOUND OR _m.organization_id <> _org THEN
      RAISE EXCEPTION 'Persona non trovata nell''organizzazione' USING ERRCODE='42501';
    END IF;
    IF _m.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Persona archiviata: non selezionabile' USING ERRCODE='22023';
    END IF;
    _n := _n + 1; _tot := _tot + _ore;
  END LOOP;
  FOR _p IN
    SELECT (e->>'membro_id')::uuid AS membro_id, SUM((e->>'ore')::numeric) AS ore
    FROM jsonb_array_elements(_righe) e GROUP BY 1 HAVING SUM((e->>'ore')::numeric) > 24
  LOOP
    SELECT * INTO _m FROM public.organization_members WHERE id = _p.membro_id;
    RAISE EXCEPTION 'Ore non valide: % ha % ore nel giorno, massimo 24 per persona',
      TRIM(COALESCE(_m.nome,'') || ' ' || COALESCE(_m.cognome,'')), _p.ore USING ERRCODE='22023';
  END LOOP;
  IF _tot > 240 THEN
    RAISE EXCEPTION 'Ore non valide: inserite % ore, massimo consentito 240', _tot USING ERRCODE='22023';
  END IF;
  RETURN QUERY SELECT _n, _tot;
END $$;
REVOKE ALL ON FUNCTION public._rp_valida_righe(uuid, jsonb) FROM public, anon, authenticated;

-- Applica le righe: aggiorna per id (o persona+lavorazione), inserisce le nuove, storna e annulla le rimosse
CREATE OR REPLACE FUNCTION public._rp_apply_righe(_rap_id uuid, _org uuid, _righe jsonb, _motivo text, _allow_recalc boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid(); _el jsonb; _rid uuid; _membro uuid; _ore numeric; _nota text; _mans text; _lav uuid;
  _ex public.rapportini_personale%ROWTYPE; _kept uuid[] := ARRAY[]::uuid[]; _new uuid; _riga record; _rim int := 0;
BEGIN
  FOR _el IN SELECT * FROM jsonb_array_elements(_righe) LOOP
    _rid := NULLIF(_el->>'id','')::uuid;
    _membro := NULLIF(_el->>'membro_id','')::uuid;
    _ore := NULLIF(_el->>'ore','')::numeric;
    _nota := NULLIF(btrim(COALESCE(_el->>'nota','')),'');
    _mans := NULLIF(btrim(COALESCE(_el->>'mansione','')),'');
    _lav := NULLIF(_el->>'lavorazione_id','')::uuid;
    _ex := NULL;
    IF _rid IS NOT NULL THEN
      SELECT * INTO _ex FROM public.rapportini_personale
        WHERE id = _rid AND rapportino_id = _rap_id AND annullato_at IS NULL FOR UPDATE;
      IF _ex.id IS NULL THEN
        RAISE EXCEPTION 'Riga personale non trovata: ricarica il rapportino' USING ERRCODE='22023';
      END IF;
    ELSE
      SELECT * INTO _ex FROM public.rapportini_personale
        WHERE rapportino_id = _rap_id AND membro_id = _membro AND annullato_at IS NULL
          AND lavorazione_id IS NOT DISTINCT FROM _lav AND NOT (id = ANY(_kept))
        ORDER BY created_at, id LIMIT 1 FOR UPDATE;
    END IF;

    IF _ex.id IS NOT NULL THEN
      IF _ex.id = ANY(_kept) THEN
        RAISE EXCEPTION 'La stessa riga è stata inserita due volte' USING ERRCODE='22023';
      END IF;
      IF _ex.stato_contabilizzazione = 'contabilizzato' AND (
           _ex.ore IS DISTINCT FROM _ore OR _ex.membro_id IS DISTINCT FROM _membro
           OR _ex.lavorazione_id IS DISTINCT FROM _lav) THEN
        IF NOT _allow_recalc THEN
          RAISE EXCEPTION 'Ore già contabilizzate: serve un ricalcolo controllato per modificarle' USING ERRCODE='22023';
        END IF;
        PERFORM public._storna_riga_personale(_ex.id, COALESCE(_motivo, 'Ricalcolo controllato ore'), false);
        UPDATE public.rapportini_personale SET
          membro_id = _membro, ore = _ore, nota = _nota, mansione = _mans, lavorazione_id = _lav, updated_by = _me,
          stato_contabilizzazione = 'da_contabilizzare',
          tariffa_id = NULL, tariffa_oraria_congelata = NULL, costo_congelato = NULL,
          contabilizzato_at = NULL, errore_contabilizzazione = NULL
          WHERE id = _ex.id;
        PERFORM public._log_audit(_org, 'ore_personale_modificate', 'rapportini_personale', _ex.id,
          jsonb_build_object('rapportino_id', _rap_id, 'ore_prima', _ex.ore, 'ore_dopo', _ore,
            'lavorazione_prima', _ex.lavorazione_id, 'lavorazione_dopo', _lav));
      ELSE
        UPDATE public.rapportini_personale SET
          membro_id = _membro, ore = _ore, nota = _nota, mansione = _mans, lavorazione_id = _lav, updated_by = _me
          WHERE id = _ex.id;
      END IF;
      _new := _ex.id;
    ELSE
      INSERT INTO public.rapportini_personale (
        organization_id, rapportino_id, membro_id, ore, nota, mansione, lavorazione_id, created_by, updated_by
      ) VALUES (_org, _rap_id, _membro, _ore, _nota, _mans, _lav, _me, _me)
      RETURNING id INTO _new;
      PERFORM public._log_audit(_org, 'personale_aggiunto_rapportino', 'rapportini_personale', _new,
        jsonb_build_object('rapportino_id', _rap_id, 'membro_id', _membro, 'ore', _ore, 'lavorazione_id', _lav));
    END IF;
    _kept := array_append(_kept, _new);
  END LOOP;

  FOR _riga IN
    SELECT id FROM public.rapportini_personale
    WHERE rapportino_id = _rap_id AND annullato_at IS NULL AND NOT (id = ANY(_kept))
  LOOP
    PERFORM public._storna_riga_personale(_riga.id, COALESCE(_motivo, 'Riga rimossa dal rapportino'), true);
    _rim := _rim + 1;
  END LOOP;
  RETURN _rim;
END $$;
REVOKE ALL ON FUNCTION public._rp_apply_righe(uuid, uuid, jsonb, text, boolean) FROM public, anon, authenticated;

-- Salvataggio righe personale (persona–ore–lavorazione)
CREATE OR REPLACE FUNCTION public.save_rapportino_personale(_rapportino_id uuid, _righe jsonb, _allow_recalc boolean DEFAULT false)
 RETURNS TABLE(righe_totali integer, contabilizzate integer, tariffa_mancante integer, conflitto integer, rimosse integer, ore_totali numeric)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _me UUID := auth.uid(); _org UUID; _rap public.rapportini%ROWTYPE;
  _riga RECORD; _rimosse INT := 0; _tot NUMERIC(8,2); _had_rows BOOLEAN := false;
  _prima_op JSONB; _prima_ec JSONB; _dopo_op JSONB; _dopo_ec JSONB;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  SELECT * INTO _rap FROM public.rapportini WHERE id = _rapportino_id FOR UPDATE;
  IF NOT FOUND OR _rap.organization_id <> _org THEN
    RAISE EXCEPTION 'Rapportino non trovato' USING ERRCODE='42501';
  END IF;
  PERFORM public._assert_can_edit_rapportino(_rap, _me);
  PERFORM public._rp_valida_righe(_org, _righe);

  SELECT EXISTS(SELECT 1 FROM public.rapportini_personale WHERE rapportino_id = _rapportino_id) INTO _had_rows;
  IF _rap.stato <> 'bozza' OR _had_rows THEN
    SELECT operativo, economico INTO _prima_op, _prima_ec FROM public._rap_snapshot(_rapportino_id);
  END IF;

  _rimosse := public._rp_apply_righe(_rapportino_id, _org, _righe, NULL, _allow_recalc);

  FOR _riga IN
    SELECT id FROM public.rapportini_personale
    WHERE rapportino_id = _rapportino_id AND annullato_at IS NULL AND stato_contabilizzazione <> 'contabilizzato'
  LOOP
    PERFORM public._contabilizza_riga_personale(_riga.id);
  END LOOP;

  SELECT COALESCE(SUM(ore),0)::numeric(8,2) INTO _tot FROM public.rapportini_personale
    WHERE rapportino_id = _rapportino_id AND annullato_at IS NULL;
  IF _tot > 240 THEN
    RAISE EXCEPTION 'Ore non valide: massimo 240 ore totali per rapportino' USING ERRCODE='22023';
  END IF;
  IF _tot > 0 THEN
    UPDATE public.rapportini SET ore = _tot WHERE id = _rapportino_id;
  END IF;

  IF _prima_op IS NOT NULL THEN
    SELECT operativo, economico INTO _dopo_op, _dopo_ec FROM public._rap_snapshot(_rapportino_id);
    IF _prima_op IS DISTINCT FROM _dopo_op OR _prima_ec IS DISTINCT FROM _dopo_ec THEN
      INSERT INTO public.rapportini_modifiche (
        organization_id, rapportino_id, modificato_da, modificato_at, motivo, prima, dopo, prima_economico, dopo_economico
      ) VALUES (_org, _rapportino_id, _me, now(), NULL, _prima_op, _dopo_op, _prima_ec, _dopo_ec);
    END IF;
  END IF;

  RETURN QUERY
  SELECT COUNT(*)::int,
         COUNT(*) FILTER (WHERE stato_contabilizzazione = 'contabilizzato')::int,
         COUNT(*) FILTER (WHERE stato_contabilizzazione = 'tariffa_mancante')::int,
         COUNT(*) FILTER (WHERE stato_contabilizzazione = 'conflitto_tariffa')::int,
         _rimosse,
         COALESCE(SUM(ore),0)::numeric
  FROM public.rapportini_personale
  WHERE rapportino_id = _rapportino_id AND annullato_at IS NULL;
END $function$;

-- Lettura righe personale con lavorazione
DROP FUNCTION IF EXISTS public.get_rapportino_personale(uuid);
CREATE FUNCTION public.get_rapportino_personale(_rapportino_id uuid)
 RETURNS TABLE(id uuid, membro_id uuid, membro_nome text, membro_qualifica text, mansione text, ore numeric, nota text,
   stato_contabilizzazione text, errore_contabilizzazione text, tariffa_oraria_congelata numeric, costo_congelato numeric,
   contabilizzato_at timestamp with time zone, annullato_at timestamp with time zone, can_see_costs boolean,
   lavorazione_id uuid, lavorazione_label text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _org UUID; _econ BOOLEAN; _ok INT;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  SELECT 1 INTO _ok FROM public.rapportini r WHERE r.id = _rapportino_id AND r.organization_id = _org;
  IF _ok IS NULL THEN RAISE EXCEPTION 'Rapportino non trovato' USING ERRCODE='42501'; END IF;
  _econ := public._rp_can_see_costs(_org);
  RETURN QUERY
  SELECT rp.id, rp.membro_id,
         TRIM(COALESCE(m.nome,'') || ' ' || COALESCE(m.cognome,'')),
         m.qualifica, rp.mansione, rp.ore, rp.nota, rp.stato_contabilizzazione, rp.errore_contabilizzazione,
         CASE WHEN _econ THEN rp.tariffa_oraria_congelata ELSE NULL END,
         CASE WHEN _econ THEN rp.costo_congelato ELSE NULL END,
         rp.contabilizzato_at, rp.annullato_at, _econ,
         rp.lavorazione_id, public._lavorazione_label(rp.lavorazione_id)
  FROM public.rapportini_personale rp
  JOIN public.organization_members m ON m.id = rp.membro_id
  WHERE rp.rapportino_id = _rapportino_id AND rp.organization_id = _org
  ORDER BY rp.annullato_at NULLS FIRST, m.cognome, m.nome, rp.created_at, rp.id;
END $function$;
REVOKE ALL ON FUNCTION public.get_rapportino_personale(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_rapportino_personale(uuid) TO authenticated, service_role;

-- Lavorazioni selezionabili della commessa (nessun valore economico)
CREATE OR REPLACE FUNCTION public.get_lavorazioni_commessa(_commessa_id uuid)
RETURNS TABLE(id uuid, preventivo_voce_id uuid, codice text, descrizione text, macrovoce text,
  macrovoce_posizione integer, voce_ordine integer, unita_misura text, quantita numeric, ore_previste numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _org uuid;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  IF NOT EXISTS (SELECT 1 FROM public.commesse c WHERE c.id = _commessa_id AND c.organization_id = _org)
     OR NOT public.can_access_commessa(_commessa_id) THEN
    RAISE EXCEPTION 'Commessa non trovata' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
  SELECT x.id, x.preventivo_voce_id, x.codice, x.descrizione, x.macrovoce, x.macrovoce_posizione, x.voce_ordine,
         x.unita_misura, x.quantita, x.ore_previste
  FROM (
    SELECT DISTINCT ON (b.preventivo_voce_id)
      b.id, b.preventivo_voce_id,
      NULLIF(COALESCE(pv.codice, b.codice), '') AS codice,
      COALESCE(NULLIF(pv.descrizione, ''), b.descrizione) AS descrizione,
      COALESCE(NULLIF(pc.titolo, ''), NULLIF(pv.categoria, ''), 'Senza macrovoce') AS macrovoce,
      COALESCE(pc.posizione, 999999)::int AS macrovoce_posizione,
      COALESCE(pv.ordine, 0)::int AS voce_ordine,
      COALESCE(pv.unita_misura, b.unita_misura) AS unita_misura,
      pv.quantita,
      (SELECT SUM(o.ore_previste) FROM public.commessa_budget_voci o
        WHERE o.commessa_id = b.commessa_id AND o.preventivo_voce_id = b.preventivo_voce_id
          AND o.archived_at IS NULL) AS ore_previste
    FROM public.commessa_budget_voci b
    LEFT JOIN public.preventivo_voci pv ON pv.id = b.preventivo_voce_id
    LEFT JOIN public.preventivo_categorie pc ON pc.id = pv.categoria_id
    WHERE b.commessa_id = _commessa_id AND b.organization_id = _org AND b.tipo = 'costo'
      AND b.archived_at IS NULL AND b.preventivo_voce_id IS NOT NULL
    ORDER BY b.preventivo_voce_id, (b.categoria = 'manodopera') DESC, b.posizione, b.created_at, b.id
  ) x
  ORDER BY x.macrovoce_posizione, x.macrovoce, x.voce_ordine, x.descrizione;
END $$;
REVOKE ALL ON FUNCTION public.get_lavorazioni_commessa(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_lavorazioni_commessa(uuid) TO authenticated, service_role;

-- _contabilizza_riga_personale: patch mirata (righe con lavorazione)
DO $do$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = '_contabilizza_riga_personale';
  IF position($o$'costo', _costo, 'costo_id', _cost_id));$o$ IN d) = 0 THEN RAISE EXCEPTION '_contabilizza_riga_personale: blocco 1 non trovato'; END IF;
  d := replace(d, $o$'costo', _costo, 'costo_id', _cost_id));$o$, $n$'costo', _costo, 'costo_id', _cost_id, 'lavorazione_id', _r.lavorazione_id));$n$);
  IF position($o$'contabilizzato', _periodo, COALESCE(_me, _r.created_by)$o$ IN d) = 0 THEN RAISE EXCEPTION '_contabilizza_riga_personale: blocco 2 non trovato'; END IF;
  d := replace(d, $o$'contabilizzato', _periodo, COALESCE(_me, _r.created_by)$o$, $n$'contabilizzato', _periodo, COALESCE(_me, _r.created_by), _r.lavorazione_id$n$);
  IF position($o$stato, periodo_riferimento, contabilizzato_by$o$ IN d) = 0 THEN RAISE EXCEPTION '_contabilizza_riga_personale: blocco 3 non trovato'; END IF;
  d := replace(d, $o$stato, periodo_riferimento, contabilizzato_by$o$, $n$stato, periodo_riferimento, contabilizzato_by, lavorazione_id$n$);
  EXECUTE d;
END $do$;

-- _rap_snapshot: righe con id riga e lavorazione (operativo ed economico)
DO $do$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = '_rap_snapshot';
  IF position($o$        'ore', rp.ore,
        'mansione', rp.mansione,$o$ IN d) = 0 THEN RAISE EXCEPTION '_rap_snapshot: blocco operativo non trovato'; END IF;
  d := replace(d, $o$        'ore', rp.ore,
        'mansione', rp.mansione,$o$, $n$        'ore', rp.ore,
        'riga_id', rp.id,
        'lavorazione_id', rp.lavorazione_id,
        'lavorazione_label', public._lavorazione_label(rp.lavorazione_id),
        'mansione', rp.mansione,$n$);
  IF position($o$        'ore', rp.ore,
        'tariffa_oraria', rp.tariffa_oraria_congelata,$o$ IN d) = 0 THEN RAISE EXCEPTION '_rap_snapshot: blocco economico non trovato'; END IF;
  d := replace(d, $o$        'ore', rp.ore,
        'tariffa_oraria', rp.tariffa_oraria_congelata,$o$, $n$        'ore', rp.ore,
        'riga_id', rp.id,
        'lavorazione_label', public._lavorazione_label(rp.lavorazione_id),
        'tariffa_oraria', rp.tariffa_oraria_congelata,$n$);
  IF position('ORDER BY m.cognome, m.nome, rp.membro_id' IN d) = 0 THEN RAISE EXCEPTION '_rap_snapshot: ordinamento non trovato'; END IF;
  d := replace(d, 'ORDER BY m.cognome, m.nome, rp.membro_id', 'ORDER BY m.cognome, m.nome, rp.membro_id, rp.created_at, rp.id');
  EXECUTE d;
END $do$;

-- preview_correggi_rapportino: righe identificate per id, con lavorazione
DO $do$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'preview_correggi_rapportino';
  IF position($o$        'membro_nome', _m_nome,$o$ IN d) = 0 THEN RAISE EXCEPTION 'preview_correggi_rapportino: blocco 1 non trovato'; END IF;
  d := replace(d, $o$        'membro_nome', _m_nome,$o$, $n$        'membro_nome', _m_nome,
        'lavorazione_label', public._lavorazione_label(NULLIF(_el->>'lavorazione_id','')::uuid),$n$);
  IF position($o$      SELECT * INTO _old_row
        FROM public.rapportini_personale rp
        WHERE rp.rapportino_id = _id AND rp.membro_id = _membro AND rp.annullato_at IS NULL
        LIMIT 1;$o$ IN d) = 0 THEN RAISE EXCEPTION 'preview_correggi_rapportino: blocco 2 non trovato'; END IF;
  d := replace(d, $o$      SELECT * INTO _old_row
        FROM public.rapportini_personale rp
        WHERE rp.rapportino_id = _id AND rp.membro_id = _membro AND rp.annullato_at IS NULL
        LIMIT 1;$o$, $n$      _old_row := NULL;
      IF NULLIF(_el->>'id','') IS NOT NULL THEN
        SELECT * INTO _old_row FROM public.rapportini_personale rp
          WHERE rp.id = (_el->>'id')::uuid AND rp.rapportino_id = _id AND rp.annullato_at IS NULL;
      ELSE
        SELECT * INTO _old_row FROM public.rapportini_personale rp
          WHERE rp.rapportino_id = _id AND rp.membro_id = _membro AND rp.annullato_at IS NULL
            AND rp.lavorazione_id IS NOT DISTINCT FROM NULLIF(_el->>'lavorazione_id','')::uuid
          LIMIT 1;
      END IF;$n$);
  IF position($o$jsonb_agg(jsonb_build_object('membro_id', rp.membro_id, 'ore', rp.ore)),$o$ IN d) = 0 THEN RAISE EXCEPTION 'preview_correggi_rapportino: blocco 3 non trovato'; END IF;
  d := replace(d, $o$jsonb_agg(jsonb_build_object('membro_id', rp.membro_id, 'ore', rp.ore)),$o$, $n$jsonb_agg(jsonb_build_object('id', rp.id, 'membro_id', rp.membro_id, 'ore', rp.ore, 'lavorazione_id', rp.lavorazione_id)),$n$);
  EXECUTE d;
END $do$;

-- correggi_rapportino: righe con lavorazione, storno/ricalcolo per riga
DO $do$
DECLARE d text; a int; b int;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'correggi_rapportino';

  a := strpos(d, '  -- Validazione preventiva righe personale (se fornite)');
  b := strpos(d, '      IF _sum_pers > 240 THEN');
  IF a = 0 OR b = 0 OR b < a THEN RAISE EXCEPTION 'correggi_rapportino: blocco validazione non trovato'; END IF;
  d := left(d, a - 1) || $n$  -- Validazione preventiva righe personale (se fornite): righe persona–ore–lavorazione
  IF _righe_personale IS NOT NULL THEN
    IF jsonb_typeof(_righe_personale) <> 'array' THEN
      RAISE EXCEPTION 'Righe personale non valide' USING ERRCODE='22023';
    END IF;
    SELECT v.n, v.ore_tot INTO _n_righe, _sum_pers FROM public._rp_valida_righe(_org, _righe_personale) v;

    IF _n_righe > 0 THEN
$n$ || substr(d, b);

  a := strpos(d, '  -- Aggiorna righe personale se fornite');
  b := strpos(d, '  -- Ricontabilizzazione alla nuova data se approvato');
  IF a = 0 OR b = 0 OR b < a THEN RAISE EXCEPTION 'correggi_rapportino: blocco righe non trovato'; END IF;
  d := left(d, a - 1) || $n$  -- Cambio commessa senza righe fornite: le lavorazioni della vecchia commessa non valgono più
  IF _new_comm IS DISTINCT FROM _row.commessa_id AND _righe_personale IS NULL THEN
    UPDATE public.rapportini_personale SET lavorazione_id = NULL, updated_by = _me
      WHERE rapportino_id = _id AND annullato_at IS NULL AND lavorazione_id IS NOT NULL;
  END IF;

  -- Aggiorna righe personale se fornite (storno/ricalcolo per riga e lavorazione)
  IF _righe_personale IS NOT NULL THEN
    PERFORM public._rp_apply_righe(_id, _org, _righe_personale, _storno_motivo, true);
  END IF;

$n$ || substr(d, b);

  IF position('(_righe_personale IS NOT NULL AND array_length(_ids, 1) IS NOT NULL)' IN d) = 0 THEN
    RAISE EXCEPTION 'correggi_rapportino: blocco storno legacy non trovato';
  END IF;
  d := replace(d, '(_righe_personale IS NOT NULL AND array_length(_ids, 1) IS NOT NULL)', '(_righe_personale IS NOT NULL AND _n_righe > 0)');
  IF position(E'  _motivo_clean TEXT;\nBEGIN' IN d) = 0 THEN RAISE EXCEPTION 'correggi_rapportino: dichiarazioni non trovate'; END IF;
  d := replace(d, E'  _motivo_clean TEXT;\nBEGIN', E'  _motivo_clean TEXT;\n  _n_righe INT := 0;\nBEGIN');
  IF position('array_length(_ids' IN d) > 0 THEN RAISE EXCEPTION 'correggi_rapportino: riferimenti residui a _ids'; END IF;
  EXECUTE d;
END $do$;
