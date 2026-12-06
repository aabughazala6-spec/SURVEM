/**
 * COGO acceptance tests — SURVEM-PS-04 P-06 (§8 AC-01–AC-10).
 *
 * Coverage map first, then fill: AC-01–AC-08 and every §8 failure
 * case were already proven by the P-02–P-05 suites (605 tests),
 * except the four tests in this file. The full map lives in
 * docs/ACCEPTANCE-PS-04.md; this file holds only the gaps P-06
 * found:
 *
 * - AC-02 bit-for-bit determinism: the P-03 test compares outputs
 * with `toEqual`; this one asserts JSON identity of the outputs
 * (same inputs + same dataset version = the same result, bit for
 * bit) and identical context except `computedAt`.
 * - AC-04 lineage recompute: a saved derived point's `derivedFrom`
 * string is parsed back and re-run — the recomputed coordinate
 * must match the saved point within 1 mm (forward, and
 * distanceDistance with `sol=`).
 * - Connection loss during save (§8 failure case): the underlying
 * store fails mid-save and `saveCogoPoint` returns a `Result`
 * error with zero points and zero version bump. Forced with
 * `vi.spyOn` on the Dexie table method — the same technique PS-03
 * P-07 used for commitImport — so the throw lands inside the save
 * transaction, after the pre-checks.
 * - Cancellation during save-code entry (§8 failure case): the
 * user runs a forward, types a code, then abandons the form
 * (dataset switch clears the transient state) — nothing is
 * written and the version does not move. Store level: there is no
 * Cancel button in the UI; abandoning the form is the cancel path.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SurvemDb } from "../db";
import { getDatasetById } from "../datasets";
import { LOCAL_USER_ID } from "../local-user";
import { runCogo, type CogoRequest } from "../cogo-points";
import { saveCogoPoint } from "../cogo-save";
import type { CogoResult } from "../cogo-types";
import {
  createMemoryStorage,
  createSurvemStore,
  type SurvemStore,
} from "../store";
import { listPoints } from "../points";
import { ADMIN_ID } from "./permissions-helpers";
import {
  TEST_CRS,
  createTestDb,
  destroyTestDb,
  makeDataset,
  makePoint,
  makeProject,
} from "./db-helpers";
import {
  datasetVersion,
  forwardResult,
  pointCount,
  seedCogo,
} from "./cogo-points-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

/** Recompute a coordinate from a `derivedFrom` lineage string. */
function recomputeFromDerivedFrom(
  derivedFrom: string | undefined,
): { easting: number; northing: number; version: number } | null {
  if (derivedFrom === undefined) return null;
  const forwardMatch =
    /^cogo:forward:([^:]+):az=(-?[\d.]+):dist=(-?[\d.]+):v=(\d+)$/.exec(
      derivedFrom,
    );
  if (forwardMatch !== null) {
    const azimuth = Number(forwardMatch[2]);
    const distance = Number(forwardMatch[3]);
    // The seed always puts P1 at (500000, 1000000); the lineage
    // names the source code (forwardMatch[1] === "P1") and this
    // helper replays the formula from that seeded coordinate.
    const from = { easting: 500_000, northing: 1_000_000 };
    const rad = (azimuth * Math.PI) / 180;
    return {
      easting: from.easting + distance * Math.sin(rad),
      northing: from.northing + distance * Math.cos(rad),
      // The version the lineage was computed on (P-07 m4): a
      // recompute must run against that dataset state.
      version: Number(forwardMatch[4]),
    };
  }
  return null;
}

