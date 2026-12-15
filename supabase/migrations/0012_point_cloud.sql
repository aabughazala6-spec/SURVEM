-- ============================================================================
-- SURVEM cloud migration 0012 — point clouds (drone / LiDAR)
-- ============================================================================
-- SURVEM-PS-20 (decisions D-269–D-288, approved 2026-12-15:
-- original file LOCAL ONLY like D-239 photos, no LAZ v1).
-- DRAFT — NOT YET APPLIED. Applying it is an owner-present
-- step (P-08, D-113 pattern): Supabase dashboard SQL
-- editor, then the mini RLS matrix.
--
-- DEPLOYMENT ORDER (PS-13 M1 pattern): apply THIS
-- migration BEFORE the PS-20 code goes live. If code ships
-- first, sync degrades gracefully rather than failing
-- whole: the missing point_clouds/cloud_products tables
-- are detected on fetch, every other entity still syncs,
-- and cloud/product intents (plus point-cloud dataset
-- rows, whose type the datasets CHECK does not know yet)
-- are held by name until 0012 lands.
--
-- What this adds, mirroring the local model exactly:
-- * `point_clouds` — PointCloudRecord metadata (D-279):
--   original hash + decimation params + as-received stats.
--   The original file NEVER leaves the importing device
--   (D-273a) and decimated points are LOCAL ONLY — there
--   is deliberately NO points table and NO storage bucket
--   in this migration; points_local_only is CHECKed true
--   so no row can claim otherwise.
-- * `cloud_products` — CloudProductRecord derived
--   products (DTM grid / cross-section, D-283/D-284),
--   bound to their cloud by id + original hash (FR-06).
-- * datasets.type CHECK widened with 'point-cloud'
--   (D-270, spec + migration per D-02).
-- * exports.kind gains 'cloud-xyz'/'cloud-section' and
--   reports.report_type gains 'point-cloud' (D-287).
-- * RLS mirroring the local matrix (PS-20 §6): SELECT any
--   member, INSERT admin/engineer with
--   created_by = auth.uid() and the archived freeze on
--   project + dataset (D-286), NO update policy, NO
--   delete policy (immutable records; identical re-push
--   is confirmed without a rewrite by the engine).
-- * BEFORE INSERT triggers for the rules that need other
--   rows: timestamp sanity (floor 2020-01-01, future
--   beyond 48h skew refused); dataset is a point-cloud
--   dataset in the named project whose declared CRS
--   equals the record CRS (D-270/D-281); stats
--   classCounts keys/sum/unclassified agreement (D-277,
--   ASPRS 0/1 are not classified); geographic EPSG:4326
--   grid/derive refusal (metres assumed, degrees refused);
--   product -> cloud binding (same project/dataset, hash,
--   CRS and height kind match exactly, FR-06/D-281),
--   unclassified_warning derived from the source cloud
--   classCounts + ground selection (D-277), and deep
--   DTM/section result shape (D-283/D-284).
-- * Audit consistency function replaced (0011 body) to
--   know point_clouds/cloud_products, and cloud.import /
--   cloud.derive audit rows must correspond to a real
--   record by the same actor (D-280). The Field audit
--   vocabulary is UNCHANGED: enforce_task_field_audit is
--   not touched, so cloud.* stays refused for Field.
-- * GRANTs for the API roles (0002 lesson; RLS is the
--   real gate); EXECUTE revoked from PUBLIC/anon on the
--   new trigger functions (0011 M3 pattern).
--
-- ENFORCEMENT SPLIT (declared honestly). The database
-- enforces at insert time: membership/role, actor =
-- auth.uid(), immutability, structural shape + declared
-- caps (D-272), hash shape, timestamp sanity, dataset
-- type/project/CRS pairing, product/cloud binding,
-- archived freeze, and cloud audit rows bound to real
-- records. These stay APP-enforced / declared residuals:
-- * Whether the stats/decimation/product numbers were
--   honestly computed from the original file: the file
--   and points never reach the cloud (D-273a/D-279), so
--   the database bounds shape and consistency only. The
--   app converter validates full internal consistency in
--   both directions (lib/cloud-validate.ts) and refuses
--   an inconsistent row on pull.
-- * Archived-at-save-time (D-286): the RLS freeze judges
--   archived state at INSERT time, so a record saved
--   before archiving but synced after is held until
--   unarchive (the volumes precedent) — held by name.
-- * Audit OMISSION: a member with direct API access
--   could insert a cloud/product without its audit row.
--   Audit rows that DO exist for cloud.* must correspond
--   to a real record by the same actor, so audit cannot
--   be forged; omission is a declared residual.
--
-- Auth: anon key only, no service_role anywhere. Do NOT
-- enable FORCE ROW LEVEL SECURITY (0001 header).
-- Re-runnable where cheap, same pattern as 0004-0011.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- datasets.type widening (D-270)
-- ---------------------------------------------------------------------------
-- Constraint name is the Postgres default from the inline
-- CHECK in 0001 (datasets_type_check).

ALTER TABLE public.datasets
  DROP CONSTRAINT IF EXISTS datasets_type_check;
