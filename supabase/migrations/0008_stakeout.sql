-- ============================================================================
-- SURVEM cloud migration 0008 — stakeout_runs (stakeout / as-built)
-- ============================================================================
-- SURVEM-PS-15 P-03 (§4, decisions D-179–D-194, approved
-- 2026-12-15). DRAFT — NOT YET APPLIED. Applying it is an
-- owner-present step (P-08, D-113 pattern): Supabase dashboard
-- SQL editor, then the mini RLS matrix.
--
-- DEPLOYMENT ORDER (spec §10.4, PS-13 M1 pattern): apply THIS
-- migration BEFORE the PS-15 code goes live. If code ships
-- first, sync degrades gracefully rather than failing whole:
-- the missing stakeout_runs table is detected on fetch, every
-- other entity still syncs, and stakeout run intents are held
-- by name (pending, never cleared or rewritten) until 0008
-- lands. That degradation is a safety net, not the plan:
-- stakeout runs do not reach the cloud, and no other device
-- can see them, until this migration is applied. The CHECK
-- widenings below (qa_issues.check_id, exports.kind,
-- reports.report_type) are part of the same order: a QA issue
-- from the new asbuilt-deviation check, a stakeout-runs
-- export record, or a stakeout deviation report generated
-- before 0008 lands will refuse cloud-side until it does.
--
-- What this adds, mirroring the local model exactly:
-- * `stakeout_runs` — StakeoutRun (PS-15 §4). Column names are
--   the snake_case forms the converter emits
--   (lib/sync-convert-stakeout.ts). `dataset_id` is the
--   AS-BUILT dataset (primary scope, spec §10.4);
--   `design_dataset_id` names the design side. Results,
--   unmatched code lists, summary, tolerances and the design
--   approval mark are jsonb exactly as recorded locally,
--   transported, never reinterpreted.
-- * Consistency CHECKs: versions >= 1, design <> as-built,
--   tolerances object with both bounds in (0, 100], results
--   array at most 50000 rows (D-194 cap), unmatched arrays at
--   most 200000 codes (declared poison bound), summary
--   object, design_approval object whose approved proof
--   covers exactly design_dataset_version (D-184).
-- * RLS mirroring the local matrix (D-187) and the
--   review/reports precedents: SELECT any project member,
--   INSERT admin/engineer with created_by = auth.uid() and
--   the archived freeze (D-191: no new run when the project
--   or either dataset is archived), NO update policy, NO
--   delete policy (immutable run, D-185; identical re-push is
--   confirmed without a rewrite by the engine, PS-10 B4).
-- * A BEFORE INSERT trigger for the rules that need other
--   rows: timestamp sanity bounds (floor 2020-01-01, future
--   beyond 48h skew refused — PS-14 B1 pattern); both
--   datasets exist in the named project with types design /
--   as-built (D-179); neither bound version is from the
--   future; both datasets declare the SAME CRS id the run
--   records (D-181 — judged against the datasets' current
--   declared CRS; CRS descriptors are frozen once points
--   exist, 0001); an approved design_approval mark names a
--   real approved review record on the design dataset +
--   version with matching actor/time/QA verdict (D-184 proof
--   cannot be fabricated cloud-side).
-- * CHECK widening for P-05: `qa_issues.check_id` gains
--   `asbuilt-deviation` (D-190), `exports.kind` gains
--   `stakeout-runs` (D-189), `reports.report_type` gains
--   `stakeout` (D-188).
-- * Audit consistency function replaced to know
--   `stakeout_runs`, and stakeout.save audit rows must
--   correspond to a real run by the same actor. The audit
--   action stakeout.save needs no schema change: audit_log
--   carries no action CHECK (0001).
-- * GRANTs for the API roles (0002 lesson; RLS is the real gate).
--
-- ENFORCEMENT SPLIT (declared honestly, spec §10.4). The
-- database enforces at insert time: membership/role, actor =
-- auth.uid(), immutability, structural shape + declared size
-- bounds, timestamp sanity, dataset pairing/types/project,
-- versions not from the future, shared declared CRS, design
-- approval proof existence, archived freeze, and stakeout
-- audit rows that must correspond to a real run by the same
-- actor. These stay APP-enforced / declared residuals,
-- because the database cannot judge them at insert time
-- without refusing legitimate sync-lagged history:
-- * Deviation arithmetic and verdict/summary consistency
--   inside the jsonb results: the app converter validates
--   the full internal consistency in both directions
--   (lib/stakeout-validate.ts); the database bounds the
--   shape and sizes only. A member with direct API access
--   and a saving role could insert a structurally valid run
--   whose numbers the app would not have computed — the
--   same trust every table here carries; the converter
--   refuses an internally inconsistent row on pull, so it
--   never reaches another device's panel.
-- * Version CURRENCY (D-185): either dataset may
--   legitimately have moved past the bound version by the
--   time the run syncs; staleness is derived by the app, the
--   database only refuses a version from the future.
-- * Archived-at-run-time (D-191): the RLS freeze judges
--   archived state at INSERT time, so a run saved before
--   archiving but synced after is held until unarchive (the
--   leveling/review precedent) — held by name, never lost.
-- * Audit OMISSION: a member with direct API access could
--   insert a run without its audit row. Audit rows that DO
--   exist for stakeout.save must correspond to a real run
--   by the same actor (trigger below), so audit cannot be
--   forged; omission is a declared residual.
--
-- Auth: anon key only, no service_role anywhere. Do NOT enable
-- FORCE ROW LEVEL SECURITY (0001 header). Re-runnable where
-- cheap, same pattern as 0004/0005/0006/0007.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.stakeout_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  -- As-built dataset: primary scope (spec §10.4).
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  dataset_version integer NOT NULL CHECK (dataset_version >= 1),
  design_dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  design_dataset_version integer NOT NULL CHECK (design_dataset_version >= 1),
  crs text NOT NULL CHECK (char_length(crs) > 0),
  tolerances jsonb NOT NULL,
  design_approval jsonb NOT NULL,
  results jsonb NOT NULL,
  unmatched_design_codes jsonb NOT NULL,
  unmatched_asbuilt_codes jsonb NOT NULL,
  summary jsonb NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (design_dataset_id <> dataset_id),
  -- Tolerances (D-183): object, both bounds numeric in (0, 100].
  -- CASE guards the casts so a non-numeric value fails the
  -- CHECK instead of raising a cast error.
  CHECK (
    jsonb_typeof(tolerances) = 'object'
    AND CASE
      WHEN tolerances ->> 'horizontalM'
        ~ '^[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN (tolerances ->> 'horizontalM')::numeric > 0
        AND (tolerances ->> 'horizontalM')::numeric <= 100
      ELSE false
    END
    AND CASE
      WHEN tolerances ->> 'verticalM'
        ~ '^[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN (tolerances ->> 'verticalM')::numeric > 0
        AND (tolerances ->> 'verticalM')::numeric <= 100
      ELSE false
    END
  ),
  -- Results snapshot bounds (D-194 cap; declared poison bounds).
  CHECK (
    jsonb_typeof(results) = 'array'
    AND jsonb_array_length(results) <= 50000
  ),
  CHECK (
    jsonb_typeof(unmatched_design_codes) = 'array'
    AND jsonb_array_length(unmatched_design_codes) <= 200000
  ),
  CHECK (
    jsonb_typeof(unmatched_asbuilt_codes) = 'array'
    AND jsonb_array_length(unmatched_asbuilt_codes) <= 200000
  ),
  CHECK (jsonb_typeof(summary) = 'object'),
  -- Design approval mark (D-184): shape mirrors the converter;
  -- an approved proof covers exactly the design version.
  CHECK (
    jsonb_typeof(design_approval) = 'object'
    AND design_approval ->> 'status' IN ('approved', 'unapproved')
    AND (design_approval ->> 'status' <> 'approved'
      OR (design_approval ->> 'recordId' IS NOT NULL
        AND design_approval ->> 'approvedBy' IS NOT NULL
        AND design_approval ->> 'qaVerdict'
          IN ('pass', 'pass-with-warnings')
        AND CASE
          WHEN design_approval ->> 'datasetVersion' ~ '^[0-9]+$'
          THEN (design_approval ->> 'datasetVersion')::integer
            = design_dataset_version
          ELSE false
        END
        AND CASE
          WHEN design_approval ->> 'approvedAt' ~ '^[0-9]+$'
          THEN (design_approval ->> 'approvedAt')::bigint
            >= 1577836800000
          ELSE false
        END))
    AND (design_approval ->> 'status' <> 'unapproved'
      OR (design_approval ->> 'recordId' IS NULL
        AND design_approval ->> 'approvedBy' IS NULL
        AND design_approval ->> 'approvedAt' IS NULL
        AND design_approval ->> 'datasetVersion' IS NULL
        AND design_approval ->> 'qaVerdict' IS NULL))
  )
);

