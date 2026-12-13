/**
 * Export permissions tests — SURVEM-PS-07 P-05 (§6.5, §7,
 * AC-07).
 *
 * Full matrix enforcement on the export data-layer operations
 * (previewExport / generateExport) × every role (admin /
 * engineer / field / non-member / anonymous), with EXACT
 * error-string assertions: a non-member gets exactly the
 * dataset not-found error (never a point code, a file name or
 * a hash); a Field member gets the explicit permission-denied
 * error naming `exportDataset` and the roles that may do it —
 * preview is gated with generate (D-72), unlike QA evaluation
 * (D-60), because an export is data leaving the system. The
 * record reads, cross-project and cross-dataset cases, and
 * archived-dataset generation live in
 * export-permissions-scope.test.ts. The mid-write race tests
 * (removal / demotion / version movement between the snapshot
 * read and the record write, PS-04 P-07 M2 pattern) live in
 * export-records.test.ts and now assert the named
 * `exportDataset` denial. The P-03 gates were already complete
 * except for the row names — this file is the proof that the
 * named `exportDataset` / `viewExport` rows now govern.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { generateExport, previewExport } from "../export-runs";
import {
  PERMISSION_MATRIX,
  canPerform,
  permissionDeniedError,
} from "../permissions";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  EXPORT_DENIED,
  VIEW_DENIED,
  datasetNotFound,
} from "./export-permissions-helpers";
import { params, seedExportDataset } from "./export-runs-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
} from "./permissions-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

async function datasetVersion(datasetId: string): Promise<number> {
  const dataset = await db.datasets.get(datasetId);
  if (dataset === undefined) throw new Error("setup failed: no dataset");
  return dataset.version;
}

describe("the named rows as data (§6.5)", () => {
  it("exportDataset is admin/engineer only; viewExport is any assigned member", () => {
    expect(PERMISSION_MATRIX.exportDataset).toEqual([
      "admin",
      "engineer",
    ]);
    expect(PERMISSION_MATRIX.viewExport).toEqual([
      "admin",
      "engineer",
      "field",
    ]);
    for (const role of ["admin", "engineer"] as const) {
      expect(canPerform("exportDataset", role)).toBe(true);
    }
    expect(canPerform("exportDataset", "field")).toBe(false);
    expect(canPerform("exportDataset", null)).toBe(false);
    for (const role of ["admin", "engineer", "field"] as const) {
      expect(canPerform("viewExport", role)).toBe(true);
    }
    expect(canPerform("viewExport", null)).toBe(false);
    expect(
      permissionDeniedError(
        "exportDataset",
        PERMISSION_MATRIX.exportDataset,
      ),
    ).toBe(EXPORT_DENIED);
    expect(
      permissionDeniedError("viewExport", PERMISSION_MATRIX.viewExport),
    ).toBe(VIEW_DENIED);
  });
});

describe("previewExport matrix (§6.5, AC-07)", () => {
  it("admin and engineer may preview; field gets the exact denial naming exportDataset; outsider and anonymous get the exact not-found error; a preview writes nothing", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const before = await datasetVersion(dataset.id);

    for (const actor of [ADMIN_ID, ENGINEER_ID]) {
      const preview = await previewExport(
        project.id,
        dataset.id,
        params(),
        db,
        actor,
      );
      expect(preview.ok).toBe(true);
      if (!preview.ok) return;
      expect(preview.value.datasetVersion).toBe(before);
      expect(preview.value.assessment.recordCount).toBe(2);
    }

    // Field may READ the export records (see the scope file) but
    // may not preview — preview is part of the export operation
    // itself (D-72), and the denial names exportDataset, not
    // the reused createPoint row P-03 gated on.
    const field = await previewExport(
      project.id,
      dataset.id,
      params(),
      db,
      FIELD_ID,
    );
    expect(field.ok).toBe(false);
    if (!field.ok) {
      expect(field.errors).toEqual([EXPORT_DENIED]);
    }

    const outsider = await previewExport(
      project.id,
      dataset.id,
      params(),
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) {
      expect(outsider.errors).toEqual([notFound]);
    }

    // Anonymous: no acting user at all — resolves to the
    // local-user placeholder, who is a member of nothing here.
    const anon = await previewExport(project.id, dataset.id, params(), db);
    expect(anon.ok).toBe(false);
    if (!anon.ok) {
      expect(anon.errors).toEqual([notFound]);
    }

    // A preview writes nothing: no records, no bump.
    expect(await db.exports.count()).toBe(0);
    expect(await datasetVersion(dataset.id)).toBe(before);
  });
});

describe("generateExport matrix (§6.5, AC-07)", () => {
  it("admin and engineer may generate with no version bump; field gets the exact denial naming exportDataset; outsider and anonymous get the exact not-found error; denied generates write zero records", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const before = await datasetVersion(dataset.id);

    const field = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      FIELD_ID,
    );
    expect(field.ok).toBe(false);
    if (!field.ok) {
      expect(field.errors).toEqual([EXPORT_DENIED]);
    }
    expect(await db.exports.count()).toBe(0);
    expect(await datasetVersion(dataset.id)).toBe(before);

    const engineer = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ENGINEER_ID,
    );
    expect(engineer.ok).toBe(true);
    if (!engineer.ok) return;
    expect(engineer.value.record.createdBy).toBe(ENGINEER_ID);
    expect(await db.exports.count()).toBe(1);
    expect(await datasetVersion(dataset.id)).toBe(before);

    const admin = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
    );
    expect(admin.ok).toBe(true);
    if (!admin.ok) return;
    expect(admin.value.record.createdBy).toBe(ADMIN_ID);
    // Same snapshot + parameters = same deterministic file and
    // hash (D-73), whoever of the writer roles generates it.
    expect(admin.value.record.fileHash).toBe(
      engineer.value.record.fileHash,
    );
    expect(admin.value.record.fileName).toBe(
      engineer.value.record.fileName,
    );
    expect(await db.exports.count()).toBe(2);
    expect(await datasetVersion(dataset.id)).toBe(before);

    const outsider = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) {
      expect(outsider.errors).toEqual([notFound]);
    }

    const anon = await generateExport(project.id, dataset.id, params(), db);
    expect(anon.ok).toBe(false);
    if (!anon.ok) {
      expect(anon.errors).toEqual([notFound]);
    }

    // Nothing more was written by the denied generates.
    expect(await db.exports.count()).toBe(2);
    expect(await datasetVersion(dataset.id)).toBe(before);
  });
});