describe("COGO acceptance (P-06, §8)", () => {
  it("AC-02: the same inputs give the same result bit-for-bit", async () => {
    const { project, dataset } = await seedCogo(db);
    const req: CogoRequest = { function: "inverse", from: "P1", to: "P2" };
    const first = await runCogo(project.id, dataset.id, req, db, ADMIN_ID);
    const second = await runCogo(project.id, dataset.id, req, db, ADMIN_ID);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    // Bit-for-bit: the outputs serialize identically, and so does
    // the whole context except `computedAt` (monotonic time).
    expect(JSON.stringify(second.value.outputs)).toBe(
      JSON.stringify(first.value.outputs),
    );
    const { computedAt: _a, ...firstContext } = first.value;
    const { computedAt: _b, ...secondContext } = second.value;
    expect(secondContext).toEqual(firstContext);
    expect(first.value.datasetVersion).toBe(second.value.datasetVersion);
  });

  it("AC-04: a saved point's derivedFrom recomputes to the same coordinate (forward)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    const before = await datasetVersion(db, project.id, dataset.id);
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result, code: "C-01" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.point.origin).toBe("derived");
    expect(saved.value.point.derivedFrom).toBe(
      `cogo:forward:P1:az=45.0000:dist=100.000:v=${result.datasetVersion}`,
    );
    expect(saved.value.datasetVersion).toBe(before + 1);

    // Recompute from the lineage string alone: parse the azimuth
    // and distance out of `derivedFrom` and re-run the formula.
    // (The test re-implements the §5.2 forward formula — that is
    // the point: the lineage must be sufficient to reproduce the
    // coordinate without the original result object.)
    const recomputed = recomputeFromDerivedFrom(
      saved.value.point.derivedFrom,
    );
    expect(recomputed).not.toBeNull();
    if (recomputed === null) return;
    expect(recomputed.easting).toBeCloseTo(saved.value.point.easting, 3);
    expect(recomputed.northing).toBeCloseTo(saved.value.point.northing, 3);
    // The lineage carries the dataset version the result was
    // computed on (P-07 m4) — the recompute runs against that
    // version, not the bumped version after the save.
    expect(recomputed.version).toBe(result.datasetVersion);
    expect(recomputed.version).toBe(before);
  });

  it("AC-04: a distanceDistance derivedFrom with sol= recomputes to the saved solution", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      {
        function: "distanceDistance",
        from: "P1",
        radius1: 5,
        to: "P6",
        radius2: 5,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result: result.value, solutionIndex: 1, code: "C-02" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.point.derivedFrom).toBe(
      `cogo:distanceDistance:P1,P6:r1=5.000:r2=5.000:sol=1:v=${result.value.datasetVersion}`,
    );

    // Parse the lineage and re-run: the two 5 m circles 6 m apart
    // give (500003, 1000004) and (500003, 999996); sol=1 is the
    // southern one — the saved point.
    const match =
      /^cogo:distanceDistance:([^,]+),([^:]+):r1=(-?[\d.]+):r2=(-?[\d.]+):sol=(\d+):v=(\d+)$/.exec(
        saved.value.point.derivedFrom ?? "",
      );
    expect(match).not.toBeNull();
    if (match === null) return;
    // v= is the dataset version at compute time (P-07 m4).
    expect(Number(match[6])).toBe(result.value.datasetVersion);
    const rerun = await runCogo(
      project.id,
      dataset.id,
      {
        function: "distanceDistance",
        from: match[1],
        radius1: Number(match[3]),
        to: match[2],
        radius2: Number(match[4]),
      },
      db,
      ADMIN_ID,
    );
    expect(rerun.ok).toBe(true);
    if (!rerun.ok) return;
    const solutions = (
      rerun.value.outputs as {
        solutions: { easting: number; northing: number }[];
      }
    ).solutions;
    const picked = solutions[Number(match[5])];
    expect(picked.easting).toBeCloseTo(saved.value.point.easting, 3);
    expect(picked.northing).toBeCloseTo(saved.value.point.northing, 3);
  });

  it("connection loss during save: a Result error, zero points, zero bump (§8)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    const before = await datasetVersion(db, project.id, dataset.id);
    expect(await pointCount(db, project.id, dataset.id)).toBe(6);

    // The store fails mid-save: points.add throws inside the
    // transaction, after the pre-checks and before any write — a
    // Dexie transaction aborts on the throw, so nothing lands.
    const addSpy = vi
      .spyOn(db.points, "add")
      .mockRejectedValueOnce(new Error("simulated connection loss"));
    try {
      const saved = await saveCogoPoint(
        project.id,
        dataset.id,
        { result, code: "C-01" },
        db,
        ADMIN_ID,
      );
      expect(addSpy).toHaveBeenCalled();
      expect(saved.ok).toBe(false);
      if (saved.ok) return;
      expect(saved.errors).toHaveLength(1);
      expect(saved.errors[0]).toContain("could not complete saveCogoPoint");
      expect(saved.errors[0]).toContain("simulated connection loss");
      expect(saved.errors[0]).toContain("nothing was changed");
    } finally {
      addSpy.mockRestore();
    }

    expect(await pointCount(db, project.id, dataset.id)).toBe(6);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });

  it("cancellation during save-code entry writes nothing (§8)", async () => {
    // Store level: the user runs a forward, types a code, then
    // abandons the form (dataset switch clears the transient
    // state via clearCogo) — no save is ever called.
    const testDb = db;
    const store: SurvemStore = createSurvemStore(
      testDb,
      createMemoryStorage(),
    );
    const project = await makeProject(testDb, "Cairo Metro", LOCAL_USER_ID);
    const dataset = await makeDataset(
      testDb,
      project.id,
      "Field A",
      "field",
      TEST_CRS,
      LOCAL_USER_ID,
    );
    await makePoint(
      testDb,
      project.id,
      dataset.id,
      "P1",
      { easting: 500_000, northing: 1_000_000 },
      LOCAL_USER_ID,
    );
    await store.getState().loadProjects();
    await store.getState().selectProject(project.id);
    await store.getState().selectDataset(dataset.id);
    // The shared datasetVersion helper reads as ADMIN_ID, who is
    // not a member of this LOCAL_USER_ID-seeded project — read as
    // the creator here.
    const readVersion = async (): Promise<number> => {
      const found = await getDatasetById(
        project.id,
        dataset.id,
        testDb,
        LOCAL_USER_ID,
      );
      if (!found.ok) throw new Error("setup failed: dataset missing");
      return found.value.version;
    };
    const before = await readVersion();

    store.getState().setCogoFunction("forward");
    store.getState().setCogoInput("from", "P1");
    store.getState().setCogoInput("azimuth", "45");
    store.getState().setCogoInput("distance", "100");
    await store.getState().runCogoOperation();
    expect(store.getState().cogoResult).not.toBeNull();
    expect(store.getState().cogoError).toBeNull();
    store.getState().setCogoSaveCode("C-01");
    // Abandon the form without saving.
    store.getState().clearCogo();
    expect(store.getState().cogoResult).toBeNull();
    expect(store.getState().cogoSavedPoint).toBeNull();

    const listed = await listPoints(
      project.id,
      dataset.id,
      {},
      testDb,
      LOCAL_USER_ID,
    );
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value).toHaveLength(1);
    expect(await readVersion()).toBe(before);
  });
});