ALTER TABLE public.datasets
  ADD CONSTRAINT datasets_type_check
  CHECK (type IN (
    'field', 'design', 'as-built', 'imported', 'point-cloud'));

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.point_clouds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  dataset_version integer NOT NULL
    CHECK (dataset_version >= 1 AND dataset_version <= 1000000),
  format text NOT NULL CHECK (format IN ('las', 'xyz', 'csv')),
  format_version text,
  source text NOT NULL
    CHECK (source IN ('drone', 'terrestrial-lidar', 'handheld', 'other')),
  captured_at timestamptz
    CHECK (captured_at IS NULL
      OR captured_at >= timestamptz '2020-01-01 00:00:00+00'),
  original_file_name text NOT NULL
    CHECK (char_length(btrim(original_file_name)) > 0
      AND char_length(original_file_name) <= 512
      AND original_file_name !~ '[\x00-\x1f\x7f]'),
  original_size_bytes bigint NOT NULL
    CHECK (original_size_bytes >= 1
      AND original_size_bytes <= 524288000),
  original_hash text NOT NULL
    CHECK (original_hash ~ '^[0-9a-f]{64}$'),
  crs text NOT NULL
    CHECK (crs IN ('EPSG:4326', 'EPSG:32636', 'EPSG:22992')),
  height_kind text NOT NULL
    CHECK (height_kind IN ('orthometric', 'ellipsoidal', 'unknown')),
  height_basis_uncertain boolean NOT NULL,
  decimation jsonb NOT NULL,
  stats jsonb NOT NULL,
  -- D-279: points are local-only in v1, stored so no
  -- surface can claim otherwise.
  points_local_only boolean NOT NULL CHECK (points_local_only = true),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- LAS carries its version; xyz/csv carry none (D-271).
  CHECK (
    (format = 'las' AND format_version IS NOT NULL
      AND format_version ~ '^1\.[2-4]$')
    OR (format <> 'las' AND format_version IS NULL)
  ),
  -- D-281: the uncertain mark is exactly the
  -- non-orthometric basis.
  CHECK (height_basis_uncertain = (height_kind <> 'orthometric'))
);

CREATE TABLE IF NOT EXISTS public.cloud_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  dataset_version integer NOT NULL
    CHECK (dataset_version >= 1 AND dataset_version <= 1000000),
  cloud_id uuid NOT NULL
    REFERENCES public.point_clouds (id) ON DELETE RESTRICT,
  original_hash text NOT NULL
    CHECK (original_hash ~ '^[0-9a-f]{64}$'),
  kind text NOT NULL CHECK (kind IN ('dtm-grid', 'cross-section')),
  crs text NOT NULL
    CHECK (crs IN ('EPSG:4326', 'EPSG:32636', 'EPSG:22992')),
  height_kind text NOT NULL
    CHECK (height_kind IN ('orthometric', 'ellipsoidal', 'unknown')),
  height_basis_uncertain boolean NOT NULL,
  unclassified_warning boolean NOT NULL,
  dtm_params jsonb,
  dtm_result jsonb,
  section_params jsonb,
  section_result jsonb,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (height_basis_uncertain = (height_kind <> 'orthometric')),
  -- Kind/params/results pairing (D-283/D-284).
  CHECK (
    (kind = 'dtm-grid'
      AND dtm_params IS NOT NULL AND dtm_result IS NOT NULL
      AND section_params IS NULL AND section_result IS NULL)
    OR (kind = 'cross-section'
      AND section_params IS NOT NULL AND section_result IS NOT NULL
      AND dtm_params IS NULL AND dtm_result IS NULL)
  )
);

-- Named re-runnable twins of the two inline CHECKs above
-- (CREATE TABLE IF NOT EXISTS cannot repair an existing
-- table): LAS format_version must be present (a NULL
-- regex result would pass a bare CHECK), file name
-- carries no control characters (app parity).
ALTER TABLE public.point_clouds
  DROP CONSTRAINT IF EXISTS point_clouds_format_version_check;
ALTER TABLE public.point_clouds
  ADD CONSTRAINT point_clouds_format_version_check
  CHECK (
    (format = 'las' AND format_version IS NOT NULL
      AND format_version ~ '^1\.[2-4]$')
    OR (format <> 'las' AND format_version IS NULL)
  );
ALTER TABLE public.point_clouds
  DROP CONSTRAINT IF EXISTS point_clouds_file_name_check;
ALTER TABLE public.point_clouds
  ADD CONSTRAINT point_clouds_file_name_check
  CHECK (char_length(btrim(original_file_name)) > 0
    AND char_length(original_file_name) <= 512
    AND original_file_name !~ '[\x00-\x1f\x7f]');

-- Decimation + stats shape CHECKs (named, re-runnable).
-- No subquery in any CHECK (PS-16 lesson): jsonb shape is
-- judged with jsonb_typeof + CASE-guarded casts, exact
-- key sets via jsonb minus, coalesce(..., false) so a
-- missing key cannot pass on NULL (0010 M5 pattern).
ALTER TABLE public.point_clouds
  DROP CONSTRAINT IF EXISTS point_clouds_decimation_check;
ALTER TABLE public.point_clouds
  ADD CONSTRAINT point_clouds_decimation_check
  CHECK (coalesce((
    jsonb_typeof(decimation) = 'object'
    AND (decimation - 'method' - 'cellSizeM' - 'seed'
      - 'targetCount') = '{}'::jsonb
    AND jsonb_typeof(decimation -> 'method') = 'string'
    AND decimation ->> 'method' IN (
      'grid-closest', 'grid-lowest', 'seeded-sample', 'none')
    AND CASE
      WHEN decimation ->> 'method' IN ('grid-closest', 'grid-lowest')
      THEN jsonb_typeof(decimation -> 'cellSizeM') = 'number'
        AND CASE
          WHEN decimation ->> 'cellSizeM'
            ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
          THEN (decimation ->> 'cellSizeM')::numeric > 0
          ELSE false
        END
      ELSE jsonb_typeof(decimation -> 'cellSizeM') = 'null'
    END
    AND CASE
      WHEN decimation ->> 'method' = 'seeded-sample'
      THEN jsonb_typeof(decimation -> 'seed') = 'number'
        AND CASE
          WHEN decimation ->> 'seed' ~ '^[0-9]+$'
          THEN (decimation ->> 'seed')::numeric <= 4294967295
          ELSE false
        END
      ELSE jsonb_typeof(decimation -> 'seed') = 'null'
    END
    AND jsonb_typeof(decimation -> 'targetCount') = 'number'
    AND CASE
      WHEN decimation ->> 'targetCount' ~ '^[0-9]+$'
      THEN (decimation ->> 'targetCount')::numeric >= 1
        AND (decimation ->> 'targetCount')::numeric <= 2000000
      ELSE false
    END
  ), false));

