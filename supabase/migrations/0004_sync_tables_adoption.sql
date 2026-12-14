-- ============================================================================
-- SURVEM cloud migration 0004 — sync tables + adjusted origin + adoption RPC
-- ============================================================================
-- SURVEM-PS-10 P-04 (§6.2, decisions D-107/D-113/D-115/D-121,
-- approved 2026-12-14). DRAFT — NOT YET APPLIED. Nothing in this
-- file has been run against the live Supabase project. Applying it
-- is an owner-present step (D-113): Supabase dashboard SQL editor,
-- then the extended checks in docs/CLOUD-RLS-TEST-PLAN.md §8.
-- Until then the app must not claim these tables exist, and a push
-- of an `adjusted` point or a run record is a named cloud refusal,
-- never a silent rewrite (PS-10 §8).
--
-- What this adds, mirroring the local model exactly (one table per
-- local model, same fields, same meaning — docs/AUTH-RLS-STRATEGY.md):
-- * `imports`, `traverses`, `qa_runs`, `qa_issues`, `exports` —
--   the post-PS-02 run records (PS-03/05/06/07) that had no cloud
--   home. Column names are the snake_case forms the PS-10 P-02
--   converters emit (lib/sync-convert-records.ts); epoch-ms <->
--   timestamptz conversion is the converters' job.
-- * `points.origin` CHECK widened to accept 'adjusted' (PS-05
--   D-45 traverse-adjusted points were refused cloud-side).
-- * RLS on every new table mirroring the local permission matrix
--   (lib/permissions.ts §6.3/§6.5 as extended by PS-10 D-121):
--   SELECT any project member (Field pull-only), writes
--   admin/engineer only, NO delete policy anywhere (archive-only /
--   append-only records, D-120). Audit read stays admin-only
--   (existing audit_log policy, O-3 settled by D-115); force-push
--   admin-only is enforced in the app matrix (forceSyncProject)
--   and audited — the cloud write policies below are the same
--   admin/engineer write gate a normal push uses.
-- * `adopt_project` RPC for local-user adoption (D-112): same-id
--   project creation + admin membership, O-1-safe, idempotent for
--   the already-adopted admin, named refusal on same-id collision.
-- * GRANTs for the API roles (the 0002 lesson: policies are
--   unreachable without privileges; RLS remains the real gate).
--
-- CHECK review (§6.2: review every existing CHECK against the
-- current local model before applying): projects.status,
-- datasets.type/status, memberships.role, points.height_kind/
-- status, observations.method/status all still match the local
-- closed enums exactly. The ONLY widening needed is
-- points.origin (+ 'adjusted'), done below.
--
-- Duplicate-0002 resolution (§6.2 note): the repo carried two
-- 0002 files with identical grant effect. `0002_grants.sql` is the
-- one recorded as applied live (docs/CLOUD-RLS-TEST-RESULTS.md),
-- so it stays as the canonical 0002 and the unapplied duplicate
-- draft `0002_cloud_grants.sql` is removed in the same change.
-- History is not rewritten: 0001/0002/0003 contents are untouched.
--
-- Auth: anon key only. There is NO service_role key anywhere in
-- this file or the app; it bypasses RLS and must never be used.
-- Do NOT enable FORCE ROW LEVEL SECURITY (breaks the SECURITY
-- DEFINER helpers from 0001 — see that file's header).
--
-- Re-runnable where cheap, same pattern as 0001: CREATE TABLE /
-- INDEX IF NOT EXISTS, DROP POLICY/TRIGGER IF EXISTS before CREATE,
-- CREATE OR REPLACE FUNCTION, idempotent GRANTs. IF NOT EXISTS
-- does not alter an existing table with a different definition —
-- a later schema change needs a NEW migration, never an edit here.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- points.origin: accept 'adjusted' (PS-05 D-45)
-- ---------------------------------------------------------------------------

ALTER TABLE public.points
  DROP CONSTRAINT IF EXISTS points_origin_check;
ALTER TABLE public.points
  ADD CONSTRAINT points_origin_check
  CHECK (origin IN ('manual', 'imported', 'derived', 'adjusted'));

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- ImportSession (PS-03 §4.1). File CONTENT is never stored (D-22);
-- file_name + file_hash are the source reference.
CREATE TABLE IF NOT EXISTS public.imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  file_name text NOT NULL CHECK (char_length(btrim(file_name)) > 0),
  file_hash text NOT NULL CHECK (char_length(file_hash) = 64),
  file_size_bytes bigint NOT NULL CHECK (file_size_bytes >= 0),
  format text NOT NULL CHECK (format IN ('csv', 'txt', 'xyz')),
  file_crs text NOT NULL,
  mapping jsonb NOT NULL,
  status text NOT NULL DEFAULT 'preview'
    CHECK (status IN ('preview', 'committed', 'failed', 'cancelled')),
  total_rows integer NOT NULL CHECK (total_rows >= 0),
  accepted_rows integer NOT NULL CHECK (accepted_rows >= 0),
  rejected_rows integer NOT NULL CHECK (rejected_rows >= 0),
  warning_rows integer NOT NULL CHECK (warning_rows >= 0),
  row_errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- TraverseRun (PS-05 §4.2). Legs/corrections/coordinates are jsonb
-- exactly as stored locally; the deterministic engine's numbers are
-- transported, never recomputed or reinterpreted cloud-side.
CREATE TABLE IF NOT EXISTS public.traverses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 64),
  type text NOT NULL CHECK (type IN ('closed', 'link')),
  start_point_code text NOT NULL,
  backsight_point_code text,
  start_azimuth double precision
    CHECK (start_azimuth IS NULL
           OR (start_azimuth < 'Infinity'::double precision
               AND start_azimuth > '-Infinity'::double precision)),
  closing_point_code text NOT NULL,
  closing_azimuth double precision
    CHECK (closing_azimuth IS NULL
           OR (closing_azimuth < 'Infinity'::double precision
               AND closing_azimuth > '-Infinity'::double precision)),
  closing_station_angle_deg double precision
    CHECK (closing_station_angle_deg IS NULL
           OR (closing_station_angle_deg < 'Infinity'::double precision
               AND closing_station_angle_deg > '-Infinity'::double precision)),
  legs jsonb NOT NULL,
  angular_misclosure double precision
    CHECK (angular_misclosure IS NULL
           OR (angular_misclosure < 'Infinity'::double precision
               AND angular_misclosure > '-Infinity'::double precision)),
  linear_misclosure_e double precision NOT NULL
    CHECK (linear_misclosure_e < 'Infinity'::double precision
           AND linear_misclosure_e > '-Infinity'::double precision),
  linear_misclosure_n double precision NOT NULL
    CHECK (linear_misclosure_n < 'Infinity'::double precision
           AND linear_misclosure_n > '-Infinity'::double precision),
  linear_misclosure double precision NOT NULL
    CHECK (linear_misclosure < 'Infinity'::double precision
           AND linear_misclosure > '-Infinity'::double precision),
  relative_precision double precision
    CHECK (relative_precision IS NULL OR relative_precision > 0),
  exceeds_tolerance boolean NOT NULL,
  corrections jsonb NOT NULL,
  adjusted_coordinates jsonb NOT NULL,
  unadjusted_coordinates jsonb NOT NULL,
  status text NOT NULL DEFAULT 'computed'
    CHECK (status IN ('computed', 'applied')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  dataset_version integer NOT NULL CHECK (dataset_version >= 1),
  crs text NOT NULL,
  units jsonb NOT NULL,
  adjustment_method text NOT NULL CHECK (adjustment_method IN ('compass')),
  computed_at timestamptz NOT NULL
);

