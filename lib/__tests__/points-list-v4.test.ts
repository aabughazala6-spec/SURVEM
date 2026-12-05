/**
 * v4 compound-index regression tests — P-08 follow-up (§6.2 amendment).
 *
 * The P-08 F-01 shape (`where("datasetId")` + `sortBy("createdAt")`)
 * fixed the multi-dataset page cost but sorted the dataset's rows in
 * memory per page, so the single-dataset 50k page measured ~512 ms.
 * The v4 shape queries the `[datasetId+createdAt]` compound index
 * instead: a bounded range on the dataset's own createdAt-ordered
 * keys, so paging is O(page) in BOTH the single-dataset and the
 * multi-dataset cases.
 *
 * These tests lock that in: pages return the same rows in the same
 * order as the P-08 shape (checked against it computed inline,
 * including interleaved archived points — the status filter must
 * run before offset/limit count rows); the RT-11 multi-dataset
 * probe stays flat; and the single-dataset 50k first page is fast
 * again (median of 3, bound 100 ms — the P-08 shape measured
 * ~512 ms here, the old global walk ~2.5 ms).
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
const POINTS_PER_DATASET = 1000;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function pointRows(
  datasetId: string,
  count: number,
  stamp: number,
  prefix: string,
  archiveEveryFifth: boolean,
): SurveyPoint[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}-${i}`,
    datasetId,
    code: `${prefix}-${i}`,
    easting: 500000 + i,
    northing: 4000000 + i,
    elevation: null,
    heightKind: "unknown",
    crs: TEST_CRS.id,
    description: undefined,
    accuracy: undefined,
    origin: "manual",
    status:
      archiveEveryFifth && i % 5 === 4 ? "archived" : "active",
    createdBy: ADMIN_ID,
    createdAt: stamp + i,
    updatedAt: stamp + i,
  }));
}

function observationRows(
  datasetId: string,
  count: number,
  stamp: number,
  prefix: string,
  archiveEveryFifth: boolean,
): Observation[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}-${i}`,
    datasetId,
    pointId: undefined,
    targetCode: `${prefix}-${i}`,
    instrument: "total-station",
    method: "total-station",
    values: { hzAngle: 100 + i, vAngle: 88.1, slopeDist: 45.67 },
    measuredAt: stamp + i,
    notes: undefined,
    status:
      archiveEveryFifth && i % 5 === 4 ? "archived" : "active",
    createdBy: ADMIN_ID,
    createdAt: stamp + i,
    updatedAt: stamp + i,
  }));
}

describe("compound-index query returns the same rows/order as the P-08 shape (v4)", () => {
  let testDb: SurvemDb;
  let projectId: string;
  let datasetIds: string[];

  beforeEach(async () => {
    testDb = createTestDb();
    const seeded = await seedCrsProject(testDb);
    projectId = seeded.project.id;
    datasetIds = [seeded.dataset.id];
    const second = await makeDatasetAs(
      testDb,
      projectId,
      ADMIN_ID,
      "Field 1",
      "field",
      TEST_CRS,
    );
    datasetIds.push(second.id);
    const stamp = Date.now();
    // Every fifth record archived: the status filter must run
    // before offset/limit count rows, or pages would come back
    // short and the concatenation below would fail.
    await testDb.points.bulkAdd(
      pointRows(datasetIds[0], 500, stamp, "pt-0", true),
    );
    await testDb.points.bulkAdd(
      pointRows(datasetIds[1], 300, stamp + 100_000, "pt-1", true),
    );
    await testDb.observations.bulkAdd(
      observationRows(datasetIds[0], 200, stamp + 200_000, "obs-0", true),
    );
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  /** The P-08 shape, computed inline: sortBy + filter + slice. */
  async function p08Points(
    datasetId: string,
    offset: number,
    limit: number,
    includeArchived: boolean,
  ): Promise<string[]> {
    const all = await testDb.points
      .where("datasetId")
      .equals(datasetId)
      .sortBy("createdAt");
    const visible = includeArchived
      ? all
      : all.filter((p) => p.status === "active");
    return visible.slice(offset, offset + limit).map((p) => p.id);
  }

  async function p08Observations(
    datasetId: string,
    offset: number,
    limit: number,
    includeArchived: boolean,
  ): Promise<string[]> {
    const all = await testDb.observations
      .where("datasetId")
      .equals(datasetId)
      .sortBy("createdAt");
    const visible = includeArchived
      ? all
      : all.filter((o) => o.status === "active");
    return visible.slice(offset, offset + limit).map((o) => o.id);
  }

  it("listPoints matches the P-08 shape, active-only and with archived", async () => {
    for (const includeArchived of [false, true]) {
      for (const { offset, limit } of [
        { offset: 0, limit: 100 },
        { offset: 100, limit: 100 },
        { offset: 350, limit: 100 },
        { offset: 0, limit: 500 },
      ]) {
        const listed = await listPoints(
          projectId,
          datasetIds[0],
          { offset, limit, includeArchived },
          testDb,
          ADMIN_ID,
        );
        expect(listed.ok).toBe(true);
        const expected = await p08Points(
          datasetIds[0],
          offset,
          limit,
          includeArchived,
        );
        if (listed.ok) {
          expect(listed.value.map((p) => p.id)).toEqual(expected);
        }
      }
    }
  });

  it("listObservations matches the P-08 shape, active-only and with archived", async () => {
    for (const includeArchived of [false, true]) {
      for (const { offset, limit } of [
        { offset: 0, limit: 100 },
        { offset: 150, limit: 100 },
      ]) {
        const listed = await listObservations(
          projectId,
          datasetIds[0],
          { offset, limit, includeArchived },
          testDb,
          ADMIN_ID,
        );
        expect(listed.ok).toBe(true);
        const expected = await p08Observations(
          datasetIds[0],
          offset,
          limit,
          includeArchived,
        );
        if (listed.ok) {
          expect(listed.value.map((o) => o.id)).toEqual(expected);
        }
      }
    }
  });

  it("pages concatenate to the dataset in creation order with interleaved archived points", async () => {
    const pages: string[] = [];
    for (const offset of [0, 100, 200, 300]) {
      const listed = await listPoints(
        projectId,
        datasetIds[0],
        { offset, limit: 100 },
        testDb,
        ADMIN_ID,
      );
      expect(listed.ok).toBe(true);
      if (listed.ok) {
        pages.push(...listed.value.map((p) => p.id));
      }
    }
    // 500 points, every fifth archived → 400 visible, in order.
    const expected = Array.from({ length: 500 }, (_, i) => `pt-0-${i}`).filter(
      (_, i) => i % 5 !== 4,
    );
    expect(pages).toEqual(expected);
  });
});

