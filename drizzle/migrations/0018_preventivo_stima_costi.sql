ALTER TABLE public.preventivo_voci ADD COLUMN costo_stimato boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.preventivo_voci.costo_stimato IS 'Etichetta interna di stima rapida, mai nel testo o PDF cliente';
GRANT SELECT (costo_stimato), INSERT (costo_stimato), UPDATE (costo_stimato) ON public.preventivo_voci TO authenticated;
CREATE FUNCTION public.tg_voce_stima_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF NEW.ore_previste IS NOT NULL OR NEW.costo_orario_previsto IS NOT NULL OR NEW.costo_manodopera_previsto IS NOT NULL OR NEW.costo_materiali_previsto IS NOT NULL OR NEW.costo_noli_previsto IS NOT NULL OR NEW.costo_subappalti_previsto IS NOT NULL OR COALESCE(NEW.costo_manodopera_manuale,false) THEN NEW.costo_stimato := false;
 ELSIF TG_OP='UPDATE' AND NEW.costo_unitario IS DISTINCT FROM OLD.costo_unitario AND current_setting('cantiereos.stima_costi',true) IS DISTINCT FROM 'on' THEN NEW.costo_stimato := false; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tg_voce_z_stima_guard BEFORE INSERT OR UPDATE ON public.preventivo_voci FOR EACH ROW EXECUTE FUNCTION public.tg_voce_stima_guard();
REVOKE ALL ON FUNCTION public.tg_voce_stima_guard() FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.stima_costi_preventivo(_preventivo_id uuid, _expected_updated_at timestamptz, _percentuale numeric DEFAULT NULL, _categoria_id uuid DEFAULT NULL, _rimuovi boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.preventivi; n integer; _before jsonb; _after jsonb;
BEGIN
 SELECT * INTO p FROM public.preventivi WHERE id=_preventivo_id FOR UPDATE;
 IF NOT FOUND OR auth.uid() IS NULL OR p.organization_id IS DISTINCT FROM public.current_organization_id() OR NOT public.has_any_role(p.organization_id,ARRAY['proprietario','amministratore','ufficio_tecnico']::public.app_role[]) THEN RAISE EXCEPTION 'Non autorizzato a stimare i costi del preventivo' USING ERRCODE='42501'; END IF;
 IF p.stato <> 'bozza' OR NOT p.is_current_version THEN RAISE EXCEPTION 'La stima è disponibile solo sul preventivo corrente in bozza'; END IF;
 IF p.updated_at IS DISTINCT FROM _expected_updated_at THEN RAISE EXCEPTION 'Il preventivo è stato modificato. Ricarica la pagina.' USING ERRCODE='40001'; END IF;
 IF NOT _rimuovi AND (_percentuale IS NULL OR _percentuale < 0 OR _percentuale > 100 OR _percentuale::text='NaN') THEN RAISE EXCEPTION 'Inserisci una percentuale tra 0 e 100'; END IF;
 IF _categoria_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.preventivo_categorie WHERE id=_categoria_id AND preventivo_id=p.id AND organization_id=p.organization_id) THEN RAISE EXCEPTION 'Categoria non appartenente al preventivo'; END IF;
 PERFORM 1 FROM public.preventivo_voci WHERE preventivo_id=p.id ORDER BY id FOR UPDATE;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'costo_unitario',costo_unitario,'costo_stimato',costo_stimato)),'[]') INTO _before FROM public.preventivo_voci WHERE preventivo_id=p.id;
 PERFORM set_config('cantiereos.stima_costi','on',true);
 UPDATE public.preventivo_voci v SET costo_unitario=CASE WHEN _rimuovi THEN 0 ELSE ROUND(v.prezzo_unitario * (1-COALESCE(v.sconto_pct,0)/100) * (1+COALESCE(v.maggiorazione_pct,0)/100) * _percentuale/100,4) END, costo_stimato=NOT _rimuovi
 WHERE v.preventivo_id=p.id AND v.organization_id=p.organization_id AND (_categoria_id IS NULL OR v.categoria_id=_categoria_id)
 AND (CASE WHEN _rimuovi THEN v.costo_stimato ELSE v.prezzo_unitario > 0 AND (v.costo_unitario=0 OR v.costo_stimato) END)
 AND v.ore_previste IS NULL AND v.costo_orario_previsto IS NULL AND v.costo_manodopera_previsto IS NULL AND v.costo_materiali_previsto IS NULL AND v.costo_noli_previsto IS NULL AND v.costo_subappalti_previsto IS NULL AND NOT COALESCE(v.costo_manodopera_manuale,false);
 GET DIAGNOSTICS n=ROW_COUNT;
 PERFORM set_config('cantiereos.stima_costi','off',true);
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'costo_unitario',costo_unitario,'costo_stimato',costo_stimato)),'[]') INTO _after FROM public.preventivo_voci WHERE preventivo_id=p.id;
 INSERT INTO public.audit_log(organization_id,user_id,action,entity,entity_id,metadata) VALUES(p.organization_id,auth.uid(),CASE WHEN _rimuovi THEN 'remove_stima_costi' ELSE 'stima_costi' END,'preventivi',p.id,jsonb_build_object('percentuale',_percentuale,'categoria_id',_categoria_id,'voci',n,'prima',_before,'dopo',_after));
 RETURN jsonb_build_object('voci',n);
END $$;
REVOKE ALL ON FUNCTION public.stima_costi_preventivo(uuid,timestamptz,numeric,uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.stima_costi_preventivo(uuid,timestamptz,numeric,uuid,boolean) TO authenticated;
DO $$
DECLARE d text; old text;
BEGIN
 old := pg_get_functiondef('public.create_preventivo_nuova_versione(uuid,text)'::regprocedure);
 d := replace(old,'costo_materiali_previsto, costo_noli_previsto, costo_subappalti_previsto','costo_materiali_previsto, costo_noli_previsto, costo_subappalti_previsto, costo_stimato');
 d := replace(d,'v.costo_materiali_previsto, v.costo_noli_previsto, v.costo_subappalti_previsto','v.costo_materiali_previsto, v.costo_noli_previsto, v.costo_subappalti_previsto, v.costo_stimato');
 IF d=old OR position('v.costo_stimato' in d)=0 THEN RAISE EXCEPTION 'Definizione nuova versione inattesa'; END IF;
 EXECUTE d;
END $$;