-- ============================================================================
-- SURVEM cloud migration 0010 — volumes (cut / fill quantities)
-- ============================================================================
-- SURVEM-PS-17 (§4, decisions D-212–D-228, approved
-- 2026-12-15). DRAFT — NOT YET APPLIED. Applying it is an
-- owner-present step (P-08, D-113 pattern): Supabase dashboard
-- SQL editor, then the mini RLS matrix.
--
-- DEPLOYMENT ORDER (spec §10.4, PS-13 M1 pattern): apply THIS
-- migration BEFORE the PS-17 code goes live. If code ships
-- first, sync degrades gracefully rather than failing whole:
-- the missing volumes table is detected on fetch, every
-- other entity still syncs, and volume intents are held by
-- name (pending, never cleared or rewritten) until 0010
-- lands. That degradation is a safety net, not the plan:
-- volumes do not reach the cloud, and no other device can
-- see them, until this migration is applied. The CHECK
-- widenings below (qa_issues.check_id, exports.kind,
-- reports.report_type) are part of the same order: a QA issue
-- from the new volume-consistency check, a volume-records
-- export record, or a volume report generated before 0010
-- lands will refuse cloud-side until it does — the app holds
-- those dependents by name too. Volume intents are also held
-- while the surfaces table is missing (0009 not applied):
-- their surface foreign keys cannot land.
--
-- What this adds, mirroring the local model exactly:
-- * `volumes` — VolumeRecord (PS-17 §4). Column names are
--   the snake_case forms the converter emits
--   (lib/sync-convert-volume.ts). dataset_id is the BASE
--   surface's dataset (primary scope, spec §10.4);
--   base_dataset_id duplicates it explicitly and a CHECK
--   keeps them equal. The comparison surface may live in
--   another dataset of the same project. Approval marks
--   and results are jsonb exactly as recorded locally,
--   transported, never reinterpreted.
-- * Consistency CHECKs (NO subquery in any CHECK — the
--   PS-16 live lesson, 0A000; jsonb shape is judged with
--   jsonb_typeof + CASE-guarded casts only): method/purpose
--   closed enums (D-212/D-213/D-217); method/field pairing
--   (two-surface carries comparison surface/dataset/version
--   + comparison approval and no datum; datum-plane carries
--   a finite datum level and no comparison fields);
--   base <> comparison surface (D-212); versions
--   1..1000000; crs non-empty and never EPSG:4326 (D-215,
--   projected only, Egypt 1907 same-CRS allowed, D-99
--   untouched); height_kind in the declared set and
--   unknown_height_basis exactly (height_kind = 'unknown')
--   (D-215); approval-mark shape with the approved proof
--   covering exactly the bound dataset version (D-219,
--   stakeout pattern); results object with numeric
--   cut/fill/net (net = fill - cut within the app
--   tolerance, D-216), declared areas (D-214), comparison
--   areas null exactly for datum-plane, fragment count
--   1..2000000 (D-227 cap). Review M5 hardening: every
--   jsonb clause is jsonb_typeof-guarded and coalesced
--   to false on NULL (a missing key must not pass a CHECK
--   on NULL, '{}' is not an approval mark, string-typed
--   numbers are not results), exact key sets via jsonb
--   minus, selfApproval/previousVersionApproval typed
--   and consistent, positive hull/intersection areas,
--   intersection within both hulls, outside areas the
--   declared differences (mirrors lib/volume-validate.ts).
-- * RLS mirroring the local matrix (D-222) and the
--   stakeout/surfaces precedents: SELECT any member of the
--   base dataset, INSERT admin/engineer with
--   created_by = auth.uid() and the archived freeze on
--   project + base dataset + comparison dataset when
--   present (D-225), NO update policy, NO delete policy
--   (immutable volume, D-220; identical re-push is
--   confirmed without a rewrite by the engine, PS-10 B4).
-- * A BEFORE INSERT trigger for the rules that need other
--   rows: timestamp sanity bounds (floor 2020-01-01, future
--   beyond 48h skew refused — PS-14 B1 pattern); both
--   surfaces exist in the named project with the recorded
--   dataset/version binding (D-212); CRS and height kind
--   match both surfaces exactly, no conversion (D-215);
--   an approved base/comparison mark names a real approval
--   of exactly the bound dataset version (D-219, verified
--   against review_records, 0008 pattern) including its
--   selfApproval flag against the decision record
--   (review M5; trigger casts are guarded because BEFORE
--   triggers run before CHECKs).
-- * CHECK widening: `qa_issues.check_id` gains
--   `volume-consistency` (D-223), `exports.kind` gains
--   `volume-records` (D-224), `reports.report_type` gains
--   `volume` (D-224).
-- * Audit consistency function replaced to know `volumes`,
--   and volume.save audit rows must correspond to a real
--   volume by the same actor. The audit action volume.save
--   needs no schema change: audit_log carries no action
--   CHECK (0001).
-- * GRANTs for the API roles (0002 lesson; RLS is the real gate).
--
-- ENFORCEMENT SPLIT (declared honestly, spec §10.4). The
-- database enforces at insert time: membership/role, actor =
-- auth.uid(), immutability, structural shape + declared
-- bounds, timestamp sanity, surface/project/dataset/version
-- pairing, CRS + height-kind match, approval-mark proof,
-- archived freeze, and volume audit rows that must
-- correspond to a real volume by the same actor. These stay
-- APP-enforced / declared residuals, because the database
-- cannot judge them at insert time without refusing
-- legitimate sync-lagged history:
-- * Overlay arithmetic inside results: the app converter
--   validates the full internal consistency in both
--   directions (lib/volume-validate.ts); the database bounds
--   the shape, signs, net arithmetic and cap only. A member
--   with direct API access and a saving role could insert a
--   structurally valid volume whose quantities the app would
--   not have computed — the same trust every table here
--   carries; the converter refuses an internally
--   inconsistent row on pull, so it never reaches another
--   device's panel.
-- * Version CURRENCY (D-220): a dataset may legitimately
--   have moved past the bound version by the time the volume
--   syncs; staleness is derived by the app.
-- * Archived-at-save-time (D-225): the RLS freeze judges
--   archived state at INSERT time, so a volume saved before
--   archiving but synced after is held until unarchive (the
--   leveling/stakeout/surfaces precedent) — held by name,
--   never lost.
-- * Audit OMISSION: a member with direct API access could
--   insert a volume without its audit row. Audit rows that
--   DO exist for volume.save must correspond to a real
--   volume by the same actor (trigger below), so audit
--   cannot be forged; omission is a declared residual.
--
-- Auth: anon key only, no service_role anywhere. Do NOT enable
-- FORCE ROW LEVEL SECURITY (0001 header). Re-runnable where
-- cheap, same pattern as 0004-0009.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.volumes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  -- Base surface's dataset: primary scope (spec §10.4).
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  method text NOT NULL
    CHECK (method IN ('two-surface', 'datum-plane')),
  purpose text NOT NULL
    CHECK (purpose IN ('cut-fill', 'stockpile', 'progress')),
  base_surface_id uuid NOT NULL
    REFERENCES public.surfaces (id) ON DELETE RESTRICT,
  base_dataset_id uuid NOT NULL
    REFERENCES public.datasets (id) ON DELETE RESTRICT,
  base_dataset_version integer NOT NULL
    CHECK (base_dataset_version >= 1
      AND base_dataset_version <= 1000000),
  comparison_surface_id uuid
    REFERENCES public.surfaces (id) ON DELETE RESTRICT,
  comparison_dataset_id uuid
    REFERENCES public.datasets (id) ON DELETE RESTRICT,
  comparison_dataset_version integer
    CHECK (comparison_dataset_version IS NULL
      OR (comparison_dataset_version >= 1
        AND comparison_dataset_version <= 1000000)),
  datum_level_m double precision,
  -- D-215: projected CRS only; EPSG:4326 refused cloud-side too.
  crs text NOT NULL CHECK (char_length(crs) > 0 AND crs <> 'EPSG:4326'),
  height_kind text NOT NULL
    CHECK (height_kind IN ('orthometric', 'ellipsoidal', 'unknown')),
  unknown_height_basis boolean NOT NULL,
  base_approval jsonb NOT NULL,
  comparison_approval jsonb,
  results jsonb NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Primary scope is the base dataset, explicitly duplicated.
  CHECK (dataset_id = base_dataset_id),
  -- D-215: the unknown-basis mark is exactly the unknown kind.
  CHECK (unknown_height_basis = (height_kind = 'unknown')),
  -- Method/field pairing (D-212/D-213): two-surface carries
  -- the comparison side and no datum; datum-plane carries a
  -- finite datum level and no comparison side.
  CHECK (
    (method = 'two-surface'
      AND comparison_surface_id IS NOT NULL
      AND comparison_dataset_id IS NOT NULL
      AND comparison_dataset_version IS NOT NULL
      AND comparison_approval IS NOT NULL
      AND datum_level_m IS NULL)
    OR (method = 'datum-plane'
      AND comparison_surface_id IS NULL
      AND comparison_dataset_id IS NULL
      AND comparison_dataset_version IS NULL
      AND comparison_approval IS NULL
      AND datum_level_m IS NOT NULL
      AND datum_level_m <> 'NaN'::double precision
      AND datum_level_m <> 'Infinity'::double precision
      AND datum_level_m <> '-Infinity'::double precision)
  ),
  -- D-212: never a surface against itself (two versions of
  -- one dataset are two different surface records, allowed).
  CHECK (comparison_surface_id IS NULL
    OR comparison_surface_id <> base_surface_id)
);

