-- 002_text_search_unaccent.sql: Unaccented text search configuration for ts_headline snippets

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_ts_config WHERE cfgname = 'cs_unaccent') THEN
    CREATE TEXT SEARCH CONFIGURATION public.cs_unaccent (COPY = pg_catalog.simple);
    ALTER TEXT SEARCH CONFIGURATION public.cs_unaccent
      ALTER MAPPING FOR hword, hword_part, word
      WITH public.unaccent, pg_catalog.simple;
  END IF;
END
$$;
