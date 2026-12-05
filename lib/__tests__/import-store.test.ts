/**
 * Import store tests — SURVEM-PS-03 P-05 (§6.4, §8).
 *
 * Covers: transient state set/cleared and NOT persisted across a
 * store re-creation; the full wizard flow through the store
 * (file → mapping → preview → commit) with exact counters, points
 * written with `origin: "imported"` and the version bumped by
 * exactly 1; cancel leaves zero points and zero bump; the CRS-less
 * dataset adoption (adopt → no version bump, then preview works;
 * decline → import rejected); zero valid rows cannot commit; Field
 * cannot preview; the re-import warning; generated codes; and the
 * dataset switch clearing the import state (AC-03).
 *
 * fake-indexeddb must be the FIRST import: Dexie captures the
 * IndexedDB globals when its module loads, so the fake must be
 * installed before anything that transitively imports Dexie (see
 * db-helpers.ts).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SurvemDb } from "../db";
import { createDataset, getDatasetById } from "../datasets";
import { getImport } from "../import-reports";
import { listPoints } from "../points";
import {
  createMemoryStorage,
  createSurvemStore,
  type SurvemStore,
} from "../store";
import { TEST_CRS, TEST_CRS_ID, createTestDb, destroyTestDb } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
  seedCrsProject,
  seedProject,
} from "./permissions-helpers";

const TWO_ROWS =
  "code,easting,northing\nP-001,500000,1000000\nP-002,500100,1000100\n";
const BAD_ROWS =
  "code,easting,northing\nP-001,not-a-number,1000000\nP-002,500100,also-bad\n";
/** Semicolon rows whose text fields hold commas: auto-detection misdetects (M3). */
const MISDETECTED =
  "500000;1000000;hello, world, again\n500100;1000100;foo, bar, baz\n";

function csvFile(text: string, name = "points.csv"): File {
  return new File([text], name, { type: "text/csv" });
}

