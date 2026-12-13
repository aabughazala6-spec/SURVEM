/**
 * Traverse P-07 fix-round tests, part 2 — SURVEM-PS-05
 * (independent review 2026-12-13). Split from
 * `traverse-p07-fixes.test.ts` by the 500-line rule.
 *
 * - m7 closing-station angle on a closed traverse is a named
 *   error, never silently ignored (D-49).
 * - m8 observation traceability: target station must match,
 *   archived observations cannot be linked, one observation backs
 *   at most one leg.
 * - m5 run list: newest first, offset pagination reaches older
 *   runs.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { archiveObservation } from "../observation-status";
import { listTraverseRuns } from "../traverse-apply";
import { computeTraverse } from "../traverse-runs";
import {
  createTestDb,
  destroyTestDb,
  makeObservation,
} from "./db-helpers";
import { ADMIN_ID } from "./permissions-helpers";
import {
  savedSquareRun,
  seedSquare,
  squareDefinition,
} from "./traverse-runs-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("m7 — closing-station angle on a closed traverse", () => {
  it("is a named error, never silently ignored (D-49)", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({ closingStationAngleDeg: 90 }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain(
        "closing station angle is for link traverses only",
      );
    }
  });
});

describe("m8 — observation traceability (D-39)", () => {
  const matchingValues = { hzAngle: 270, vAngle: 0, slopeDist: 100 };

  it("rejects an observation measured at a different target station", async () => {
    const { project, dataset } = await seedSquare(db);
    // Values match leg S1→S2, but the observation targeted S3.
    const observation = await makeObservation(
      db,
      project.id,
      dataset.id,
      "S3",
      { values: matchingValues },
      ADMIN_ID,
    );
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({
        legs: [
          {
            fromCode: "S1",
            toCode: "S2",
            angleDeg: 90,
            horizontalDistance: 100,
            observationId: observation.id,
          },
          { fromCode: "S2", toCode: "S3", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S3", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain(
        "leg observation target does not match the leg target station",
      );
    }
  });

  it("rejects a leg linked to an archived observation", async () => {
    const { project, dataset } = await seedSquare(db);
    const observation = await makeObservation(
      db,
      project.id,
      dataset.id,
      "S2",
      { values: matchingValues },
      ADMIN_ID,
    );
    const archived = await archiveObservation(
      project.id,
      dataset.id,
      observation.id,
      db,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({
        legs: [
          {
            fromCode: "S1",
            toCode: "S2",
            angleDeg: 90,
            horizontalDistance: 100,
            observationId: observation.id,
          },
          { fromCode: "S2", toCode: "S3", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S3", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain("leg observation is archived");
    }
  });

  it("rejects one observation backing two legs", async () => {
    const { project, dataset } = await seedSquare(db);
    const observation = await makeObservation(
      db,
      project.id,
      dataset.id,
      "S2",
      { values: matchingValues },
      ADMIN_ID,
    );
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({
        legs: [
          {
            fromCode: "S1",
            toCode: "S2",
            angleDeg: 90,
            horizontalDistance: 100,
            observationId: observation.id,
          },
          {
            fromCode: "S2",
            toCode: "S3",
            angleDeg: 90,
            horizontalDistance: 100,
            observationId: observation.id,
          },
          { fromCode: "S3", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain(
        "observation is linked to more than one leg",
      );
    }
  });
});

describe("m5 — run list newest first with pagination", () => {
  it("default page is newest first; offset reaches older runs", async () => {
    const { project, dataset } = await seedSquare(db);
    await savedSquareRun(db, project.id, dataset.id, "TR-01");
    await savedSquareRun(db, project.id, dataset.id, "TR-02");
    await savedSquareRun(db, project.id, dataset.id, "TR-03");

    const all = await listTraverseRuns(
      project.id,
      dataset.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(all.ok).toBe(true);
    if (!all.ok) return;
    expect(all.value.map((run) => run.name)).toEqual([
      "TR-03",
      "TR-02",
      "TR-01",
    ]);

    const firstPage = await listTraverseRuns(
      project.id,
      dataset.id,
      { limit: 2, offset: 0 },
      db,
      ADMIN_ID,
    );
    expect(firstPage.ok).toBe(true);
    if (!firstPage.ok) return;
    expect(firstPage.value.map((run) => run.name)).toEqual([
      "TR-03",
      "TR-02",
    ]);

    const olderPage = await listTraverseRuns(
      project.id,
      dataset.id,
      { limit: 2, offset: 2 },
      db,
      ADMIN_ID,
    );
    expect(olderPage.ok).toBe(true);
    if (!olderPage.ok) return;
    expect(olderPage.value.map((run) => run.name)).toEqual(["TR-01"]);
  });
});
