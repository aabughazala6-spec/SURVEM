/**
 * F-01 regression tests (P-08) — dataset-scoped list queries (§6.3).
 *
 * The reviewer's RT-11 probe showed listPoints walking the GLOBAL
 * createdAt index: with several datasets of thousands of points each,
 * the last dataset's page cost ~60x the first (6.2 ms vs 169.4 ms).
 * These tests lock in the fix: pages must return the same rows in
 * the same order as the old shape (checked against the old query
 * computed inline), and the last dataset's page must stay close to
 * the first's (median of 3, bound 5x — the old shape measured ~27x,
 * the fixed shape ~1.1x).
 *
 * Note (honest): the §6.3 shape loads the whole dataset per page, so
 * the single-dataset 50k page is slower than the old walk under
 * fake-indexeddb (~500 ms vs ~2.5 ms) — see the REVIEW-PS-02
 * addendum and the bench. No test here asserts that number; the
 * compound `[datasetId+createdAt]` index that fixes both cases is
 * the Dexie schema v4 follow-up (spec §6.2 amendment) — see
 * `lib/__tests__/points-list-v4.test.ts`, which proves the v4
 * shape returns the same rows/order and the 50k page is fast again.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { listObservations } from "../observations";
import { listPoints } from "../points";
import { createTestDb, destroyTestDb, TEST_CRS } from "./db-helpers";
import { ADMIN_ID, makeDatasetAs, seedCrsProject } from "./permissions-helpers";
import type { Observation, SurveyPoint } from "../types";

const DATASETS = 5;
const POINTS_PER_DATASET = 2000;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

describe("listPoints/listObservations dataset-scoped queries (P-08 F-01)", () => {
  let testDb: SurvemDb;
  let projectId: string;
  let datasetIds: string[];

  beforeEach(async () => {
    testDb = createTestDb();
    const seeded = await seedCrsProject(testDb);
    projectId = seeded.project.id;
    datasetIds = [seeded.dataset.id];
    for (let d = 1; d < DATASETS; d++) {
      const ds = await makeDatasetAs(
        testDb,
        projectId,
        ADMIN_ID,
        `Field ${d}`,
        "field",
        TEST_CRS,
      );
      datasetIds.push(ds.id);
    }
    // Seed SEQUENTIALLY (dataset after dataset), as the reviewer's
    // RT-11 probe did: that is the shape that exposes the global
    // walk — later datasets' points sit at the END of the createdAt
    // index. The stamp is unique per point and monotonic.
    const stamp = Date.now();
    for (let d = 0; d < DATASETS; d++) {
      const rows: SurveyPoint[] = Array.from(
        { length: POINTS_PER_DATASET },
        (_, i) => ({
          id: `pt-${d}-${i}`,
          datasetId: datasetIds[d],
          code: `P-${d}-${i}`,
          easting: 500000 + i,
          northing: 4000000 + i,
          elevation: null,
          heightKind: "unknown",
          crs: TEST_CRS.id,
          description: undefined,
          accuracy: undefined,
          origin: "manual",
          status: "active",
          createdBy: ADMIN_ID,
          createdAt: stamp + d * POINTS_PER_DATASET + i,
          updatedAt: stamp + d * POINTS_PER_DATASET + i,
        }),
      );
      await testDb.points.bulkAdd(rows);
    }
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  it("returns the same rows in the same order as the old global-walk shape", async () => {
    const datasetId = datasetIds[DATASETS - 1];
    for (const { offset, limit } of [
      { offset: 0, limit: 100 },
      { offset: 100, limit: 100 },
      { offset: 1900, limit: 100 },
    ]) {
      const listed = await listPoints(
        projectId,
        datasetId,
        { offset, limit },
        testDb,
        ADMIN_ID,
      );
      expect(listed.ok).toBe(true);
      const expected = await testDb.points
        .orderBy("createdAt")
        .filter((p) => p.datasetId === datasetId && p.status === "active")
        .offset(offset)
        .limit(limit)
        .toArray();
      if (listed.ok) {
        expect(listed.value.map((p) => p.id)).toEqual(
          expected.map((p) => p.id),
        );
      }
    }
  });

  it("the last dataset's page costs about the same as the first's (RT-11)", async () => {
    async function timeFirstPage(datasetId: string): Promise<number> {
      const start = performance.now();
      const listed = await listPoints(
        projectId,
        datasetId,
        { offset: 0, limit: 100 },
        testDb,
        ADMIN_ID,
      );
      expect(listed.ok).toBe(true);
      return performance.now() - start;
    }
    const firstTimes: number[] = [];
    const lastTimes: number[] = [];
    for (let i = 0; i < 3; i++) {
      firstTimes.push(await timeFirstPage(datasetIds[0]));
      lastTimes.push(await timeFirstPage(datasetIds[DATASETS - 1]));
    }
    const first = median(firstTimes);
    const last = median(lastTimes);
    // Generous bound: the old global walk measured ~27x here, the
    // fixed shape ~1.1x. The ratio — not the absolute time — is the
    // property: absolute times under fake-indexeddb are ~20 ms.
    expect(last).toBeLessThan(5 * first);
  });

  it("pages concatenate to the dataset in creation order", async () => {
    const datasetId = datasetIds[2];
    const pages: string[] = [];
    for (const offset of [0, 100, 200]) {
      const listed = await listPoints(
        projectId,
        datasetId,
        { offset, limit: 100 },
        testDb,
        ADMIN_ID,
      );
      expect(listed.ok).toBe(true);
      if (listed.ok) {
        pages.push(...listed.value.map((p) => p.id));
      }
    }
    expect(pages).toEqual(
      Array.from({ length: 300 }, (_, i) => `pt-2-${i}`),
    );
  });

  it("listObservations returns only the dataset's observations in creation order", async () => {
    const stamp = Date.now() + 1_000_000;
    for (let d = 0; d < 2; d++) {
      const rows: Observation[] = Array.from({ length: 500 }, (_, i) => ({
        id: `obs-${d}-${i}`,
        datasetId: datasetIds[d],
        pointId: undefined,
        targetCode: `P-${d}-${i}`,
        instrument: "total-station",
        method: "total-station",
        values: { hzAngle: 100 + i, vAngle: 88.1, slopeDist: 45.67 },
        measuredAt: stamp + d * 500 + i,
        notes: undefined,
        status: "active",
        createdBy: ADMIN_ID,
        createdAt: stamp + d * 500 + i,
        updatedAt: stamp + d * 500 + i,
      }));
      await testDb.observations.bulkAdd(rows);
    }
    for (const d of [0, 1]) {
      const listed = await listObservations(
        projectId,
        datasetIds[d],
        { offset: 0, limit: 100 },
        testDb,
        ADMIN_ID,
      );
      expect(listed.ok).toBe(true);
      if (listed.ok) {
        expect(listed.value.map((o) => o.id)).toEqual(
          Array.from({ length: 100 }, (_, i) => `obs-${d}-${i}`),
        );
      }
    }
  });
  // The suite seeds 10k points per test and runs full global-walk
  // scans as the expected values; under a parallel full-suite run
  // that exceeds the 5 s default (the tests pass alone). The
  // timeout covers the slow seeding + scans, not a product wait.
}, 30_000);
