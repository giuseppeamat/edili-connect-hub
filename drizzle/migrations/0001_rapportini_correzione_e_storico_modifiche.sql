-- 1. Tabella storico modifiche rapportini
CREATE TABLE public.rapportini_modifiche (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  rapportino_id UUID NOT NULL,
  modificato_da UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  modificato_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  motivo TEXT,
  prima JSONB NOT NULL,
  dopo JSONB NOT NULL,
  prima_economico JSONB,
  dopo_economico JSONB,
  CONSTRAINT rapportini_modifiche_rap_fk
    FOREIGN KEY (rapportino_id, organization_id)
    REFERENCES public.rapportini(id, organization_id) ON DELETE CASCADE
);

CREATE INDEX idx_rapportini_modifiche_rap_at
  ON public.rapportini_modifiche (rapportino_id, modificato_at DESC);
CREATE INDEX idx_rapportini_modifiche_org_at
  ON public.rapportini_modifiche (organization_id, modificato_at DESC);
CREATE INDEX idx_rapportini_modifiche_modificato_da
  ON public.rapportini_modifiche (modificato_da);

-- 2. GRANT espliciti: lettura solo colonne non economiche a authenticated, scrittura solo via RPC SECURITY DEFINER
GRANT SELECT (id, organization_id, rapportino_id, modificato_da, modificato_at, motivo, prima, dopo)
  ON public.rapportini_modifiche TO authenticated;
GRANT ALL ON public.rapportini_modifiche TO service_role;

-- 3. RLS di sola lettura per chi può vedere il rapportino
ALTER TABLE public.rapportini_modifiche ENABLE ROW LEVEL SECURITY;

CREATE POLICY "rapportini_modifiche_sel"
  ON public.rapportini_modifiche
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.rapportini r
      WHERE r.id = rapportini_modifiche.rapportino_id
        AND r.organization_id = rapportini_modifiche.organization_id
    )
  );

-- 4. Helper unico di verifica permessi di modifica rapportino
CREATE OR REPLACE FUNCTION public._assert_can_edit_rapportino(_rap public.rapportini, _me uuid)
RETURNS void
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _org UUID := _rap.organization_id;
  _c_closed TIMESTAMPTZ;
  _c_arch TIMESTAMPTZ;
  _c_stato TEXT;
  _is_manager BOOLEAN;
  _is_author BOOLEAN;
  _is_capo BOOLEAN;
  _is_ut BOOLEAN;
BEGIN
  IF _rap.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Rapportino archiviato: ripristina prima di modificarlo' USING ERRCODE='22023';
  END IF;
  IF _rap.stato = 'annullato' THEN
    RAISE EXCEPTION 'I rapportini annullati non sono modificabili' USING ERRCODE='22023';
  END IF;

  SELECT closed_at, archived_at, stato::text
    INTO _c_closed, _c_arch, _c_stato
    FROM public.commesse
    WHERE id = _rap.commessa_id;
  IF _c_arch IS NOT NULL OR _c_closed IS NOT NULL OR _c_stato IN ('completata', 'annullata') THEN
    RAISE EXCEPTION 'La commessa è chiusa o annullata: il rapportino non è modificabile' USING ERRCODE='22023';
  END IF;

  _is_manager :=
    public.has_any_role(_org, ARRAY['proprietario','amministratore','amministrazione']::public.app_role[])
    OR (
      public.has_any_role(_org, ARRAY['responsabile_commessa']::public.app_role[])
      AND public.can_access_commessa(_rap.commessa_id)
    );

  IF _is_manager THEN
    RETURN;
  END IF;

  _is_author := (_rap.user_id = _me OR _rap.created_by = _me);
  _is_capo := public.has_any_role(_org, ARRAY['capocantiere']::public.app_role[]);
  _is_ut := public.has_any_role(_org, ARRAY['ufficio_tecnico']::public.app_role[]);

  -- Capocantiere: modifica solo i propri rapportini e solo prima dell'approvazione
  IF _is_capo AND _is_author AND _rap.stato IN ('bozza', 'inviato', 'respinto') THEN
    RETURN;
  END IF;

  -- Ufficio tecnico: come oggi (solo bozza)
  IF _is_ut AND _rap.stato = 'bozza' THEN
    RETURN;
  END IF;

  -- Operaio e altri ruoli: come oggi (propri solo in bozza)
  IF _is_author AND _rap.stato = 'bozza' THEN
    RETURN;
  END IF;

  IF _rap.stato = 'approvato' THEN
    RAISE EXCEPTION 'Non sei autorizzato a modificare un rapportino già approvato' USING ERRCODE='42501';
  END IF;
  RAISE EXCEPTION 'Non sei autorizzato a modificare questo rapportino' USING ERRCODE='42501';
END;
$function$;

