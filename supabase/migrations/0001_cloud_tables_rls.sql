-- ============================================================================
-- SURVEM cloud migration 0001 — Postgres tables + RLS policies
-- ============================================================================
-- DRAFT — NOT YET APPLIED. Nothing in this file has been run against the
-- live Supabase project. Apply it only when the owner says so, from the
-- Supabase dashboard SQL editor (or `supabase db push`), then run the
-- checks in docs/CLOUD-RLS-TEST-PLAN.md.
--
-- Auth: the app uses the ANON key only. There is NO service_role key
-- anywhere in this file, in the app, or in any file this migration
-- references. service_role bypasses RLS and must never be used by the
-- app, the browser, or any client. Do not add it here.
--
-- Source of truth: the local model (lib/types.ts, Dexie schema v4 in
-- lib/db.ts) and the approved specs SURVEM-PS-01 §6.3 (matrix D-04) and
-- SURVEM-PS-02 §6.5 (points/observations extension). The intended
-- design is docs/AUTH-RLS-STRATEGY.md; this file implements it and adds
-- the two PS-02 tables (points, observations) the strategy predates —
-- 6 tables total.
--
-- Mapping notes (local model -> Postgres):
-- * Local timestamps are epoch milliseconds (number). Postgres uses
--   timestamptz. The epoch-ms <-> timestamptz conversion is the app's
--   sync-boundary job and is NOT defined here; this migration only
--   declares the columns.
-- * Local enums are text in the app, so they are text + CHECK here,
--   not native Postgres enums. Extending a closed enum is then a CHECK
--   change in a later migration, matching the spec rule (extension only
--   via spec revision + migration).
-- * `gen_random_uuid()` is built into Postgres 13+; no extension is
--   needed. The app also generates ids client-side (crypto.randomUUID)
--   and sends them; the DEFAULT covers the case where it does not.
--
-- Re-runnable where cheap: CREATE TABLE IF NOT EXISTS, CREATE INDEX
-- IF NOT EXISTS, CREATE OR REPLACE FUNCTION, DROP POLICY IF EXISTS
-- before each CREATE POLICY, DROP TRIGGER IF EXISTS before each
-- CREATE TRIGGER. Limitation: IF NOT EXISTS does NOT alter a table
-- that already exists with a different definition — a schema change
-- after this migration is applied needs a NEW migration file, never
-- an edit of this one.
--
-- RLS helpers are SECURITY DEFINER (see the note above them). They
-- must stay owned by the table owner (postgres in Supabase). Do NOT
-- change their ownership, and do NOT enable FORCE ROW LEVEL SECURITY:
-- FORCE RLS would apply policies even to the owner and break the
-- helpers that read memberships/datasets/projects on the caller's
-- behalf.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) > 0),
  description text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.datasets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (char_length(btrim(name)) > 0),
  type text NOT NULL CHECK (type IN ('field', 'design', 'as-built', 'imported')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  -- D-03: starts at 1, increments only on a documented material change.
  -- The rule is enforced by the app (it cannot tell a material edit
  -- from a metadata edit in a policy); the CHECK only guards the floor.
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  -- Owner of the dataset. Deliberately NOT forced to auth.uid() on
  -- insert: the create form lets an explicit owner win
  -- (components/CreateDatasetForm.tsx). App-managed.
  owner_id uuid NOT NULL,
  -- DatasetSource { kind (required), reference? }. The CHECK mirrors
  -- the local requirement that kind is always present.
  source jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK ((source ->> 'kind') IS NOT NULL AND char_length(btrim(source ->> 'kind')) > 0),
  -- CrsDescriptor { id, name, family, towgs84? } or NULL (no CRS yet).
  -- Recorded only; never used for conversion (PS-02 §4.4).
  crs jsonb,
  source_record_id text,
  derived_from text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'engineer', 'field')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- One membership per user per project (local model: role is per
  -- project; a user holds at most one role in one project).
  CONSTRAINT memberships_project_user_unique UNIQUE (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.points (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  code text NOT NULL CHECK (char_length(btrim(code)) BETWEEN 1 AND 64),
  easting double precision NOT NULL,
  northing double precision NOT NULL,
  -- Z in metres; NULL for a 2D point (D-09).
  elevation double precision,
  height_kind text NOT NULL DEFAULT 'unknown'
    CHECK (height_kind IN ('orthometric', 'ellipsoidal', 'unknown')),
  -- CRS id copied from the dataset at write time; must equal the
  -- dataset's crs (FR-09, enforced by trg_points_crs below).
  crs text NOT NULL,
  description text,
  -- PointAccuracy { sigmaE?, sigmaN?, sigmaH?, fix? } as recorded
  -- (D-08). Shape is validated by the app (§5.3 ranges), not here.
  accuracy jsonb,
  origin text NOT NULL DEFAULT 'manual'
    CHECK (origin IN ('manual', 'imported', 'derived')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  source_record_id text,
  derived_from text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  -- Target point when it exists; NULL is legal — an observation may be
  -- recorded before its point is computed, linked by target_code.
  point_id uuid REFERENCES public.points (id) ON DELETE RESTRICT,
  target_code text NOT NULL CHECK (char_length(btrim(target_code)) BETWEEN 1 AND 64),
  instrument text NOT NULL,
  method text NOT NULL
    CHECK (method IN ('total-station', 'gnss', 'level', 'manual', 'other')),
  -- Raw measurements as name -> finite-number pairs (D-10). Generic
  -- map in PS-02; typed per-method schemas land with the Import spec.
  -- Shape is validated by the app, not here.
  -- NOTE: the column is "values" (quoted) because VALUES is a reserved
  -- word in Postgres; the API/JSON name stays `values`.
  "values" jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Time of the measurement in the field; may differ from created_at.
  measured_at timestamptz NOT NULL,
  notes text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  source_record_id text,
  created_by uuid NOT NULL,
  -- NOTE (D-05): updated_at moves only on archive/unarchive — the
  -- status-only trigger below is what guarantees that.
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor uuid NOT NULL,
  action text NOT NULL,
  table_name text NOT NULL,
  record_id uuid,
  project_id uuid REFERENCES public.projects (id) ON DELETE RESTRICT,
  at timestamptz NOT NULL DEFAULT now(),
  -- Optional payload (e.g. the D-03 changeNote). NOT in the strategy
  -- doc's column list; added so a "documented" change can carry its
  -- documentation. The app decides the shape; nothing here reads it.
  details jsonb
);

-- ---------------------------------------------------------------------------
-- Indexes — the local Dexie v4 index lists (PS-01 §6.2 / PS-02 §6.2),
-- plus the two functional unique indexes that enforce D-04 / D-07.
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS projects_status_idx ON public.projects (status);
CREATE INDEX IF NOT EXISTS projects_created_at_idx ON public.projects (created_at);

CREATE INDEX IF NOT EXISTS datasets_project_id_idx ON public.datasets (project_id);
CREATE INDEX IF NOT EXISTS datasets_status_idx ON public.datasets (status);
CREATE INDEX IF NOT EXISTS datasets_created_at_idx ON public.datasets (created_at);
CREATE INDEX IF NOT EXISTS datasets_project_name_idx ON public.datasets (project_id, name);

-- D-04: dataset name unique within its project, case-insensitive on
-- trimmed names — the same rule the local layer enforces in code
-- (F-01 pattern). Postgres btrim() trims spaces; the local trim()
-- trims all Unicode whitespace, so an exotic-whitespace edge case
-- could differ — the app still normalises names before sending.
CREATE UNIQUE INDEX IF NOT EXISTS datasets_project_name_unique
  ON public.datasets (project_id, lower(btrim(name)));

CREATE INDEX IF NOT EXISTS memberships_project_id_idx ON public.memberships (project_id);
CREATE INDEX IF NOT EXISTS memberships_user_id_idx ON public.memberships (user_id);
CREATE INDEX IF NOT EXISTS memberships_project_user_idx ON public.memberships (project_id, user_id);
CREATE INDEX IF NOT EXISTS memberships_user_project_idx ON public.memberships (user_id, project_id);

CREATE INDEX IF NOT EXISTS points_dataset_id_idx ON public.points (dataset_id);
CREATE INDEX IF NOT EXISTS points_code_idx ON public.points (code);
CREATE INDEX IF NOT EXISTS points_status_idx ON public.points (status);
CREATE INDEX IF NOT EXISTS points_created_at_idx ON public.points (created_at);
CREATE INDEX IF NOT EXISTS points_dataset_code_idx ON public.points (dataset_id, code);
CREATE INDEX IF NOT EXISTS points_dataset_status_idx ON public.points (dataset_id, status);
CREATE INDEX IF NOT EXISTS points_dataset_created_at_idx ON public.points (dataset_id, created_at);
CREATE INDEX IF NOT EXISTS points_dataset_status_created_at_idx
  ON public.points (dataset_id, status, created_at);

-- D-07: point code unique within its dataset, case-insensitive on
-- trimmed codes (1-64 chars). Same btrim caveat as datasets above.
-- This index counts ARCHIVED points too — archived codes still block
-- reuse, which is the current local behaviour. That is the open F-07
-- question: if the owner later decides archived codes become reusable,
-- this must become a partial index (WHERE status = 'active').
CREATE UNIQUE INDEX IF NOT EXISTS points_dataset_code_unique
  ON public.points (dataset_id, lower(btrim(code)));

CREATE INDEX IF NOT EXISTS observations_dataset_id_idx ON public.observations (dataset_id);
CREATE INDEX IF NOT EXISTS observations_point_id_idx ON public.observations (point_id);
CREATE INDEX IF NOT EXISTS observations_target_code_idx ON public.observations (target_code);
CREATE INDEX IF NOT EXISTS observations_status_idx ON public.observations (status);
CREATE INDEX IF NOT EXISTS observations_created_at_idx ON public.observations (created_at);
CREATE INDEX IF NOT EXISTS observations_dataset_point_idx ON public.observations (dataset_id, point_id);
CREATE INDEX IF NOT EXISTS observations_dataset_target_code_idx ON public.observations (dataset_id, target_code);
CREATE INDEX IF NOT EXISTS observations_dataset_created_at_idx ON public.observations (dataset_id, created_at);
CREATE INDEX IF NOT EXISTS observations_dataset_status_created_at_idx
  ON public.observations (dataset_id, status, created_at);

CREATE INDEX IF NOT EXISTS audit_log_actor_idx ON public.audit_log (actor);
CREATE INDEX IF NOT EXISTS audit_log_table_record_idx ON public.audit_log (table_name, record_id);
CREATE INDEX IF NOT EXISTS audit_log_project_id_idx ON public.audit_log (project_id);
CREATE INDEX IF NOT EXISTS audit_log_at_idx ON public.audit_log (at);

-- ---------------------------------------------------------------------------
-- RLS helper functions
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER on purpose: a policy on table X that queries the
-- memberships table would otherwise be subject to the memberships
-- select policy itself (self-reference = infinite recursion in
-- Postgres). These helpers run as the table owner, bypass RLS, and
-- answer only the membership question — they return booleans / a role
-- / an id, never rows. search_path is locked so a caller cannot
-- redirect the unqualified table names. auth.uid() still returns the
-- CALLER's JWT uid inside a SECURITY DEFINER function, so the check
-- is always about the caller, never the owner.

CREATE OR REPLACE FUNCTION public.is_project_member(p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.project_id = p_project_id
      AND m.user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.project_role(p_project_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT m.role FROM public.memberships m
  WHERE m.project_id = p_project_id
    AND m.user_id = auth.uid()
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.has_project_role(p_project_id uuid, p_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.project_id = p_project_id
      AND m.user_id = auth.uid()
      AND m.role = ANY (p_roles)
  );
$$;

-- Bootstrap rule (owner decision 2026-12-04, O-1): a user may create a
-- project only if they hold no memberships at all, or are an admin in
-- at least one project. Engineer/field-only users may not create
-- projects — the same rule the local layer enforces
-- (lib/memberships.ts canCreateProject). SECURITY DEFINER for the same
-- reason as the helpers above: the check must see membership rows
-- regardless of the caller's RLS visibility.
CREATE OR REPLACE FUNCTION public.is_admin_anywhere()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.user_id = auth.uid()
      AND m.role = 'admin'
  );
$$;

CREATE OR REPLACE FUNCTION public.project_is_archived(p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = p_project_id AND p.status = 'archived'
  );
$$;

CREATE OR REPLACE FUNCTION public.dataset_project_id(p_dataset_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT d.project_id FROM public.datasets d WHERE d.id = p_dataset_id;
$$;

CREATE OR REPLACE FUNCTION public.dataset_is_archived(p_dataset_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.datasets d
    WHERE d.id = p_dataset_id AND d.status = 'archived'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_dataset_member(p_dataset_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_project_member(public.dataset_project_id(p_dataset_id));
$$;

CREATE OR REPLACE FUNCTION public.has_dataset_role(p_dataset_id uuid, p_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.has_project_role(public.dataset_project_id(p_dataset_id), p_roles);
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
-- Enabled on all 6 tables. No open policy anywhere: with RLS enabled
-- and no matching policy, a row is invisible (SELECT returns empty,
-- never an error — the AC-07 discipline, server-side) and a write is
-- denied. The `anon` role has no policy at all: unauthenticated
-- requests have auth.uid() = NULL, so every check above fails closed.

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datasets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.points ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

-- --- projects ---------------------------------------------------------------
-- Select: member of the project (any role). Non-members see nothing —
-- not even existence.
DROP POLICY IF EXISTS projects_select_member ON public.projects;
CREATE POLICY projects_select_member ON public.projects
  FOR SELECT USING (public.is_project_member(id));

-- Insert: the local bootstrap rule (owner decision 2026-12-04, O-1):
-- a user may create a project only if they hold no memberships at
-- all, or are an admin in at least one project
-- (lib/memberships.ts canCreateProject). Engineer/field-only users
-- may not create projects. created_by must equal auth.uid().
-- The creator's admin membership row must be written IN THE SAME
-- TRANSACTION by the app (a project never exists without its admin —
-- same rule as the local layer); the policy cannot create it, so a
-- project whose membership insert fails must roll the whole thing back.
-- The NOT EXISTS half works under RLS because a member can read their
-- own membership rows (and a user with none sees none); the admin half
-- is the SECURITY DEFINER helper public.is_admin_anywhere().
DROP POLICY IF EXISTS projects_insert_authenticated ON public.projects;
CREATE POLICY projects_insert_authenticated ON public.projects
  FOR INSERT WITH CHECK (
    auth.uid() IS NOT NULL
    AND created_by = auth.uid()
    AND (
      NOT EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.user_id = auth.uid()
      )
      OR public.is_admin_anywhere()
    )
  );

-- Update: admin member only. The archived-project rule (an archived
-- project can only be edited by unarchiving it, lib/projects.ts:241)
-- lives in trg_projects_update_rules below, not here: a policy cannot
-- compare the old row with the new row.
DROP POLICY IF EXISTS projects_update_admin ON public.projects;
CREATE POLICY projects_update_admin ON public.projects
  FOR UPDATE
  USING (public.has_project_role(id, ARRAY['admin']))
  WITH CHECK (public.has_project_role(id, ARRAY['admin']));

-- Delete: NO POLICY. Archive-only (§5.2) — DELETE is denied for
-- everyone, including admins.

-- --- datasets ---------------------------------------------------------------
-- Select: member of the parent project (any role).
DROP POLICY IF EXISTS datasets_select_member ON public.datasets;
CREATE POLICY datasets_select_member ON public.datasets
  FOR SELECT USING (public.is_project_member(project_id));

-- Insert: admin or engineer member of the parent project, and the
-- parent project must not be archived (F-03 freeze, server-side).
DROP POLICY IF EXISTS datasets_insert_admin_engineer ON public.datasets;
CREATE POLICY datasets_insert_admin_engineer ON public.datasets
  FOR INSERT WITH CHECK (
    public.has_project_role(project_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(project_id)
  );

-- Update: same conditions on the old row (USING) and the new row
-- (WITH CHECK). Covers metadata edits, archive/unarchive, and CRS
-- declaration on an empty dataset. The archived-dataset rule
-- (lib/datasets.ts:336) and the CRS freeze (D-06) live in triggers
-- below — a policy cannot compare old and new rows.
DROP POLICY IF EXISTS datasets_update_admin_engineer ON public.datasets;
CREATE POLICY datasets_update_admin_engineer ON public.datasets
  FOR UPDATE
  USING (
    public.has_project_role(project_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(project_id)
  )
  WITH CHECK (
    public.has_project_role(project_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(project_id)
  );

-- Delete: NO POLICY (archive-only).

-- --- points -----------------------------------------------------------------
-- Select: member of the parent project (any role), via the dataset.
DROP POLICY IF EXISTS points_select_member ON public.points;
CREATE POLICY points_select_member ON public.points
  FOR SELECT USING (public.is_dataset_member(dataset_id));

-- Insert: admin or engineer member; parent project AND parent dataset
-- must not be archived (F-03 / F-08 freeze); created_by = auth.uid().
DROP POLICY IF EXISTS points_insert_admin_engineer ON public.points;
CREATE POLICY points_insert_admin_engineer ON public.points
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(public.dataset_project_id(dataset_id))
    AND NOT public.dataset_is_archived(dataset_id)
    AND created_by = auth.uid()
  );

-- Update: same conditions. Covers field edits and archive/unarchive.
-- The archived-point rule (F-08) and the immutable-fields rule live
-- in trg_points_update_rules below.
DROP POLICY IF EXISTS points_update_admin_engineer ON public.points;
CREATE POLICY points_update_admin_engineer ON public.points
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

-- Delete: NO POLICY (archive-only).

-- --- observations -----------------------------------------------------------
-- Select: member of the parent project (any role), via the dataset.
DROP POLICY IF EXISTS observations_select_member ON public.observations;
CREATE POLICY observations_select_member ON public.observations
  FOR SELECT USING (public.is_dataset_member(dataset_id));

-- Insert: admin or engineer member; parent project AND parent dataset
-- must not be archived (F-03 / F-08 freeze); created_by = auth.uid().
DROP POLICY IF EXISTS observations_insert_admin_engineer ON public.observations;
CREATE POLICY observations_insert_admin_engineer ON public.observations
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND NOT public.project_is_archived(public.dataset_project_id(dataset_id))
    AND NOT public.dataset_is_archived(dataset_id)
    AND created_by = auth.uid()
  );

-- Update: admin or engineer member; same freeze conditions. THIS
-- POLICY ALONE DOES NOT MAKE OBSERVATIONS EDITABLE. D-05 says an
-- observation is immutable raw-measurement evidence: there is no edit
-- operation, only archive/unarchive (a status change). A policy
-- cannot express "only the status column changed" — its WITH CHECK
-- sees only the new row, not the old one — so the restriction lives
-- in trg_observations_status_only below, which raises unless every
-- column except status (and updated_at) is identical. Policy +
-- trigger together implement D-05: the policy answers WHO may
-- archive, the trigger answers WHAT may change.
DROP POLICY IF EXISTS observations_update_admin_engineer ON public.observations;
CREATE POLICY observations_update_admin_engineer ON public.observations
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

-- Delete: NO POLICY (archive-only).

-- --- memberships ------------------------------------------------------------
-- Select: member of the project (any role) — so the UI can show who
-- is on it.
DROP POLICY IF EXISTS memberships_select_member ON public.memberships;
CREATE POLICY memberships_select_member ON public.memberships
  FOR SELECT USING (public.is_project_member(project_id));

-- Insert / update / delete: admin member only. The last-admin guard
-- lives in trg_memberships_rules below (a policy cannot count the
-- remaining admins). user_id validity is the app's job: it must be a
-- real Auth uid — no foreign key to auth.users is created from a
-- migration, by Supabase convention.
DROP POLICY IF EXISTS memberships_insert_admin ON public.memberships;
CREATE POLICY memberships_insert_admin ON public.memberships
  FOR INSERT WITH CHECK (public.has_project_role(project_id, ARRAY['admin']));

DROP POLICY IF EXISTS memberships_update_admin ON public.memberships;
CREATE POLICY memberships_update_admin ON public.memberships
  FOR UPDATE
  USING (public.has_project_role(project_id, ARRAY['admin']))
  WITH CHECK (public.has_project_role(project_id, ARRAY['admin']));

DROP POLICY IF EXISTS memberships_delete_admin ON public.memberships;
CREATE POLICY memberships_delete_admin ON public.memberships
  FOR DELETE USING (public.has_project_role(project_id, ARRAY['admin']));

-- --- audit_log (append-only) ------------------------------------------------
-- Insert: any authenticated user, with actor = auth.uid() — a row
-- cannot be forged for another user. The app writes one row per
-- mutating operation. Note: the policy does NOT require the actor to
-- be a member of project_id, so a non-member could write a row
-- naming a project they are not in (attributable spam, not forgery —
-- actor is always truthful). If that is ever abused, tighten this to
-- require membership; the app is the only writer today.
DROP POLICY IF EXISTS audit_log_insert_authenticated ON public.audit_log;
CREATE POLICY audit_log_insert_authenticated ON public.audit_log
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL AND actor = auth.uid());

-- Select: project admins only (strategy doc). Rows with a NULL
-- project_id match no admin and are therefore unreadable by anyone
-- through the API — fail closed. The app must always set project_id.
DROP POLICY IF EXISTS audit_log_select_admin ON public.audit_log;
CREATE POLICY audit_log_select_admin ON public.audit_log
  FOR SELECT USING (
    project_id IS NOT NULL
    AND public.has_project_role(project_id, ARRAY['admin'])
  );

-- Update / delete: NO POLICY AT ALL. History cannot be rewritten or
-- erased through the API — append-only, as the Security Gate requires.

-- ---------------------------------------------------------------------------
-- Triggers — rules a policy cannot express (old row vs new row)
-- ---------------------------------------------------------------------------
-- Rule triggers compare listed fields explicitly and never updated_at:
-- the set_updated_at trigger below runs independently, so trigger
-- firing order does not matter.

-- Keep updated_at honest on every update (the local layer sets it in
-- code; the trigger covers a client that forgets). NOT on audit_log —
-- it has no updated_at by design.
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_projects_updated_at ON public.projects;
CREATE TRIGGER trg_projects_updated_at
  BEFORE UPDATE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_datasets_updated_at ON public.datasets;
CREATE TRIGGER trg_datasets_updated_at
  BEFORE UPDATE ON public.datasets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_memberships_updated_at ON public.memberships;
CREATE TRIGGER trg_memberships_updated_at
  BEFORE UPDATE ON public.memberships
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_points_updated_at ON public.points;
CREATE TRIGGER trg_points_updated_at
  BEFORE UPDATE ON public.points
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_observations_updated_at ON public.observations;
CREATE TRIGGER trg_observations_updated_at
  BEFORE UPDATE ON public.observations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Projects: created_by never changes; an archived project can only be
-- edited by unarchiving it (lib/projects.ts:241, FR-03).
CREATE OR REPLACE FUNCTION public.enforce_project_update_rules()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.created_by IS DISTINCT FROM NEW.created_by THEN
    RAISE EXCEPTION 'project created_by cannot change';
  END IF;
  IF OLD.status = 'archived' AND NEW.status <> 'active' THEN
    RAISE EXCEPTION 'project % is archived — unarchive it before editing (FR-03)', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_projects_update_rules ON public.projects;
CREATE TRIGGER trg_projects_update_rules
  BEFORE UPDATE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.enforce_project_update_rules();

-- Datasets: project_id never changes (no move operation exists); an
-- archived dataset can only be edited by unarchiving it
-- (lib/datasets.ts:336 — status to 'active' or 'draft'; other fields
-- may change together with the unarchive, exactly as locally).
CREATE OR REPLACE FUNCTION public.enforce_dataset_update_rules()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.project_id IS DISTINCT FROM NEW.project_id THEN
    RAISE EXCEPTION 'dataset project_id cannot change';
  END IF;
  IF OLD.status = 'archived' AND NEW.status NOT IN ('active', 'draft') THEN
    RAISE EXCEPTION 'dataset % is archived — unarchive it before editing', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_datasets_update_rules ON public.datasets;
CREATE TRIGGER trg_datasets_update_rules
  BEFORE UPDATE ON public.datasets
  FOR EACH ROW EXECUTE FUNCTION public.enforce_dataset_update_rules();

-- Datasets: CRS freeze (D-06). Changing a dataset's CRS once points
-- exist would silently reinterpret every coordinate in it, so the
-- local layer rejects it inside the transaction — this trigger is the
-- server-side mirror. Counts ALL points (including archived), the
-- same reading the local data layer uses (PS-02 F-03 fix).
CREATE OR REPLACE FUNCTION public.enforce_dataset_crs_freeze()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.crs IS DISTINCT FROM NEW.crs
     AND EXISTS (SELECT 1 FROM public.points p WHERE p.dataset_id = OLD.id)
  THEN
    RAISE EXCEPTION 'dataset % has points; its CRS is frozen (D-06)', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_datasets_crs_freeze ON public.datasets;
CREATE TRIGGER trg_datasets_crs_freeze
  BEFORE UPDATE ON public.datasets
  FOR EACH ROW EXECUTE FUNCTION public.enforce_dataset_crs_freeze();

-- Points: immutable fields (local updatePoint: id, datasetId, crs,
-- origin, status, createdBy, createdAt cannot change through an edit
-- — lib/points.ts isSamePointEdit; status changes go through the
-- archive/unarchive path only) and the archived-point rule (F-08:
-- an archived point cannot be edited — unarchive it first).
CREATE OR REPLACE FUNCTION public.enforce_point_update_rules()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.dataset_id IS DISTINCT FROM NEW.dataset_id
     OR OLD.crs IS DISTINCT FROM NEW.crs
     OR OLD.origin IS DISTINCT FROM NEW.origin
     OR OLD.created_by IS DISTINCT FROM NEW.created_by
     OR OLD.created_at IS DISTINCT FROM NEW.created_at
  THEN
    RAISE EXCEPTION 'point %: dataset_id, crs, origin, created_by and created_at cannot change', OLD.id;
  END IF;
  IF OLD.status = 'archived' THEN
    IF NEW.status <> 'active' THEN
      RAISE EXCEPTION 'point % is archived — unarchive it before editing (F-08)', OLD.id;
    END IF;
    -- Unarchive only: no other field may change in the same update.
    IF (OLD.code, OLD.easting, OLD.northing, OLD.elevation, OLD.height_kind,
        OLD.description, OLD.accuracy, OLD.source_record_id, OLD.derived_from)
       IS DISTINCT FROM
       (NEW.code, NEW.easting, NEW.northing, NEW.elevation, NEW.height_kind,
        NEW.description, NEW.accuracy, NEW.source_record_id, NEW.derived_from)
    THEN
      RAISE EXCEPTION 'point % is archived — unarchive it before editing (F-08)', OLD.id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_points_update_rules ON public.points;
CREATE TRIGGER trg_points_update_rules
  BEFORE UPDATE ON public.points
  FOR EACH ROW EXECUTE FUNCTION public.enforce_point_update_rules();

-- Points: CRS presence and equality (FR-09). A point's crs must equal
-- the dataset's crs, and a dataset with no CRS takes no points at all.
-- SECURITY DEFINER so the read of datasets does not depend on the
-- caller's RLS visibility (the policy already proved membership).
CREATE OR REPLACE FUNCTION public.enforce_point_crs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_crs text;
BEGIN
  SELECT d.crs ->> 'id' INTO v_crs
  FROM public.datasets d WHERE d.id = NEW.dataset_id;
  IF v_crs IS NULL THEN
    RAISE EXCEPTION 'dataset % has no CRS declared; points cannot be added (FR-09)', NEW.dataset_id;
  END IF;
  IF NEW.crs <> v_crs THEN
    RAISE EXCEPTION 'point crs % does not match dataset crs % (FR-09)', NEW.crs, v_crs;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_points_crs ON public.points;
CREATE TRIGGER trg_points_crs
  BEFORE INSERT OR UPDATE ON public.points
  FOR EACH ROW EXECUTE FUNCTION public.enforce_point_crs();

-- Observations: status-only (D-05). The policy answers WHO may
-- update; this trigger answers WHAT may change. Any difference in a
-- column other than status (and updated_at, maintained separately)
-- raises: measurement fields, target, method, values, measured_at,
-- notes, lineage, creator and created_at are all immutable.
CREATE OR REPLACE FUNCTION public.enforce_observation_status_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (OLD.dataset_id, OLD.point_id, OLD.target_code, OLD.instrument,
      OLD.method, OLD."values", OLD.measured_at, OLD.notes,
      OLD.source_record_id, OLD.created_by, OLD.created_at)
     IS DISTINCT FROM
     (NEW.dataset_id, NEW.point_id, NEW.target_code, NEW.instrument,
      NEW.method, NEW."values", NEW.measured_at, NEW.notes,
      NEW.source_record_id, NEW.created_by, NEW.created_at)
  THEN
    RAISE EXCEPTION 'observations are immutable (D-05): only status may change (archive/unarchive)';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_observations_status_only ON public.observations;
CREATE TRIGGER trg_observations_status_only
  BEFORE UPDATE ON public.observations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_observation_status_only();

-- Memberships: project_id / user_id never change, and the last admin
-- cannot be removed or demoted (same guard as the local layer).
-- NEEDS A LIVE TEST (see docs/CLOUD-RLS-TEST-PLAN.md §5): the logic
-- was reasoned through, not executed — in particular the DELETE path
-- and the concurrent-removal race (two admins removed at once can
-- both pass the check; same TOCTOU class as the local layer, and the
-- app must still check before sending the request).
CREATE OR REPLACE FUNCTION public.enforce_membership_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.project_id IS DISTINCT FROM NEW.project_id
       OR OLD.user_id IS DISTINCT FROM NEW.user_id THEN
      RAISE EXCEPTION 'membership project/user cannot change';
    END IF;
    IF OLD.role = 'admin' AND NEW.role <> 'admin'
       AND NOT EXISTS (
         SELECT 1 FROM public.memberships m
         WHERE m.project_id = OLD.project_id
           AND m.role = 'admin'
           AND m.id <> OLD.id
       )
    THEN
      RAISE EXCEPTION 'cannot demote the last admin of project %', OLD.project_id;
    END IF;
    RETURN NEW;
  ELSE -- DELETE
    IF OLD.role = 'admin'
       AND NOT EXISTS (
         SELECT 1 FROM public.memberships m
         WHERE m.project_id = OLD.project_id
           AND m.role = 'admin'
           AND m.id <> OLD.id
       )
    THEN
      RAISE EXCEPTION 'cannot remove the last admin of project %', OLD.project_id;
    END IF;
    RETURN OLD;
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS trg_memberships_rules ON public.memberships;
CREATE TRIGGER trg_memberships_rules
  BEFORE UPDATE OR DELETE ON public.memberships
  FOR EACH ROW EXECUTE FUNCTION public.enforce_membership_rules();

-- ---------------------------------------------------------------------------
-- Deliberately NOT enforced server-side (app responsibility)
-- ---------------------------------------------------------------------------
-- * D-03 (dataset version): only the app can tell a material change
--   from a metadata edit, so only the app bumps `version`. The CHECK
--   above guards the floor (version >= 1) and nothing more.
-- * D-03 changeNote: "documented" is boundary-only in PS-01/PS-02
--   (note required at the call, not stored). If the app later stores
--   change notes, the natural home is audit_log.details.
-- * Point/observation field validation (§5.3 CRS ranges, sigma
--   0-100 m, elevation -500..9000 m, finite numbers): the app's
--   validators own it. The CHECKs above cover only shape (lengths,
--   enum membership, non-null).
-- * Observation `values` shape (D-10): generic map in PS-02; typed
--   per-method schemas land with the Import spec. No server-side
--   shape check here.
-- * Audit rows are written BY THE APP alongside each mutation — no
--   audit code exists yet. Until the app writes them, audit_log stays
--   empty; that is expected, not a migration failure.
-- * Sync (local Dexie <-> cloud) does not exist yet. This migration
--   creates the cloud half only; nothing here moves, copies, or
--   claims to sync local data.
-- ============================================================================
-- End of migration 0001 (draft).
-- ============================================================================
