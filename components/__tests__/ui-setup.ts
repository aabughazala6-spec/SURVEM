/**
 * Shared setup for the P-05 component tests (jsdom environment).
 *
 * Import this FIRST in every UI test file, before anything that
 * transitively imports Dexie: fake-indexeddb must be installed before
 * Dexie captures the IndexedDB globals (see lib/__tests__/db-helpers.ts).
 *
 * jsdom's crypto has no `randomUUID`, which the P-03 data layer uses
 * for new ids — polyfill it from Node's crypto when it is missing.
 *
 * After every test the rendered tree is unmounted, the app store is
 * reset, and the app Dexie database is deleted, so tests never leak
 * state into each other. Tests use the app store singleton (the pages
 * are wired to it); seeding goes through the P-03 functions against
 * the app `db` singleton.
 */
import "fake-indexeddb/auto";

import { randomUUID } from "node:crypto";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import { db } from "../../lib/db";
import { useSurvemStore } from "../../lib/store";

const cryptoObj = globalThis.crypto as Crypto | undefined;
if (cryptoObj === undefined) {
  (globalThis as unknown as { crypto: Crypto }).crypto = {
    randomUUID,
  } as Crypto;
} else if (typeof cryptoObj.randomUUID !== "function") {
  cryptoObj.randomUUID = randomUUID;
}

afterEach(async () => {
  cleanup();
  useSurvemStore.getState().reset();
  // Wipe the data but keep the database open: db.delete() closes the
  // shared singleton, and the next test would fail with
  // DatabaseClosedError. Clearing all five tables is enough isolation —
  // the store state is reset above and the persisted ids with it.
  await db.projects.clear();
  await db.datasets.clear();
  await db.memberships.clear();
  await db.points.clear();
  await db.observations.clear();
});
