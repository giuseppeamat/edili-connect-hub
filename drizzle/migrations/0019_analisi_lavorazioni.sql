CREATE TABLE public.analisi_lavorazioni_assegnazioni (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 commessa_id uuid NOT NULL REFERENCES public.commesse(id),
 preventivo_voce_id uuid NOT NULL REFERENCES public.preventivo_voci(id),
 macrovoce_id uuid NOT NULL REFERENCES public.catalogo_macrovoci(id),
 updated_by uuid NOT NULL REFERENCES public.profiles(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (commessa_id, preventivo_voce_id)
);
CREATE INDEX ala_org_idx ON public.analisi_lavorazioni_assegnazioni(organization_id);
CREATE INDEX ala_voce_idx ON public.analisi_lavorazioni_assegnazioni(preventivo_voce_id);
CREATE INDEX ala_macro_idx ON public.analisi_lavorazioni_assegnazioni(macrovoce_id);
CREATE INDEX ala_user_idx ON public.analisi_lavorazioni_assegnazioni(updated_by);
REVOKE ALL ON public.analisi_lavorazioni_assegnazioni FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.analisi_lavorazioni_assegnazioni TO authenticated;
GRANT ALL ON public.analisi_lavorazioni_assegnazioni TO service_role;
ALTER TABLE public.analisi_lavorazioni_assegnazioni ENABLE ROW LEVEL SECURITY;
CREATE POLICY analisi_read ON public.analisi_lavorazioni_assegnazioni FOR SELECT TO authenticated USING (organization_id=public.current_organization_id() AND public.can_see_econ(organization_id) AND public.can_access_commessa(commessa_id));

CREATE FUNCTION public.get_analisi_lavorazioni(_stato text DEFAULT NULL, _dal date DEFAULT NULL, _al date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE _org uuid; _commesse jsonb; _macrovoci jsonb; _can_assign boolean;
BEGIN
 SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
 IF NOT public.can_see_econ(_org) THEN RAISE EXCEPTION 'Non autorizzato ai dati economici' USING ERRCODE='42501'; END IF;
 SELECT EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid() AND r.organization_id=_org AND r.role IN ('proprietario','amministratore')) INTO _can_assign;
 WITH accessibili AS MATERIALIZED (
  SELECT c.id,c.codice,COALESCE(c.titolo,c.denominazione) titolo,c.stato,COALESCE(c.data_inizio,c.created_at::date) data_riferimento
  FROM public.commesse c WHERE c.organization_id=_org AND c.archived_at IS NULL AND public.can_access_commessa(c.id)
   AND (_stato IS NULL OR c.stato::text=_stato)
   AND (_dal IS NULL OR COALESCE(c.data_inizio,c.created_at::date)>=_dal)
   AND (_al IS NULL OR COALESCE(c.data_inizio,c.created_at::date)<=_al)
 ), dati AS MATERIALIZED (SELECT c.*,public.get_consuntivo_lavorazioni(c.id) consuntivo FROM accessibili c)
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',c.id,'codice',c.codice,'titolo',c.titolo,'stato',c.stato,'data_riferimento',c.data_riferimento,
  'consuntivo',c.consuntivo,'metadati',COALESCE((
   SELECT jsonb_agg(jsonb_build_object('id',v.id,'quantita',v.quantita,'unita_misura',v.unita_misura,'costo_stimato',v.costo_stimato,
    'assegnata_id',a.macrovoce_id,'catalogo_id',s.macrovoce_id,'categoria_id',pc.catalogo_macrovoce_id))
   FROM jsonb_array_elements(c.consuntivo->'lavorazioni') l
   JOIN public.preventivo_voci v ON v.id=(l->>'id')::uuid AND v.organization_id=_org
   LEFT JOIN public.analisi_lavorazioni_assegnazioni a ON a.commessa_id=c.id AND a.preventivo_voce_id=v.id AND a.organization_id=_org
   LEFT JOIN public.catalogo_sottovoci s ON s.id=v.catalogo_sottovoce_id AND s.organization_id=_org
   LEFT JOIN public.preventivo_categorie pc ON pc.id=v.categoria_id AND pc.organization_id=_org
  ),'[]'::jsonb)) ORDER BY c.id),'[]'::jsonb) INTO _commesse FROM dati c;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',m.id,'nome',m.descrizione,'archiviata',m.archived_at IS NOT NULL) ORDER BY m.ordine,m.descrizione,m.id),'[]'::jsonb)
 INTO _macrovoci FROM public.catalogo_macrovoci m WHERE m.organization_id=_org;
 RETURN jsonb_build_object('commesse',_commesse,'macrovoci',_macrovoci,'can_assign',_can_assign);
