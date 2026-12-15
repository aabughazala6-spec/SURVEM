-- ============================================================================
-- SURVEM cloud migration 0007 — review_records (review / approval)
-- ============================================================================
-- SURVEM-PS-14 P-03 (§4, decisions D-165–D-178, approved
-- 2026-12-15). DRAFT — NOT YET APPLIED. Applying it is an
-- owner-present step (P-08, D-113 pattern): Supabase dashboard
-- SQL editor, then the mini RLS matrix.
--
-- DEPLOYMENT ORDER (spec §10.4, PS-13 M1 pattern): apply THIS
-- migration BEFORE the PS-14 code goes live. If code ships
-- first, sync degrades gracefully rather than failing whole:
-- the missing review_records table is detected on fetch, every
-- other entity still syncs, and review decision intents are
-- held by name (pending, never cleared or rewritten) until
-- 0007 lands. That degradation is a safety net, not the plan:
-- decision records do not reach the cloud, and no other device
-- can see them, until this migration is applied.
--
-- What this adds, mirroring the local model exactly:
-- * `review_records` — ReviewRecord (PS-14 §4). Column names
--   are the snake_case forms the converter emits
--   (lib/sync-convert-review.ts). One row per transition
--   (submitted / approved / rejected, D-165); resubmission is a
--   new row. Current state is derived from the rows, never
--   stored (spec §10.4).
-- * Consistency CHECKs: transition enum; a decision names its
--   submission and a submission names none; rejection reason
--   (comment) mandatory and bounded; QA evidence exists
--   exactly on approvals and its verdict is never 'fail'
--   (D-169); self_approval only on approvals (D-167).
-- * A partial unique index: at most ONE decision per
--   submission — a second approval/rejection of the same
--   submission is refused by the database, not just the app.
-- * RLS mirroring the local matrix (D-166) and the
--   leveling/reports precedents: SELECT any project member,
--   INSERT admin/engineer with created_by = auth.uid() and the
--   archived freeze (D-176: no new submit/approve on an
--   archived dataset/project), NO update policy, NO delete
--   policy (immutable decision record, D-174; identical
--   re-push is confirmed without a rewrite by the engine,
--   PS-10 B4).
-- * A BEFORE INSERT trigger for the rules that need other
--   rows: the named submission exists, is a submission, and
--   matches dataset + version (D-168 binding); separation of
--   duties (approver <> submitter, unless self_approval is
--   declared, in which case approver = submitter — D-167);
--   the QA gate evidence exists (a qa_runs row on the same
--   dataset + version whose verdict equals the recorded one
--   and is not 'fail' — D-169).
-- * Audit consistency function replaced to know
--   `review_records`. The audit actions review.submit /
--   review.approve / review.reject need no schema change:
--   audit_log carries no action CHECK (0001).
-- * `reports.approval` jsonb column (PS-14 D-171): the approval
--   mark stored on the delivery-register record. NULL on
--   pre-PS-14 records (generated before approval existed —
--   never read as approved). Shape CHECK mirrors the converter.
-- * GRANTs for the API roles (0002 lesson; RLS is the real gate).
--
-- ENFORCEMENT SPLIT (declared honestly, spec §10.4; P-07
-- review fixes). The database enforces at insert time:
-- membership/role, actor = auth.uid(), immutability, shape +
-- canonical comment form, timestamp sanity bounds (floor
-- 2020-01-01, future beyond 48h skew refused — a year-2999
-- approval cannot land), one decision per submission (partial
-- unique index = pending-state enforcement), decision bound
-- to its submission's dataset+version, dataset version not
-- from the future (decision version <= dataset's current
-- version), separation of duties, sole-approver eligibility
-- for a declared self-approval (no other admin/engineer member
-- at insert time), QA evidence existence + verdict match +
-- no later QA run on the version stamped at or before the
-- approval, archived freeze, and review audit rows that must
-- correspond to a real record by the same actor (below).
-- These stay APP-enforced / declared residuals, because the
-- database cannot judge them at insert time without refusing
-- legitimate sync-lagged history:
-- * Version CURRENCY (D-168): the dataset may legitimately
--   have moved past the decided version by the time the
--   decision syncs, so currency is judged by the app at
--   decision time and by chain derivation afterwards; the
--   database only refuses a version from the future.
-- * Sole-approver membership-change race (D-167): eligibility
--   is counted at INSERT time. A member added between decision
--   and sync makes a legitimate self-approval refuse (held by
--   name, resolvable by another approver deciding); a member
--   removed in that window lets a non-sole self-approval land.
--   The app checks in-transaction at decision time; the
--   residual window is declared, not hidden.
-- * "Latest" QA run (D-169): the trigger proves no QA run on
--   the version stamped <= the approval is later than the
--   named run. A run stamped after the approval (re-run QA)
--   does not invalidate it; a run that had not synced yet at
--   approval insert cannot be seen; device clock skew can
--   move a run across the boundary. App judges in-transaction.
-- * Parallel submissions: two devices may legitimately submit
--   offline; refusing the second at insert would brick its
--   push batch forever. Both land; the app's chain derivation
--   folds exactly one pending and ignores the parallel with a
--   declared warning. One DECISION per submission is still
--   database-enforced.
-- * Archived-at-decision-time (D-176): the RLS freeze judges
--   archived state at INSERT time, so a decision made before
--   archiving but synced after is held until unarchive (the
--   leveling precedent) — held by name, never lost.
-- * A decision also cannot land before its submission (FK +
--   trigger): if the submitter has not pushed yet, the app
--   holds the decision by name (P-07 M6) instead of failing
--   the batch.
-- * Audit OMISSION: a member with direct API access could
--   insert a review record without its audit row. Audit rows
--   that DO exist for review.* must correspond to a real
--   record by the same actor (trigger below), so audit cannot
--   be forged; but the decision record, not the audit row, is
--   the proof — omission is a declared residual.
-- * A project member with direct API access and an approving
--   role can still insert a structurally valid decision the
--   app would not have made (e.g. approving a submission they
--   never opened, with real QA evidence): that is the same
--   trust every table here carries — RLS role + actor truth +
--   structural rules, not proof of human process. Chain
--   derivation bounds the damage: orphan/parallel/future
--   records derive nothing.
--
-- Auth: anon key only, no service_role anywhere. Do NOT enable
-- FORCE ROW LEVEL SECURITY (0001 header). Re-runnable where
-- cheap, same pattern as 0004/0005/0006.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.review_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id uuid NOT NULL REFERENCES public.datasets (id) ON DELETE RESTRICT,
  dataset_version integer NOT NULL CHECK (dataset_version >= 1),
  transition text NOT NULL CHECK (transition IN (
    'submitted', 'approved', 'rejected')),
  submission_id uuid REFERENCES public.review_records (id) ON DELETE RESTRICT,
  -- Canonical comment form, JS-parity (P-07 minor): the app
  -- stores String.trim() output and counts code points
  -- (char_length). btrim's character set below is exactly the
  -- JS trim whitespace set, so a row legal on one side is
  -- legal on the other — no poison pull.
  comment text CHECK (
    comment IS NULL
    OR (char_length(comment) BETWEEN 1 AND 2000
      AND comment = btrim(comment,
        E' \t\n\v\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'))
  ),
  qa_run_id uuid REFERENCES public.qa_runs (id) ON DELETE RESTRICT,
  qa_verdict text CHECK (qa_verdict IN (
    'pass', 'pass-with-warnings', 'fail')),
  self_approval boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- A submission names no submission; a decision always names
  -- the submission it decides (D-165).
  CHECK ((transition = 'submitted') = (submission_id IS NULL)),
  -- Rejection reason is mandatory (D-172); it rides in comment.
  CHECK (transition <> 'rejected' OR comment IS NOT NULL),
  -- QA gate evidence exists exactly on approvals (D-169),
  -- run and verdict together, and 'fail' never approves.
  CHECK (
    (transition = 'approved')
    = (qa_run_id IS NOT NULL AND qa_verdict IS NOT NULL)
  ),
  CHECK (qa_verdict IS NULL OR qa_verdict <> 'fail'),
  -- Self-approval exists only on approvals (D-167).
  CHECK (NOT self_approval OR transition = 'approved')
);

