-- ============================================================================
-- SURVEM cloud migration 0017 — audit membership + anon revoke (DRAFT)
-- ============================================================================
-- DRAFT ONLY — NOT APPLIED. Owner applies after review (P0-A2).
--
-- Findings this closes:
-- 1. audit_log.project_id is nullable in the column definition (0001),
--    even though INSERT policies (0004 admin/engineer, 0011 field-own)
--    and the consistency trigger already require it. A SECURITY DEFINER
--    path or a future policy edit could still write project-less audit
--    rows. This migration makes the column NOT NULL and re-asserts the
--    membership INSERT policies verbatim (idempotent DROP/CREATE).
-- 2. Migrations 0002/0004-0012 GRANT SELECT/INSERT/UPDATE/DELETE to
--    anon on most public tables, relying on RLS failing closed. That
--    is defence-in-depth debt: one future permissive policy would
--    expose anon writes. This migration REVOKEs all DML from anon on
--    every existing public table; authenticated grants are untouched
--    (RLS remains the fine gate for signed-in users).
--
-- RISK / OWNER DECISION: if any existing audit_log row has
-- project_id IS NULL (possible for rows written between 0001 and
-- 0004, when NULL was allowed), SET NOT NULL would fail. The
-- preflight below raises a named error with the count instead of
-- deleting or backfilling anything (no blind deletion). Owner
-- decides disposition of such rows before re-running.
--
-- Note: ai_project_settings / ai_usage (0013) may not exist live yet;
-- the dynamic loop only touches tables that exist, so this file is
-- safe either way. If 0013 is applied later, its grants are
-- authenticated-only already (checked 2026-12-17).
-- ============================================================================

-- --- 1. Preflight: refuse, never silently fix ------------------------------
DO $$
DECLARE
  v_nulls bigint;
BEGIN
  SELECT count(*) INTO v_nulls
  FROM public.audit_log WHERE project_id IS NULL;
  IF v_nulls > 0 THEN
    RAISE EXCEPTION
      '0017 preflight: % audit_log row(s) have project_id IS NULL; '
      'owner must decide their disposition before SET NOT NULL', v_nulls;
  END IF;
END;
$$;

-- --- 2. project_id NOT NULL --------------------------------------------------
ALTER TABLE public.audit_log
  ALTER COLUMN project_id SET NOT NULL;

-- --- 3. Re-assert membership INSERT policies (verbatim 0004 + 0011) --------
DROP POLICY IF EXISTS audit_log_insert_authenticated ON public.audit_log;
DROP POLICY IF EXISTS audit_log_insert_member_admin_engineer
  ON public.audit_log;
CREATE POLICY audit_log_insert_member_admin_engineer ON public.audit_log
  FOR INSERT WITH CHECK (
    actor = auth.uid()
    AND project_id IS NOT NULL
    AND public.has_project_role(project_id, ARRAY['admin', 'engineer'])
  );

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

-- --- 4. REVOKE all DML from anon on every existing public table ------------
-- Explicit list for review (28 tables across 0001-0016); the loop
-- applies to those that exist and skips the rest with a NOTICE, so a
-- not-yet-applied 0013 does not break this migration. Any public
-- table NOT in this list is also revoked (future-proof) and named
-- in a NOTICE for the owner's review.
DO $$
DECLARE
  t text;
  expected text[] := ARRAY[
    'projects','datasets','memberships','points','observations',
    'audit_log','imports','traverses','qa_runs','qa_issues','exports',
    'leveling_runs','reports','review_records','stakeout_runs',
    'surfaces','volumes','tasks','task_events','field_notes',
    'field_checks','point_clouds','cloud_products',
    'ai_project_settings','ai_usage','profiles','project_invites',
    'schema_markers'];
BEGIN
  FOREACH t IN ARRAY expected LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE NOTICE '0017: table public.% does not exist, skipped', t;
    ELSE
      EXECUTE format(
        'REVOKE SELECT, INSERT, UPDATE, DELETE ON public.%I FROM anon', t);
    END IF;
  END LOOP;

  FOR t IN
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND NOT (tablename = ANY (expected))
  LOOP
    RAISE NOTICE '0017: unexpected public table %, revoking anon DML', t;
    EXECUTE format(
      'REVOKE SELECT, INSERT, UPDATE, DELETE ON public.%I FROM anon', t);
  END LOOP;
END;
$$;

-- Future tables created by the migration role should not silently
-- regain anon DML via default privileges. (No-op if none were set.)
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM anon;

-- --- Verification (owner, after applying) -----------------------------------
-- Expect 0 rows:
--   SELECT table_name, privilege_type
--   FROM information_schema.role_table_grants
--   WHERE table_schema='public' AND grantee='anon'
--     AND privilege_type IN ('SELECT','INSERT','UPDATE','DELETE');
-- Expect is_nullable='NO':
--   SELECT is_nullable FROM information_schema.columns
--   WHERE table_schema='public' AND table_name='audit_log'
--     AND column_name='project_id';
-- ============================================================================
-- End of migration 0017 (DRAFT).
-- ============================================================================
