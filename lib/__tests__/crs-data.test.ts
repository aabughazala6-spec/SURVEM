/**
 * Converted-readout data-layer tests — SURVEM-PS-09 P-04
 * (§6.3/§6.5, AC-03/AC-04/AC-05 readout halves, D-94/D-99/D-102).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findCrsById } from "../crs";
import {
  convertDatasetPoint,
  convertDatasetPoints,
  convertManualCoordinate,
} from "../crs-data";
import type { SurvemDb } from "../db";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  ADMIN_ID,
  FIELD_ID,
  UNKNOWN_ID,
  makeDatasetAs,
  seedCrsProject,
} from "./permissions-helpers";

describe("converted readout (PS-09 P-04)", () => {
  let db: SurvemDb;

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(async () => {
    await destroyTestDb(db);
  });

  async function seedUtmDataset() {
    const { project, dataset } = await seedCrsProject(db);
    const utmCrs = findCrsById("EPSG:32636");
    if (utmCrs === undefined) throw new Error("setup: no EPSG:32636");
    const utm = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "UTM Dataset",
      "field",
      utmCrs,
    );
    const point = await makePoint(
      db,
      project.id,
      utm.id,
      "U1",
      {
        easting: 329899.64304250357,
        northing: 3325016.736225272,
        elevation: 25,
        crs: "EPSG:32636",
      },
      ADMIN_ID,
    );
    return { project, egypt: dataset, utm, point };
  }

  it("UTM point reads as WGS84 with full context, original beside it, nothing written", async () => {
    const { project, utm, point } = await seedUtmDataset();
    const versionBefore = (await db.datasets.get(utm.id))?.version;
    const result = await convertDatasetPoint(
      project.id,
      utm.id,
      point.id,
      "EPSG:4326",
      db,
      FIELD_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const readout = result.value;
    expect(readout.original).toEqual({
      kind: "projected",
      easting: 329899.64304250357,
      northing: 3325016.736225272,
    });
    if (readout.converted.kind === "geographic") {
      expect(Math.abs(readout.converted.longitude - 31.2357)).toBeLessThan(1e-8);
      expect(Math.abs(readout.converted.latitude - 30.0444)).toBeLessThan(1e-8);
    } else {
      throw new Error("expected geographic");
    }
    expect(readout.context.sourceCrs).toBe("EPSG:32636");
    expect(readout.context.targetCrs).toBe("EPSG:4326");
    expect(readout.context.parameterSetVersion).toBe("crs-params-v2");
    expect(readout.context.validationStatus).toBe("reference-validated");
    expect(readout.context.datasetId).toBe(utm.id);
    expect(readout.context.datasetVersion).toBe(versionBefore);
    expect(readout.warning).toBeNull();
    expect(readout.elevation).toBe(25);
    // Zero writes: version unmoved, stored coordinate untouched.
    expect((await db.datasets.get(utm.id))?.version).toBe(versionBefore);
    const stored = await db.points.get(point.id);
    expect(stored?.easting).toBe(329899.64304250357);
    expect(stored?.crs).toBe("EPSG:32636");
  });

  it("Egypt 1907 readout carries the permanent unvalidated warning (D-99)", async () => {
    const { project, egypt } = await seedUtmDataset();
    const point = await makePoint(db, project.id, egypt.id, "E1", {}, ADMIN_ID);
    const result = await convertDatasetPoint(
      project.id,
      egypt.id,
      point.id,
      "EPSG:4326",
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.context.validationStatus).toBe("unvalidated");
    expect(result.value.warning).toContain("not ground-truth validated");
    expect(result.value.warning).toContain("blocked");
  });

  it("isolation: another dataset's point is not found here (AC-03)", async () => {
    const { project, egypt, utm, point } = await seedUtmDataset();
    const result = await convertDatasetPoint(
      project.id,
      egypt.id,
      point.id,
      "EPSG:4326",
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toContain("not found in dataset");
    }
    void utm;
  });

  it("non-member gets exactly the dataset not-found error (AC-07)", async () => {
    const { project, utm, point } = await seedUtmDataset();
    const result = await convertDatasetPoint(
      project.id,
      utm.id,
      point.id,
      "EPSG:4326",
      db,
      UNKNOWN_ID,
    );
    expect(result).toEqual({
      ok: false,
      errors: [`dataset ${utm.id} not found in project ${project.id}`],
    });
  });

  it("dataset without a declared CRS converts nothing, by name", async () => {
    const { project } = await seedCrsProject(db);
    const undeclared = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Undeclared",
      "field",
    );
    const result = await convertDatasetPoints(
      project.id,
      undeclared.id,
      "EPSG:4326",
      false,
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toContain("no declared CRS");
    }
  });

  it("batch readout declares failures by code, converts the rest (§5.6)", async () => {
    const { project, utm } = await seedUtmDataset();
    await makePoint(
      db,
      project.id,
      utm.id,
      "FAR-WEST",
      { easting: 100_000, northing: 3_325_016, crs: "EPSG:32636" },
      ADMIN_ID,
    );
    const result = await convertDatasetPoints(
      project.id,
      utm.id,
      "EPSG:4326",
      false,
      db,
      FIELD_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.readouts.map((r) => r.code)).toEqual(["U1"]);
    expect(result.value.failures.map((f) => f.code)).toEqual(["FAR-WEST"]);
    expect(result.value.failures[0]?.errorCode).toBe("out-of-validity-range");
  });

  it("manual conversion: result with context, named refusal, Egypt warning", () => {
    const ok = convertManualCoordinate(
      { kind: "geographic", longitude: 31.2357, latitude: 30.0444 },
      "EPSG:4326",
      "EPSG:32636",
    );
    expect(ok.ok).toBe(true);
    const refused = convertManualCoordinate(
      { kind: "geographic", longitude: 20, latitude: 30 },
      "EPSG:4326",
      "EPSG:32636",
    );
    expect(refused.ok).toBe(false);
    const egypt = convertManualCoordinate(
      { kind: "geographic", longitude: 31.2357, latitude: 30.0444 },
      "EPSG:4326",
      "EPSG:22992",
    );
    expect(egypt.ok).toBe(true);
    if (egypt.ok) {
      expect(egypt.value.warning).toContain("not ground-truth validated");
    }
  });
});