-- QaRun (PS-06 §4.2). Immutable once saved (D-52/D-61): no update
-- policy below, so the record can never be edited cloud-side.
CREATE TABLE IF NOT EXISTS public.qa_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 64),
  dataset_version integer NOT NULL CHECK (dataset_version >= 1),
  crs text,
  units jsonb NOT NULL,
  parameters jsonb NOT NULL,
  examined jsonb NOT NULL,
  check_results jsonb NOT NULL,
  verdict text NOT NULL CHECK (verdict IN ('pass', 'pass-with-warnings', 'fail')),
  issue_counts jsonb NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  computed_at timestamptz NOT NULL
);

-- QaIssue (PS-06 §4.3). Content immutable; only status/resolution
-- fields move (D-59) — enforced by trigger below. resolved_by is
-- a uuid with no FK to auth.users (0001 convention); a pre-adoption
-- 'local-user' resolver cannot convert to uuid and is refused by
-- name at push until adoption rewrites identity (PS-10 P-06).
CREATE TABLE IF NOT EXISTS public.qa_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.qa_runs (id) ON DELETE RESTRICT,
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  check_id text NOT NULL CHECK (check_id IN (
    'coordinate-range', 'attribute-completeness', 'duplicate-proximity',
    'z-outlier', 'height-kind-mix', 'traverse-closure',
    'accuracy-verdict', 'unit-crs', 'observation-consistency')),
  severity text NOT NULL CHECK (severity IN ('error', 'warning', 'info')),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'acknowledged', 'resolved')),
  affected jsonb NOT NULL,
  measured jsonb NOT NULL,
  resolution_note text,
  resolved_by uuid,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ExportRecord (PS-07 §4.2). Proof a file with this hash was
