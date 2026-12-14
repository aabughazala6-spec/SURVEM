-- ============================================================================
-- SURVEM cloud migration 0005 — leveling runs + QA/export CHECK widening
-- ============================================================================
-- SURVEM-PS-12 P-03 (§6.2, decisions D-137–D-150, approved
-- 2026-12-14). DRAFT — NOT YET APPLIED. Applying it is an
-- owner-present step (D-113 pattern): Supabase dashboard SQL
-- editor, then the extended RLS matrix. Until then a push of a
-- leveling run is a named cloud refusal (table does not exist),
-- never a silent rewrite (§6.2).
--
-- What this adds, mirroring the local model exactly:
-- * `leveling_runs` — LevelingRun (PS-12 §4.2). Column names are
--   the snake_case forms the converter emits
--   (lib/sync-convert-leveling.ts); setups/corrections/elevations
--   are jsonb exactly as stored locally, transported, never
--   recomputed cloud-side. `crs` and `total_distance_m` are
--   nullable (FR-07: compute/save need no CRS; D-138: distances
--   may be absent).
-- * RLS mirroring the local matrix (D-146): SELECT any project
--   member, INSERT/UPDATE admin/engineer + archived freeze +
--   created_by = auth.uid() on insert, NO delete policy.
-- * Immutability trigger: computed content pinned; status moves
--   computed -> applied once and never back (D-144).
-- * `qa_issues.check_id` CHECK widened for the PS-12 QA check
--   `leveling-closure` (D-147, lands in P-05) and
--   `exports.kind` CHECK widened for `leveling-runs` (D-148,
--   P-05) — widened here so the cloud accepts them the day the
--   app emits them, in the same owner-present application.
-- * Audit consistency function replaced to know `leveling_runs`
--   (audit rows naming a leveling run are checked against their
--   project like every other dataset-scoped record).
-- * GRANTs for the API roles (0002 lesson; RLS is the real gate).
-- * P-07 M2 consistency CHECKs (added before first live
--   application): jsonb payload shapes via an immutable
--   validator function, finite bounds (Infinity/NaN refused —
--   note Postgres treats NaN as greater than every number, so
--   `> 0` alone admits it), distribution/total-distance and
--   misclosure/tolerance/exceeds agreement, closed-loop tie.
--   The app converter additionally recomputes bit-identically
--   in both directions; these CHECKs are the cloud-side floor
--   for any writer that bypasses the app.
--
-- Auth: anon key only, no service_role anywhere. Do NOT enable
-- FORCE ROW LEVEL SECURITY (0001 header). Re-runnable where
-- cheap, same pattern as 0004.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.leveling_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 64),
  type text NOT NULL CHECK (type IN ('link', 'closed')),
  start_code text NOT NULL,
  start_elevation_m double precision NOT NULL
    CHECK (start_elevation_m < 'Infinity'::double precision
           AND start_elevation_m > '-Infinity'::double precision),
  closing_code text NOT NULL,
  closing_elevation_m double precision NOT NULL
    CHECK (closing_elevation_m < 'Infinity'::double precision
           AND closing_elevation_m > '-Infinity'::double precision),
  height_kind text NOT NULL
    CHECK (height_kind IN ('orthometric', 'ellipsoidal', 'unknown')),
  setups jsonb NOT NULL,
  misclosure_m double precision NOT NULL
    CHECK (misclosure_m < 'Infinity'::double precision
           AND misclosure_m > '-Infinity'::double precision),
  total_distance_m double precision
    CHECK (total_distance_m IS NULL OR total_distance_m > 0),
  distribution_method text NOT NULL
    CHECK (distribution_method IN ('distance', 'equal')),
  tolerance_m double precision NOT NULL CHECK (tolerance_m > 0),
  exceeds_tolerance boolean NOT NULL,
  corrections jsonb NOT NULL,
  adjusted_elevations jsonb NOT NULL,
  unadjusted_elevations jsonb NOT NULL,
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'computed'
    CHECK (status IN ('computed', 'applied')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  dataset_version integer NOT NULL CHECK (dataset_version >= 1),
  crs text,
  units jsonb NOT NULL,
  computed_at timestamptz NOT NULL
);

