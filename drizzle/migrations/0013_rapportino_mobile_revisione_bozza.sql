ALTER TABLE public.rapportini ADD COLUMN mobile_bozza_at timestamptz;
REVOKE INSERT (mobile_bozza_at), UPDATE (mobile_bozza_at) ON public.rapportini FROM anon,authenticated;
DO $$ DECLARE f text; BEGIN
 SELECT pg_get_functiondef('public.get_rapportino_mobile(uuid,uuid)'::regprocedure) INTO f;
 f:=replace(f,'''bozza'',_r.mobile_bozza','''bozza'',CASE WHEN _r.mobile_bozza_at = _r.updated_at THEN _r.mobile_bozza ELSE NULL END');
 EXECUTE f;
 SELECT pg_get_functiondef('public.save_rapportino_mobile(uuid,uuid,date,jsonb,timestamptz,boolean,boolean)'::regprocedure) INTO f;
 f:=replace(f,'UPDATE public.rapportini SET mobile_bozza=_bozza, updated_at=clock_timestamp()','_upd := clock_timestamp(); UPDATE public.rapportini SET mobile_bozza=_bozza, mobile_bozza_at=_upd, updated_at=_upd');
 EXECUTE f;
END $$;