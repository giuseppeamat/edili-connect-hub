
-- 1. Colonne previsti sulle voci preventivo
ALTER TABLE public.preventivo_voci
  ADD COLUMN ore_previste numeric(12,2),
  ADD COLUMN costo_orario_previsto numeric(12,4),
  ADD COLUMN costo_manodopera_previsto numeric(14,2),
  ADD COLUMN costo_manodopera_manuale boolean NOT NULL DEFAULT false,
  ADD COLUMN costo_materiali_previsto numeric(14,2),
  ADD COLUMN costo_noli_previsto numeric(14,2),
  ADD COLUMN costo_subappalti_previsto numeric(14,2),
  ADD COLUMN costo_previsto_totale numeric(14,2);

ALTER TABLE public.preventivo_voci
  ADD CONSTRAINT preventivo_voci_previsti_nn CHECK (
    (ore_previste IS NULL OR ore_previste >= 0) AND
    (costo_orario_previsto IS NULL OR costo_orario_previsto >= 0) AND
    (costo_manodopera_previsto IS NULL OR costo_manodopera_previsto >= 0) AND
    (costo_materiali_previsto IS NULL OR costo_materiali_previsto >= 0) AND
    (costo_noli_previsto IS NULL OR costo_noli_previsto >= 0) AND
    (costo_subappalti_previsto IS NULL OR costo_subappalti_previsto >= 0) AND
    (costo_previsto_totale IS NULL OR costo_previsto_totale >= 0)
  );

-- 2. Default catalogo
ALTER TABLE public.catalogo_sottovoci
  ADD COLUMN costo_materiali_unitario numeric(14,4),
  ADD COLUMN costo_noli_unitario numeric(14,4),
  ADD COLUMN costo_subappalti_unitario numeric(14,4);
ALTER TABLE public.catalogo_sottovoci
  ADD CONSTRAINT catalogo_sottovoci_previsti_nn CHECK (
    (costo_materiali_unitario IS NULL OR costo_materiali_unitario >= 0) AND
    (costo_noli_unitario IS NULL OR costo_noli_unitario >= 0) AND
    (costo_subappalti_unitario IS NULL OR costo_subappalti_unitario >= 0)
  );
-- colonne economiche: nessun grant SELECT diretto (i grant di colonna esistenti restano invariati)

-- 3. Ore previste sul budget
ALTER TABLE public.commessa_budget_voci ADD COLUMN ore_previste numeric(12,2);
ALTER TABLE public.commessa_budget_voci
  ADD CONSTRAINT cbv_ore_previste_nn CHECK (ore_previste IS NULL OR ore_previste >= 0);