-- ---------------------------------------------------------------------------
-- Indexes — the local Dexie v13 index list
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS stakeout_runs_project_id_idx
  ON public.stakeout_runs (project_id);
CREATE INDEX IF NOT EXISTS stakeout_runs_dataset_id_idx
  ON public.stakeout_runs (dataset_id);
CREATE INDEX IF NOT EXISTS stakeout_runs_design_dataset_id_idx
  ON public.stakeout_runs (design_dataset_id);
CREATE INDEX IF NOT EXISTS stakeout_runs_created_at_idx
  ON public.stakeout_runs (created_at);
CREATE INDEX IF NOT EXISTS stakeout_runs_dataset_created_at_idx
  ON public.stakeout_runs (dataset_id, created_at);
CREATE INDEX IF NOT EXISTS stakeout_runs_design_created_at_idx
  ON public.stakeout_runs (design_dataset_id, created_at);

-- ---------------------------------------------------------------------------
-- Row Level Security — mirror of the local matrix (D-187)
-- ---------------------------------------------------------------------------
-- Helpers (is_dataset_member / has_dataset_role /
-- dataset_project_id / project_is_archived /
-- dataset_is_archived) come from 0001.

ALTER TABLE public.stakeout_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS stakeout_runs_select_member ON public.stakeout_runs;
CREATE POLICY stakeout_runs_select_member ON public.stakeout_runs
  FOR SELECT USING (public.is_dataset_member(dataset_id));

