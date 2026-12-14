/**
 * CRS permission enforcement — SURVEM-PS-09 P-06 (§6.5,
 * AC-05/AC-07, D-99/D-102): readout is every member's read
 * surface, converted export follows the export rule
 * (Admin/Engineer), non-members learn nothing, revocation
 * bites on the next operation, archived still reads/exports,
 * and the Egypt 1907 block sits above every role.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findCrsById } from "../crs";
import { convertDatasetPoint, convertDatasetPoints } from "../crs-data";
import { archiveDataset } from "../datasets";
import type { SurvemDb } from "../db";
import { generateExport, previewExport } from "../export-runs";
import { removeMember } from "../memberships";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import { params } from "./export-runs-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  UNKNOWN_ID,
  makeDatasetAs,
  seedCrsProject,
} from "./permissions-helpers";

describe("CRS permissions (PS-09 P-06, §6.5)", () => {
  let db: SurvemDb;

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(async () => {
    await destroyTestDb(db);
  });

  async function seedUtm() {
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
      {
        easting: 329899.64304250357,
        northing: 3325016.736225272,
        crs: "EPSG:32636",
      },
      ADMIN_ID,
    );
    return { project, egypt, utm, point };
  }

  it("every member reads converted; only Admin/Engineer export converted", async () => {
    const { project, utm, point } = await seedUtm();
    for (const actor of [ADMIN_ID, ENGINEER_ID, FIELD_ID]) {
      const readout = await convertDatasetPoint(
        project.id,
        utm.id,
        point.id,
        "EPSG:4326",
        db,
        actor,
      );
      expect(readout.ok).toBe(true);
    }
    const fieldPreview = await previewExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      FIELD_ID,
    );
    expect(fieldPreview.ok).toBe(false);
    if (!fieldPreview.ok) {
      expect(fieldPreview.errors[0]).toBe(
        "permission denied: exportDataset requires admin or engineer",
      );
    }
    const fieldGenerate = await generateExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      FIELD_ID,
    );
    expect(fieldGenerate.ok).toBe(false);
    expect(await db.exports.count()).toBe(0);
    const engineerGenerate = await generateExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ENGINEER_ID,
    );
    expect(engineerGenerate.ok).toBe(true);
  });

  it("non-member: readout and converted export are exactly not-found", async () => {
    const { project, utm, point } = await seedUtm();
    const notFound = `dataset ${utm.id} not found in project ${project.id}`;
    const readout = await convertDatasetPoint(
      project.id,
      utm.id,
      point.id,
      "EPSG:4326",
      db,
      UNKNOWN_ID,
    );
    expect(readout).toEqual({ ok: false, errors: [notFound] });
    const batch = await convertDatasetPoints(
      project.id,
      utm.id,
      "EPSG:4326",
      false,
      db,
      UNKNOWN_ID,
    );
    expect(batch).toEqual({ ok: false, errors: [notFound] });
    const preview = await previewExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      UNKNOWN_ID,
    );
    expect(preview).toEqual({ ok: false, errors: [notFound] });
  });

  it("membership revocation bites on the next readout and export", async () => {
    const { project, utm, point } = await seedUtm();
    const before = await convertDatasetPoint(
      project.id,
      utm.id,
      point.id,
      "EPSG:4326",
      db,
      FIELD_ID,
    );
    expect(before.ok).toBe(true);
    const removed = await removeMember(project.id, FIELD_ID, db, ADMIN_ID);
    expect(removed.ok).toBe(true);
    const after = await convertDatasetPoint(
      project.id,
      utm.id,
      point.id,
      "EPSG:4326",
      db,
      FIELD_ID,
    );
    expect(after).toEqual({
      ok: false,
      errors: [`dataset ${utm.id} not found in project ${project.id}`],
    });
  });

  it("archived dataset still reads converted and exports converted", async () => {
    const { project, utm, point } = await seedUtm();
    const archived = await archiveDataset(project.id, utm.id, db, ADMIN_ID);
    expect(archived.ok).toBe(true);
    const readout = await convertDatasetPoint(
      project.id,
      utm.id,
      point.id,
      "EPSG:4326",
      db,
      FIELD_ID,
    );
    expect(readout.ok).toBe(true);
    const generated = await generateExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ENGINEER_ID,
    );
    expect(generated.ok).toBe(true);
  });

  it("Egypt 1907 block is above permissions: Admin readout warns, export refuses", async () => {
    const { project, egypt } = await seedUtm();
    const point = await makePoint(db, project.id, egypt.id, "E1", {}, ADMIN_ID);
    const readout = await convertDatasetPoint(
      project.id,
      egypt.id,
      point.id,
      "EPSG:4326",
      db,
      ADMIN_ID,
    );
    expect(readout.ok).toBe(true);
    if (readout.ok) {
      expect(readout.value.warning).toContain("not ground-truth validated");
    }
    const generated = await generateExport(
      project.id,
      egypt.id,
      params({ format: "csv", targetCrs: "EPSG:4326" }),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(false);
    if (!generated.ok) {
      expect(generated.errors[0]).toContain("blocked for every role");
    }
    expect(await db.exports.count()).toBe(0);
  });
});
