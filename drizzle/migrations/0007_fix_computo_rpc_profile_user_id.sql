CREATE OR REPLACE FUNCTION public.save_computo_import_profilo(
  _id uuid DEFAULT NULL,
  _nome text DEFAULT NULL,
  _mapping jsonb DEFAULT NULL,
  _is_default boolean DEFAULT false
)
RETURNS TABLE(id uuid, nome text, is_default boolean, updated_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  _org UUID;
  _uid UUID;
  _nome_clean TEXT;
  _nome_norm TEXT;
  _res_id UUID;
  _res_upd TIMESTAMPTZ;
BEGIN
  SELECT pr.organization_id, pr.user_id INTO _org, _uid FROM public._rap_current_profile() pr;
  IF NOT public.has_any_role(_org, ARRAY['proprietario','amministratore','ufficio_tecnico','amministrazione']::public.app_role[]) THEN
    RAISE EXCEPTION 'Non sei autorizzato a salvare profili di importazione' USING ERRCODE='42501';
  END IF;

  _nome_clean := btrim(regexp_replace(COALESCE(_nome, ''), '\s+', ' ', 'g'));
  IF _nome_clean = '' OR length(_nome_clean) > 120 THEN
    RAISE EXCEPTION 'Nome profilo obbligatorio (max 120 caratteri)' USING ERRCODE='22023';
  END IF;
  _nome_norm := public.catalogo_normalize_text(_nome_clean);

  IF _mapping IS NULL OR jsonb_typeof(_mapping) <> 'object' THEN
    RAISE EXCEPTION 'Mappatura colonne non valida' USING ERRCODE='22023';
  END IF;

  IF COALESCE(_is_default, false) THEN
    UPDATE public.computo_import_profili
       SET is_default = false, updated_by = _uid
     WHERE organization_id = _org AND formato = 'excel_csv' AND is_default = true;
  END IF;

  IF _id IS NOT NULL THEN
    UPDATE public.computo_import_profili
       SET nome = _nome_clean,
           nome_norm = _nome_norm,
           mapping = _mapping,
           is_default = COALESCE(_is_default, false),
           updated_by = _uid
     WHERE id = _id AND organization_id = _org
     RETURNING id, updated_at INTO _res_id, _res_upd;

    IF _res_id IS NULL THEN
      RAISE EXCEPTION 'Profilo non trovato' USING ERRCODE='42501';
    END IF;
  ELSE
    INSERT INTO public.computo_import_profili (
      organization_id, nome, nome_norm, formato, mapping, is_default, created_by, updated_by
    ) VALUES (
      _org, _nome_clean, _nome_norm, 'excel_csv', _mapping, COALESCE(_is_default, false), _uid, _uid
    )
    ON CONFLICT (organization_id, formato, nome_norm)
    DO UPDATE SET
      nome = EXCLUDED.nome,
      mapping = EXCLUDED.mapping,
      is_default = EXCLUDED.is_default,
      updated_by = _uid
    RETURNING id, updated_at INTO _res_id, _res_upd;
  END IF;

  PERFORM public._log_audit(
    _org,
    'computo_profilo.saved',
    'computo_import_profili',
    _res_id,
    jsonb_build_object('nome', _nome_clean, 'is_default', COALESCE(_is_default, false))
  );

  RETURN QUERY SELECT _res_id, _nome_clean, COALESCE(_is_default, false), _res_upd;
END;
$function$;

CREATE OR REPLACE FUNCTION public.import_computo_excel_preventivo(
  _preventivo_id uuid DEFAULT NULL,
  _nuovo_preventivo jsonb DEFAULT NULL,
  _payload jsonb DEFAULT '{}'::jsonb
)
RETURNS TABLE(
  preventivo_id uuid,
  numero text,
  categorie_create integer,
  categorie_riutilizzate integer,
  voci_importate integer,
  dettagli_importati integer,
  sinonimi_aggiunti integer,
  sottovoci_catalogo_create integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  _org UUID;
  _uid UUID;
  _econ BOOLEAN;
  _righe JSONB;
  _righe_len INT;
  _sinonimi JSONB;
  _aggiungi_catalogo BOOLEAN;
  _nome_file TEXT;
  _p public.preventivi%ROWTYPE;
  _target_prev_id UUID;
  _target_numero TEXT;
  _iva_default NUMERIC(5,2);
  _oggetto TEXT;
  _titolo TEXT;
  _cliente_id UUID;
  _data_prev DATE;
  _note TEXT;
  _cat_create INT := 0;
  _cat_reused INT := 0;
  _voci_cnt INT := 0;
  _dettagli_cnt INT := 0;
  _sin_cnt INT := 0;
  _cat_sv_cnt INT := 0;
  _reused_cat_ids UUID[] := '{}'::uuid[];
  _created_cat_ids UUID[] := '{}'::uuid[];
  _sin_item JSONB;
  _sin_macro_id UUID;
  _sin_text TEXT;
  _old_sin TEXT[];
  _new_sin TEXT[];
  _riga JSONB;
  _macro_id UUID;
  _macro_desc TEXT;
  _fase_titolo TEXT;
  _fase_norm TEXT;
  _cat_id UUID;
  _pos INT;
  _ord INT;
  _codice TEXT;
  _titolo_breve TEXT;
  _descrizione TEXT;
  _um TEXT;
  _qty NUMERIC(14,4);
  _prezzo NUMERIC(14,4);
  _sottovoce_id UUID;
  _cat_sv_desc TEXT;
  _cat_sv_norm TEXT;
  _cat_sv_ord INT;
  _voce_id UUID;
  _dettagli JSONB;
  _det JSONB;
  _d_ord INT;
  _d_desc TEXT;
  _d_misura TEXT;
  _d_um TEXT;
  _d_qty NUMERIC(14,4);
BEGIN
  SELECT pr.organization_id, pr.user_id INTO _org, _uid FROM public._rap_current_profile() pr;
  IF NOT public.has_any_role(_org, ARRAY['proprietario','amministratore','ufficio_tecnico','amministrazione']::public.app_role[]) THEN
    RAISE EXCEPTION 'Non sei autorizzato a importare computi nei preventivi' USING ERRCODE='42501';
  END IF;

  _econ := public.can_see_econ(_org);

  _righe := COALESCE(_payload->'righe', '[]'::jsonb);
  IF jsonb_typeof(_righe) <> 'array' THEN
    RAISE EXCEPTION 'Formato elenco voci non valido' USING ERRCODE='22023';
  END IF;

  _righe_len := jsonb_array_length(_righe);
  IF _righe_len = 0 THEN
    RAISE EXCEPTION 'Seleziona almeno una voce da importare' USING ERRCODE='22023';
  END IF;
  IF _righe_len > 2000 THEN
    RAISE EXCEPTION 'Limite massimo di 2000 voci per importazione superato (%). Suddividi il computo in più file.', _righe_len USING ERRCODE='22023';
  END IF;

  _aggiungi_catalogo := COALESCE((_payload->>'aggiungi_al_catalogo')::boolean, false);
  _nome_file := NULLIF(btrim(COALESCE(_payload->>'nome_file', '')), '');
  _sinonimi := COALESCE(_payload->'sinonimi_da_salvare', '[]'::jsonb);

  IF _preventivo_id IS NOT NULL THEN
    SELECT * INTO _p FROM public.preventivi WHERE id = _preventivo_id FOR UPDATE;
    IF NOT FOUND OR _p.organization_id <> _org THEN
      RAISE EXCEPTION 'Preventivo non trovato' USING ERRCODE='42501';
    END IF;
    IF NOT _p.is_current_version THEN
      RAISE EXCEPTION 'Impossibile importare in una versione superata del preventivo' USING ERRCODE='22023';
    END IF;
    IF _p.stato <> 'bozza' THEN
      RAISE EXCEPTION 'L''importazione di un computo è consentita solo su preventivi in bozza' USING ERRCODE='22023';
    END IF;

    _target_prev_id := _p.id;
    _target_numero := _p.numero;
    _iva_default := COALESCE(_p.iva_default_pct, 22);
  ELSE
    IF _nuovo_preventivo IS NULL OR jsonb_typeof(_nuovo_preventivo) <> 'object' THEN
      RAISE EXCEPTION 'Dati del nuovo preventivo mancanti' USING ERRCODE='22023';
    END IF;

    _oggetto := btrim(COALESCE(_nuovo_preventivo->>'oggetto', ''));
    IF _oggetto = '' OR length(_oggetto) > 500 THEN
      RAISE EXCEPTION 'Oggetto del preventivo obbligatorio (max 500 caratteri)' USING ERRCODE='22023';
    END IF;
    _titolo := NULLIF(btrim(COALESCE(_nuovo_preventivo->>'titolo', '')), '');
    IF _titolo IS NOT NULL AND length(_titolo) > 200 THEN
      _titolo := left(_titolo, 200);
    END IF;
    _note := NULLIF(btrim(COALESCE(_nuovo_preventivo->>'note', '')), '');
    _data_prev := COALESCE(NULLIF(btrim(COALESCE(_nuovo_preventivo->>'data_preventivo', '')), '')::date, CURRENT_DATE);
    _iva_default := COALESCE((_nuovo_preventivo->>'iva_default_pct')::numeric, 22);
    IF _iva_default < 0 OR _iva_default > 100 THEN
      RAISE EXCEPTION 'Aliquota IVA non valida' USING ERRCODE='22023';
    END IF;

    _cliente_id := NULLIF(btrim(COALESCE(_nuovo_preventivo->>'cliente_id', '')), '')::uuid;
    IF _cliente_id IS NOT NULL THEN
      PERFORM 1 FROM public.clienti WHERE id = _cliente_id AND organization_id = _org;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Cliente non valido per questa organizzazione' USING ERRCODE='42501';
      END IF;
    END IF;

    _target_numero := public.assign_preventivo_numero(_org, EXTRACT(YEAR FROM _data_prev)::int);

    INSERT INTO public.preventivi (
      organization_id, numero, versione, is_current_version, stato,
      cliente_id, titolo, oggetto, data_preventivo, iva_default_pct, note, created_by
    ) VALUES (
      _org, _target_numero, 1, true, 'bozza',
      _cliente_id, _titolo, _oggetto, _data_prev, _iva_default, _note, _uid
    )
    RETURNING id INTO _target_prev_id;

    UPDATE public.preventivi SET root_preventivo_id = _target_prev_id WHERE id = _target_prev_id;
  END IF;

  IF jsonb_typeof(_sinonimi) = 'array' AND jsonb_array_length(_sinonimi) > 0 THEN
    FOR _sin_item IN SELECT value FROM jsonb_array_elements(_sinonimi)
    LOOP
      _sin_macro_id := NULLIF(btrim(COALESCE(_sin_item->>'macrovoce_id', '')), '')::uuid;
      _sin_text := btrim(regexp_replace(COALESCE(_sin_item->>'sinonimo', ''), '\s+', ' ', 'g'));
      IF _sin_macro_id IS NULL OR _sin_text = '' THEN
        CONTINUE;
      END IF;

      SELECT cm.sinonimi, cm.descrizione INTO _old_sin, _macro_desc
        FROM public.catalogo_macrovoci cm
        WHERE cm.id = _sin_macro_id AND cm.organization_id = _org AND cm.archived_at IS NULL
        FOR UPDATE;
      IF NOT FOUND THEN
        CONTINUE;
      END IF;

      IF public.catalogo_normalize_text(_sin_text) = public.catalogo_normalize_text(_macro_desc) THEN
        CONTINUE;
      END IF;

      _new_sin := public._catalogo_clean_sinonimi(COALESCE(_old_sin, '{}'::text[]) || ARRAY[left(_sin_text, 120)]);
      IF COALESCE(array_length(_new_sin, 1), 0) <= 50 AND _new_sin IS DISTINCT FROM _old_sin THEN
        UPDATE public.catalogo_macrovoci
           SET sinonimi = _new_sin, updated_by = _uid
         WHERE id = _sin_macro_id AND organization_id = _org;
        _sin_cnt := _sin_cnt + 1;
      END IF;
    END LOOP;
  END IF;

  FOR _riga IN SELECT value FROM jsonb_array_elements(_righe)
  LOOP
    _descrizione := btrim(COALESCE(_riga->>'descrizione', ''));
    IF _descrizione = '' THEN
      RAISE EXCEPTION 'Descrizione voce obbligatoria' USING ERRCODE='22023';
    END IF;
    _titolo_breve := NULLIF(left(btrim(COALESCE(_riga->>'titolo_breve', '')), 240), '');
    _codice := NULLIF(left(btrim(COALESCE(_riga->>'codice', '')), 50), '');
    _um := NULLIF(left(btrim(COALESCE(_riga->>'unita_misura', '')), 20), '');

    _qty := COALESCE((_riga->>'quantita')::numeric, 0);
    IF _qty < 0 THEN
      RAISE EXCEPTION 'Quantità non può essere negativa (voce %)', COALESCE(_codice, left(_descrizione, 40)) USING ERRCODE='22023';
    END IF;

    _prezzo := COALESCE((_riga->>'prezzo_unitario')::numeric, 0);
    IF _prezzo < 0 THEN
      RAISE EXCEPTION 'Prezzo unitario non può essere negativo (voce %)', COALESCE(_codice, left(_descrizione, 40)) USING ERRCODE='22023';
    END IF;

    _macro_id := NULLIF(btrim(COALESCE(_riga->>'macrovoce_id', '')), '')::uuid;
    _fase_titolo := COALESCE(NULLIF(left(btrim(COALESCE(_riga->>'fase_titolo', '')), 200), ''), 'Voci importate');

    _cat_id := NULL;
    IF _macro_id IS NOT NULL THEN
      SELECT cm.descrizione INTO _macro_desc
        FROM public.catalogo_macrovoci cm
        WHERE cm.id = _macro_id AND cm.organization_id = _org AND cm.archived_at IS NULL;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Macrovoce di catalogo non valida o archiviata' USING ERRCODE='22023';
      END IF;

      SELECT pc.id INTO _cat_id
        FROM public.preventivo_categorie pc
        WHERE pc.preventivo_id = _target_prev_id
          AND pc.organization_id = _org
          AND pc.catalogo_macrovoce_id = _macro_id
        ORDER BY pc.posizione ASC
        LIMIT 1;

      IF _cat_id IS NOT NULL THEN
        IF NOT (_cat_id = ANY(_created_cat_ids)) AND NOT (_cat_id = ANY(_reused_cat_ids)) THEN
          _reused_cat_ids := _reused_cat_ids || _cat_id;
          _cat_reused := _cat_reused + 1;
        END IF;
      ELSE
        SELECT COALESCE(MAX(pc.posizione), -1) + 1 INTO _pos
          FROM public.preventivo_categorie pc WHERE pc.preventivo_id = _target_prev_id;

        INSERT INTO public.preventivo_categorie (
          organization_id, preventivo_id, titolo, posizione, catalogo_macrovoce_id
        ) VALUES (
          _org, _target_prev_id, _macro_desc, _pos, _macro_id
        )
        RETURNING id INTO _cat_id;

        _created_cat_ids := _created_cat_ids || _cat_id;
        _cat_create := _cat_create + 1;
      END IF;
    ELSE
      _fase_norm := public.catalogo_normalize_text(_fase_titolo);
      SELECT pc.id INTO _cat_id
        FROM public.preventivo_categorie pc
        WHERE pc.preventivo_id = _target_prev_id
          AND pc.organization_id = _org
          AND pc.catalogo_macrovoce_id IS NULL
          AND public.catalogo_normalize_text(pc.titolo) = _fase_norm
        ORDER BY pc.posizione ASC
        LIMIT 1;

      IF _cat_id IS NOT NULL THEN
        IF NOT (_cat_id = ANY(_created_cat_ids)) AND NOT (_cat_id = ANY(_reused_cat_ids)) THEN
          _reused_cat_ids := _reused_cat_ids || _cat_id;
          _cat_reused := _cat_reused + 1;
        END IF;
      ELSE
        SELECT COALESCE(MAX(pc.posizione), -1) + 1 INTO _pos
          FROM public.preventivo_categorie pc WHERE pc.preventivo_id = _target_prev_id;

        INSERT INTO public.preventivo_categorie (
          organization_id, preventivo_id, titolo, posizione, catalogo_macrovoce_id
        ) VALUES (
          _org, _target_prev_id, _fase_titolo, _pos, NULL
        )
        RETURNING id INTO _cat_id;

        _created_cat_ids := _created_cat_ids || _cat_id;
        _cat_create := _cat_create + 1;
      END IF;
    END IF;

    _sottovoce_id := NULL;
    IF _aggiungi_catalogo AND _macro_id IS NOT NULL THEN
      _cat_sv_desc := left(btrim(COALESCE(_titolo_breve, _descrizione)), 200);
      _cat_sv_norm := public.catalogo_normalize_text(_cat_sv_desc);
      IF _cat_sv_norm <> '' THEN
        SELECT cs.id INTO _sottovoce_id
          FROM public.catalogo_sottovoci cs
          WHERE cs.organization_id = _org
            AND cs.macrovoce_id = _macro_id
            AND cs.descrizione_norm = _cat_sv_norm
            AND cs.archived_at IS NULL
          LIMIT 1;

        IF _sottovoce_id IS NULL THEN
          SELECT COALESCE(MAX(cs.ordine), 0) + 10 INTO _cat_sv_ord
            FROM public.catalogo_sottovoci cs
            WHERE cs.organization_id = _org AND cs.macrovoce_id = _macro_id;

          INSERT INTO public.catalogo_sottovoci (
            organization_id, macrovoce_id, codice, descrizione, descrizione_norm,
            unita_misura, prezzo_riferimento, ordine, created_by, updated_by
          ) VALUES (
            _org, _macro_id, _codice, _cat_sv_desc, _cat_sv_norm,
            _um, CASE WHEN _econ AND _prezzo > 0 THEN _prezzo ELSE NULL END,
            _cat_sv_ord, _uid, _uid
          )
          RETURNING id INTO _sottovoce_id;
          _cat_sv_cnt := _cat_sv_cnt + 1;
        END IF;
      END IF;
    END IF;

    SELECT COALESCE(MAX(pv.ordine), -1) + 1 INTO _ord
      FROM public.preventivo_voci pv WHERE pv.categoria_id = _cat_id;

    INSERT INTO public.preventivo_voci (
      organization_id, preventivo_id, categoria_id, ordine,
      codice, titolo_breve, descrizione, unita_misura, quantita,
      costo_unitario, prezzo_unitario, ricarico_pct, sconto_pct, maggiorazione_pct,
      iva_pct, catalogo_sottovoce_id
    ) VALUES (
      _org, _target_prev_id, _cat_id, _ord,
      _codice, _titolo_breve, _descrizione, _um, _qty,
      0, _prezzo, 0, 0, 0,
      _iva_default, _sottovoce_id
    )
    RETURNING id INTO _voce_id;
    _voci_cnt := _voci_cnt + 1;

    _dettagli := _riga->'dettagli';
    IF _dettagli IS NOT NULL AND jsonb_typeof(_dettagli) = 'array' AND jsonb_array_length(_dettagli) > 0 THEN
      _d_ord := 0;
      FOR _det IN SELECT value FROM jsonb_array_elements(_dettagli)
      LOOP
        _d_desc := btrim(COALESCE(_det->>'descrizione', ''));
        IF _d_desc = '' THEN
          CONTINUE;
        END IF;
        _d_misura := NULLIF(left(btrim(COALESCE(_det->>'misura', '')), 100), '');
        _d_um := NULLIF(left(btrim(COALESCE(_det->>'unita_misura', '')), 20), '');
        _d_qty := COALESCE((_det->>'quantita')::numeric, 0);
        IF _d_qty < 0 THEN
          RAISE EXCEPTION 'Quantità di dettaglio non può essere negativa' USING ERRCODE='22023';
        END IF;

        _dettagli_cnt := _dettagli_cnt + 1;
        IF _dettagli_cnt > 10000 THEN
          RAISE EXCEPTION 'Limite massimo di 10000 righe di dettaglio superato' USING ERRCODE='22023';
        END IF;

        INSERT INTO public.preventivo_voci_dettagli (
          organization_id, preventivo_id, voce_id, ordine,
          descrizione, misura, unita_misura, quantita
        ) VALUES (
          _org, _target_prev_id, _voce_id, _d_ord,
          left(_d_desc, 500), _d_misura, _d_um, _d_qty
        );
        _d_ord := _d_ord + 1;
      END LOOP;
    END IF;
  END LOOP;

  PERFORM public._log_audit(
    _org,
    'preventivo.computo_importato',
    'preventivi',
    _target_prev_id,
    jsonb_build_object(
      'nuovo_preventivo', (_preventivo_id IS NULL),
      'numero', _target_numero,
      'nome_file', _nome_file,
      'categorie_create', _cat_create,
      'categorie_riutilizzate', _cat_reused,
      'voci_importate', _voci_cnt,
      'dettagli_importati', _dettagli_cnt,
      'sinonimi_aggiunti', _sin_cnt,
      'sottovoci_catalogo_create', _cat_sv_cnt
    )
  );

  RETURN QUERY SELECT
    _target_prev_id,
    _target_numero,
    _cat_create,
    _cat_reused,
    _voci_cnt,
    _dettagli_cnt,
    _sin_cnt,
    _cat_sv_cnt;
END;
$function$;
