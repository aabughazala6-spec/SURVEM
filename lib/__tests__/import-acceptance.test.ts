/**
 * Import acceptance tests — SURVEM-PS-03 P-07 (§8 AC-01–AC-10).
 *
 * Coverage map first, then fill: AC-01–AC-08 and every §8 failure
 * case were already proven by the P-02–P-06 suites, except the four
 * tests in this file. The full map lives in
 * docs/ACCEPTANCE-PS-03.md; this file holds only the gaps P-07
 * found:
 *
 * - AC-03 negative: an import into dataset A must not modify or
 *   silently include dataset B's data (points, version, reports).
 * - AC-04 partial commit: valid rows are written, rejected rows are
 *   logged with row number and reason, version +1.
 * - AC-05 re-import end to end: a second import of the same file
 *   warns, then its commit is rejected on the duplicate codes —
 *   zero new points, zero extra bump.
 * - Connection loss during commit (§8 failure case): the underlying
 *   store fails mid-commit and the commit returns a `Result` error
 *   with zero partial points and zero version bump. The failure is
 *   forced with `vi.spyOn` on the Dexie table method — the same
 *   technique PS-02 P-07 used for point/observation saves — so the
 *   throw lands inside the commit transaction, after the pre-checks
 *   and before any write, exactly where a real storage failure
 *   would land.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SurvemDb } from "../db";
import { getDatasetById } from "../datasets";
import { commitImport } from "../import-commit";
import { previewImport } from "../import";
import { detectMapping } from "../import-mapping";
import { getImport, listImports } from "../import-reports";
import { TEST_CRS, TEST_CRS_ID, createTestDb, destroyTestDb } from "./db-helpers";
import {
  ADMIN_ID,
  makeDatasetAs,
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

async function previewCsv(
  projectId: string,
  datasetId: string,
  text: string,
  fileName = "points.csv",
) {
  const bytes = csvBytes(text);
  const { mapping } = detectMapping(["code", "easting", "northing"]);
  return previewImport(
    projectId,
    datasetId,
    {
      fileName,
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

async function datasetVersion(
  projectId: string,
  datasetId: string,
): Promise<number> {
  const result = await getDatasetById(projectId, datasetId, db, ADMIN_ID);
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value.version;
}

async function pointCount(
  projectId: string,
  datasetId: string,
): Promise<number> {
  const result = await listPoints(projectId, datasetId, {}, db, ADMIN_ID);
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value.length;
}

const TWO_ROWS =
  "code,easting,northing\nP-001,500000,1000000\nP-002,500100,1000100\n";

describe("import acceptance (P-07, §8)", () => {
  it("AC-03: an import into dataset A leaves dataset B untouched — no points, no bump, no report", async () => {
    const { project, dataset: datasetA } = await seedCrsProject(db);
    const datasetB = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    expect(await datasetVersion(project.id, datasetB.id)).toBe(1);

    const previewed = await previewCsv(project.id, datasetA.id, TWO_ROWS);
    expect(previewed.ok).toBe(true);
    if (!previewed.ok) return;
    const committed = await commitImport(
      project.id,
      datasetA.id,
      previewed.value.session.id,
      previewed.value.points,
      db,
      ADMIN_ID,
    );
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(await datasetVersion(project.id, datasetA.id)).toBe(2);

    // B is byte-identical to before: no points, version still 1,
    // and no import report at all.
    expect(await pointCount(project.id, datasetB.id)).toBe(0);
    expect(await datasetVersion(project.id, datasetB.id)).toBe(1);
    const reportsB = await listImports(
      project.id,
      datasetB.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(reportsB.ok).toBe(true);
    if (!reportsB.ok) return;
    expect(reportsB.value).toHaveLength(0);
    const pointsB = await listPoints(project.id, datasetB.id, {}, db, ADMIN_ID);
    expect(pointsB.ok).toBe(true);
    if (!pointsB.ok) return;
    expect(pointsB.value).toHaveLength(0);
  });

  it("AC-04: a partial commit writes only the valid rows and logs the rejected row with its number and reason", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const previewed = await previewCsv(
      project.id,
      dataset.id,
      "code,easting,northing\nP-001,500000,1000000\nP-002,abc,1000000\nP-003,500200,1000200\n",
    );
    expect(previewed.ok).toBe(true);
    if (!previewed.ok) return;
    expect(previewed.value.session.acceptedRows).toBe(2);
    expect(previewed.value.session.rejectedRows).toBe(1);
    expect(previewed.value.session.rowErrors).toEqual([
      { rowNumber: 2, reason: 'row 2: easting "abc" is not a number' },
    ]);

    const committed = await commitImport(
      project.id,
      dataset.id,
      previewed.value.session.id,
      previewed.value.points,
      db,
      ADMIN_ID,
    );
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(committed.value.points).toHaveLength(2);
    expect(committed.value.points.map((point) => point.code)).toEqual([
      "P-001",
      "P-003",
    ]);
    expect(await pointCount(project.id, dataset.id)).toBe(2);
    expect(await datasetVersion(project.id, dataset.id)).toBe(2);
    // The session is the proof record: the rejected row stays logged.
    expect(committed.value.session.rejectedRows).toBe(1);
    expect(committed.value.session.rowErrors).toEqual([
      { rowNumber: 2, reason: 'row 2: easting "abc" is not a number' },
    ]);
  });

  it("AC-05: re-importing the same file warns, then its commit is rejected — zero new points, zero extra bump", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const first = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const committed = await commitImport(
      project.id,
      dataset.id,
      first.value.session.id,
      first.value.points,
      db,
      ADMIN_ID,
    );
    expect(committed.ok).toBe(true);
    expect(await pointCount(project.id, dataset.id)).toBe(2);
    expect(await datasetVersion(project.id, dataset.id)).toBe(2);

    // Same bytes again: the preview warns (D-22) but does not
    // block — and every row is rejected as a duplicate (D-16), so
    // there is nothing to commit.
    const second = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.warnings.length).toBeGreaterThan(0);
    expect(second.value.warnings[0]).toContain("already imported");
    expect(second.value.session.acceptedRows).toBe(0);
    expect(second.value.session.rejectedRows).toBe(2);
    const recommitted = await commitImport(
      project.id,
      dataset.id,
      second.value.session.id,
      second.value.points,
      db,
      ADMIN_ID,
    );
    expect(recommitted.ok).toBe(false);
    if (recommitted.ok) return;
    expect(recommitted.errors.join("; ")).toContain("zero valid rows");
    expect(await pointCount(project.id, dataset.id)).toBe(2);
    expect(await datasetVersion(project.id, dataset.id)).toBe(2);
  });

  it("connection loss during commit: a Result error, zero partial points, zero bump, session is failed (§5.2, P-08 M2)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const previewed = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(previewed.ok).toBe(true);
    if (!previewed.ok) return;
    const sessionId = previewed.value.session.id;

    // The store fails mid-commit: bulkAdd throws inside the
    // transaction, after the pre-checks and before any write — a
    // Dexie transaction aborts on the throw, so nothing lands.
    const bulkAddSpy = vi
      .spyOn(db.points, "bulkAdd")
      .mockRejectedValueOnce(new Error("simulated connection loss"));
    try {
      const committed = await commitImport(
        project.id,
        dataset.id,
        sessionId,
        previewed.value.points,
        db,
        ADMIN_ID,
      );
      expect(bulkAddSpy).toHaveBeenCalled();
      expect(committed.ok).toBe(false);
      if (committed.ok) return;
      expect(committed.errors).toHaveLength(1);
      expect(committed.errors[0]).toContain(
        "could not complete commitImport",
      );
      expect(committed.errors[0]).toContain("simulated connection loss");
      expect(committed.errors[0]).toContain("nothing was changed");
    } finally {
      bulkAddSpy.mockRestore();
    }

    expect(await pointCount(project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(project.id, dataset.id)).toBe(1);
    const session = await getImport(project.id, dataset.id, sessionId, db, ADMIN_ID);
    expect(session.ok).toBe(true);
    if (!session.ok) return;
    // P-08 M2 (§5.2): a commit whose transaction aborts on a
    // storage error records the session `failed` — the old
    // expectation ("stays preview") was the deviation this fix
    // corrects, so the assertion changed with the behavior.
    expect(session.value.status).toBe("failed");
  });
});
