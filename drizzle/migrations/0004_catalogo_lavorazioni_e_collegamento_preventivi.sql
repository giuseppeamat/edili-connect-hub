-- 1. Helper normalizzazione testo catalogo (immutabile)
CREATE OR REPLACE FUNCTION public.catalogo_normalize_text(_val text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT lower(btrim(regexp_replace(coalesce(_val, ''), '\s+', ' ', 'g')))
$$;

-- 2. Tabella catalogo_macrovoci
CREATE TABLE public.catalogo_macrovoci (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  codice TEXT,
  descrizione TEXT NOT NULL,
  descrizione_norm TEXT NOT NULL,
  ordine INTEGER NOT NULL DEFAULT 0,
  sinonimi TEXT[] NOT NULL DEFAULT '{}'::text[],
  archived_at TIMESTAMPTZ,
  archived_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT catalogo_macrovoci_id_org_uq UNIQUE (id, organization_id),
  CONSTRAINT catalogo_macrovoci_desc_nonempty CHECK (length(btrim(descrizione)) > 0)
);

-- Revoca immediata dei privilegi predefiniti (lezione F1) + GRANT espliciti
REVOKE ALL ON public.catalogo_macrovoci FROM anon, authenticated, public;
GRANT SELECT (id, organization_id, codice, descrizione, descrizione_norm, ordine, sinonimi, archived_at, created_at, updated_at)
  ON public.catalogo_macrovoci TO authenticated;
GRANT ALL ON public.catalogo_macrovoci TO service_role;

CREATE UNIQUE INDEX uq_catalogo_macrovoci_org_desc_active
  ON public.catalogo_macrovoci (organization_id, descrizione_norm)
  WHERE archived_at IS NULL;
CREATE INDEX idx_catalogo_macrovoci_org_ord
  ON public.catalogo_macrovoci (organization_id, ordine, descrizione);
CREATE INDEX idx_catalogo_macrovoci_created_by ON public.catalogo_macrovoci (created_by);
CREATE INDEX idx_catalogo_macrovoci_updated_by ON public.catalogo_macrovoci (updated_by);
CREATE INDEX idx_catalogo_macrovoci_archived_by ON public.catalogo_macrovoci (archived_by);

ALTER TABLE public.catalogo_macrovoci ENABLE ROW LEVEL SECURITY;

CREATE POLICY "catalogo_macrovoci_sel"
  ON public.catalogo_macrovoci
  FOR SELECT
  TO authenticated
  USING (public.is_org_member(organization_id));

CREATE TRIGGER tg_catalogo_macrovoci_upd
  BEFORE UPDATE ON public.catalogo_macrovoci
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

-- 3. Tabella catalogo_sottovoci
CREATE TABLE public.catalogo_sottovoci (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  macrovoce_id UUID NOT NULL,
  codice TEXT,
  descrizione TEXT NOT NULL,
  descrizione_norm TEXT NOT NULL,
  ordine INTEGER NOT NULL DEFAULT 0,
  unita_misura TEXT,
  prezzo_riferimento NUMERIC(14,2) CHECK (prezzo_riferimento IS NULL OR prezzo_riferimento >= 0),
  costo_riferimento NUMERIC(14,2) CHECK (costo_riferimento IS NULL OR costo_riferimento >= 0),
  ore_per_unita NUMERIC(10,4) CHECK (ore_per_unita IS NULL OR ore_per_unita >= 0),
  sinonimi TEXT[] NOT NULL DEFAULT '{}'::text[],
  archived_at TIMESTAMPTZ,
  archived_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT catalogo_sottovoci_id_org_uq UNIQUE (id, organization_id),
  CONSTRAINT catalogo_sottovoci_macro_fk
    FOREIGN KEY (macrovoce_id, organization_id)
    REFERENCES public.catalogo_macrovoci(id, organization_id) ON DELETE CASCADE,
  CONSTRAINT catalogo_sottovoci_desc_nonempty CHECK (length(btrim(descrizione)) > 0)
);

-- Revoca immediata dei privilegi predefiniti + GRANT solo sulle colonne NON economiche
REVOKE ALL ON public.catalogo_sottovoci FROM anon, authenticated, public;
GRANT SELECT (id, organization_id, macrovoce_id, codice, descrizione, descrizione_norm, ordine, unita_misura, sinonimi, archived_at, created_at, updated_at)
  ON public.catalogo_sottovoci TO authenticated;
GRANT ALL ON public.catalogo_sottovoci TO service_role;

CREATE UNIQUE INDEX uq_catalogo_sottovoci_macro_desc_active
  ON public.catalogo_sottovoci (organization_id, macrovoce_id, descrizione_norm)
  WHERE archived_at IS NULL;
CREATE INDEX idx_catalogo_sottovoci_macro_org
  ON public.catalogo_sottovoci (macrovoce_id, organization_id);
CREATE INDEX idx_catalogo_sottovoci_org_ord
  ON public.catalogo_sottovoci (organization_id, macrovoce_id, ordine, descrizione);
CREATE INDEX idx_catalogo_sottovoci_created_by ON public.catalogo_sottovoci (created_by);
CREATE INDEX idx_catalogo_sottovoci_updated_by ON public.catalogo_sottovoci (updated_by);
CREATE INDEX idx_catalogo_sottovoci_archived_by ON public.catalogo_sottovoci (archived_by);

ALTER TABLE public.catalogo_sottovoci ENABLE ROW LEVEL SECURITY;

CREATE POLICY "catalogo_sottovoci_sel"
  ON public.catalogo_sottovoci
  FOR SELECT
  TO authenticated
  USING (public.is_org_member(organization_id));

CREATE TRIGGER tg_catalogo_sottovoci_upd
  BEFORE UPDATE ON public.catalogo_sottovoci
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

-- 4. Collegamento facoltativo nei preventivi (colonne nullable, dati esistenti invariati)
ALTER TABLE public.preventivo_categorie
  ADD COLUMN IF NOT EXISTS catalogo_macrovoce_id UUID;

ALTER TABLE public.preventivo_categorie
  ADD CONSTRAINT preventivo_categorie_catalogo_fk
  FOREIGN KEY (catalogo_macrovoce_id, organization_id)
  REFERENCES public.catalogo_macrovoci(id, organization_id)
  ON DELETE SET NULL (catalogo_macrovoce_id);

CREATE INDEX IF NOT EXISTS idx_preventivo_categorie_catalogo_org
  ON public.preventivo_categorie (catalogo_macrovoce_id, organization_id)
  WHERE catalogo_macrovoce_id IS NOT NULL;

ALTER TABLE public.preventivo_voci
  ADD COLUMN IF NOT EXISTS catalogo_sottovoce_id UUID;

ALTER TABLE public.preventivo_voci
  ADD CONSTRAINT preventivo_voci_catalogo_fk
  FOREIGN KEY (catalogo_sottovoce_id, organization_id)
  REFERENCES public.catalogo_sottovoci(id, organization_id)
  ON DELETE SET NULL (catalogo_sottovoce_id);

CREATE INDEX IF NOT EXISTS idx_preventivo_voci_catalogo_org
  ON public.preventivo_voci (catalogo_sottovoce_id, organization_id)
  WHERE catalogo_sottovoce_id IS NOT NULL;

-- 5. Helper pulizia sinonimi
CREATE OR REPLACE FUNCTION public._catalogo_clean_sinonimi(_sinonimi text[])
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT COALESCE(
    ARRAY(
      SELECT s FROM (
        SELECT DISTINCT ON (public.catalogo_normalize_text(val))
               btrim(regexp_replace(val, '\s+', ' ', 'g')) AS s,
               ord
        FROM unnest(COALESCE(_sinonimi, '{}'::text[])) WITH ORDINALITY AS t(val, ord)
        WHERE btrim(COALESCE(val, '')) <> ''
        ORDER BY public.catalogo_normalize_text(val), ord
      ) sub
      ORDER BY ord
    ),
    '{}'::text[]
  )
$$;

-- 6. Seed idempotente delle 24 macrovoci (+ sottovoci esempio per Demolizioni e Opere murarie)
CREATE OR REPLACE FUNCTION public.ensure_catalogo_lavorazioni(_org uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _demo_id UUID;
  _mura_id UUID;
BEGIN
  IF _org IS NULL THEN RETURN; END IF;

  -- Idempotente: esegue il seed solo se l'organizzazione non ha ancora alcun catalogo
  IF EXISTS (SELECT 1 FROM public.catalogo_macrovoci WHERE organization_id = _org) THEN
    RETURN;
  END IF;

  INSERT INTO public.catalogo_macrovoci (
    organization_id, codice, descrizione, descrizione_norm, ordine, sinonimi
  )
  SELECT
    _org,
    v.cod,
    v.descr,
    public.catalogo_normalize_text(v.descr),
    v.ord,
    v.sin
  FROM (VALUES
    ('01', 'Accantieramento', 10, ARRAY['allestimento cantiere','oneri sicurezza','accantieramento ed opere provvisionali','opere provvisionali']),
    ('02', 'Demolizioni', 20, ARRAY['demolizione','rimozioni','rimozione','smontaggi']),
    ('03', 'Scavi, rinterri, drenaggi e vespai', 30, ARRAY['scavi','rinterri','drenaggi','vespai','movimento terra']),
    ('04', 'Opere strutturali in c.a. e acciaio', 40, ARRAY['opere strutturali','strutture','cemento armato','carpenteria metallica']),
    ('05', 'Opere murarie', 50, ARRAY['murature','nuove opere','pareti esterne','tramezze','tramezzature','pareti e finiture verticali']),
    ('06', 'Intonaci', 60, ARRAY['intonaco','intonacature','rasature']),
    ('07', 'Tinteggi e verniciature', 70, ARRAY['tinteggi','pitturazioni','tinteggiature','verniciature','imbiancatura']),
    ('08', 'Pavimenti e rivestimenti', 80, ARRAY['pavimentazioni','rivestimenti','piastrelle','ceramiche']),
    ('09', 'Pacchetti pavimenti (sottofondi, massetti, isolanti)', 90, ARRAY['pacchetti pavimenti','sottofondi','massetti','caldana','caldane','isolanti sotto pavimento']),
    ('10', 'Soglie e bancali', 100, ARRAY['soglie','bancali','davanzali','marmi']),
    ('11', 'Coibentazione', 110, ARRAY['coibentazioni','isolamento termico','cappotto','cappotto termico']),
    ('12', 'Opere in cartongesso', 120, ARRAY['cartongesso','controsoffitti','contropareti in cartongesso','pareti in cartongesso']),
    ('13', 'Finitura copertura', 130, ARRAY['copertura','coperture','tetto','manto di copertura']),
    ('14', 'Impermeabilizzazioni', 140, ARRAY['impermeabilizzazione','guaine','guaina impermeabile']),
    ('15', 'Lattonerie', 150, ARRAY['lattoneria','grondaie','pluviali','scossaline']),
    ('16', 'Porte interne', 160, ARRAY['porte','serramenti interni','bussole']),
    ('17', 'Infissi esterni', 170, ARRAY['serramenti esterni','finestre','infissi','oscuranti','persiane']),
    ('18', 'Opere da fabbro', 180, ARRAY['fabbro','opere in ferro','ringhiere','cancelli','parapetti']),
    ('19', 'Fognature e utenze', 190, ARRAY['fognature','fognatura','scarichi','allacciamenti','utenze']),
    ('20', 'Assistenza muraria agli impianti', 200, ARRAY['assistenze murarie','assistenza muraria','tracce impianti']),
    ('21', 'Impianto elettrico', 210, ARRAY['impianti elettrici','elettrico','realizzazione impianto elettrico']),
    ('22', 'Impianto idraulico/termico', 220, ARRAY['impianto idraulico','impianto termico','idrotermosanitario','idro-termo-sanitario','riscaldamento','climatizzazione']),
    ('23', 'Sistemazioni esterne', 230, ARRAY['opere esterne','pavimentazioni esterne','recinzioni']),
    ('24', 'Scala condominiale', 240, ARRAY['scale','scala','vani scala'])
  ) AS v(cod, descr, ord, sin);

  SELECT id INTO _demo_id FROM public.catalogo_macrovoci
    WHERE organization_id = _org AND descrizione_norm = public.catalogo_normalize_text('Demolizioni')
    LIMIT 1;
  SELECT id INTO _mura_id FROM public.catalogo_macrovoci
    WHERE organization_id = _org AND descrizione_norm = public.catalogo_normalize_text('Opere murarie')
    LIMIT 1;

  IF _demo_id IS NOT NULL THEN
    INSERT INTO public.catalogo_sottovoci (
      organization_id, macrovoce_id, descrizione, descrizione_norm, ordine, unita_misura
    )
    SELECT _org, _demo_id, s.descr, public.catalogo_normalize_text(s.descr), s.ord, s.um
    FROM (VALUES
      ('Rimozione sanitari', 10, 'cad'),
      ('Rimozione termosifoni', 20, 'cad'),
      ('Rimozione porte interne', 30, 'cad'),
      ('Rimozione serramenti esterni', 40, 'cad')
    ) AS s(descr, ord, um);
  END IF;

  IF _mura_id IS NOT NULL THEN
    INSERT INTO public.catalogo_sottovoci (
      organization_id, macrovoce_id, descrizione, descrizione_norm, ordine, unita_misura
    )
    SELECT _org, _mura_id, s.descr, public.catalogo_normalize_text(s.descr), s.ord, s.um
    FROM (VALUES
      ('Pareti esterne e murature di spessore 30 cm', 10, 'mq'),
      ('Tramezze', 20, 'mq')
    ) AS s(descr, ord, um);
  END IF;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.ensure_catalogo_lavorazioni(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.ensure_catalogo_lavorazioni(uuid) TO authenticated, service_role;

-- Trigger automatico per nuove organizzazioni
CREATE OR REPLACE FUNCTION public.tg_org_seed_catalogo_lavorazioni()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.ensure_catalogo_lavorazioni(NEW.id);
  RETURN NEW;
END;
$function$;

CREATE TRIGGER tg_organizations_seed_catalogo
  AFTER INSERT ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.tg_org_seed_catalogo_lavorazioni();

-- Seed iniziale per tutte le organizzazioni già presenti
DO $$
DECLARE _o RECORD;
BEGIN
  FOR _o IN SELECT id FROM public.organizations LOOP
    PERFORM public.ensure_catalogo_lavorazioni(_o.id);
  END LOOP;
END $$;

-- 7. Lettura catalogo lavorazioni (valori economici filtrati per ruolo)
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

REVOKE EXECUTE ON FUNCTION public.get_catalogo_lavorazioni(boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_catalogo_lavorazioni(boolean) TO authenticated, service_role;

-- 8. Helper autorizzazione modifica catalogo
CREATE OR REPLACE FUNCTION public._assert_can_manage_catalogo(_org uuid)
RETURNS void
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.has_any_role(
    _org,
    ARRAY['proprietario','amministratore','ufficio_tecnico','amministrazione']::public.app_role[]
  ) THEN
    RAISE EXCEPTION 'Non sei autorizzato a modificare il catalogo lavorazioni' USING ERRCODE='42501';
  END IF;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public._assert_can_manage_catalogo(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public._assert_can_manage_catalogo(uuid) TO authenticated, service_role;

-- 9. CRUD Macrovoci
CREATE OR REPLACE FUNCTION public.save_catalogo_macrovoce(
  _id uuid DEFAULT NULL,
  _expected_updated_at timestamptz DEFAULT NULL,
  _codice text DEFAULT NULL,
  _descrizione text DEFAULT NULL,
  _ordine integer DEFAULT NULL,
  _sinonimi text[] DEFAULT NULL
)
RETURNS TABLE(id uuid, updated_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  _me UUID := auth.uid();
  _org UUID;
  _desc TEXT;
  _norm TEXT;
  _cod TEXT;
  _sin TEXT[];
  _cur public.catalogo_macrovoci%ROWTYPE;
  _ord INT;
  _new_id UUID;
  _new_upd TIMESTAMPTZ;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  PERFORM public._assert_can_manage_catalogo(_org);

  _desc := btrim(regexp_replace(COALESCE(_descrizione, ''), '\s+', ' ', 'g'));
  IF _desc = '' THEN
    RAISE EXCEPTION 'Descrizione macrovoce obbligatoria' USING ERRCODE='22023';
  END IF;
  IF length(_desc) > 200 THEN
    RAISE EXCEPTION 'Descrizione troppo lunga (max 200 caratteri)' USING ERRCODE='22023';
  END IF;
  _norm := public.catalogo_normalize_text(_desc);
  _cod := NULLIF(btrim(COALESCE(_codice, '')), '');
  IF _cod IS NOT NULL AND length(_cod) > 40 THEN
    RAISE EXCEPTION 'Codice troppo lungo (max 40 caratteri)' USING ERRCODE='22023';
  END IF;
  _sin := public._catalogo_clean_sinonimi(_sinonimi);

  IF _id IS NOT NULL THEN
    SELECT * INTO _cur FROM public.catalogo_macrovoci WHERE catalogo_macrovoci.id = _id FOR UPDATE;
    IF NOT FOUND OR _cur.organization_id <> _org THEN
      RAISE EXCEPTION 'Macrovoce non trovata' USING ERRCODE='42501';
    END IF;
    IF _cur.updated_at IS DISTINCT FROM _expected_updated_at THEN
      RAISE EXCEPTION 'La macrovoce è stata modificata da un altro utente. Ricarica i dati prima di riprovare.' USING ERRCODE='40001';
    END IF;

    IF _cur.archived_at IS NULL AND EXISTS (
      SELECT 1 FROM public.catalogo_macrovoci
      WHERE organization_id = _org AND descrizione_norm = _norm
        AND archived_at IS NULL AND catalogo_macrovoci.id <> _id
    ) THEN
      RAISE EXCEPTION 'Esiste già una macrovoce attiva con questa descrizione' USING ERRCODE='23505';
    END IF;

    UPDATE public.catalogo_macrovoci SET
      codice = _cod,
      descrizione = _desc,
      descrizione_norm = _norm,
      ordine = COALESCE(_ordine, ordine),
      sinonimi = CASE WHEN _sinonimi IS NULL THEN sinonimi ELSE _sin END,
      updated_by = _me
    WHERE catalogo_macrovoci.id = _id
    RETURNING catalogo_macrovoci.id, catalogo_macrovoci.updated_at INTO _new_id, _new_upd;

    PERFORM public._log_audit(_org, 'catalogo.macrovoce_updated', 'catalogo_macrovoci', _new_id,
      jsonb_build_object('descrizione', _desc, 'codice', _cod));
  ELSE
    IF EXISTS (
      SELECT 1 FROM public.catalogo_macrovoci
      WHERE organization_id = _org AND descrizione_norm = _norm AND archived_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Esiste già una macrovoce attiva con questa descrizione' USING ERRCODE='23505';
    END IF;

    IF _ordine IS NULL THEN
      SELECT COALESCE(MAX(ordine), 0) + 10 INTO _ord
        FROM public.catalogo_macrovoci WHERE organization_id = _org;
    ELSE
      _ord := _ordine;
    END IF;

    INSERT INTO public.catalogo_macrovoci (
      organization_id, codice, descrizione, descrizione_norm, ordine, sinonimi, created_by, updated_by
    ) VALUES (
      _org, _cod, _desc, _norm, _ord, _sin, _me, _me
    )
    RETURNING catalogo_macrovoci.id, catalogo_macrovoci.updated_at INTO _new_id, _new_upd;

    PERFORM public._log_audit(_org, 'catalogo.macrovoce_created', 'catalogo_macrovoci', _new_id,
      jsonb_build_object('descrizione', _desc, 'codice', _cod));
  END IF;

  RETURN QUERY SELECT _new_id, _new_upd;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.save_catalogo_macrovoce(uuid, timestamptz, text, text, integer, text[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_catalogo_macrovoce(uuid, timestamptz, text, text, integer, text[]) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.archive_catalogo_macrovoce(
  _id uuid,
  _expected_updated_at timestamptz,
  _restore boolean DEFAULT false
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _me UUID := auth.uid();
  _org UUID;
  _cur public.catalogo_macrovoci%ROWTYPE;
  _upd TIMESTAMPTZ;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  PERFORM public._assert_can_manage_catalogo(_org);

  SELECT * INTO _cur FROM public.catalogo_macrovoci WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _cur.organization_id <> _org THEN
    RAISE EXCEPTION 'Macrovoce non trovata' USING ERRCODE='42501';
  END IF;
  IF _cur.updated_at IS DISTINCT FROM _expected_updated_at THEN
    RAISE EXCEPTION 'La macrovoce è stata modificata da un altro utente. Ricarica i dati prima di riprovare.' USING ERRCODE='40001';
  END IF;

  IF _restore THEN
    IF EXISTS (
      SELECT 1 FROM public.catalogo_macrovoci
      WHERE organization_id = _org AND descrizione_norm = _cur.descrizione_norm
        AND archived_at IS NULL AND id <> _id
    ) THEN
      RAISE EXCEPTION 'Impossibile ripristinare: esiste già una macrovoce attiva con la stessa descrizione' USING ERRCODE='23505';
    END IF;
    UPDATE public.catalogo_macrovoci SET archived_at = NULL, archived_by = NULL, updated_by = _me
      WHERE id = _id RETURNING updated_at INTO _upd;
    PERFORM public._log_audit(_org, 'catalogo.macrovoce_restored', 'catalogo_macrovoci', _id,
      jsonb_build_object('descrizione', _cur.descrizione));
  ELSE
    UPDATE public.catalogo_macrovoci SET archived_at = now(), archived_by = _me, updated_by = _me
      WHERE id = _id RETURNING updated_at INTO _upd;
    PERFORM public._log_audit(_org, 'catalogo.macrovoce_archived', 'catalogo_macrovoci', _id,
      jsonb_build_object('descrizione', _cur.descrizione));
  END IF;

  RETURN _upd;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.archive_catalogo_macrovoce(uuid, timestamptz, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.archive_catalogo_macrovoce(uuid, timestamptz, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.move_catalogo_macrovoce(_id uuid, _direction text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _me UUID := auth.uid();
  _org UUID;
  _cur public.catalogo_macrovoci%ROWTYPE;
  _other public.catalogo_macrovoci%ROWTYPE;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  PERFORM public._assert_can_manage_catalogo(_org);

  IF _direction NOT IN ('up', 'down') THEN
    RAISE EXCEPTION 'Direzione non valida' USING ERRCODE='22023';
  END IF;

  SELECT * INTO _cur FROM public.catalogo_macrovoci WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _cur.organization_id <> _org THEN
    RAISE EXCEPTION 'Macrovoce non trovata' USING ERRCODE='42501';
  END IF;

  IF _direction = 'up' THEN
    SELECT * INTO _other FROM public.catalogo_macrovoci
    WHERE organization_id = _org AND archived_at IS NULL AND id <> _id
      AND (ordine < _cur.ordine OR (ordine = _cur.ordine AND descrizione < _cur.descrizione))
    ORDER BY ordine DESC, descrizione DESC LIMIT 1 FOR UPDATE;
  ELSE
    SELECT * INTO _other FROM public.catalogo_macrovoci
    WHERE organization_id = _org AND archived_at IS NULL AND id <> _id
      AND (ordine > _cur.ordine OR (ordine = _cur.ordine AND descrizione > _cur.descrizione))
    ORDER BY ordine ASC, descrizione ASC LIMIT 1 FOR UPDATE;
  END IF;

  IF NOT FOUND THEN RETURN; END IF;

  IF _cur.ordine = _other.ordine THEN
    UPDATE public.catalogo_macrovoci SET ordine = CASE WHEN _direction = 'up' THEN _other.ordine - 1 ELSE _other.ordine + 1 END, updated_by = _me WHERE id = _cur.id;
  ELSE
    UPDATE public.catalogo_macrovoci SET ordine = _other.ordine, updated_by = _me WHERE id = _cur.id;
    UPDATE public.catalogo_macrovoci SET ordine = _cur.ordine, updated_by = _me WHERE id = _other.id;
  END IF;

  PERFORM public._log_audit(_org, 'catalogo.macrovoce_reordered', 'catalogo_macrovoci', _cur.id,
    jsonb_build_object('direction', _direction));
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.move_catalogo_macrovoce(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.move_catalogo_macrovoce(uuid, text) TO authenticated, service_role;

-- 10. CRUD Sottovoci
CREATE OR REPLACE FUNCTION public.save_catalogo_sottovoce(
  _id uuid DEFAULT NULL,
  _expected_updated_at timestamptz DEFAULT NULL,
  _macrovoce_id uuid DEFAULT NULL,
  _codice text DEFAULT NULL,
  _descrizione text DEFAULT NULL,
  _unita_misura text DEFAULT NULL,
  _prezzo_riferimento numeric DEFAULT NULL,
  _costo_riferimento numeric DEFAULT NULL,
  _ore_per_unita numeric DEFAULT NULL,
  _ordine integer DEFAULT NULL,
  _sinonimi text[] DEFAULT NULL
)
RETURNS TABLE(id uuid, updated_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  _me UUID := auth.uid();
  _org UUID;
  _econ BOOLEAN;
  _desc TEXT;
  _norm TEXT;
  _cod TEXT;
  _um TEXT;
  _sin TEXT[];
  _cur public.catalogo_sottovoci%ROWTYPE;
  _macro_id UUID;
  _macro_org UUID;
  _ord INT;
  _new_id UUID;
  _new_upd TIMESTAMPTZ;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  PERFORM public._assert_can_manage_catalogo(_org);
  _econ := public.can_see_econ(_org);

  _desc := btrim(regexp_replace(COALESCE(_descrizione, ''), '\s+', ' ', 'g'));
  IF _desc = '' THEN
    RAISE EXCEPTION 'Descrizione sottovoce obbligatoria' USING ERRCODE='22023';
  END IF;
  IF length(_desc) > 500 THEN
    RAISE EXCEPTION 'Descrizione troppo lunga (max 500 caratteri)' USING ERRCODE='22023';
  END IF;
  _norm := public.catalogo_normalize_text(_desc);
  _cod := NULLIF(btrim(COALESCE(_codice, '')), '');
  IF _cod IS NOT NULL AND length(_cod) > 50 THEN
    RAISE EXCEPTION 'Codice troppo lungo (max 50 caratteri)' USING ERRCODE='22023';
  END IF;
  _um := NULLIF(btrim(COALESCE(_unita_misura, '')), '');
  IF _um IS NOT NULL AND length(_um) > 20 THEN
    RAISE EXCEPTION 'Unità di misura troppo lunga (max 20 caratteri)' USING ERRCODE='22023';
  END IF;
  _sin := public._catalogo_clean_sinonimi(_sinonimi);

  IF _econ THEN
    IF _prezzo_riferimento IS NOT NULL AND _prezzo_riferimento < 0 THEN
      RAISE EXCEPTION 'Prezzo di riferimento non valido' USING ERRCODE='22023';
    END IF;
    IF _costo_riferimento IS NOT NULL AND _costo_riferimento < 0 THEN
      RAISE EXCEPTION 'Costo di riferimento non valido' USING ERRCODE='22023';
    END IF;
    IF _ore_per_unita IS NOT NULL AND _ore_per_unita < 0 THEN
      RAISE EXCEPTION 'Ore per unità non valide' USING ERRCODE='22023';
    END IF;
  END IF;

  IF _id IS NOT NULL THEN
    SELECT * INTO _cur FROM public.catalogo_sottovoci WHERE catalogo_sottovoci.id = _id FOR UPDATE;
    IF NOT FOUND OR _cur.organization_id <> _org THEN
      RAISE EXCEPTION 'Sottovoce non trovata' USING ERRCODE='42501';
    END IF;
    IF _cur.updated_at IS DISTINCT FROM _expected_updated_at THEN
      RAISE EXCEPTION 'La sottovoce è stata modificata da un altro utente. Ricarica i dati prima di riprovare.' USING ERRCODE='40001';
    END IF;

    _macro_id := COALESCE(_macrovoce_id, _cur.macrovoce_id);
    SELECT organization_id INTO _macro_org FROM public.catalogo_macrovoci WHERE catalogo_macrovoci.id = _macro_id;
    IF _macro_org IS DISTINCT FROM _org THEN
      RAISE EXCEPTION 'Macrovoce non trovata' USING ERRCODE='42501';
    END IF;

    IF _cur.archived_at IS NULL AND EXISTS (
      SELECT 1 FROM public.catalogo_sottovoci
      WHERE organization_id = _org AND macrovoce_id = _macro_id
        AND descrizione_norm = _norm AND archived_at IS NULL AND catalogo_sottovoci.id <> _id
    ) THEN
      RAISE EXCEPTION 'Esiste già una sottovoce attiva con questa descrizione nella macrovoce' USING ERRCODE='23505';
    END IF;

    UPDATE public.catalogo_sottovoci SET
      macrovoce_id = _macro_id,
      codice = _cod,
      descrizione = _desc,
      descrizione_norm = _norm,
      unita_misura = _um,
      prezzo_riferimento = CASE WHEN _econ THEN _prezzo_riferimento ELSE prezzo_riferimento END,
      costo_riferimento = CASE WHEN _econ THEN _costo_riferimento ELSE costo_riferimento END,
      ore_per_unita = CASE WHEN _econ THEN _ore_per_unita ELSE ore_per_unita END,
      ordine = COALESCE(_ordine, ordine),
      sinonimi = CASE WHEN _sinonimi IS NULL THEN sinonimi ELSE _sin END,
      updated_by = _me
    WHERE catalogo_sottovoci.id = _id
    RETURNING catalogo_sottovoci.id, catalogo_sottovoci.updated_at INTO _new_id, _new_upd;

    PERFORM public._log_audit(_org, 'catalogo.sottovoce_updated', 'catalogo_sottovoci', _new_id,
      jsonb_build_object('macrovoce_id', _macro_id, 'descrizione', _desc));
  ELSE
    IF _macrovoce_id IS NULL THEN
      RAISE EXCEPTION 'Macrovoce obbligatoria' USING ERRCODE='22023';
    END IF;
    SELECT organization_id INTO _macro_org FROM public.catalogo_macrovoci WHERE catalogo_macrovoci.id = _macrovoce_id;
    IF _macro_org IS DISTINCT FROM _org THEN
      RAISE EXCEPTION 'Macrovoce non trovata' USING ERRCODE='42501';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.catalogo_sottovoci
      WHERE organization_id = _org AND macrovoce_id = _macrovoce_id
        AND descrizione_norm = _norm AND archived_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Esiste già una sottovoce attiva con questa descrizione nella macrovoce' USING ERRCODE='23505';
    END IF;

    IF _ordine IS NULL THEN
      SELECT COALESCE(MAX(ordine), 0) + 10 INTO _ord
        FROM public.catalogo_sottovoci WHERE organization_id = _org AND macrovoce_id = _macrovoce_id;
    ELSE
      _ord := _ordine;
    END IF;

    INSERT INTO public.catalogo_sottovoci (
      organization_id, macrovoce_id, codice, descrizione, descrizione_norm, ordine,
      unita_misura, prezzo_riferimento, costo_riferimento, ore_per_unita, sinonimi, created_by, updated_by
    ) VALUES (
      _org, _macrovoce_id, _cod, _desc, _norm, _ord,
      _um,
      CASE WHEN _econ THEN _prezzo_riferimento ELSE NULL END,
      CASE WHEN _econ THEN _costo_riferimento ELSE NULL END,
      CASE WHEN _econ THEN _ore_per_unita ELSE NULL END,
      _sin, _me, _me
    )
    RETURNING catalogo_sottovoci.id, catalogo_sottovoci.updated_at INTO _new_id, _new_upd;

    PERFORM public._log_audit(_org, 'catalogo.sottovoce_created', 'catalogo_sottovoci', _new_id,
      jsonb_build_object('macrovoce_id', _macrovoce_id, 'descrizione', _desc));
  END IF;

  RETURN QUERY SELECT _new_id, _new_upd;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.save_catalogo_sottovoce(uuid, timestamptz, uuid, text, text, text, numeric, numeric, numeric, integer, text[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_catalogo_sottovoce(uuid, timestamptz, uuid, text, text, text, numeric, numeric, numeric, integer, text[]) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.archive_catalogo_sottovoce(
  _id uuid,
  _expected_updated_at timestamptz,
  _restore boolean DEFAULT false
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _me UUID := auth.uid();
  _org UUID;
  _cur public.catalogo_sottovoci%ROWTYPE;
  _upd TIMESTAMPTZ;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  PERFORM public._assert_can_manage_catalogo(_org);

  SELECT * INTO _cur FROM public.catalogo_sottovoci WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _cur.organization_id <> _org THEN
    RAISE EXCEPTION 'Sottovoce non trovata' USING ERRCODE='42501';
  END IF;
  IF _cur.updated_at IS DISTINCT FROM _expected_updated_at THEN
    RAISE EXCEPTION 'La sottovoce è stata modificata da un altro utente. Ricarica i dati prima di riprovare.' USING ERRCODE='40001';
  END IF;

  IF _restore THEN
    IF EXISTS (
      SELECT 1 FROM public.catalogo_sottovoci
      WHERE organization_id = _org AND macrovoce_id = _cur.macrovoce_id
        AND descrizione_norm = _cur.descrizione_norm AND archived_at IS NULL AND id <> _id
    ) THEN
      RAISE EXCEPTION 'Impossibile ripristinare: esiste già una sottovoce attiva con la stessa descrizione' USING ERRCODE='23505';
    END IF;
    UPDATE public.catalogo_sottovoci SET archived_at = NULL, archived_by = NULL, updated_by = _me
      WHERE id = _id RETURNING updated_at INTO _upd;
    PERFORM public._log_audit(_org, 'catalogo.sottovoce_restored', 'catalogo_sottovoci', _id,
      jsonb_build_object('descrizione', _cur.descrizione));
  ELSE
    UPDATE public.catalogo_sottovoci SET archived_at = now(), archived_by = _me, updated_by = _me
      WHERE id = _id RETURNING updated_at INTO _upd;
    PERFORM public._log_audit(_org, 'catalogo.sottovoce_archived', 'catalogo_sottovoci', _id,
      jsonb_build_object('descrizione', _cur.descrizione));
  END IF;

  RETURN _upd;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.archive_catalogo_sottovoce(uuid, timestamptz, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.archive_catalogo_sottovoce(uuid, timestamptz, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.move_catalogo_sottovoce(_id uuid, _direction text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _me UUID := auth.uid();
  _org UUID;
  _cur public.catalogo_sottovoci%ROWTYPE;
  _other public.catalogo_sottovoci%ROWTYPE;
BEGIN
  SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
  PERFORM public._assert_can_manage_catalogo(_org);

  IF _direction NOT IN ('up', 'down') THEN
    RAISE EXCEPTION 'Direzione non valida' USING ERRCODE='22023';
  END IF;

  SELECT * INTO _cur FROM public.catalogo_sottovoci WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _cur.organization_id <> _org THEN
    RAISE EXCEPTION 'Sottovoce non trovata' USING ERRCODE='42501';
  END IF;

  IF _direction = 'up' THEN
    SELECT * INTO _other FROM public.catalogo_sottovoci
    WHERE organization_id = _org AND macrovoce_id = _cur.macrovoce_id AND archived_at IS NULL AND id <> _id
      AND (ordine < _cur.ordine OR (ordine = _cur.ordine AND descrizione < _cur.descrizione))
    ORDER BY ordine DESC, descrizione DESC LIMIT 1 FOR UPDATE;
  ELSE
    SELECT * INTO _other FROM public.catalogo_sottovoci
    WHERE organization_id = _org AND macrovoce_id = _cur.macrovoce_id AND archived_at IS NULL AND id <> _id
      AND (ordine > _cur.ordine OR (ordine = _cur.ordine AND descrizione > _cur.descrizione))
    ORDER BY ordine ASC, descrizione ASC LIMIT 1 FOR UPDATE;
  END IF;

  IF NOT FOUND THEN RETURN; END IF;

  IF _cur.ordine = _other.ordine THEN
    UPDATE public.catalogo_sottovoci SET ordine = CASE WHEN _direction = 'up' THEN _other.ordine - 1 ELSE _other.ordine + 1 END, updated_by = _me WHERE id = _cur.id;
  ELSE
    UPDATE public.catalogo_sottovoci SET ordine = _other.ordine, updated_by = _me WHERE id = _cur.id;
    UPDATE public.catalogo_sottovoci SET ordine = _cur.ordine, updated_by = _me WHERE id = _other.id;
  END IF;

  PERFORM public._log_audit(_org, 'catalogo.sottovoce_reordered', 'catalogo_sottovoci', _cur.id,
    jsonb_build_object('direction', _direction));
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.move_catalogo_sottovoce(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.move_catalogo_sottovoce(uuid, text) TO authenticated, service_role;

-- 11. Aggiunta voci da catalogo al preventivo in bozza (crea o riusa categoria)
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

  -- Riusa categoria già collegata alla stessa macrovoce di catalogo, altrimenti la crea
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
    SELECT COALESCE(MAX(posizione), -1) + 1 INTO _pos
      FROM public.preventivo_categorie WHERE preventivo_id = _preventivo_id;

    INSERT INTO public.preventivo_categorie (
      organization_id, preventivo_id, titolo, posizione, catalogo_macrovoce_id
    ) VALUES (
      _org, _preventivo_id, _macro.descrizione, _pos, _macrovoce_id
    ) RETURNING id INTO _cat_id;
  END IF;

  SELECT COALESCE(MAX(ordine), -1) INTO _ord
    FROM public.preventivo_voci WHERE categoria_id = _cat_id;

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

REVOKE EXECUTE ON FUNCTION public.add_voci_da_catalogo_preventivo(uuid, uuid, uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.add_voci_da_catalogo_preventivo(uuid, uuid, uuid[]) TO authenticated, service_role;

-- 12. Collegamento a posteriori di una categoria esistente a una macrovoce del catalogo
CREATE OR REPLACE FUNCTION public.link_categoria_preventivo_catalogo(
  _categoria_id uuid,
  _macrovoce_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _org UUID;
  _cat public.preventivo_categorie%ROWTYPE;
  _p public.preventivi%ROWTYPE;
  _macro_org UUID;
BEGIN
  SELECT pr.organization_id INTO _org FROM public._rap_current_profile() pr;
  PERFORM public._assert_can_manage_catalogo(_org);

  SELECT * INTO _cat FROM public.preventivo_categorie WHERE id = _categoria_id FOR UPDATE;
  IF NOT FOUND OR _cat.organization_id <> _org THEN
    RAISE EXCEPTION 'Categoria non trovata' USING ERRCODE='42501';
  END IF;

  SELECT * INTO _p FROM public.preventivi WHERE id = _cat.preventivo_id;
  IF NOT _p.is_current_version OR _p.stato IN ('convertito', 'annullato') THEN
    RAISE EXCEPTION 'Preventivo non modificabile in questo stato' USING ERRCODE='22023';
  END IF;

  IF _macrovoce_id IS NOT NULL THEN
    SELECT organization_id INTO _macro_org
      FROM public.catalogo_macrovoci WHERE id = _macrovoce_id AND archived_at IS NULL;
    IF _macro_org IS DISTINCT FROM _org THEN
      RAISE EXCEPTION 'Macrovoce di catalogo non trovata' USING ERRCODE='42501';
    END IF;
  END IF;

  UPDATE public.preventivo_categorie
    SET catalogo_macrovoce_id = _macrovoce_id
    WHERE id = _categoria_id;

  PERFORM public._log_audit(_org, 'preventivo.categoria_catalogo_linked', 'preventivo_categorie', _categoria_id,
    jsonb_build_object('preventivo_id', _cat.preventivo_id, 'macrovoce_id', _macrovoce_id));
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.link_categoria_preventivo_catalogo(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.link_categoria_preventivo_catalogo(uuid, uuid) TO authenticated, service_role;

-- 13. Preserva i collegamenti al catalogo quando si crea una nuova versione del preventivo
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

  FOR cat IN SELECT * FROM public.preventivo_categorie WHERE preventivo_id = _preventivo_id ORDER BY posizione LOOP
    INSERT INTO public.preventivo_categorie (
      organization_id, preventivo_id, titolo, descrizione, posizione, catalogo_macrovoce_id
    )
    VALUES (p.organization_id, _new_id, cat.titolo, cat.descrizione, cat.posizione, cat.catalogo_macrovoce_id)
    RETURNING id INTO _new_cat_id;

    INSERT INTO public.preventivo_voci (
      organization_id, preventivo_id, categoria_id, ordine, codice, capitolo, categoria,
      descrizione, unita_misura, quantita, costo_unitario, ricarico_pct, prezzo_unitario,
      sconto_pct, maggiorazione_pct, iva_pct, note, catalogo_sottovoce_id
    )
    SELECT p.organization_id, _new_id, _new_cat_id, v.ordine, v.codice, v.capitolo, v.categoria,
           v.descrizione, v.unita_misura, v.quantita, v.costo_unitario, v.ricarico_pct, v.prezzo_unitario,
           v.sconto_pct, v.maggiorazione_pct, v.iva_pct, v.note, v.catalogo_sottovoce_id
    FROM public.preventivo_voci v
    WHERE v.categoria_id = cat.id
    ORDER BY v.ordine;
  END LOOP;

  INSERT INTO public.audit_log (organization_id, user_id, action, entity, entity_id, metadata)
  VALUES (p.organization_id, _uid, 'new_version', 'preventivi', _new_id,
          jsonb_build_object('from', _preventivo_id, 'versione', _new_version, 'motivo', _motivo));

  RETURN _new_id;
END;
$function$;