-- ============================================================================
-- SURVEM cloud migration 0009 — surfaces (terrain / TIN)
-- ============================================================================
-- SURVEM-PS-16 P-03 (§4, decisions D-195–D-211, approved
-- 2026-12-15). DRAFT — NOT YET APPLIED. Applying it is an
-- owner-present step (P-08, D-113 pattern): Supabase dashboard
-- SQL editor, then the mini RLS matrix.
--
-- DEPLOYMENT ORDER (spec §10.4, PS-13 M1 pattern): apply THIS
-- migration BEFORE the PS-16 code goes live. If code ships
-- first, sync degrades gracefully rather than failing whole:
-- the missing surfaces table is detected on fetch, every
-- other entity still syncs, and surface intents are held by
-- name (pending, never cleared or rewritten) until 0009
-- lands. That degradation is a safety net, not the plan:
-- surfaces do not reach the cloud, and no other device can
-- see them, until this migration is applied. The CHECK
-- widenings below (qa_issues.check_id, exports.kind,
-- reports.report_type) are part of the same order: a QA issue
-- from the new surface-coverage check, a surface-triangles /
-- surface-contours export record, or a surface report
-- generated before 0009 lands will refuse cloud-side until
-- it does — the app holds those dependents by name too.
--
-- What this adds, mirroring the local model exactly:
-- * `surfaces` — SurfaceRecord (PS-16 §4). Column names are
--   the snake_case forms the converter emits
--   (lib/sync-convert-surface.ts). Points, triangles, excluded
--   list, parameters and summary are jsonb exactly as recorded
--   locally, transported, never reinterpreted. Contours are
--   NOT stored (D-201): they compute from the snapshot.
-- * Consistency CHECKs: dataset_version 1..1000000 (app
--   bound); crs non-empty
--   and never EPSG:4326 (D-198 — geographic triangulation is
--   refused locally and cloud-side); height_kind in the
--   declared set (D-197); points array 3..50000 (D-210 cap),
--   triangles array 1..100000, excluded array at most
--   200000 (declared poison bounds); parameters object with
--   exactly maxEdgeLengthM, JSON null or a positive JSON
--   number (D-200, jsonb_typeof-branched — review M4);
--   summary object.
-- * RLS mirroring the local matrix (D-205) and the
--   stakeout/reports precedents: SELECT any project member,
--   INSERT admin/engineer with created_by = auth.uid() and
--   the archived freeze (D-208: no new surface when the
--   project or dataset is archived), NO update policy, NO
--   delete policy (immutable surface, D-203; identical
--   re-push is confirmed without a rewrite by the engine,
--   PS-10 B4).
-- * A BEFORE INSERT trigger for the rules that need other
--   rows: timestamp sanity bounds (floor 2020-01-01, future
--   beyond 48h skew refused — PS-14 B1 pattern); the dataset
--   exists in the named project (any dataset type, D-195);
--   the bound version is not from the future; the dataset
--   declares exactly the projected CRS the surface records
--   (D-198 — judged against the dataset's current declared
--   CRS; CRS descriptors are frozen once points exist, 0001;
--   Egypt 1907 same-CRS is allowed, D-99 untouched).
-- * CHECK widening: `qa_issues.check_id` gains
--   `surface-coverage` (D-206), `exports.kind` gains
--   `surface-triangles` and `surface-contours` (D-207),
--   `reports.report_type` gains `surface` (D-207).
-- * Audit consistency function replaced to know `surfaces`,
--   and surface.save audit rows must correspond to a real
--   surface by the same actor. The audit action surface.save
--   needs no schema change: audit_log carries no action
--   CHECK (0001).
-- * GRANTs for the API roles (0002 lesson; RLS is the real gate).
--
-- ENFORCEMENT SPLIT (declared honestly, spec §10.4). The
-- database enforces at insert time: membership/role, actor =
-- auth.uid(), immutability, structural shape + declared size
-- bounds, timestamp sanity, dataset/project pairing, version
-- not from the future, declared projected CRS match,
-- archived freeze, and surface audit rows that must
-- correspond to a real surface by the same actor. These stay
-- APP-enforced / declared residuals, because the database
-- cannot judge them at insert time without refusing
-- legitimate sync-lagged history:
-- * Triangulation arithmetic and summary/exclusion
--   consistency inside the jsonb snapshot: the app converter
--   validates the full internal consistency in both
--   directions (lib/surface-validate.ts, incl. the Delaunay
--   self-integrity check); the database bounds the shape and
--   sizes only. A member with direct API access and a saving
--   role could insert a structurally valid surface whose
--   triangles the app would not have computed — the same
--   trust every table here carries; the converter refuses an
--   internally inconsistent row on pull, so it never reaches
--   another device's panel.
-- * Version CURRENCY (D-203): the dataset may legitimately
--   have moved past the bound version by the time the surface
--   syncs; staleness is derived by the app, the database only
--   refuses a version from the future.
-- * Archived-at-save-time (D-208): the RLS freeze judges
--   archived state at INSERT time, so a surface saved before
--   archiving but synced after is held until unarchive (the
--   leveling/stakeout precedent) — held by name, never lost.
-- * Audit OMISSION: a member with direct API access could
--   insert a surface without its audit row. Audit rows that
--   DO exist for surface.save must correspond to a real
--   surface by the same actor (trigger below), so audit
--   cannot be forged; omission is a declared residual.
--
-- Auth: anon key only, no service_role anywhere. Do NOT enable
-- FORCE ROW LEVEL SECURITY (0001 header). Re-runnable where
-- cheap, same pattern as 0004/0005/0006/0007/0008.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.surfaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  -- App bound SURFACE_MAX_DATASET_VERSION (parity, review M4).
  dataset_version integer NOT NULL
    CHECK (dataset_version >= 1 AND dataset_version <= 1000000),
  -- D-198: projected CRS only; EPSG:4326 refused cloud-side too.
  crs text NOT NULL CHECK (char_length(crs) > 0 AND crs <> 'EPSG:4326'),
  height_kind text NOT NULL
    CHECK (height_kind IN ('orthometric', 'ellipsoidal', 'unknown')),
  parameters jsonb NOT NULL,
  points jsonb NOT NULL,
  triangles jsonb NOT NULL,
  excluded jsonb NOT NULL,
  summary jsonb NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Parameters (D-200): object carrying exactly the declared
  -- key; maxEdgeLengthM JSON null or a positive JSON number.
  -- jsonb_typeof branching (review M4): an absent key yields
  -- SQL NULL from -> and previously PASSED the CHECK (NULL is
  -- not false), and ->> text matched a JSON string "5". Both
  -- are refused now; CASE guards the cast. Exactly-one-key is
  -- (parameters - 'maxEdgeLengthM') = '{}': a count(*) subquery
  -- over jsonb_object_keys is forbidden in CHECK (0A000, found
  -- live 2026-12-15); CASE keeps non-objects from erroring.
  CHECK (
    jsonb_typeof(parameters) = 'object'
    AND parameters ? 'maxEdgeLengthM'
    AND CASE
      WHEN jsonb_typeof(parameters) = 'object'
      THEN (parameters - 'maxEdgeLengthM') = '{}'::jsonb
      ELSE false
    END
    AND CASE jsonb_typeof(parameters -> 'maxEdgeLengthM')
      WHEN 'null' THEN true
      WHEN 'number' THEN
        (parameters ->> 'maxEdgeLengthM')::numeric > 0
      ELSE false
    END
  ),
  -- Snapshot bounds (D-210 cap; declared poison bounds).
  CHECK (
    jsonb_typeof(points) = 'array'
    AND jsonb_array_length(points) >= 3
    AND jsonb_array_length(points) <= 50000
  ),
  CHECK (
    jsonb_typeof(triangles) = 'array'
    AND jsonb_array_length(triangles) >= 1
    AND jsonb_array_length(triangles) <= 100000
  ),
  CHECK (
    jsonb_typeof(excluded) = 'array'
    AND jsonb_array_length(excluded) <= 200000
  ),
  CHECK (jsonb_typeof(summary) = 'object')
);

