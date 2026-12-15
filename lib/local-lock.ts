/**
 * Local data lock — batch 4.
 *
 * Signing out erases this device's Dexie working replica, so the
 * next person on a shared device does not inherit the previous
 * user's projects. The cloud is authoritative (Baseline §6.2):
 * synced data downloads again on the next sign-in. The one real
 * loss is work that never synced — the pending sync outbox — so
 * the auth UI reads {@link readLocalReplicaState} first, warns
 * with the exact pending count (declared loss), and only wipes
 * after the user confirms; cancelling leaves the session and the
 * replica untouched.
 *
 * This is the one deliberate exception to "no blind deletion":
 * it is user-consented, warned, and scoped to the local replica
 * only — nothing is deleted from the cloud. The database itself
 * is kept (schema intact, singleton stays open); every table is
 * cleared in ONE readwrite transaction, so a failure mid-wipe
 * rolls back instead of leaving a half-erased replica.
 *
 * Out of scope, declared: display preferences in localStorage
 * (locale, report organization name, basemap/assistant
 * acknowledgements) are not project data and survive; the
 * service-worker cache holds only the app shell, never data.
 */

import { db, type SurvemDb } from "./db";

/** What sign-out would erase, read before any warning is shown. */
export interface LocalReplicaState {
  /** Unsynced outbox intents — erased work that exists nowhere else. */
  pendingOutbox: number;
  /** Projects in the local replica (synced ones re-download). */
  projectCount: number;
}

/**
 * Count the pending outbox and local projects. Throws on a
 * storage failure: the caller must fail closed (stay signed in)
 * rather than guess that nothing would be lost.
 */
export async function readLocalReplicaState(
  dbInstance: SurvemDb = db,
): Promise<LocalReplicaState> {
  const [pendingOutbox, projectCount] = await Promise.all([
    dbInstance.syncOutbox.count(),
    dbInstance.projects.count(),
  ]);
  return { pendingOutbox, projectCount };
}

/**
 * Erase every table of the local replica atomically. Throws on
 * failure (transaction rolled back, replica intact) so the
 * caller can abort the sign-out and say so.
 */
export async function wipeLocalReplica(
  dbInstance: SurvemDb = db,
): Promise<void> {
  const tables = dbInstance.tables;
  await dbInstance.transaction("rw", tables, async () => {
    for (const table of tables) {
      await table.clear();
    }
  });
}
