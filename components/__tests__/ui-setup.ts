/**
 * Shared setup for the P-05 component tests (jsdom environment).
 *
 * Import this FIRST in every UI test file, before anything that
 * transitively imports Dexie: fake-indexeddb must be installed before
 * Dexie captures the IndexedDB globals (see lib/__tests__/db-helpers.ts).
 *
 * jsdom's crypto has no `randomUUID`, which the P-03 data layer uses
 * for new ids — polyfill it from Node's crypto when it is missing.
 * jsdom also has no `crypto.subtle`, which the P-04 data layer uses
 * for the file SHA-256 fingerprint — polyfill it from Node's
 * webcrypto the same way (the browser has it; only jsdom lacks it).
 *
 * After every test the rendered tree is unmounted, the app store is
 * reset, and the app Dexie database is deleted, so tests never leak
 * state into each other. Tests use the app store singleton (the pages
 * are wired to it); seeding goes through the P-03 functions against
 * the app `db` singleton.
 */
import "fake-indexeddb/auto";

import { randomUUID, webcrypto } from "node:crypto";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import { db } from "../../lib/db";
import { LOCALE_STORAGE_KEY } from "../../lib/i18n";
import { useSurvemStore } from "../../lib/store";

// PS-11 D-135: the test environment is pinned to English. The app
// default is Arabic (D-123); existing tests assert English text, so
// the stored choice is seeded to "en" here and re-seeded after
// every test (Arabic tests opt in explicitly via LocaleProvider).
window.localStorage.setItem(LOCALE_STORAGE_KEY, "en");

const cryptoObj = globalThis.crypto as Crypto | undefined;
if (cryptoObj === undefined) {
  (globalThis as unknown as { crypto: Crypto }).crypto = {
    randomUUID,
    subtle: webcrypto.subtle,
  } as unknown as Crypto;
} else {
  if (typeof cryptoObj.randomUUID !== "function") {
    cryptoObj.randomUUID = randomUUID;
  }
  if (
    typeof (cryptoObj as unknown as { subtle?: unknown }).subtle !==
    "object"
  ) {
    // Node's SubtleCrypto differs from the DOM type (Ed25519
    // overloads), so assign through unknown — the value is what
    // the data layer calls, not the declared DOM type.
    (cryptoObj as unknown as { subtle: unknown }).subtle =
      webcrypto.subtle;
  }
}

afterEach(async () => {
  cleanup();
  // The dataset workspace persists its active tab in the URL hash;
  // never leak a tab choice into the next test.
  window.history.replaceState(null, "", window.location.pathname);
  window.localStorage.setItem(LOCALE_STORAGE_KEY, "en");
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
  useSurvemStore.getState().reset();
  // Wipe the data but keep the database open: db.delete() closes the
  // shared singleton, and the next test would fail with
  // DatabaseClosedError. Clearing all ten tables is enough isolation —
  // the store state is reset above and the persisted ids with it.
  await db.projects.clear();
  await db.datasets.clear();
  await db.memberships.clear();
  await db.points.clear();
  await db.observations.clear();
  await db.imports.clear();
  await db.traverses.clear();
  await db.levelingRuns.clear();
  await db.qaRuns.clear();
  await db.qaIssues.clear();
  await db.exports.clear();
  await db.reports.clear();
  await db.syncOutbox.clear();
  await db.auditLog.clear();
  await db.syncState.clear();
});

/**
 * Next 15 route params: pages receive `params` as a Promise and
 * unwrap it with React `use()`. A plain Promise.resolve(...) makes
 * the page suspend, and the retry never flushes inside Testing
 * Library's sync act scope. Next itself hands client pages an
 * already-fulfilled thenable carrying React's status/value fields,
 * so tests pass the same shape: `use()` unwraps it synchronously.
 */
export function resolvedParams<T>(value: T): Promise<T> {
  const promise = Promise.resolve(value) as Promise<T> & {
    status: string;
    value: T;
  };
  promise.status = "fulfilled";
  promise.value = value;
  return promise;
}
