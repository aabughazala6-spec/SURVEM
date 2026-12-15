-- ============================================================================
-- SURVEM cloud migration 0013 — AI assistant cloud scaffolding
-- ============================================================================
-- SURVEM-PS-21 (decisions D-289–D-308, approved hybrid
-- 2026-12-15: deterministic assistant always, cloud provider
-- optional above it). DRAFT — NOT YET APPLIED, and the Edge
-- Function in supabase/functions/ai-assistant/ is NOT
-- deployed. No provider is chosen, no provider account or
-- key exists, and the P-02 provider-terms check (retention /
-- training / deletion / pricing, D-304) is still pending.
-- Applying this migration and deploying the function are
-- owner-present steps AFTER P-02; until then the cloud path
-- answers with the named `ai-provider-unavailable` state and
-- the deterministic assistant carries the feature alone.
--
-- What this adds:
-- * `ai_project_settings` — per-project opt-in (D-292):
--   `enabled` defaults FALSE, admin-only write, engineer may
--   read (so the UI can show the state), Field has no access
--   at all (D-302). Daily caps live here (D-300) with
--   conservative defaults and hard CHECK ceilings (10x the
--   defaults). ADMIN/OWNER CONFLATION, declared (review
--   M5): the schema has no project-owner role distinct from
--   membership role 'admin', and the provider bill lands on
--   the provider-account holder (D-291), who need not be
--   every project admin. Guard: any admin may enable,
--   disable, or LOWER caps (audited, below), but RAISING a
--   cap above the scaffolding default requires the project
--   creator (projects.created_by, the closest owner proxy
--   the schema has); if the creator has left, above-default
--   raises are impossible until ownership is modelled —
--   fail-safe, declared. Numbers are scaffolding defaults,
--   to be re-set with real provider pricing at P-02.
-- * `ai_usage` — append-only caps accounting. One row per
--   cloud request, inserted by the Edge Function BEFORE the
--   provider call (reserve-first): `tokens_reserved` is the
--   conservative estimate (context + question + system +
--   max output), so a provider failure still counts against
--   the cap — retry abuse cannot drain the owner's bill
--   uncounted. No UPDATE/DELETE policy and no such grant:
--   a reservation is never rewritten or erased.
-- * A BEFORE INSERT trigger on `ai_usage` that is the
--   authoritative cap gate (the Edge Function pre-checks for
--   a named error, the trigger decides): it forces the UTC
--   day and timestamp (no backdating around a cap), refuses
--   when the project has not opted in, refuses Field actors,
--   and serialises concurrent reservations per project/day
--   and per user/day with advisory transaction locks before
--   summing — parallel requests cannot all slip past a cap.
-- * `ai_usage_today(project)` — aggregate-only RPC so an
--   engineer can see project/user consumption totals for the
--   cap pre-check without reading colleagues' usage rows
--   (row SELECT stays own-rows-or-project-admin, D-300).
-- * Audit: `ai.query` / `ai.explain` (D-299) plus
--   `ai.settings` (review M5): an AFTER trigger on
--   ai_project_settings writes the toggle/cap-change audit
--   row itself (old/new enabled + caps), so enabling or
--   raising caps can never be silent or skipped by a
--   client that forgets. audit_log
--   carries NO action CHECK (0001, reaffirmed 0006/0007), so
--   there is no constraint to widen; instead the audit
--   consistency function is replaced (0012 body verbatim
--   plus the ai.* block, the established pattern) so an
--   ai.* row must name a real `ai_usage` row by the same
--   actor in the same project, the action must agree with
--   the usage task, a Field actor is refused, and `details`
--   is metadata-only with an exact key set (task / provider
--   / model / tokensReserved / contextHash / contextChars /
--   language / outcome / tokensReported) bound to the
--   usage row — no prompt
--   or response text can ride in audit details (D-299).
--   The Field audit policy (0011) already excludes ai.*
--   actions and the Field vocabulary in
--   enforce_task_field_audit already refuses them; the ai.*
--   block repeats the refusal by actor role as a backstop.
--
-- ENFORCEMENT SPLIT (declared honestly). The database
-- enforces at insert time: opt-in, role (admin/engineer,
-- never Field), actor = auth.uid() (policy), caps under
-- lock, UTC day, per-request token ceiling, hash shape,
-- metadata-only audit bound to a real usage row. These stay
-- declared residuals:
-- * The Edge Function runs as the user (anon key + user JWT,
--   service_role forbidden D-122), so a member with direct
--   API access can insert their own `ai_usage` rows without
--   calling the provider. Such rows are attributable, count
--   against the same caps (the trigger bounds the damage to
--   exhausting a daily cap), and buy no provider access —
--   the provider key never leaves the function secrets.
-- * Audit OMISSION on that direct path (usage row with no
--   ai.* audit row) is possible, same residual as every
--   prior spec; audit rows that DO exist cannot be forged.
-- * Reserved tokens are an estimate, not provider billing.
--   Reconcile (review M6): `tokens_reported` is filled ONCE
--   after the provider call via the ai_usage_reconcile RPC
--   (own row only, null -> value, never rewritten), and cap
--   sums count GREATEST(reserved, reported), so a provider
--   report above the reservation still counts against the
--   caps from then on. A provider that reports nothing
--   leaves the conservative reservation standing. The
--   already-spent excess of the current request cannot be
--   unspent — reconcile bounds the NEXT requests.
--
-- Auth: anon key + user JWT only, no service_role anywhere
-- (D-122). Unlike 0002–0012, the new tables grant NOTHING
-- to anon (revoked explicitly below): no anonymous path
-- exists to AI settings or usage, and authenticated gets
-- only the privileges a policy can admit (no UPDATE/DELETE
-- on ai_usage, no DELETE on settings — disabling is
-- enabled=false, never row deletion). RLS is still the gate.
-- Do NOT enable FORCE ROW LEVEL SECURITY (0001 header).
-- Re-runnable where cheap, same pattern as 0004–0012.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.ai_project_settings (
  project_id uuid PRIMARY KEY
    REFERENCES public.projects (id) ON DELETE RESTRICT,
  -- D-292: opt-in per project, default OFF. No row at all
  -- means the same as enabled=false (the function and the
  -- usage trigger both treat a missing row as not enabled).
  enabled boolean NOT NULL DEFAULT false,
  -- D-300 caps. Scaffolding defaults pending P-02 pricing:
  -- 100 requests / 500k reserved tokens per project per UTC
  -- day, half of that per user. CHECK ceilings are the hard
  -- cap (10x defaults, review M5): no admin action, owner
  -- included, can raise past them without a new migration.
  -- Per-request ceiling is the ai_usage CHECK below (24k).
  daily_request_cap integer NOT NULL DEFAULT 100
    CHECK (daily_request_cap BETWEEN 1 AND 1000),
  daily_token_cap integer NOT NULL DEFAULT 500000
    CHECK (daily_token_cap BETWEEN 1000 AND 5000000),
  per_user_daily_request_cap integer NOT NULL DEFAULT 50
    CHECK (per_user_daily_request_cap BETWEEN 1 AND 1000),
  per_user_daily_token_cap integer NOT NULL DEFAULT 250000
    CHECK (per_user_daily_token_cap BETWEEN 1000 AND 5000000),
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- A per-user cap above the project cap could never bind;
  -- refuse the incoherent setting instead of storing it.
  CHECK (per_user_daily_request_cap <= daily_request_cap),
  CHECK (per_user_daily_token_cap <= daily_token_cap)
);