describe("SurvemStore import slice (PS-03 P-05)", () => {
  let testDb: SurvemDb;
  let storage: ReturnType<typeof createMemoryStorage>;
  let store: SurvemStore;

  async function datasetVersion(
    projectId: string,
    datasetId: string,
  ): Promise<number> {
    const result = await getDatasetById(
      projectId,
      datasetId,
      testDb,
      ADMIN_ID,
    );
    if (!result.ok) {
      throw new Error(`setup failed: ${result.errors.join("; ")}`);
    }
    return result.value.version;
  }

  beforeEach(() => {
    testDb = createTestDb();
    storage = createMemoryStorage();
    store = createSurvemStore(testDb, storage);
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  async function selectCrsDataset(actor: string = ADMIN_ID) {
    const { project, dataset } = await seedCrsProject(testDb);
    store.getState().setActingUserId(actor);
    await store.getState().selectProject(project.id);
    await store.getState().selectDataset(dataset.id);
    return { project, dataset };
  }

  async function driveToPreview(
    text: string = TWO_ROWS,
    actor: string = ADMIN_ID,
  ) {
    await selectCrsDataset(actor);
    store.getState().startImport();
    await store.getState().pickImportFile(csvFile(text));
    store.getState().setImportFileCrs(TEST_CRS_ID);
    store.getState().goToImportMapping();
    await store.getState().runImportPreview();
  }

  it("startImport opens step 1 with empty transient state", () => {
    store.getState().startImport();
    const state = store.getState();
    expect(state.importStep).toBe("file");
    expect(state.importFile).toBeNull();
    expect(state.importPreview).toBeNull();
    expect(state.importError).toBeNull();
  });

  it("pickImportFile parses headers and detects the mapping", async () => {
    store.getState().startImport();
    await store.getState().pickImportFile(csvFile(TWO_ROWS));
    const state = store.getState();
    expect(state.importFile?.fileName).toBe("points.csv");
    expect(state.importFile?.format).toBe("csv");
    expect(state.importHeaders).toEqual(["code", "easting", "northing"]);
    expect(state.importRowCount).toBe(2);
    expect(state.importMapping?.code).toEqual({
      kind: "column",
      column: { by: "header", name: "code" },
    });
    expect(state.importMapping?.easting).toEqual({
      by: "header",
      name: "easting",
    });
    expect(state.importStep).toBe("file");
  });

  it("pickImportFile rejects an unknown extension and a bad encoding", async () => {
    store.getState().startImport();
    await store.getState().pickImportFile(
      new File(["x"], "points.bin", { type: "application/octet-stream" }),
    );
    expect(store.getState().importFile).toBeNull();
    expect(store.getState().importError).toContain("unknown extension");

    await store.getState().pickImportFile(
      new File([new Uint8Array([0xff, 0xfe, 0xfd])], "bad.csv"),
    );
    expect(store.getState().importFile).toBeNull();
    expect(store.getState().importError).toContain("not valid UTF-8");
  });

  it("preview shows exact counters and writes nothing; commit writes points and bumps the version by 1", async () => {
    const { project, dataset } = await selectCrsDataset();
    await store.getState().startImport();
    await store.getState().pickImportFile(csvFile(TWO_ROWS));
    store.getState().setImportFileCrs(TEST_CRS_ID);
    store.getState().goToImportMapping();
    expect(store.getState().importStep).toBe("mapping");

    await store.getState().runImportPreview();
    const preview = store.getState().importPreview;
    expect(store.getState().importStep).toBe("preview");
    expect(preview?.session.totalRows).toBe(2);
    expect(preview?.session.acceptedRows).toBe(2);
    expect(preview?.session.rejectedRows).toBe(0);
    expect(preview?.points.map((p) => p.code)).toEqual(["P-001", "P-002"]);
    // AC-02: nothing written before the explicit confirmation.
    const before = await listPoints(project.id, dataset.id, {}, testDb, ADMIN_ID);
    expect(before.ok && before.value.length).toBe(0);
    const versionBefore = await datasetVersion(project.id, dataset.id);

    await store.getState().commitImportPreview();
    expect(store.getState().importStep).toBe("report");
    const after = await listPoints(project.id, dataset.id, {}, testDb, ADMIN_ID);
    expect(after.ok && after.value.length).toBe(2);
    expect(after.ok && after.value.every((p) => p.origin === "imported")).toBe(true);
    expect(
      after.ok &&
        after.value.every(
          (p) => p.sourceRecordId === preview?.session.id,
        ),
    ).toBe(true);
    const versionAfter = await datasetVersion(project.id, dataset.id);
    expect(versionAfter).toBe(versionBefore + 1);
    // The store's points page reloaded: the imported points show.
    expect(store.getState().points.map((p) => p.code)).toEqual([
      "P-001",
      "P-002",
    ]);
  });

  it("cancel leaves zero points, zero bump, and a cancelled session", async () => {
    const { project, dataset } = await selectCrsDataset();
    await store.getState().loadImportRole();
    expect(store.getState().importRole).toBe("admin");
    await store.getState().startImport();
    await store.getState().pickImportFile(csvFile(TWO_ROWS));
    store.getState().setImportFileCrs(TEST_CRS_ID);
    store.getState().goToImportMapping();
    await store.getState().runImportPreview();
    const sessionId = store.getState().importPreview?.session.id;
    const versionBefore = await datasetVersion(project.id, dataset.id);

    await store.getState().cancelImportPreview();
    expect(store.getState().importStep).toBe("idle");
    expect(store.getState().importPreview).toBeNull();
    // Cancelling keeps the loaded role: the wizard must not get
    // stuck on "Loading import access…" afterwards.
    expect(store.getState().importRole).toBe("admin");
    expect(store.getState().importRoleLoaded).toBe(true);
    const points = await listPoints(project.id, dataset.id, {}, testDb, ADMIN_ID);
    expect(points.ok && points.value.length).toBe(0);
    const versionAfter = await datasetVersion(project.id, dataset.id);
    expect(versionAfter).toBe(versionBefore);
    const cancelled = await getImport(
      project.id,
      dataset.id,
      sessionId ?? "",
      testDb,
      ADMIN_ID,
    );
    expect(cancelled.ok && cancelled.value.status).toBe("cancelled");
  });

  it("a CRS-less dataset offers adoption: adopt keeps the version, then the preview works", async () => {
    const { project, dataset } = await seedProject(testDb);
    store.getState().setActingUserId(ADMIN_ID);
    await store.getState().selectProject(project.id);
    await store.getState().selectDataset(dataset.id);
    store.getState().startImport();
    await store.getState().pickImportFile(csvFile(TWO_ROWS));
    store.getState().setImportFileCrs(TEST_CRS_ID);
    store.getState().goToImportMapping();
    expect(store.getState().importNeedsCrsAdoption).toBe(true);
    expect(store.getState().importError).toContain("has no declared CRS");

    const versionBefore = await datasetVersion(project.id, dataset.id);
    await store.getState().adoptImportCrs();
    expect(store.getState().importNeedsCrsAdoption).toBe(false);
    expect(store.getState().importError).toBeNull();
    const adopted = await getDatasetById(project.id, dataset.id, testDb, ADMIN_ID);
    expect(adopted.ok && adopted.value.crs?.id).toBe(TEST_CRS_ID);
    // Adoption is a metadata edit: no version bump (§4.7).
    expect(adopted.ok && adopted.value.version).toBe(versionBefore);

    store.getState().goToImportMapping();
    expect(store.getState().importStep).toBe("mapping");
    await store.getState().runImportPreview();
    expect(store.getState().importStep).toBe("preview");
    expect(store.getState().importPreview?.session.acceptedRows).toBe(2);
  });

  it("declining the CRS adoption rejects the import (FR-09)", async () => {
    const { project, dataset } = await seedProject(testDb);
    store.getState().setActingUserId(ADMIN_ID);
    await store.getState().selectProject(project.id);
    await store.getState().selectDataset(dataset.id);
    store.getState().startImport();
    await store.getState().pickImportFile(csvFile(TWO_ROWS));
    store.getState().setImportFileCrs(TEST_CRS_ID);
    store.getState().declineImportCrs();
    expect(store.getState().importError).toContain("FR-09");
    expect(store.getState().importStep).toBe("file");
    await store.getState().runImportPreview();
    expect(store.getState().importStep).toBe("file");
    expect(store.getState().importPreview).toBeNull();
  });

  it("zero valid rows cannot commit: zero points and zero bump", async () => {
    const { project, dataset } = await selectCrsDataset();
    await store.getState().startImport();
    await store.getState().pickImportFile(csvFile(BAD_ROWS));
    store.getState().setImportFileCrs(TEST_CRS_ID);
    store.getState().goToImportMapping();
    await store.getState().runImportPreview();
    expect(store.getState().importPreview?.session.acceptedRows).toBe(0);
    expect(store.getState().importPreview?.session.rejectedRows).toBe(2);

    await store.getState().commitImportPreview();
    expect(store.getState().importStep).toBe("preview");
    expect(store.getState().importError).toContain("zero valid rows");
    const points = await listPoints(project.id, dataset.id, {}, testDb, ADMIN_ID);
    expect(points.ok && points.value.length).toBe(0);
  });

  it("Field cannot run a preview (§6.5)", async () => {
    await driveToPreview(TWO_ROWS, FIELD_ID);
    // The preview call itself fails at the data layer for Field.
    expect(store.getState().importStep).toBe("mapping");
    expect(store.getState().importPreview).toBeNull();
    expect(store.getState().importError).toContain("importPoints");
  });

  it("import state is transient: a re-created store starts idle", async () => {
    await driveToPreview();
    expect(store.getState().importStep).toBe("preview");
    const second = createSurvemStore(testDb, storage);
    expect(second.getState().importStep).toBe("idle");
    expect(second.getState().importPreview).toBeNull();
    expect(second.getState().importFile).toBeNull();
    // The persisted ids survive: the dataset is still active.
    expect(second.getState().activeDatasetId).toBe(
      store.getState().activeDatasetId,
    );
  });

  it("switching datasets clears the import state (AC-03)", async () => {
    const { project, dataset } = await seedCrsProject(testDb);
    const second = await createDataset(
      {
        projectId: project.id,
        name: "Dataset B",
        type: "field",
        ownerId: ADMIN_ID,
        source: { kind: "total-station", reference: "TS-014" },
        crs: TEST_CRS,
      },
      testDb,
      ADMIN_ID,
    );
    if (!second.ok) throw new Error("setup failed");
    store.getState().setActingUserId(ADMIN_ID);
    await store.getState().selectProject(project.id);
    await store.getState().selectDataset(dataset.id);
    store.getState().startImport();
    await store.getState().pickImportFile(csvFile(TWO_ROWS));
    store.getState().setImportFileCrs(TEST_CRS_ID);
    store.getState().goToImportMapping();
    await store.getState().runImportPreview();
    expect(store.getState().importStep).toBe("preview");

    await store.getState().selectDataset(second.value.id);
    expect(store.getState().importStep).toBe("idle");
    expect(store.getState().importPreview).toBeNull();
    expect(store.getState().importFile).toBeNull();
  });

  it("loadImportRole resolves admin, engineer, field and non-member", async () => {
    const { project } = await seedCrsProject(testDb);
    store.getState().setActingUserId(ADMIN_ID);
    await store.getState().selectProject(project.id);
    await store.getState().loadImportRole();
    expect(store.getState().importRole).toBe("admin");
    expect(store.getState().importRoleLoaded).toBe(true);

    store.getState().setActingUserId(ENGINEER_ID);
    await store.getState().loadImportRole();
    expect(store.getState().importRole).toBe("engineer");

    store.getState().setActingUserId(FIELD_ID);
    await store.getState().loadImportRole();
    expect(store.getState().importRole).toBe("field");

    store.getState().setActingUserId(OUTSIDER_ID);
    await store.getState().loadImportRole();
    expect(store.getState().importRole).toBeNull();
    expect(store.getState().importRoleLoaded).toBe(true);
  });

  it("re-importing the same file warns but does not block (D-22)", async () => {
    await driveToPreview();
    await store.getState().commitImportPreview();
    expect(store.getState().importStep).toBe("report");

    store.getState().startImport();
    await store.getState().pickImportFile(csvFile(TWO_ROWS));
    store.getState().setImportFileCrs(TEST_CRS_ID);
    store.getState().goToImportMapping();
    await store.getState().runImportPreview();
    const preview = store.getState().importPreview;
    expect(preview?.warnings.some((w) => w.includes("already imported"))).toBe(
      true,
    );
    // The duplicate codes are rejected, so the second import writes nothing new.
    expect(preview?.session.acceptedRows).toBe(0);
  });

  it("generated codes appear in the preview (XYZ, §4.4)", async () => {
    await selectCrsDataset();
    store.getState().startImport();
    await store.getState().pickImportFile(
      new File(["500000 1000000 100\n500100 1000100 101\n"], "points.xyz", {
        type: "text/plain",
      }),
    );
    store.getState().setImportFileCrs(TEST_CRS_ID);
    store.getState().goToImportMapping();
    const mapping = store.getState().importMapping;
    expect(mapping?.code).toEqual({ kind: "reject" });
    if (mapping === null) throw new Error("no mapping");
    store.getState().setImportMapping({
      ...mapping,
      code: { kind: "generated", prefix: "IMP-" },
    });
    await store.getState().runImportPreview();
    const preview = store.getState().importPreview;
    expect(preview?.points.map((p) => p.code)).toEqual([
      "IMP-0001",
      "IMP-0002",
    ]);
  });

  it("setImportDelimiter re-parses the picked file with the override (M3)", async () => {
    await selectCrsDataset();
    store.getState().startImport();
    await store.getState().pickImportFile(csvFile(MISDETECTED));
    expect(store.getState().importDetectedDelimiter).toBe(",");
    expect(store.getState().importHeaders).toEqual([
      "500000;1000000;hello",
      " world",
      " again",
    ]);
    await store.getState().setImportDelimiter(";");
    const overridden = store.getState();
    expect(overridden.importDelimiter).toBe(";");
    expect(overridden.importDetectedDelimiter).toBe(";");
    expect(overridden.importHeaders).toEqual([
      "500000",
      "1000000",
      "hello, world, again",
    ]);
    // Back to auto-detect restores the misdetection.
    await store.getState().setImportDelimiter(null);
    expect(store.getState().importDetectedDelimiter).toBe(",");
  });

  it("pickImportFile applies a delimiter override set before picking (M3)", async () => {
    await selectCrsDataset();
    store.getState().startImport();
    await store.getState().setImportDelimiter(";");
    await store.getState().pickImportFile(csvFile(MISDETECTED));
    expect(store.getState().importDetectedDelimiter).toBe(";");
    expect(store.getState().importHeaders).toEqual([
      "500000",
      "1000000",
      "hello, world, again",
    ]);
  });

  it("pickImportFile stores the first data rows for the mapping sample (m3)", async () => {
    await selectCrsDataset();
    store.getState().startImport();
    await store.getState().pickImportFile(csvFile(TWO_ROWS));
    expect(store.getState().importSampleRows).toEqual([
      ["P-001", "500000", "1000000"],
      ["P-002", "500100", "1000100"],
    ]);
  });

  it("a storage failure during commit records the session failed and shows it in the reports (M2)", async () => {
    await driveToPreview();
    const sessionId = store.getState().importPreview?.session.id;
    expect(sessionId).toBeDefined();
    const bulkAddSpy = vi
      .spyOn(testDb.points, "bulkAdd")
      .mockRejectedValueOnce(new Error("simulated connection loss"));
    try {
      await store.getState().commitImportPreview();
    } finally {
      bulkAddSpy.mockRestore();
    }
    const state = store.getState();
    expect(state.importError).toContain("could not complete commitImport");
    // The wizard stays on the preview step with the error shown.
    expect(state.importStep).toBe("preview");
    const failed = state.importReports.find(
      (session) => session.id === sessionId,
    );
    expect(failed?.status).toBe("failed");
  });
});