-- ---------------------------------------------------------------------------
-- Indexes — the local Dexie v14 index list
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS surfaces_project_id_idx
  ON public.surfaces (project_id);
CREATE INDEX IF NOT EXISTS surfaces_dataset_id_idx
  ON public.surfaces (dataset_id);
CREATE INDEX IF NOT EXISTS surfaces_created_at_idx
  ON public.surfaces (created_at);
CREATE INDEX IF NOT EXISTS surfaces_dataset_created_at_idx
  ON public.surfaces (dataset_id, created_at);

-- ---------------------------------------------------------------------------
-- Row Level Security — mirror of the local matrix (D-205)
-- ---------------------------------------------------------------------------
-- Helpers (is_dataset_member / has_dataset_role /
-- dataset_project_id / project_is_archived /
-- dataset_is_archived) come from 0001.

ALTER TABLE public.surfaces ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS surfaces_select_member ON public.surfaces;
CREATE POLICY surfaces_select_member ON public.surfaces
  FOR SELECT USING (public.is_dataset_member(dataset_id));

-- Insert: admin/engineer (D-205 — Field computes/queries but
-- cannot save), created_by = caller, and the archived freeze
-- on project + dataset (D-208; sync-lag consequence declared
-- in the header).
DROP POLICY IF EXISTS surfaces_insert_admin_engineer
  ON public.surfaces;
CREATE POLICY surfaces_insert_admin_engineer ON public.surfaces
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND created_by = auth.uid()
    AND NOT public.project_is_archived(project_id)
    AND NOT public.dataset_is_archived(dataset_id)
  );

-- Update / delete: NO POLICY AT ALL (immutable surface, D-203).