CREATE TABLE IF NOT EXISTS public.ai_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL
    REFERENCES public.projects (id) ON DELETE RESTRICT,
  actor uuid NOT NULL,
  -- The four v1 tasks (D-293). ai.query audit is exactly
  -- task='query'; the other three audit as ai.explain.
  task text NOT NULL
    CHECK (task IN ('explain-qa', 'summarize-report',
      'next-steps', 'query')),
  -- UTC day the reservation counts against. Forced by the
  -- trigger to the current UTC date; the column exists so
  -- cap sums are indexable and the day is explicit.
  day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
  -- Reserved (estimated) tokens for this one request,
  -- including the max-output allowance. The 24k ceiling is
  -- the per-request cap (D-300): the function refuses a
  -- context whose estimate would exceed it before reserving.
  tokens_reserved integer NOT NULL
    CHECK (tokens_reserved BETWEEN 1 AND 24000),
  -- Provider-reported total tokens, filled once by the
  -- ai_usage_reconcile RPC after the call (review M6);
  -- NULL = provider reported nothing / call failed, and
  -- the reservation stands. Cap sums use the greater.
  tokens_reported integer
    CHECK (tokens_reported BETWEEN 0 AND 1000000),
  -- SHA-256 hex of the exact context text sent (D-297);
  -- the context itself is never stored cloud-side.
  context_hash text NOT NULL
    CHECK (context_hash ~ '^[0-9a-f]{64}$'),
  context_chars integer NOT NULL
    CHECK (context_chars BETWEEN 0 AND 32000),
  model text NOT NULL
    CHECK (char_length(btrim(model)) BETWEEN 1 AND 128
      AND model !~ '[\x00-\x1f\x7f]'),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Indexes — cap sums by project/day and actor/day
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS ai_usage_project_day_idx
  ON public.ai_usage (project_id, day);
