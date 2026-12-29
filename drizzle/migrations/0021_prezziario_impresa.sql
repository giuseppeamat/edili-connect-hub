-- ============================================================
-- PREZZIARIO DELL'IMPRESA (listino di vendita) + uso nei preventivi
-- ============================================================

CREATE OR REPLACE FUNCTION public.prezziario_codice_norm(_val text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $$ SELECT upper(regexp_replace(coalesce(_val, ''), '\s+', '', 'g')) $$;

-- 1. Voci del prezziario ------------------------------------------------
CREATE TABLE public.prezziario_voci (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  codice TEXT NOT NULL DEFAULT '',
  codice_norm TEXT NOT NULL DEFAULT '',
  capitolo TEXT,
  descrizione TEXT NOT NULL,
  unita_misura TEXT,
  prezzo_listino_cciaa NUMERIC(14,4) CHECK (prezzo_listino_cciaa IS NULL OR prezzo_listino_cciaa >= 0),
  prezzo_minimo NUMERIC(14,4) CHECK (prezzo_minimo IS NULL OR prezzo_minimo >= 0),
  prezzo_preventivo NUMERIC(14,4) CHECK (prezzo_preventivo IS NULL OR prezzo_preventivo >= 0),
  prezzo_massimo_sconto NUMERIC(14,4) CHECK (prezzo_massimo_sconto IS NULL OR prezzo_massimo_sconto >= 0),
  ordine INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ,
  archived_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT prezziario_voci_id_org_uq UNIQUE (id, organization_id),
  CONSTRAINT prezziario_voci_desc_nonempty CHECK (length(btrim(descrizione)) > 0),
  CONSTRAINT prezziario_voci_desc_len CHECK (length(descrizione) <= 20000),
  CONSTRAINT prezziario_voci_codice_len CHECK (length(codice) <= 60)
);

REVOKE ALL ON public.prezziario_voci FROM anon, authenticated, public;
-- Solo colonne NON economiche: i prezzi si leggono dalla RPC, che controlla i ruoli.
GRANT SELECT (id, organization_id, codice, codice_norm, capitolo, descrizione, unita_misura, ordine, archived_at, created_at, updated_at)
  ON public.prezziario_voci TO authenticated;
GRANT ALL ON public.prezziario_voci TO service_role;

CREATE INDEX idx_prezziario_voci_org_ord ON public.prezziario_voci (organization_id, ordine);
CREATE INDEX idx_prezziario_voci_org_codice ON public.prezziario_voci (organization_id, codice_norm);
CREATE INDEX idx_prezziario_voci_created_by ON public.prezziario_voci (created_by);
CREATE INDEX idx_prezziario_voci_updated_by ON public.prezziario_voci (updated_by);
CREATE INDEX idx_prezziario_voci_archived_by ON public.prezziario_voci (archived_by);

ALTER TABLE public.prezziario_voci ENABLE ROW LEVEL SECURITY;
CREATE POLICY "prezziario_voci_sel" ON public.prezziario_voci
  FOR SELECT TO authenticated USING (public.is_org_member(organization_id));

CREATE TRIGGER tg_prezziario_voci_upd BEFORE UPDATE ON public.prezziario_voci
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

-- 2. Copia dei prezzi al momento dell'aggiunta al preventivo -------------
CREATE TABLE public.prezziario_snapshot (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  prezziario_voce_id UUID,
  codice TEXT,
  prezzo_listino_cciaa NUMERIC(14,4),
  prezzo_minimo NUMERIC(14,4),
  prezzo_preventivo NUMERIC(14,4),
  prezzo_massimo_sconto NUMERIC(14,4),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT prezziario_snapshot_id_org_uq UNIQUE (id, organization_id),
  CONSTRAINT prezziario_snapshot_voce_fk FOREIGN KEY (prezziario_voce_id, organization_id)
    REFERENCES public.prezziario_voci(id, organization_id) ON DELETE SET NULL (prezziario_voce_id)
);
COMMENT ON TABLE public.prezziario_snapshot IS 'Copia immutabile dei quattro prezzi del prezziario al momento dell''aggiunta a un preventivo. Dati interni: mai nel PDF cliente. Nessun accesso diretto: lettura solo via RPC con controllo dei ruoli economici.';

REVOKE ALL ON public.prezziario_snapshot FROM anon, authenticated, public;
GRANT ALL ON public.prezziario_snapshot TO service_role;
CREATE INDEX idx_prezziario_snapshot_org ON public.prezziario_snapshot (organization_id);
CREATE INDEX idx_prezziario_snapshot_voce ON public.prezziario_snapshot (prezziario_voce_id, organization_id);
CREATE INDEX idx_prezziario_snapshot_created_by ON public.prezziario_snapshot (created_by);
ALTER TABLE public.prezziario_snapshot ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.preventivo_voci ADD COLUMN prezziario_snapshot_id UUID;
COMMENT ON COLUMN public.preventivo_voci.prezziario_snapshot_id IS 'Collegamento interno alla copia dei prezzi del prezziario; mai nel PDF cliente';
ALTER TABLE public.preventivo_voci
  ADD CONSTRAINT preventivo_voci_prezziario_snapshot_fk
  FOREIGN KEY (prezziario_snapshot_id, organization_id)
  REFERENCES public.prezziario_snapshot(id, organization_id)
  ON DELETE SET NULL (prezziario_snapshot_id);
CREATE INDEX idx_preventivo_voci_prezziario_snapshot
  ON public.preventivo_voci (prezziario_snapshot_id, organization_id)
  WHERE prezziario_snapshot_id IS NOT NULL;
GRANT SELECT (prezziario_snapshot_id), INSERT (prezziario_snapshot_id), UPDATE (prezziario_snapshot_id)
  ON public.preventivo_voci TO authenticated;

-- 3. Lettura del prezziario ---------------------------------------------
CREATE FUNCTION public.get_prezziario(_include_archived boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _org UUID; _econ BOOLEAN; _manage BOOLEAN; _show_arch BOOLEAN; _voci JSONB;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  IF _org IS NULL OR NOT public.is_org_member(_org) THEN
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE='42501';
  END IF;
  _econ := public.can_see_econ(_org);
  _manage := public.has_any_role(_org, ARRAY['proprietario','amministratore','ufficio_tecnico','amministrazione']::public.app_role[]);
  _show_arch := COALESCE(_include_archived, false) AND _manage;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', v.id, 'codice', v.codice, 'capitolo', v.capitolo, 'descrizione', v.descrizione,
      'unita_misura', v.unita_misura,
      'prezzo_listino_cciaa', CASE WHEN _econ THEN v.prezzo_listino_cciaa END,
      'prezzo_minimo', CASE WHEN _econ THEN v.prezzo_minimo END,
      'prezzo_preventivo', CASE WHEN _econ THEN v.prezzo_preventivo END,
      'prezzo_massimo_sconto', CASE WHEN _econ THEN v.prezzo_massimo_sconto END,
      'ordine', v.ordine, 'archived_at', v.archived_at, 'updated_at', v.updated_at
    ) ORDER BY (v.archived_at IS NOT NULL), v.ordine, v.codice, v.id), '[]'::jsonb)
  INTO _voci
  FROM public.prezziario_voci v
  WHERE v.organization_id = _org AND (_show_arch OR v.archived_at IS NULL);

  RETURN jsonb_build_object('can_see_prices', _econ, 'can_manage', _manage, 'voci', _voci);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.get_prezziario(boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_prezziario(boolean) TO authenticated, service_role;

-- 4. Aggiunta / modifica di una voce --------------------------------------
CREATE FUNCTION public.save_prezziario_voce(
  _id uuid DEFAULT NULL,
  _expected_updated_at timestamptz DEFAULT NULL,
  _codice text DEFAULT NULL,
  _capitolo text DEFAULT NULL,
  _descrizione text DEFAULT NULL,
  _unita_misura text DEFAULT NULL,
  _prezzo_listino_cciaa numeric DEFAULT NULL,
  _prezzo_minimo numeric DEFAULT NULL,
  _prezzo_preventivo numeric DEFAULT NULL,
  _prezzo_massimo_sconto numeric DEFAULT NULL
)
RETURNS TABLE(id uuid, updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  _me UUID := auth.uid(); _org UUID; _econ BOOLEAN;
  _cod TEXT; _cap TEXT; _desc TEXT; _um TEXT;
  _cur public.prezziario_voci%ROWTYPE;
  _new_id UUID; _new_upd TIMESTAMPTZ; _ord INT;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  PERFORM public._assert_can_manage_catalogo(_org);
  _econ := public.can_see_econ(_org);

  _cod := btrim(COALESCE(_codice, ''));
  _cap := NULLIF(btrim(COALESCE(_capitolo, '')), '');
  _desc := btrim(COALESCE(_descrizione, ''));
  _um := NULLIF(btrim(COALESCE(_unita_misura, '')), '');
  IF _desc = '' THEN RAISE EXCEPTION 'Descrizione obbligatoria' USING ERRCODE='22023'; END IF;
  IF length(_desc) > 20000 THEN RAISE EXCEPTION 'Descrizione troppo lunga (max 20.000 caratteri)' USING ERRCODE='22023'; END IF;
  IF length(_cod) > 60 THEN RAISE EXCEPTION 'Codice troppo lungo (max 60 caratteri)' USING ERRCODE='22023'; END IF;
  IF _cap IS NOT NULL AND length(_cap) > 300 THEN RAISE EXCEPTION 'Capitolo troppo lungo (max 300 caratteri)' USING ERRCODE='22023'; END IF;
  IF _um IS NOT NULL AND length(_um) > 30 THEN RAISE EXCEPTION 'Unità di misura troppo lunga (max 30 caratteri)' USING ERRCODE='22023'; END IF;
  IF _econ AND (COALESCE(_prezzo_listino_cciaa,0) < 0 OR COALESCE(_prezzo_minimo,0) < 0
     OR COALESCE(_prezzo_preventivo,0) < 0 OR COALESCE(_prezzo_massimo_sconto,0) < 0) THEN
    RAISE EXCEPTION 'I prezzi non possono essere negativi' USING ERRCODE='22023';
  END IF;

  IF _id IS NOT NULL THEN
    SELECT * INTO _cur FROM public.prezziario_voci WHERE prezziario_voci.id = _id FOR UPDATE;
    IF NOT FOUND OR _cur.organization_id <> _org THEN
      RAISE EXCEPTION 'Voce del prezziario non trovata' USING ERRCODE='42501';
    END IF;
    IF _cur.updated_at IS DISTINCT FROM _expected_updated_at THEN
      RAISE EXCEPTION 'La voce è stata modificata da un altro utente. Ricarica i dati prima di riprovare.' USING ERRCODE='40001';
    END IF;
    UPDATE public.prezziario_voci SET
      codice = _cod, codice_norm = public.prezziario_codice_norm(_cod), capitolo = _cap,
      descrizione = _desc, unita_misura = _um,
      prezzo_listino_cciaa = CASE WHEN _econ THEN ROUND(_prezzo_listino_cciaa, 4) ELSE prezzo_listino_cciaa END,
      prezzo_minimo = CASE WHEN _econ THEN ROUND(_prezzo_minimo, 4) ELSE prezzo_minimo END,
      prezzo_preventivo = CASE WHEN _econ THEN ROUND(_prezzo_preventivo, 4) ELSE prezzo_preventivo END,
      prezzo_massimo_sconto = CASE WHEN _econ THEN ROUND(_prezzo_massimo_sconto, 4) ELSE prezzo_massimo_sconto END,
      updated_by = _me
    WHERE prezziario_voci.id = _id
    RETURNING prezziario_voci.id, prezziario_voci.updated_at INTO _new_id, _new_upd;

    PERFORM public._log_audit(_org, 'prezziario.voce_updated', 'prezziario_voci', _new_id,
      jsonb_build_object('codice', _cod,
        'prima', jsonb_build_object('listino_cciaa', _cur.prezzo_listino_cciaa, 'minimo', _cur.prezzo_minimo,
                                    'preventivo', _cur.prezzo_preventivo, 'massimo_sconto', _cur.prezzo_massimo_sconto),
        'dopo', (SELECT jsonb_build_object('listino_cciaa', v.prezzo_listino_cciaa, 'minimo', v.prezzo_minimo,
                                    'preventivo', v.prezzo_preventivo, 'massimo_sconto', v.prezzo_massimo_sconto)
                 FROM public.prezziario_voci v WHERE v.id = _new_id)));
  ELSE
    SELECT COALESCE(MAX(ordine), 0) + 10 INTO _ord FROM public.prezziario_voci WHERE organization_id = _org;
    INSERT INTO public.prezziario_voci (
      organization_id, codice, codice_norm, capitolo, descrizione, unita_misura,
      prezzo_listino_cciaa, prezzo_minimo, prezzo_preventivo, prezzo_massimo_sconto,
      ordine, created_by, updated_by
    ) VALUES (
      _org, _cod, public.prezziario_codice_norm(_cod), _cap, _desc, _um,
      CASE WHEN _econ THEN ROUND(_prezzo_listino_cciaa, 4) END,
      CASE WHEN _econ THEN ROUND(_prezzo_minimo, 4) END,
      CASE WHEN _econ THEN ROUND(_prezzo_preventivo, 4) END,
      CASE WHEN _econ THEN ROUND(_prezzo_massimo_sconto, 4) END,
      _ord, _me, _me
    ) RETURNING prezziario_voci.id, prezziario_voci.updated_at INTO _new_id, _new_upd;
    PERFORM public._log_audit(_org, 'prezziario.voce_created', 'prezziario_voci', _new_id,
      jsonb_build_object('codice', _cod));
  END IF;

  RETURN QUERY SELECT _new_id, _new_upd;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.save_prezziario_voce(uuid, timestamptz, text, text, text, text, numeric, numeric, numeric, numeric) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_prezziario_voce(uuid, timestamptz, text, text, text, text, numeric, numeric, numeric, numeric) TO authenticated, service_role;

-- 5. Archiviazione / ripristino -------------------------------------------
CREATE FUNCTION public.archive_prezziario_voce(_id uuid, _expected_updated_at timestamptz, _restore boolean DEFAULT false)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _me UUID := auth.uid(); _org UUID; _cur public.prezziario_voci%ROWTYPE; _upd TIMESTAMPTZ;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  PERFORM public._assert_can_manage_catalogo(_org);
  SELECT * INTO _cur FROM public.prezziario_voci WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _cur.organization_id <> _org THEN
    RAISE EXCEPTION 'Voce del prezziario non trovata' USING ERRCODE='42501';
  END IF;
  IF _cur.updated_at IS DISTINCT FROM _expected_updated_at THEN
    RAISE EXCEPTION 'La voce è stata modificata da un altro utente. Ricarica i dati prima di riprovare.' USING ERRCODE='40001';
  END IF;
  UPDATE public.prezziario_voci SET
    archived_at = CASE WHEN _restore THEN NULL ELSE now() END,
    archived_by = CASE WHEN _restore THEN NULL ELSE _me END,
    updated_by = _me
  WHERE id = _id RETURNING updated_at INTO _upd;
  PERFORM public._log_audit(_org,
    CASE WHEN _restore THEN 'prezziario.voce_restored' ELSE 'prezziario.voce_archived' END,
    'prezziario_voci', _id, jsonb_build_object('codice', _cur.codice));
  RETURN _upd;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.archive_prezziario_voce(uuid, timestamptz, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.archive_prezziario_voce(uuid, timestamptz, boolean) TO authenticated, service_role;

-- 6. Importazione da Excel: confronto per codice, tutto o niente -----------
CREATE FUNCTION public._prezziario_import_righe(_voci jsonb)
RETURNS TABLE(ord int, codice text, codice_norm text, occ int, capitolo text, descrizione text, unita_misura text,
              p_cciaa numeric, p_min numeric, p_prev numeric, p_max numeric)
LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $$
  SELECT x.ord::int, x.codice, x.codice_norm,
         (row_number() OVER (PARTITION BY x.codice_norm ORDER BY x.ord))::int,
         x.capitolo, x.descrizione, x.unita_misura, x.p_cciaa, x.p_min, x.p_prev, x.p_max
  FROM (
    SELECT t.ord,
           btrim(COALESCE(t.e->>'codice', '')) AS codice,
           public.prezziario_codice_norm(t.e->>'codice') AS codice_norm,
           NULLIF(btrim(COALESCE(t.e->>'capitolo', '')), '') AS capitolo,
           btrim(COALESCE(t.e->>'descrizione', '')) AS descrizione,
           NULLIF(btrim(COALESCE(t.e->>'unita_misura', '')), '') AS unita_misura,
           ROUND(NULLIF(t.e->>'prezzo_listino_cciaa', '')::numeric, 4) AS p_cciaa,
           ROUND(NULLIF(t.e->>'prezzo_minimo', '')::numeric, 4) AS p_min,
           ROUND(NULLIF(t.e->>'prezzo_preventivo', '')::numeric, 4) AS p_prev,
           ROUND(NULLIF(t.e->>'prezzo_massimo_sconto', '')::numeric, 4) AS p_max
    FROM jsonb_array_elements(_voci) WITH ORDINALITY AS t(e, ord)
  ) x
$$;
REVOKE EXECUTE ON FUNCTION public._prezziario_import_righe(jsonb) FROM public, anon, authenticated;

CREATE FUNCTION public.import_prezziario(_voci jsonb, _archivia_assenti boolean DEFAULT false, _atteso jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _me UUID := auth.uid(); _org UUID; _n INT; _bad INT;
  _pairs JSONB; _ass_ids UUID[]; _mod_list JSONB;
  _nuove INT := 0; _mod INT := 0; _ass INT := 0; _arch INT := 0;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  PERFORM public._assert_can_manage_catalogo(_org);
  IF NOT public.can_see_econ(_org) THEN
    RAISE EXCEPTION 'Per importare il prezziario serve l''accesso ai dati economici' USING ERRCODE='42501';
  END IF;
  IF _voci IS NULL OR jsonb_typeof(_voci) <> 'array' THEN
    RAISE EXCEPTION 'Dati di importazione non validi' USING ERRCODE='22023';
  END IF;
  _n := jsonb_array_length(_voci);
  IF _n = 0 THEN RAISE EXCEPTION 'Il file non contiene voci da importare' USING ERRCODE='22023'; END IF;
  IF _n > 5000 THEN RAISE EXCEPTION 'Troppe voci in un solo file (massimo 5.000)' USING ERRCODE='22023'; END IF;

  SELECT count(*) INTO _bad FROM public._prezziario_import_righe(_voci) i
  WHERE i.descrizione = '' OR length(i.descrizione) > 20000 OR length(i.codice) > 60
     OR length(COALESCE(i.capitolo, '')) > 300 OR length(COALESCE(i.unita_misura, '')) > 30
     OR COALESCE(i.p_cciaa, 0) < 0 OR COALESCE(i.p_min, 0) < 0 OR COALESCE(i.p_prev, 0) < 0 OR COALESCE(i.p_max, 0) < 0;
  IF _bad > 0 THEN
    RAISE EXCEPTION 'Importazione annullata: % voci hanno dati non validi (descrizione mancante o troppo lunga, codice troppo lungo o prezzi negativi)', _bad USING ERRCODE='22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('prezziario:' || _org::text, 0));

  -- Abbinamento per codice (a parità di codice, per ordine di comparsa)
  WITH cur AS (
    SELECT v.id, v.codice_norm,
           (row_number() OVER (PARTITION BY v.codice_norm ORDER BY v.ordine, v.created_at, v.id))::int AS occ
    FROM public.prezziario_voci v
    WHERE v.organization_id = _org AND v.archived_at IS NULL
  ), m AS (
    SELECT i.ord, c.id FROM public._prezziario_import_righe(_voci) i
    JOIN cur c ON c.codice_norm = i.codice_norm AND c.occ = i.occ
  )
  SELECT COALESCE((SELECT jsonb_agg(jsonb_build_object('ord', m.ord, 'id', m.id)) FROM m), '[]'::jsonb),
         COALESCE((SELECT array_agg(c.id) FROM cur c WHERE NOT EXISTS (SELECT 1 FROM m WHERE m.id = c.id)), '{}'::uuid[])
  INTO _pairs, _ass_ids;
  _ass := COALESCE(array_length(_ass_ids, 1), 0);

  -- Prezzi prima/dopo delle voci modificate (per lo storico)
  SELECT jsonb_agg(jsonb_build_object('codice', i.codice,
      'prima', jsonb_build_object('listino_cciaa', v.prezzo_listino_cciaa, 'minimo', v.prezzo_minimo, 'preventivo', v.prezzo_preventivo, 'massimo_sconto', v.prezzo_massimo_sconto),
      'dopo', jsonb_build_object('listino_cciaa', i.p_cciaa, 'minimo', i.p_min, 'preventivo', i.p_prev, 'massimo_sconto', i.p_max)))
  INTO _mod_list
  FROM public._prezziario_import_righe(_voci) i
  JOIN jsonb_to_recordset(_pairs) AS m(ord int, id uuid) ON m.ord = i.ord
  JOIN public.prezziario_voci v ON v.id = m.id
  WHERE (v.prezzo_listino_cciaa, v.prezzo_minimo, v.prezzo_preventivo, v.prezzo_massimo_sconto)
        IS DISTINCT FROM (i.p_cciaa, i.p_min, i.p_prev, i.p_max);

  UPDATE public.prezziario_voci v SET
    codice = i.codice, capitolo = i.capitolo, descrizione = i.descrizione, unita_misura = i.unita_misura,
    prezzo_listino_cciaa = i.p_cciaa, prezzo_minimo = i.p_min, prezzo_preventivo = i.p_prev, prezzo_massimo_sconto = i.p_max,
    updated_by = _me
  FROM public._prezziario_import_righe(_voci) i
  JOIN jsonb_to_recordset(_pairs) AS m(ord int, id uuid) ON m.ord = i.ord
  WHERE v.id = m.id
    AND (v.codice, v.capitolo, v.descrizione, v.unita_misura, v.prezzo_listino_cciaa, v.prezzo_minimo, v.prezzo_preventivo, v.prezzo_massimo_sconto)
        IS DISTINCT FROM (i.codice, i.capitolo, i.descrizione, i.unita_misura, i.p_cciaa, i.p_min, i.p_prev, i.p_max);
  GET DIAGNOSTICS _mod = ROW_COUNT;

  -- L'ordine segue il file
  UPDATE public.prezziario_voci v SET ordine = m.ord * 10
  FROM jsonb_to_recordset(_pairs) AS m(ord int, id uuid)
  WHERE v.id = m.id AND v.ordine IS DISTINCT FROM m.ord * 10;

  INSERT INTO public.prezziario_voci (
    organization_id, codice, codice_norm, capitolo, descrizione, unita_misura,
    prezzo_listino_cciaa, prezzo_minimo, prezzo_preventivo, prezzo_massimo_sconto, ordine, created_by, updated_by
  )
  SELECT _org, i.codice, i.codice_norm, i.capitolo, i.descrizione, i.unita_misura,
         i.p_cciaa, i.p_min, i.p_prev, i.p_max, i.ord * 10, _me, _me
  FROM public._prezziario_import_righe(_voci) i
  WHERE NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(_pairs) AS m(ord int, id uuid) WHERE m.ord = i.ord)
  ORDER BY i.ord;
  GET DIAGNOSTICS _nuove = ROW_COUNT;

  IF _atteso IS NOT NULL AND (
       COALESCE((_atteso->>'nuove')::int, -1) <> _nuove
    OR COALESCE((_atteso->>'modificate')::int, -1) <> _mod
    OR COALESCE((_atteso->>'assenti')::int, -1) <> _ass) THEN
    RAISE EXCEPTION 'Il prezziario è cambiato dopo l''anteprima. Ricarica il file e controlla di nuovo prima di confermare.' USING ERRCODE='40001';
  END IF;

  IF COALESCE(_archivia_assenti, false) AND _ass > 0 THEN
    UPDATE public.prezziario_voci SET archived_at = now(), archived_by = _me, updated_by = _me
    WHERE id = ANY(_ass_ids) AND organization_id = _org AND archived_at IS NULL;
    GET DIAGNOSTICS _arch = ROW_COUNT;
  END IF;

  PERFORM public._log_audit(_org, 'prezziario.import', 'prezziario_voci', NULL,
    jsonb_build_object('voci_nel_file', _n, 'nuove', _nuove, 'modificate', _mod, 'non_presenti', _ass,
                       'archiviate', _arch, 'prezzi_modificati', COALESCE(_mod_list, '[]'::jsonb)));

  RETURN jsonb_build_object('voci_nel_file', _n, 'nuove', _nuove, 'modificate', _mod,
                            'invariate', jsonb_array_length(_pairs) - _mod, 'non_presenti', _ass, 'archiviate', _arch);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.import_prezziario(jsonb, boolean, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.import_prezziario(jsonb, boolean, jsonb) TO authenticated, service_role;

-- 7. Aggiunta di voci del prezziario a un preventivo in bozza --------------
CREATE FUNCTION public.add_voci_da_prezziario_preventivo(
  _preventivo_id uuid, _categoria_id uuid, _nuova_categoria text, _righe jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _me UUID := auth.uid(); _org UUID; _econ BOOLEAN;
  _p public.preventivi%ROWTYPE; _cat_id UUID; _nuova BOOLEAN := false; _tit TEXT;
  _pos INT; _ord INT; _r RECORD; _v public.prezziario_voci%ROWTYPE;
  _snap UUID; _q NUMERIC; _prezzo NUMERIC; _cnt INT := 0;
BEGIN
  SELECT pr.organization_id INTO _org FROM public._rap_current_profile() pr;
  IF _org IS NULL OR NOT public.has_any_role(_org, ARRAY['proprietario','amministratore','ufficio_tecnico']::public.app_role[]) THEN
    RAISE EXCEPTION 'Non sei autorizzato a modificare le voci del preventivo' USING ERRCODE='42501';
  END IF;
  _econ := public.can_see_econ(_org);

  SELECT * INTO _p FROM public.preventivi WHERE id = _preventivo_id FOR UPDATE;
  IF NOT FOUND OR _p.organization_id <> _org THEN
    RAISE EXCEPTION 'Preventivo non trovato' USING ERRCODE='42501';
  END IF;
  IF NOT _p.is_current_version OR _p.stato <> 'bozza' THEN
    RAISE EXCEPTION 'Cerca nel prezziario è disponibile solo sui preventivi in bozza' USING ERRCODE='22023';
  END IF;
  IF _righe IS NULL OR jsonb_typeof(_righe) <> 'array' OR jsonb_array_length(_righe) = 0 THEN
    RAISE EXCEPTION 'Seleziona almeno una voce del prezziario' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(_righe) > 200 THEN
    RAISE EXCEPTION 'Troppe voci in una sola volta (massimo 200)' USING ERRCODE='22023';
  END IF;

  IF _categoria_id IS NOT NULL THEN
    SELECT pc.id INTO _cat_id FROM public.preventivo_categorie pc
      WHERE pc.id = _categoria_id AND pc.preventivo_id = _preventivo_id AND pc.organization_id = _org;
    IF _cat_id IS NULL THEN
      RAISE EXCEPTION 'Categoria non appartenente al preventivo' USING ERRCODE='22023';
    END IF;
  ELSE
    _tit := btrim(regexp_replace(COALESCE(_nuova_categoria, ''), '\s+', ' ', 'g'));
    IF _tit = '' THEN RAISE EXCEPTION 'Indica la categoria in cui mettere le voci' USING ERRCODE='22023'; END IF;
    IF length(_tit) > 200 THEN RAISE EXCEPTION 'Nome della categoria troppo lungo (max 200 caratteri)' USING ERRCODE='22023'; END IF;
    SELECT COALESCE(MAX(pc.posizione), -1) + 1 INTO _pos FROM public.preventivo_categorie pc WHERE pc.preventivo_id = _preventivo_id;
    INSERT INTO public.preventivo_categorie (organization_id, preventivo_id, titolo, posizione)
      VALUES (_org, _preventivo_id, _tit, _pos) RETURNING id INTO _cat_id;
    _nuova := true;
  END IF;

  SELECT COALESCE(MAX(pv.ordine), -1) INTO _ord FROM public.preventivo_voci pv WHERE pv.categoria_id = _cat_id;

  FOR _r IN
    SELECT t.ord, NULLIF(t.e->>'prezziario_voce_id', '')::uuid AS vid,
           NULLIF(t.e->>'quantita', '')::numeric AS quantita,
           NULLIF(t.e->>'prezzo_unitario', '')::numeric AS prezzo,
           NULLIF(btrim(COALESCE(t.e->>'titolo_breve', '')), '') AS titolo_breve
    FROM jsonb_array_elements(_righe) WITH ORDINALITY AS t(e, ord) ORDER BY t.ord
  LOOP
    SELECT * INTO _v FROM public.prezziario_voci WHERE id = _r.vid AND organization_id = _org AND archived_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Una delle voci scelte non è più nel prezziario. Riapri la ricerca e riprova.' USING ERRCODE='22023';
    END IF;
    _q := COALESCE(_r.quantita, 1);
    IF _q <= 0 THEN RAISE EXCEPTION 'La quantità deve essere maggiore di zero' USING ERRCODE='22023'; END IF;
    _prezzo := COALESCE(_r.prezzo, CASE WHEN _econ THEN _v.prezzo_preventivo END, 0);
    IF _prezzo < 0 THEN RAISE EXCEPTION 'Il prezzo non può essere negativo' USING ERRCODE='22023'; END IF;

    INSERT INTO public.prezziario_snapshot (
      organization_id, prezziario_voce_id, codice,
      prezzo_listino_cciaa, prezzo_minimo, prezzo_preventivo, prezzo_massimo_sconto, created_by
    ) VALUES (
      _org, _v.id, _v.codice, _v.prezzo_listino_cciaa, _v.prezzo_minimo, _v.prezzo_preventivo, _v.prezzo_massimo_sconto, _me
    ) RETURNING id INTO _snap;

    _ord := _ord + 1;
    -- Prezzi di vendita: nessun costo, nessuna ora prevista, nessun margine.
    INSERT INTO public.preventivo_voci (
      organization_id, preventivo_id, categoria_id, ordine, codice, descrizione, titolo_breve,
      unita_misura, quantita, costo_unitario, prezzo_unitario, ricarico_pct, sconto_pct, maggiorazione_pct,
      iva_pct, prezziario_snapshot_id
    ) VALUES (
      _org, _preventivo_id, _cat_id, _ord, NULLIF(_v.codice, ''), _v.descrizione, left(_r.titolo_breve, 240),
      _v.unita_misura, ROUND(_q, 3), 0, ROUND(_prezzo, 4), 0, 0, 0,
      COALESCE(_p.iva_default_pct, 22), _snap
    );
    _cnt := _cnt + 1;
  END LOOP;

  PERFORM public._log_audit(_org, 'preventivo.voci_aggiunte_da_prezziario', 'preventivi', _preventivo_id,
    jsonb_build_object('categoria_id', _cat_id, 'categoria_nuova', _nuova, 'voci_aggiunte', _cnt));

  RETURN jsonb_build_object('categoria_id', _cat_id, 'categoria_nuova', _nuova, 'voci_aggiunte', _cnt);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.add_voci_da_prezziario_preventivo(uuid, uuid, text, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.add_voci_da_prezziario_preventivo(uuid, uuid, text, jsonb) TO authenticated, service_role;

-- 8. Prezzi del prezziario salvati sulle voci di un preventivo --------------
CREATE FUNCTION public.get_preventivo_prezziario(_preventivo_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _org UUID; _econ BOOLEAN; _out JSONB;
BEGIN
  SELECT pr.organization_id INTO _org FROM public._rap_current_profile() pr;
  IF _org IS NULL OR NOT public.has_any_role(_org, ARRAY['proprietario','amministratore','ufficio_tecnico','amministrazione','responsabile_commessa']::public.app_role[])
     OR NOT EXISTS (SELECT 1 FROM public.preventivi p WHERE p.id = _preventivo_id AND p.organization_id = _org) THEN
    RAISE EXCEPTION 'Preventivo non trovato' USING ERRCODE='42501';
  END IF;
  _econ := public.can_see_econ(_org);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'voce_id', v.id, 'snapshot_id', s.id, 'prezziario_voce_id', s.prezziario_voce_id,
      'prezzo_listino_cciaa', CASE WHEN _econ THEN s.prezzo_listino_cciaa END,
      'prezzo_minimo', CASE WHEN _econ THEN s.prezzo_minimo END,
      'prezzo_preventivo', CASE WHEN _econ THEN s.prezzo_preventivo END,
      'prezzo_massimo_sconto', CASE WHEN _econ THEN s.prezzo_massimo_sconto END)), '[]'::jsonb)
  INTO _out
  FROM public.preventivo_voci v
  JOIN public.prezziario_snapshot s ON s.id = v.prezziario_snapshot_id AND s.organization_id = v.organization_id
  WHERE v.preventivo_id = _preventivo_id AND v.organization_id = _org;
  RETURN jsonb_build_object('can_see_prices', _econ, 'voci', _out);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.get_preventivo_prezziario(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_preventivo_prezziario(uuid) TO authenticated, service_role;

-- 9. Nuova versione del preventivo: conserva collegamento e titolo breve ----
DO $$
DECLARE d text; old text;
BEGIN
  old := pg_get_functiondef('public.create_preventivo_nuova_versione(uuid,text)'::regprocedure);
  d := replace(old, 'costo_subappalti_previsto, costo_stimato', 'costo_subappalti_previsto, costo_stimato, prezziario_snapshot_id, titolo_breve');
  d := replace(d, 'v.costo_subappalti_previsto, v.costo_stimato', 'v.costo_subappalti_previsto, v.costo_stimato, v.prezziario_snapshot_id, v.titolo_breve');
  IF d = old OR position('v.prezziario_snapshot_id, v.titolo_breve' in d) = 0
     OR position('costo_stimato, prezziario_snapshot_id, titolo_breve' in d) = 0 THEN
    RAISE EXCEPTION 'Definizione nuova versione inattesa';
  END IF;
  EXECUTE d;
END $$;