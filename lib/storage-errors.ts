/**
 * Storage-failure guard — SURVEM-PS-01 P-07 (§8 failure case "lost
 * connection during local save").
 *
 * The data layer's contract (P-03) is that every function returns a
 * discriminated Result, so failures are explicit and must be handled
 * by the caller. A Dexie/IndexedDB throw — storage full, database
 * closed, quota exceeded — used to escape that contract as a thrown
 * exception, which left the UI forms stuck in "saving" with no error
 * shown and the failure silent. `withStorageErrors` wraps the public
 * Result-returning data-layer functions so an unexpected storage
 * throw comes back as a visible `{ ok: false }` error instead.
 * Nothing is changed by a failed write: Dexie transactions roll back
 * on error and a failed single put/add writes nothing, so the message
 * can honestly say nothing was changed.
 *
 * Functions that return plain values (listProjects, getMembershipRole,
 * canCreateProject) are NOT wrapped — their callers already handle
 * throws (the store's loadProjects catches; createProject's own
 * wrapper catches the throws from the checks it calls).
 */
export function withStorageErrors<
  TArgs extends unknown[],
  TResult extends { ok: boolean },
>(
  operation: string,
  fn: (...args: TArgs) => Promise<TResult>,
): (...args: TArgs) => Promise<TResult> {
  return async (...args: TArgs): Promise<TResult> => {
    try {
      return await fn(...args);
    } catch (caught) {
      const detail =
        caught instanceof Error ? caught.message : String(caught);
      return {
        ok: false,
        errors: [
          `could not complete ${operation} — local storage failed (${detail}); nothing was changed, try again`,
        ],
      } as unknown as TResult;
    }
  };
}