-- generated; the file itself is never stored or synced (D-71).
-- Immutable: no update policy below.
CREATE TABLE IF NOT EXISTS public.exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  format text NOT NULL CHECK (format IN ('csv', 'txt', 'xyz', 'dxf', 'kml')),
  kind text NOT NULL CHECK (kind IN (
    'points', 'observations', 'traverse-runs', 'qa-runs', 'qa-issues')),
  parameters jsonb NOT NULL,
  dataset_version integer NOT NULL CHECK (dataset_version >= 1),
  crs text,
  file_name text NOT NULL CHECK (char_length(btrim(file_name)) > 0),
  file_hash text NOT NULL CHECK (char_length(file_hash) = 64),
  file_size_bytes bigint NOT NULL CHECK (file_size_bytes >= 0),
  record_count integer NOT NULL CHECK (record_count >= 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Indexes — the local Dexie index lists, plus name uniqueness
-- (traverse/QA run names are unique within their dataset locally,
-- case-insensitive on trimmed names — D-04 pattern; same btrim
-- caveat as 0001's dataset-name index).
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS imports_dataset_id_idx ON public.imports (dataset_id);
CREATE INDEX IF NOT EXISTS imports_status_idx ON public.imports (status);
CREATE INDEX IF NOT EXISTS imports_created_at_idx ON public.imports (created_at);
CREATE INDEX IF NOT EXISTS imports_dataset_created_at_idx
  ON public.imports (dataset_id, created_at);

CREATE INDEX IF NOT EXISTS traverses_dataset_id_idx ON public.traverses (dataset_id);
CREATE INDEX IF NOT EXISTS traverses_status_idx ON public.traverses (status);
CREATE INDEX IF NOT EXISTS traverses_created_at_idx ON public.traverses (created_at);
CREATE INDEX IF NOT EXISTS traverses_dataset_created_at_idx
  ON public.traverses (dataset_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS traverses_dataset_name_unique
  ON public.traverses (dataset_id, lower(btrim(name)));

CREATE INDEX IF NOT EXISTS qa_runs_dataset_id_idx ON public.qa_runs (dataset_id);
CREATE INDEX IF NOT EXISTS qa_runs_created_at_idx ON public.qa_runs (created_at);
CREATE INDEX IF NOT EXISTS qa_runs_dataset_created_at_idx
  ON public.qa_runs (dataset_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS qa_runs_dataset_name_unique
  ON public.qa_runs (dataset_id, lower(btrim(name)));

CREATE INDEX IF NOT EXISTS qa_issues_run_id_idx ON public.qa_issues (run_id);
CREATE INDEX IF NOT EXISTS qa_issues_dataset_id_idx ON public.qa_issues (dataset_id);
CREATE INDEX IF NOT EXISTS qa_issues_run_severity_idx
  ON public.qa_issues (run_id, severity);
CREATE INDEX IF NOT EXISTS qa_issues_dataset_status_idx
  ON public.qa_issues (dataset_id, status);

CREATE INDEX IF NOT EXISTS exports_dataset_id_idx ON public.exports (dataset_id);
CREATE INDEX IF NOT EXISTS exports_created_at_idx ON public.exports (created_at);
CREATE INDEX IF NOT EXISTS exports_dataset_created_at_idx
  ON public.exports (dataset_id, created_at);

-- ---------------------------------------------------------------------------
-- Row Level Security — mirror of the local matrix (D-121)
-- ---------------------------------------------------------------------------
-- Helpers (is_dataset_member / has_dataset_role / dataset_project_id
-- / project_is_archived / dataset_is_archived) come from 0001.
-- Freeze rule mirrors local writes: import/traverse/QA writes are
-- frozen by an archived project (F-03) or dataset (F-08) — the
-- same conditions the 0001 points/observations policies carry.
-- EXPORTS ARE THE DECLARED EXCEPTION: generating an export from an
-- archived dataset/project is allowed locally as an audit trace
-- (D-71), so the exports INSERT policy carries no archived freeze;
-- freezing it would make a legitimately generated record
-- unsyncable. Role gate still applies (admin/engineer, D-72).

ALTER TABLE public.imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.traverses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qa_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qa_issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exports ENABLE ROW LEVEL SECURITY;

-- --- imports ----------------------------------------------------------------
DROP POLICY IF EXISTS imports_select_member ON public.imports;
CREATE POLICY imports_select_member ON public.imports
  FOR SELECT USING (public.is_dataset_member(dataset_id));

DROP POLICY IF EXISTS imports_insert_admin_engineer ON public.imports;
CREATE POLICY imports_insert_admin_engineer ON public.imports
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(public.dataset_project_id(dataset_id))
    AND NOT public.dataset_is_archived(dataset_id)
    AND created_by = auth.uid()
  );

-- Update = session lifecycle (preview -> committed/failed/cancelled).
-- The trigger below pins every other field and final-state rules.
DROP POLICY IF EXISTS imports_update_admin_engineer ON public.imports;
CREATE POLICY imports_update_admin_engineer ON public.imports
  FOR UPDATE
  USING (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(public.dataset_project_id(dataset_id))
    AND NOT public.dataset_is_archived(dataset_id)
  )
  WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(public.dataset_project_id(dataset_id))
    AND NOT public.dataset_is_archived(dataset_id)
  );

-- Delete: NO POLICY (proof records are never deleted, D-120).

-- --- traverses ----------------------------------------------------------------
DROP POLICY IF EXISTS traverses_select_member ON public.traverses;
CREATE POLICY traverses_select_member ON public.traverses
  FOR SELECT USING (public.is_dataset_member(dataset_id));

DROP POLICY IF EXISTS traverses_insert_admin_engineer ON public.traverses;
CREATE POLICY traverses_insert_admin_engineer ON public.traverses
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(public.dataset_project_id(dataset_id))
    AND NOT public.dataset_is_archived(dataset_id)
    AND created_by = auth.uid()
  );

-- Update = apply transition (computed -> applied) only; the
-- trigger below pins the computed content.
DROP POLICY IF EXISTS traverses_update_admin_engineer ON public.traverses;
CREATE POLICY traverses_update_admin_engineer ON public.traverses
  FOR UPDATE
  USING (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(public.dataset_project_id(dataset_id))
    AND NOT public.dataset_is_archived(dataset_id)
  )
  WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(public.dataset_project_id(dataset_id))
    AND NOT public.dataset_is_archived(dataset_id)
  );