ALTER TABLE public.point_clouds
  DROP CONSTRAINT IF EXISTS point_clouds_stats_check;
ALTER TABLE public.point_clouds
  ADD CONSTRAINT point_clouds_stats_check
  CHECK (coalesce((
    jsonb_typeof(stats) = 'object'
    AND (stats - 'rawCount' - 'storedCount' - 'minEasting'
      - 'maxEasting' - 'minNorthing' - 'maxNorthing'
      - 'minElevation' - 'maxElevation' - 'classCounts'
      - 'unclassified' - 'hasIntensity') = '{}'::jsonb
    AND jsonb_typeof(stats -> 'rawCount') = 'number'
    AND CASE
      WHEN stats ->> 'rawCount' ~ '^[0-9]+$'
      THEN (stats ->> 'rawCount')::numeric >= 1
        AND (stats ->> 'rawCount')::numeric <= 20000000
      ELSE false
    END
    AND jsonb_typeof(stats -> 'storedCount') = 'number'
    AND CASE
      WHEN stats ->> 'storedCount' ~ '^[0-9]+$'
        AND stats ->> 'rawCount' ~ '^[0-9]+$'
        AND decimation ->> 'targetCount' ~ '^[0-9]+$'
      THEN (stats ->> 'storedCount')::numeric >= 1
        AND (stats ->> 'storedCount')::numeric <= 2000000
        AND (stats ->> 'storedCount')::numeric
          <= (stats ->> 'rawCount')::numeric
        AND (stats ->> 'storedCount')::numeric
          <= (decimation ->> 'targetCount')::numeric
        AND (decimation ->> 'method' <> 'none'
          OR (stats ->> 'storedCount')::numeric
            = (stats ->> 'rawCount')::numeric)
      ELSE false
    END
    AND jsonb_typeof(stats -> 'minEasting') = 'number'
    AND jsonb_typeof(stats -> 'maxEasting') = 'number'
    AND jsonb_typeof(stats -> 'minNorthing') = 'number'
    AND jsonb_typeof(stats -> 'maxNorthing') = 'number'
    AND jsonb_typeof(stats -> 'minElevation') = 'number'
    AND jsonb_typeof(stats -> 'maxElevation') = 'number'
    AND CASE
      WHEN stats ->> 'minEasting'
          ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
        AND stats ->> 'maxEasting'
          ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
        AND stats ->> 'minNorthing'
          ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
        AND stats ->> 'maxNorthing'
          ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
        AND stats ->> 'minElevation'
          ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
        AND stats ->> 'maxElevation'
          ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
      THEN (stats ->> 'minEasting')::numeric
          <= (stats ->> 'maxEasting')::numeric
        AND (stats ->> 'minNorthing')::numeric
          <= (stats ->> 'maxNorthing')::numeric
        AND (stats ->> 'minElevation')::numeric
          <= (stats ->> 'maxElevation')::numeric
      ELSE false
    END
    AND jsonb_typeof(stats -> 'classCounts') = 'object'
    AND jsonb_typeof(stats -> 'unclassified') = 'boolean'
    AND jsonb_typeof(stats -> 'hasIntensity') = 'boolean'
  ), false));

-- Product params/results structural CHECKs. Deep shape
-- (cells, section points) is trigger-judged below.
ALTER TABLE public.cloud_products
  DROP CONSTRAINT IF EXISTS cloud_products_params_check;