-- 4. Costo orario medio del personale con tariffa valida oggi
CREATE OR REPLACE FUNCTION public._costo_orario_medio(_org uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT ROUND(AVG(t.costo_orario), 2)
  FROM (
    SELECT DISTINCT ON (COALESCE(c.membro_id, c.user_id)) c.costo_orario
    FROM public.personale_costi_orari c
    LEFT JOIN public.organization_members m ON m.id = c.membro_id
    WHERE c.organization_id = _org
      AND c.archived_at IS NULL
      AND c.valido_dal <= CURRENT_DATE
      AND (c.valido_al IS NULL OR c.valido_al >= CURRENT_DATE)
      AND (c.membro_id IS NULL OR (m.archived_at IS NULL AND COALESCE(m.is_active, true)))
    ORDER BY COALESCE(c.membro_id, c.user_id), c.valido_dal DESC
  ) t
$$;
REVOKE EXECUTE ON FUNCTION public._costo_orario_medio(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._costo_orario_medio(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.get_costo_orario_medio_previsto()
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _org uuid;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  IF _org IS NULL OR NOT public.has_any_role(_org, ARRAY['proprietario','amministratore','ufficio_tecnico','amministrazione','responsabile_commessa']::public.app_role[]) THEN
    RETURN NULL;
  END IF;
  RETURN public._costo_orario_medio(_org);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.get_costo_orario_medio_previsto() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_costo_orario_medio_previsto() TO authenticated, service_role;

-- 5. Precompilazione da catalogo all'inserimento (catalogo / import computo)
CREATE OR REPLACE FUNCTION public.tg_voce_previsti_da_catalogo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE s public.catalogo_sottovoci%ROWTYPE; _tar numeric;
BEGIN
  IF NEW.catalogo_sottovoce_id IS NULL
     OR current_setting('cantiereos.copia_voci', true) = 'on'
     OR NEW.ore_previste IS NOT NULL OR NEW.costo_manodopera_previsto IS NOT NULL
     OR NEW.costo_materiali_previsto IS NOT NULL OR NEW.costo_noli_previsto IS NOT NULL
     OR NEW.costo_subappalti_previsto IS NOT NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO s FROM public.catalogo_sottovoci
   WHERE id = NEW.catalogo_sottovoce_id AND organization_id = NEW.organization_id;
  IF NOT FOUND OR (s.ore_per_unita IS NULL AND s.costo_materiali_unitario IS NULL
                   AND s.costo_noli_unitario IS NULL AND s.costo_subappalti_unitario IS NULL) THEN
    RETURN NEW;
  END IF;
  IF s.ore_per_unita IS NOT NULL THEN
    NEW.ore_previste := ROUND(s.ore_per_unita * COALESCE(NEW.quantita,0), 2);
    _tar := public._costo_orario_medio(NEW.organization_id);
    NEW.costo_orario_previsto := _tar;
  END IF;
  IF s.costo_materiali_unitario IS NOT NULL THEN
    NEW.costo_materiali_previsto := ROUND(s.costo_materiali_unitario * COALESCE(NEW.quantita,0), 2);
  END IF;
  IF s.costo_noli_unitario IS NOT NULL THEN
    NEW.costo_noli_previsto := ROUND(s.costo_noli_unitario * COALESCE(NEW.quantita,0), 2);
  END IF;
  IF s.costo_subappalti_unitario IS NOT NULL THEN
    NEW.costo_subappalti_previsto := ROUND(s.costo_subappalti_unitario * COALESCE(NEW.quantita,0), 2);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.tg_voce_previsti_da_catalogo() FROM public, anon, authenticated;

-- eseguito prima di tg_voce_calc (ordine alfabetico dei trigger BEFORE)
CREATE TRIGGER tg_voce_a_previsti_catalogo
  BEFORE INSERT ON public.preventivo_voci
  FOR EACH ROW EXECUTE FUNCTION public.tg_voce_previsti_da_catalogo();

-- 6. Calcolo voce: previsti -> costo (invariato se nessun previsto)
CREATE OR REPLACE FUNCTION public.tg_calc_voce()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  lordo NUMERIC(14,4);
  sconto NUMERIC(14,4);
  scontato NUMERIC(14,4);
  maggior NUMERIC(14,4);
  netto NUMERIC(14,2);
  costo_t NUMERIC(14,2);
  has_prev BOOLEAN;
BEGIN
  -- Manodopera prevista: ore x costo orario, salvo inserimento manuale
  IF NOT COALESCE(NEW.costo_manodopera_manuale, false) THEN
    IF NEW.ore_previste IS NOT NULL AND NEW.costo_orario_previsto IS NOT NULL THEN
      NEW.costo_manodopera_previsto := ROUND(NEW.ore_previste * NEW.costo_orario_previsto, 2);
    ELSE
      NEW.costo_manodopera_previsto := NULL;
    END IF;
  END IF;

  has_prev := NEW.costo_manodopera_previsto IS NOT NULL OR NEW.costo_materiali_previsto IS NOT NULL
           OR NEW.costo_noli_previsto IS NOT NULL OR NEW.costo_subappalti_previsto IS NOT NULL;

  IF has_prev THEN
    NEW.costo_previsto_totale := ROUND(COALESCE(NEW.costo_manodopera_previsto,0) + COALESCE(NEW.costo_materiali_previsto,0)
      + COALESCE(NEW.costo_noli_previsto,0) + COALESCE(NEW.costo_subappalti_previsto,0), 2);
    IF NEW.quantita > 0 THEN
      NEW.costo_unitario := ROUND(NEW.costo_previsto_totale / NEW.quantita, 4);
    END IF;
  ELSE
    NEW.costo_previsto_totale := NULL;
  END IF;

  IF NEW.prezzo_unitario = 0 AND NEW.costo_unitario > 0 THEN
    NEW.prezzo_unitario := ROUND(NEW.costo_unitario * (1 + COALESCE(NEW.ricarico_pct,0)/100), 4);
  END IF;

  lordo := NEW.prezzo_unitario * NEW.quantita;
  sconto := lordo * COALESCE(NEW.sconto_pct,0) / 100;
  scontato := lordo - sconto;
  maggior := scontato * COALESCE(NEW.maggiorazione_pct,0) / 100;
  netto := ROUND(scontato + maggior, 2);
  IF has_prev THEN
    costo_t := NEW.costo_previsto_totale;
  ELSE
    costo_t := ROUND(NEW.costo_unitario * NEW.quantita, 2);
  END IF;

  NEW.importo_netto := netto;
  NEW.costo_totale := costo_t;
  NEW.totale := netto;
  NEW.margine := netto - costo_t;
  NEW.margine_pct := CASE WHEN netto > 0 THEN ROUND((netto - costo_t) / netto * 100, 2) ELSE 0 END;
  RETURN NEW;
END;
$$;

-- 7. Nuova versione: copia anche i previsti senza ricalcolarli dal catalogo
CREATE OR REPLACE FUNCTION public.create_preventivo_nuova_versione(_preventivo_id uuid, _motivo text DEFAULT NULL::text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  p RECORD;
  _uid uuid := auth.uid();
  _new_id uuid;
  _new_version int;
  _root uuid;
  cat RECORD;
  _new_cat_id uuid;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Non autenticato' USING ERRCODE='42501'; END IF;
  SELECT * INTO p FROM public.preventivi WHERE id = _preventivo_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Preventivo non trovato'; END IF;
  IF NOT public.has_any_role(p.organization_id, ARRAY['proprietario','amministratore','ufficio_tecnico']::app_role[]) THEN
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501';
  END IF;

  _root := COALESCE(p.root_preventivo_id, p.id);

  SELECT COALESCE(MAX(versione),0)+1 INTO _new_version
  FROM public.preventivi
  WHERE organization_id = p.organization_id
    AND (id = _root OR root_preventivo_id = _root)
    AND numero = p.numero;

  INSERT INTO public.preventivi (
    organization_id, cliente_id, numero, versione, stato, tipo, titolo, oggetto, note,
    data_preventivo, data_validita, responsabile_id,
    sconto_globale_pct, maggiorazione_globale_pct, spese_accessorie, iva_default_pct,
    condizioni_pagamento, tempi_esecuzione, esclusioni, garanzie, condizioni_generali, firma_referente,
    root_preventivo_id, parent_version_id, is_current_version, motivo_nuova_versione, created_by
  ) VALUES (
    p.organization_id, p.cliente_id, p.numero, _new_version, 'bozza', p.tipo, p.titolo, p.oggetto, p.note,
    CURRENT_DATE, p.data_validita, p.responsabile_id,
    p.sconto_globale_pct, p.maggiorazione_globale_pct, p.spese_accessorie, p.iva_default_pct,
    p.condizioni_pagamento, p.tempi_esecuzione, p.esclusioni, p.garanzie, p.condizioni_generali, p.firma_referente,
    _root, p.id, true, _motivo, _uid
  ) RETURNING id INTO _new_id;

  UPDATE public.preventivi
    SET is_current_version = false,
        superseded_at = now(),
        superseded_by = _new_id,
        updated_at = now()
    WHERE id = _preventivo_id;

  PERFORM set_config('cantiereos.copia_voci', 'on', true);

  FOR cat IN SELECT * FROM public.preventivo_categorie WHERE preventivo_id = _preventivo_id ORDER BY posizione LOOP
    INSERT INTO public.preventivo_categorie (
      organization_id, preventivo_id, titolo, descrizione, posizione, catalogo_macrovoce_id
    )
    VALUES (p.organization_id, _new_id, cat.titolo, cat.descrizione, cat.posizione, cat.catalogo_macrovoce_id)
    RETURNING id INTO _new_cat_id;

    INSERT INTO public.preventivo_voci (
      organization_id, preventivo_id, categoria_id, ordine, codice, capitolo, categoria,
      descrizione, unita_misura, quantita, costo_unitario, ricarico_pct, prezzo_unitario,
      sconto_pct, maggiorazione_pct, iva_pct, note, catalogo_sottovoce_id,
      ore_previste, costo_orario_previsto, costo_manodopera_previsto, costo_manodopera_manuale,
      costo_materiali_previsto, costo_noli_previsto, costo_subappalti_previsto
    )
    SELECT p.organization_id, _new_id, _new_cat_id, v.ordine, v.codice, v.capitolo, v.categoria,
           v.descrizione, v.unita_misura, v.quantita, v.costo_unitario, v.ricarico_pct, v.prezzo_unitario,
           v.sconto_pct, v.maggiorazione_pct, v.iva_pct, v.note, v.catalogo_sottovoce_id,
           v.ore_previste, v.costo_orario_previsto, v.costo_manodopera_previsto, v.costo_manodopera_manuale,
           v.costo_materiali_previsto, v.costo_noli_previsto, v.costo_subappalti_previsto
    FROM public.preventivo_voci v
    WHERE v.categoria_id = cat.id
    ORDER BY v.ordine;
  END LOOP;

  PERFORM set_config('cantiereos.copia_voci', 'off', true);

  INSERT INTO public.audit_log (organization_id, user_id, action, entity, entity_id, metadata)
  VALUES (p.organization_id, _uid, 'new_version', 'preventivi', _new_id,
          jsonb_build_object('from', _preventivo_id, 'versione', _new_version, 'motivo', _motivo));

  RETURN _new_id;
END;
$function$;

-- 8. Default previsti del catalogo: scrittura via RPC auditata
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
  IF NOT public.can_see_econ(_org) AND NOT public.has_any_role(_org, ARRAY['ufficio_tecnico']::public.app_role[]) THEN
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
REVOKE EXECUTE ON FUNCTION public.save_catalogo_sottovoce_previsti(uuid, timestamptz, numeric, numeric, numeric) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_catalogo_sottovoce_previsti(uuid, timestamptz, numeric, numeric, numeric) TO authenticated, service_role;

-- 9. Lettura catalogo con i nuovi default (economici filtrati)
CREATE OR REPLACE FUNCTION public.get_catalogo_lavorazioni(_include_archived boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _org UUID;
  _econ BOOLEAN;
  _manage BOOLEAN;
  _show_arch BOOLEAN;
  _macro JSONB;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  PERFORM public.ensure_catalogo_lavorazioni(_org);

  _econ := public.can_see_econ(_org);
  _manage := public.has_any_role(
    _org,
    ARRAY['proprietario','amministratore','ufficio_tecnico','amministrazione']::public.app_role[]
  );
  _show_arch := COALESCE(_include_archived, false) AND _manage;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'codice', m.codice,
        'descrizione', m.descrizione,
        'ordine', m.ordine,
        'sinonimi', m.sinonimi,
        'archived_at', m.archived_at,
        'updated_at', m.updated_at,
        'sottovoci', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', s.id,
              'macrovoce_id', s.macrovoce_id,
              'codice', s.codice,
              'descrizione', s.descrizione,
              'ordine', s.ordine,
              'unita_misura', s.unita_misura,
              'prezzo_riferimento', CASE WHEN _econ THEN s.prezzo_riferimento ELSE NULL END,
              'costo_riferimento', CASE WHEN _econ THEN s.costo_riferimento ELSE NULL END,
              'ore_per_unita', CASE WHEN _econ THEN s.ore_per_unita ELSE NULL END,
              'costo_materiali_unitario', CASE WHEN _econ THEN s.costo_materiali_unitario ELSE NULL END,
              'costo_noli_unitario', CASE WHEN _econ THEN s.costo_noli_unitario ELSE NULL END,
              'costo_subappalti_unitario', CASE WHEN _econ THEN s.costo_subappalti_unitario ELSE NULL END,
              'sinonimi', s.sinonimi,
              'archived_at', s.archived_at,
              'updated_at', s.updated_at
            )
            ORDER BY (s.archived_at IS NOT NULL), s.ordine, s.descrizione
          )
          FROM public.catalogo_sottovoci s
          WHERE s.organization_id = _org
            AND s.macrovoce_id = m.id
            AND (_show_arch OR s.archived_at IS NULL)
        ), '[]'::jsonb)
      )
      ORDER BY (m.archived_at IS NOT NULL), m.ordine, m.descrizione
    ),
    '[]'::jsonb
  ) INTO _macro
  FROM public.catalogo_macrovoci m
  WHERE m.organization_id = _org
    AND (_show_arch OR m.archived_at IS NULL);

  RETURN jsonb_build_object(
    'can_see_costs', _econ,
    'can_manage', _manage,
    'macrovoci', _macro
  );
