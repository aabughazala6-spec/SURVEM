/**
 * PS-04 P-03 tests: `runCogo` — all seven functions, degenerate
 * inputs, gates, CRS, isolation, determinism. Save tests live in
 * `cogo-points-save.test.ts`.
 */
import "fake-indexeddb/auto";

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import type { SurvemDb } from "../db";
import { archiveDataset } from "../datasets";
import { runCogo, type CogoRequest } from "../cogo-points";
import type {
  DistanceDistanceOutput,
  ForwardOutput,
  InverseOutput,
  PolygonOutput,
} from "../cogo-types";
import {
  ADMIN_ID,
  FIELD_ID,
  OUTSIDER_ID,
  makeDatasetAs,
} from "./permissions-helpers";
import { TEST_CRS, createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import { datasetVersion, seedCogo } from "./cogo-points-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("runCogo", () => {
  it("inverse: 3-4-5 triangle — distance, azimuth, deltaH, 3D distance, context", async () => {
    const { project, dataset } = await seedCogo(db);
    const run = (req: CogoRequest, actor = ADMIN_ID) =>
      runCogo(project.id, dataset.id, req, db, actor);
    const result = await run({ function: "inverse", from: "P1", to: "P2" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const out = result.value.outputs as InverseOutput;
    expect(out.distance).toBeCloseTo(5, 6);
    expect(out.azimuth).toBeCloseTo(36.8699, 4);
    expect(out.deltaH).toBeCloseTo(4, 6);
    expect(out.distance3d).toBeCloseTo(6.4031, 4);
    expect(result.value.function).toBe("inverse");
    expect(result.value.datasetId).toBe(dataset.id);
    expect(result.value.crs).toBe("EPSG:22992");
    expect(result.value.units).toEqual({
      distance: "metres",
      angle: "degrees",
    });
    expect(result.value.inputs).toEqual({ from: "P1", to: "P2" });
    expect(result.value.datasetVersion).toBe(
      await datasetVersion(db, project.id, dataset.id),
    );
  });

  it("forward: 100 m at 45° from P1", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      { function: "forward", from: "P1", azimuth: 45, distance: 100 },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const out = result.value.outputs as ForwardOutput;
    expect(out.easting).toBeCloseTo(500070.711, 3);
    expect(out.northing).toBeCloseTo(1000070.711, 3);
  });

  it("forward: DMS azimuth string parses to the same coordinate", async () => {
    const { project, dataset } = await seedCogo(db);
    const numeric = await runCogo(
      project.id,
      dataset.id,
      { function: "forward", from: "P1", azimuth: 45, distance: 100 },
      db,
      ADMIN_ID,
    );
    const dms = await runCogo(
      project.id,
      dataset.id,
      {
        function: "forward",
        from: "P1",
        azimuth: "45°00'00.0\"",
        distance: 100,
      },
      db,
      ADMIN_ID,
    );
    expect(numeric.ok).toBe(true);
    expect(dms.ok).toBe(true);
    if (!numeric.ok || !dms.ok) return;
    expect(dms.value.outputs).toEqual(numeric.value.outputs);
    expect(dms.value.inputs.azimuth).toBe("45°00'00.0\"");
  });

  it("angle: clockwise angle at P1 between P2 and P3", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      { function: "angle", at: "P1", from: "P2", to: "P3" },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((result.value.outputs as { angle: number }).angle).toBeCloseTo(
      53.1301,
      4,
    );
  });

  it("bearingBearing: 45° from P1 and 315° from P3 meet at the square centre", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      {
        function: "bearingBearing",
        from: "P1",
        azimuth1: 45,
        to: "P3",
        azimuth2: 315,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const out = result.value.outputs as ForwardOutput;
    expect(out.easting).toBeCloseTo(500050, 3);
    expect(out.northing).toBeCloseTo(1000050, 3);
  });

  it("distanceDistance: two solutions, both 5 m from both centres", async () => {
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
    const out = result.value.outputs as DistanceDistanceOutput;
    expect(out.solutions).toHaveLength(2);
    const sorted = [...out.solutions].sort((a, b) => a.northing - b.northing);
    expect(sorted[0].easting).toBeCloseTo(500003, 3);
    expect(sorted[0].northing).toBeCloseTo(999996, 3);
    expect(sorted[1].easting).toBeCloseTo(500003, 3);
    expect(sorted[1].northing).toBeCloseTo(1000004, 3);
  });

  it("offset: signed distance — negative is left of the azimuth", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      { function: "offset", from: "P1", azimuth: 90, distance: -5 },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const out = result.value.outputs as ForwardOutput;
    expect(out.easting).toBeCloseTo(500000, 3);
    expect(out.northing).toBeCloseTo(1000005, 3);
  });

  it("polygon: 100×100 square — area, perimeter, centroid; CW equals CCW", async () => {
    const { project, dataset } = await seedCogo(db);
    const cw = await runCogo(
      project.id,
      dataset.id,
      { function: "polygon", vertices: ["P1", "P3", "P5", "P4"] },
      db,
      ADMIN_ID,
    );
    const ccw = await runCogo(
      project.id,
      dataset.id,
      { function: "polygon", vertices: ["P1", "P4", "P5", "P3"] },
      db,
      ADMIN_ID,
    );
    expect(cw.ok).toBe(true);
    expect(ccw.ok).toBe(true);
    if (!cw.ok || !ccw.ok) return;
    const out = cw.value.outputs as PolygonOutput;
    expect(out.area).toBeCloseTo(10000, 3);
    expect(out.perimeter).toBeCloseTo(400, 3);
    expect(out.centroid.easting).toBeCloseTo(500050, 3);
    expect(out.centroid.northing).toBeCloseTo(1000050, 3);
    expect(ccw.value.outputs).toEqual(cw.value.outputs);
  });

  it("rejects coincident points for inverse (D-33)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      { function: "inverse", from: "P1", to: "P1" },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/coincident points/);
  });

  it("rejects parallel bearings (D-33)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      {
        function: "bearingBearing",
        from: "P1",
        azimuth1: 45,
        to: "P3",
        azimuth2: 45,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/bearings are parallel/);
  });

  it("rejects non-intersecting circles (D-33)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      {
        function: "distanceDistance",
        from: "P1",
        radius1: 1,
        to: "P6",
        radius2: 1,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/circles do not intersect/);
  });

  it("rejects zero distance for forward (D-33)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      { function: "forward", from: "P1", azimuth: 45, distance: 0 },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/distance must be positive/);
  });

  it("rejects a polygon with fewer than 3 distinct vertices (D-33)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      { function: "polygon", vertices: ["P1", "P3"] },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/at least 3 distinct vertices/);
  });

  it("rejects an unknown point code", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      { function: "inverse", from: "P1", to: "NOPE" },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(
      /point code "NOPE" not found in dataset/,
    );
  });

  it("Field may run COGO (D-31)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      { function: "inverse", from: "P1", to: "P2" },
      db,
      FIELD_ID,
    );
    expect(result.ok).toBe(true);
  });

  it("non-member gets exactly the dataset not-found error (AC-07)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      { function: "inverse", from: "P1", to: "P2" },
      db,
      OUTSIDER_ID,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([
      `dataset ${dataset.id} not found in project ${project.id}`,
    ]);
  });

  it("rejects a geographic CRS dataset (D-30)", async () => {
    const { project } = await seedCogo(db);
    const geo = await makeDatasetAs(db, project.id, ADMIN_ID, "Geo", "field", {
      id: "EPSG:4326",
      name: "WGS84",
      family: "wgs84-geographic",
    });
    const result = await runCogo(
      project.id,
      geo.id,
      { function: "inverse", from: "P1", to: "P2" },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual(["COGO requires a projected CRS"]);
  });

  it("rejects a dataset with no declared CRS (D-30)", async () => {
    const { project } = await seedCogo(db);
    const noCrs = await makeDatasetAs(db, project.id, ADMIN_ID, "No CRS");
    const result = await runCogo(
      project.id,
      noCrs.id,
      { function: "inverse", from: "P1", to: "P2" },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual(["COGO requires a projected CRS"]);
  });

  it("run is allowed on an archived dataset (FR-12: freeze gates writes, not reads)", async () => {
    const { project, dataset } = await seedCogo(db);
    const archived = await archiveDataset(
      project.id,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);
    const result = await runCogo(
      project.id,
      dataset.id,
      { function: "inverse", from: "P1", to: "P2" },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
  });

  it("dataset isolation: a same-code point in dataset B is never read (AC-03)", async () => {
    const { project, dataset } = await seedCogo(db);
    const other = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    await makePoint(
      db,
      project.id,
      other.id,
      "P1",
      {
        easting: 500_100,
        northing: 1_000_200,
      },
      ADMIN_ID,
    );
    const result = await runCogo(
      project.id,
      dataset.id,
      { function: "inverse", from: "P1", to: "P2" },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((result.value.outputs as InverseOutput).distance).toBeCloseTo(5, 6);
  });

  it("determinism: the same inputs give the same outputs (AC-02)", async () => {
    const { project, dataset } = await seedCogo(db);
    const req: CogoRequest = { function: "inverse", from: "P1", to: "P2" };
    const first = await runCogo(project.id, dataset.id, req, db, ADMIN_ID);
    const second = await runCogo(project.id, dataset.id, req, db, ADMIN_ID);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.value.outputs).toEqual(first.value.outputs);
  });
});