ALTER TABLE public.cloud_products
  ADD CONSTRAINT cloud_products_params_check
  CHECK (coalesce((
    CASE
      WHEN kind = 'dtm-grid' THEN
        jsonb_typeof(dtm_params) = 'object'
        AND (dtm_params - 'cellSizeM' - 'cellRule'
          - 'groundSelection' - 'groundCellSizeM') = '{}'::jsonb
        AND jsonb_typeof(dtm_params -> 'cellSizeM') = 'number'
        AND CASE
          WHEN dtm_params ->> 'cellSizeM'
            ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
          THEN (dtm_params ->> 'cellSizeM')::numeric > 0
          ELSE false
        END
        AND dtm_params ->> 'cellRule' IN ('min', 'mean', 'median')
        AND dtm_params ->> 'groundSelection' IN (
          'ground-class', 'lowest-in-cell', 'all-points')
        AND CASE
          WHEN dtm_params ->> 'groundSelection' = 'lowest-in-cell'
          THEN jsonb_typeof(dtm_params -> 'groundCellSizeM') = 'number'
            AND CASE
              WHEN dtm_params ->> 'groundCellSizeM'
                ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
              THEN (dtm_params ->> 'groundCellSizeM')::numeric > 0
              ELSE false
            END
          ELSE jsonb_typeof(dtm_params -> 'groundCellSizeM') = 'null'
        END
        AND jsonb_typeof(dtm_result) = 'object'
        AND (dtm_result - 'originEasting' - 'originNorthing'
          - 'cellSizeM' - 'columns' - 'rows' - 'cells'
          - 'emptyCellCount' - 'inputPointCount'
          - 'groundPointCount') = '{}'::jsonb
        AND jsonb_typeof(dtm_result -> 'originEasting') = 'number'
        AND jsonb_typeof(dtm_result -> 'originNorthing') = 'number'
        AND jsonb_typeof(dtm_result -> 'cellSizeM') = 'number'
        AND jsonb_typeof(dtm_result -> 'columns') = 'number'
        AND jsonb_typeof(dtm_result -> 'rows') = 'number'
        AND jsonb_typeof(dtm_result -> 'emptyCellCount') = 'number'
        AND jsonb_typeof(dtm_result -> 'inputPointCount') = 'number'
        AND jsonb_typeof(dtm_result -> 'groundPointCount') = 'number'
        AND jsonb_typeof(dtm_result -> 'cells') = 'array'
        AND jsonb_array_length(dtm_result -> 'cells') <= 1000000
      WHEN kind = 'cross-section' THEN
        jsonb_typeof(section_params) = 'object'
        AND (section_params - 'line' - 'stripWidthM'
          - 'groundSelection' - 'groundCellSizeM') = '{}'::jsonb
        AND jsonb_typeof(section_params -> 'line') = 'array'
        AND jsonb_array_length(section_params -> 'line')
          BETWEEN 2 AND 10000
        AND jsonb_typeof(section_params -> 'stripWidthM') = 'number'
        AND CASE
          WHEN section_params ->> 'stripWidthM'
            ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
          THEN (section_params ->> 'stripWidthM')::numeric > 0
          ELSE false
        END
        AND section_params ->> 'groundSelection' IN (
          'ground-class', 'lowest-in-cell', 'all-points')
        AND CASE
          WHEN section_params ->> 'groundSelection'
            = 'lowest-in-cell'
          THEN jsonb_typeof(
            section_params -> 'groundCellSizeM') = 'number'
            AND CASE
              WHEN section_params ->> 'groundCellSizeM'
                ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
              THEN (section_params ->> 'groundCellSizeM')::numeric > 0
              ELSE false
            END
          ELSE jsonb_typeof(
            section_params -> 'groundCellSizeM') = 'null'
        END
        AND jsonb_typeof(section_result) = 'object'
        AND (section_result - 'points' - 'inputPointCount'
          - 'lengthM') = '{}'::jsonb
        AND jsonb_typeof(section_result -> 'inputPointCount')
          = 'number'
        AND jsonb_typeof(section_result -> 'lengthM') = 'number'
        AND jsonb_typeof(section_result -> 'points') = 'array'
        AND jsonb_array_length(section_result -> 'points') <= 50000
      ELSE false
    END
  ), false));

-- ---------------------------------------------------------------------------
-- Indexes — the local Dexie v17 index list
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS point_clouds_project_id_idx
  ON public.point_clouds (project_id);
CREATE INDEX IF NOT EXISTS point_clouds_dataset_id_idx
  ON public.point_clouds (dataset_id);
CREATE INDEX IF NOT EXISTS point_clouds_created_at_idx
  ON public.point_clouds (created_at);
CREATE INDEX IF NOT EXISTS point_clouds_dataset_created_at_idx
  ON public.point_clouds (dataset_id, created_at);
CREATE INDEX IF NOT EXISTS cloud_products_project_id_idx
  ON public.cloud_products (project_id);
CREATE INDEX IF NOT EXISTS cloud_products_dataset_id_idx
  ON public.cloud_products (dataset_id);
CREATE INDEX IF NOT EXISTS cloud_products_cloud_id_idx
  ON public.cloud_products (cloud_id);
CREATE INDEX IF NOT EXISTS cloud_products_created_at_idx
  ON public.cloud_products (created_at);
CREATE INDEX IF NOT EXISTS cloud_products_dataset_created_at_idx
  ON public.cloud_products (dataset_id, created_at);
CREATE INDEX IF NOT EXISTS cloud_products_cloud_created_at_idx
  ON public.cloud_products (cloud_id, created_at);

-- ---------------------------------------------------------------------------
-- Row Level Security — mirror of the local matrix (PS-20 §6)
-- ---------------------------------------------------------------------------
-- Helpers (is_dataset_member / has_dataset_role /
-- project_is_archived / dataset_is_archived) come from 0001.

ALTER TABLE public.point_clouds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cloud_products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS point_clouds_select_member
  ON public.point_clouds;
CREATE POLICY point_clouds_select_member ON public.point_clouds
  FOR SELECT USING (public.is_dataset_member(dataset_id));

DROP POLICY IF EXISTS point_clouds_insert_admin_engineer
  ON public.point_clouds;
CREATE POLICY point_clouds_insert_admin_engineer
  ON public.point_clouds
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND created_by = auth.uid()
    AND NOT public.project_is_archived(project_id)
    AND NOT public.dataset_is_archived(dataset_id)
  );

DROP POLICY IF EXISTS cloud_products_select_member
  ON public.cloud_products;
CREATE POLICY cloud_products_select_member ON public.cloud_products
  FOR SELECT USING (public.is_dataset_member(dataset_id));

DROP POLICY IF EXISTS cloud_products_insert_admin_engineer
  ON public.cloud_products;
CREATE POLICY cloud_products_insert_admin_engineer
  ON public.cloud_products
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND created_by = auth.uid()
    AND NOT public.project_is_archived(project_id)
    AND NOT public.dataset_is_archived(dataset_id)
  );

-- Update / delete: NO POLICY AT ALL (immutable records).

-- ---------------------------------------------------------------------------
-- Cross-row rules triggers (D-270/D-277/D-281, FR-06)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_point_cloud_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_dataset public.datasets%ROWTYPE;
  v_key text;
  v_value jsonb;
  v_total bigint := 0;
  v_classified bigint := 0;
