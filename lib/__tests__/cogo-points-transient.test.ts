/**
 * PS-04 P-07 m3/m4 tests: `runCogo` with transient coordinates
 * (§4.2 chaining) and a derived point saved from a transient
 * result (§4.4 encoding). Split out of `cogo-points.test.ts`
 * and `cogo-points-save.test.ts` by the 500-line rule.
 */
import "fake-indexeddb/auto";

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import type { SurvemDb } from "../db";
import { runCogo } from "../cogo-points";
import { saveCogoPoint } from "../cogo-save";
import type {
  ForwardOutput,
  InverseOutput,
  PolygonOutput,
} from "../cogo-types";
import { ADMIN_ID } from "./permissions-helpers";
import { createTestDb, destroyTestDb } from "./db-helpers";
import { seedCogo } from "./cogo-points-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("runCogo — transient coordinates (§4.2 chaining, P-07 m3)", () => {
  it("forward from a transient coordinate: same result as from P1, inputs tagged transient", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      {
        function: "forward",
        from: { easting: 500_000, northing: 1_000_000 },
        azimuth: 45,
        distance: 100,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const out = result.value.outputs as ForwardOutput;
    expect(out.easting).toBeCloseTo(500070.711, 3);
    expect(out.northing).toBeCloseTo(1000070.711, 3);
    expect(result.value.inputs.from).toEqual({
      easting: 500_000,
      northing: 1_000_000,
      transient: true,
    });
  });

  it("inverse from a transient coordinate to a code: 2D only, no deltaH", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      {
        function: "inverse",
        from: { easting: 500_000, northing: 1_000_000 },
        to: "P2",
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const out = result.value.outputs as InverseOutput;
    expect(out.distance).toBeCloseTo(5, 6);
    expect(out.azimuth).toBeCloseTo(36.8699, 4);
    // The transient is 2D, so no vertical difference even though
    // P2 carries an elevation (D-32 needs both points elevated).
    expect(out.deltaH).toBeUndefined();
    expect(out.distance3d).toBeUndefined();
  });

  it("polygon accepts a transient vertex mixed with codes", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      {
        function: "polygon",
        vertices: [
          "P1",
          { easting: 500_100, northing: 1_000_000 },
          "P5",
          "P4",
        ],
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const out = result.value.outputs as PolygonOutput;
    expect(out.area).toBeCloseTo(10000, 6);
    expect(out.perimeter).toBeCloseTo(400, 6);
    expect(result.value.inputs.vertices).toEqual([
      "P1",
      { easting: 500_100, northing: 1_000_000, transient: true },
      "P5",
      "P4",
    ]);
  });

  it("a non-finite transient coordinate is rejected by name", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      {
        function: "forward",
        from: { easting: Number.NaN, northing: 1_000_000 },
        azimuth: 45,
        distance: 100,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(
      /transient easting must be a finite number/,
    );
  });
});

describe("saveCogoPoint — transient source (§4.4, P-07 m3+m4)", () => {
  it("saves a result computed from a transient source, encoded in derivedFrom (P-07 m3+m4)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      {
        function: "forward",
        from: { easting: 500_000, northing: 1_000_000 },
        azimuth: 45,
        distance: 100,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result: result.value, code: "C-04" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    // The transient source is encoded as transient:E;N (§4.4),
    // and v= is the compute-time dataset version (P-07 m4).
    expect(saved.value.point.derivedFrom).toBe(
      `cogo:forward:transient:500000.000;1000000.000:az=45.0000:dist=100.000:v=${result.value.datasetVersion}`,
    );
    expect(saved.value.point.easting).toBeCloseTo(500070.711, 3);
  });
});