-- Indexes — the local Dexie v10 list, plus name uniqueness
-- (run names unique within their dataset locally, case-insensitive
-- on trimmed names — D-04 pattern, same btrim caveat as 0001).
CREATE INDEX IF NOT EXISTS leveling_runs_dataset_id_idx
  ON public.leveling_runs (dataset_id);
CREATE INDEX IF NOT EXISTS leveling_runs_status_idx
  ON public.leveling_runs (status);
CREATE INDEX IF NOT EXISTS leveling_runs_created_at_idx
  ON public.leveling_runs (created_at);
CREATE INDEX IF NOT EXISTS leveling_runs_dataset_created_at_idx
  ON public.leveling_runs (dataset_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS leveling_runs_dataset_name_unique
  ON public.leveling_runs (dataset_id, lower(btrim(name)));

-- ---------------------------------------------------------------------------
-- Consistency CHECKs (P-07 M2) — named constraints, re-runnable
-- ---------------------------------------------------------------------------
-- The jsonb validator mirrors the converter's payload rules:
-- arrays of objects with only the declared keys, non-blank
-- codes of at most 64 chars, numeric readings/elevations
-- within the pure layer's declared bounds, station-list
-- lengths tied to the setups (1 + setups + intermediates,
-- at most 10,000 stations), warnings an array of strings,
-- units exactly {"distance":"metres"}. jsonb numbers are
-- finite by construction (JSON has no Infinity/NaN literal);
-- the scalar double columns get explicit finite CHECKs below.

CREATE OR REPLACE FUNCTION public.leveling_payloads_valid(
  p_setups jsonb,
  p_corrections jsonb,
  p_adjusted jsonb,
  p_unadjusted jsonb,
  p_warnings jsonb,
  p_units jsonb
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  e jsonb;
  i jsonb;
  v_stations integer;
BEGIN
  IF jsonb_typeof(p_setups) IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_corrections) IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_adjusted) IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_unadjusted) IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_warnings) IS DISTINCT FROM 'array'
     OR p_units IS DISTINCT FROM '{"distance":"metres"}'::jsonb THEN
    RETURN false;
  END IF;
  IF jsonb_array_length(p_setups) < 1
     OR jsonb_array_length(p_setups) > 1000
     OR jsonb_array_length(p_corrections)
        <> jsonb_array_length(p_adjusted)
     OR jsonb_array_length(p_corrections)
        <> jsonb_array_length(p_unadjusted)
     OR jsonb_array_length(p_corrections) < 2
     OR jsonb_array_length(p_corrections) > 10000 THEN
    RETURN false;
  END IF;
  v_stations := 1 + jsonb_array_length(p_setups);
  FOR e IN SELECT value FROM jsonb_array_elements(p_setups) LOOP
    IF jsonb_typeof(e) IS DISTINCT FROM 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(e) AS k
                  WHERE k NOT IN ('fromCode', 'toCode', 'backsightM',
                    'foresightM', 'distanceM', 'intermediates',
                    'observationId'))
       OR jsonb_typeof(e -> 'fromCode') IS DISTINCT FROM 'string'
       OR char_length(btrim(e ->> 'fromCode')) NOT BETWEEN 1 AND 64
       OR jsonb_typeof(e -> 'toCode') IS DISTINCT FROM 'string'
       OR char_length(btrim(e ->> 'toCode')) NOT BETWEEN 1 AND 64
       OR jsonb_typeof(e -> 'backsightM') IS DISTINCT FROM 'number'
       OR abs((e ->> 'backsightM')::numeric) > 1000000
       OR jsonb_typeof(e -> 'foresightM') IS DISTINCT FROM 'number'
       OR abs((e ->> 'foresightM')::numeric) > 1000000
       OR jsonb_typeof(e -> 'intermediates') IS DISTINCT FROM 'array'
       OR (e ? 'distanceM' AND e -> 'distanceM' <> 'null'::jsonb
           AND (jsonb_typeof(e -> 'distanceM') IS DISTINCT FROM 'number'
                OR (e ->> 'distanceM')::numeric <= 0
                OR (e ->> 'distanceM')::numeric > 1000000))
       OR (e ? 'observationId' AND e -> 'observationId' <> 'null'::jsonb
           AND (jsonb_typeof(e -> 'observationId')
                  IS DISTINCT FROM 'string'
                OR char_length(btrim(e ->> 'observationId')) < 1)) THEN
      RETURN false;
    END IF;
    v_stations := v_stations + jsonb_array_length(e -> 'intermediates');
    FOR i IN SELECT value FROM jsonb_array_elements(e -> 'intermediates')
    LOOP
      IF jsonb_typeof(i) IS DISTINCT FROM 'object'
         OR EXISTS (SELECT 1 FROM jsonb_object_keys(i) AS k
                    WHERE k NOT IN ('code', 'readingM'))
         OR jsonb_typeof(i -> 'code') IS DISTINCT FROM 'string'
         OR char_length(btrim(i ->> 'code')) NOT BETWEEN 1 AND 64
         OR jsonb_typeof(i -> 'readingM') IS DISTINCT FROM 'number'
         OR abs((i ->> 'readingM')::numeric) > 1000000 THEN
        RETURN false;
      END IF;
    END LOOP;
  END LOOP;
  IF v_stations > 10000
     OR v_stations <> jsonb_array_length(p_corrections) THEN
    RETURN false;
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_corrections) LOOP
    IF jsonb_typeof(e) IS DISTINCT FROM 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(e) AS k
                  WHERE k NOT IN ('code', 'correctionM', 'isTurningPoint'))
       OR jsonb_typeof(e -> 'code') IS DISTINCT FROM 'string'
       OR char_length(btrim(e ->> 'code')) NOT BETWEEN 1 AND 64
       OR jsonb_typeof(e -> 'correctionM') IS DISTINCT FROM 'number'
       OR jsonb_typeof(e -> 'isTurningPoint') IS DISTINCT FROM 'boolean'
    THEN
      RETURN false;
    END IF;
  END LOOP;
  FOR e IN SELECT value FROM jsonb_array_elements(p_adjusted)
           UNION ALL
           SELECT value FROM jsonb_array_elements(p_unadjusted) LOOP
    IF jsonb_typeof(e) IS DISTINCT FROM 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(e) AS k
                  WHERE k NOT IN ('code', 'elevationM', 'isTurningPoint'))
       OR jsonb_typeof(e -> 'code') IS DISTINCT FROM 'string'
       OR char_length(btrim(e ->> 'code')) NOT BETWEEN 1 AND 64
       OR jsonb_typeof(e -> 'elevationM') IS DISTINCT FROM 'number'
       OR jsonb_typeof(e -> 'isTurningPoint') IS DISTINCT FROM 'boolean'
    THEN
      RETURN false;
    END IF;
  END LOOP;
  FOR e IN SELECT value FROM jsonb_array_elements(p_warnings) LOOP
    IF jsonb_typeof(e) IS DISTINCT FROM 'string' THEN
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
END;
$$;

