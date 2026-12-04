/**
 * Local user placeholder — SURVEM-PS-01 P-05, Auth wiring.
 *
 * FR-01 requires every project to record its creator (`createdBy`) and
 * every dataset its owner (`ownerId`), but there is no signed-in user
 * until Supabase Auth (D-01) supplies a session. This id is the
 * signed-out fallback: the store's `actingUserId` holds it while
 * signed out, and AuthProvider replaces it with the session user's id
 * when signed in. The data layer still defaults to this value when a
 * caller passes no acting user, so the signed-out path works exactly
 * as it did before Auth wiring.
 *
 * This is a deliberate, documented fallback — not a silent assumption.
 */
export const LOCAL_USER_ID = "local-user";