describe("multi-dataset page cost stays flat (RT-11, v4)", () => {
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
    // index.
    const stamp = Date.now();
    for (let d = 0; d < DATASETS; d++) {
      const rows: SurveyPoint[] = Array.from(
        { length: POINTS_PER_DATASET },
        (_, i) => ({
          id: `rt-${d}-${i}`,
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

  it("the last dataset's page costs about the same as the first's", async () => {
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
    // P-08 shape ~1.1x. The ratio — not the absolute time — is the
    // property: absolute times under fake-indexeddb are ~20 ms.
    expect(last).toBeLessThan(5 * first);
  });
});

describe("single-dataset 50k page is fast again (v4)", () => {
  it("the first page of a 50k-point dataset costs well under 100 ms", async () => {
    // Seeded inside the test (not beforeEach): bulkAdd of 50k
    // rows takes seconds under fake-indexeddb, past the default
    // hook timeout — the explicit test timeout covers it.
    const testDb = createTestDb();
    try {
      const seeded = await seedCrsProject(testDb);
      const stamp = Date.now();
      const rows: SurveyPoint[] = Array.from(
        { length: 50000 },
        (_, i) => ({
          id: `big-${i}`,
          datasetId: seeded.dataset.id,
          code: `P-${String(i).padStart(6, "0")}`,
          easting: 100_000 + (i % 800_000),
          northing: 1_000_000 + (i % 900_000),
          elevation: 100,
          heightKind: "orthometric",
          crs: TEST_CRS.id,
          origin: "manual",
          status: "active",
          createdBy: ADMIN_ID,
          createdAt: stamp + i,
          updatedAt: stamp + i,
        }),
      );
      await testDb.points.bulkAdd(rows);
      const times: number[] = [];
      for (let i = 0; i < 3; i++) {
        const start = performance.now();
        const listed = await listPoints(
          seeded.project.id,
          seeded.dataset.id,
          { offset: 0, limit: 100 },
          testDb,
          ADMIN_ID,
        );
        expect(listed.ok).toBe(true);
        if (listed.ok) {
          expect(listed.value).toHaveLength(100);
          expect(listed.value[0].id).toBe("big-0");
          expect(listed.value[99].id).toBe("big-99");
        }
        times.push(performance.now() - start);
      }
      // The P-08 shape measured ~512 ms here; the v4 compound
      // index must bring it back to single-digit ms. The 100 ms
      // bound is generous on purpose — it catches the sortBy
      // shape with room to spare, without flaking on a slow run.
      expect(median(times)).toBeLessThan(100);
    } finally {
      await destroyTestDb(testDb);
    }
  }, 120_000);
});