-- One decision per submission, enforced by the database.
CREATE UNIQUE INDEX IF NOT EXISTS review_records_one_decision_idx
  ON public.review_records (submission_id)
  WHERE transition IN ('approved', 'rejected');

-- ---------------------------------------------------------------------------
-- Indexes — the local Dexie v12 index list
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS review_records_dataset_id_idx
  ON public.review_records (dataset_id);
CREATE INDEX IF NOT EXISTS review_records_created_at_idx
  ON public.review_records (created_at);
CREATE INDEX IF NOT EXISTS review_records_dataset_created_at_idx
  ON public.review_records (dataset_id, created_at);

-- ---------------------------------------------------------------------------
-- Row Level Security — mirror of the local matrix (D-166)
-- ---------------------------------------------------------------------------
-- Helpers (is_dataset_member / has_dataset_role /
-- dataset_project_id / project_is_archived /
-- dataset_is_archived) come from 0001.

ALTER TABLE public.review_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS review_records_select_member ON public.review_records;
CREATE POLICY review_records_select_member ON public.review_records
  FOR SELECT USING (public.is_dataset_member(dataset_id));

-- Insert: admin/engineer (D-166), created_by = caller, and the
-- archived freeze (D-176; sync-lag consequence declared in the
-- header).
DROP POLICY IF EXISTS review_records_insert_admin_engineer
  ON public.review_records;