CREATE INDEX IF NOT EXISTS ai_usage_actor_day_idx
  ON public.ai_usage (actor, day);
CREATE INDEX IF NOT EXISTS ai_usage_project_created_at_idx
  ON public.ai_usage (project_id, created_at);

-- ---------------------------------------------------------------------------
-- Row Level Security (PS-21 §6, D-292/D-300/D-302)
-- ---------------------------------------------------------------------------
-- Helpers (has_project_role) come from 0001. Field appears
-- in no policy below: no settings read, no usage read or
-- insert (D-302 — Field explanation is a later decision).

ALTER TABLE public.ai_project_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;

-- Settings read: admin/engineer member (engineer must see
-- whether the project opted in; caps are not secret).
DROP POLICY IF EXISTS ai_project_settings_select_admin_engineer
  ON public.ai_project_settings;
CREATE POLICY ai_project_settings_select_admin_engineer
  ON public.ai_project_settings
  FOR SELECT USING (
    public.has_project_role(project_id, ARRAY['admin', 'engineer'])
  );

-- Settings write: project admin only, attributed. Insert
-- and update are the same act (first opt-in creates the
-- row); archived projects may still be toggled — turning
-- the assistant OFF must never be frozen (D-306 read-only
-- explanation of archived records stays possible when ON).
DROP POLICY IF EXISTS ai_project_settings_insert_admin
  ON public.ai_project_settings;
CREATE POLICY ai_project_settings_insert_admin
  ON public.ai_project_settings
  FOR INSERT WITH CHECK (
    public.has_project_role(project_id, ARRAY['admin'])
    AND updated_by = auth.uid()
  );

DROP POLICY IF EXISTS ai_project_settings_update_admin
  ON public.ai_project_settings;
CREATE POLICY ai_project_settings_update_admin
  ON public.ai_project_settings
  FOR UPDATE
  USING (public.has_project_role(project_id, ARRAY['admin']))
  WITH CHECK (
    public.has_project_role(project_id, ARRAY['admin'])
    AND updated_by = auth.uid()
  );

-- Settings delete: NO POLICY (disable via enabled=false).

-- Usage read: own rows (a user sees their own consumption,
-- D-300) or project admin (all consumption). Engineer does
-- not read colleagues' rows; project totals come from the
-- aggregate RPC below.
DROP POLICY IF EXISTS ai_usage_select_own_or_admin
  ON public.ai_usage;
CREATE POLICY ai_usage_select_own_or_admin ON public.ai_usage
  FOR SELECT USING (
    actor = auth.uid()
    OR public.has_project_role(project_id, ARRAY['admin'])
  );

-- Usage insert: admin/engineer member, own actor only. The
-- trigger below adds opt-in + caps + day forcing; the
-- policy answers WHO, the trigger answers WHETHER NOW.
DROP POLICY IF EXISTS ai_usage_insert_admin_engineer
  ON public.ai_usage;
CREATE POLICY ai_usage_insert_admin_engineer ON public.ai_usage
  FOR INSERT WITH CHECK (
    actor = auth.uid()
    AND public.has_project_role(project_id, ARRAY['admin', 'engineer'])
  );

-- Usage update / delete: NO POLICY AT ALL (append-only
-- accounting, like audit_log).

