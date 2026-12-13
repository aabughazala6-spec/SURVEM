/**
 * PS-07 P-07 store fix tests: m4 stale role cleared on switch +
 * records error distinct from empty · m5 in-flight guards
 * (double generate / double load-more) and context re-check
 * after the records reload · m6 source-run paging beyond the
 * newest 100 · M1 store path (stale preview refused + cleared).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { DEFAULT_EXPORT_PARAMETERS } from "../export-types";
import {
  createMemoryStorage,
  createSurvemStore,
  type SurvemStore,
} from "../store";
import { TEST_CRS, createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import { seedExportDataset } from "./export-runs-helpers";
import {
  ADMIN_ID,
  OUTSIDER_ID,
  makeDatasetAs,
} from "./permissions-helpers";
import { seedWithIssue } from "./qa-runs-helpers";

let db: SurvemDb;
let store: SurvemStore;

beforeEach(() => {
  db = createTestDb();
  store = createSurvemStore(db, createMemoryStorage());
});

afterEach(async () => {
  await destroyTestDb(db);
});

async function selectWorkspace(projectId: string, datasetId: string) {
  store.getState().setActingUserId(ADMIN_ID);
  await store.getState().loadProjects();
  await store.getState().selectProject(projectId);
  await store.getState().selectDataset(datasetId);
}

describe("m4 — stale role and records error state", () => {
  it("dataset switch clears the loaded role until it reloads", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const other = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    await selectWorkspace(project.id, dataset.id);
    await store.getState().loadExportRole();
    expect(store.getState().exportRole).toBe("admin");
    expect(store.getState().exportRoleLoaded).toBe(true);

    await store.getState().selectDataset(other.id);
    // No stale admin role renders the form in the new context.
    expect(store.getState().exportRole).toBeNull();
    expect(store.getState().exportRoleLoaded).toBe(false);
  });

  it("records load failure is an error state, not empty", async () => {
    const { project, dataset } = await seedExportDataset(db);
    await selectWorkspace(project.id, dataset.id);
    store.getState().setActingUserId(OUTSIDER_ID);
    await store.getState().loadExportRecords();
    const state = store.getState();
    expect(state.exportRecords).toEqual([]);
    expect(state.exportRecordsLoaded).toBe(true);
    expect(state.exportRecordsError).toContain("not found");
    expect(state.exportError).toBeNull();
  });
});

describe("M1 — store passes the preview binding", () => {
  it("data edit after preview: generate refused, preview cleared, zero records", async () => {
    const { project, dataset } = await seedExportDataset(db);
    await selectWorkspace(project.id, dataset.id);
    await store.getState().previewExportAction();
    expect(store.getState().exportPreview).not.toBeNull();

    await makePoint(db, project.id, dataset.id, "A3", { easting: 500_200 }, ADMIN_ID);
    const generated = await store.getState().generateExportAction();
    expect(generated).toBeNull();
    expect(store.getState().exportError).toContain("preview again");
    expect(store.getState().exportPreview).toBeNull();
    expect(await db.exports.count()).toBe(0);

    await store.getState().previewExportAction();
    const ok = await store.getState().generateExportAction();
    expect(ok).not.toBeNull();
    expect(await db.exports.count()).toBe(1);
  });
});

describe("m5 — store concurrency guards", () => {
  it("double generate writes exactly one record", async () => {
    const { project, dataset } = await seedExportDataset(db);
    await selectWorkspace(project.id, dataset.id);
    await store.getState().previewExportAction();
    const [first, second] = await Promise.all([
      store.getState().generateExportAction(),
      store.getState().generateExportAction(),
    ]);
    expect([first, second].filter((r) => r !== null)).toHaveLength(1);
    expect(await db.exports.count()).toBe(1);
  });

  it("double load-more appends the page once", async () => {
    const { project, dataset } = await seedExportDataset(db);
    await selectWorkspace(project.id, dataset.id);
    for (let i = 0; i < 101; i += 1) {
      await db.exports.add({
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
    await Promise.all([
      store.getState().loadMoreExportRecords(),
      store.getState().loadMoreExportRecords(),
    ]);
    const records = store.getState().exportRecords;
    expect(records).toHaveLength(101);
    expect(new Set(records.map((r) => r.id)).size).toBe(101);
  });

  it("context switch during records reload withholds the download bytes", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const other = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    await selectWorkspace(project.id, dataset.id);
    await store.getState().previewExportAction();
    // Slow the records reload that follows generation, then
    // switch dataset inside that window.
    const original = store.getState().loadExportRecords;
    store.setState({
      loadExportRecords: async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        await original();
      },
    });
    try {
      const generating = store.getState().generateExportAction();
      await new Promise((resolve) => setTimeout(resolve, 10));
      await store.getState().selectDataset(other.id);
      const generated = await generating;
      expect(generated).toBeNull();
      // The record was legitimately written for dataset A.
      expect(await db.exports.count()).toBe(1);
      expect(store.getState().activeDatasetId).toBe(other.id);
    } finally {
      store.setState({ loadExportRecords: original });
    }
  });
});

describe("m6 — source runs paginate beyond the newest 100", () => {
  it("older QA runs become selectable after load-more", async () => {
    const { project, dataset, run } = await seedWithIssue(db);
    const copies = Array.from({ length: 100 }, (_, i) => ({
      ...run,
      id: crypto.randomUUID(),
      name: `QA-COPY-${i}`,
      createdAt: run.createdAt + 1000 + i,
    }));
    await db.qaRuns.bulkAdd(copies);
    await selectWorkspace(project.id, dataset.id);

    await store.getState().loadExportSourceRuns();
    expect(store.getState().exportQaRuns).toHaveLength(100);
    expect(store.getState().exportQaRunsHasMore).toBe(true);
    expect(
      store.getState().exportQaRuns.some((r) => r.id === run.id),
    ).toBe(false);

    await Promise.all([
      store.getState().loadMoreExportSourceRuns(),
      store.getState().loadMoreExportSourceRuns(),
    ]);
    const options = store.getState().exportQaRuns;
    expect(options).toHaveLength(101);
    expect(new Set(options.map((r) => r.id)).size).toBe(101);
    expect(options.some((r) => r.id === run.id)).toBe(true);
    expect(store.getState().exportQaRunsHasMore).toBe(false);

    // The oldest run is now selectable and previews alone.
    store.getState().setExportKind("qa-issues");
    store.getState().setExportRunId(run.id);
    await store.getState().previewExportAction();
    expect(store.getState().exportError).toBeNull();
    expect(store.getState().exportPreview?.assessment.recordCount).toBe(1);
  });
});
