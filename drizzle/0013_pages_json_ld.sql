-- schema.org JSON-LD blocks kept off each fetched page.
--
-- Nullable with no default and deliberately NOT part of the legacy-row rule
-- in src/crawler/fetch.ts: unlike `links`/`mailtos`, a NULL here costs a
-- school crawl nothing, and treating it as a cache miss would re-fetch every
-- page already in this table. Callers that need it ask for a fresh fetch.
ALTER TABLE "pages" ADD COLUMN IF NOT EXISTS "json_ld" jsonb;