-- Delete: NO POLICY.

-- --- qa_runs ------------------------------------------------------------------
DROP POLICY IF EXISTS qa_runs_select_member ON public.qa_runs;
CREATE POLICY qa_runs_select_member ON public.qa_runs
  FOR SELECT USING (public.is_dataset_member(dataset_id));

DROP POLICY IF EXISTS qa_runs_insert_admin_engineer ON public.qa_runs;
CREATE POLICY qa_runs_insert_admin_engineer ON public.qa_runs
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(public.dataset_project_id(dataset_id))
    AND NOT public.dataset_is_archived(dataset_id)
    AND created_by = auth.uid()
  );

-- Update / delete: NO POLICY AT ALL. A saved QA run is an immutable
-- verdict record (D-52); a wrong verdict is corrected by a new run.

-- --- qa_issues ------------------------------------------------------------------
DROP POLICY IF EXISTS qa_issues_select_member ON public.qa_issues;
CREATE POLICY qa_issues_select_member ON public.qa_issues
  FOR SELECT USING (public.is_dataset_member(dataset_id));

DROP POLICY IF EXISTS qa_issues_insert_admin_engineer ON public.qa_issues;
CREATE POLICY qa_issues_insert_admin_engineer ON public.qa_issues
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(public.dataset_project_id(dataset_id))
    AND NOT public.dataset_is_archived(dataset_id)
  );