-- Approval-mark + results shape CHECKs are added as
-- separate statements (named constraints, re-runnable) so
-- the live chunking stays within its byte cap; semantics
-- identical to inline CHECKs. Still no subquery in any
-- CHECK (PS-16 lesson).

-- Review M5: every jsonb clause is jsonb_typeof-guarded
-- and the whole expression is coalesce(..., false) — a
-- missing key makes ->> NULL, and a bare CHECK passes on
-- NULL, so '{}' used to pass as an approval mark and
-- string-typed numbers passed as results. Exact key sets
-- are judged with jsonb minus (no subquery in CHECK).
ALTER TABLE public.volumes
  DROP CONSTRAINT IF EXISTS volumes_base_approval_check;
ALTER TABLE public.volumes
  ADD CONSTRAINT volumes_base_approval_check
  CHECK (
  coalesce((
    jsonb_typeof(base_approval) = 'object'
    AND (base_approval - 'status' - 'recordId' - 'approvedBy'
      - 'approvedAt' - 'datasetVersion' - 'qaVerdict'
      - 'selfApproval' - 'previousVersionApproval'
      - 'previousVersion') = '{}'::jsonb
    AND jsonb_typeof(base_approval -> 'status') = 'string'
    AND base_approval ->> 'status' IN ('approved', 'unapproved')
    AND jsonb_typeof(base_approval -> 'selfApproval') = 'boolean'
    AND jsonb_typeof(base_approval -> 'previousVersionApproval') = 'boolean'
    AND (base_approval ->> 'status' <> 'approved'
      OR (jsonb_typeof(base_approval -> 'recordId') = 'string'
        AND base_approval ->> 'recordId' ~ '^\S{1,256}$'
        AND jsonb_typeof(base_approval -> 'approvedBy') = 'string'
        AND base_approval ->> 'approvedBy' ~ '^\S{1,256}$'
        AND jsonb_typeof(base_approval -> 'qaVerdict') = 'string'
        AND base_approval ->> 'qaVerdict'
          IN ('pass', 'pass-with-warnings')
        AND jsonb_typeof(base_approval -> 'datasetVersion') = 'number'
        AND CASE
          WHEN base_approval ->> 'datasetVersion' ~ '^[0-9]+$'
          THEN (base_approval ->> 'datasetVersion')::numeric = base_dataset_version
          ELSE false
        END
        AND jsonb_typeof(base_approval -> 'approvedAt') = 'number'
        AND CASE
          WHEN base_approval ->> 'approvedAt' ~ '^[0-9]+$'
          THEN (base_approval ->> 'approvedAt')::numeric
            >= 1577836800000
          ELSE false
        END
        AND base_approval -> 'previousVersionApproval' = 'false'::jsonb
        AND jsonb_typeof(base_approval -> 'previousVersion') = 'null'))
    AND (base_approval ->> 'status' <> 'unapproved'
      OR (jsonb_typeof(base_approval -> 'recordId') = 'null'
        AND jsonb_typeof(base_approval -> 'approvedBy') = 'null'
        AND jsonb_typeof(base_approval -> 'approvedAt') = 'null'
        AND jsonb_typeof(base_approval -> 'datasetVersion') = 'null'
        AND jsonb_typeof(base_approval -> 'qaVerdict') = 'null'
        AND base_approval -> 'selfApproval' = 'false'::jsonb
        AND ((base_approval -> 'previousVersionApproval' = 'false'::jsonb
            AND jsonb_typeof(base_approval -> 'previousVersion') = 'null')
          OR (base_approval -> 'previousVersionApproval' = 'true'::jsonb
            AND jsonb_typeof(base_approval -> 'previousVersion') = 'number'
            AND CASE
              WHEN base_approval ->> 'previousVersion' ~ '^[0-9]+$'
              THEN (base_approval ->> 'previousVersion')::numeric >= 1
                AND (base_approval ->> 'previousVersion')::numeric
                  < base_dataset_version
              ELSE false
            END))))
  ), false)
  );

