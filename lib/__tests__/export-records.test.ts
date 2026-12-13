/**
 * PS-07 P-03 export gates, record reads, isolation and races
 * (§6.3/§6.5, D-71/D-72, AC-03/AC-07).
 *
 * Covers: Field denied preview/generate but allowed record
 * reads; non-member exact not-found on every call; list
 * newest-first with pagination; foreign record id as not-found;
 * cross-dataset/cross-project isolation; mid-write removal,
 * demotion and dataset-version movement caught by the
 * in-transaction re-checks with zero records written; and the
 * snapshot read running as one readonly transaction (PS-06
 * P-07 M5 pattern).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SurvemDb } from "../db";
import {
  generateExport,
  getExportRecord,
  listExportRecords,
  previewExport,
} from "../export-runs";
import { changeMemberRole, removeMember } from "../memberships";
import { createTestDb, destroyTestDb, UNKNOWN_ID } from "./db-helpers";
import {
  GENERATE_DENIED,
  datasetNotFound,
  params,
  seedExportDataset,
  withWriteInterference,
  generatedText,
} from "./export-runs-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
  makeDatasetAs,
  seedCrsProject,
} from "./permissions-helpers";
import { TEST_CRS } from "./db-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("export gates (D-72, AC-07)", () => {
  it("Field may not preview or generate, but may read records", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const generated = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;

    const preview = await previewExport(
      project.id,
      dataset.id,
      params(),
      db,
      FIELD_ID,
    );
    expect(preview).toEqual({ ok: false, errors: [GENERATE_DENIED] });

    const generate = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      FIELD_ID,
    );
    expect(generate).toEqual({ ok: false, errors: [GENERATE_DENIED] });
    expect(await db.exports.count()).toBe(1);

    const list = await listExportRecords(
      project.id,
      dataset.id,
      {},
      db,
      FIELD_ID,
    );
    expect(list.ok).toBe(true);
    if (list.ok) expect(list.value).toHaveLength(1);

    const get = await getExportRecord(
      project.id,
      dataset.id,
      generated.value.record.id,
      db,
      FIELD_ID,
    );
    expect(get.ok).toBe(true);
  });

  it("a non-member gets exactly the dataset not-found error everywhere", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const expected = {
      ok: false,
      errors: [datasetNotFound(project.id, dataset.id)],
    };
    expect(
      await previewExport(project.id, dataset.id, params(), db, OUTSIDER_ID),
    ).toEqual(expected);
    expect(
      await generateExport(project.id, dataset.id, params(), db, OUTSIDER_ID),
    ).toEqual(expected);
    expect(
      await listExportRecords(project.id, dataset.id, {}, db, OUTSIDER_ID),
    ).toEqual(expected);
    expect(
      await getExportRecord(
        project.id,
        dataset.id,
        UNKNOWN_ID,
        db,
        OUTSIDER_ID,
      ),
    ).toEqual(expected);
    expect(await db.exports.count()).toBe(0);
  });
});

describe("export record reads (D-71)", () => {
  it("lists newest first with offset pagination", async () => {
    const { project, dataset } = await seedExportDataset(db);
    for (const format of ["csv", "txt", "dxf"] as const) {
      const result = await generateExport(
        project.id,
        dataset.id,
        params({ format }),
        db,
        ADMIN_ID,
      );
      expect(result.ok).toBe(true);
    }

    const page1 = await listExportRecords(
      project.id,
      dataset.id,
      { limit: 2 },
      db,
      ADMIN_ID,
    );
    expect(page1.ok).toBe(true);
    if (page1.ok) {
      expect(page1.value.map((r) => r.format)).toEqual(["dxf", "txt"]);
    }
    const page2 = await listExportRecords(
      project.id,
      dataset.id,
      { limit: 2, offset: 2 },
      db,
      ADMIN_ID,
    );
    expect(page2.ok).toBe(true);
    if (page2.ok) {
      expect(page2.value.map((r) => r.format)).toEqual(["csv"]);
    }
  });

  it("a foreign or unknown record id reads as not-found", async () => {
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

    const foreign = await getExportRecord(
      project.id,
      other.id,
      generated.value.record.id,
      db,
      ADMIN_ID,
    );
    expect(foreign).toEqual({
      ok: false,
      errors: [
        `export record ${generated.value.record.id} not found in dataset ${other.id}`,
      ],
    });
    const unknown = await getExportRecord(
      project.id,
      dataset.id,
      UNKNOWN_ID,
      db,
      ADMIN_ID,
    );
    expect(unknown.ok).toBe(false);
  });
});

describe("export isolation (AC-03)", () => {
  it("exporting dataset A never reads dataset B and records only in A", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const other = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    await db.points.add({
      id: crypto.randomUUID(),
      datasetId: other.id,
      code: "B-ONLY",
      easting: 500_500,
      northing: 1_000_000,
      elevation: 100,
      heightKind: "orthometric",
      crs: "EPSG:22992",
      origin: "manual",
      status: "active",
      createdBy: ADMIN_ID,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    });

    const result = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(generatedText(result.value)).not.toContain("B-ONLY");
    expect(result.value.record.recordCount).toBe(2);
    const otherRecords = await listExportRecords(
      project.id,
      other.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(otherRecords.ok).toBe(true);
    if (otherRecords.ok) expect(otherRecords.value).toEqual([]);
  });

  it("a dataset from another project reads as not-found at export scope", async () => {
    const { project } = await seedExportDataset(db);
    const foreign = await seedCrsProject(db, "Other Project");
    const result = await generateExport(
      project.id,
      foreign.dataset.id,
      params(),
      db,
      ADMIN_ID,
    );
    expect(result).toEqual({
      ok: false,
      errors: [datasetNotFound(project.id, foreign.dataset.id)],
    });
    expect(await db.exports.count()).toBe(0);
  });
});

describe("export write races (in-transaction re-checks)", () => {
  it("removal between snapshot and record write blocks the export", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const result = await withWriteInterference(
      db,
      async () => {
        const removed = await removeMember(
          project.id,
          ENGINEER_ID,
          db,
          ADMIN_ID,
        );
        expect(removed.ok).toBe(true);
      },
      () =>
        generateExport(project.id, dataset.id, params(), db, ENGINEER_ID),
    );
    expect(result).toEqual({
      ok: false,
      errors: [datasetNotFound(project.id, dataset.id)],
    });
    expect(await db.exports.count()).toBe(0);
  });

  it("demotion between snapshot and record write blocks the export", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const result = await withWriteInterference(
      db,
      async () => {
        const demoted = await changeMemberRole(
          project.id,
          ENGINEER_ID,
          "field",
          db,
          ADMIN_ID,
        );
        expect(demoted.ok).toBe(true);
      },
      () =>
        generateExport(project.id, dataset.id, params(), db, ENGINEER_ID),
    );
    expect(result).toEqual({ ok: false, errors: [GENERATE_DENIED] });
    expect(await db.exports.count()).toBe(0);
  });

  it("dataset version movement between snapshot and write refuses with re-preview (§6.3)", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const result = await withWriteInterference(
      db,
      async () => {
        const current = await db.datasets.get(dataset.id);
        if (current === undefined) throw new Error("setup failed");
        await db.datasets.put({
          ...current,
          version: current.version + 1,
        });
      },
      () => generateExport(project.id, dataset.id, params(), db, ADMIN_ID),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toContain("preview again before generating");
    }
    expect(await db.exports.count()).toBe(0);
  });
});

describe("export snapshot atomicity (PS-06 P-07 M5 pattern)", () => {
  it("preview reads gate + data in one readonly transaction", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const txSpy = vi.spyOn(db, "transaction");
    try {
      const result = await previewExport(
        project.id,
        dataset.id,
        params(),
        db,
        ADMIN_ID,
      );
      expect(result.ok).toBe(true);
      expect(txSpy).toHaveBeenCalledTimes(1);
      const [mode, tablesArg] = txSpy.mock.calls[0] as unknown[];
      expect(mode).toBe("r");
      const tableNames = (tablesArg as Array<{ name: string }>).map(
        (table) => table.name,
      );
      expect(tableNames).toContain("datasets");
      expect(tableNames).toContain("memberships");
      expect(tableNames).toContain("points");
    } finally {
      txSpy.mockRestore();
    }
  });
});