-- Update = resolution lifecycle (D-59); content pinned by trigger.
DROP POLICY IF EXISTS qa_issues_update_admin_engineer ON public.qa_issues;
CREATE POLICY qa_issues_update_admin_engineer ON public.qa_issues
  FOR UPDATE
  USING (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(public.dataset_project_id(dataset_id))
    AND NOT public.dataset_is_archived(dataset_id)
  )
  WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(public.dataset_project_id(dataset_id))
    AND NOT public.dataset_is_archived(dataset_id)
  );

-- Delete: NO POLICY.

-- --- exports ------------------------------------------------------------------
DROP POLICY IF EXISTS exports_select_member ON public.exports;
CREATE POLICY exports_select_member ON public.exports
  FOR SELECT USING (public.is_dataset_member(dataset_id));

-- Insert: admin/engineer (D-72), created_by = caller, and NO
-- archived freeze (D-71 exception declared in the section header).
DROP POLICY IF EXISTS exports_insert_admin_engineer ON public.exports;
CREATE POLICY exports_insert_admin_engineer ON public.exports
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND created_by = auth.uid()
  );

-- Update / delete: NO POLICY AT ALL (immutable proof record, D-71).

-- ---------------------------------------------------------------------------
-- Triggers — rules a policy cannot express (old row vs new row)
-- ---------------------------------------------------------------------------
-- Idempotent re-push note (D-109, corrected by PS-10 review
-- B4): an unchanged record must NOT arrive as an update at
-- all. qa_runs / exports / audit_log have no UPDATE policy and
-- archived rows refuse no-op updates, so the engine confirms
-- an identical cloud row WITHOUT a rewrite (timestamp
-- comparison by instant — PostgREST returns +00:00 spelling).
-- The triggers below judge real transitions/content changes;
-- same-status identical updates are not a supported path.

DROP TRIGGER IF EXISTS trg_imports_updated_at ON public.imports;
CREATE TRIGGER trg_imports_updated_at
  BEFORE UPDATE ON public.imports
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_traverses_updated_at ON public.traverses;
CREATE TRIGGER trg_traverses_updated_at
  BEFORE UPDATE ON public.traverses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Imports: only status (and updated_at) may move, and only out of
-- 'preview'. Committed/failed/cancelled sessions are final (§4.8):
-- a committed proof record can never be rewritten.
CREATE OR REPLACE FUNCTION public.enforce_import_update_rules()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (OLD.dataset_id, OLD.file_name, OLD.file_hash, OLD.file_size_bytes,
      OLD.format, OLD.file_crs, OLD.mapping, OLD.total_rows,
      OLD.accepted_rows, OLD.rejected_rows, OLD.warning_rows,
      OLD.row_errors, OLD.created_by, OLD.created_at)
     IS DISTINCT FROM
     (NEW.dataset_id, NEW.file_name, NEW.file_hash, NEW.file_size_bytes,
      NEW.format, NEW.file_crs, NEW.mapping, NEW.total_rows,
      NEW.accepted_rows, NEW.rejected_rows, NEW.warning_rows,
      NEW.row_errors, NEW.created_by, NEW.created_at)
  THEN
    RAISE EXCEPTION 'import session %: only status may change (proof record)', OLD.id;
  END IF;
  IF OLD.status <> 'preview' AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'import session % is % — final, cannot become %',
      OLD.id, OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_imports_update_rules ON public.imports;
CREATE TRIGGER trg_imports_update_rules
  BEFORE UPDATE ON public.imports
  FOR EACH ROW EXECUTE FUNCTION public.enforce_import_update_rules();

