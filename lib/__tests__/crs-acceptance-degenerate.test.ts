/**
 * CRS acceptance, degenerate + reverse half — SURVEM-PS-09 P-07
 * (§8 AC-06–AC-08). Split from crs-acceptance.test.ts by the
 * 500-line rule (map-acceptance pattern): reverse tabular
 * conversion WGS84→UTM and TXT/XYZ converted export, empty
 * dataset, stored non-finite point refusing the whole export
 * (D-103), revocation biting on converted export (AC-07), and
 * zero network calls from any conversion path (AC-08, §6.1).
 * Egypt 1907 ground truth is still NOT supplied: nothing here
 * fabricates it, and the D-99 block stands (AC-05 file).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findCrsById } from "../crs";
import {
  convertDatasetPoint,
  convertDatasetPoints,
  convertManualCoordinate,
} from "../crs-data";
import type { SurvemDb } from "../db";
import { generateExport, previewExport } from "../export-runs";
import { removeMember } from "../memberships";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import { generatedText, params } from "./export-runs-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  makeDatasetAs,
  seedCrsProject,
} from "./permissions-helpers";

const CAIRO_UTM = { easting: 329899.64304250357, northing: 3325016.736225272 };

describe("CRS acceptance degenerate/reverse (PS-09 P-07, §8)", () => {
  let db: SurvemDb;

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await destroyTestDb(db);
  });

  async function seedUtmDataset() {
    const { project, dataset: egypt } = await seedCrsProject(db);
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
      { ...CAIRO_UTM, elevation: 25, crs: "EPSG:32636" },
      ADMIN_ID,
    );
    return { project, egypt, utm, point };
  }

  it("AC-06: reverse tabular conversion WGS84 to UTM, TXT/XYZ converted", async () => {
    const { project, utm } = await seedUtmDataset();
    const geoCrs = findCrsById("EPSG:4326");
    if (geoCrs === undefined) throw new Error("setup: no EPSG:4326");
    const geo = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Geo Dataset",
      "field",
      geoCrs,
    );
    await makePoint(
      db,
      project.id,
      geo.id,
      "G1",
      {
        easting: 31.2357,
        northing: 30.0444,
        elevation: 25,
        crs: "EPSG:4326",
      },
      ADMIN_ID,
    );
    const csv = await generateExport(
      project.id,
      geo.id,
      params({ format: "csv", targetCrs: "EPSG:32636" }),
      db,
      ENGINEER_ID,
    );
    expect(csv.ok).toBe(true);
    if (csv.ok) {
      const text = generatedText(csv.value);
      expect(text).toContain(
        "# SURVEM converted export: sourceCrs=EPSG:4326",
      );
      expect(text).toContain("targetCrs=EPSG:32636");
      // Projected axes at declared 3-decimal precision (§5.3).
      expect(text).toContain("329899.643,3325016.736");
      expect(csv.value.record.parameters.conversion).toEqual({
        sourceCrs: "EPSG:4326",
        targetCrs: "EPSG:32636",
        parameterSetVersion: "crs-params-v2",
        validationStatus: "reference-validated",
        failedCount: 0,
      });
      expect(csv.value.record.crs).toBe("EPSG:4326");
    }
    for (const format of ["txt", "xyz"] as const) {
      const generated = await generateExport(
        project.id,
        utm.id,
        params({ format, targetCrs: "EPSG:4326" }),
        db,
        ADMIN_ID,
      );
      expect(generated.ok).toBe(true);
      if (generated.ok) {
        expect(generatedText(generated.value)).toContain(
          "31.23570000",
        );
        expect(
          generated.value.record.parameters.conversion?.failedCount,
        ).toBe(0);
      }
    }
  });

  it("AC-08: empty dataset converts and exports with zero counts", async () => {
    const { project } = await seedUtmDataset();
    const utmCrs = findCrsById("EPSG:32636");
    if (utmCrs === undefined) throw new Error("setup: no EPSG:32636");
    const empty = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Empty UTM",
      "field",
      utmCrs,
    );
    const batch = await convertDatasetPoints(
      project.id,
      empty.id,
      "EPSG:4326",
      false,
      db,
      FIELD_ID,
    );
    expect(batch.ok).toBe(true);
    if (batch.ok) {
      expect(batch.value.readouts).toEqual([]);
      expect(batch.value.failures).toEqual([]);
      expect(batch.value.context.datasetId).toBe(empty.id);
    }
    const generated = await generateExport(
      project.id,
      empty.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ENGINEER_ID,
    );
    expect(generated.ok).toBe(true);
    if (generated.ok) {
      expect(generated.value.record.recordCount).toBe(0);
      expect(
        generated.value.record.parameters.conversion?.sourceCrs,
      ).toBe("EPSG:32636");
      expect(generatedText(generated.value)).not.toContain("<Placemark>");
    }
  });

  it("AC-08/D-103: stored non-finite point is declared, export refused whole", async () => {
    const { project, utm, point } = await seedUtmDataset();
    // Bypass the data-layer validators the way corrupted storage
    // would: a stored NaN must never convert silently (§5.6).
    const stored = await db.points.get(point.id);
    if (stored === undefined) throw new Error("setup: no U1");
    await db.points.add({
      ...stored,
      id: crypto.randomUUID(),
      code: "BAD-NAN",
      easting: Number.NaN,
    });
    const batch = await convertDatasetPoints(
      project.id,
      utm.id,
      "EPSG:4326",
      false,
      db,
      ADMIN_ID,
    );
    expect(batch.ok).toBe(true);
    if (batch.ok) {
      expect(batch.value.readouts.map((r) => r.code)).toEqual(["U1"]);
      expect(batch.value.failures.map((f) => f.code)).toEqual(["BAD-NAN"]);
      expect(batch.value.failures[0]?.errorCode).toBe(
        "non-finite-coordinate",
      );
    }
    const preview = await previewExport(
      project.id,
      utm.id,
      params({ format: "csv", targetCrs: "EPSG:4326" }),
      db,
      ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.value.binding).toBeNull();
      const error = preview.value.assessment.errors.find(
        (entry) => entry.code === "export-conversion-failed",
      );
      expect(error?.count).toBe(1);
      expect(error?.examples).toEqual(["BAD-NAN"]);
    }
    const generated = await generateExport(
      project.id,
      utm.id,
      params({ format: "csv", targetCrs: "EPSG:4326" }),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(false);
    expect(await db.exports.count()).toBe(0);
  });

  it("AC-07: revocation bites on the next converted export", async () => {
    const { project, utm } = await seedUtmDataset();
    const before = await generateExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ENGINEER_ID,
    );
    expect(before.ok).toBe(true);
    const removed = await removeMember(project.id, ENGINEER_ID, db, ADMIN_ID);
    expect(removed.ok).toBe(true);
    const after = await generateExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ENGINEER_ID,
    );
    expect(after).toEqual({
      ok: false,
      errors: [`dataset ${utm.id} not found in project ${project.id}`],
    });
    expect(await db.exports.count()).toBe(1);
  });

  it("AC-08: no network call leaves any conversion path", async () => {
    const { project, utm, point } = await seedUtmDataset();
    const fetchSpy = vi.fn(() => {
      throw new Error("network is forbidden in conversion (§6.1)");
    });
    vi.stubGlobal("fetch", fetchSpy);
    const readout = await convertDatasetPoint(
      project.id,
      utm.id,
      point.id,
      "EPSG:22992",
      db,
      ADMIN_ID,
    );
    expect(readout.ok).toBe(true);
    const manual = convertManualCoordinate(
      { kind: "geographic", longitude: 31.2357, latitude: 30.0444 },
      "EPSG:4326",
      "EPSG:32636",
    );
    expect(manual.ok).toBe(true);
    const generated = await generateExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