BEGIN
  -- Timestamp sanity (PS-14 B1 pattern), created + captured.
  IF NEW.created_at < timestamptz '2020-01-01 00:00:00+00'
      OR NEW.created_at > now() + interval '48 hours' THEN
    RAISE EXCEPTION
      'point_clouds created_at % is outside the declared sanity bounds',
      NEW.created_at;
  END IF;
  IF NEW.captured_at IS NOT NULL
      AND NEW.captured_at > now() + interval '48 hours' THEN
    RAISE EXCEPTION
      'point_clouds captured_at % is outside the declared sanity bounds',
      NEW.captured_at;
  END IF;
  SELECT * INTO v_dataset
  FROM public.datasets d WHERE d.id = NEW.dataset_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'point_clouds dataset % does not exist',
      NEW.dataset_id;
  END IF;
  -- D-270/D-281: point-cloud dataset, named project,
  -- declared CRS equal to the record CRS.
  IF v_dataset.type <> 'point-cloud' THEN
    RAISE EXCEPTION
      'point_clouds dataset is not a point-cloud dataset (D-270)';
  END IF;
  IF v_dataset.project_id <> NEW.project_id THEN
    RAISE EXCEPTION
      'point_clouds dataset belongs to another project';
  END IF;
  IF v_dataset.crs IS NULL
      OR v_dataset.crs ->> 'id' IS DISTINCT FROM NEW.crs THEN
    RAISE EXCEPTION
      'point_clouds CRS does not match the dataset declared CRS (D-281)';
  END IF;
  -- Geographic grid decimation assumes metres over
  -- degrees: refused by name (none/seeded stay allowed).
  IF NEW.crs = 'EPSG:4326'
      AND NEW.decimation ->> 'method'
        IN ('grid-closest', 'grid-lowest') THEN
    RAISE EXCEPTION
      'cloud-geographic-crs: grid decimation assumes metres, EPSG:4326 is degrees';
  END IF;
  -- D-277: classCounts describe the cloud as received:
  -- ASPRS keys 0..255, counts sum to rawCount, and the
  -- unclassified mark agrees (0/1 are not classified).
  -- Guarded casts, NULL-safe (missing key = SQL NULL,
  -- IS DISTINCT FROM / coalesce so it cannot slip past
  -- an IF as NULL): BEFORE triggers run before CHECKs.
  IF jsonb_typeof(NEW.stats -> 'classCounts')
        IS DISTINCT FROM 'object'
      OR jsonb_typeof(NEW.stats -> 'rawCount')
        IS DISTINCT FROM 'number'
      OR coalesce(NEW.stats ->> 'rawCount' !~ '^[0-9]+$', true) THEN
    RAISE EXCEPTION 'point_clouds stats shape is invalid';
  END IF;
  FOR v_key, v_value IN
    SELECT * FROM jsonb_each(NEW.stats -> 'classCounts')
  LOOP
    IF v_key !~ '^(0|[1-9][0-9]{0,2})$' OR v_key::integer > 255
        OR jsonb_typeof(v_value) <> 'number'
        OR v_value::text !~ '^[0-9]+$' THEN
      RAISE EXCEPTION
        'point_clouds stats.classCounts entry % is invalid', v_key;
    END IF;
    v_total := v_total + (v_value::text)::bigint;
    IF v_key NOT IN ('0', '1') THEN
      v_classified := v_classified + (v_value::text)::bigint;
    END IF;
  END LOOP;
  IF v_total <> (NEW.stats ->> 'rawCount')::bigint THEN
    RAISE EXCEPTION
      'point_clouds stats.classCounts must sum to rawCount';
  END IF;
  IF jsonb_typeof(NEW.stats -> 'unclassified')
        IS DISTINCT FROM 'boolean'
      OR (NEW.stats ->> 'unclassified')::boolean
        <> (v_classified = 0) THEN
    RAISE EXCEPTION
      'point_clouds stats.unclassified does not agree with classCounts (D-277)';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_point_clouds_rules ON public.point_clouds;
CREATE TRIGGER trg_point_clouds_rules
  BEFORE INSERT ON public.point_clouds
  FOR EACH ROW EXECUTE FUNCTION public.enforce_point_cloud_rules();

CREATE OR REPLACE FUNCTION public.enforce_cloud_product_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_dataset public.datasets%ROWTYPE;
  v_cloud public.point_clouds%ROWTYPE;
  v_cell jsonb;
  v_empty bigint := 0;
  v_point jsonb;
  v_vertex jsonb;
  v_prev_e double precision;
  v_prev_n double precision;
  v_length double precision := 0;
  v_key text;
  v_value jsonb;
  v_classified bigint := 0;
  v_selection text;
  v_expected_warning boolean;
  v_prev_chainage double precision;
