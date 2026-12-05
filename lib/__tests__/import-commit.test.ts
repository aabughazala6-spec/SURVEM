/**
 * Import commit tests — SURVEM-PS-03 P-04 (§5.2, §6.3, §7).
 *
 * Atomic commit: bulkAdd + version +1 with the generated note +
 * session → committed in one transaction; any failure leaves zero
 * points and zero bump. Second commits, zero-row commits, tampered
 * previews and concurrent duplicates are all rejected.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { archiveDataset, getDatasetById } from "../datasets";
import { commitImport, previewImport } from "../import";
import { getImport } from "../import-reports";
import { detectMapping } from "../import-mapping";
import { TEST_CRS_ID, createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  seedCrsProject,
} from "./permissions-helpers";
import { listPoints } from "../points";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

function csvBytes(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text);
  return encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength,
  );
}

async function previewCsv(projectId: string, datasetId: string, text: string) {
  const bytes = csvBytes(text);
  const { mapping } = detectMapping(["code", "easting", "northing"]);
  return previewImport(
    projectId,
    datasetId,
    {
      fileName: "points.csv",
      fileSizeBytes: bytes.byteLength,
      bytes,
      format: "csv",
      fileCrs: TEST_CRS_ID,
      mapping,
    },
    db,
    ADMIN_ID,
  );
}

async function datasetVersion(projectId: string, datasetId: string): Promise<number> {
  const result = await getDatasetById(projectId, datasetId, db, ADMIN_ID);
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value.version;
}

async function pointCount(projectId: string, datasetId: string): Promise<number> {
  const result = await listPoints(projectId, datasetId, {}, db, ADMIN_ID);
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value.length;
}

const TWO_ROWS =
  "code,easting,northing\nP-001,500000,1000000\nP-002,500100,1000100\n";

describe("commitImport (§6.3, §5.2)", () => {
  it("writes the points with lineage, bumps the version by exactly 1, commits the session", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await datasetVersion(project.id, dataset.id);
    const preview = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    const committed = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      preview.value.points,
      db,
      ADMIN_ID,
    );
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(committed.value.datasetVersion).toBe(before + 1);
    expect(committed.value.session.status).toBe("committed");
    expect(await datasetVersion(project.id, dataset.id)).toBe(before + 1);
    const points = await listPoints(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(points.ok).toBe(true);
    if (!points.ok) return;
    expect(points.value).toHaveLength(2);
    for (const point of points.value) {
      expect(point.origin).toBe("imported");
      expect(point.sourceRecordId).toBe(preview.value.session.id);
      expect(point.status).toBe("active");
    }
    expect(points.value.map((point) => point.code).sort()).toEqual([
      "P-001",
      "P-002",
    ]);
  });

  it("rejects a second commit of the same session", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const preview = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    const first = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      preview.value.points,
      db,
      ADMIN_ID,
    );
    expect(first.ok).toBe(true);
    const second = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      preview.value.points,
      db,
      ADMIN_ID,
    );
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.errors.join(" ")).toMatch(/only a preview session can be committed/);
    expect(await pointCount(project.id, dataset.id)).toBe(2);
  });

  it("rejects a commit with zero valid rows — nothing written, nothing bumped", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await datasetVersion(project.id, dataset.id);
    const preview = await previewCsv(
      project.id,
      dataset.id,
      "code,easting,northing\nP-001,abc,1000000\n",
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    const committed = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      preview.value.points,
      db,
      ADMIN_ID,
    );
    expect(committed.ok).toBe(false);
    if (committed.ok) return;
    expect(committed.errors.join(" ")).toMatch(/zero valid rows/);
    expect(await pointCount(project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
  });

  it("rejects a commit whose points do not match the session", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await datasetVersion(project.id, dataset.id);
    const preview = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    const committed = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      preview.value.points.slice(0, 1),
      db,
      ADMIN_ID,
    );
    expect(committed.ok).toBe(false);
    if (committed.ok) return;
    expect(committed.errors.join(" ")).toMatch(/do not match import session/);
    expect(await pointCount(project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
  });

  it("is atomic: a point tampered after preview fails the whole commit", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await datasetVersion(project.id, dataset.id);
    const preview = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    const tampered = preview.value.points.map((point, index) =>
      index === 0 ? { ...point, easting: 99_999_999 } : point,
    );
    const committed = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      tampered,
      db,
      ADMIN_ID,
    );
    expect(committed.ok).toBe(false);
    if (committed.ok) return;
    expect(committed.errors.join(" ")).toMatch(/outside the egypt-1907 range/);
    // Zero points written, zero bump, session still preview.
    expect(await pointCount(project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
    const session = await getImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      db,
      ADMIN_ID,
    );
    expect(session.ok).toBe(true);
    if (!session.ok) return;
    expect(session.value.status).toBe("preview");
  });

  it("is atomic: a code created concurrently fails the whole commit", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const preview = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    // A manual point takes P-001 between preview and commit (F-01).
    await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const versionAfterManual = await datasetVersion(project.id, dataset.id);
    const committed = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      preview.value.points,
      db,
      ADMIN_ID,
    );
    expect(committed.ok).toBe(false);
    if (committed.ok) return;
    expect(committed.errors.join(" ")).toMatch(/already exists/);
    // Only the manual point exists; the failed commit wrote nothing
    // and bumped nothing.
    expect(await pointCount(project.id, dataset.id)).toBe(1);
    expect(await datasetVersion(project.id, dataset.id)).toBe(
      versionAfterManual,
    );
  });

  it("rejects a commit after the dataset was archived since preview", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await datasetVersion(project.id, dataset.id);
    const preview = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    await archiveDataset(project.id, dataset.id, db, ADMIN_ID);
    const committed = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      preview.value.points,
      db,
      ADMIN_ID,
    );
    expect(committed.ok).toBe(false);
    expect(await pointCount(project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
  });

  it("lets an Engineer commit; Field cannot", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const preview = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    const field = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      preview.value.points,
      db,
      FIELD_ID,
    );
    expect(field.ok).toBe(false);
    if (field.ok) return;
    expect(field.errors.join(" ")).toMatch(/permission denied/);
    const engineer = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      preview.value.points,
      db,
      ENGINEER_ID,
    );
    expect(engineer.ok).toBe(true);
    expect(await pointCount(project.id, dataset.id)).toBe(2);
  });
});