ALTER TABLE public.volumes
  DROP CONSTRAINT IF EXISTS volumes_comparison_approval_check;
ALTER TABLE public.volumes
  ADD CONSTRAINT volumes_comparison_approval_check
  CHECK (
  comparison_approval IS NULL OR coalesce((
    jsonb_typeof(comparison_approval) = 'object'
    AND (comparison_approval - 'status' - 'recordId' - 'approvedBy'
      - 'approvedAt' - 'datasetVersion' - 'qaVerdict'
      - 'selfApproval' - 'previousVersionApproval'
      - 'previousVersion') = '{}'::jsonb
    AND jsonb_typeof(comparison_approval -> 'status') = 'string'
    AND comparison_approval ->> 'status' IN ('approved', 'unapproved')
    AND jsonb_typeof(comparison_approval -> 'selfApproval') = 'boolean'
    AND jsonb_typeof(comparison_approval -> 'previousVersionApproval') = 'boolean'
    AND (comparison_approval ->> 'status' <> 'approved'
      OR (jsonb_typeof(comparison_approval -> 'recordId') = 'string'
        AND comparison_approval ->> 'recordId' ~ '^\S{1,256}$'
        AND jsonb_typeof(comparison_approval -> 'approvedBy') = 'string'
        AND comparison_approval ->> 'approvedBy' ~ '^\S{1,256}$'
        AND jsonb_typeof(comparison_approval -> 'qaVerdict') = 'string'
        AND comparison_approval ->> 'qaVerdict'
          IN ('pass', 'pass-with-warnings')
        AND jsonb_typeof(comparison_approval -> 'datasetVersion') = 'number'
        AND CASE
          WHEN comparison_approval ->> 'datasetVersion' ~ '^[0-9]+$'
          THEN (comparison_approval ->> 'datasetVersion')::numeric = comparison_dataset_version
          ELSE false
        END
        AND jsonb_typeof(comparison_approval -> 'approvedAt') = 'number'
        AND CASE
          WHEN comparison_approval ->> 'approvedAt' ~ '^[0-9]+$'
          THEN (comparison_approval ->> 'approvedAt')::numeric
            >= 1577836800000
          ELSE false
        END
        AND comparison_approval -> 'previousVersionApproval' = 'false'::jsonb
        AND jsonb_typeof(comparison_approval -> 'previousVersion') = 'null'))
    AND (comparison_approval ->> 'status' <> 'unapproved'
      OR (jsonb_typeof(comparison_approval -> 'recordId') = 'null'
        AND jsonb_typeof(comparison_approval -> 'approvedBy') = 'null'
        AND jsonb_typeof(comparison_approval -> 'approvedAt') = 'null'
        AND jsonb_typeof(comparison_approval -> 'datasetVersion') = 'null'
        AND jsonb_typeof(comparison_approval -> 'qaVerdict') = 'null'
        AND comparison_approval -> 'selfApproval' = 'false'::jsonb
        AND ((comparison_approval -> 'previousVersionApproval' = 'false'::jsonb
            AND jsonb_typeof(comparison_approval -> 'previousVersion') = 'null')
          OR (comparison_approval -> 'previousVersionApproval' = 'true'::jsonb
            AND jsonb_typeof(comparison_approval -> 'previousVersion') = 'number'
            AND CASE
              WHEN comparison_approval ->> 'previousVersion' ~ '^[0-9]+$'
              THEN (comparison_approval ->> 'previousVersion')::numeric >= 1
                AND (comparison_approval ->> 'previousVersion')::numeric
                  < comparison_dataset_version
              ELSE false
            END))))
  ), false)
  );

