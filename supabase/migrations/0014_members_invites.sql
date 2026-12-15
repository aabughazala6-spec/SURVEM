-- ============================================================================
-- SURVEM cloud migration 0014 — project members & invites (batch 3)
-- ============================================================================
-- PREPARED, NOT YET APPLIED. Apply live only on the owner's word, from
-- the Supabase dashboard SQL editor (or `supabase db push`), after
-- 0001-0013. The client code for this batch treats a missing
-- profiles/project_invites table as a named "not ready" state, so
-- deploying the app before this migration degrades to a declared
-- unavailable panel, never a crash — but member management only works
-- once this file is applied.
--
-- What this adds:
-- * `profiles` — one row per Auth user (id, email, display_name) so
--   the members list can show a name/email instead of a UUID. The app
--   upserts the signed-in user's own row on sign-in; RLS lets a user
--   write only their own row and only with the email their JWT
--   actually carries (no impersonating a colleague's address in the
--   list), and read only their own row plus rows of users they share
--   a project with (co-members). No directory: a user with no shared
--   project is invisible. Existing Auth users are backfilled from
--   auth.users at apply time (guarded, see below).
-- * `project_invites` — email-addressed invitations
--   (project_id, normalized email, role, invited_by, status
--   pending/accepted/revoked). Project admins manage invites;
--   the invitee can read invites addressed to the email claim in
--   their own JWT. Acceptance is ONLY through the
--   `accept_project_invite` RPC (SECURITY DEFINER): it re-checks the
--   JWT email against the invite, creates the membership with the
--   invited role, marks the invite accepted, and writes the audit
--   row — one transaction. A trigger refuses a direct UPDATE into
--   'accepted', so an admin cannot fake an acceptance and an invitee
--   cannot self-accept at a different role. Revoked/accepted invites
--   are terminal history (no DELETE grant/policy — revoke, never
--   erase; §5.2 no blind deletion).
-- * `my_pending_invites()` — the invitee is not a project member yet,
--   so projects_select_member hides the project name from them. This
--   RPC returns only invites addressed to the caller's JWT email,
--   with the project name, for the dashboard banner. It exposes
--   nothing else about the project.
-- * Last-admin guard: already enforced server-side by
--   trg_memberships_rules (0001: demote/remove of the last admin
--   raises). This migration does not duplicate it; the client checks
--   first for a friendly message and the trigger decides. Declared
--   race (0001 note): two concurrent removals of the last two admins
--   can both pass the trigger check — unchanged by this batch.
--
-- Sync/audit declarations:
-- * Member operations are CLOUD-ONLY and online-only. They are not
--   queued in the local sync outbox and are unavailable offline or in
--   local-only mode; the panel says so. A membership created/changed/
--   removed here is cloud-authoritative and reaches local replicas
--   through the normal sync pull. Until a removed member's device
--   pulls, its local replica may still show the project, but cloud
--   RLS already denies that user — declared, not hidden.
-- * Audit: invite acceptance is audited inside the RPC (atomic).
--   Invite create/revoke and role change/remove are audited by the
--   app writing an audit_log row after the mutation (the established
--   pattern; non-atomic — if that insert fails the app surfaces it
--   and the mutation stands). audit_log has no action CHECK, so the
--   new actions (invite.create / invite.revoke / invite.accept /
--   membership.role / membership.remove) need no schema change.
-- * Email is the invite identity. If a user changes their Auth email,
--   pending invites to the old address no longer match and must be
--   re-sent; profiles.email follows the JWT on next sign-in.
--   Inviting an address that is already a member is refused by the
--   client when the member's profile is visible, and the accept RPC
--   is idempotent if it happens anyway (existing membership kept,
--   invite marked accepted, role NOT silently changed).
--
-- Re-runnable: CREATE TABLE/INDEX IF NOT EXISTS, CREATE OR REPLACE
-- FUNCTION, DROP POLICY/TRIGGER IF EXISTS before CREATE, idempotent
-- grants/revokes, backfill ON CONFLICT DO NOTHING. No service_role.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- The caller's normalized email from the JWT claim, or NULL when the
-- token carries none. Invite matching always uses this claim — never
-- a client-supplied address and never the profiles row.
CREATE OR REPLACE FUNCTION public.current_email()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT NULLIF(lower(btrim(auth.jwt() ->> 'email')), '');
$$;

