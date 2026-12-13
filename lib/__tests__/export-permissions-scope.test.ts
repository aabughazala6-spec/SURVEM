/**
 * Export permissions scope tests — SURVEM-PS-07 P-05 (§6.5,
 * §7, AC-03/AC-07).
 *
 * The record reads (`listExportRecords` / `getExportRecord`) ×
 * every role, cross-project and cross-dataset isolation
 * (AC-03), and generation from an archived dataset/project —
 * deliberately ALLOWED (D-71): export writes its audit record
 * even as the dataset freezes for everything else, so there is
 * no freeze error in export and P-05 must not introduce one;
 * the role gate still applies on an archived dataset. The
 * preview/generate matrix lives in export-permissions.test.ts;
 * the mid-write race tests (removal / demotion / version
 * movement between the snapshot read and the record write,
 * PS-04 P-07 M2 pattern) live in export-records.test.ts and
 * now assert the named `exportDataset` denial.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset } from "../datasets";
import type { SurvemDb } from "../db";
import {
  generateExport,
  getExportRecord,
  listExportRecords,
  previewExport,
} from "../export-runs";
import { archiveProject } from "../projects";
import { TEST_CRS, createTestDb, destroyTestDb } from "./db-helpers";
import {
  EXPORT_DENIED,
  datasetNotFound,
} from "./export-permissions-helpers";
import { params, seedExportDataset } from "./export-runs-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
  makeDatasetAs,
  makeProjectAs,
} from "./permissions-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("list/get export records matrix (§6.5, AC-07)", () => {
  it("admin, engineer and field may list and get records; outsider and anonymous get the exact not-found error", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const generated = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    const record = generated.value.record;

    for (const actor of [ADMIN_ID, ENGINEER_ID, FIELD_ID]) {
      const listed = await listExportRecords(
        project.id,
        dataset.id,
        {},
        db,
        actor,
      );
      expect(listed.ok).toBe(true);
      if (!listed.ok) return;
      expect(listed.value.map((r) => r.id)).toEqual([record.id]);

      const got = await getExportRecord(
        project.id,
        dataset.id,
        record.id,
        db,
        actor,
      );
      expect(got.ok).toBe(true);
      if (!got.ok) return;
      expect(got.value.id).toBe(record.id);
      expect(got.value.fileHash).toBe(record.fileHash);
    }

    for (const actor of [OUTSIDER_ID, undefined]) {
      for (const call of [
        () => listExportRecords(project.id, dataset.id, {}, db, actor),
        () =>
          getExportRecord(project.id, dataset.id, record.id, db, actor),
      ]) {
        const result = await call();
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.errors).toEqual([notFound]);
        }
      }
    }
  });
});

describe("cross-dataset and cross-project isolation (AC-03)", () => {
  it("a record id from dataset A reads as not-found through dataset B, and B's list never shows A's records", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const other = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    const generated = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    const record = generated.value.record;

    const foreign = await getExportRecord(
      project.id,
      other.id,
      record.id,
      db,
      ADMIN_ID,
    );
    expect(foreign.ok).toBe(false);
    if (!foreign.ok) {
      expect(foreign.errors).toEqual([
        `export record ${record.id} not found in dataset ${other.id}`,
      ]);
    }

    const listedOther = await listExportRecords(
      project.id,
      other.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(listedOther.ok).toBe(true);
    if (!listedOther.ok) return;
    expect(listedOther.value).toEqual([]);
  });

  it("a dataset id addressed under another project is the exact not-found error on every export call, and writes nothing", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const otherProject = await makeProjectAs(db, ADMIN_ID, "Other Project");
    const notFound = datasetNotFound(otherProject.id, dataset.id);
    const generated = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    const record = generated.value.record;
    expect(await db.exports.count()).toBe(1);

    for (const call of [
      () =>
        previewExport(otherProject.id, dataset.id, params(), db, ADMIN_ID),
      () =>
        generateExport(otherProject.id, dataset.id, params(), db, ADMIN_ID),
      () => listExportRecords(otherProject.id, dataset.id, {}, db, ADMIN_ID),
      () =>
        getExportRecord(otherProject.id, dataset.id, record.id, db, ADMIN_ID),
    ]) {
      const result = await call();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toEqual([notFound]);
      }
    }

    // The cross-project generate wrote no second record.
    expect(await db.exports.count()).toBe(1);
  });
});

describe("archived dataset/project generation (D-71)", () => {
  it("preview and generate stay allowed on an archived dataset and an archived project — no freeze error — while Field is still denied by role", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const versionBefore = (await db.datasets.get(dataset.id))?.version;

    const archivedDataset = await archiveDataset(
      project.id,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(archivedDataset.ok).toBe(true);

    const preview = await previewExport(
      project.id,
      dataset.id,
      params(),
      db,
      ENGINEER_ID,
    );
    expect(preview.ok).toBe(true);

    const generated = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ENGINEER_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    expect(await db.exports.count()).toBe(1);

    // The role gate still applies on the archived dataset: the
    // denial is the named exportDataset one, never a freeze
    // error.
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
    expect(await db.exports.count()).toBe(1);

    const archivedProject = await archiveProject(project.id, db, ADMIN_ID);
    expect(archivedProject.ok).toBe(true);

    const generatedArchivedProject = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
    );
    expect(generatedArchivedProject.ok).toBe(true);
    expect(await db.exports.count()).toBe(2);

    // Records stay readable by every member, Field included,
    // and export never bumped the dataset version (D-73).
    const listed = await listExportRecords(
      project.id,
      dataset.id,
      {},
      db,
      FIELD_ID,
    );
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value).toHaveLength(2);
    expect((await db.datasets.get(dataset.id))?.version).toBe(
      versionBefore,
    );
  });
});