ALTER TABLE public.volumes
  DROP CONSTRAINT IF EXISTS volumes_results_check;
ALTER TABLE public.volumes
  ADD CONSTRAINT volumes_results_check
  CHECK (coalesce((
    jsonb_typeof(results) = 'object'
    AND (results - 'cutM3' - 'fillM3' - 'netM3'
      - 'intersectionAreaM2' - 'baseHullAreaM2'
      - 'comparisonHullAreaM2' - 'outsideBaseAreaM2'
      - 'outsideComparisonAreaM2' - 'fragmentCount')
      = '{}'::jsonb
    AND jsonb_typeof(results -> 'cutM3') = 'number'
    AND CASE
      WHEN results ->> 'cutM3' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN (results ->> 'cutM3')::numeric >= 0
      ELSE false
    END
    AND jsonb_typeof(results -> 'fillM3') = 'number'
    AND CASE
      WHEN results ->> 'fillM3' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN (results ->> 'fillM3')::numeric >= 0
      ELSE false
    END
    AND jsonb_typeof(results -> 'netM3') = 'number'
    AND CASE
      WHEN results ->> 'netM3' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN (results ->> 'netM3')::numeric IS NOT NULL
      ELSE false
    END
    AND jsonb_typeof(results -> 'intersectionAreaM2') = 'number'
    AND CASE
      WHEN results ->> 'intersectionAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN (results ->> 'intersectionAreaM2')::numeric > 0
      ELSE false
    END
    AND jsonb_typeof(results -> 'baseHullAreaM2') = 'number'
    AND CASE
      WHEN results ->> 'baseHullAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN (results ->> 'baseHullAreaM2')::numeric > 0
      ELSE false
    END
    AND CASE
      WHEN method = 'datum-plane'
      THEN jsonb_typeof(results -> 'comparisonHullAreaM2') = 'null'
      WHEN jsonb_typeof(results -> 'comparisonHullAreaM2') = 'number'
        AND results ->> 'comparisonHullAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN (results ->> 'comparisonHullAreaM2')::numeric > 0
      ELSE false
    END
    AND jsonb_typeof(results -> 'outsideBaseAreaM2') = 'number'
    AND CASE
      WHEN results ->> 'outsideBaseAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN (results ->> 'outsideBaseAreaM2')::numeric >= 0
      ELSE false
    END
    AND CASE
      WHEN method = 'datum-plane'
      THEN jsonb_typeof(results -> 'outsideComparisonAreaM2') = 'null'
      WHEN jsonb_typeof(results -> 'outsideComparisonAreaM2') = 'number'
        AND results ->> 'outsideComparisonAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN (results ->> 'outsideComparisonAreaM2')::numeric >= 0
      ELSE false
    END
    AND jsonb_typeof(results -> 'fragmentCount') = 'number'
    AND CASE
      WHEN results ->> 'fragmentCount' ~ '^[0-9]+$'
      THEN (results ->> 'fragmentCount')::numeric >= 1
        AND (results ->> 'fragmentCount')::numeric <= 2000000
      ELSE false
    END
    AND CASE
      WHEN results ->> 'netM3' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
        AND results ->> 'fillM3' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
        AND results ->> 'cutM3' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN abs((results ->> 'netM3')::numeric
        - ((results ->> 'fillM3')::numeric
          - (results ->> 'cutM3')::numeric))
        <= 0.000001 * greatest(1,
          abs((results ->> 'fillM3')::numeric
            - (results ->> 'cutM3')::numeric))
      ELSE false
    END
    AND CASE
      WHEN results ->> 'intersectionAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
        AND results ->> 'baseHullAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN (results ->> 'intersectionAreaM2')::numeric
        <= (results ->> 'baseHullAreaM2')::numeric
          + 0.000001 * greatest(1,
            (results ->> 'baseHullAreaM2')::numeric)
      ELSE false
    END
    AND CASE
      WHEN method = 'datum-plane' THEN true
      WHEN results ->> 'intersectionAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
        AND results ->> 'comparisonHullAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN (results ->> 'intersectionAreaM2')::numeric
        <= (results ->> 'comparisonHullAreaM2')::numeric
          + 0.000001 * greatest(1,
            (results ->> 'comparisonHullAreaM2')::numeric)
      ELSE false
    END
    AND CASE
      WHEN results ->> 'outsideBaseAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
        AND results ->> 'baseHullAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
        AND results ->> 'intersectionAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN abs((results ->> 'outsideBaseAreaM2')::numeric
        - greatest(0,
          (results ->> 'baseHullAreaM2')::numeric
            - (results ->> 'intersectionAreaM2')::numeric))
        <= 0.000001 * greatest(1,
          abs(greatest(0,
            (results ->> 'baseHullAreaM2')::numeric
              - (results ->> 'intersectionAreaM2')::numeric)))
      ELSE false
    END
    AND CASE
      WHEN method = 'datum-plane' THEN true
      WHEN results ->> 'outsideComparisonAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
        AND results ->> 'comparisonHullAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
        AND results ->> 'intersectionAreaM2' ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN abs((results ->> 'outsideComparisonAreaM2')::numeric
        - greatest(0,
          (results ->> 'comparisonHullAreaM2')::numeric
            - (results ->> 'intersectionAreaM2')::numeric))
        <= 0.000001 * greatest(1,
          abs(greatest(0,
            (results ->> 'comparisonHullAreaM2')::numeric
              - (results ->> 'intersectionAreaM2')::numeric)))
      ELSE false
    END
  ), false));

