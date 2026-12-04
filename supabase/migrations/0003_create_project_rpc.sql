-- ============================================================================
-- SURVEM cloud migration 0003 — create_project RPC (bootstrap fix)
-- ============================================================================
-- Fixes F-R1 (bootstrap deadlock, proven live 2026-12-04): the
-- memberships INSERT policy is admin-only, so a project creator could
-- never insert their own first admin membership row via plain REST —
-- a project could be created but never gain its first member.
-- Also fixes F-R3: `Prefer: return=representation` makes plain REST
-- project creation fail (Postgres applies the SELECT policy to the
-- RETURNING clause, and the creator fails it — and supabase-js sends
-- that header by default). This function returns the project row from
-- inside a SECURITY DEFINER function, so no read-back policy applies.
--
-- The function is the cloud mirror of the local same-transaction rule
-- (lib/memberships.ts: the creator's admin membership is inserted in
-- the same transaction as the project). The app — and the test plan —
-- must create projects through this RPC, never through a direct
-- POST /projects.
--
-- Rules enforced inside the function (never by caller-supplied values):
-- * the caller must be signed in (auth.uid() is not NULL);
-- * the O-1 bootstrap rule: no memberships at all, or admin somewhere
--   (public.is_admin_anywhere() from 0001);
-- * created_by is forced to auth.uid();
-- * the membership row is forced to (project, caller, 'admin') — the
--   role is NOT a parameter and can never be chosen by the caller;
-- * the project id may be client-generated (the app already generates
--   ids client-side, and F-R2 shows the creator cannot read the row
--   back — so the caller must know the id up front); NULL means
--   "generate one server-side".
--
-- Execution is restricted to the authenticated role: REVOKE from
-- PUBLIC, then GRANT to authenticated. (Even without that, an
-- anonymous caller would fail the auth.uid() check — the REVOKE is
-- belt and braces.)
--
-- Re-runnable: CREATE OR REPLACE FUNCTION + REVOKE/GRANT are
-- idempotent. No service_role anywhere.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.create_project(
  p_name text,
  p_description text DEFAULT NULL,
  p_id uuid DEFAULT NULL
)
RETURNS public.projects
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid := COALESCE(p_id, gen_random_uuid());
  v_project public.projects;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'must be signed in to create a project';
  END IF;
  IF NOT (
    NOT EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.user_id = auth.uid()
    )
    OR public.is_admin_anywhere()
  ) THEN
    RAISE EXCEPTION 'only a user with no memberships, or an admin somewhere, may create a project (bootstrap rule O-1)';
  END IF;
  INSERT INTO public.projects (id, name, description, created_by)
  VALUES (v_id, p_name, p_description, auth.uid())
  RETURNING * INTO v_project;
  INSERT INTO public.memberships (project_id, user_id, role)
  VALUES (v_id, auth.uid(), 'admin');
  RETURN v_project;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_project(text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_project(text, text, uuid) TO authenticated;

-- Verification (run after applying; expect one row, proname =
-- create_project, owned by postgres):
--   SELECT p.proname, r.rolname AS owner
--   FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
--   WHERE p.proname = 'create_project' AND p.pronamespace = 'public'::regnamespace;
-- Live proof comes from the test plan: POST /rest/v1/rpc/create_project
-- as a signed-in user must return 200 with the project row, and a
-- following GET /memberships as that user must show the admin row.
-- ============================================================================
-- End of migration 0003.
-- ============================================================================