-- Traverses: computed content is immutable; status moves
-- computed -> applied once and never back (D-44/D-47).
CREATE OR REPLACE FUNCTION public.enforce_traverse_update_rules()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (OLD.dataset_id, OLD.name, OLD.type, OLD.start_point_code,
      OLD.backsight_point_code, OLD.start_azimuth, OLD.closing_point_code,
      OLD.closing_azimuth, OLD.closing_station_angle_deg, OLD.legs,
      OLD.angular_misclosure, OLD.linear_misclosure_e,
      OLD.linear_misclosure_n, OLD.linear_misclosure,
      OLD.relative_precision, OLD.exceeds_tolerance, OLD.corrections,
      OLD.adjusted_coordinates, OLD.unadjusted_coordinates,
      OLD.created_by, OLD.created_at, OLD.dataset_version, OLD.crs,
      OLD.units, OLD.adjustment_method, OLD.computed_at)
     IS DISTINCT FROM
     (NEW.dataset_id, NEW.name, NEW.type, NEW.start_point_code,
      NEW.backsight_point_code, NEW.start_azimuth, NEW.closing_point_code,
      NEW.closing_azimuth, NEW.closing_station_angle_deg, NEW.legs,
      NEW.angular_misclosure, NEW.linear_misclosure_e,
      NEW.linear_misclosure_n, NEW.linear_misclosure,
      NEW.relative_precision, NEW.exceeds_tolerance, NEW.corrections,
      NEW.adjusted_coordinates, NEW.unadjusted_coordinates,
      NEW.created_by, NEW.created_at, NEW.dataset_version, NEW.crs,
      NEW.units, NEW.adjustment_method, NEW.computed_at)
  THEN
    RAISE EXCEPTION 'traverse run %: computed content is immutable; only status may change', OLD.id;
  END IF;
  IF OLD.status = 'applied' AND NEW.status <> 'applied' THEN
    RAISE EXCEPTION 'traverse run % is already applied', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_traverses_update_rules ON public.traverses;
CREATE TRIGGER trg_traverses_update_rules
  BEFORE UPDATE ON public.traverses
  FOR EACH ROW EXECUTE FUNCTION public.enforce_traverse_update_rules();

-- QA issues: content immutable (D-59); status + resolution fields
-- are the only movable parts. Any lifecycle transition the local
-- layer allows (open/acknowledged/resolved, never same-status as
-- an operation) is allowed here; identical re-push passes.
CREATE OR REPLACE FUNCTION public.enforce_qa_issue_update_rules()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (OLD.run_id, OLD.dataset_id, OLD.check_id, OLD.severity,
      OLD.affected, OLD.measured, OLD.created_at)
     IS DISTINCT FROM
     (NEW.run_id, NEW.dataset_id, NEW.check_id, NEW.severity,
      NEW.affected, NEW.measured, NEW.created_at)
  THEN
    RAISE EXCEPTION 'qa issue %: content is immutable (D-59); only status/resolution may change', OLD.id;
  END IF;
  -- M5: whoever resolves/acknowledges is who resolved_by
  -- names — a resolver cannot be forged for another user.
  IF NEW.resolved_by IS DISTINCT FROM OLD.resolved_by
     AND NEW.resolved_by IS NOT NULL
     AND NEW.resolved_by <> auth.uid()
  THEN
    RAISE EXCEPTION 'qa issue %: resolved_by must equal the acting user', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_qa_issues_update_rules ON public.qa_issues;
CREATE TRIGGER trg_qa_issues_update_rules
  BEFORE UPDATE ON public.qa_issues
  FOR EACH ROW EXECUTE FUNCTION public.enforce_qa_issue_update_rules();

-- ---------------------------------------------------------------------------
-- Audit trust + cross-project consistency (PS-10 review M5)
-- ---------------------------------------------------------------------------
-- audit_log insert was "any authenticated user, actor =
-- auth.uid()" (0001): a non-member could write attributable
-- rows naming any project. Tightened to the matrix: project
-- admin/engineer members only (Field is pull-only D-121 and
-- its sync.pull audit row is declared local-only, M4), actor
-- still forced to auth.uid(), project_id required.

DROP POLICY IF EXISTS audit_log_insert_authenticated ON public.audit_log;
DROP POLICY IF EXISTS audit_log_insert_member_admin_engineer ON public.audit_log;
CREATE POLICY audit_log_insert_member_admin_engineer ON public.audit_log
  FOR INSERT WITH CHECK (
    actor = auth.uid()
    AND project_id IS NOT NULL
    AND public.has_project_role(project_id, ARRAY['admin', 'engineer'])
  );