-- ---------------------------------------------------------------------------
-- Indexes — the local Dexie v15 index list
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS volumes_project_id_idx
  ON public.volumes (project_id);
CREATE INDEX IF NOT EXISTS volumes_dataset_id_idx
  ON public.volumes (dataset_id);
CREATE INDEX IF NOT EXISTS volumes_comparison_dataset_id_idx
  ON public.volumes (comparison_dataset_id);
CREATE INDEX IF NOT EXISTS volumes_created_at_idx
  ON public.volumes (created_at);
CREATE INDEX IF NOT EXISTS volumes_dataset_created_at_idx
  ON public.volumes (dataset_id, created_at);
CREATE INDEX IF NOT EXISTS volumes_comparison_created_at_idx
  ON public.volumes (comparison_dataset_id, created_at);

-- ---------------------------------------------------------------------------
-- Row Level Security — mirror of the local matrix (D-222)
-- ---------------------------------------------------------------------------
-- Helpers (is_dataset_member / has_dataset_role /
-- dataset_project_id / project_is_archived /
-- dataset_is_archived) come from 0001.

ALTER TABLE public.volumes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS volumes_select_member ON public.volumes;
CREATE POLICY volumes_select_member ON public.volumes
  FOR SELECT USING (public.is_dataset_member(dataset_id));

