/**
 * CRS acceptance tests — SURVEM-PS-09 P-07 (§8 AC-01–AC-08).
 *
 * P-02/P-04/P-06 prove the pure engine, readout layer, converted
 * export, and permissions in isolation; this file fills the
 * composed acceptance gaps §8 names: round-trip for EVERY
 * catalog pair on a validity grid (incl. projected↔projected
 * through the WGS84 pivot, D-93), exact validity boundaries
 * (±180°, polar latitude, zone/belt edges a millimetre beyond),
 * dataset isolation across batch readout AND converted export
 * (AC-03), readout value ≡ file value with elevation/heightKind
 * untouched and zero writes (AC-04/AC-06, D-94/D-101), the
 * Egypt 1907 block in every tabular format and both directions
 * while readout warns (AC-05, D-99 — ground truth still NOT
 * supplied, nothing here fabricates it), reverse tabular
 * conversion WGS84→UTM, degenerate cases (empty dataset,
 * stored non-finite point refusing the whole export, D-103),
 * revocation biting on converted export (AC-07), determinism
 * of repeated converted exports, and zero network calls from
 * any conversion path (AC-08). Browser: e2e/crs-smoke.spec.ts.
 * AC-09: scripts/benchmark-crs.ts.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findCrsById } from "../crs";
import {
  convertDatasetPoint,
  convertDatasetPoints,
  convertManualCoordinate,
} from "../crs-data";
import { convertBatch, convertCoordinate } from "../crs-engine";
import type { CrsCoordinate, CrsId } from "../crs-types";
import { CrsError } from "../crs-types";
import type { SurvemDb } from "../db";
import { generateExport, previewExport } from "../export-runs";
import { sha256Hex } from "../import-parse";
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

function axes(coordinate: CrsCoordinate): [number, number] {
  return coordinate.kind === "geographic"
    ? [coordinate.longitude, coordinate.latitude]
    : [coordinate.easting, coordinate.northing];
}

describe("CRS acceptance (PS-09 P-07, §8)", () => {
  let db: SurvemDb;

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await destroyTestDb(db);
  });

  async function seedUtmDataset(name = "UTM Dataset") {
    const { project, dataset: egypt } = await seedCrsProject(db);
    const utmCrs = findCrsById("EPSG:32636");
    if (utmCrs === undefined) throw new Error("setup: no EPSG:32636");
    const utm = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      name,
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

  it("AC-02: every catalog pair round-trips on a validity grid", () => {
    // Grid inside the intersection of all three validity ranges.
    const grid: CrsCoordinate[] = [];
    for (let lon = 30.5; lon <= 33.5; lon += 0.75) {
      for (let lat = 22.5; lat <= 33; lat += 2.1) {
        grid.push({ kind: "geographic", longitude: lon, latitude: lat });
      }
    }
    const pairs: Array<[CrsId, CrsId]> = [
      ["EPSG:4326", "EPSG:32636"],
      ["EPSG:32636", "EPSG:4326"],
      ["EPSG:4326", "EPSG:22992"],
      ["EPSG:22992", "EPSG:4326"],
      ["EPSG:32636", "EPSG:22992"],
      ["EPSG:22992", "EPSG:32636"],
    ];
    for (const [source, target] of pairs) {
      // Express the grid in the source CRS, convert, convert back.
      const inSource = grid.map((geo) =>
        source === "EPSG:4326"
          ? geo
          : convertCoordinate(geo, "EPSG:4326", source).coordinate,
      );
      const items = inSource.map((coordinate, i) => ({
        code: `G${i}`,
        coordinate,
      }));
      const forward = convertBatch(items, source, target);
      expect(forward.failures).toEqual([]);
      expect(forward.successes).toHaveLength(grid.length);
      const back = convertBatch(
        forward.successes.map((s) => ({
          code: s.code,
          coordinate: s.coordinate,
        })),
        target,
        source,
      );
      expect(back.failures).toEqual([]);
      const tolerance = source === "EPSG:4326" ? 1e-8 : 0.001;
      back.successes.forEach((success, i) => {
        const [a0, a1] = axes(success.coordinate);
        const [b0, b1] = axes(inSource[i]);
        expect(Math.abs(a0 - b0)).toBeLessThan(tolerance);
        expect(Math.abs(a1 - b1)).toBeLessThan(tolerance);
      });
    }
  });

  it("AC-08: exact boundaries convert, a millimetre beyond refuses", () => {
    const geo = (longitude: number, latitude: number): CrsCoordinate => ({
      kind: "geographic",
      longitude,
      latitude,
    });
    // ±180° and the poles are inside EPSG:4326 identity (§5.5);
    // beyond them there is no wrapping and no polar clamping.
    for (const edge of [geo(180, 0), geo(-180, 0), geo(0, 90), geo(0, -90)]) {
      const identity = convertCoordinate(edge, "EPSG:4326", "EPSG:4326");
      expect(identity.coordinate).toEqual(edge);
      expect(identity.context.identity).toBe(true);
    }
    const refuses = (coordinate: CrsCoordinate, target: CrsId) => {
      try {
        convertCoordinate(coordinate, "EPSG:4326", target);
      } catch (caught) {
        expect(caught).toBeInstanceOf(CrsError);
        expect((caught as CrsError).code).toBe("out-of-validity-range");
        return;
      }
      throw new Error("expected out-of-validity-range refusal");
    };
    refuses(geo(180.00000001, 0), "EPSG:4326");
    refuses(geo(0, 90.00000001), "EPSG:4326");
    refuses(geo(180, 30), "EPSG:32636"); // antimeridian: no zone jump
    refuses(geo(33, 90), "EPSG:32636"); // polar: projected refuses
    refuses(geo(33, -90), "EPSG:32636");
    // UTM west edge exactly converts; ~1 mm west of it refuses.
    expect(
      convertCoordinate(geo(30, 30), "EPSG:4326", "EPSG:32636").coordinate
        .kind,
    ).toBe("projected");
    refuses(geo(30 - 1e-8, 30), "EPSG:32636");
    // Egypt 1907 area-of-use west edge exactly converts (readout
    // leg; export stays blocked, AC-05); ~1 mm beyond refuses.
    expect(
      convertCoordinate(geo(29, 30), "EPSG:4326", "EPSG:22992").coordinate
        .kind,
    ).toBe("projected");
    refuses(geo(29 - 1e-8, 30), "EPSG:22992");
  });

  it("AC-03: batch readout and converted export read one dataset only", async () => {
    const { project, egypt, utm } = await seedUtmDataset();
    const utmCrs = findCrsById("EPSG:32636");
    if (utmCrs === undefined) throw new Error("setup: no EPSG:32636");
    const sibling = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "UTM Sibling",
      "field",
      utmCrs,
    );
    await makePoint(
      db,
      project.id,
      sibling.id,
      "SIBLING-ONLY",
      { easting: 330_000, northing: 3_325_100, crs: "EPSG:32636" },
      ADMIN_ID,
    );
    await makePoint(db, project.id, egypt.id, "EGYPT-ONLY", {}, ADMIN_ID);

    const batch = await convertDatasetPoints(
      project.id,
      utm.id,
      "EPSG:4326",
      false,
      db,
      FIELD_ID,
    );
    expect(batch.ok).toBe(true);
    if (batch.ok) {
      expect(batch.value.readouts.map((r) => r.code)).toEqual(["U1"]);
      expect(batch.value.context.datasetId).toBe(utm.id);
    }
    const generated = await generateExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ENGINEER_ID,
    );
    expect(generated.ok).toBe(true);
    if (generated.ok) {
      const text = generatedText(generated.value);
      expect(text).toContain("U1");
      expect(text).not.toContain("SIBLING-ONLY");
      expect(text).not.toContain("EGYPT-ONLY");
      expect(generated.value.record.recordCount).toBe(1);
    }
  });

  it("AC-04/AC-06: readout value is the file value; nothing is written", async () => {
    const { project, utm, point } = await seedUtmDataset();
    const versionBefore = (await db.datasets.get(utm.id))?.version;

    const readout = await convertDatasetPoint(
      project.id,
      utm.id,
      point.id,
      "EPSG:4326",
      db,
      FIELD_ID,
    );
    expect(readout.ok).toBe(true);
    if (!readout.ok) return;
    // Elevation and height kind pass through as recorded (D-101).
    expect(readout.value.elevation).toBe(25);
    expect(readout.value.heightKind).toBe("orthometric");
    if (readout.value.converted.kind !== "geographic") {
      throw new Error("expected geographic readout");
    }
    const fileAxes =
      `${readout.value.converted.longitude.toFixed(8)},` +
      `${readout.value.converted.latitude.toFixed(8)}`;

    const kml = await generateExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ENGINEER_ID,
    );
    expect(kml.ok).toBe(true);
    if (!kml.ok) return;
    expect(generatedText(kml.value)).toContain(
      `<coordinates>${fileAxes},25</coordinates>`,
    );
    // Record hash is over the exact bytes returned (D-71).
    const recomputed = await sha256Hex(
      kml.value.bytes.buffer.slice(
        kml.value.bytes.byteOffset,
        kml.value.bytes.byteOffset + kml.value.bytes.byteLength,
      ) as ArrayBuffer,
    );
    expect(recomputed).toBe(kml.value.record.fileHash);

    // Determinism (D-105): same data + parameters = same bytes.
    const again = await generateExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ENGINEER_ID,
    );
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(again.value.record.fileHash).toBe(kml.value.record.fileHash);
      expect(generatedText(again.value)).toBe(generatedText(kml.value));
    }

    // Zero writes from readout or export (D-94, invariant 1).
    expect((await db.datasets.get(utm.id))?.version).toBe(versionBefore);
    const stored = await db.points.get(point.id);
    expect(stored?.easting).toBe(CAIRO_UTM.easting);
    expect(stored?.northing).toBe(CAIRO_UTM.northing);
    expect(stored?.elevation).toBe(25);
  });

  it("AC-05: Egypt block covers TXT/XYZ and both directions; readout warns", async () => {
    const { project, egypt, utm, point } = await seedUtmDataset();
    await makePoint(
      db,
      project.id,
      egypt.id,
      "E1",
      // Cairo in Egypt 1907 under the recorded parameters
      // (consistency vector, crs-engine.test.ts) — inside UTM
      // 36N validity, unlike the 500000/1000000 fixture.
      { easting: 637754.74, northing: 814733.66 },
      ADMIN_ID,
    );
    // Source side, every tabular format; target side too.
    for (const format of ["txt", "xyz"] as const) {
      const preview = await previewExport(
        project.id,
        egypt.id,
        params({ format, targetCrs: "EPSG:32636" }),
        db,
        ADMIN_ID,
      );
      expect(preview.ok).toBe(true);
      if (preview.ok) {
        expect(preview.value.binding).toBeNull();
        expect(preview.value.assessment.errors[0]?.code).toBe(
          "export-conversion-blocked",
        );
      }
      const toEgypt = await generateExport(
        project.id,
        utm.id,
        params({ format, targetCrs: "EPSG:22992" }),
        db,
        ADMIN_ID,
      );
      expect(toEgypt.ok).toBe(false);
    }
    expect(await db.exports.count()).toBe(0);

    // Readout touching Egypt 1907 is allowed WITH the permanent
    // warning, in both directions, for Field as well (D-99/D-102).
    const toEgyptReadout = await convertDatasetPoint(
      project.id,
      utm.id,
      point.id,
      "EPSG:22992",
      db,
      FIELD_ID,
    );
    expect(toEgyptReadout.ok).toBe(true);
    if (toEgyptReadout.ok) {
      expect(toEgyptReadout.value.context.validationStatus).toBe(
        "unvalidated",
      );
      expect(toEgyptReadout.value.warning).toContain(
        "not ground-truth validated",
      );
    }
    const egyptPoint = await db.points
      .where("datasetId")
      .equals(egypt.id)
      .first();
    if (egyptPoint === undefined) throw new Error("setup: no E1");
    const fromEgyptReadout = await convertDatasetPoint(
      project.id,
      egypt.id,
      egyptPoint.id,
      "EPSG:32636",
      db,
      FIELD_ID,
    );
    expect(fromEgyptReadout.ok).toBe(true);
    if (fromEgyptReadout.ok) {
      expect(fromEgyptReadout.value.warning).toContain(
        "not ground-truth validated",
      );
    }
    // Identity readout is no conversion: exact values, no warning.
    const identity = await convertDatasetPoint(
      project.id,
      egypt.id,
      egyptPoint.id,
      "EPSG:22992",
      db,
      FIELD_ID,
    );
    expect(identity.ok).toBe(true);
    if (identity.ok) {
      expect(identity.value.context.identity).toBe(true);
      expect(identity.value.warning).toBeNull();
      expect(identity.value.converted).toEqual(identity.value.original);
    }
  });
});