-- A QA issue's run must belong to the issue's dataset.
CREATE OR REPLACE FUNCTION public.enforce_qa_issue_consistency()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_run_dataset uuid;
BEGIN
  SELECT r.dataset_id INTO v_run_dataset
  FROM public.qa_runs r WHERE r.id = NEW.run_id;
  IF v_run_dataset IS NOT NULL AND v_run_dataset <> NEW.dataset_id THEN
    RAISE EXCEPTION 'qa issue %: run % belongs to dataset %, not %',
      NEW.id, NEW.run_id, v_run_dataset, NEW.dataset_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_qa_issues_consistency ON public.qa_issues;
CREATE TRIGGER trg_qa_issues_consistency
  BEFORE INSERT OR UPDATE ON public.qa_issues
  FOR EACH ROW EXECUTE FUNCTION public.enforce_qa_issue_consistency();

-- An observation's point must belong to the observation's dataset.
CREATE OR REPLACE FUNCTION public.enforce_observation_consistency()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_point_dataset uuid;
BEGIN
  IF NEW.point_id IS NOT NULL THEN
    SELECT p.dataset_id INTO v_point_dataset
    FROM public.points p WHERE p.id = NEW.point_id;
    IF v_point_dataset IS NOT NULL AND v_point_dataset <> NEW.dataset_id THEN
      RAISE EXCEPTION 'observation %: point % belongs to dataset %, not %',
        NEW.id, NEW.point_id, v_point_dataset, NEW.dataset_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_observations_consistency ON public.observations;
CREATE TRIGGER trg_observations_consistency
  BEFORE INSERT OR UPDATE ON public.observations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_observation_consistency();

-- An audit row's project must be the project its record (and
-- its details.datasetId, when present) actually belongs to.
-- A record that no longer exists (e.g. a removed membership)
-- cannot be checked and is allowed; a record that exists in
-- another project is refused.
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
        'traverses', 'qa_runs', 'qa_issues', 'exports') THEN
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

DROP TRIGGER IF EXISTS trg_audit_log_consistency ON public.audit_log;
CREATE TRIGGER trg_audit_log_consistency
  BEFORE INSERT ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION public.enforce_audit_consistency();

-- ---------------------------------------------------------------------------
-- Adoption RPC (D-112) — same-id project creation + admin membership
-- ---------------------------------------------------------------------------
-- The cloud half of adopting a pre-account local project (§5.3):
-- the project is created with the SAME id it has locally (D-111,
-- no renumbering) and the adopter becomes its admin, in one
-- transaction — the create_project (0003) pattern, with three
-- adoption differences:
-- * p_id is REQUIRED (adoption is about a known local id);
-- * idempotent retry: if the project already exists AND the caller
--   is already its admin, the existing row is returned (a crashed
--   adoption can be retried safely, D-109 spirit);
-- * same-id collision with anyone else's project is a NAMED
--   refusal (§5.8) — never a silent takeover, never a merge.
-- O-1-safe: the same bootstrap rule as create_project applies to
-- a NEW adoption (no memberships at all, or admin somewhere).
-- created_by and the membership role are forced, never parameters.
-- p_status carries the local project's status; the push engine
-- (P-05) decides creation order against the archived freeze.