-- Insert: admin/engineer (D-222 — Field computes/views but
-- cannot save), created_by = caller, and the archived freeze
-- on project + base dataset + comparison dataset when
-- present (D-225; sync-lag consequence declared in header).
DROP POLICY IF EXISTS volumes_insert_admin_engineer
  ON public.volumes;
CREATE POLICY volumes_insert_admin_engineer ON public.volumes
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND created_by = auth.uid()
    AND NOT public.project_is_archived(project_id)
    AND NOT public.dataset_is_archived(dataset_id)
    AND (comparison_dataset_id IS NULL
      OR NOT public.dataset_is_archived(comparison_dataset_id))
  );

-- Update / delete: NO POLICY AT ALL (immutable volume, D-220).

-- ---------------------------------------------------------------------------
-- Cross-row rules trigger (D-212/D-215/D-219 structural half)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_volume_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_base public.surfaces%ROWTYPE;
  v_comparison public.surfaces%ROWTYPE;
  v_review public.review_records%ROWTYPE;
BEGIN
  -- Timestamp sanity (PS-14 B1 pattern): floor + 48h future
  -- skew bound, identical to the app converter.
  IF NEW.created_at < timestamptz '2020-01-01 00:00:00+00'
      OR NEW.created_at > now() + interval '48 hours' THEN
    RAISE EXCEPTION
      'volumes created_at % is outside the declared sanity bounds',
      NEW.created_at;
  END IF;
  SELECT * INTO v_base
  FROM public.surfaces s WHERE s.id = NEW.base_surface_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'volumes base surface % does not exist',
      NEW.base_surface_id;
  END IF;
  -- D-212: the base surface is bound to the recorded dataset
  -- version inside the named project.
  IF v_base.project_id <> NEW.project_id
      OR v_base.dataset_id <> NEW.base_dataset_id
      OR v_base.dataset_version <> NEW.base_dataset_version THEN
    RAISE EXCEPTION
      'volumes base surface does not match the recorded project/dataset/version';
  END IF;
  -- D-215: CRS and height kind match the base surface exactly.
  IF v_base.crs <> NEW.crs OR v_base.height_kind <> NEW.height_kind THEN
    RAISE EXCEPTION
      'volumes CRS/height kind do not match the base surface';
  END IF;
  IF NEW.method = 'two-surface' THEN
    SELECT * INTO v_comparison
    FROM public.surfaces s WHERE s.id = NEW.comparison_surface_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'volumes comparison surface % does not exist',
        NEW.comparison_surface_id;
    END IF;
    IF v_comparison.project_id <> NEW.project_id
        OR v_comparison.dataset_id <> NEW.comparison_dataset_id
        OR v_comparison.dataset_version
          <> NEW.comparison_dataset_version THEN
      RAISE EXCEPTION
        'volumes comparison surface does not match the recorded project/dataset/version';
    END IF;
    IF v_comparison.crs <> NEW.crs
        OR v_comparison.height_kind <> NEW.height_kind THEN
      RAISE EXCEPTION
        'volumes CRS/height kind do not match the comparison surface';
    END IF;
  END IF;
  -- D-219: an approved base mark names a real approval of
  -- exactly the bound base dataset version.
  IF NEW.base_approval ->> 'status' = 'approved' THEN
    -- Review M5: the BEFORE trigger runs before CHECKs,
    -- so casts are guarded here and selfApproval is
    -- verified against the decision record itself.
    IF jsonb_typeof(NEW.base_approval -> 'recordId') <> 'string'
        OR NEW.base_approval ->> 'recordId' !~
          '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        OR jsonb_typeof(NEW.base_approval -> 'selfApproval') <> 'boolean'
        OR jsonb_typeof(NEW.base_approval -> 'approvedAt') <> 'number'
        OR NEW.base_approval ->> 'approvedAt' !~ '^[0-9]+$' THEN
      RAISE EXCEPTION
        'volumes base approval mark is malformed';
    END IF;
    SELECT * INTO v_review
    FROM public.review_records r
    WHERE r.id = (NEW.base_approval ->> 'recordId')::uuid;
    IF NOT FOUND
        OR v_review.transition <> 'approved'
        OR v_review.dataset_id <> NEW.base_dataset_id
        OR v_review.dataset_version <> NEW.base_dataset_version
        OR v_review.created_by::text
          <> NEW.base_approval ->> 'approvedBy'
        OR v_review.qa_verdict
          <> NEW.base_approval ->> 'qaVerdict'
        OR v_review.self_approval
          <> (NEW.base_approval ->> 'selfApproval')::boolean
        OR (extract(epoch FROM v_review.created_at) * 1000)::bigint
          <> (NEW.base_approval ->> 'approvedAt')::bigint THEN
      RAISE EXCEPTION
        'volumes base approval mark does not verify against the review records';
    END IF;
  END IF;
  -- D-219: same proof for the comparison mark when present.
  IF NEW.comparison_approval IS NOT NULL
      AND NEW.comparison_approval ->> 'status' = 'approved' THEN
    -- Review M5: the BEFORE trigger runs before CHECKs,
    -- so casts are guarded here and selfApproval is
    -- verified against the decision record itself.
    IF jsonb_typeof(NEW.comparison_approval -> 'recordId') <> 'string'
        OR NEW.comparison_approval ->> 'recordId' !~
          '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        OR jsonb_typeof(NEW.comparison_approval -> 'selfApproval') <> 'boolean'
        OR jsonb_typeof(NEW.comparison_approval -> 'approvedAt') <> 'number'
        OR NEW.comparison_approval ->> 'approvedAt' !~ '^[0-9]+$' THEN
      RAISE EXCEPTION
        'volumes comparison approval mark is malformed';
    END IF;
    SELECT * INTO v_review
    FROM public.review_records r
    WHERE r.id = (NEW.comparison_approval ->> 'recordId')::uuid;
    IF NOT FOUND
        OR v_review.transition <> 'approved'
        OR v_review.dataset_id <> NEW.comparison_dataset_id
        OR v_review.dataset_version
          <> NEW.comparison_dataset_version
        OR v_review.created_by::text
          <> NEW.comparison_approval ->> 'approvedBy'
        OR v_review.qa_verdict
          <> NEW.comparison_approval ->> 'qaVerdict'
        OR v_review.self_approval
          <> (NEW.comparison_approval ->> 'selfApproval')::boolean
        OR (extract(epoch FROM v_review.created_at) * 1000)::bigint
          <> (NEW.comparison_approval ->> 'approvedAt')::bigint THEN
      RAISE EXCEPTION
        'volumes comparison approval mark does not verify against the review records';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_volumes_rules ON public.volumes;
