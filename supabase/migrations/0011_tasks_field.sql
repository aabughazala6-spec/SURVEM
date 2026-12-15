-- ============================================================================
-- SURVEM cloud migration 0011 — tasks / handoff + field capture
-- ============================================================================
-- SURVEM-PS-18 (decisions D-229–D-250, approved wholesale
-- 2026-12-15). DRAFT — NOT YET APPLIED. Applying it is an
-- owner-present step: Supabase dashboard SQL editor, then
-- the mini RLS matrix (incl. the Field forgery probes).
--
-- DEPLOYMENT ORDER: apply THIS migration BEFORE the PS-18
-- code goes live. If code ships first, sync degrades
-- gracefully: the missing tasks table is detected on fetch,
-- every other entity still syncs, and task/field intents
-- (plus dependents: field-handoff QA issues, tasks exports,
-- field-day reports, field-origin / phone-GPS points, and
-- task/field audit rows) are held by name until 0011 lands.
--
-- D-230 RESTRICTED FLIP OF D-121: Field may now PUSH, but
-- only its own work — own points/observations in field /
-- as-built datasets linked to a task currently assigned to
-- them, own assignee-kind task events, own field notes /
-- checks, the version-only dataset bump its captures
-- caused, and its own audit rows for those actions. Every
-- other Field write remains refused: no design data, no
-- approval/review, no calculation runs, no other member's
-- records, no force, ever. The local predicate
-- (lib/sync-field-push.ts) and the policies/triggers below
-- are two halves of the same rule; neither trusts the other.
--
-- Photos are LOCAL-ONLY in v1 (D-239): no table, no storage
-- bucket, nothing here. Phone GPS (D-238) adds points.gps
-- (jsonb mark: source/accuracy/capturedAt/lat/lon) and the
-- 'field' point origin; GPS into Egypt 1907 stays blocked
-- in the app (D-99) — the cloud cannot judge conversion
-- provenance, declared residual.
--
-- Declared residuals / sync-lag consequences:
-- * Task state/assignee are derived from the event log as
--   it exists IN THE CLOUD at insert time. A legitimate
--   offline transition whose predecessor event has not
--   landed yet can be refused here; the app holds it by
--   name and it lands on a later sync once the predecessor
--   arrives (own-work-first). Concurrent transitions both
--   survive; derivation order is (created_at, id).
-- * Audit omission remains possible (a writer can push a
--   record without its audit row); audit FORGERY for
--   task/field actions is refused by the consistency
--   trigger below.
-- * No subquery in any CHECK (PS-16 lesson, 0A000); jsonb
--   CHECKs are jsonb_typeof-guarded and coalesce(...,false)
--   (PS-17 lesson). Cross-row rules live in triggers.
-- * SECURITY DEFINER helpers, locked search_path, no
--   FORCE ROW LEVEL SECURITY (0001 pattern). Re-runnable
--   where cheap.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL
    REFERENCES public.projects (id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  description text CHECK (description IS NULL
    OR char_length(description) <= 2000),
  assignee_id uuid,
  linked_datasets jsonb NOT NULL DEFAULT '[]'::jsonb,
  checklist jsonb NOT NULL DEFAULT '[]'::jsonb,
  due_at timestamptz,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.task_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL
    REFERENCES public.projects (id) ON DELETE RESTRICT,
  task_id uuid NOT NULL
    REFERENCES public.tasks (id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN (
    'assigned', 'started', 'ready', 'returned', 'done',
    'cancelled', 'checklist')),
  assignee_id uuid,
  checked_item_ids jsonb,
  comment text CHECK (comment IS NULL
    OR char_length(comment) <= 2000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Kind/field pairing (D-234): only 'assigned' carries an
  -- assignee slot (null = team queue, judged in trigger
  -- because the column itself is nullable); only
  -- 'checklist' carries checked ids; returned/cancelled
  -- require a comment.
  CHECK (kind = 'checklist' OR checked_item_ids IS NULL),
  CHECK (kind NOT IN ('returned', 'cancelled')
    OR (comment IS NOT NULL AND char_length(btrim(comment)) > 0))
);

CREATE TABLE IF NOT EXISTS public.field_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL
    REFERENCES public.projects (id) ON DELETE RESTRICT,
  task_id uuid REFERENCES public.tasks (id) ON DELETE RESTRICT,
  dataset_id uuid REFERENCES public.datasets (id) ON DELETE RESTRICT,
  point_id uuid REFERENCES public.points (id) ON DELETE RESTRICT,
  text text NOT NULL CHECK (char_length(btrim(text)) BETWEEN 1 AND 2000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (task_id IS NOT NULL OR dataset_id IS NOT NULL
    OR point_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.field_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL
    REFERENCES public.projects (id) ON DELETE RESTRICT,
  task_id uuid NOT NULL
    REFERENCES public.tasks (id) ON DELETE RESTRICT,
  dataset_id uuid NOT NULL
    REFERENCES public.datasets (id) ON DELETE RESTRICT,
  design_dataset_id uuid NOT NULL
    REFERENCES public.datasets (id) ON DELETE RESTRICT,
  crs text NOT NULL CHECK (char_length(crs) > 0),
  design jsonb NOT NULL,
  as_built jsonb NOT NULL,
  delta_e double precision NOT NULL,
  delta_n double precision NOT NULL,
  horizontal_m double precision NOT NULL
    CHECK (horizontal_m >= 0),
  delta_h double precision,
  delta_h_unavailable_reason text CHECK (
    delta_h_unavailable_reason IS NULL
    OR delta_h_unavailable_reason IN (
      'design-height-missing', 'asbuilt-height-missing',
      'both-heights-missing', 'height-kind-mismatch')),
  height_kind text CHECK (height_kind IS NULL
    OR height_kind IN ('orthometric', 'ellipsoidal', 'unknown')),
  tolerances jsonb NOT NULL,
  verdict text NOT NULL CHECK (verdict IN ('within', 'outside')),
  horizontal_only boolean NOT NULL,
  comment text CHECK (comment IS NULL
    OR char_length(comment) <= 2000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (dataset_id <> design_dataset_id),
  -- Delta-H pairing: exactly one of delta_h / reason.
  CHECK ((delta_h IS NULL)
    <> (delta_h_unavailable_reason IS NULL)),
  CHECK (horizontal_only = (delta_h IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_tasks_project_created
  ON public.tasks (project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_task_events_task_created
  ON public.task_events (task_id, created_at);
CREATE INDEX IF NOT EXISTS idx_task_events_project_created
  ON public.task_events (project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_field_notes_project_created
  ON public.field_notes (project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_field_notes_task
  ON public.field_notes (task_id);
CREATE INDEX IF NOT EXISTS idx_field_checks_dataset_created
  ON public.field_checks (dataset_id, created_at);
CREATE INDEX IF NOT EXISTS idx_field_checks_task_created
  ON public.field_checks (task_id, created_at);

-- jsonb shape CHECKs (separate named constraints, re-runnable;
-- jsonb_typeof-guarded + coalesce false, PS-17 pattern).
ALTER TABLE public.tasks
  DROP CONSTRAINT IF EXISTS tasks_linked_datasets_check;
ALTER TABLE public.tasks
  ADD CONSTRAINT tasks_linked_datasets_check
  CHECK (coalesce((
    jsonb_typeof(linked_datasets) = 'array'
    AND jsonb_array_length(linked_datasets) <= 50
  ), false));

ALTER TABLE public.tasks
  DROP CONSTRAINT IF EXISTS tasks_checklist_check;
ALTER TABLE public.tasks
  ADD CONSTRAINT tasks_checklist_check
  CHECK (coalesce((
    jsonb_typeof(checklist) = 'array'
    AND jsonb_array_length(checklist) <= 100
  ), false));

ALTER TABLE public.task_events
  DROP CONSTRAINT IF EXISTS task_events_checked_check;
ALTER TABLE public.task_events
  ADD CONSTRAINT task_events_checked_check
  CHECK (checked_item_ids IS NULL OR coalesce((
    jsonb_typeof(checked_item_ids) = 'array'
    AND jsonb_array_length(checked_item_ids) <= 100
  ), false));

ALTER TABLE public.field_checks
  DROP CONSTRAINT IF EXISTS field_checks_snapshots_check;
ALTER TABLE public.field_checks
  ADD CONSTRAINT field_checks_snapshots_check
  CHECK (coalesce((
    jsonb_typeof(design) = 'object'
    AND jsonb_typeof(as_built) = 'object'
    AND jsonb_typeof(design -> 'pointId') = 'string'
    AND jsonb_typeof(as_built -> 'pointId') = 'string'
    AND jsonb_typeof(design -> 'code') = 'string'
    AND jsonb_typeof(as_built -> 'code') = 'string'
    AND jsonb_typeof(design -> 'easting') = 'number'
    AND jsonb_typeof(design -> 'northing') = 'number'
    AND jsonb_typeof(as_built -> 'easting') = 'number'
    AND jsonb_typeof(as_built -> 'northing') = 'number'
    AND jsonb_typeof(tolerances) = 'object'
    AND jsonb_typeof(tolerances -> 'horizontalM') = 'number'
    AND jsonb_typeof(tolerances -> 'verticalM') = 'number'
    AND CASE
      WHEN tolerances ->> 'horizontalM' ~ '^[0-9]+(\.[0-9]+)?$'
        AND tolerances ->> 'verticalM' ~ '^[0-9]+(\.[0-9]+)?$'
      THEN (tolerances ->> 'horizontalM')::numeric > 0
        AND (tolerances ->> 'verticalM')::numeric > 0
      ELSE false
    END
  ), false));

-- ---------------------------------------------------------------------------
-- Points: 'field' origin + phone-GPS mark (D-235/D-238)
-- ---------------------------------------------------------------------------

ALTER TABLE public.points
  DROP CONSTRAINT IF EXISTS points_origin_check;
ALTER TABLE public.points
  ADD CONSTRAINT points_origin_check
  CHECK (origin IN ('manual', 'imported', 'derived', 'field'));

ALTER TABLE public.points
  ADD COLUMN IF NOT EXISTS gps jsonb;

ALTER TABLE public.points
  DROP CONSTRAINT IF EXISTS points_gps_check;
ALTER TABLE public.points
  ADD CONSTRAINT points_gps_check
  CHECK (gps IS NULL OR coalesce((
    origin = 'field'
    AND jsonb_typeof(gps) = 'object'
    AND (gps - 'source' - 'accuracyM' - 'capturedAt'
      - 'latitude' - 'longitude') = '{}'::jsonb
    AND gps ->> 'source' = 'phone'
    AND jsonb_typeof(gps -> 'accuracyM') = 'number'
    AND jsonb_typeof(gps -> 'capturedAt') = 'number'
    AND jsonb_typeof(gps -> 'latitude') = 'number'
    AND jsonb_typeof(gps -> 'longitude') = 'number'
    AND CASE
      WHEN gps ->> 'accuracyM' ~ '^[0-9]+(\.[0-9]+)?$'
        AND gps ->> 'latitude' ~ '^-?[0-9]+(\.[0-9]+)?$'
        AND gps ->> 'longitude' ~ '^-?[0-9]+(\.[0-9]+)?$'
      THEN (gps ->> 'accuracyM')::numeric > 0
        AND (gps ->> 'accuracyM')::numeric <= 10000
        AND (gps ->> 'latitude')::numeric BETWEEN -90 AND 90
        AND (gps ->> 'longitude')::numeric BETWEEN -180 AND 180
      ELSE false
    END
  ), false));

-- ---------------------------------------------------------------------------
-- Helpers: derived task state + field capture scope (D-230)
-- ---------------------------------------------------------------------------

-- Current assignee: latest 'assigned' event (created_at, id)
-- else the task's initial assignee. Null = team queue.
CREATE OR REPLACE FUNCTION public.task_current_assignee(p_task_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (SELECT e.assignee_id FROM public.task_events e
     WHERE e.task_id = p_task_id AND e.kind = 'assigned'
     ORDER BY e.created_at DESC, e.id DESC LIMIT 1),
    (SELECT t.assignee_id FROM public.tasks t WHERE t.id = p_task_id));
$$;

-- Current status: latest state event else 'assigned'.
-- 'checklist' is not a state event.
CREATE OR REPLACE FUNCTION public.task_current_status(p_task_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (SELECT e.kind FROM public.task_events e
     WHERE e.task_id = p_task_id AND e.kind <> 'checklist'
     ORDER BY e.created_at DESC, e.id DESC LIMIT 1),
    'assigned');
$$;

CREATE OR REPLACE FUNCTION public.task_links_dataset(
  p_task_id uuid, p_dataset_id uuid, p_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tasks t,
      jsonb_array_elements(t.linked_datasets) AS link
    WHERE t.id = p_task_id
      AND link ->> 'datasetId' = p_dataset_id::text
      AND link ->> 'role' = ANY (p_roles));
$$;

-- The D-230 capture scope, server half: caller is Field in
-- the dataset's project, dataset is field/as-built and not
-- archived (project neither), and a non-terminal task
-- currently assigned to the caller links it for capture.
CREATE OR REPLACE FUNCTION public.field_can_capture(p_dataset_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.datasets d
    JOIN public.memberships m
      ON m.project_id = d.project_id
      AND m.user_id = auth.uid()
      AND m.role = 'field'
    JOIN public.tasks t ON t.project_id = d.project_id
    WHERE d.id = p_dataset_id
      AND d.type IN ('field', 'as-built')
      AND d.status <> 'archived'
      AND NOT public.project_is_archived(d.project_id)
      AND public.task_current_assignee(t.id) = auth.uid()
      AND public.task_current_status(t.id)
        NOT IN ('done', 'cancelled')
      AND public.task_links_dataset(
        t.id, d.id, ARRAY['as-built', 'other']));
$$;

-- Field actor on an assigned non-terminal task (notes/checks).
CREATE OR REPLACE FUNCTION public.field_on_task(p_task_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tasks t
    JOIN public.memberships m
      ON m.project_id = t.project_id
      AND m.user_id = auth.uid()
      AND m.role = 'field'
    WHERE t.id = p_task_id
      AND public.task_current_assignee(t.id) = auth.uid()
      AND public.task_current_status(t.id)
        NOT IN ('done', 'cancelled')
      AND NOT public.project_is_archived(t.project_id));
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_checks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tasks_select_member ON public.tasks;
CREATE POLICY tasks_select_member ON public.tasks
  FOR SELECT USING (public.is_project_member(project_id));

-- Tasks are created by Admin/Engineer only (D-233); Field
-- never creates a task, in the cloud or anywhere.
DROP POLICY IF EXISTS tasks_insert_admin_engineer ON public.tasks;
CREATE POLICY tasks_insert_admin_engineer ON public.tasks
  FOR INSERT WITH CHECK (
    public.has_project_role(project_id, ARRAY['admin', 'engineer'])
    AND created_by = auth.uid()
    AND NOT public.project_is_archived(project_id)
  );
-- Update / delete: NO POLICY (immutable; events carry change).

DROP POLICY IF EXISTS task_events_select_member ON public.task_events;
CREATE POLICY task_events_select_member ON public.task_events
  FOR SELECT USING (public.is_project_member(project_id));

-- Office kinds: Admin/Engineer. Assignee kinds
-- (started/ready/checklist): office, or the current
-- assignee acting as themselves. Trigger re-judges kind,
-- state sequence and checklist ownership.
DROP POLICY IF EXISTS task_events_insert ON public.task_events;
CREATE POLICY task_events_insert ON public.task_events
  FOR INSERT WITH CHECK (
    created_by = auth.uid()
    AND NOT public.project_is_archived(project_id)
    AND (
      public.has_project_role(project_id, ARRAY['admin', 'engineer'])
      OR (
        kind IN ('started', 'ready', 'checklist')
        AND public.is_project_member(project_id)
        AND public.task_current_assignee(task_id) = auth.uid()
      )
    )
  );
-- Update / delete: NO POLICY (immutable event log).

DROP POLICY IF EXISTS field_notes_select_member ON public.field_notes;
CREATE POLICY field_notes_select_member ON public.field_notes
  FOR SELECT USING (public.is_project_member(project_id));

DROP POLICY IF EXISTS field_notes_insert ON public.field_notes;
CREATE POLICY field_notes_insert ON public.field_notes
  FOR INSERT WITH CHECK (
    created_by = auth.uid()
    AND NOT public.project_is_archived(project_id)
    AND (
      public.has_project_role(project_id, ARRAY['admin', 'engineer'])
      OR (
        task_id IS NOT NULL
        AND public.field_on_task(task_id)
        AND (dataset_id IS NULL
          OR public.field_can_capture(dataset_id))
      )
    )
  );
-- Update / delete: NO POLICY (immutable notes).

DROP POLICY IF EXISTS field_checks_select_member ON public.field_checks;
CREATE POLICY field_checks_select_member ON public.field_checks
  FOR SELECT USING (public.is_project_member(project_id));

DROP POLICY IF EXISTS field_checks_insert ON public.field_checks;
CREATE POLICY field_checks_insert ON public.field_checks
  FOR INSERT WITH CHECK (
    created_by = auth.uid()
    AND NOT public.project_is_archived(project_id)
    AND NOT public.dataset_is_archived(dataset_id)
    AND NOT public.dataset_is_archived(design_dataset_id)
    AND (
      public.has_project_role(project_id, ARRAY['admin', 'engineer'])
      OR (
        public.field_on_task(task_id)
        AND public.field_can_capture(dataset_id)
      )
    )
  );
-- Update / delete: NO POLICY (immutable checks).

-- Field capture inserts on existing tables (D-230): own
-- rows only, origin 'field' for points, capture scope
-- only. NO Field update policy on points/observations —
-- capture is insert-only; edits stay office work.
DROP POLICY IF EXISTS points_insert_field_own ON public.points;
CREATE POLICY points_insert_field_own ON public.points
  FOR INSERT WITH CHECK (
    created_by = auth.uid()
    AND origin = 'field'
    AND public.field_can_capture(dataset_id)
  );

DROP POLICY IF EXISTS observations_insert_field_own
  ON public.observations;
CREATE POLICY observations_insert_field_own ON public.observations
  FOR INSERT WITH CHECK (
    created_by = auth.uid()
    AND public.field_can_capture(dataset_id)
  );

-- Field version-only dataset bump: policy admits the
-- capture scope; the trigger below restricts WHAT may
-- change to version (+updated_at) only.
DROP POLICY IF EXISTS datasets_update_field_version
  ON public.datasets;
CREATE POLICY datasets_update_field_version ON public.datasets
  FOR UPDATE
  USING (public.field_can_capture(id))
  WITH CHECK (public.field_can_capture(id));

-- Field audit rows for its own work only (D-230); the
-- consistency trigger verifies each named record exists
-- and belongs to the actor. Office audit policy unchanged.
DROP POLICY IF EXISTS audit_log_insert_field_own ON public.audit_log;
CREATE POLICY audit_log_insert_field_own ON public.audit_log
  FOR INSERT WITH CHECK (
    actor = auth.uid()
    AND project_id IS NOT NULL
    AND public.has_project_role(project_id, ARRAY['field'])
    AND action IN (
      'task.transition', 'field.capture', 'field.note',
      'point.create', 'observation.create',
      'sync.push', 'sync.pull')
  );

-- ---------------------------------------------------------------------------
-- Cross-row triggers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_task_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  link jsonb;
  item jsonb;
  v_dataset_project uuid;
BEGIN
  IF NEW.created_at < timestamptz '2020-01-01 00:00:00+00'
     OR NEW.created_at > now() + interval '48 hours' THEN
    RAISE EXCEPTION 'tasks created_at outside sanity bounds';
  END IF;
  IF NEW.assignee_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.project_id = NEW.project_id
      AND m.user_id = NEW.assignee_id) THEN
    RAISE EXCEPTION 'tasks assignee is not a project member';
  END IF;
  FOR link IN SELECT * FROM jsonb_array_elements(NEW.linked_datasets)
  LOOP
    IF jsonb_typeof(link) <> 'object'
       OR jsonb_typeof(link -> 'datasetId') <> 'string'
       OR link ->> 'role' NOT IN ('design', 'as-built', 'other') THEN
      RAISE EXCEPTION 'tasks linked_datasets entry is invalid';
    END IF;
    BEGIN
      SELECT d.project_id INTO v_dataset_project
      FROM public.datasets d
      WHERE d.id = (link ->> 'datasetId')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'tasks linked datasetId is not a uuid';
    END;
    IF v_dataset_project IS NULL
       OR v_dataset_project <> NEW.project_id THEN
      RAISE EXCEPTION
        'tasks linked dataset does not exist in the project';
    END IF;
  END LOOP;
  FOR item IN SELECT * FROM jsonb_array_elements(NEW.checklist)
  LOOP
    IF jsonb_typeof(item) <> 'object'
       OR jsonb_typeof(item -> 'id') <> 'string'
       OR char_length(btrim(item ->> 'id')) = 0
       OR jsonb_typeof(item -> 'label') <> 'string'
       OR char_length(btrim(item ->> 'label')) NOT BETWEEN 1 AND 200 THEN
      RAISE EXCEPTION 'tasks checklist entry is invalid';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tasks_rules ON public.tasks;
CREATE TRIGGER trg_tasks_rules
  BEFORE INSERT ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.enforce_task_rules();

CREATE OR REPLACE FUNCTION public.enforce_task_event_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_task public.tasks%ROWTYPE;
  v_status text;
  v_role text;
  v_item text;
BEGIN
  IF NEW.created_at < timestamptz '2020-01-01 00:00:00+00'
     OR NEW.created_at > now() + interval '48 hours' THEN
    RAISE EXCEPTION 'task_events created_at outside sanity bounds';
  END IF;
  SELECT * INTO v_task FROM public.tasks t WHERE t.id = NEW.task_id;
  IF NOT FOUND OR v_task.project_id <> NEW.project_id THEN
    RAISE EXCEPTION 'task_events task does not exist in the project';
  END IF;
  v_status := public.task_current_status(NEW.task_id);
  IF v_status IN ('done', 'cancelled') THEN
    RAISE EXCEPTION 'task_events task is terminal (%)', v_status;
  END IF;
  v_role := public.project_role(NEW.project_id);
  -- Office-only kinds (D-234): assign/return/done/cancel.
  IF NEW.kind IN ('assigned', 'returned', 'done', 'cancelled')
     AND v_role NOT IN ('admin', 'engineer') THEN
    RAISE EXCEPTION
      'task_events kind % is Admin/Engineer only', NEW.kind;
  END IF;
  -- Assignee kinds by a non-office actor: current assignee.
  IF NEW.kind IN ('started', 'ready', 'checklist')
     AND v_role NOT IN ('admin', 'engineer')
     AND public.task_current_assignee(NEW.task_id)
       IS DISTINCT FROM NEW.created_by THEN
    RAISE EXCEPTION
      'task_events actor is not the current assignee';
  END IF;
  IF NEW.kind = 'assigned' THEN
    IF NEW.assignee_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.project_id = NEW.project_id
        AND m.user_id = NEW.assignee_id) THEN
      RAISE EXCEPTION 'task_events assignee is not a member';
    END IF;
  ELSIF NEW.assignee_id IS NOT NULL THEN
    RAISE EXCEPTION
      'task_events only an assigned event carries assignee_id';
  END IF;
  IF NEW.kind = 'checklist' THEN
    IF NEW.checked_item_ids IS NULL THEN
      RAISE EXCEPTION
        'task_events checklist must carry checked_item_ids';
    END IF;
    FOR v_item IN
      SELECT jsonb_array_elements_text(NEW.checked_item_ids)
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_task.checklist) c
        WHERE c ->> 'id' = v_item) THEN
        RAISE EXCEPTION
          'task_events checked item does not belong to the task';
      END IF;
    END LOOP;
  END IF;
  -- State sequence (sync-lag residual declared in header):
  -- judged against the cloud log as it stands.
  IF NEW.kind = 'started'
     AND v_status NOT IN ('assigned', 'returned') THEN
    RAISE EXCEPTION
      'task_events started is not allowed from %', v_status;
  END IF;
  IF NEW.kind = 'ready'
     AND v_status NOT IN ('started', 'assigned', 'returned') THEN
    RAISE EXCEPTION
      'task_events ready is not allowed from %', v_status;
  END IF;
  IF NEW.kind = 'returned' AND v_status <> 'ready' THEN
    RAISE EXCEPTION
      'task_events returned is not allowed from %', v_status;
  END IF;
  IF NEW.kind = 'done' AND v_status <> 'ready' THEN
    RAISE EXCEPTION
      'task_events done is not allowed from %', v_status;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_task_events_rules ON public.task_events;
CREATE TRIGGER trg_task_events_rules
  BEFORE INSERT ON public.task_events
  FOR EACH ROW EXECUTE FUNCTION public.enforce_task_event_rules();

CREATE OR REPLACE FUNCTION public.enforce_field_note_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_project uuid;
BEGIN
  IF NEW.created_at < timestamptz '2020-01-01 00:00:00+00'
     OR NEW.created_at > now() + interval '48 hours' THEN
    RAISE EXCEPTION 'field_notes created_at outside sanity bounds';
  END IF;
  IF NEW.task_id IS NOT NULL THEN
    SELECT t.project_id INTO v_project
    FROM public.tasks t WHERE t.id = NEW.task_id;
    IF v_project IS NULL OR v_project <> NEW.project_id THEN
      RAISE EXCEPTION 'field_notes task is not in the project';
    END IF;
  END IF;
  IF NEW.dataset_id IS NOT NULL THEN
    SELECT d.project_id INTO v_project
    FROM public.datasets d WHERE d.id = NEW.dataset_id;
    IF v_project IS NULL OR v_project <> NEW.project_id THEN
      RAISE EXCEPTION 'field_notes dataset is not in the project';
    END IF;
    IF public.dataset_is_archived(NEW.dataset_id) THEN
      RAISE EXCEPTION 'field_notes dataset is archived';
    END IF;
  END IF;
  IF NEW.point_id IS NOT NULL THEN
    SELECT d.project_id INTO v_project
    FROM public.points p
    JOIN public.datasets d ON d.id = p.dataset_id
    WHERE p.id = NEW.point_id;
    IF v_project IS NULL OR v_project <> NEW.project_id THEN
      RAISE EXCEPTION 'field_notes point is not in the project';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_field_notes_rules ON public.field_notes;
CREATE TRIGGER trg_field_notes_rules
  BEFORE INSERT ON public.field_notes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_field_note_rules();

CREATE OR REPLACE FUNCTION public.enforce_field_check_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_task public.tasks%ROWTYPE;
  v_dataset public.datasets%ROWTYPE;
  v_design public.datasets%ROWTYPE;
  v_tol_h numeric;
  v_tol_v numeric;
  v_expected text;
BEGIN
  IF NEW.created_at < timestamptz '2020-01-01 00:00:00+00'
     OR NEW.created_at > now() + interval '48 hours' THEN
    RAISE EXCEPTION 'field_checks created_at outside sanity bounds';
  END IF;
  SELECT * INTO v_task FROM public.tasks t WHERE t.id = NEW.task_id;
  IF NOT FOUND OR v_task.project_id <> NEW.project_id THEN
    RAISE EXCEPTION 'field_checks task is not in the project';
  END IF;
  SELECT * INTO v_dataset FROM public.datasets d
  WHERE d.id = NEW.dataset_id;
  SELECT * INTO v_design FROM public.datasets d
  WHERE d.id = NEW.design_dataset_id;
  IF v_dataset.project_id <> NEW.project_id
     OR v_design.project_id <> NEW.project_id THEN
    RAISE EXCEPTION 'field_checks dataset is not in the project';
  END IF;
  IF v_dataset.type NOT IN ('field', 'as-built') THEN
    RAISE EXCEPTION
      'field_checks capture dataset must be field/as-built';
  END IF;
  IF v_design.type <> 'design' THEN
    RAISE EXCEPTION 'field_checks design dataset must be design';
  END IF;
  IF NOT public.task_links_dataset(
       NEW.task_id, NEW.dataset_id, ARRAY['as-built', 'other'])
     OR NOT public.task_links_dataset(
       NEW.task_id, NEW.design_dataset_id, ARRAY['design']) THEN
    RAISE EXCEPTION
      'field_checks datasets are not linked to the task';
  END IF;
  -- Snapshot points must exist in their datasets.
  IF NOT EXISTS (
    SELECT 1 FROM public.points p
    WHERE p.id::text = NEW.design ->> 'pointId'
      AND p.dataset_id = NEW.design_dataset_id) THEN
    RAISE EXCEPTION 'field_checks design point does not resolve';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.points p
    WHERE p.id::text = NEW.as_built ->> 'pointId'
      AND p.dataset_id = NEW.dataset_id) THEN
    RAISE EXCEPTION 'field_checks as-built point does not resolve';
  END IF;
  -- Arithmetic re-derivation (tolerance 1e-9, app pattern).
  IF abs(NEW.delta_e - ((NEW.as_built ->> 'easting')::numeric
      - (NEW.design ->> 'easting')::numeric)) > 0.000000001
     OR abs(NEW.delta_n - ((NEW.as_built ->> 'northing')::numeric
      - (NEW.design ->> 'northing')::numeric)) > 0.000000001
     OR abs(NEW.horizontal_m
      - sqrt(NEW.delta_e * NEW.delta_e
        + NEW.delta_n * NEW.delta_n)) > 0.000000001 THEN
    RAISE EXCEPTION
      'field_checks deviation does not match its snapshots';
  END IF;
  v_tol_h := (NEW.tolerances ->> 'horizontalM')::numeric;
  v_tol_v := (NEW.tolerances ->> 'verticalM')::numeric;
  v_expected := CASE
    WHEN NEW.horizontal_m <= v_tol_h
      AND (NEW.delta_h IS NULL OR abs(NEW.delta_h) <= v_tol_v)
    THEN 'within' ELSE 'outside' END;
  IF NEW.verdict <> v_expected THEN
    RAISE EXCEPTION 'field_checks verdict does not verify';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_field_checks_rules ON public.field_checks;
CREATE TRIGGER trg_field_checks_rules
  BEFORE INSERT ON public.field_checks
  FOR EACH ROW EXECUTE FUNCTION public.enforce_field_check_rules();

-- Field-origin points live only in field/as-built datasets;
-- a GPS mark only on a field point (CHECK above).
CREATE OR REPLACE FUNCTION public.enforce_point_field_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_type text;
BEGIN
  IF NEW.origin = 'field' THEN
    SELECT d.type INTO v_type FROM public.datasets d
    WHERE d.id = NEW.dataset_id;
    IF v_type NOT IN ('field', 'as-built') THEN
      RAISE EXCEPTION
        'points origin field requires a field/as-built dataset';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_points_field_rules ON public.points;
CREATE TRIGGER trg_points_field_rules
  BEFORE INSERT OR UPDATE ON public.points
  FOR EACH ROW EXECUTE FUNCTION public.enforce_point_field_rules();

-- Field dataset update = version bump only (D-230). Any
-- other column change by a Field actor is refused here,
-- whatever policy admitted the row.
CREATE OR REPLACE FUNCTION public.enforce_dataset_field_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.project_role(OLD.project_id) = 'field' THEN
    IF (OLD.project_id, OLD.name, OLD.type, OLD.status,
        OLD.owner_id, OLD.source, OLD.crs,
        OLD.source_record_id, OLD.derived_from, OLD.created_at)
       IS DISTINCT FROM
       (NEW.project_id, NEW.name, NEW.type, NEW.status,
        NEW.owner_id, NEW.source, NEW.crs,
        NEW.source_record_id, NEW.derived_from, NEW.created_at)
    THEN
      RAISE EXCEPTION
        'datasets Field may push only the version bump (D-230)';
    END IF;
    IF NEW.version <= OLD.version
       OR NEW.version > OLD.version + 10000 THEN
      RAISE EXCEPTION
        'datasets Field version bump must increase by 1..10000';
    END IF;
    IF OLD.type NOT IN ('field', 'as-built') THEN
      RAISE EXCEPTION
        'datasets Field bump requires field/as-built type';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_datasets_field_update ON public.datasets;
CREATE TRIGGER trg_datasets_field_update
  BEFORE UPDATE ON public.datasets
  FOR EACH ROW EXECUTE FUNCTION public.enforce_dataset_field_update();

-- ---------------------------------------------------------------------------
-- CHECK widenings (D-242 QA check, D-243 export kind + report type)
-- ---------------------------------------------------------------------------

ALTER TABLE public.qa_issues
  DROP CONSTRAINT IF EXISTS qa_issues_check_id_check;
ALTER TABLE public.qa_issues
  ADD CONSTRAINT qa_issues_check_id_check
  CHECK (check_id IN (
    'coordinate-range', 'attribute-completeness', 'duplicate-proximity',
    'z-outlier', 'height-kind-mix', 'traverse-closure',
    'accuracy-verdict', 'unit-crs', 'observation-consistency',
    'leveling-closure', 'asbuilt-deviation', 'surface-coverage',
    'volume-consistency', 'field-handoff'));

ALTER TABLE public.exports
  DROP CONSTRAINT IF EXISTS exports_kind_check;
ALTER TABLE public.exports
  ADD CONSTRAINT exports_kind_check
  CHECK (kind IN (
    'points', 'observations', 'traverse-runs', 'qa-runs', 'qa-issues',
    'leveling-runs', 'stakeout-runs', 'surface-triangles',
    'surface-contours', 'volume-records', 'tasks'));

ALTER TABLE public.reports
  DROP CONSTRAINT IF EXISTS reports_report_type_check;
ALTER TABLE public.reports
  ADD CONSTRAINT reports_report_type_check
  CHECK (report_type IN (
    'coordinate-table', 'qa', 'traverse', 'leveling', 'stakeout',
    'surface', 'volume', 'field-day'));

-- ---------------------------------------------------------------------------
-- Audit consistency: know tasks/field (0010 function, extended)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_task_field_audit(
  p_action text, p_table_name text, p_record_id uuid,
  p_actor uuid, p_project_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_task public.tasks%ROWTYPE;
  v_event public.task_events%ROWTYPE;
  v_note public.field_notes%ROWTYPE;
  v_check public.field_checks%ROWTYPE;
  v_actor_role text;
BEGIN
  -- Task/field audit rows must correspond to real records
  -- by the same actor (PS-18 D-230/D-241).
  IF p_action = 'task.create' THEN
    IF p_table_name <> 'tasks' OR p_record_id IS NULL THEN
      RAISE EXCEPTION
        'audit_log task.create must name its tasks row';
    END IF;
    SELECT * INTO v_task FROM public.tasks r
    WHERE r.id = p_record_id;
    IF NOT FOUND OR v_task.created_by <> p_actor THEN
      RAISE EXCEPTION
        'audit_log task.create does not verify against the task';
    END IF;
  END IF;
  IF p_action = 'task.transition' THEN
    IF p_table_name <> 'task_events' OR p_record_id IS NULL THEN
      RAISE EXCEPTION
        'audit_log task.transition must name its task_events row';
    END IF;
    SELECT * INTO v_event FROM public.task_events r
    WHERE r.id = p_record_id;
    IF NOT FOUND OR v_event.created_by <> p_actor THEN
      RAISE EXCEPTION
        'audit_log task.transition does not verify';
    END IF;
  END IF;
  IF p_action = 'field.note' THEN
    IF p_table_name <> 'field_notes' OR p_record_id IS NULL THEN
      RAISE EXCEPTION
        'audit_log field.note must name its field_notes row';
    END IF;
    SELECT * INTO v_note FROM public.field_notes r
    WHERE r.id = p_record_id;
    IF NOT FOUND OR v_note.created_by <> p_actor THEN
      RAISE EXCEPTION 'audit_log field.note does not verify';
    END IF;
  END IF;
  IF p_action = 'field.capture' THEN
    IF p_record_id IS NULL THEN
      RAISE EXCEPTION
        'audit_log field.capture must name its record';
    END IF;
    IF p_table_name = 'field_checks' THEN
      SELECT * INTO v_check FROM public.field_checks r
      WHERE r.id = p_record_id;
      IF NOT FOUND OR v_check.created_by <> p_actor THEN
        RAISE EXCEPTION
          'audit_log field.capture check does not verify';
      END IF;
    ELSIF p_table_name = 'points' THEN
      IF NOT EXISTS (SELECT 1 FROM public.points p
        WHERE p.id = p_record_id
          AND p.created_by = p_actor) THEN
        RAISE EXCEPTION
          'audit_log field.capture point does not verify';
      END IF;
    ELSIF p_table_name = 'observations' THEN
      IF NOT EXISTS (SELECT 1 FROM public.observations o
        WHERE o.id = p_record_id
          AND o.created_by = p_actor) THEN
        RAISE EXCEPTION
          'audit_log field.capture observation does not verify';
      END IF;
    ELSE
      RAISE EXCEPTION
        'audit_log field.capture names an invalid table';
    END IF;
  END IF;
  -- A Field actor's audit vocabulary is closed (D-230):
  -- no review/approval/run audit forgery from Field.
  v_actor_role := public.project_role(p_project_id);
  IF v_actor_role = 'field' AND p_action NOT IN (
      'task.transition', 'field.capture', 'field.note',
      'point.create', 'observation.create',
      'sync.push', 'sync.pull') THEN
    RAISE EXCEPTION
      'audit_log action % is not field work (D-230)', p_action;
  END IF;
END;
$$;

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
  v_task public.tasks%ROWTYPE;
  v_event public.task_events%ROWTYPE;
  v_note public.field_notes%ROWTYPE;
  v_check public.field_checks%ROWTYPE;
  v_actor_role text;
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

  PERFORM public.enforce_task_field_audit(
    NEW.action, NEW.table_name, NEW.record_id,
    NEW.actor, NEW.project_id);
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
  ON public.tasks, public.task_events,
     public.field_notes, public.field_checks
  TO anon, authenticated;

-- Verification (run after applying, owner-present; expect
-- rowsecurity = true on the four tables; Field policies on
-- points/observations/datasets/audit_log; triggers present;
-- widened CHECKs present):
--   SELECT tablename, rowsecurity FROM pg_tables
--   WHERE schemaname = 'public' AND tablename IN
--     ('tasks', 'task_events', 'field_notes', 'field_checks');
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public' AND policyname LIKE '%field%';
--   SELECT tgname FROM pg_trigger
--   WHERE tgrelid IN ('public.tasks'::regclass,
--     'public.task_events'::regclass,
--     'public.field_notes'::regclass,
--     'public.field_checks'::regclass,
--     'public.points'::regclass, 'public.datasets'::regclass)
--     AND NOT tgisinternal;
--   SELECT conname FROM pg_constraint
--   WHERE conname IN ('qa_issues_check_id_check',
--     'exports_kind_check', 'reports_report_type_check',
--     'points_origin_check', 'points_gps_check');
-- ============================================================================
-- End of migration 0011 (draft — not applied).
-- ============================================================================