ALTER TABLE public.leveling_runs
  DROP CONSTRAINT IF EXISTS leveling_runs_payloads_check;
ALTER TABLE public.leveling_runs
  ADD CONSTRAINT leveling_runs_payloads_check
  CHECK (public.leveling_payloads_valid(
    setups, corrections, adjusted_elevations,
    unadjusted_elevations, warnings, units));

ALTER TABLE public.leveling_runs
  DROP CONSTRAINT IF EXISTS leveling_runs_codes_check;
ALTER TABLE public.leveling_runs
  ADD CONSTRAINT leveling_runs_codes_check
  CHECK (char_length(btrim(start_code)) BETWEEN 1 AND 64
         AND char_length(btrim(closing_code)) BETWEEN 1 AND 64
         AND (crs IS NULL OR char_length(btrim(crs)) >= 1)
         AND dataset_version >= 1);

ALTER TABLE public.leveling_runs
  DROP CONSTRAINT IF EXISTS leveling_runs_finite_check;
ALTER TABLE public.leveling_runs
  ADD CONSTRAINT leveling_runs_finite_check
  CHECK (start_elevation_m < 'Infinity'::double precision
         AND start_elevation_m > '-Infinity'::double precision
         AND abs(start_elevation_m) <= 1000000
         AND closing_elevation_m < 'Infinity'::double precision
         AND closing_elevation_m > '-Infinity'::double precision
         AND abs(closing_elevation_m) <= 1000000
         AND misclosure_m < 'Infinity'::double precision
         AND misclosure_m > '-Infinity'::double precision
         AND tolerance_m < 'Infinity'::double precision
         AND tolerance_m > 0
         AND (total_distance_m IS NULL
              OR (total_distance_m < 'Infinity'::double precision
                  AND total_distance_m > 0
                  AND total_distance_m <= 1000000000)));