CREATE TRIGGER trg_volumes_rules
  BEFORE INSERT ON public.volumes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_volume_rules();

-- ---------------------------------------------------------------------------
-- CHECK widening (D-223 QA check, D-224 export kind + report type)
-- ---------------------------------------------------------------------------
-- Constraint names are the Postgres defaults from the inline
-- CHECKs in 0004/0006 (<table>_<column>_check), as widened by
-- 0005/0008/0009; DROP IF EXISTS keeps this re-runnable.

ALTER TABLE public.qa_issues
  DROP CONSTRAINT IF EXISTS qa_issues_check_id_check;
ALTER TABLE public.qa_issues
  ADD CONSTRAINT qa_issues_check_id_check
  CHECK (check_id IN (
    'coordinate-range', 'attribute-completeness', 'duplicate-proximity',
    'z-outlier', 'height-kind-mix', 'traverse-closure',
    'accuracy-verdict', 'unit-crs', 'observation-consistency',
    'leveling-closure', 'asbuilt-deviation', 'surface-coverage',
    'volume-consistency'));

ALTER TABLE public.exports
  DROP CONSTRAINT IF EXISTS exports_kind_check;
ALTER TABLE public.exports
  ADD CONSTRAINT exports_kind_check
  CHECK (kind IN (
    'points', 'observations', 'traverse-runs', 'qa-runs', 'qa-issues',
    'leveling-runs', 'stakeout-runs', 'surface-triangles',
    'surface-contours', 'volume-records'));