BEGIN
  IF NEW.created_at < timestamptz '2020-01-01 00:00:00+00'
      OR NEW.created_at > now() + interval '48 hours' THEN
    RAISE EXCEPTION
      'cloud_products created_at % is outside the declared sanity bounds',
      NEW.created_at;
  END IF;
  SELECT * INTO v_dataset
  FROM public.datasets d WHERE d.id = NEW.dataset_id;
  IF NOT FOUND OR v_dataset.type <> 'point-cloud'
      OR v_dataset.project_id <> NEW.project_id THEN
    RAISE EXCEPTION
      'cloud_products dataset is not a point-cloud dataset in the named project (D-270)';
  END IF;
  IF v_dataset.crs IS NULL
      OR v_dataset.crs ->> 'id' IS DISTINCT FROM NEW.crs THEN
    RAISE EXCEPTION
      'cloud_products CRS does not match the dataset declared CRS (D-281)';
  END IF;
  -- FR-06: the product names a real cloud in the same
  -- project/dataset, with the same original hash, CRS
  -- and height kind — no undocumented source.
  SELECT * INTO v_cloud
  FROM public.point_clouds c WHERE c.id = NEW.cloud_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cloud_products cloud % does not exist',
      NEW.cloud_id;
  END IF;
  IF v_cloud.project_id <> NEW.project_id
      OR v_cloud.dataset_id <> NEW.dataset_id THEN
    RAISE EXCEPTION
      'cloud_products cloud belongs to another project/dataset';
  END IF;
  IF v_cloud.original_hash <> NEW.original_hash THEN
    RAISE EXCEPTION
      'cloud_products original_hash does not match the source cloud (FR-06)';
  END IF;
  IF v_cloud.crs <> NEW.crs
      OR v_cloud.height_kind <> NEW.height_kind THEN
    RAISE EXCEPTION
      'cloud_products CRS/height kind do not match the source cloud (D-281)';
  END IF;
  -- Derive/grid assumes metres: degrees refuse by name.
  IF NEW.crs = 'EPSG:4326' THEN
    RAISE EXCEPTION
      'cloud-geographic-crs: DTM/section derivation assumes metres, EPSG:4326 is degrees';
  END IF;
  -- D-277: unclassified_warning is DERIVED from the
  -- source cloud classCounts (only ASPRS 0/1 = effectively
  -- unclassified) or an all-points ground selection; a
  -- product cannot claim classified over 0/1-only counts.
  IF jsonb_typeof(v_cloud.stats -> 'classCounts')
        IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'cloud_products source cloud stats are invalid';
  END IF;
  FOR v_key, v_value IN
    SELECT * FROM jsonb_each(v_cloud.stats -> 'classCounts')
  LOOP
    IF v_key NOT IN ('0', '1')
        AND jsonb_typeof(v_value) = 'number'
        AND v_value::text ~ '^[0-9]+$' THEN
      v_classified := v_classified + (v_value::text)::bigint;
    END IF;
  END LOOP;
  v_selection := CASE WHEN NEW.kind = 'dtm-grid'
    THEN NEW.dtm_params ->> 'groundSelection'
    ELSE NEW.section_params ->> 'groundSelection' END;
  v_expected_warning := (v_classified = 0)
    OR v_selection = 'all-points';
  IF NEW.unclassified_warning <> v_expected_warning THEN
    RAISE EXCEPTION
      'cloud_products unclassified_warning must be % for this source cloud and ground selection (D-277)',
      v_expected_warning;
  END IF;
  IF NEW.kind = 'dtm-grid' THEN
    -- D-284 deep shape: dims, cell count, empty cells
    -- declared (null), counts ordered. Guarded casts.
    -- NULL-safe guards: a missing key is SQL NULL and
    -- must raise, not slip past the IF as NULL.
    IF jsonb_typeof(NEW.dtm_result -> 'columns')
          IS DISTINCT FROM 'number'
        OR coalesce(NEW.dtm_result ->> 'columns' !~ '^[0-9]+$', true)
        OR jsonb_typeof(NEW.dtm_result -> 'rows')
          IS DISTINCT FROM 'number'
        OR coalesce(NEW.dtm_result ->> 'rows' !~ '^[0-9]+$', true)
        OR jsonb_typeof(NEW.dtm_result -> 'cells')
          IS DISTINCT FROM 'array'
        OR jsonb_typeof(NEW.dtm_result -> 'emptyCellCount')
          IS DISTINCT FROM 'number'
        OR coalesce(
          NEW.dtm_result ->> 'emptyCellCount' !~ '^[0-9]+$', true)
        OR jsonb_typeof(NEW.dtm_result -> 'inputPointCount')
          IS DISTINCT FROM 'number'
        OR coalesce(
          NEW.dtm_result ->> 'inputPointCount' !~ '^[0-9]+$', true)
        OR jsonb_typeof(NEW.dtm_result -> 'groundPointCount')
          IS DISTINCT FROM 'number'
        OR coalesce(
          NEW.dtm_result ->> 'groundPointCount' !~ '^[0-9]+$', true)
        OR jsonb_typeof(NEW.dtm_result -> 'cellSizeM')
          IS DISTINCT FROM 'number'
        OR jsonb_typeof(NEW.dtm_result -> 'originEasting')
          IS DISTINCT FROM 'number'
        OR jsonb_typeof(NEW.dtm_result -> 'originNorthing')
          IS DISTINCT FROM 'number'
        OR jsonb_typeof(NEW.dtm_params -> 'cellSizeM')
          IS DISTINCT FROM 'number'
    THEN
      RAISE EXCEPTION 'cloud_products dtm_result shape is invalid';
    END IF;
    IF (NEW.dtm_result ->> 'columns')::bigint < 1
        OR (NEW.dtm_result ->> 'rows')::bigint < 1
        OR (NEW.dtm_result ->> 'columns')::bigint
          * (NEW.dtm_result ->> 'rows')::bigint > 1000000
        OR jsonb_array_length(NEW.dtm_result -> 'cells')
          <> (NEW.dtm_result ->> 'columns')::bigint
            * (NEW.dtm_result ->> 'rows')::bigint
        OR (NEW.dtm_result ->> 'cellSizeM')::numeric
          <> (NEW.dtm_params ->> 'cellSizeM')::numeric
        OR (NEW.dtm_result ->> 'inputPointCount')::bigint < 1
        OR (NEW.dtm_result ->> 'inputPointCount')::bigint > 2000000
        OR coalesce(
          v_cloud.stats ->> 'storedCount' !~ '^[0-9]+$', true)
        OR (NEW.dtm_result ->> 'inputPointCount')::bigint
          > (v_cloud.stats ->> 'storedCount')::bigint
        OR (NEW.dtm_result ->> 'groundPointCount')::bigint < 1
        OR (NEW.dtm_result ->> 'groundPointCount')::bigint
          > (NEW.dtm_result ->> 'inputPointCount')::bigint THEN
      RAISE EXCEPTION
        'cloud_products dtm_result bounds are invalid (D-272/D-284)';
    END IF;
    FOR v_cell IN
      SELECT * FROM jsonb_array_elements(NEW.dtm_result -> 'cells')
    LOOP
      IF jsonb_typeof(v_cell) = 'null' THEN
        v_empty := v_empty + 1;
      ELSIF jsonb_typeof(v_cell) <> 'number' THEN
        RAISE EXCEPTION
          'cloud_products dtm cells must be numbers or null (D-284)';
      END IF;
    END LOOP;
    IF v_empty <> (NEW.dtm_result ->> 'emptyCellCount')::bigint THEN
      RAISE EXCEPTION
        'cloud_products dtm emptyCellCount does not count the null cells (D-284)';
    END IF;
    IF v_empty = jsonb_array_length(NEW.dtm_result -> 'cells') THEN
      RAISE EXCEPTION
        'cloud_products dtm cells must not be all empty (D-284)';
    END IF;
  ELSE
    -- D-283 deep shape: line length, points on the line
    -- inside the strip, classes 0..255.
    IF jsonb_typeof(NEW.section_params -> 'line')
          IS DISTINCT FROM 'array'
        OR jsonb_typeof(NEW.section_result -> 'points')
          IS DISTINCT FROM 'array'
        OR jsonb_typeof(NEW.section_result -> 'lengthM')
          IS DISTINCT FROM 'number'
        OR jsonb_typeof(NEW.section_result -> 'inputPointCount')
          IS DISTINCT FROM 'number'
        OR coalesce(
          NEW.section_result ->> 'inputPointCount' !~ '^[0-9]+$',
          true)
        OR jsonb_typeof(NEW.section_params -> 'stripWidthM')
          IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION
        'cloud_products section shape is invalid';
    END IF;
    FOR v_vertex IN
      SELECT * FROM jsonb_array_elements(NEW.section_params -> 'line')
    LOOP
      IF jsonb_typeof(v_vertex) IS DISTINCT FROM 'array'
          OR jsonb_array_length(v_vertex) <> 2
          OR jsonb_typeof(v_vertex -> 0) IS DISTINCT FROM 'number'
          OR jsonb_typeof(v_vertex -> 1) IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION
          'cloud_products section line vertices must be [easting, northing] pairs';
      END IF;
      IF v_prev_e IS NOT NULL THEN
        v_length := v_length + sqrt(
          power((v_vertex ->> 0)::double precision - v_prev_e, 2)
          + power((v_vertex ->> 1)::double precision - v_prev_n, 2));
      END IF;
      v_prev_e := (v_vertex ->> 0)::double precision;
      v_prev_n := (v_vertex ->> 1)::double precision;
    END LOOP;
    IF v_length <= 0
        OR abs((NEW.section_result ->> 'lengthM')::double precision
          - v_length) > 0.000001 * greatest(1, v_length)
        OR (NEW.section_result ->> 'inputPointCount')::bigint < 1
        OR (NEW.section_result ->> 'inputPointCount')::bigint
          > 2000000
        OR coalesce(
          v_cloud.stats ->> 'storedCount' !~ '^[0-9]+$', true)
        OR (NEW.section_result ->> 'inputPointCount')::bigint
          > (v_cloud.stats ->> 'storedCount')::bigint THEN
      RAISE EXCEPTION
        'cloud_products section length/count bounds are invalid (D-283)';
    END IF;
    FOR v_point IN
      SELECT * FROM jsonb_array_elements(NEW.section_result -> 'points')
    LOOP
      IF jsonb_typeof(v_point) IS DISTINCT FROM 'object'
          OR (v_point - 'chainageM' - 'offsetM' - 'elevation'
            - 'classification') <> '{}'::jsonb
          OR jsonb_typeof(v_point -> 'chainageM')
            IS DISTINCT FROM 'number'
          OR jsonb_typeof(v_point -> 'offsetM')
            IS DISTINCT FROM 'number'
          OR jsonb_typeof(v_point -> 'elevation')
            IS DISTINCT FROM 'number'
          OR jsonb_typeof(v_point -> 'classification')
            IS DISTINCT FROM 'number'
          OR coalesce(
            v_point ->> 'classification' !~ '^[0-9]{1,3}$', true)
          OR (v_point ->> 'classification')::integer > 255
          OR (v_point ->> 'chainageM')::double precision < 0
          OR (v_point ->> 'chainageM')::double precision
            > v_length + 0.000001
          OR (v_prev_chainage IS NOT NULL
            AND (v_point ->> 'chainageM')::double precision
              < v_prev_chainage)
          OR abs((v_point ->> 'offsetM')::double precision)
            > (NEW.section_params ->> 'stripWidthM')::double precision
              / 2 + 0.000001 THEN
        RAISE EXCEPTION
          'cloud_products section point lies outside the line/strip or out of chainage order (D-283)';
      END IF;
      v_prev_chainage :=
        (v_point ->> 'chainageM')::double precision;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cloud_products_rules
  ON public.cloud_products;