-- ---------------------------------------------------------------------------
-- Settings guard: immutability + cap-raise owner proxy (M5)
-- ---------------------------------------------------------------------------
-- Any admin may enable/disable/lower (policy above). Raising
-- a cap ABOVE its scaffolding default (100 / 500k / 50 /
-- 250k) additionally requires updated_by = the project
-- creator — the declared owner proxy (see header): a
-- non-creator admin cannot silently raise their own (or
-- anyone's) allowance against the account holder's bill,
-- and the CHECK ceilings bound even the creator.

CREATE OR REPLACE FUNCTION public.enforce_ai_settings_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_creator uuid;
  v_raise boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.project_id IS DISTINCT FROM NEW.project_id THEN
      RAISE EXCEPTION 'ai_project_settings project_id cannot change';
    END IF;
    IF OLD.created_at IS DISTINCT FROM NEW.created_at THEN
      RAISE EXCEPTION 'ai_project_settings created_at cannot change';
    END IF;
  END IF;
  v_raise :=
    (NEW.daily_request_cap > 100
      AND (TG_OP = 'INSERT'
        OR NEW.daily_request_cap > OLD.daily_request_cap))
    OR (NEW.daily_token_cap > 500000
      AND (TG_OP = 'INSERT'
        OR NEW.daily_token_cap > OLD.daily_token_cap))
    OR (NEW.per_user_daily_request_cap > 50
      AND (TG_OP = 'INSERT'
        OR NEW.per_user_daily_request_cap
          > OLD.per_user_daily_request_cap))
    OR (NEW.per_user_daily_token_cap > 250000
      AND (TG_OP = 'INSERT'
        OR NEW.per_user_daily_token_cap
          > OLD.per_user_daily_token_cap));
  IF v_raise THEN
    SELECT pr.created_by INTO v_creator
    FROM public.projects pr WHERE pr.id = NEW.project_id;
    IF v_creator IS NULL OR NEW.updated_by <> v_creator THEN
      RAISE EXCEPTION
        'ai-cap-raise-owner-only: raising AI caps above the defaults requires the project creator (review M5)';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ai_project_settings_rules
  ON public.ai_project_settings;
CREATE TRIGGER trg_ai_project_settings_rules
  BEFORE INSERT OR UPDATE ON public.ai_project_settings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_ai_settings_rules();

-- Settings audit (review M5): the trigger writes the
-- ai.settings row, so a toggle or cap change cannot skip
-- audit. No-change updates (re-save) write nothing. The
-- transaction-local GUC marks trigger-written rows; the
-- audit consistency function requires it, and PostgREST
-- clients cannot set it, so ai.settings rows cannot be
-- forged directly through the API.
CREATE OR REPLACE FUNCTION public.audit_ai_settings_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
      AND OLD.enabled = NEW.enabled
      AND OLD.daily_request_cap = NEW.daily_request_cap
      AND OLD.daily_token_cap = NEW.daily_token_cap
      AND OLD.per_user_daily_request_cap
        = NEW.per_user_daily_request_cap
      AND OLD.per_user_daily_token_cap
        = NEW.per_user_daily_token_cap THEN
    RETURN NEW;
  END IF;
  PERFORM set_config('survem.ai_settings_audit', '1', true);
  INSERT INTO public.audit_log
    (actor, action, table_name, record_id, project_id, details)
  VALUES (
    NEW.updated_by, 'ai.settings', 'ai_project_settings',
    NEW.project_id, NEW.project_id,
    jsonb_build_object(
      'enabled', NEW.enabled,
      'dailyRequestCap', NEW.daily_request_cap,
      'dailyTokenCap', NEW.daily_token_cap,
      'perUserDailyRequestCap', NEW.per_user_daily_request_cap,
      'perUserDailyTokenCap', NEW.per_user_daily_token_cap,
      'previousEnabled',
        CASE WHEN TG_OP = 'UPDATE' THEN OLD.enabled END,
      'previousDailyRequestCap',
        CASE WHEN TG_OP = 'UPDATE' THEN OLD.daily_request_cap END,
      'previousDailyTokenCap',
        CASE WHEN TG_OP = 'UPDATE' THEN OLD.daily_token_cap END,
      'previousPerUserDailyRequestCap',
        CASE WHEN TG_OP = 'UPDATE'
          THEN OLD.per_user_daily_request_cap END,
      'previousPerUserDailyTokenCap',
        CASE WHEN TG_OP = 'UPDATE'
          THEN OLD.per_user_daily_token_cap END));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ai_project_settings_audit
  ON public.ai_project_settings;
CREATE TRIGGER trg_ai_project_settings_audit
  AFTER INSERT OR UPDATE ON public.ai_project_settings
  FOR EACH ROW EXECUTE FUNCTION public.audit_ai_settings_change();

DROP TRIGGER IF EXISTS trg_ai_project_settings_updated_at
  ON public.ai_project_settings;
CREATE TRIGGER trg_ai_project_settings_updated_at
  BEFORE UPDATE ON public.ai_project_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Usage gate: opt-in + role + caps, serialised (D-292/D-300/D-302)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_ai_usage_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_settings public.ai_project_settings%ROWTYPE;
  v_role text;
  v_project_requests bigint;
  v_project_tokens bigint;
  v_user_requests bigint;
  v_user_tokens bigint;
BEGIN
  -- The reservation day is the server's UTC today, never
  -- the caller's claim: no backdating under a spent cap,
  -- no future-dating into a fresh one.
  NEW.day := (now() AT TIME ZONE 'UTC')::date;
  NEW.created_at := now();
  SELECT * INTO v_settings
  FROM public.ai_project_settings s
  WHERE s.project_id = NEW.project_id;
  IF NOT FOUND OR NOT v_settings.enabled THEN
    RAISE EXCEPTION
      'ai-not-enabled: project % has not opted in to the AI assistant (D-292)',
      NEW.project_id;
  END IF;
  -- Role by ACTOR (not auth.uid()): the row's named user
  -- must be admin/engineer in this project. Field is
  -- refused here even if a future policy change admitted
  -- the insert (D-302 backstop).
  SELECT m.role INTO v_role
  FROM public.memberships m
  WHERE m.project_id = NEW.project_id AND m.user_id = NEW.actor;
  IF v_role IS NULL OR v_role NOT IN ('admin', 'engineer') THEN
    RAISE EXCEPTION
      'ai-role-denied: actor % is not an admin/engineer member of project % (D-302)',
      NEW.actor, NEW.project_id;
  END IF;
  -- Serialise reservations for this project/day, then this
  -- user/day (fixed order, no deadlock cycle), so the sums
  -- below cannot race a concurrent reservation past a cap.
  PERFORM pg_advisory_xact_lock(
    hashtext('ai_usage:project:' || NEW.project_id::text
      || ':' || NEW.day::text));
  PERFORM pg_advisory_xact_lock(
    hashtext('ai_usage:actor:' || NEW.actor::text
      || ':' || NEW.day::text));
  SELECT count(*), coalesce(sum(greatest(u.tokens_reserved,
      coalesce(u.tokens_reported, 0))), 0)
    INTO v_project_requests, v_project_tokens
  FROM public.ai_usage u
  WHERE u.project_id = NEW.project_id AND u.day = NEW.day;
  IF v_project_requests + 1 > v_settings.daily_request_cap THEN
    RAISE EXCEPTION
      'ai-cap-exceeded: project daily request cap % reached (D-300)',
      v_settings.daily_request_cap;
  END IF;
  IF v_project_tokens + NEW.tokens_reserved
      > v_settings.daily_token_cap THEN
    RAISE EXCEPTION
      'ai-cap-exceeded: project daily token cap % reached (D-300)',
      v_settings.daily_token_cap;
  END IF;
  SELECT count(*), coalesce(sum(greatest(u.tokens_reserved,
      coalesce(u.tokens_reported, 0))), 0)
    INTO v_user_requests, v_user_tokens
  FROM public.ai_usage u
  WHERE u.actor = NEW.actor AND u.day = NEW.day;
  IF v_user_requests + 1 > v_settings.per_user_daily_request_cap THEN
    RAISE EXCEPTION
      'ai-cap-exceeded: user daily request cap % reached (D-300)',
      v_settings.per_user_daily_request_cap;
  END IF;
  IF v_user_tokens + NEW.tokens_reserved
      > v_settings.per_user_daily_token_cap THEN
    RAISE EXCEPTION
      'ai-cap-exceeded: user daily token cap % reached (D-300)',
      v_settings.per_user_daily_token_cap;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ai_usage_rules ON public.ai_usage;
CREATE TRIGGER trg_ai_usage_rules
  BEFORE INSERT ON public.ai_usage
  FOR EACH ROW EXECUTE FUNCTION public.enforce_ai_usage_rules();

-- ---------------------------------------------------------------------------
-- Aggregate consumption for the cap pre-check (D-300)
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER so an engineer gets project totals
-- without row access to colleagues' usage. Answers only
-- four counters for the caller's UTC today, and only to an
-- admin/engineer member; anyone else gets zeros (the Edge
-- Function has already refused non-members/Field by name
-- before calling this — zeros here leak nothing).

CREATE OR REPLACE FUNCTION public.ai_usage_today(p_project_id uuid)
RETURNS TABLE (
  project_requests bigint,
  project_tokens bigint,
  user_requests bigint,
  user_tokens bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_day date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF NOT public.has_project_role(
      p_project_id, ARRAY['admin', 'engineer']) THEN
    RETURN QUERY SELECT 0::bigint, 0::bigint, 0::bigint, 0::bigint;
    RETURN;
  END IF;
  RETURN QUERY
  SELECT
    (SELECT count(*) FROM public.ai_usage u
      WHERE u.project_id = p_project_id AND u.day = v_day),
    (SELECT coalesce(sum(greatest(u.tokens_reserved,
        coalesce(u.tokens_reported, 0))), 0)::bigint
      FROM public.ai_usage u
      WHERE u.project_id = p_project_id AND u.day = v_day),
    (SELECT count(*) FROM public.ai_usage u
      WHERE u.actor = auth.uid() AND u.day = v_day),
    (SELECT coalesce(sum(greatest(u.tokens_reserved,
        coalesce(u.tokens_reported, 0))), 0)::bigint
      FROM public.ai_usage u
      WHERE u.actor = auth.uid() AND u.day = v_day);
END;
$$;

-- ---------------------------------------------------------------------------
-- Reconcile reservation with provider-reported tokens (M6)
-- ---------------------------------------------------------------------------
-- The ONLY write path that touches an ai_usage row after
-- insert: fills tokens_reported once (NULL -> value) on the
-- caller's own row. Reservation fields stay immutable; no
-- UPDATE grant/policy exists for clients. Returns false
-- when the row is not the caller's or already reconciled.

CREATE OR REPLACE FUNCTION public.ai_usage_reconcile(
  p_usage_id uuid, p_tokens_reported integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_tokens_reported IS NULL
      OR p_tokens_reported < 0 OR p_tokens_reported > 1000000 THEN
    RAISE EXCEPTION
      'ai-reconcile-invalid: tokens_reported out of range';
  END IF;
  UPDATE public.ai_usage u
  SET tokens_reported = p_tokens_reported
  WHERE u.id = p_usage_id
    AND u.actor = auth.uid()
    AND u.tokens_reported IS NULL;
  RETURN FOUND;
END;
$$;

-- ---------------------------------------------------------------------------
-- Audit consistency: know ai.* (0012 function, extended)
-- ---------------------------------------------------------------------------
-- Body is the 0012 function verbatim plus the ai.* binding
-- above enforce_task_field_audit and the two ai tables in
-- the record->project resolution. audit_log has no action
-- CHECK to widen (0001); D-299 widening is this binding.
-- enforce_task_field_audit is deliberately NOT replaced:
-- its closed Field vocabulary already refuses ai.*.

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
  v_ai_usage public.ai_usage%ROWTYPE;
  v_ai_role text;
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

  -- AI audit rows must correspond to a real usage
  -- reservation by the same actor in the same project
  -- (PS-21 D-299): audit cannot be forged for a cloud call
  -- that never reserved usage, the action must agree with
  -- the reserved task, Field is refused by actor role
  -- (D-302, backstop to the 0011 Field policy/vocabulary),
  -- and details is metadata-only with an exact key set
  -- bound to the usage row — no prompt/response text.
  IF NEW.action IN ('ai.query', 'ai.explain') THEN
    IF NEW.table_name <> 'ai_usage' OR NEW.record_id IS NULL THEN
      RAISE EXCEPTION
        'audit_log ai action must name its ai_usage row';
    END IF;
    SELECT * INTO v_ai_usage
    FROM public.ai_usage r WHERE r.id = NEW.record_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION
        'audit_log ai action names a usage row that does not exist';
    END IF;
    IF v_ai_usage.actor <> NEW.actor THEN
      RAISE EXCEPTION
        'audit_log ai actor does not match the usage actor';
    END IF;
    IF NEW.project_id IS NULL
        OR v_ai_usage.project_id <> NEW.project_id THEN
      RAISE EXCEPTION
        'audit_log ai project does not match the usage project';
    END IF;
    IF (NEW.action = 'ai.query') <> (v_ai_usage.task = 'query') THEN
      RAISE EXCEPTION
        'audit_log ai action does not match the usage task';
    END IF;
    SELECT m.role INTO v_ai_role
    FROM public.memberships m
    WHERE m.project_id = NEW.project_id
      AND m.user_id = NEW.actor;
    IF v_ai_role IS NULL
        OR v_ai_role NOT IN ('admin', 'engineer') THEN
      RAISE EXCEPTION
        'audit_log ai action is not admin/engineer work (D-302)';
    END IF;
    IF NEW.details IS NULL OR NOT coalesce((
      jsonb_typeof(NEW.details) = 'object'
      AND (NEW.details - 'task' - 'provider' - 'model'
        - 'tokensReserved' - 'tokensReported' - 'contextHash'
        - 'contextChars' - 'language' - 'outcome')
        = '{}'::jsonb
      -- tokensReported (review M6): null when the provider
      -- reported nothing; otherwise a bounded integer, and
      -- equal to the reconciled column when that landed.
      AND (NEW.details -> 'tokensReported' IS NULL
        OR NEW.details -> 'tokensReported' = 'null'::jsonb
        OR (jsonb_typeof(NEW.details -> 'tokensReported')
              = 'number'
          AND (NEW.details ->> 'tokensReported')
            ~ '^[0-9]{1,7}$'
          AND (NEW.details ->> 'tokensReported')::integer
            <= 1000000
          AND (v_ai_usage.tokens_reported IS NULL
            OR (NEW.details ->> 'tokensReported')::integer
              = v_ai_usage.tokens_reported)))
      AND NEW.details ->> 'task' = v_ai_usage.task
      AND NEW.details ->> 'contextHash' = v_ai_usage.context_hash
      AND NEW.details ->> 'model' = v_ai_usage.model
      AND (CASE
        WHEN NEW.details ->> 'tokensReserved' ~ '^[0-9]{1,9}$'
        THEN (NEW.details ->> 'tokensReserved')::integer
        END) = v_ai_usage.tokens_reserved
      AND (CASE
        WHEN NEW.details ->> 'contextChars' ~ '^[0-9]{1,9}$'
        THEN (NEW.details ->> 'contextChars')::integer
        END) = v_ai_usage.context_chars
      AND jsonb_typeof(NEW.details -> 'provider') = 'string'
      AND char_length(btrim(NEW.details ->> 'provider'))
        BETWEEN 1 AND 128
      AND NEW.details ->> 'provider' !~ '[\x00-\x1f\x7f]'
      AND NEW.details ->> 'language' IN ('ar', 'en')
      AND NEW.details ->> 'outcome' IN
        ('ok', 'provider-error', 'provider-timeout')
    ), false) THEN
      RAISE EXCEPTION
        'audit_log ai details must be metadata-only and bound to the usage row (D-299)';
    END IF;
  END IF;
  -- An ai_usage row is named only by ai.query/ai.explain;
  -- no other vocabulary may borrow it as a record.
  IF NEW.table_name = 'ai_usage'
      AND NEW.action NOT IN ('ai.query', 'ai.explain') THEN
    RAISE EXCEPTION
      'audit_log ai_usage record requires an ai.query/ai.explain action';
  END IF;
  -- Settings audit (review M5): ai.settings names the
  -- settings row (record_id = project_id), is written only
  -- by the settings trigger (GUC mark clients cannot set
  -- through PostgREST), by an admin actor, with exact
  -- old/new enabled+caps details matching the stored row.
  IF NEW.action = 'ai.settings' THEN
    IF NEW.table_name <> 'ai_project_settings'
        OR NEW.record_id IS NULL
        OR NEW.project_id IS NULL
        OR NEW.record_id <> NEW.project_id THEN
      RAISE EXCEPTION
        'audit_log ai.settings must name its ai_project_settings row';
    END IF;
    IF coalesce(current_setting(
        'survem.ai_settings_audit', true), '') <> '1' THEN
      RAISE EXCEPTION
        'audit_log ai.settings is trigger-written only (review M5)';
    END IF;
    SELECT m.role INTO v_ai_role
    FROM public.memberships m
    WHERE m.project_id = NEW.project_id
      AND m.user_id = NEW.actor;
    IF v_ai_role IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION
        'audit_log ai.settings is not admin work (D-292)';
    END IF;
    IF NEW.details IS NULL OR NOT coalesce((
      jsonb_typeof(NEW.details) = 'object'
      AND (NEW.details - 'enabled' - 'dailyRequestCap'
        - 'dailyTokenCap' - 'perUserDailyRequestCap'
        - 'perUserDailyTokenCap' - 'previousEnabled'
        - 'previousDailyRequestCap' - 'previousDailyTokenCap'
        - 'previousPerUserDailyRequestCap'
        - 'previousPerUserDailyTokenCap') = '{}'::jsonb
      AND EXISTS (
        SELECT 1 FROM public.ai_project_settings s
        WHERE s.project_id = NEW.project_id
          AND s.updated_by = NEW.actor
          AND NEW.details -> 'enabled' = to_jsonb(s.enabled)
          AND (NEW.details ->> 'dailyRequestCap')::integer
            = s.daily_request_cap
          AND (NEW.details ->> 'dailyTokenCap')::integer
            = s.daily_token_cap
          AND (NEW.details ->> 'perUserDailyRequestCap')::integer
            = s.per_user_daily_request_cap
          AND (NEW.details ->> 'perUserDailyTokenCap')::integer
            = s.per_user_daily_token_cap)
    ), false) THEN
      RAISE EXCEPTION
        'audit_log ai.settings details must match the settings row (review M5)';
    END IF;
  END IF;
  IF NEW.table_name = 'ai_project_settings'
      AND NEW.action <> 'ai.settings' THEN
    RAISE EXCEPTION
      'audit_log ai_project_settings record requires an ai.settings action';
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
    ELSIF NEW.table_name = 'ai_project_settings' THEN
      SELECT s.project_id INTO v_project
      FROM public.ai_project_settings s
      WHERE s.project_id = NEW.record_id;
    ELSIF NEW.table_name IN ('tasks', 'task_events',
        'field_notes', 'field_checks', 'ai_usage') THEN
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
-- Grants — authenticated only, least privilege; anon revoked
-- ---------------------------------------------------------------------------
-- Deliberate tightening vs the 0002–0012 pattern (which
-- granted anon+authenticated and let RLS fail closed):
-- AI settings/usage have no anonymous path at all, and no
-- update/delete path exists for usage (append-only) or
-- delete for settings, so those privileges are not granted
-- in the first place. RLS remains the fine gate.

REVOKE ALL ON public.ai_project_settings, public.ai_usage
  FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE
  ON public.ai_project_settings TO authenticated;
GRANT SELECT, INSERT
  ON public.ai_usage TO authenticated;

-- SECURITY DEFINER functions are NOT public API (0011 M3
-- pattern): revoke EXECUTE from PUBLIC/anon. The aggregate
-- RPC is granted to authenticated (policies/triggers call
-- the rest as the querying role; trigger execution does
-- not check EXECUTE).
REVOKE EXECUTE ON FUNCTION public.enforce_ai_settings_rules()
  FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.audit_ai_settings_change()
  FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.ai_usage_reconcile(uuid, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ai_usage_reconcile(uuid, integer)
  TO authenticated;
REVOKE EXECUTE ON FUNCTION public.enforce_ai_usage_rules()
  FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.ai_usage_today(uuid)
  FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.enforce_audit_consistency()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ai_usage_today(uuid)
  TO authenticated;

-- Verification (run after applying, owner-present; expect
-- rowsecurity = true on both tables, 3 policies on
-- settings, 2 on usage, both ai triggers present, NO anon
-- grant rows, ai_usage_today executable by authenticated
-- only):
--   SELECT tablename, rowsecurity FROM pg_tables
--   WHERE schemaname = 'public'
--     AND tablename IN ('ai_project_settings', 'ai_usage');
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public'
--     AND tablename IN ('ai_project_settings', 'ai_usage');
--   SELECT tgname FROM pg_trigger
--   WHERE tgrelid IN ('public.ai_project_settings'::regclass,
--     'public.ai_usage'::regclass, 'public.audit_log'::regclass)
--     AND NOT tgisinternal;
--   SELECT grantee, table_name, privilege_type
--   FROM information_schema.role_table_grants
--   WHERE table_schema = 'public'
--     AND table_name IN ('ai_project_settings', 'ai_usage')
--   ORDER BY table_name, grantee, privilege_type;
-- Live-matrix probes (owner-present, after applying;
-- each must be REFUSED unless marked allowed):
--   1. Engineer/Field insert or update settings -> refused;
--      admin insert enabled=false -> allowed; engineer
--      select settings -> allowed; Field select -> empty.
--   2. Usage insert with no settings row / enabled=false
--      -> refused (ai-not-enabled trigger).
--   3. Field usage insert on enabled project -> refused
--      (policy + trigger role check).
--   4. Usage insert naming another actor -> refused.
--   5. Usage inserts past daily request/token cap (set a
--      tiny cap first) -> refused ai-cap-exceeded,
--      including two concurrent inserts at cap-1 (exactly
--      one allowed).
--   6. Usage insert with backdated day/created_at ->
--      stored as server UTC today (trigger-forced).
--   7. Update/delete ai_usage as admin -> refused
--      (no grant, no policy); delete settings -> refused.
--   8. Audit ai.explain naming nonexistent / other-actor /
--      other-project usage row -> refused; naming own real
--      usage row with exact metadata details -> allowed.
--   9. Audit ai.query over task='explain-qa' usage (and
--      vice versa) -> refused; details carrying a prompt /
--      response key or mismatched hash/tokens -> refused.
--  10. Field audit ai.explain -> refused (0011 policy +
--      vocabulary + ai block role check).
--  11. Anon select/insert on either table, anon execute
--      ai_usage_today -> permission denied.
--  12. ai_usage_today as engineer -> project totals match
--      admin's row sums; as Field/non-member -> zeros.
--  13. Admin toggles enabled / lowers a cap -> allowed AND
--      exactly one ai.settings audit row (old/new values);
--      re-saving unchanged settings -> no new audit row;
--      direct ai.settings audit insert -> refused (GUC).
--  14. Non-creator admin raises a cap above the default
--      (or inserts settings above it) -> refused
--      ai-cap-raise-owner-only; creator raises within the
--      CHECK ceiling -> allowed + audited; anyone past the
--      ceiling (1000 / 5M) -> CHECK refused.
--  15. ai_usage_reconcile own row -> tokens_reported set
--      once, second call returns false, other user's row
--      returns false; cap sums then count the greater of
--      reserved/reported (ai_usage_today reflects it).
--  16. Audit ai.explain with tokensReported mismatching
--      the reconciled column, or an extra details key ->
--      refused; matching/null tokensReported -> allowed.
-- ============================================================================
-- End of migration 0013 (draft — not applied).
-- ============================================================================
