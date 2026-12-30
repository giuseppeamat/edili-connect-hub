DO $$
DECLARE p record; d text;
BEGIN
 FOR p IN SELECT oid FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('save_prezziario_voce','archive_prezziario_voce','import_prezziario') LOOP
   d := pg_get_functiondef(p.oid);
   IF position('40001' in d)=0 THEN RAISE EXCEPTION 'Definizione conflitto prezziario inattesa'; END IF;
   d := replace(d, 'ERRCODE=''40001''', 'ERRCODE=''P0001''');
   EXECUTE d;
 END LOOP;
END $$;