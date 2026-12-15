-- ============================================================================
-- SURVEM cloud migration 0006 — reports (delivery register)
-- ============================================================================
-- SURVEM-PS-13 P-03 (§4, decisions D-151–D-164, approved
-- 2026-12-15). DRAFT — NOT YET APPLIED. Applying it is an
-- owner-present step (P-08, D-113 pattern): Supabase dashboard SQL
-- editor, then the mini RLS matrix.
--
-- DEPLOYMENT ORDER (PS-13 P-07 M1, spec §10.4): apply THIS
-- migration BEFORE the PS-13 code goes live. If code ships
-- first, sync degrades gracefully rather than failing whole:
-- the missing reports table is detected on fetch, every other
-- entity still syncs, and report register intents are held by
-- name (pending, never cleared or rewritten) until 0006 lands.
-- That degradation is a safety net, not the plan: register
-- entries do not reach the cloud, and no other device can see
-- them, until this migration is applied.
--
-- What this adds, mirroring the local model exactly:
-- * `reports` — ReportRecord (PS-13 §4). Column names are the
--   snake_case forms the converter emits
--   (lib/sync-convert-reports.ts); `parameters` is jsonb exactly
--   as recorded locally, transported, never reinterpreted. The
--   report itself is never stored or synced — only the register
--   proof (content hash + dataset version + parameters, D-155).
-- * `archived_dataset` (P-07 M3): generated-from-archived flag
--   stored on the record, so the register marks it forever.
-- * Consistency CHECKs (P-07 M5): content_hash is 64 lowercase
--   hex; parameters is an object agreeing with report_type /
--   source_record_id / language, with only the declared keys,
--   a boolean includeArchived, a known orientation, and an
--   organization name within bounds — the cloud refuses the
--   same poisoned shapes the converter refuses (defense in
--   depth; RLS alone does not validate content).
-- * RLS mirroring the local matrix (D-160) and the exports
--   precedent: SELECT any project member, INSERT admin/engineer
--   with created_by = auth.uid() and NO archived freeze (an
--   archived dataset still reports locally, D-161 — freezing the
--   insert would make a legitimately generated record
--   unsyncable), NO update policy, NO delete policy (immutable
--   proof record; identical re-push is confirmed without a
--   rewrite by the engine, PS-10 B4).
-- * Audit consistency function replaced to know `reports` (audit
--   rows naming a report record are checked against their
--   project like every other dataset-scoped record). The audit
--   action `report.generate` needs no schema change: audit_log
--   carries no action CHECK (0001).
-- * GRANTs for the API roles (0002 lesson; RLS is the real gate).
--
-- Auth: anon key only, no service_role anywhere. Do NOT enable
-- FORCE ROW LEVEL SECURITY (0001 header). Re-runnable where
-- cheap, same pattern as 0004/0005.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  report_type text NOT NULL CHECK (report_type IN (
    'coordinate-table', 'qa', 'traverse', 'leveling')),
  source_record_id uuid,
  parameters jsonb NOT NULL,
  language text NOT NULL CHECK (language IN ('ar', 'en')),
  dataset_version integer NOT NULL CHECK (dataset_version >= 1),
  crs text CHECK (crs IS NULL OR char_length(crs) > 0),
  archived_dataset boolean NOT NULL DEFAULT false,
  content_hash text NOT NULL
    CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  record_count integer NOT NULL CHECK (record_count >= 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- A coordinate table has no source run; a run report always
  -- names one (local normalization, D-151/§4).
  CHECK ((report_type = 'coordinate-table') = (source_record_id IS NULL)),
  -- Parameters consistency (P-07 M5): object shape, declared
  -- keys only, cross-field agreement with the row columns.
  CHECK (jsonb_typeof(parameters) = 'object'),
  CHECK (
    parameters - 'reportType' - 'sourceRecordId' - 'language'
      - 'includeArchived' - 'orientation' - 'organizationName'
    = '{}'::jsonb
  ),
  CHECK (parameters ->> 'reportType' = report_type),
  CHECK (parameters ->> 'language' = language),
  CHECK (
    (source_record_id IS NULL
      AND parameters -> 'sourceRecordId' = 'null'::jsonb)
    OR (source_record_id IS NOT NULL
      AND parameters ->> 'sourceRecordId' = source_record_id::text)
  ),
  CHECK (jsonb_typeof(parameters -> 'includeArchived') = 'boolean'),
  CHECK (parameters ->> 'orientation' IN ('portrait', 'landscape')),
  -- Normalization invariants: landscape/includeArchived are
  -- coordinate-table-only effective choices (D-158/D-161).
  CHECK (
    report_type = 'coordinate-table'
    OR (parameters ->> 'orientation' = 'portrait'
      AND parameters -> 'includeArchived' = 'false'::jsonb)
  ),
  CHECK (
    NOT (parameters ? 'organizationName')
    OR (jsonb_typeof(parameters -> 'organizationName') = 'string'
      AND char_length(parameters ->> 'organizationName')
        BETWEEN 1 AND 120)
  )
);