CREATE POLICY review_records_insert_admin_engineer ON public.review_records
  FOR INSERT WITH CHECK (
    public.has_dataset_role(dataset_id, ARRAY['admin', 'engineer'])
    AND created_by = auth.uid()
    AND NOT public.project_is_archived(public.dataset_project_id(dataset_id))
    AND NOT public.dataset_is_archived(dataset_id)
  );

-- Update / delete: NO POLICY AT ALL (immutable decision
-- record, D-174).

-- ---------------------------------------------------------------------------
-- Cross-row rules trigger (D-167/D-168/D-169 structural half)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_review_record_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_submission public.review_records%ROWTYPE;
  v_qa_verdict text;
  v_qa_created_at timestamptz;
  v_dataset_version integer;
  v_project uuid;
  v_other_approvers integer;
BEGIN
  -- Timestamp sanity (P-07 B1): floor + 48h future skew bound,
  -- identical to the app converter/derivation. A future-dated
  -- approval cannot land and brick the workflow.
  IF NEW.created_at < timestamptz '2020-01-01 00:00:00+00'
      OR NEW.created_at > now() + interval '48 hours' THEN
    RAISE EXCEPTION
      'review_records created_at % is outside the declared sanity bounds',
      NEW.created_at;
  END IF;
  -- Version not from the future (currency itself is app-judged;
  -- sync lag may legitimately leave the dataset ahead).
  SELECT d.version, d.project_id INTO v_dataset_version, v_project
  FROM public.datasets d WHERE d.id = NEW.dataset_id;
  IF v_dataset_version IS NOT NULL
      AND NEW.dataset_version > v_dataset_version THEN
    RAISE EXCEPTION
      'review_records dataset_version % is ahead of the dataset version %',
      NEW.dataset_version, v_dataset_version;
  END IF;
  IF NEW.transition = 'submitted' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO v_submission
  FROM public.review_records r WHERE r.id = NEW.submission_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'review_records submission % does not exist',
      NEW.submission_id;
  END IF;
  IF v_submission.transition <> 'submitted' THEN
    RAISE EXCEPTION 'review_records submission % is not a submission',
      NEW.submission_id;
  END IF;
  IF v_submission.dataset_id <> NEW.dataset_id
      OR v_submission.dataset_version <> NEW.dataset_version THEN
    RAISE EXCEPTION
      'review_records decision dataset/version does not match its submission';
  END IF;
  IF NEW.transition = 'approved' THEN
    -- Separation of duties (D-167): approver <> submitter,
    -- unless the declared self-approval exception, which must
    -- then really be the submitter approving themselves.
    IF v_submission.created_by = NEW.created_by
        AND NOT NEW.self_approval THEN
      RAISE EXCEPTION
        'review_records submitter cannot approve their own submission undeclared';
    END IF;
    IF NEW.self_approval
        AND v_submission.created_by <> NEW.created_by THEN
      RAISE EXCEPTION
        'review_records self_approval declared but approver is not the submitter';
    END IF;
    IF NEW.self_approval THEN
      -- Sole-approver eligibility (P-07 B1): no OTHER member
      -- holds an approving role at insert time. Membership-
      -- change race declared in the header.
      SELECT count(*) INTO v_other_approvers
      FROM public.memberships m
      WHERE m.project_id = v_project
        AND m.role IN ('admin', 'engineer')
        AND m.user_id <> NEW.created_by;
      IF v_other_approvers > 0 THEN
        RAISE EXCEPTION
          'review_records self_approval refused: % other member(s) hold an approving role',
          v_other_approvers;
      END IF;
    END IF;
    -- QA gate evidence (D-169): the named run exists on the
    -- same dataset + version with the recorded verdict.
    SELECT q.verdict, q.created_at INTO v_qa_verdict, v_qa_created_at
    FROM public.qa_runs q
    WHERE q.id = NEW.qa_run_id
      AND q.dataset_id = NEW.dataset_id
      AND q.dataset_version = NEW.dataset_version;
    IF NOT FOUND THEN
      RAISE EXCEPTION
        'review_records QA run % is not a run on this dataset version',
        NEW.qa_run_id;
    END IF;
    IF v_qa_verdict <> NEW.qa_verdict THEN
      RAISE EXCEPTION
        'review_records recorded QA verdict does not match the QA run';
    END IF;
    -- Latest-at-approval (P-07 B1, bounded): no QA run on this
    -- version stamped at or before the approval may be later
    -- than the named run (deterministic (created_at, id)
    -- order, matching the app). Runs stamped after the
    -- approval are re-runs and do not invalidate it.
    IF EXISTS (
      SELECT 1 FROM public.qa_runs q
      WHERE q.dataset_id = NEW.dataset_id
        AND q.dataset_version = NEW.dataset_version
        AND q.created_at <= NEW.created_at
        AND (q.created_at, q.id) > (v_qa_created_at, NEW.qa_run_id)
    ) THEN
      RAISE EXCEPTION
        'review_records QA run % was not the latest on this version at approval time',
        NEW.qa_run_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_review_records_rules ON public.review_records;