ALTER TABLE public.leveling_runs
  DROP CONSTRAINT IF EXISTS leveling_runs_distribution_check;
ALTER TABLE public.leveling_runs
  ADD CONSTRAINT leveling_runs_distribution_check
  CHECK ((distribution_method = 'distance')
         = (total_distance_m IS NOT NULL));

ALTER TABLE public.leveling_runs
  DROP CONSTRAINT IF EXISTS leveling_runs_exceeds_check;
ALTER TABLE public.leveling_runs
  ADD CONSTRAINT leveling_runs_exceeds_check
  CHECK (exceeds_tolerance = (abs(misclosure_m) > tolerance_m));

ALTER TABLE public.leveling_runs
  DROP CONSTRAINT IF EXISTS leveling_runs_closed_check;
ALTER TABLE public.leveling_runs
  ADD CONSTRAINT leveling_runs_closed_check
  CHECK (type <> 'closed'
         OR (lower(btrim(closing_code)) = lower(btrim(start_code))
             AND closing_elevation_m = start_elevation_m));

-- ---------------------------------------------------------------------------
-- Row Level Security — mirror of the local matrix (D-146)
-- ---------------------------------------------------------------------------
-- Helpers (is_dataset_member / has_dataset_role / dataset_project_id
-- / project_is_archived / dataset_is_archived) come from 0001.
-- Freeze mirrors local writes: save/apply are frozen by an
-- archived project (F-03) or dataset (F-08).

ALTER TABLE public.leveling_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS leveling_runs_select_member ON public.leveling_runs;
CREATE POLICY leveling_runs_select_member ON public.leveling_runs
  FOR SELECT USING (public.is_dataset_member(dataset_id));

DROP POLICY IF EXISTS leveling_runs_insert_admin_engineer
  ON public.leveling_runs;
CREATE POLICY leveling_runs_insert_admin_engineer ON public.leveling_runs
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(public.dataset_project_id(dataset_id))
    AND NOT public.dataset_is_archived(dataset_id)
    AND created_by = auth.uid()
  );

-- Update = apply transition (computed -> applied) only; the
-- trigger below pins the computed content.
DROP POLICY IF EXISTS leveling_runs_update_admin_engineer
  ON public.leveling_runs;
CREATE POLICY leveling_runs_update_admin_engineer ON public.leveling_runs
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

-- Delete: NO POLICY (run records are never deleted, D-120 pattern).

