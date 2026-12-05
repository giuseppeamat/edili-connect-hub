CREATE INDEX IF NOT EXISTS idx_rapportini_modifiche_rap_org
  ON public.rapportini_modifiche (rapportino_id, organization_id);