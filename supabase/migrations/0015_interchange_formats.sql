-- ============================================================================
-- SURVEM cloud migration 0015 — batch5 file interchange formats
-- ============================================================================
-- PREPARED, NOT YET APPLIED. Apply live only on the owner's word, from
-- the Supabase dashboard SQL editor (or `supabase db push`), after
-- 0001-0014. Until this is applied, import sessions / export records
-- in the new formats (landxml, geojson, dxf import; landxml, geojson,
-- xlsx export) stay pending in the local sync outbox — the cloud
-- CHECKs below are what refuse them today, and no record is lost:
-- the local record + outbox intent remain and push after applying.
-- UTM zone 35N (EPSG:32635) needs no schema change: CRS ids are text.
--
-- Constraint names are the Postgres defaults from the inline CHECKs
-- in 0004 (<table>_<column>_check); DROP IF EXISTS keeps this
-- re-runnable. Existing values are all preserved (widening only).

ALTER TABLE public.imports
  DROP CONSTRAINT IF EXISTS imports_format_check;
ALTER TABLE public.imports
  ADD CONSTRAINT imports_format_check
  CHECK (format IN ('csv', 'txt', 'xyz', 'landxml', 'geojson', 'dxf'));

ALTER TABLE public.exports
  DROP CONSTRAINT IF EXISTS exports_format_check;
ALTER TABLE public.exports
  ADD CONSTRAINT exports_format_check
  CHECK (format IN (
    'csv', 'txt', 'xyz', 'dxf', 'kml', 'landxml', 'geojson', 'xlsx'));

-- Verification (run after applying):
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conname IN ('imports_format_check', 'exports_format_check');
-- ============================================================================
-- End of migration 0015 (prepared — not applied).
-- ============================================================================

-- Marker the client probes to hold new-format records by name
-- while this migration is pending (the PS-13 M1 pattern; a
-- CHECK widening alone is not detectable from PostgREST).
CREATE TABLE IF NOT EXISTS public.schema_markers (
  marker text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.schema_markers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS schema_markers_select_authenticated
  ON public.schema_markers;
CREATE POLICY schema_markers_select_authenticated
  ON public.schema_markers
  FOR SELECT TO authenticated USING (true);
INSERT INTO public.schema_markers (marker)
VALUES ('0015_interchange_formats')
ON CONFLICT (marker) DO NOTHING;