-- ---------------------------------------------------------------------------
-- Triggers — content immutability, status-only movement (D-144)
-- ---------------------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_leveling_runs_updated_at ON public.leveling_runs;
CREATE TRIGGER trg_leveling_runs_updated_at
  BEFORE UPDATE ON public.leveling_runs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_leveling_update_rules()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (OLD.dataset_id, OLD.name, OLD.type, OLD.start_code,
      OLD.start_elevation_m, OLD.closing_code, OLD.closing_elevation_m,
      OLD.height_kind, OLD.setups, OLD.misclosure_m,
      OLD.total_distance_m, OLD.distribution_method, OLD.tolerance_m,
      OLD.exceeds_tolerance, OLD.corrections, OLD.adjusted_elevations,
      OLD.unadjusted_elevations, OLD.warnings, OLD.created_by,
      OLD.created_at, OLD.dataset_version, OLD.crs, OLD.units,
      OLD.computed_at)
     IS DISTINCT FROM
     (NEW.dataset_id, NEW.name, NEW.type, NEW.start_code,
      NEW.start_elevation_m, NEW.closing_code, NEW.closing_elevation_m,
      NEW.height_kind, NEW.setups, NEW.misclosure_m,
      NEW.total_distance_m, NEW.distribution_method, NEW.tolerance_m,
      NEW.exceeds_tolerance, NEW.corrections, NEW.adjusted_elevations,
      NEW.unadjusted_elevations, NEW.warnings, NEW.created_by,
      NEW.created_at, NEW.dataset_version, NEW.crs, NEW.units,
      NEW.computed_at)
  THEN
    RAISE EXCEPTION 'leveling run %: computed content is immutable; only status may change', OLD.id;
  END IF;
  IF OLD.status = 'applied' AND NEW.status <> 'applied' THEN
    RAISE EXCEPTION 'leveling run % is already applied', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_leveling_runs_update_rules
  ON public.leveling_runs;
CREATE TRIGGER trg_leveling_runs_update_rules
  BEFORE UPDATE ON public.leveling_runs
  FOR EACH ROW EXECUTE FUNCTION public.enforce_leveling_update_rules();

-- ---------------------------------------------------------------------------
-- CHECK widening for P-05 (D-147 QA check, D-148 export kind)
-- ---------------------------------------------------------------------------
-- Constraint names are the Postgres defaults from the inline
-- CHECKs in 0004 (<table>_<column>_check); DROP IF EXISTS keeps
-- this re-runnable, and the replacements are explicitly named
-- with the same names.

ALTER TABLE public.qa_issues
  DROP CONSTRAINT IF EXISTS qa_issues_check_id_check;
ALTER TABLE public.qa_issues
  ADD CONSTRAINT qa_issues_check_id_check
  CHECK (check_id IN (
    'coordinate-range', 'attribute-completeness', 'duplicate-proximity',
    'z-outlier', 'height-kind-mix', 'traverse-closure',
    'accuracy-verdict', 'unit-crs', 'observation-consistency',
    'leveling-closure'));

ALTER TABLE public.exports
  DROP CONSTRAINT IF EXISTS exports_kind_check;
ALTER TABLE public.exports
  ADD CONSTRAINT exports_kind_check
  CHECK (kind IN (
    'points', 'observations', 'traverse-runs', 'qa-runs', 'qa-issues',
    'leveling-runs'));

-- ---------------------------------------------------------------------------
-- Audit consistency: know leveling_runs (0004 function, extended list)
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
        'traverses', 'leveling_runs', 'qa_runs', 'qa_issues', 'exports') THEN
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
  ON public.leveling_runs
  TO anon, authenticated;

-- Verification (run after applying, owner-present; expect
-- rowsecurity = true, 3 policies on leveling_runs — 34 total —
-- and the two widened CHECK definitions):
--   SELECT tablename, rowsecurity FROM pg_tables
--   WHERE schemaname = 'public' AND tablename = 'leveling_runs';
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public' AND tablename = 'leveling_runs';
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conname IN ('qa_issues_check_id_check', 'exports_kind_check');
-- ============================================================================
-- End of migration 0005 (draft — not applied).
-- ============================================================================