CREATE OR REPLACE FUNCTION public.adopt_project(
  p_id uuid,
  p_name text,
  p_description text DEFAULT NULL,
  p_status text DEFAULT 'active'
)
RETURNS public.projects
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_project public.projects;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'must be signed in to adopt a project';
  END IF;
  IF p_id IS NULL THEN
    RAISE EXCEPTION 'adoption requires the local project id (p_id)';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('active', 'archived') THEN
    RAISE EXCEPTION 'project status must be active or archived';
  END IF;

  SELECT * INTO v_project FROM public.projects p WHERE p.id = p_id;
  IF FOUND THEN
    IF EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.project_id = p_id
        AND m.user_id = auth.uid()
        AND m.role = 'admin'
    ) THEN
      -- Existing-admin retry is idempotent ONLY for the same
      -- name/status; a mismatch is declared, never absorbed.
      IF v_project.name <> p_name OR v_project.status <> p_status THEN
        RAISE EXCEPTION 'project % already adopted with different name/status — resolve the mismatch explicitly (PS-10 §5.8)', p_id;
      END IF;
      RETURN v_project; -- idempotent adoption retry
    END IF;
    RAISE EXCEPTION 'project % already exists in the cloud under another owner — adoption refused, resolve the collision explicitly (PS-10 §5.8)', p_id;
  END IF;

  IF NOT (
    NOT EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.user_id = auth.uid()
    )
    OR public.is_admin_anywhere()
  ) THEN
    RAISE EXCEPTION 'only a user with no memberships, or an admin somewhere, may adopt a project (bootstrap rule O-1)';
  END IF;

  BEGIN
    INSERT INTO public.projects (id, name, description, status, created_by)
    VALUES (p_id, p_name, p_description, p_status, auth.uid())
    RETURNING * INTO v_project;
    INSERT INTO public.memberships (project_id, user_id, role)
    VALUES (p_id, auth.uid(), 'admin');
  EXCEPTION WHEN unique_violation THEN
    -- Concurrent adoption race: the winner's row is now
    -- visible. Same outcome as the pre-check above — return
    -- for the already-admin caller, named refusal otherwise.
    SELECT * INTO v_project FROM public.projects p WHERE p.id = p_id;
    IF FOUND AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.project_id = p_id
        AND m.user_id = auth.uid()
        AND m.role = 'admin'
    ) THEN
      IF v_project.name <> p_name OR v_project.status <> p_status THEN
        RAISE EXCEPTION 'project % already adopted with different name/status — resolve the mismatch explicitly (PS-10 §5.8)', p_id;
      END IF;
      RETURN v_project;
    END IF;
    RAISE EXCEPTION 'project % already exists in the cloud under another owner — adoption refused, resolve the collision explicitly (PS-10 §5.8)', p_id;
  END;
  RETURN v_project;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.adopt_project(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.adopt_project(uuid, text, text, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Grants (0002 pattern: reachable tables, RLS is the gate)
-- ---------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.imports,
     public.traverses,
     public.qa_runs,
     public.qa_issues,
     public.exports
  TO anon, authenticated;

-- SECURITY DEFINER helpers: anon/PUBLIC execute revoked
-- (minor). Authenticated keeps execute — RLS policies call
-- these helpers as the querying role. Anon table reads now
-- fail permission-denied instead of returning empty; the app
-- never reads as anon (signed-out sync is unavailable, D-118).
REVOKE EXECUTE ON FUNCTION public.is_project_member(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.project_role(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.has_project_role(uuid, text[]) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_admin_anywhere() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.project_is_archived(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.dataset_project_id(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.dataset_is_archived(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_dataset_member(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.has_dataset_role(uuid, text[]) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.enforce_dataset_crs_freeze() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.enforce_point_crs() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.enforce_membership_rules() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.enforce_qa_issue_consistency() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.enforce_observation_consistency() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.enforce_audit_consistency() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_project_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.project_role(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_project_role(uuid, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin_anywhere() TO authenticated;
GRANT EXECUTE ON FUNCTION public.project_is_archived(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dataset_project_id(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dataset_is_archived(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_dataset_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_dataset_role(uuid, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_dataset_crs_freeze() TO authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_point_crs() TO authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_membership_rules() TO authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_qa_issue_consistency() TO authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_observation_consistency() TO authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_audit_consistency() TO authenticated;

-- Verification (run after applying, owner-present; expect
-- rowsecurity = true on all five, and policy counts imports 3,
-- traverses 3, qa_runs 2, qa_issues 3, exports 2 — 13 new, 31 total):
--   SELECT tablename, rowsecurity FROM pg_tables
--   WHERE schemaname = 'public'
--     AND tablename IN ('imports','traverses','qa_runs','qa_issues','exports');
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public' ORDER BY tablename, policyname;
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conname = 'points_origin_check';
-- Live proof comes from docs/CLOUD-RLS-TEST-PLAN.md §8.
-- ============================================================================
-- End of migration 0004 (draft — not applied).
-- ============================================================================