-- Insert: admin/engineer (D-187), created_by = caller, and the
-- archived freeze on project + both datasets (D-191;
-- sync-lag consequence declared in the header).
DROP POLICY IF EXISTS stakeout_runs_insert_admin_engineer
  ON public.stakeout_runs;
CREATE POLICY stakeout_runs_insert_admin_engineer ON public.stakeout_runs
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND created_by = auth.uid()
    AND NOT public.project_is_archived(project_id)
    AND NOT public.dataset_is_archived(dataset_id)
    AND NOT public.dataset_is_archived(design_dataset_id)
  );

-- Update / delete: NO POLICY AT ALL (immutable run, D-185).

-- ---------------------------------------------------------------------------
-- Cross-row rules trigger (D-179/D-181/D-184 structural half)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_stakeout_run_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_design public.datasets%ROWTYPE;
  v_asbuilt public.datasets%ROWTYPE;
  v_review public.review_records%ROWTYPE;
BEGIN
  -- Timestamp sanity (PS-14 B1 pattern): floor + 48h future
  -- skew bound, identical to the app converter.
  IF NEW.created_at < timestamptz '2020-01-01 00:00:00+00'
      OR NEW.created_at > now() + interval '48 hours' THEN
    RAISE EXCEPTION
      'stakeout_runs created_at % is outside the declared sanity bounds',
      NEW.created_at;
  END IF;
  SELECT * INTO v_design
  FROM public.datasets d WHERE d.id = NEW.design_dataset_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stakeout_runs design dataset % does not exist',
      NEW.design_dataset_id;
  END IF;
  SELECT * INTO v_asbuilt
  FROM public.datasets d WHERE d.id = NEW.dataset_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stakeout_runs as-built dataset % does not exist',
      NEW.dataset_id;
  END IF;
  -- D-179: one design x one as-built, same project.
  IF v_design.type <> 'design' OR v_asbuilt.type <> 'as-built' THEN
    RAISE EXCEPTION
      'stakeout_runs compares one design dataset with one as-built dataset';
  END IF;
  IF v_design.project_id <> NEW.project_id
      OR v_asbuilt.project_id <> NEW.project_id THEN
    RAISE EXCEPTION
      'stakeout_runs datasets do not belong to the named project';
  END IF;
  -- Versions not from the future (currency is app-derived).
  IF NEW.design_dataset_version > v_design.version
      OR NEW.dataset_version > v_asbuilt.version THEN
    RAISE EXCEPTION
      'stakeout_runs bound version is ahead of a dataset version';
  END IF;
  -- D-181: both datasets declare the CRS the run records.
  IF (v_design.crs ->> 'id') IS NULL
      OR (v_asbuilt.crs ->> 'id') IS NULL
      OR (v_design.crs ->> 'id') <> NEW.crs
      OR (v_asbuilt.crs ->> 'id') <> NEW.crs THEN
    RAISE EXCEPTION
      'stakeout_runs CRS does not match both datasets declared CRS';
  END IF;
  -- D-184: an approved design mark names a real approval.
  IF NEW.design_approval ->> 'status' = 'approved' THEN
    SELECT * INTO v_review
    FROM public.review_records r
    WHERE r.id = (NEW.design_approval ->> 'recordId')::uuid;
    IF NOT FOUND
        OR v_review.transition <> 'approved'
        OR v_review.dataset_id <> NEW.design_dataset_id
        OR v_review.dataset_version <> NEW.design_dataset_version
        OR v_review.created_by::text
          <> NEW.design_approval ->> 'approvedBy'
        OR v_review.qa_verdict
          <> NEW.design_approval ->> 'qaVerdict'
        OR (extract(epoch FROM v_review.created_at) * 1000)::bigint
          <> (NEW.design_approval ->> 'approvedAt')::bigint THEN
      RAISE EXCEPTION
        'stakeout_runs design approval mark does not verify against the review records';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stakeout_runs_rules ON public.stakeout_runs;