CREATE TRIGGER trg_review_records_rules
  BEFORE INSERT ON public.review_records
  FOR EACH ROW EXECUTE FUNCTION public.enforce_review_record_rules();

-- ---------------------------------------------------------------------------
-- Audit consistency: know review_records (0006 function, extended list)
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
BEGIN
  -- Review audit rows must correspond to a real decision
  -- record by the same actor (P-07 B1): audit cannot be
  -- forged for a decision that does not exist. Omission
  -- remains possible and is declared in the header.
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
        'reports', 'review_records') THEN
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
-- reports.approval (D-171 register mark)
-- ---------------------------------------------------------------------------

ALTER TABLE public.reports
  ADD COLUMN IF NOT EXISTS approval jsonb;

ALTER TABLE public.reports
  DROP CONSTRAINT IF EXISTS reports_approval_shape;
ALTER TABLE public.reports
  ADD CONSTRAINT reports_approval_shape CHECK (
    approval IS NULL
    OR (jsonb_typeof(approval) = 'object'
      AND approval ->> 'status' IN ('approved', 'unapproved')
      -- Approved: full proof, covering exactly this record's
      -- dataset version (approval is current at generation,
      -- D-171; P-07 M5). Cross-validation against the named
      -- review record is app-side on pull (jsonb has no FK).
      AND (approval ->> 'status' <> 'approved'
        OR (approval ->> 'recordId' IS NOT NULL
          AND approval ->> 'approvedBy' IS NOT NULL
          AND approval ->> 'qaVerdict' IN ('pass', 'pass-with-warnings')
          AND (approval ->> 'datasetVersion')::integer = dataset_version
          AND (approval ->> 'approvedAt')::bigint >= 1577836800000))
      -- Unapproved: no proof remnants.
      AND (approval ->> 'status' <> 'unapproved'
        OR (approval ->> 'recordId' IS NULL
          AND approval ->> 'approvedBy' IS NULL
          AND approval ->> 'approvedAt' IS NULL
          AND approval ->> 'datasetVersion' IS NULL
          AND approval ->> 'qaVerdict' IS NULL)))
  );

-- ---------------------------------------------------------------------------
-- Grants (0002/0004 pattern: reachable table, RLS is the gate)
-- ---------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.review_records
  TO anon, authenticated;

-- Verification (run after applying, owner-present; expect
-- rowsecurity = true and 2 policies on review_records;
-- trg_review_records_rules present; the one-decision partial
-- unique index present):
--   SELECT tablename, rowsecurity FROM pg_tables
--   WHERE schemaname = 'public' AND tablename = 'review_records';
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public' AND tablename = 'review_records';
--   SELECT tgname FROM pg_trigger
--   WHERE tgrelid = 'public.review_records'::regclass
--     AND NOT tgisinternal;
-- ============================================================================
-- End of migration 0007 (draft — not applied).
-- ============================================================================
