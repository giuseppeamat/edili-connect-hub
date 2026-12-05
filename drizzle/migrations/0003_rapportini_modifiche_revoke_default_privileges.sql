REVOKE ALL ON public.rapportini_modifiche FROM authenticated, anon, public;

GRANT SELECT (id, organization_id, rapportino_id, modificato_da, modificato_at, motivo, prima, dopo)
  ON public.rapportini_modifiche TO authenticated;

GRANT ALL ON public.rapportini_modifiche TO service_role;