-- True when the caller shares at least one project with p_user_id.
-- SECURITY DEFINER for the same reason as the 0001 helpers: the
-- profiles SELECT policy must see membership rows without recursing
-- through the memberships policy. Returns a boolean, never rows.
CREATE OR REPLACE FUNCTION public.is_co_member(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships mine
    JOIN public.memberships theirs
      ON theirs.project_id = mine.project_id
    WHERE mine.user_id = auth.uid()
      AND theirs.user_id = p_user_id
  );
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY,
  -- Normalized at rest: lowercase, trimmed, email-shaped. The client
  -- normalizes before sending; the CHECK refuses anything else.
  email text NOT NULL
    CHECK (email = lower(btrim(email)))
    CHECK (char_length(email) BETWEEN 3 AND 254)
    CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  display_name text
    CHECK (display_name IS NULL
           OR char_length(btrim(display_name)) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.project_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  email text NOT NULL
    CHECK (email = lower(btrim(email)))
    CHECK (char_length(email) BETWEEN 3 AND 254)
    CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  role text NOT NULL CHECK (role IN ('admin', 'engineer', 'field')),
  invited_by uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'revoked')),
  accepted_by uuid,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Acceptance fields exist exactly when the invite was accepted.
  CHECK ((status = 'accepted') = (accepted_by IS NOT NULL)),
  CHECK ((status = 'accepted') = (accepted_at IS NOT NULL))
);

-- One pending invite per (project, email): re-inviting the same
-- address while one is pending is a uniqueness error the client maps
-- to a friendly message. Revoked/accepted history does not block a
-- fresh invite.
CREATE UNIQUE INDEX IF NOT EXISTS project_invites_pending_unique
  ON public.project_invites (project_id, email)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS project_invites_email_status_idx
  ON public.project_invites (email, status);
CREATE INDEX IF NOT EXISTS project_invites_project_id_idx
  ON public.project_invites (project_id);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_invites ENABLE ROW LEVEL SECURITY;

-- --- profiles ---------------------------------------------------------------
-- Select: own row, or a co-member's row. Nobody else — no user
-- directory, no email harvesting across projects.
DROP POLICY IF EXISTS profiles_select_self_or_co_member ON public.profiles;
CREATE POLICY profiles_select_self_or_co_member ON public.profiles
  FOR SELECT USING (
    id = auth.uid() OR public.is_co_member(id)
  );

-- Insert/update: own row only, and the email must be the JWT's own
-- email claim — a profile can never claim someone else's address.
DROP POLICY IF EXISTS profiles_insert_self ON public.profiles;
CREATE POLICY profiles_insert_self ON public.profiles
  FOR INSERT WITH CHECK (
    id = auth.uid() AND email = public.current_email()
  );

DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self ON public.profiles
  FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid() AND email = public.current_email());

-- Delete: NO POLICY. A profile is identity history for audit/members.

-- --- project_invites ----------------------------------------------------------
-- Select: project admins (management list) or the invitee themself
-- (JWT email match). Other members do not see who was invited.
DROP POLICY IF EXISTS project_invites_select_admin_or_invitee
  ON public.project_invites;
CREATE POLICY project_invites_select_admin_or_invitee
  ON public.project_invites
  FOR SELECT USING (
    public.has_project_role(project_id, ARRAY['admin'])
    OR (public.current_email() IS NOT NULL
        AND email = public.current_email())
  );

-- Insert: project admin only, as themself, born pending. The trigger
-- below additionally freezes the identity fields afterwards.
DROP POLICY IF EXISTS project_invites_insert_admin ON public.project_invites;
CREATE POLICY project_invites_insert_admin ON public.project_invites
  FOR INSERT WITH CHECK (
    public.has_project_role(project_id, ARRAY['admin'])
    AND invited_by = auth.uid()
    AND status = 'pending'
    AND accepted_by IS NULL
    AND accepted_at IS NULL
  );

