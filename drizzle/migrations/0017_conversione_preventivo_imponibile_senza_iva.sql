-- Imponibile (IVA esclusa) da usare nella conversione preventivo -> commessa.
-- Se totale_ricavo e' presente lo usa; altrimenti lo ricalcola dalle voci con la stessa
-- formula di tg_recalc_preventivo (sconti di riga gia' in importo_netto, sconto e
-- maggiorazione globali, spese accessorie). Mai il "totale", che include l'IVA.
CREATE OR REPLACE FUNCTION public._preventivo_imponibile_conversione(_totale_ricavo numeric, _preventivo_id uuid)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $fn$
DECLARE
  _n_voci integer;
  _n_senza_importo integer;
  _netto numeric;
  _sconto_g numeric;
  _magg_g numeric;
  _spese numeric;
BEGIN
  IF _totale_ricavo IS NOT NULL THEN
    RETURN ROUND(_totale_ricavo, 2);
  END IF;

  SELECT COUNT(*), COUNT(*) FILTER (WHERE v.importo_netto IS NULL), SUM(v.importo_netto)
    INTO _n_voci, _n_senza_importo, _netto
  FROM public.preventivo_voci v
  WHERE v.preventivo_id = _preventivo_id;

  IF _n_voci = 0 OR _n_senza_importo > 0 THEN
    RAISE EXCEPTION 'Impossibile convertire il preventivo: l''imponibile (IVA esclusa) non è disponibile e non si può calcolare dalle voci. Apri il preventivo, controlla quantità e prezzi delle voci e salva, poi riprova.'
      USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(p.sconto_globale_pct, 0), COALESCE(p.maggiorazione_globale_pct, 0), COALESCE(p.spese_accessorie, 0)
    INTO _sconto_g, _magg_g, _spese
  FROM public.preventivi p WHERE p.id = _preventivo_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Preventivo non trovato' USING ERRCODE = 'P0002';
  END IF;

  RETURN ROUND(_netto * (1 - _sconto_g / 100) * (1 + _magg_g / 100) + _spese, 2);
END;
$fn$;

REVOKE ALL ON FUNCTION public._preventivo_imponibile_conversione(numeric, uuid) FROM PUBLIC, anon, authenticated;

-- Sostituzione controllata della sola riga che ripiegava sul totale IVA inclusa.
DO $do$
DECLARE
  _def text;
  _old constant text := '_ricavi := COALESCE(p.totale_ricavo, p.totale, 0);';
  _new constant text := '_ricavi := public._preventivo_imponibile_conversione(p.totale_ricavo, p.id);';
BEGIN
  SELECT pg_get_functiondef('public.convert_preventivo_to_commessa(uuid, date, date, text, uuid, text)'::regprocedure) INTO _def;
  IF (length(_def) - length(replace(_def, _old, ''))) / length(_old) <> 1 THEN
    RAISE EXCEPTION 'convert_preventivo_to_commessa: definizione inattesa, migrazione interrotta';
  END IF;
  EXECUTE replace(_def, _old, _new);
END;
$do$;