END $$;
REVOKE ALL ON FUNCTION public.get_analisi_lavorazioni(text,date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_analisi_lavorazioni(text,date,date) TO authenticated;

CREATE FUNCTION public.set_analisi_macrovoce(_righe jsonb, _macrovoce_id uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _org uuid; _r jsonb; _c uuid; _v uuid; _prima uuid;
BEGIN
 SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
 IF NOT public.can_see_econ(_org) OR NOT EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid() AND r.organization_id=_org AND r.role IN ('proprietario','amministratore')) THEN
  RAISE EXCEPTION 'Solo proprietario e amministratore possono assegnare macrovoci' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(_righe) IS DISTINCT FROM 'array' OR jsonb_array_length(_righe) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Seleziona da 1 a 500 lavorazioni'; END IF;
 IF _macrovoce_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.catalogo_macrovoci m WHERE m.id=_macrovoce_id AND m.organization_id=_org AND m.archived_at IS NULL) THEN RAISE EXCEPTION 'Macrovoce non disponibile' USING ERRCODE='42501'; END IF;
 FOR _r IN SELECT value FROM jsonb_array_elements(_righe) ORDER BY value->>'commessa_id',value->>'voce_id' LOOP
  _c:=(_r->>'commessa_id')::uuid; _v:=(_r->>'voce_id')::uuid;
  PERFORM public._consuntivo_assert(_c);
  PERFORM 1 FROM public.commesse WHERE id=_c AND organization_id=_org AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.commessa_budget_voci b JOIN public.preventivo_voci v ON v.id=b.preventivo_voce_id AND v.organization_id=_org WHERE b.commessa_id=_c AND b.organization_id=_org AND b.preventivo_voce_id=_v AND b.tipo='costo' AND b.archived_at IS NULL) THEN RAISE EXCEPTION 'Lavorazione non disponibile' USING ERRCODE='42501'; END IF;
  SELECT a.macrovoce_id INTO _prima FROM public.analisi_lavorazioni_assegnazioni a WHERE a.commessa_id=_c AND a.preventivo_voce_id=_v;
  IF _prima IS NOT DISTINCT FROM _macrovoce_id THEN CONTINUE; END IF;
  IF _macrovoce_id IS NULL THEN DELETE FROM public.analisi_lavorazioni_assegnazioni WHERE commessa_id=_c AND preventivo_voce_id=_v AND organization_id=_org;
  ELSE INSERT INTO public.analisi_lavorazioni_assegnazioni(organization_id,commessa_id,preventivo_voce_id,macrovoce_id,updated_by) VALUES(_org,_c,_v,_macrovoce_id,auth.uid()) ON CONFLICT(commessa_id,preventivo_voce_id) DO UPDATE SET macrovoce_id=EXCLUDED.macrovoce_id,updated_by=auth.uid(),updated_at=now(); END IF;
  PERFORM public._log_audit(_org,'analisi_macrovoce','commessa',_c,jsonb_build_object('preventivo_voce_id',_v,'prima',_prima,'dopo',_macrovoce_id));
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.set_analisi_macrovoce(jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_analisi_macrovoce(jsonb,uuid) TO authenticated;