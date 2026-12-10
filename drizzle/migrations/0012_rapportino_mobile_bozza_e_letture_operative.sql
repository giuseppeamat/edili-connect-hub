ALTER TABLE public.rapportini ADD COLUMN mobile_bozza jsonb;
REVOKE INSERT (mobile_bozza), UPDATE (mobile_bozza) ON public.rapportini FROM anon, authenticated;
COMMENT ON COLUMN public.rapportini.mobile_bozza IS 'C2: incomplete operational mobile draft; written only by RPC, no economic fields.';
ALTER TABLE public.rapportini DROP CONSTRAINT rapportini_ore_valid;
ALTER TABLE public.rapportini ADD CONSTRAINT rapportini_ore_valid CHECK ((ore > 0 AND ore <= 240) OR (ore = 0 AND stato = 'bozza' AND mobile_bozza IS NOT NULL));
CREATE OR REPLACE FUNCTION public.get_rapportino_mobile(_id uuid DEFAULT NULL, _commessa_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE _org uuid; _r public.rapportini; _comm uuid; _edit boolean := false; _header jsonb := NULL; _righe jsonb := '[]';
BEGIN
 SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
 IF _id IS NOT NULL THEN
  SELECT * INTO _r FROM public.rapportini WHERE id=_id AND organization_id=_org;
  IF NOT FOUND OR NOT public.can_access_commessa(_r.commessa_id) THEN RAISE EXCEPTION 'Rapportino non trovato' USING ERRCODE='42501'; END IF;
  _comm := _r.commessa_id;
  BEGIN PERFORM public._assert_can_edit_rapportino(_r, auth.uid()); _edit := true; EXCEPTION WHEN SQLSTATE '42501' OR SQLSTATE '22023' THEN _edit := false; END;
  _header := jsonb_build_object('id',_r.id,'commessa_id',_r.commessa_id,'data',_r.data,'stato',_r.stato,'updated_at',_r.updated_at,'descrizione',_r.descrizione_lavori,'bozza',_r.mobile_bozza,'can_edit',_edit);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',rp.id,'membro_id',rp.membro_id,'ore',rp.ore,'lavorazione_id',rp.lavorazione_id,'lavorazione_label',public._lavorazione_label(rp.lavorazione_id),'mansione',rp.mansione,'nota',rp.nota) ORDER BY rp.created_at,rp.id),'[]') INTO _righe
  FROM public.rapportini_personale rp WHERE rp.rapportino_id=_id AND rp.organization_id=_org AND rp.annullato_at IS NULL;
 ELSE _comm := _commessa_id;
 END IF;
 IF _comm IS NOT NULL AND (NOT EXISTS(SELECT 1 FROM public.commesse WHERE id=_comm AND organization_id=_org) OR NOT public.can_access_commessa(_comm)) THEN RAISE EXCEPTION 'Commessa non trovata' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('rapportino',_header,'righe',_righe,'membri',(
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',m.id,'nome',m.nome,'cognome',m.cognome,'in_squadra',EXISTS(SELECT 1 FROM public.commessa_membri cm WHERE cm.commessa_id=_comm AND cm.organization_id=_org AND (cm.membro_id=m.id OR cm.user_id=m.user_id) AND cm.is_active AND cm.archived_at IS NULL AND (cm.data_inizio IS NULL OR cm.data_inizio<=CURRENT_DATE) AND (cm.data_fine IS NULL OR cm.data_fine>=CURRENT_DATE))) ORDER BY m.cognome,m.nome),'[]') FROM public.organization_members m WHERE m.organization_id=_org AND m.is_active AND m.archived_at IS NULL));
END $$;
REVOKE ALL ON FUNCTION public.get_rapportino_mobile(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_rapportino_mobile(uuid,uuid) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.get_lavorazioni_commessa_mobile(_commessa_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE _v jsonb;
BEGIN
 SELECT COALESCE(jsonb_agg(to_jsonb(l) || jsonb_build_object('ore_fatte',COALESCE(s.ore,0),'ultimo_utilizzo',s.ultima)),'[]') INTO _v
 FROM public.get_lavorazioni_commessa(_commessa_id) l
 LEFT JOIN LATERAL (SELECT SUM(rp.ore) AS ore, MAX(r.data) AS ultima FROM public.rapportini_personale rp JOIN public.rapportini r ON r.id=rp.rapportino_id AND r.organization_id=rp.organization_id WHERE r.commessa_id=_commessa_id AND r.organization_id=public.current_organization_id() AND rp.lavorazione_id=l.id AND rp.annullato_at IS NULL AND r.archived_at IS NULL AND r.stato<>'annullato') s ON true;
 RETURN _v;
END $$;
REVOKE ALL ON FUNCTION public.get_lavorazioni_commessa_mobile(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_lavorazioni_commessa_mobile(uuid) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.save_rapportino_mobile(_id uuid,_commessa_id uuid,_data date,_bozza jsonb,_expected_updated_at timestamptz DEFAULT NULL,_finalizza boolean DEFAULT false,_invia boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _org uuid; _r public.rapportini; _c public.commesse; _righe jsonb; _valid jsonb := '[]'; _el jsonb; _m uuid; _lav uuid; _rid uuid; _h numeric; _total numeric := 0; _desc text; _ok boolean := true; _upd timestamptz;
BEGIN
 SELECT p.organization_id INTO _org FROM public._rap_current_profile() p;
 IF jsonb_typeof(_bozza)<>'object' OR octet_length(_bozza::text)>100000 THEN RAISE EXCEPTION 'Bozza non valida' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(_bozza) k WHERE k NOT IN ('presenze','righe','lavorazione','ore','persone','passo','descrizione')) THEN RAISE EXCEPTION 'Campi bozza non ammessi' USING ERRCODE='22023'; END IF;
 SELECT * INTO _c FROM public.commesse WHERE id=_commessa_id AND organization_id=_org;
 IF NOT FOUND OR NOT public.can_access_commessa(_commessa_id) THEN RAISE EXCEPTION 'Commessa non trovata' USING ERRCODE='42501'; END IF;
 IF _c.closed_at IS NOT NULL OR _c.archived_at IS NOT NULL OR _c.stato::text IN ('completata','annullata') THEN RAISE EXCEPTION 'Commessa chiusa' USING ERRCODE='22023'; END IF;
 IF _data IS NULL OR _data>CURRENT_DATE+1 THEN RAISE EXCEPTION 'Data non valida' USING ERRCODE='22023'; END IF;
 _righe := COALESCE(_bozza->'righe','[]');
 IF jsonb_typeof(_righe)<>'array' OR jsonb_array_length(_righe)>200 THEN RAISE EXCEPTION 'Righe non valide' USING ERRCODE='22023'; END IF;
 FOR _el IN SELECT value FROM jsonb_array_elements(_righe) LOOP
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(_el) k WHERE k NOT IN ('key','id','membro_id','ore','lavorazione_id','lavorazione_label','mansione','nota')) THEN RAISE EXCEPTION 'Campi riga non ammessi' USING ERRCODE='22023'; END IF;
  _m := NULLIF(_el->>'membro_id','')::uuid; _lav := NULLIF(_el->>'lavorazione_id','')::uuid; _rid := NULLIF(_el->>'id','')::uuid;
  IF _m IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.organization_members WHERE id=_m AND organization_id=_org AND is_active AND archived_at IS NULL) THEN RAISE EXCEPTION 'Persona non disponibile' USING ERRCODE='42501'; END IF;
  IF _lav IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.get_lavorazioni_commessa(_commessa_id) WHERE id=_lav) THEN RAISE EXCEPTION 'Lavorazione non disponibile' USING ERRCODE='42501'; END IF;
  BEGIN _h := NULLIF(replace(_el->>'ore',',','.'),'')::numeric; EXCEPTION WHEN invalid_text_representation THEN _h:=NULL; END;
  IF _m IS NULL OR _h IS NULL OR _h<=0 OR _h>24 THEN _ok := false; END IF;
  _total := _total+COALESCE(_h,0);
  _valid := _valid || jsonb_build_array(jsonb_build_object('id',_rid,'membro_id',_m,'ore',_h,'lavorazione_id',_lav,'mansione',NULLIF(_el->>'mansione',''),'nota',NULLIF(_el->>'nota','')));
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(_valid) v GROUP BY v->>'membro_id' HAVING SUM((v->>'ore')::numeric)>24) OR _total>240 THEN _ok:=false; END IF;
 _desc := LEFT(btrim(COALESCE(_bozza->>'descrizione','')),2000);
 _ok := _ok AND jsonb_array_length(_righe)>0 AND _desc<>'';
 IF (_finalizza OR _invia) AND NOT _ok THEN RAISE EXCEPTION 'Completa descrizione e righe: massimo 24 ore per persona' USING ERRCODE='22023'; END IF;
 SELECT * INTO _r FROM public.rapportini WHERE id=_id FOR UPDATE;
 IF NOT FOUND THEN
  IF _expected_updated_at IS NOT NULL THEN RAISE EXCEPTION 'Rapportino non trovato' USING ERRCODE='42501'; END IF;
  INSERT INTO public.rapportini(id,organization_id,commessa_id,user_id,created_by,data,ore,descrizione_lavori,lavorazione,stato,mobile_bozza)
  VALUES(_id,_org,_commessa_id,auth.uid(),auth.uid(),_data,0,_desc,_desc,'bozza',_bozza) RETURNING * INTO _r;
  PERFORM public._log_audit(_org,'rapportino.created','rapportini',_id,jsonb_build_object('mobile',true));
 ELSE
  IF _r.organization_id<>_org OR NOT public.can_access_commessa(_r.commessa_id) THEN RAISE EXCEPTION 'Rapportino non trovato' USING ERRCODE='42501'; END IF;
  PERFORM public._assert_can_edit_rapportino(_r,auth.uid());
  IF _r.updated_at IS DISTINCT FROM _expected_updated_at THEN RAISE EXCEPTION 'Bozza modificata: ricarica prima di riprovare' USING ERRCODE='40001'; END IF;
 END IF;
 IF _ok THEN
  PERFORM public.correggi_rapportino(_id:=_id,_expected_updated_at:=_r.updated_at,_commessa_id:=_commessa_id,_data:=_data,_descrizione_lavori:=_desc,_righe_personale:=_valid);
 ELSIF _r.stato<>'bozza' THEN
  RAISE EXCEPTION 'Completa le righe prima di correggere il rapportino' USING ERRCODE='22023';
 END IF;
 UPDATE public.rapportini SET mobile_bozza=_bozza, updated_at=clock_timestamp() WHERE id=_id RETURNING updated_at INTO _upd;
 IF _invia THEN PERFORM public.submit_rapportino(_id,_upd); END IF;
 RETURN public.get_rapportino_mobile(_id,NULL);
END $$;
REVOKE ALL ON FUNCTION public.save_rapportino_mobile(uuid,uuid,date,jsonb,timestamptz,boolean,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_rapportino_mobile(uuid,uuid,date,jsonb,timestamptz,boolean,boolean) TO authenticated,service_role;