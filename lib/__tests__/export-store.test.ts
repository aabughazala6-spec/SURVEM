/**
 * Export store tests — SURVEM-PS-07 P-04 (§6.4, §8).
 *
 * The slice through the real store (createSurvemStore on a test
 * Dexie instance): preview with defaults (counts, file name, no
 * writes), mandatory preview before generation (D-77), generate
 * with record-before-bytes and no version bump, parameter edits
 * clearing the preview, KML refusal on a projected dataset
 * (D-68), the gates — Field cannot preview/generate but reads
 * records, an archived dataset still exports (D-71) — records
 * pagination, and the stale-context guard (PS-06 P-07 m6).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { archiveDataset, getDatasetById } from "../datasets";
import { SurvemDb } from "../db";
import { canGenerateExport } from "../export-store";
import { DEFAULT_EXPORT_PARAMETERS } from "../export-types";
import {
  createMemoryStorage,
  createSurvemStore,
  type SurvemStore,
} from "../store";
import {
  TEST_CRS,
  createTestDb,
  destroyTestDb,
} from "./db-helpers";
import {
  GENERATE_DENIED,
  seedExportDataset,
} from "./export-runs-helpers";
import {
  ADMIN_ID,
  FIELD_ID,
  makeDatasetAs,
} from "./permissions-helpers";

async function selectWorkspace(
  store: SurvemStore,
  projectId: string,
  datasetId: string,
  actor: string = ADMIN_ID,
) {
  store.getState().setActingUserId(actor);
  await store.getState().loadProjects();
  await store.getState().selectProject(projectId);
  await store.getState().selectDataset(datasetId);
}

async function datasetVersion(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
): Promise<number> {
  const found = await getDatasetById(projectId, datasetId, db, ADMIN_ID);
  if (!found.ok) throw new Error("setup failed: dataset missing");
  return found.value.version;
}

describe("Export store — preview and generate (P-04, §6.4)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  it("previews with defaults: counts, CRS, file name, zero writes, no bump", async () => {
    const { project, dataset } = await seedExportDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const versionBefore = await datasetVersion(
      testDb,
      project.id,
      dataset.id,
    );
    await store.getState().previewExportAction();

    const state = store.getState();
    expect(state.exportError).toBeNull();
    expect(state.exportWorking).toBe(false);
    expect(state.exportPreview?.assessment.errors).toEqual([]);
    expect(state.exportPreview?.assessment.recordCount).toBe(2);
    expect(state.exportPreview?.crs).toBe("EPSG:22992");
    expect(state.exportPreview?.units).toBe("metres");
    expect(state.exportPreview?.fileName).toBe(
      `Dataset-A-points-v${versionBefore}.csv`,
    );
    // Preview writes nothing (D-77) and bumps nothing (D-73).
    expect(await testDb.exports.count()).toBe(0);
    expect(
      await datasetVersion(testDb, project.id, dataset.id),
    ).toBe(versionBefore);
  });

  it("generation requires a preview, then records before returning bytes (D-77)", async () => {
    const { project, dataset } = await seedExportDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const versionBefore = await datasetVersion(
      testDb,
      project.id,
      dataset.id,
    );

    const refused = await store.getState().generateExportAction();
    expect(refused).toBeNull();
    expect(store.getState().exportError).toContain("preview");
    expect(await testDb.exports.count()).toBe(0);

    await store.getState().previewExportAction();
    const generated = await store.getState().generateExportAction();
    expect(generated).not.toBeNull();
    expect(store.getState().exportError).toBeNull();
    expect(store.getState().exportLastRecord?.id).toBe(
      generated?.record.id,
    );
    // The record was written and the list reloaded with it; the
    // bytes are exactly the recorded size (D-71/D-77).
    expect(store.getState().exportRecords).toHaveLength(1);
    expect(generated?.bytes.byteLength).toBe(
      generated?.record.fileSizeBytes,
    );
    expect(generated?.record.fileHash).toMatch(/^[0-9a-f]{64}$/);
    expect(
      await datasetVersion(testDb, project.id, dataset.id),
    ).toBe(versionBefore);
  });

  it("parameter edits clear the preview so generation matches it", async () => {
    const { project, dataset } = await seedExportDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().previewExportAction();
    expect(store.getState().exportPreview).not.toBeNull();

    store.getState().setExportIncludeArchived(true);
    expect(store.getState().exportPreview).toBeNull();
    const refused = await store.getState().generateExportAction();
    expect(refused).toBeNull();
    expect(await testDb.exports.count()).toBe(0);
  });

  it("KML on a projected dataset previews as refused and generates nothing (D-68)", async () => {
    const { project, dataset } = await seedExportDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    store.getState().setExportFormat("kml");
    await store.getState().previewExportAction();

    const preview = store.getState().exportPreview;
    expect(preview?.assessment.errors).toHaveLength(1);
    expect(preview?.assessment.errors[0].message).toContain(
      "KML export requires WGS84",
    );
    const generated = await store.getState().generateExportAction();
    expect(generated).toBeNull();
    expect(store.getState().exportError).toContain(
      "KML export requires WGS84",
    );
    expect(await testDb.exports.count()).toBe(0);
  });

  it("invalid label-height text surfaces by name, working state exits", async () => {
    const { project, dataset } = await seedExportDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    store.getState().setExportFormat("dxf");
    store.getState().setExportLabelHeight("tall");
    await store.getState().previewExportAction();
    expect(store.getState().exportError).toContain("label height");
    expect(store.getState().exportWorking).toBe(false);
    expect(store.getState().exportPreview).toBeNull();
  });
});

describe("Export store — gates, archived, pagination (P-04, D-71/D-72)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  it("Field cannot preview or generate but reads the records (D-72)", async () => {
    const { project, dataset } = await seedExportDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().previewExportAction();
    await store.getState().generateExportAction();
    expect(await testDb.exports.count()).toBe(1);

    await selectWorkspace(store, project.id, dataset.id, FIELD_ID);
    await store.getState().loadExportRole();
    expect(store.getState().exportRole).toBe("field");
    expect(canGenerateExport("field")).toBe(false);
    expect(canGenerateExport("engineer")).toBe(true);

    await store.getState().previewExportAction();
    expect(store.getState().exportError).toBe(GENERATE_DENIED);
    expect(store.getState().exportPreview).toBeNull();

    await store.getState().loadExportRecords();
    expect(store.getState().exportRecords).toHaveLength(1);
  });

  it("an archived dataset still previews, generates and records (D-71)", async () => {
    const { project, dataset } = await seedExportDataset(testDb);
    const archived = await archiveDataset(
      project.id,
      dataset.id,
      testDb,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);
    await selectWorkspace(store, project.id, dataset.id);

    await store.getState().previewExportAction();
    expect(store.getState().exportError).toBeNull();
    const generated = await store.getState().generateExportAction();
    expect(generated).not.toBeNull();
    expect(await testDb.exports.count()).toBe(1);
  });

  it("records paginate newest first beyond one page", async () => {
    const { project, dataset } = await seedExportDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    for (let i = 0; i < 101; i += 1) {
      await testDb.exports.add({
        id: `record-${i}`,
        datasetId: dataset.id,
        format: "csv",
        kind: "points",
        parameters: { ...DEFAULT_EXPORT_PARAMETERS },
        datasetVersion: 1,
        crs: "EPSG:22992",
        fileName: `Dataset-A-points-v1-${i}.csv`,
        fileHash: "0".repeat(64),
        fileSizeBytes: 10,
        recordCount: 2,
        createdBy: ADMIN_ID,
        createdAt: 1_700_000_000_000 + i,
      });
    }
    await store.getState().loadExportRecords();
    expect(store.getState().exportRecords).toHaveLength(100);
    expect(store.getState().exportRecords[0].id).toBe("record-100");
    expect(store.getState().exportRecordsHasMore).toBe(true);

    await store.getState().loadMoreExportRecords();
    expect(store.getState().exportRecords).toHaveLength(101);
    expect(store.getState().exportRecordsHasMore).toBe(false);
  });

  it("a dataset switch clears the transient export state (AC-03)", async () => {
    const { project, dataset } = await seedExportDataset(testDb);
    const other = await makeDatasetAs(
      testDb,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().previewExportAction();
    expect(store.getState().exportPreview).not.toBeNull();

    await store.getState().selectDataset(other.id);
    expect(store.getState().exportPreview).toBeNull();
    expect(store.getState().exportRecords).toEqual([]);
    expect(store.getState().exportError).toBeNull();
  });

  it("a slow preview from the previous dataset does not repopulate the new context (m6)", async () => {
    const { project, dataset } = await seedExportDataset(testDb);
    const other = await makeDatasetAs(
      testDb,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    await selectWorkspace(store, project.id, dataset.id);

    // Delay the preview's read transaction so the dataset switch
    // lands first; without the context guard the stale preview
    // would be written into dataset B's export state.
    const original = testDb.transaction.bind(testDb);
    const spy = vi
      .spyOn(testDb, "transaction")
      .mockImplementation((async (...args: unknown[]) => {
        if (args[0] === "r") {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return (original as (...a: unknown[]) => Promise<unknown>)(
          ...args,
        );
      }) as typeof testDb.transaction);
    try {
      const previewing = store.getState().previewExportAction();
      await store.getState().selectDataset(other.id);
      await previewing;
    } finally {
      spy.mockRestore();
    }
    const state = store.getState();
    expect(state.activeDatasetId).toBe(other.id);
    expect(state.exportPreview).toBeNull();
    expect(state.exportError).toBeNull();
  });

  it("m2: hidden target clears on kind/format switch; in-flight preview cannot install on changed inputs", async () => {
    const { project, dataset } = await seedExportDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    store.getState().setExportTargetCrs("EPSG:4326");
    expect(store.getState().exportInputs.targetCrs).toBe("EPSG:4326");
    store.getState().setExportKind("observations");
    expect(store.getState().exportInputs.targetCrs).toBe("");
    store.getState().setExportKind("points");
    store.getState().setExportTargetCrs("EPSG:4326");
    store.getState().setExportFormat("dxf");
    expect(store.getState().exportInputs.targetCrs).toBe("");
    // In-flight preview: change inputs before it lands.
    store.getState().setExportFormat("csv");
    const inFlight = store.getState().previewExportAction();
    store.getState().setExportIncludeArchived(true);
    await inFlight;
    expect(store.getState().exportPreview).toBeNull();
    expect(store.getState().exportWorking).toBe(false);
    // A fresh preview on the current inputs installs normally.
    await store.getState().previewExportAction();
    expect(store.getState().exportPreview).not.toBeNull();
    expect(store.getState().exportPreview?.parameters.includeArchived).toBe(true);
  });
});
