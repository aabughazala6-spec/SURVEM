-- ============================================================================
-- SURVEM cloud migration 0002 — table privileges (GRANTs)
-- ============================================================================
-- Follows 0001 (tables + RLS). 0001 created the tables but granted no
-- privileges, so the anon and authenticated roles got Postgres 42501
-- "permission denied" on every API call — the RLS policies existed but
-- could not be reached. This migration grants the coarse privileges;
-- RLS remains the fine gate.
--
-- Safety: granting INSERT/UPDATE/DELETE to anon is safe here because
-- RLS is enabled on all six tables and no policy matches an anonymous
-- caller (auth.uid() is NULL, so every policy check fails closed —
-- an anonymous read returns an empty array, never rows). Authenticated
-- users pass only through the policies in 0001.
--
-- Re-runnable: GRANT is idempotent — running this file twice is a no-op.
-- No service_role anywhere; the app keeps using the anon key only.
-- ============================================================================

GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.projects,
     public.datasets,
     public.memberships,
     public.points,
     public.observations,
     public.audit_log
  TO anon, authenticated;

-- Verification (run after applying; expect 48 rows: 6 tables x 2 roles
-- x 4 privileges):
--   SELECT grantee, table_name, privilege_type
--   FROM information_schema.role_table_grants
--   WHERE table_schema = 'public'
--     AND table_name IN ('projects','datasets','memberships','points',
--                        'observations','audit_log')
--     AND grantee IN ('anon','authenticated')
--   ORDER BY table_name, grantee, privilege_type;
-- ============================================================================
-- End of migration 0002.
-- ============================================================================