-- Update: project admin only (in practice: revoke). The trigger
-- refuses transitions into 'accepted' outside the accept RPC and
-- refuses any change once the invite is terminal, so this policy
-- cannot be used to fake or rewrite an acceptance.
DROP POLICY IF EXISTS project_invites_update_admin ON public.project_invites;
CREATE POLICY project_invites_update_admin ON public.project_invites
  FOR UPDATE
  USING (public.has_project_role(project_id, ARRAY['admin']))
  WITH CHECK (public.has_project_role(project_id, ARRAY['admin']));

-- Delete: NO POLICY. Revoke instead; the invite is history.

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- updated_at honesty, reusing the 0001 function.
DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_project_invites_updated_at ON public.project_invites;
CREATE TRIGGER trg_project_invites_updated_at
  BEFORE UPDATE ON public.project_invites
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Invite state machine: pending -> revoked (admin, direct) or
-- pending -> accepted (accept RPC only). Identity fields are frozen;
-- changing the role means revoke + re-invite, so the history shows
-- both. The RPC proves itself with a transaction-local setting
-- naming the invite id; a direct client UPDATE cannot set it
-- through PostgREST.
CREATE OR REPLACE FUNCTION public.enforce_invite_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.project_id IS DISTINCT FROM NEW.project_id
     OR OLD.email IS DISTINCT FROM NEW.email
     OR OLD.role IS DISTINCT FROM NEW.role
     OR OLD.invited_by IS DISTINCT FROM NEW.invited_by
     OR OLD.created_at IS DISTINCT FROM NEW.created_at THEN
    RAISE EXCEPTION 'invite project/email/role/inviter cannot change';
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'invite % is % and can no longer change',
      OLD.id, OLD.status;
  END IF;
  IF NEW.status = 'accepted'
     AND COALESCE(current_setting('survem.invite_accept', true), '')
         <> OLD.id::text THEN
    RAISE EXCEPTION 'invites are accepted only through accept_project_invite';
  END IF;
  IF NEW.status = 'revoked'
     AND (NEW.accepted_by IS NOT NULL OR NEW.accepted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'a revoked invite cannot carry acceptance fields';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_project_invites_rules ON public.project_invites;
CREATE TRIGGER trg_project_invites_rules
  BEFORE UPDATE ON public.project_invites
  FOR EACH ROW EXECUTE FUNCTION public.enforce_invite_rules();

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------

-- Pending invites addressed to the caller, with project names, for
-- the dashboard banner. SECURITY DEFINER because the invitee cannot
-- read the project row yet; the email filter is the JWT claim, so
-- the function can only ever return the caller's own invites.
CREATE OR REPLACE FUNCTION public.my_pending_invites()
RETURNS TABLE (
  invite_id uuid,
  project_id uuid,
  project_name text,
  role text,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT i.id, i.project_id, p.name, i.role, i.created_at
  FROM public.project_invites i
  JOIN public.projects p ON p.id = i.project_id
  WHERE i.status = 'pending'
    AND public.current_email() IS NOT NULL
    AND i.email = public.current_email()
  ORDER BY i.created_at;
$$;

-- Accept an invite: the ONLY path from pending to accepted and the
-- only way an invite creates a membership. Everything is derived
-- from the invite row + the caller's JWT; the caller chooses nothing
-- but which invite. Idempotent for an existing member (membership
-- kept as-is, invite closed as accepted). Audited in-transaction.
CREATE OR REPLACE FUNCTION public.accept_project_invite(p_invite_id uuid)
RETURNS TABLE (
  project_id uuid,
  project_name text,
  role text,
  already_member boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invite public.project_invites;
  v_existing_role text;
  v_project_name text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'must be signed in to accept an invite';
  END IF;
  IF public.current_email() IS NULL THEN
    RAISE EXCEPTION 'your account has no email claim to match the invite';
  END IF;

  SELECT * INTO v_invite
  FROM public.project_invites i
  WHERE i.id = p_invite_id
  FOR UPDATE;
  IF NOT FOUND OR v_invite.email <> public.current_email() THEN
    -- Same error for missing and not-yours: do not confirm that an
    -- invite id exists for someone else (AC-07 discipline).
    RAISE EXCEPTION 'invite not found';
  END IF;
  IF v_invite.status <> 'pending' THEN
    RAISE EXCEPTION 'invite is % and can no longer be accepted',
      v_invite.status;
  END IF;

  SELECT m.role INTO v_existing_role
  FROM public.memberships m
  WHERE m.project_id = v_invite.project_id
    AND m.user_id = auth.uid();

  IF v_existing_role IS NULL THEN
    INSERT INTO public.memberships (project_id, user_id, role)
    VALUES (v_invite.project_id, auth.uid(), v_invite.role);
  END IF;

  -- Prove to trg_project_invites_rules that this acceptance comes
  -- from the RPC, for this invite, in this transaction only.
  PERFORM set_config('survem.invite_accept', v_invite.id::text, true);
  UPDATE public.project_invites
  SET status = 'accepted',
      accepted_by = auth.uid(),
      accepted_at = now()
  WHERE id = v_invite.id;

  INSERT INTO public.audit_log
    (actor, action, table_name, record_id, project_id, details)
  VALUES (
    auth.uid(),
    'invite.accept',
    'project_invites',
    v_invite.id,
    v_invite.project_id,
    jsonb_build_object(
      'email', v_invite.email,
      'role', COALESCE(v_existing_role, v_invite.role),
      'alreadyMember', v_existing_role IS NOT NULL
    )
  );

  SELECT p.name INTO v_project_name
  FROM public.projects p
  WHERE p.id = v_invite.project_id;

  RETURN QUERY SELECT
    v_invite.project_id,
    v_project_name,
    COALESCE(v_existing_role, v_invite.role),
    v_existing_role IS NOT NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- Backfill profiles for existing Auth users (apply-time only)
-- ---------------------------------------------------------------------------
-- Guarded so the file still runs on a plain Postgres without the
-- Supabase auth schema. ON CONFLICT DO NOTHING keeps re-runs and any
-- profile the app already wrote untouched. Users without an email
-- are skipped (their members-list row shows the declared
-- unknown-member label until they sign in with an email account).
DO $$
BEGIN
  IF to_regclass('auth.users') IS NOT NULL THEN
    INSERT INTO public.profiles (id, email)
    SELECT u.id, lower(btrim(u.email))
    FROM auth.users u
    WHERE u.email IS NOT NULL
      AND lower(btrim(u.email)) ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
    ON CONFLICT (id) DO NOTHING;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Grants (0013 tightening pattern: no anonymous path at all)
-- ---------------------------------------------------------------------------

REVOKE ALL ON public.profiles, public.project_invites
  FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.project_invites TO authenticated;
-- No DELETE grant on either table: revoke/terminal history only.

REVOKE EXECUTE ON FUNCTION public.current_email() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_email() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.is_co_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_co_member(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.enforce_invite_rules() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.my_pending_invites() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_pending_invites() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.accept_project_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_project_invite(uuid) TO authenticated;

-- Verification (run after applying, owner-present; expect
-- rowsecurity = true on both tables, policies: profiles 3,
-- project_invites 3, NO anon grant rows, both RPCs executable by
-- authenticated only, profiles backfilled for existing users):
--   SELECT tablename, rowsecurity FROM pg_tables
--   WHERE schemaname = 'public'
--     AND tablename IN ('profiles', 'project_invites');
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public'
--     AND tablename IN ('profiles', 'project_invites')
--   ORDER BY tablename, policyname;
--   SELECT grantee, table_name, privilege_type
--   FROM information_schema.role_table_grants
--   WHERE table_schema = 'public'
--     AND table_name IN ('profiles', 'project_invites')
--   ORDER BY table_name, grantee, privilege_type;
--   SELECT count(*) FROM public.profiles;
-- Live proof to run after applying (two test accounts):
--   1. Admin invites engineer@example.com -> pending row visible to
--      admin, invisible to a third account, visible to the invitee.
--   2. Invitee accepts from the dashboard banner -> membership row
--      with the invited role, invite accepted, one invite.accept
--      audit row; accepting again raises 'invite is accepted...'.
--   3. Direct UPDATE of an invite to status='accepted' as admin
--      raises 'invites are accepted only through...'.
--   4. Revoked invite cannot be accepted; re-invite after revoke
--      succeeds; duplicate pending invite hits the unique index.
--   5. Members list shows emails/names, never UUIDs; a non-member
--      reads zero profiles and zero invites.
--   6. Demoting/removing the last admin still raises (0001 trigger).
-- ============================================================================
-- End of migration 0014 (prepared — not applied).
-- ============================================================================