CREATE TRIGGER trg_cloud_products_rules
  BEFORE INSERT ON public.cloud_products
  FOR EACH ROW EXECUTE FUNCTION public.enforce_cloud_product_rules();

-- ---------------------------------------------------------------------------
-- CHECK widening (D-287 export kinds + report type)
-- ---------------------------------------------------------------------------

ALTER TABLE public.exports
  DROP CONSTRAINT IF EXISTS exports_kind_check;
ALTER TABLE public.exports
  ADD CONSTRAINT exports_kind_check
  CHECK (kind IN (
    'points', 'observations', 'traverse-runs', 'qa-runs', 'qa-issues',
    'leveling-runs', 'stakeout-runs', 'surface-triangles',
    'surface-contours', 'volume-records', 'tasks',
    'cloud-xyz', 'cloud-section'));

ALTER TABLE public.reports
  DROP CONSTRAINT IF EXISTS reports_report_type_check;
ALTER TABLE public.reports
  ADD CONSTRAINT reports_report_type_check
  CHECK (report_type IN (
    'coordinate-table', 'qa', 'traverse', 'leveling', 'stakeout',
    'surface', 'volume', 'field-day', 'point-cloud'));

-- ---------------------------------------------------------------------------
-- Audit consistency: know point clouds (0011 function, extended)
-- ---------------------------------------------------------------------------
-- Body is the 0011 function verbatim plus the cloud.*
-- binding and the two tables in the dataset-join list.
-- enforce_task_field_audit (Field vocabulary, D-230) is
-- deliberately NOT replaced: cloud.* is not field work.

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
  v_cloud public.point_clouds%ROWTYPE;
  v_product public.cloud_products%ROWTYPE;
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
  -- the same actor (PS-16, unchanged).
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
  -- the same actor (PS-17, unchanged).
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
  -- Cloud audit rows must correspond to a real cloud /
  -- product by the same actor (PS-20 D-280): audit cannot
  -- be forged for a record that does not exist. Omission
  -- remains possible and is declared in the header.
  IF NEW.action = 'cloud.import' THEN
    IF NEW.table_name <> 'point_clouds' OR NEW.record_id IS NULL THEN
      RAISE EXCEPTION
        'audit_log cloud.import must name its point_clouds row';
    END IF;
    SELECT * INTO v_cloud
    FROM public.point_clouds r WHERE r.id = NEW.record_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION
        'audit_log cloud.import names a point cloud that does not exist';
    END IF;
    IF v_cloud.created_by <> NEW.actor THEN
      RAISE EXCEPTION
        'audit_log cloud.import actor does not match the cloud actor';
    END IF;
  END IF;
  IF NEW.action = 'cloud.derive' THEN
    IF NEW.table_name <> 'cloud_products' OR NEW.record_id IS NULL THEN
      RAISE EXCEPTION
        'audit_log cloud.derive must name its cloud_products row';
    END IF;
    SELECT * INTO v_product
    FROM public.cloud_products r WHERE r.id = NEW.record_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION
        'audit_log cloud.derive names a cloud product that does not exist';
    END IF;
    IF v_product.created_by <> NEW.actor THEN
      RAISE EXCEPTION
        'audit_log cloud.derive actor does not match the product actor';
    END IF;
  END IF;

  PERFORM public.enforce_task_field_audit(
    NEW.action, NEW.table_name, NEW.record_id,
    NEW.actor, NEW.project_id, NEW.details);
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
    ELSIF NEW.table_name IN ('tasks', 'task_events',
        'field_notes', 'field_checks') THEN
      EXECUTE format(
        'SELECT r.project_id FROM public.%I r WHERE r.id = $1',
        NEW.table_name)
      INTO v_project USING NEW.record_id;
    ELSIF NEW.table_name IN ('points', 'observations', 'imports',
        'traverses', 'leveling_runs', 'qa_runs', 'qa_issues', 'exports',
        'reports', 'review_records', 'stakeout_runs', 'surfaces',
        'volumes', 'point_clouds', 'cloud_products') THEN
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
  ON public.point_clouds, public.cloud_products
  TO anon, authenticated;