-- ---------------------------------------------------------------------------
-- Cross-row rules trigger (D-195/D-198 structural half)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_surface_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_dataset public.datasets%ROWTYPE;
BEGIN
  -- Timestamp sanity (PS-14 B1 pattern): floor + 48h future
  -- skew bound, identical to the app converter.
  IF NEW.created_at < timestamptz '2020-01-01 00:00:00+00'
      OR NEW.created_at > now() + interval '48 hours' THEN
    RAISE EXCEPTION
      'surfaces created_at % is outside the declared sanity bounds',
      NEW.created_at;
  END IF;
  SELECT * INTO v_dataset
  FROM public.datasets d WHERE d.id = NEW.dataset_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'surfaces dataset % does not exist',
      NEW.dataset_id;
  END IF;
  -- D-195: any dataset type may carry a surface; the dataset
  -- must belong to the named project.
  IF v_dataset.project_id <> NEW.project_id THEN
    RAISE EXCEPTION
      'surfaces dataset does not belong to the named project';
  END IF;
  -- Version not from the future (currency is app-derived).
  IF NEW.dataset_version > v_dataset.version THEN
    RAISE EXCEPTION
      'surfaces bound version is ahead of the dataset version';
  END IF;
  -- D-198: the dataset declares exactly the projected CRS
  -- the surface records (Egypt 1907 same-CRS allowed).
  IF (v_dataset.crs ->> 'id') IS NULL
      OR (v_dataset.crs ->> 'id') <> NEW.crs
      OR NEW.crs = 'EPSG:4326' THEN
    RAISE EXCEPTION
      'surfaces CRS does not match the dataset declared projected CRS';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_surfaces_rules ON public.surfaces;
CREATE TRIGGER trg_surfaces_rules
  BEFORE INSERT ON public.surfaces
  FOR EACH ROW EXECUTE FUNCTION public.enforce_surface_rules();

-- ---------------------------------------------------------------------------
-- CHECK widening (D-206 QA check, D-207 export kinds + report type)
-- ---------------------------------------------------------------------------
-- Constraint names are the Postgres defaults from the inline
-- CHECKs in 0004/0006 (<table>_<column>_check), as widened by
-- 0005/0008; DROP IF EXISTS keeps this re-runnable.

ALTER TABLE public.qa_issues
  DROP CONSTRAINT IF EXISTS qa_issues_check_id_check;
ALTER TABLE public.qa_issues
  ADD CONSTRAINT qa_issues_check_id_check
  CHECK (check_id IN (
    'coordinate-range', 'attribute-completeness', 'duplicate-proximity',
    'z-outlier', 'height-kind-mix', 'traverse-closure',
    'accuracy-verdict', 'unit-crs', 'observation-consistency',
    'leveling-closure', 'asbuilt-deviation', 'surface-coverage'));

ALTER TABLE public.exports
  DROP CONSTRAINT IF EXISTS exports_kind_check;
ALTER TABLE public.exports
  ADD CONSTRAINT exports_kind_check
  CHECK (kind IN (
    'points', 'observations', 'traverse-runs', 'qa-runs', 'qa-issues',
    'leveling-runs', 'stakeout-runs', 'surface-triangles',
    'surface-contours'));

ALTER TABLE public.reports
  DROP CONSTRAINT IF EXISTS reports_report_type_check;
ALTER TABLE public.reports
  ADD CONSTRAINT reports_report_type_check
  CHECK (report_type IN (
    'coordinate-table', 'qa', 'traverse', 'leveling', 'stakeout',
    'surface'));

-- ---------------------------------------------------------------------------
-- Audit consistency: know surfaces (0008 function, extended)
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
  v_surface public.surfaces%ROWTYPE;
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
  -- same actor (PS-15, unchanged).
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
  -- Surface audit rows must correspond to a real surface by
  -- the same actor (PS-16): audit cannot be forged for a
  -- surface that does not exist. Omission remains possible
  -- and is declared in the header.
  IF NEW.action = 'surface.save' THEN
    IF NEW.table_name <> 'surfaces' OR NEW.record_id IS NULL THEN
      RAISE EXCEPTION
        'audit_log surface action must name its surfaces row';
    END IF;
    SELECT * INTO v_surface
    FROM public.surfaces r WHERE r.id = NEW.record_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION
        'audit_log surface action names a surface that does not exist';
    END IF;
    IF v_surface.created_by <> NEW.actor THEN
      RAISE EXCEPTION
        'audit_log surface actor does not match the surface actor';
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
        'reports', 'review_records', 'stakeout_runs', 'surfaces') THEN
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
  ON public.surfaces
  TO anon, authenticated;

-- Verification (run after applying, owner-present; expect
-- rowsecurity = true and 2 policies on surfaces;
-- trg_surfaces_rules present; widened CHECKs present):
--   SELECT tablename, rowsecurity FROM pg_tables
--   WHERE schemaname = 'public' AND tablename = 'surfaces';
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public' AND tablename = 'surfaces';
--   SELECT tgname FROM pg_trigger
--   WHERE tgrelid = 'public.surfaces'::regclass
--     AND NOT tgisinternal;
--   SELECT conname FROM pg_constraint
--   WHERE conname IN ('qa_issues_check_id_check',
--     'exports_kind_check', 'reports_report_type_check');
-- ============================================================================
-- End of migration 0009 (draft — not applied).
-- ============================================================================
