/**
 * Local user placeholder — SURVEM-PS-01 P-05.
 *
 * FR-01 requires every project to record its creator (`createdBy`) and
 * every dataset its owner (`ownerId`), but there is no signed-in user
 * yet: Supabase Auth (D-01) is connected at the project level, and the
 * auth wiring that turns it into a session lands in a later step.
 * Until then the UI records the creator/owner as this placeholder id.
 *
 * This is a deliberate, documented gap — not a silent assumption — and
 * the auth wiring replaces this single constant, nothing else.
 */
export const LOCAL_USER_ID = "local-user";