ALTER TABLE public.reports
  DROP CONSTRAINT IF EXISTS reports_report_type_check;
ALTER TABLE public.reports
  ADD CONSTRAINT reports_report_type_check
  CHECK (report_type IN (
    'coordinate-table', 'qa', 'traverse', 'leveling', 'stakeout',
    'surface', 'volume'));

-- ---------------------------------------------------------------------------
-- Audit consistency: know volumes (0009 function, extended)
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
  v_volume public.volumes%ROWTYPE;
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
  -- Volume audit rows must correspond to a real volume by
  -- the same actor (PS-17): audit cannot be forged for a
  -- volume that does not exist. Omission remains possible
  -- and is declared in the header.
  IF NEW.action = 'volume.save' THEN
    IF NEW.table_name <> 'volumes' OR NEW.record_id IS NULL THEN
      RAISE EXCEPTION
        'audit_log volume action must name its volumes row';
    END IF;
    SELECT * INTO v_volume
    FROM public.volumes r WHERE r.id = NEW.record_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION
        'audit_log volume action names a volume that does not exist';
    END IF;
    IF v_volume.created_by <> NEW.actor THEN
      RAISE EXCEPTION
        'audit_log volume actor does not match the volume actor';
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
        'reports', 'review_records', 'stakeout_runs', 'surfaces',
        'volumes') THEN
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
  ON public.volumes
  TO anon, authenticated;

-- Verification (run after applying, owner-present; expect
-- rowsecurity = true and 2 policies on volumes;
-- trg_volumes_rules present; widened CHECKs present):
--   SELECT tablename, rowsecurity FROM pg_tables
--   WHERE schemaname = 'public' AND tablename = 'volumes';
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public' AND tablename = 'volumes';
--   SELECT tgname FROM pg_trigger
--   WHERE tgrelid = 'public.volumes'::regclass
--     AND NOT tgisinternal;
--   SELECT conname FROM pg_constraint
--   WHERE conname IN ('qa_issues_check_id_check',
--     'exports_kind_check', 'reports_report_type_check');
-- ============================================================================
-- End of migration 0010 (draft — not applied).
-- ============================================================================