-- SECURITY DEFINER trigger functions are NOT public API
-- (0011 M3 pattern): revoke EXECUTE from PUBLIC/anon.
REVOKE EXECUTE ON FUNCTION public.enforce_point_cloud_rules()
  FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.enforce_cloud_product_rules()
  FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.enforce_audit_consistency()
  FROM PUBLIC, anon;

-- Verification (run after applying, owner-present; expect
-- rowsecurity = true and 2 policies on each new table;
-- both rule triggers present; widened CHECKs present;
-- NO cloud points table, NO storage bucket):
--   SELECT tablename, rowsecurity FROM pg_tables
--   WHERE schemaname = 'public'
--     AND tablename IN ('point_clouds', 'cloud_products');
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public'
--     AND tablename IN ('point_clouds', 'cloud_products');
--   SELECT tgname FROM pg_trigger
--   WHERE tgrelid IN ('public.point_clouds'::regclass,
--     'public.cloud_products'::regclass)
--     AND NOT tgisinternal;
--   SELECT conname FROM pg_constraint
--   WHERE conname IN ('datasets_type_check',
--     'exports_kind_check', 'reports_report_type_check',
--     'point_clouds_decimation_check',
--     'point_clouds_stats_check',
--     'point_clouds_format_version_check',
--     'point_clouds_file_name_check',
--     'cloud_products_params_check');
-- Live-matrix probes (owner-present, after applying;
-- each must be REFUSED unless marked allowed):
--   1. Field insert point_clouds / cloud_products -> refused.
--   2. Engineer insert into archived dataset -> refused.
--   3. Cloud into a field-type dataset -> refused (trigger).
--   4. Cloud CRS <> dataset CRS -> refused (trigger).
--   5. points_local_only = false -> refused (CHECK).
--   6. original_hash uppercase/short -> refused (CHECK).
--   7. Product with hash <> cloud hash -> refused.
--   8. Product naming another dataset's cloud -> refused.
--   9. Audit cloud.import naming nonexistent/other-actor
--      cloud -> refused; Field cloud.import -> refused.
--  10. Update/delete point_clouds as member -> refused
--      (no policy); member select -> allowed.
--  11. Product unclassified_warning=false over a cloud
--      whose classCounts are only 0/1, or over all-points
--      -> refused (trigger); warning=true there -> allowed.
--  12. EPSG:4326 product, or EPSG:4326 grid decimation
--      -> refused (trigger); EPSG:4326 none/seeded cloud
--      -> allowed.
--  13. groundCellSizeM <= 0, missing dtm origin/columns,
--      missing section point key, LAS format_version NULL
--      -> refused (CHECK/trigger NULL-parity).
-- ============================================================================
-- End of migration 0012 (draft — not applied).
-- ============================================================================