-- ---------------------------------------------------------------------------
-- Indexes — the local Dexie v11 index list
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS reports_dataset_id_idx ON public.reports (dataset_id);
CREATE INDEX IF NOT EXISTS reports_created_at_idx ON public.reports (created_at);
CREATE INDEX IF NOT EXISTS reports_dataset_created_at_idx
  ON public.reports (dataset_id, created_at);

-- ---------------------------------------------------------------------------
-- Row Level Security — mirror of the local matrix (D-160)
-- ---------------------------------------------------------------------------
-- Helpers (is_dataset_member / has_dataset_role) come from 0001.

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS reports_select_member ON public.reports;
CREATE POLICY reports_select_member ON public.reports
  FOR SELECT USING (public.is_dataset_member(dataset_id));

-- Insert: admin/engineer (D-160), created_by = caller, and NO
-- archived freeze (D-161 exception declared in the header).
DROP POLICY IF EXISTS reports_insert_admin_engineer ON public.reports;
CREATE POLICY reports_insert_admin_engineer ON public.reports
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND created_by = auth.uid()
  );

-- Update / delete: NO POLICY AT ALL (immutable proof record, D-155).

-- ---------------------------------------------------------------------------
-- Audit consistency: know reports (0005 function, extended list)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_audit_consistency()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_project uuid;
  v_dataset uuid;
BEGIN
  IF NEW.project_id IS NULL THEN
    RAISE EXCEPTION 'audit_log project_id is required';
  END IF;
  IF NEW.details IS NOT NULL AND NEW.details ? 'datasetId' THEN
    BEGIN
      v_dataset := (NEW.details ->> 'datasetId')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'audit_log details.datasetId is not a uuid';
    END;
    SELECT d.project_id INTO v_project
    FROM public.datasets d WHERE d.id = v_dataset;
    IF v_project IS NOT NULL AND v_project <> NEW.project_id THEN
      RAISE EXCEPTION 'audit_log dataset % belongs to another project', v_dataset;
    END IF;
  END IF;
  IF NEW.record_id IS NOT NULL THEN
    v_project := NULL;
    IF NEW.table_name = 'projects' THEN
      v_project := NEW.record_id;
    ELSIF NEW.table_name = 'datasets' THEN
      SELECT d.project_id INTO v_project
      FROM public.datasets d WHERE d.id = NEW.record_id;
    ELSIF NEW.table_name = 'memberships' THEN
      SELECT m.project_id INTO v_project
      FROM public.memberships m WHERE m.id = NEW.record_id;
    ELSIF NEW.table_name IN ('points', 'observations', 'imports',
        'traverses', 'leveling_runs', 'qa_runs', 'qa_issues', 'exports',
        'reports') THEN
      EXECUTE format(
        'SELECT d.project_id FROM public.%I r '
        'JOIN public.datasets d ON d.id = r.dataset_id WHERE r.id = $1',
        NEW.table_name)
      INTO v_project USING NEW.record_id;
    END IF;
    IF v_project IS NOT NULL AND v_project <> NEW.project_id THEN
      RAISE EXCEPTION 'audit_log record % in % belongs to another project',
        NEW.record_id, NEW.table_name;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- Grants (0002/0004 pattern: reachable table, RLS is the gate)
-- ---------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.reports
  TO anon, authenticated;

-- Verification (run after applying, owner-present; expect
-- rowsecurity = true and 2 policies on reports — 36 total;
-- archived_dataset column present; content_hash CHECK is the
-- 64-hex pattern):
--   SELECT tablename, rowsecurity FROM pg_tables
--   WHERE schemaname = 'public' AND tablename = 'reports';
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public' AND tablename = 'reports';
-- ============================================================================
-- End of migration 0006 (draft — not applied).
-- ============================================================================