REVOKE EXECUTE ON FUNCTION public._assert_can_edit_rapportino(public.rapportini, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public._assert_can_edit_rapportino(public.rapportini, uuid) TO authenticated, service_role;

-- 5. Helper snapshot operativo + economico per storico modifiche
CREATE OR REPLACE FUNCTION public._rap_snapshot(_rapportino_id uuid)
RETURNS TABLE(operativo jsonb, economico jsonb)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _r public.rapportini%ROWTYPE;
  _comm_label TEXT;
  _cant_label TEXT;
  _fase_label TEXT;
  _pers_op JSONB;
  _pers_ec JSONB;
  _costo_tot NUMERIC(14,2);
BEGIN
  SELECT * INTO _r FROM public.rapportini WHERE id = _rapportino_id;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT TRIM(COALESCE(c.codice, '') || CASE WHEN c.denominazione IS NOT NULL THEN ' — ' || c.denominazione ELSE '' END)
    INTO _comm_label
    FROM public.commesse c WHERE c.id = _r.commessa_id;

  IF _r.cantiere_id IS NOT NULL THEN
    SELECT TRIM(COALESCE(k.codice, '') || CASE WHEN k.nome IS NOT NULL THEN ' — ' || k.nome ELSE '' END)
      INTO _cant_label
      FROM public.cantieri k WHERE k.id = _r.cantiere_id;
  END IF;

  IF _r.fase_id IS NOT NULL THEN
    SELECT f.titolo INTO _fase_label FROM public.commessa_fasi f WHERE f.id = _r.fase_id;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'membro_id', rp.membro_id,
        'membro_nome', TRIM(COALESCE(m.nome, '') || ' ' || COALESCE(m.cognome, '')),
        'ore', rp.ore,
        'mansione', rp.mansione,
        'nota', rp.nota
      ) ORDER BY m.cognome, m.nome, rp.membro_id
    ),
    '[]'::jsonb
  ) INTO _pers_op
  FROM public.rapportini_personale rp
  JOIN public.organization_members m ON m.id = rp.membro_id
  WHERE rp.rapportino_id = _rapportino_id AND rp.annullato_at IS NULL;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'membro_id', rp.membro_id,
        'membro_nome', TRIM(COALESCE(m.nome, '') || ' ' || COALESCE(m.cognome, '')),
        'ore', rp.ore,
        'tariffa_oraria', rp.tariffa_oraria_congelata,
        'costo', rp.costo_congelato,
        'stato_contabilizzazione', rp.stato_contabilizzazione
      ) ORDER BY m.cognome, m.nome, rp.membro_id
    ),
    '[]'::jsonb
  ) INTO _pers_ec
  FROM public.rapportini_personale rp
  JOIN public.organization_members m ON m.id = rp.membro_id
  WHERE rp.rapportino_id = _rapportino_id AND rp.annullato_at IS NULL;

  SELECT COALESCE(SUM(rc.costo_totale), 0)::numeric(14,2)
    INTO _costo_tot
    FROM public.rapportini_costi rc
    WHERE rc.rapportino_id = _rapportino_id
      AND rc.stato = 'contabilizzato'
      AND rc.stornato_at IS NULL;

  operativo := jsonb_build_object(
    'data', to_char(_r.data, 'YYYY-MM-DD'),
    'commessa_id', _r.commessa_id,
    'commessa_label', _comm_label,
    'cantiere_id', _r.cantiere_id,
    'cantiere_label', _cant_label,
    'fase_id', _r.fase_id,
    'fase_label', _fase_label,
    'ora_inizio', CASE WHEN _r.ora_inizio IS NOT NULL THEN to_char(_r.ora_inizio, 'HH24:MI') ELSE NULL END,
    'ora_fine', CASE WHEN _r.ora_fine IS NOT NULL THEN to_char(_r.ora_fine, 'HH24:MI') ELSE NULL END,
    'pausa_minuti', COALESCE(_r.pausa_minuti, 0),
    'ore', _r.ore,
    'descrizione_lavori', _r.descrizione_lavori,
    'note', _r.note,
    'stato', _r.stato,
    'personale', _pers_op
  );

  economico := jsonb_build_object(
    'costo_totale', _costo_tot,
    'righe', _pers_ec
  );

  RETURN NEXT;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public._rap_snapshot(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public._rap_snapshot(uuid) TO authenticated, service_role;

-- 6. Aggiorna save_rapportino_personale per applicare gli stessi permessi e registrare modifiche
CREATE OR REPLACE FUNCTION public.save_rapportino_personale(
  _rapportino_id uuid,
  _righe jsonb,
  _allow_recalc boolean DEFAULT false
)
RETURNS TABLE(righe_totali integer, contabilizzate integer, tariffa_mancante integer, conflitto integer, rimosse integer, ore_totali numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _me UUID := auth.uid(); _org UUID; _rap public.rapportini%ROWTYPE;
  _el JSONB; _membro UUID; _ore NUMERIC; _nota TEXT; _mans TEXT;
  _m public.organization_members%ROWTYPE;
  _ex public.rapportini_personale%ROWTYPE;
  _ids UUID[] := ARRAY[]::UUID[];
  _riga RECORD; _new_id UUID; _rimosse INT := 0;
  _tot NUMERIC(8,2);
  _had_rows BOOLEAN := false;
  _prima_op JSONB; _prima_ec JSONB;
  _dopo_op JSONB; _dopo_ec JSONB;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  SELECT * INTO _rap FROM public.rapportini WHERE id = _rapportino_id FOR UPDATE;
  IF NOT FOUND OR _rap.organization_id <> _org THEN
    RAISE EXCEPTION 'Rapportino non trovato' USING ERRCODE='42501';
  END IF;

  PERFORM public._assert_can_edit_rapportino(_rap, _me);

  IF _righe IS NULL OR jsonb_typeof(_righe) <> 'array' THEN
    RAISE EXCEPTION 'Righe personale non valide' USING ERRCODE='22023';
  END IF;

  SELECT EXISTS(SELECT 1 FROM public.rapportini_personale WHERE rapportino_id = _rapportino_id)
    INTO _had_rows;

  IF _rap.stato <> 'bozza' OR _had_rows THEN
    SELECT operativo, economico INTO _prima_op, _prima_ec FROM public._rap_snapshot(_rapportino_id);
  END IF;

  FOR _el IN SELECT * FROM jsonb_array_elements(_righe) LOOP
    _membro := NULLIF(_el->>'membro_id','')::uuid;
    _ore := NULLIF(_el->>'ore','')::numeric;
    _nota := NULLIF(_el->>'nota','');
    _mans := NULLIF(btrim(COALESCE(_el->>'mansione','')),'');
    IF _membro IS NULL THEN RAISE EXCEPTION 'Persona non selezionata' USING ERRCODE='22023'; END IF;
    IF _ore IS NULL OR _ore <= 0 THEN RAISE EXCEPTION 'Ore non valide: devono essere maggiori di zero' USING ERRCODE='22023'; END IF;
    IF _ore > 24 THEN RAISE EXCEPTION 'Ore non valide: massimo 24 per persona' USING ERRCODE='22023'; END IF;
    IF _membro = ANY(_ids) THEN RAISE EXCEPTION 'La stessa persona è stata inserita due volte' USING ERRCODE='22023'; END IF;
    IF _mans IS NOT NULL AND length(_mans) > 100 THEN
      RAISE EXCEPTION 'Mansione troppo lunga (max 100 caratteri)' USING ERRCODE='22023';
    END IF;

    SELECT * INTO _m FROM public.organization_members WHERE id = _membro;
    IF NOT FOUND OR _m.organization_id <> _org THEN
      RAISE EXCEPTION 'Persona non trovata nell''organizzazione' USING ERRCODE='42501';
    END IF;
    IF _m.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Persona archiviata: non selezionabile' USING ERRCODE='22023';
    END IF;

    SELECT * INTO _ex FROM public.rapportini_personale
      WHERE rapportino_id = _rapportino_id AND membro_id = _membro AND annullato_at IS NULL
      FOR UPDATE;

    IF FOUND THEN
      IF _ex.stato_contabilizzazione = 'contabilizzato' AND _ex.ore IS DISTINCT FROM _ore THEN
        IF NOT _allow_recalc THEN
          RAISE EXCEPTION 'Ore già contabilizzate: serve un ricalcolo controllato per modificarle' USING ERRCODE='22023';
        END IF;
        PERFORM public._storna_riga_personale(_ex.id, 'Ricalcolo controllato ore', false);
        UPDATE public.rapportini_personale SET
          ore = _ore, nota = _nota, mansione = _mans, updated_by = _me,
          stato_contabilizzazione = 'da_contabilizzare',
          tariffa_id = NULL, tariffa_oraria_congelata = NULL, costo_congelato = NULL,
          contabilizzato_at = NULL, errore_contabilizzazione = NULL
          WHERE id = _ex.id;
        PERFORM public._log_audit(_org, 'ore_personale_modificate', 'rapportini_personale', _ex.id,
          jsonb_build_object('rapportino_id', _rapportino_id, 'ore_prima', _ex.ore, 'ore_dopo', _ore));
      ELSE
        UPDATE public.rapportini_personale SET ore = _ore, nota = _nota, mansione = _mans, updated_by = _me
          WHERE id = _ex.id;
      END IF;
      _new_id := _ex.id;
    ELSE
      INSERT INTO public.rapportini_personale (
        organization_id, rapportino_id, membro_id, ore, nota, mansione, created_by, updated_by
      ) VALUES (_org, _rapportino_id, _membro, _ore, _nota, _mans, _me, _me)
      RETURNING id INTO _new_id;
      PERFORM public._log_audit(_org, 'personale_aggiunto_rapportino', 'rapportini_personale', _new_id,
        jsonb_build_object('rapportino_id', _rapportino_id, 'membro_id', _membro, 'ore', _ore));
    END IF;

    _ids := array_append(_ids, _membro);
  END LOOP;

  FOR _riga IN
    SELECT id FROM public.rapportini_personale
    WHERE rapportino_id = _rapportino_id AND annullato_at IS NULL
      AND NOT (membro_id = ANY(_ids))
  LOOP
    PERFORM public._storna_riga_personale(_riga.id, 'Persona rimossa dal rapportino', true);
    _rimosse := _rimosse + 1;
  END LOOP;

  FOR _riga IN
    SELECT id FROM public.rapportini_personale
    WHERE rapportino_id = _rapportino_id AND annullato_at IS NULL
      AND stato_contabilizzazione <> 'contabilizzato'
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
        organization_id, rapportino_id, modificato_da, modificato_at, motivo,
        prima, dopo, prima_economico, dopo_economico
      ) VALUES (
        _org, _rapportino_id, _me, now(), NULL,
        _prima_op, _dopo_op, _prima_ec, _dopo_ec
      );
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

-- 7. RPC atomica correggi_rapportino (testata + personale + ricontabilizzazione + storico)
CREATE OR REPLACE FUNCTION public.correggi_rapportino(
  _id uuid,
  _expected_updated_at timestamptz,
  _commessa_id uuid DEFAULT NULL,
  _cantiere_id uuid DEFAULT NULL,
  _clear_cantiere boolean DEFAULT false,
  _fase_id uuid DEFAULT NULL,
  _clear_fase boolean DEFAULT false,
  _data date DEFAULT NULL,
  _ora_inizio time DEFAULT NULL,
  _clear_ora_inizio boolean DEFAULT false,
  _ora_fine time DEFAULT NULL,
  _clear_ora_fine boolean DEFAULT false,
  _pausa_minuti integer DEFAULT NULL,
  _ore numeric DEFAULT NULL,
  _descrizione_lavori text DEFAULT NULL,
  _note text DEFAULT NULL,
  _clear_note boolean DEFAULT false,
  _righe_personale jsonb DEFAULT NULL,
  _motivo text DEFAULT NULL
)
RETURNS TABLE(
  id uuid,
  stato text,
  updated_at timestamptz,
  modifica_id uuid,
  righe_contabilizzate integer,
  righe_tariffa_mancante integer,
  righe_conflitto integer,
  cambio_periodo boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  _me UUID := auth.uid();
  _org UUID;
  _row public.rapportini%ROWTYPE;
  _new_comm UUID;
  _new_cant UUID;
  _new_fase UUID;
  _new_data DATE;
  _new_ini TIME;
  _new_fin TIME;
  _new_pause INTEGER;
  _new_ore NUMERIC(8,2);
  _new_desc TEXT;
  _new_note TEXT;
  _c_org UUID;
  _c_closed TIMESTAMPTZ;
  _c_arch TIMESTAMPTZ;
  _c_stato TEXT;
  _old_periodo DATE;
  _new_periodo DATE;
  _header_affects_cost BOOLEAN;
  _storno_motivo TEXT;
  _prima_op JSONB;
  _prima_ec JSONB;
  _dopo_op JSONB;
  _dopo_ec JSONB;
  _el JSONB;
  _membro UUID;
  _el_ore NUMERIC;
  _el_nota TEXT;
  _el_mans TEXT;
  _m public.organization_members%ROWTYPE;
  _ex public.rapportini_personale%ROWTYPE;
  _ids UUID[] := ARRAY[]::UUID[];
  _sum_pers NUMERIC(8,2) := 0;
  _existing_pers_cnt INT := 0;
  _active_pers_cnt INT := 0;
  _riga RECORD;
  _rc RECORD;
  _mod_id UUID := NULL;
  _cnt_ok INT := 0;
  _cnt_miss INT := 0;
  _cnt_conf INT := 0;
  _has_extra BOOLEAN := false;
  _motivo_clean TEXT;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  SELECT * INTO _row FROM public.rapportini WHERE rapportini.id = _id FOR UPDATE;
  IF NOT FOUND OR _row.organization_id <> _org THEN
    RAISE EXCEPTION 'Rapportino non trovato' USING ERRCODE='42501';
  END IF;

  IF _row.updated_at IS DISTINCT FROM _expected_updated_at THEN
    RAISE EXCEPTION 'Il rapportino è stato modificato da un altro utente. Ricarica i dati prima di riprovare.' USING ERRCODE='40001';
  END IF;

  PERFORM public._assert_can_edit_rapportino(_row, _me);

  _motivo_clean := NULLIF(btrim(COALESCE(_motivo, '')), '');
  IF _motivo_clean IS NOT NULL AND length(_motivo_clean) > 1000 THEN
    RAISE EXCEPTION 'Motivo della modifica troppo lungo (max 1000 caratteri)' USING ERRCODE='22023';
  END IF;

  -- Calcolo nuovi campi testata
  _new_comm := COALESCE(_commessa_id, _row.commessa_id);
  IF _new_comm IS DISTINCT FROM _row.commessa_id THEN
    SELECT organization_id, closed_at, archived_at, stato::text
      INTO _c_org, _c_closed, _c_arch, _c_stato
      FROM public.commesse WHERE commesse.id = _new_comm;
    IF _c_org IS DISTINCT FROM _org THEN
      RAISE EXCEPTION 'Commessa non trovata' USING ERRCODE='42501';
    END IF;
    IF _c_arch IS NOT NULL OR _c_closed IS NOT NULL OR _c_stato IN ('completata', 'annullata') THEN
      RAISE EXCEPTION 'La commessa di destinazione è chiusa o annullata' USING ERRCODE='22023';
    END IF;
    IF NOT public.can_access_commessa(_new_comm) THEN
      RAISE EXCEPTION 'Non sei autorizzato ad accedere alla commessa selezionata' USING ERRCODE='42501';
    END IF;
    SELECT EXISTS(
      SELECT 1 FROM public.rapportini_bolle
      WHERE rapportino_id = _id AND stato <> 'annullata' AND archived_at IS NULL
    ) OR EXISTS(
      SELECT 1 FROM public.rapportini_subappaltatori
      WHERE rapportino_id = _id AND annullato_at IS NULL
    ) INTO _has_extra;
    IF _has_extra THEN
      RAISE EXCEPTION 'Impossibile cambiare commessa: sono presenti bolle o subappalti collegati al rapportino' USING ERRCODE='22023';
    END IF;
  END IF;

  _new_cant  := CASE WHEN _clear_cantiere THEN NULL WHEN _cantiere_id IS NOT NULL THEN _cantiere_id ELSE _row.cantiere_id END;
  _new_fase  := CASE WHEN _clear_fase     THEN NULL WHEN _fase_id     IS NOT NULL THEN _fase_id     ELSE _row.fase_id     END;
  _new_data  := COALESCE(_data, _row.data);
  _new_ini   := CASE WHEN _clear_ora_inizio THEN NULL WHEN _ora_inizio IS NOT NULL THEN _ora_inizio ELSE _row.ora_inizio END;
  _new_fin   := CASE WHEN _clear_ora_fine   THEN NULL WHEN _ora_fine   IS NOT NULL THEN _ora_fine   ELSE _row.ora_fine   END;
  _new_pause := COALESCE(_pausa_minuti, _row.pausa_minuti, 0);
  _new_desc  := CASE WHEN _descrizione_lavori IS NOT NULL THEN btrim(_descrizione_lavori) ELSE _row.descrizione_lavori END;
  _new_note  := CASE WHEN _clear_note THEN NULL WHEN _note IS NOT NULL THEN NULLIF(btrim(_note), '') ELSE _row.note END;

  -- Validazioni testata
  IF _new_data IS NULL THEN
    RAISE EXCEPTION 'Data obbligatoria' USING ERRCODE='22023';
  END IF;
  IF _new_data > (CURRENT_DATE + INTERVAL '1 day')::date THEN
    RAISE EXCEPTION 'Data futura oltre la soglia consentita (max domani)' USING ERRCODE='22023';
  END IF;
  IF _new_desc IS NULL OR btrim(_new_desc) = '' THEN
    RAISE EXCEPTION 'Descrizione lavori obbligatoria' USING ERRCODE='22023';
  END IF;
  IF _new_ini IS NOT NULL AND _new_fin IS NOT NULL AND _new_fin < _new_ini THEN
    RAISE EXCEPTION 'Ora fine antecedente all''ora inizio' USING ERRCODE='22023';
  END IF;
  IF _new_pause < 0 THEN
    RAISE EXCEPTION 'Pausa non valida' USING ERRCODE='22023';
  END IF;
  IF _new_cant IS NOT NULL AND NOT public.can_access_cantiere(_new_cant) THEN
    RAISE EXCEPTION 'Non sei autorizzato ad accedere al cantiere' USING ERRCODE='42501';
  END IF;

  -- Validazione preventiva righe personale (se fornite)
  IF _righe_personale IS NOT NULL THEN
    IF jsonb_typeof(_righe_personale) <> 'array' THEN
      RAISE EXCEPTION 'Righe personale non valide' USING ERRCODE='22023';
    END IF;
    FOR _el IN SELECT * FROM jsonb_array_elements(_righe_personale) LOOP
      _membro  := NULLIF(_el->>'membro_id','')::uuid;
      _el_ore  := NULLIF(_el->>'ore','')::numeric;
      _el_mans := NULLIF(btrim(COALESCE(_el->>'mansione','')),'');
      IF _membro IS NULL THEN RAISE EXCEPTION 'Persona non selezionata' USING ERRCODE='22023'; END IF;
      IF _el_ore IS NULL OR _el_ore <= 0 THEN RAISE EXCEPTION 'Ore non valide: devono essere maggiori di zero' USING ERRCODE='22023'; END IF;
      IF _el_ore > 24 THEN RAISE EXCEPTION 'Ore non valide: massimo 24 per persona' USING ERRCODE='22023'; END IF;
      IF _membro = ANY(_ids) THEN RAISE EXCEPTION 'La stessa persona è stata inserita due volte' USING ERRCODE='22023'; END IF;
      IF _el_mans IS NOT NULL AND length(_el_mans) > 100 THEN
        RAISE EXCEPTION 'Mansione troppo lunga (max 100 caratteri)' USING ERRCODE='22023';
      END IF;
      SELECT * INTO _m FROM public.organization_members WHERE organization_members.id = _membro;
      IF NOT FOUND OR _m.organization_id <> _org THEN
        RAISE EXCEPTION 'Persona non trovata nell''organizzazione' USING ERRCODE='42501';
      END IF;
      IF _m.archived_at IS NOT NULL THEN
        RAISE EXCEPTION 'Persona archiviata: non selezionabile' USING ERRCODE='22023';
      END IF;
      _ids := array_append(_ids, _membro);
      _sum_pers := _sum_pers + _el_ore;
    END LOOP;

    IF array_length(_ids, 1) IS NOT NULL AND array_length(_ids, 1) > 0 THEN
      IF _sum_pers > 240 THEN
        RAISE EXCEPTION 'Ore non valide: inserite % ore, massimo consentito 240', _sum_pers USING ERRCODE='22023';
      END IF;
      _new_ore := _sum_pers;
    ELSE
      _new_ore := COALESCE(_ore, _row.ore);
      IF _new_ore IS NULL OR _new_ore <= 0 OR _new_ore > 24 THEN
        RAISE EXCEPTION 'Ore non valide: inserite % ore, massimo consentito 24', _new_ore USING ERRCODE='22023';
      END IF;
    END IF;
  ELSE
    SELECT COUNT(*) INTO _existing_pers_cnt
      FROM public.rapportini_personale
      WHERE rapportino_id = _id AND annullato_at IS NULL;
    _new_ore := COALESCE(_ore, _row.ore);
    IF _new_ore IS NULL OR _new_ore <= 0 OR _new_ore > LEAST(240, 24 * GREATEST(1, _existing_pers_cnt)) THEN
      RAISE EXCEPTION 'Ore non valide (massimo 24 ore per persona impiegata)' USING ERRCODE='22023';
    END IF;
  END IF;

  -- Snapshot PRIMA
  SELECT operativo, economico INTO _prima_op, _prima_ec FROM public._rap_snapshot(_id);

  _old_periodo := date_trunc('month', _row.data)::date;
  _new_periodo := date_trunc('month', _new_data)::date;
  _header_affects_cost :=
    (_new_data IS DISTINCT FROM _row.data)
    OR (_new_comm IS DISTINCT FROM _row.commessa_id)
    OR (_new_cant IS DISTINCT FROM _row.cantiere_id)
    OR (_new_fase IS DISTINCT FROM _row.fase_id);

  _storno_motivo := COALESCE(_motivo_clean, 'Correzione rapportino');

  -- Se approvato e cambia data/commessa/cantiere/fase: storna tutte le righe contabilizzate prima di aggiornare la testata
  IF _row.stato = 'approvato' THEN
    IF _header_affects_cost THEN
      FOR _riga IN
        SELECT rp.id FROM public.rapportini_personale rp
        WHERE rp.rapportino_id = _id AND rp.annullato_at IS NULL
      LOOP
        PERFORM public._storna_riga_personale(_riga.id, _storno_motivo, false);
        UPDATE public.rapportini_personale SET
          stato_contabilizzazione = 'da_contabilizzare',
          tariffa_id = NULL,
          tariffa_oraria_congelata = NULL,
          costo_congelato = NULL,
          contabilizzato_at = NULL,
          errore_contabilizzazione = NULL,
          updated_by = _me
        WHERE rapportini_personale.id = _riga.id;
      END LOOP;
    END IF;

    -- Eventuali righe costo legacy (senza rapportino_personale_id)
    IF _header_affects_cost
       OR (_new_ore IS DISTINCT FROM _row.ore)
       OR (_righe_personale IS NOT NULL AND array_length(_ids, 1) IS NOT NULL) THEN
      FOR _rc IN
        SELECT * FROM public.rapportini_costi
        WHERE rapportino_id = _id
          AND rapportino_personale_id IS NULL
          AND stato = 'contabilizzato'
          AND stornato_at IS NULL
        FOR UPDATE
      LOOP
        UPDATE public.rapportini_costi SET
          stato = 'stornato',
          stornato_at = now(),
          stornato_by = _me,
          motivo_storno = _storno_motivo
        WHERE rapportini_costi.id = _rc.id;
        PERFORM public._recalculate_labor_budget_voce(_rc.commessa_id, _rc.cantiere_id, _rc.fase_id, _rc.periodo_riferimento);
      END LOOP;

      DELETE FROM public.rapportini_costi
      WHERE rapportino_id = _id
        AND rapportino_personale_id IS NULL
        AND stato = 'non_contabilizzato';
    END IF;
  END IF;

  -- Aggiorna testata (lo stato approvato resta approvato)
  UPDATE public.rapportini SET
    commessa_id        = _new_comm,
    cantiere_id        = _new_cant,
    fase_id            = _new_fase,
    data               = _new_data,
    ora_inizio         = _new_ini,
    ora_fine           = _new_fin,
    pausa_minuti       = _new_pause,
    ore                = _new_ore,
    descrizione_lavori = _new_desc,
    lavorazione        = _new_desc,
    note               = _new_note
  WHERE rapportini.id = _id;

  -- Aggiorna righe personale se fornite
  IF _righe_personale IS NOT NULL THEN
    FOR _el IN SELECT * FROM jsonb_array_elements(_righe_personale) LOOP
      _membro  := NULLIF(_el->>'membro_id','')::uuid;
      _el_ore  := NULLIF(_el->>'ore','')::numeric;
      _el_nota := NULLIF(btrim(COALESCE(_el->>'nota','')),'');
      _el_mans := NULLIF(btrim(COALESCE(_el->>'mansione','')),'');

      SELECT * INTO _ex FROM public.rapportini_personale
        WHERE rapportino_id = _id AND membro_id = _membro AND annullato_at IS NULL
        FOR UPDATE;

      IF FOUND THEN
        IF _ex.stato_contabilizzazione = 'contabilizzato' AND _ex.ore IS DISTINCT FROM _el_ore THEN
          PERFORM public._storna_riga_personale(_ex.id, _storno_motivo, false);
          UPDATE public.rapportini_personale SET
            ore = _el_ore, nota = _el_nota, mansione = _el_mans, updated_by = _me,
            stato_contabilizzazione = 'da_contabilizzare',
            tariffa_id = NULL, tariffa_oraria_congelata = NULL, costo_congelato = NULL,
            contabilizzato_at = NULL, errore_contabilizzazione = NULL
          WHERE rapportini_personale.id = _ex.id;
        ELSE
          UPDATE public.rapportini_personale SET
            ore = _el_ore, nota = _el_nota, mansione = _el_mans, updated_by = _me
          WHERE rapportini_personale.id = _ex.id;
        END IF;
      ELSE
        INSERT INTO public.rapportini_personale (
          organization_id, rapportino_id, membro_id, ore, nota, mansione, created_by, updated_by
        ) VALUES (_org, _id, _membro, _el_ore, _el_nota, _el_mans, _me, _me);
      END IF;
    END LOOP;

    -- Rimuovi e storna le persone non più presenti
    FOR _riga IN
      SELECT rp.id FROM public.rapportini_personale rp
      WHERE rp.rapportino_id = _id AND rp.annullato_at IS NULL
        AND NOT (rp.membro_id = ANY(_ids))
    LOOP
      PERFORM public._storna_riga_personale(_riga.id, _storno_motivo, true);
    END LOOP;
  END IF;

  -- Ricontabilizzazione alla nuova data se approvato
  IF _row.stato = 'approvato' THEN
    SELECT COUNT(*) INTO _active_pers_cnt
      FROM public.rapportini_personale
      WHERE rapportino_id = _id AND annullato_at IS NULL;

    IF _active_pers_cnt > 0 THEN
      FOR _riga IN
        SELECT rp.id FROM public.rapportini_personale rp
        WHERE rp.rapportino_id = _id AND rp.annullato_at IS NULL
          AND rp.stato_contabilizzazione <> 'contabilizzato'
      LOOP
        PERFORM public._contabilizza_riga_personale(_riga.id);
      END LOOP;
    ELSE
      PERFORM public.contabilizza_rapportino_manodopera(_id);
    END IF;
  END IF;

  -- Snapshot DOPO e scrittura storico modifiche
  SELECT operativo, economico INTO _dopo_op, _dopo_ec FROM public._rap_snapshot(_id);
  IF _prima_op IS DISTINCT FROM _dopo_op OR _prima_ec IS DISTINCT FROM _dopo_ec THEN
    INSERT INTO public.rapportini_modifiche (
      organization_id, rapportino_id, modificato_da, modificato_at, motivo,
      prima, dopo, prima_economico, dopo_economico
    ) VALUES (
      _org, _id, _me, now(), _motivo_clean,
      _prima_op, _dopo_op, _prima_ec, _dopo_ec
    ) RETURNING rapportini_modifiche.id INTO _mod_id;

    PERFORM public._log_audit(_org, 'rapportino.corrected', 'rapportini', _id,
      jsonb_build_object(
        'modifica_id', _mod_id,
        'stato', _row.stato,
        'motivo', _motivo_clean,
        'cambio_periodo', (_old_periodo IS DISTINCT FROM _new_periodo)
      ));
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE stato_contabilizzazione = 'contabilizzato')::int,
    COUNT(*) FILTER (WHERE stato_contabilizzazione = 'tariffa_mancante')::int,
    COUNT(*) FILTER (WHERE stato_contabilizzazione = 'conflitto_tariffa')::int
  INTO _cnt_ok, _cnt_miss, _cnt_conf
  FROM public.rapportini_personale
  WHERE rapportino_id = _id AND annullato_at IS NULL;

  RETURN QUERY
  SELECT r.id, r.stato, r.updated_at, _mod_id, _cnt_ok, _cnt_miss, _cnt_conf,
         (_old_periodo IS DISTINCT FROM _new_periodo)
  FROM public.rapportini r WHERE r.id = _id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.correggi_rapportino(uuid, timestamptz, uuid, uuid, boolean, uuid, boolean, date, time, boolean, time, boolean, integer, numeric, text, text, boolean, jsonb, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.correggi_rapportino(uuid, timestamptz, uuid, uuid, boolean, uuid, boolean, date, time, boolean, time, boolean, integer, numeric, text, text, boolean, jsonb, text) TO authenticated, service_role;

-- 8. Anteprima economica prima del salvataggio (solo ruoli economici)
CREATE OR REPLACE FUNCTION public.preview_correggi_rapportino(
  _id uuid,
  _new_data date DEFAULT NULL,
  _righe_personale jsonb DEFAULT NULL,
  _ore numeric DEFAULT NULL
)
RETURNS TABLE(
  visibile boolean,
  gia_contabilizzato boolean,
  periodo_prima date,
  periodo_dopo date,
  cambio_periodo boolean,
  costo_prima numeric,
  costo_dopo numeric,
  righe_tariffa_mancante integer,
  righe_conflitto integer,
  dettaglio jsonb
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _org UUID;
  _rap public.rapportini%ROWTYPE;
  _eff_data DATE;
  _p_prima DATE;
  _p_dopo DATE;
  _c_prima NUMERIC(14,2) := 0;
  _c_dopo NUMERIC(14,2) := 0;
  _miss INT := 0;
  _conf INT := 0;
  _det JSONB := '[]'::jsonb;
  _el JSONB;
  _membro UUID;
  _m_nome TEXT;
  _el_ore NUMERIC;
  _old_row public.rapportini_personale%ROWTYPE;
  _n INT;
  _tar public.personale_costi_orari%ROWTYPE;
  _c_riga NUMERIC(14,2);
  _st_dopo TEXT;
  _use_righe JSONB;
  _legacy_membro UUID;
  _legacy_ore NUMERIC;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  SELECT * INTO _rap FROM public.rapportini WHERE id = _id;
  IF NOT FOUND OR _rap.organization_id <> _org THEN
    RAISE EXCEPTION 'Rapportino non trovato' USING ERRCODE='42501';
  END IF;

  IF NOT public._rp_can_see_costs(_org) THEN
    RETURN QUERY SELECT false, false, NULL::date, NULL::date, false, NULL::numeric, NULL::numeric, 0, 0, '[]'::jsonb;
    RETURN;
  END IF;

  _eff_data := COALESCE(_new_data, _rap.data);
  _p_prima := date_trunc('month', _rap.data)::date;
  _p_dopo := date_trunc('month', _eff_data)::date;

  SELECT COALESCE(SUM(rc.costo_totale), 0)::numeric(14,2)
    INTO _c_prima
    FROM public.rapportini_costi rc
    WHERE rc.rapportino_id = _id AND rc.stato = 'contabilizzato' AND rc.stornato_at IS NULL;

  IF _righe_personale IS NOT NULL AND jsonb_typeof(_righe_personale) = 'array' THEN
    _use_righe := _righe_personale;
  ELSE
    SELECT COALESCE(
      jsonb_agg(jsonb_build_object('membro_id', rp.membro_id, 'ore', rp.ore)),
      '[]'::jsonb
    ) INTO _use_righe
    FROM public.rapportini_personale rp
    WHERE rp.rapportino_id = _id AND rp.annullato_at IS NULL;
  END IF;

  IF jsonb_array_length(_use_righe) > 0 THEN
    FOR _el IN SELECT * FROM jsonb_array_elements(_use_righe) LOOP
      _membro := NULLIF(_el->>'membro_id', '')::uuid;
      _el_ore := NULLIF(_el->>'ore', '')::numeric;
      IF _membro IS NULL OR _el_ore IS NULL OR _el_ore <= 0 THEN CONTINUE; END IF;

      SELECT TRIM(COALESCE(m.nome, '') || ' ' || COALESCE(m.cognome, ''))
        INTO _m_nome
        FROM public.organization_members m
        WHERE m.id = _membro AND m.organization_id = _org;
      IF _m_nome IS NULL THEN CONTINUE; END IF;

      SELECT * INTO _old_row
        FROM public.rapportini_personale rp
        WHERE rp.rapportino_id = _id AND rp.membro_id = _membro AND rp.annullato_at IS NULL
        LIMIT 1;

      _n := public._tariffe_valide_membro(_membro, _org, _eff_data);
      IF _n > 1 THEN
        _conf := _conf + 1;
        _c_riga := NULL;
        _st_dopo := 'conflitto_tariffa';
        _tar := NULL;
      ELSE
        SELECT * INTO _tar FROM public.get_costo_orario_membro_at_date(_membro, _org, _eff_data);
        IF _tar.id IS NULL THEN
          _miss := _miss + 1;
          _c_riga := NULL;
          _st_dopo := 'tariffa_mancante';
        ELSE
          _c_riga := ROUND(_el_ore * _tar.costo_orario, 2);
          _c_dopo := _c_dopo + _c_riga;
          _st_dopo := 'contabilizzato';
        END IF;
      END IF;

      _det := _det || jsonb_build_array(jsonb_build_object(
        'membro_id', _membro,
        'membro_nome', _m_nome,
        'ore_prima', _old_row.ore,
        'ore_dopo', _el_ore,
        'tariffa_prima', _old_row.tariffa_oraria_congelata,
        'tariffa_dopo', _tar.costo_orario,
        'costo_prima', _old_row.costo_congelato,
        'costo_dopo', _c_riga,
        'stato_dopo', _st_dopo
      ));
    END LOOP;
  ELSE
    -- Fallback legacy senza righe personale
    _legacy_membro := public._rap_membro_effettivo(_org, _rap.membro_id, _rap.user_id);
    _legacy_ore := COALESCE(_ore, _rap.ore);
    IF _legacy_membro IS NOT NULL AND _legacy_ore IS NOT NULL AND _legacy_ore > 0 THEN
      _n := public._tariffe_valide_membro(_legacy_membro, _org, _eff_data);
      IF _n > 1 THEN
        _conf := 1;
      ELSE
        SELECT * INTO _tar FROM public.get_costo_orario_membro_at_date(_legacy_membro, _org, _eff_data);
        IF _tar.id IS NULL THEN
          _miss := 1;
        ELSE
          _c_dopo := ROUND(_legacy_ore * _tar.costo_orario, 2);
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN QUERY SELECT
    true,
    (_rap.stato = 'approvato' OR _c_prima > 0),
    _p_prima,
    _p_dopo,
    (_p_prima IS DISTINCT FROM _p_dopo),
    _c_prima,
    ROUND(_c_dopo, 2)::numeric(14,2),
    _miss,
    _conf,
    _det;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.preview_correggi_rapportino(uuid, date, jsonb, numeric) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.preview_correggi_rapportino(uuid, date, jsonb, numeric) TO authenticated, service_role;

-- 9. Lettura storico modifiche (dati economici filtrati per ruolo)
CREATE OR REPLACE FUNCTION public.get_rapportino_modifiche(_rapportino_id uuid)
RETURNS TABLE(
  id uuid,
  rapportino_id uuid,
  modificato_da uuid,
  modificato_da_nome text,
  modificato_at timestamptz,
  motivo text,
  prima jsonb,
  dopo jsonb,
  prima_economico jsonb,
  dopo_economico jsonb,
  can_see_costs boolean
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _me UUID := auth.uid();
  _org UUID;
  _rap public.rapportini%ROWTYPE;
  _econ BOOLEAN;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  SELECT * INTO _rap FROM public.rapportini WHERE rapportini.id = _rapportino_id AND rapportini.organization_id = _org;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Rapportino non trovato' USING ERRCODE='42501';
  END IF;

  -- Stesse regole di visibilità della policy SELECT di rapportini (+ created_by)
  IF NOT (
    public.has_any_role(_org, ARRAY['proprietario','amministratore','ufficio_tecnico','amministrazione']::public.app_role[])
    OR _rap.user_id = _me
    OR _rap.created_by = _me
    OR (public.has_any_role(_org, ARRAY['responsabile_commessa']::public.app_role[]) AND public.can_access_commessa(_rap.commessa_id))
    OR (
      public.has_any_role(_org, ARRAY['capocantiere']::public.app_role[])
      AND _rap.cantiere_id IS NOT NULL
      AND (public.is_capocantiere_di(_rap.cantiere_id) OR public.is_membro_cantiere(_rap.cantiere_id))
    )
  ) THEN
    RAISE EXCEPTION 'Rapportino non trovato' USING ERRCODE='42501';
  END IF;

  _econ := public._rp_can_see_costs(_org);

  RETURN QUERY
  SELECT
    m.id,
    m.rapportino_id,
    m.modificato_da,
    COALESCE(
      NULLIF(TRIM(COALESCE(p.nome, '') || ' ' || COALESCE(p.cognome, '')), ''),
      p.email,
      'Utente'
    ) AS modificato_da_nome,
    m.modificato_at,
    m.motivo,
    m.prima,
    m.dopo,
    CASE WHEN _econ THEN m.prima_economico ELSE NULL END,
    CASE WHEN _econ THEN m.dopo_economico ELSE NULL END,
    _econ
  FROM public.rapportini_modifiche m
  LEFT JOIN public.profiles p ON p.id = m.modificato_da
  WHERE m.rapportino_id = _rapportino_id
    AND m.organization_id = _org
  ORDER BY m.modificato_at DESC;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_rapportino_modifiche(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_rapportino_modifiche(uuid) TO authenticated, service_role;

-- 10. Allinea update_rapportino alle nuove regole di permesso e blocco commessa
CREATE OR REPLACE FUNCTION public.update_rapportino(
  _id uuid,
  _expected_updated_at timestamptz,
  _cantiere_id uuid DEFAULT NULL,
  _clear_cantiere boolean DEFAULT false,
  _fase_id uuid DEFAULT NULL,
  _clear_fase boolean DEFAULT false,
  _data date DEFAULT NULL,
  _ora_inizio time DEFAULT NULL,
  _clear_ora_inizio boolean DEFAULT false,
  _ora_fine time DEFAULT NULL,
  _clear_ora_fine boolean DEFAULT false,
  _pausa_minuti integer DEFAULT NULL,
  _ore numeric DEFAULT NULL,
  _descrizione_lavori text DEFAULT NULL,
  _note text DEFAULT NULL,
  _clear_note boolean DEFAULT false,
  _override_ore boolean DEFAULT false,
  _override_motivo text DEFAULT NULL
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _res RECORD;
BEGIN
  SELECT * INTO _res FROM public.correggi_rapportino(
    _id => _id,
    _expected_updated_at => _expected_updated_at,
    _cantiere_id => _cantiere_id,
    _clear_cantiere => _clear_cantiere,
    _fase_id => _fase_id,
    _clear_fase => _clear_fase,
    _data => _data,
    _ora_inizio => _ora_inizio,
    _clear_ora_inizio => _clear_ora_inizio,
    _ora_fine => _ora_fine,
    _clear_ora_fine => _clear_ora_fine,
    _pausa_minuti => _pausa_minuti,
    _ore => _ore,
    _descrizione_lavori => _descrizione_lavori,
    _note => _note,
    _clear_note => _clear_note,
    _righe_personale => NULL,
    _motivo => _override_motivo
  );
  RETURN _res.updated_at;
END;
$function$;