CREATE TRIGGER trg_stakeout_runs_rules
  BEFORE INSERT ON public.stakeout_runs
  FOR EACH ROW EXECUTE FUNCTION public.enforce_stakeout_run_rules();

-- ---------------------------------------------------------------------------
-- CHECK widening for P-05 (D-188 report type, D-189 export
-- kind, D-190 QA check)
-- ---------------------------------------------------------------------------
-- Constraint names are the Postgres defaults from the inline
-- CHECKs in 0004/0006 (<table>_<column>_check), as widened by
-- 0005; DROP IF EXISTS keeps this re-runnable.

ALTER TABLE public.qa_issues
  DROP CONSTRAINT IF EXISTS qa_issues_check_id_check;
ALTER TABLE public.qa_issues
  ADD CONSTRAINT qa_issues_check_id_check
  CHECK (check_id IN (
    'coordinate-range', 'attribute-completeness', 'duplicate-proximity',
    'z-outlier', 'height-kind-mix', 'traverse-closure',
    'accuracy-verdict', 'unit-crs', 'observation-consistency',
    'leveling-closure', 'asbuilt-deviation'));

ALTER TABLE public.exports
  DROP CONSTRAINT IF EXISTS exports_kind_check;
ALTER TABLE public.exports
  ADD CONSTRAINT exports_kind_check
  CHECK (kind IN (
    'points', 'observations', 'traverse-runs', 'qa-runs', 'qa-issues',
    'leveling-runs', 'stakeout-runs'));

ALTER TABLE public.reports
  DROP CONSTRAINT IF EXISTS reports_report_type_check;
ALTER TABLE public.reports
  ADD CONSTRAINT reports_report_type_check
  CHECK (report_type IN (
    'coordinate-table', 'qa', 'traverse', 'leveling', 'stakeout'));

-- ---------------------------------------------------------------------------
-- Audit consistency: know stakeout_runs (0007 function, extended)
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
  v_review public.review_records%ROWTYPE;
  v_stakeout public.stakeout_runs%ROWTYPE;
BEGIN
  -- Review audit rows must correspond to a real decision
  -- record by the same actor (0007, unchanged).
  IF NEW.action IN ('review.submit', 'review.approve', 'review.reject') THEN
    IF NEW.table_name <> 'review_records' OR NEW.record_id IS NULL THEN
      RAISE EXCEPTION
        'audit_log review action must name its review_records row';
    END IF;
    SELECT * INTO v_review
    FROM public.review_records r WHERE r.id = NEW.record_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION
        'audit_log review action names a review record that does not exist';
    END IF;
    IF v_review.created_by <> NEW.actor THEN
      RAISE EXCEPTION
        'audit_log review actor does not match the decision record actor';
    END IF;
    IF (NEW.action = 'review.submit') <> (v_review.transition = 'submitted')
        OR (NEW.action = 'review.approve') <> (v_review.transition = 'approved')
        OR (NEW.action = 'review.reject') <> (v_review.transition = 'rejected') THEN
      RAISE EXCEPTION
        'audit_log review action does not match the decision transition';
    END IF;
  END IF;
  -- Stakeout audit rows must correspond to a real run by the
  -- same actor (PS-15): audit cannot be forged for a run that
  -- does not exist. Omission remains possible and is declared
  -- in the header.
  IF NEW.action = 'stakeout.save' THEN
    IF NEW.table_name <> 'stakeout_runs' OR NEW.record_id IS NULL THEN
      RAISE EXCEPTION
        'audit_log stakeout action must name its stakeout_runs row';
    END IF;
    SELECT * INTO v_stakeout
    FROM public.stakeout_runs r WHERE r.id = NEW.record_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION
        'audit_log stakeout action names a stakeout run that does not exist';
    END IF;
    IF v_stakeout.created_by <> NEW.actor THEN
      RAISE EXCEPTION
        'audit_log stakeout actor does not match the run actor';
    END IF;
  END IF;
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
        'reports', 'review_records', 'stakeout_runs') THEN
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
  ON public.stakeout_runs
  TO anon, authenticated;

-- Verification (run after applying, owner-present; expect
-- rowsecurity = true and 2 policies on stakeout_runs;
-- trg_stakeout_runs_rules present; widened CHECKs present):
--   SELECT tablename, rowsecurity FROM pg_tables
--   WHERE schemaname = 'public' AND tablename = 'stakeout_runs';
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public' AND tablename = 'stakeout_runs';
--   SELECT tgname FROM pg_trigger
--   WHERE tgrelid = 'public.stakeout_runs'::regclass
--     AND NOT tgisinternal;
--   SELECT conname FROM pg_constraint
--   WHERE conname IN ('qa_issues_check_id_check',
--     'exports_kind_check', 'reports_report_type_check');
-- ============================================================================
-- End of migration 0008 (draft — not applied).
-- ============================================================================