END;
$function$;

-- 10. Import budget: previsti per tipo collegati alla voce
CREATE OR REPLACE FUNCTION public.import_budget_from_preventivo(_commessa_id uuid, _expected_updated_at timestamptz, _strategy text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_org UUID; v_upd TIMESTAMPTZ; v_mod TEXT; v_prev UUID;
  v_ricavi_creati   INT := 0;
  v_costi_creati    INT := 0;
  v_ricavi_ignorati INT := 0;
  v_costi_ignorati  INT := 0;
  v_no_costo        INT := 0;
  v_pos INT; v_exists BOOLEAN; v_has_voci BOOLEAN;
  r RECORD; v_categoria_costo TEXT;
  c RECORD; v_desc TEXT;
BEGIN
  IF _strategy NOT IN ('init_if_empty','add_missing') THEN
    RAISE EXCEPTION 'Strategia non valida';
  END IF;
  PERFORM public._assert_commessa_budget_mutabile(_commessa_id);

  SELECT organization_id, updated_at, budget_modalita, preventivo_id
    INTO v_org, v_upd, v_mod, v_prev
    FROM public.commesse WHERE id=_commessa_id FOR UPDATE;
  IF v_upd <> _expected_updated_at THEN RAISE EXCEPTION 'Il Budget è stato modificato da un altro utente. Ricarica i dati.' USING ERRCODE='40001'; END IF;
  IF v_prev IS NULL THEN RAISE EXCEPTION 'Nessun preventivo collegato'; END IF;
  IF v_mod <> 'analitico' THEN RAISE EXCEPTION 'Passa alla modalità analitica per gestire le voci di Budget.'; END IF;

  SELECT EXISTS(SELECT 1 FROM public.commessa_budget_voci
    WHERE commessa_id=_commessa_id AND archived_at IS NULL) INTO v_has_voci;
  IF _strategy='init_if_empty' AND v_has_voci THEN
    RAISE EXCEPTION 'Budget non vuoto: usare strategia add_missing';
  END IF;

  SELECT COALESCE(MAX(posizione),0) INTO v_pos FROM public.commessa_budget_voci
    WHERE commessa_id=_commessa_id AND archived_at IS NULL;

  FOR r IN
    SELECT id, codice, descrizione, unita_misura, quantita, costo_unitario, costo_totale,
           prezzo_unitario, importo_netto, categoria,
           ore_previste, costo_orario_previsto, costo_manodopera_previsto, costo_manodopera_manuale,
           costo_materiali_previsto, costo_noli_previsto, costo_subappalti_previsto, costo_previsto_totale
    FROM public.preventivo_voci
    WHERE preventivo_id = v_prev AND organization_id = v_org
    ORDER BY ordine
  LOOP
    v_desc := COALESCE(NULLIF(r.descrizione,''), '(voce senza descrizione)');
    SELECT EXISTS(SELECT 1 FROM public.commessa_budget_voci
      WHERE commessa_id=_commessa_id AND preventivo_voce_id=r.id
        AND archived_at IS NULL AND fonte='preventivo' AND tipo='ricavo') INTO v_exists;
    IF v_exists THEN
      v_ricavi_ignorati := v_ricavi_ignorati + 1;
    ELSE
      v_pos := v_pos + 1;
      INSERT INTO public.commessa_budget_voci(
        organization_id, commessa_id, tipo, categoria, descrizione, codice,
        unita_misura, quantita, prezzo_unitario, importo_previsto,
        importo_impegnato, importo_sostenuto, costo_residuo_stimato,
        fonte, preventivo_voce_id, posizione, is_locked, created_by
      ) VALUES (
        v_org, _commessa_id, 'ricavo', 'contratto',
        v_desc, r.codice,
        r.unita_misura, r.quantita, r.prezzo_unitario, COALESCE(r.importo_netto,0),
        0, 0, 0, 'preventivo', r.id, v_pos, true, auth.uid()
      );
      v_ricavi_creati := v_ricavi_creati + 1;
    END IF;

    IF r.costo_previsto_totale IS NOT NULL OR COALESCE(r.ore_previste,0) > 0 THEN
      -- Previsti ripartiti per tipo: una voce di costo per componente
      FOR c IN
        SELECT * FROM (VALUES
          ('manodopera', r.costo_manodopera_previsto, r.ore_previste, 1),
          ('materiali',  r.costo_materiali_previsto,  NULL::numeric, 2),
          ('noleggi',    r.costo_noli_previsto,       NULL::numeric, 3),
          ('subappalti', r.costo_subappalti_previsto, NULL::numeric, 4)
        ) AS t(cat, importo, ore, ord)
        WHERE COALESCE(t.importo,0) > 0 OR COALESCE(t.ore,0) > 0
        ORDER BY t.ord
      LOOP
        SELECT EXISTS(SELECT 1 FROM public.commessa_budget_voci
          WHERE commessa_id=_commessa_id AND preventivo_voce_id=r.id
            AND archived_at IS NULL AND fonte='preventivo' AND tipo='costo'
            AND categoria = c.cat) INTO v_exists;
        IF v_exists THEN
          v_costi_ignorati := v_costi_ignorati + 1;
        ELSE
          v_pos := v_pos + 1;
          INSERT INTO public.commessa_budget_voci(
            organization_id, commessa_id, tipo, categoria, descrizione, codice,
            unita_misura, quantita, prezzo_unitario, importo_previsto,
            importo_impegnato, importo_sostenuto, costo_residuo_stimato,
            fonte, preventivo_voce_id, posizione, is_locked, created_by, ore_previste
          ) VALUES (
            v_org, _commessa_id, 'costo', c.cat, v_desc, r.codice,
            CASE WHEN c.cat = 'manodopera' THEN 'h' ELSE r.unita_misura END,
            CASE WHEN c.cat = 'manodopera' THEN r.ore_previste ELSE r.quantita END,
            CASE WHEN c.cat = 'manodopera' THEN
                   CASE WHEN r.costo_manodopera_manuale THEN NULL ELSE r.costo_orario_previsto END
                 WHEN COALESCE(r.quantita,0) > 0 THEN ROUND(COALESCE(c.importo,0) / r.quantita, 4)
                 ELSE NULL END,
            COALESCE(c.importo, 0),
            0, 0, 0, 'preventivo', r.id, v_pos, true, auth.uid(),
            CASE WHEN c.cat = 'manodopera' THEN r.ore_previste ELSE NULL END
          );
          v_costi_creati := v_costi_creati + 1;
        END IF;
      END LOOP;
    ELSIF COALESCE(r.costo_totale, r.costo_unitario * r.quantita, 0) > 0 THEN
      v_categoria_costo := CASE
        WHEN lower(COALESCE(r.categoria,'')) LIKE '%manodop%' THEN 'manodopera'
        WHEN lower(COALESCE(r.categoria,'')) LIKE '%materia%' THEN 'materiali'
        WHEN lower(COALESCE(r.categoria,'')) LIKE '%subapp%' THEN 'subappalti'
        WHEN lower(COALESCE(r.categoria,'')) LIKE '%noleg%' THEN 'noleggi'
        WHEN lower(COALESCE(r.categoria,'')) LIKE '%mezz%' THEN 'mezzi'
        WHEN lower(COALESCE(r.categoria,'')) LIKE '%trasp%' THEN 'trasporti'
        WHEN lower(COALESCE(r.categoria,'')) LIKE '%sicur%' THEN 'sicurezza'
        ELSE 'altro'
      END;
      SELECT EXISTS(SELECT 1 FROM public.commessa_budget_voci
        WHERE commessa_id=_commessa_id AND preventivo_voce_id=r.id
          AND archived_at IS NULL AND fonte='preventivo' AND tipo='costo') INTO v_exists;
      IF v_exists THEN
        v_costi_ignorati := v_costi_ignorati + 1;
      ELSE
        v_pos := v_pos + 1;
        INSERT INTO public.commessa_budget_voci(
          organization_id, commessa_id, tipo, categoria, descrizione, codice,
          unita_misura, quantita, prezzo_unitario, importo_previsto,
          importo_impegnato, importo_sostenuto, costo_residuo_stimato,
          fonte, preventivo_voce_id, posizione, is_locked, created_by
        ) VALUES (
          v_org, _commessa_id, 'costo', v_categoria_costo,
          v_desc, r.codice,
          r.unita_misura, r.quantita, r.costo_unitario,
          COALESCE(r.costo_totale, r.costo_unitario * r.quantita, 0),
          0, 0, 0, 'preventivo', r.id, v_pos, true, auth.uid()
        );
        v_costi_creati := v_costi_creati + 1;
      END IF;
    ELSE
      v_no_costo := v_no_costo + 1;
    END IF;
  END LOOP;

  PERFORM public.recalculate_commessa_budget(_commessa_id);
  PERFORM public._cbv_audit(v_org, _commessa_id, 'commessa.budget_imported_from_preventivo',
    jsonb_build_object(
      'strategy', _strategy,
      'ricavi_creati', v_ricavi_creati,
      'costi_creati', v_costi_creati,
      'ricavi_ignorati', v_ricavi_ignorati,
      'costi_ignorati', v_costi_ignorati,
      'senza_costo', v_no_costo
    ));

  RETURN jsonb_build_object(
    'ricavi_creati',   v_ricavi_creati,
    'costi_creati',    v_costi_creati,
    'ricavi_ignorati', v_ricavi_ignorati,
    'costi_ignorati',  v_costi_ignorati,
    'ignorati',        v_ricavi_ignorati + v_costi_ignorati,
    'senza_costo',     v_no_costo,
    'commessa_updated_at', (SELECT updated_at FROM public.commesse WHERE id=_commessa_id)
  );
END
$function$;
