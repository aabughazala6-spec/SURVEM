/**
 * QA/QC store tests — SURVEM-PS-06 P-04 (§6.4, §8).
 *
 * The slice through the real store (createSurvemStore on a test
 * Dexie instance): evaluate with defaults and edited parameters,
 * save a run, select it and resolve an issue, paginate runs and
 * issues, filter issues, and prove the gates — Field evaluates
 * but cannot save or resolve, an archived dataset blocks saves
 * but not evaluation, a non-member gets the dataset not-found
 * error, invalid parameters surface by name, and a dataset switch
 * clears the transient state (AC-03).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { archiveDataset, getDatasetById } from "../datasets";
import { SurvemDb } from "../db";
import { canWriteQa } from "../qa-store";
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
  ADMIN_ID,
  FIELD_ID,
  OUTSIDER_ID,
  makeDatasetAs,
} from "./permissions-helpers";
import {
  savedRun,
  seedQaDataset,
  seedWithIssue,
} from "./qa-runs-helpers";

async function selectWorkspace(
  store: SurvemStore,
  projectId: string,
  datasetId: string,
) {
  store.getState().setActingUserId(ADMIN_ID);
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

describe("QA store — evaluate and save (P-04, §6.4)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  it("evaluates a clean dataset: pass verdict, skipped declared, no bump (AC-01/AC-06)", async () => {
    const { project, dataset } = await seedQaDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const versionBefore = await datasetVersion(
      testDb,
      project.id,
      dataset.id,
    );
    await store.getState().evaluateQa();

    const state = store.getState();
    expect(state.qaError).toBeNull();
    expect(state.qaWorking).toBe(false);
    expect(state.qaResult?.verdict).toBe("pass");
    expect(state.qaResult?.examined.points).toBe(2);
    // No traverse runs: that check is skipped with a reason, never
    // silently passed (invariant 6).
    const closure = state.qaResult?.checkResults.find(
      (result) => result.checkId === "traverse-closure",
    );
    expect(closure?.status).toBe("skipped");
    expect(closure?.skipReason).toBeTruthy();
    expect(
      await datasetVersion(testDb, project.id, dataset.id),
    ).toBe(versionBefore);
  });

  it("parameter edits clear the result; disabling a check skips it by name", async () => {
    const { project, dataset } = await seedQaDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().evaluateQa();
    expect(store.getState().qaResult).not.toBeNull();

    store.getState().setQaParameter("proximityRadiusM", "0.5");
    expect(store.getState().qaResult).toBeNull();

    store.getState().setQaCheckEnabled("duplicate-proximity", false);
    await store.getState().evaluateQa();
    const proximity = store
      .getState()
      .qaResult?.checkResults.find(
        (result) => result.checkId === "duplicate-proximity",
      );
    expect(proximity?.status).toBe("skipped");
    expect(proximity?.skipReason).toContain("disabled");
    // The edited parameter travelled into the run context (§4.1).
    expect(store.getState().qaResult?.parameters.proximityRadiusM).toBe(
      0.5,
    );
  });

  it("invalid parameters surface by name, no partial result (§5.3)", async () => {
    const { project, dataset } = await seedQaDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    store.getState().setQaParameter("proximityRadiusM", "abc");
    await store.getState().evaluateQa();
    expect(store.getState().qaResult).toBeNull();
    expect(store.getState().qaError).toContain("must be a number");
    expect(store.getState().qaWorking).toBe(false);

    store.getState().setQaParameter("proximityRadiusM", "0");
    await store.getState().evaluateQa();
    expect(store.getState().qaResult).toBeNull();
    expect(store.getState().qaError).toContain("invalid QA parameter");
  });

  it("saves a run, lists it newest-first, and never bumps the version (AC-04/D-61)", async () => {
    const { project, dataset } = await seedQaDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const versionBefore = await datasetVersion(
      testDb,
      project.id,
      dataset.id,
    );
    await store.getState().evaluateQa();
    store.getState().setQaSaveName("QA-01");
    await store.getState().saveQaRunAction();

    const state = store.getState();
    expect(state.qaError).toBeNull();
    expect(state.qaSavedRun?.name).toBe("QA-01");
    expect(state.qaRuns.map((run) => run.name)).toEqual(["QA-01"]);
    expect(
      await datasetVersion(testDb, project.id, dataset.id),
    ).toBe(versionBefore);

    // Duplicate name is refused by name, nothing overwritten.
    store.getState().setQaSaveName("qa-01");
    await store.getState().saveQaRunAction();
    expect(store.getState().qaError).toContain("already exists");
    expect(store.getState().qaRuns).toHaveLength(1);
  });

  it("selects a saved run, filters its issues and resolves one (D-59)", async () => {
    const { project, dataset, run, issue } =
      await seedWithIssue(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadQaRuns();
    const listed = store.getState().qaRuns[0];
    expect(listed.id).toBe(run.id);

    await store.getState().selectQaRun(listed);
    expect(store.getState().qaIssues.map((i) => i.id)).toEqual([
      issue.id,
    ]);
    expect(store.getState().qaIssues[0].status).toBe("open");

    // Filters: the only issue is an error, so warning hides it.
    await store.getState().setQaIssueSeverityFilter("warning");
    expect(store.getState().qaIssues).toHaveLength(0);
    await store.getState().setQaIssueSeverityFilter("all");
    expect(store.getState().qaIssues).toHaveLength(1);

    const versionBefore = await datasetVersion(
      testDb,
      project.id,
      dataset.id,
    );
    store.getState().openQaResolve(store.getState().qaIssues[0]);
    expect(store.getState().qaResolveStatus).toBe("resolved");
    store.getState().setQaResolveNote("documented in the field book");
    await store.getState().resolveQaIssueAction();

    const resolved = store.getState().qaIssues[0];
    expect(store.getState().qaError).toBeNull();
    expect(resolved.status).toBe("resolved");
    expect(resolved.resolutionNote).toBe("documented in the field book");
    expect(resolved.resolvedBy).toBe(ADMIN_ID);
    // Content untouched (D-59), version unmoved (D-61).
    expect(resolved.measured).toEqual(issue.measured);
    expect(
      await datasetVersion(testDb, project.id, dataset.id),
    ).toBe(versionBefore);
  });

  it("paginates saved runs newest-first beyond the first page", async () => {
    const { project, dataset } = await seedQaDataset(testDb);
    const { run } = await savedRun(testDb, project.id, dataset.id);
    const clones = Array.from({ length: 104 }, (_, i) => ({
      ...run,
      id: crypto.randomUUID(),
      name: `QA-CLONE-${i}`,
      createdAt: run.createdAt + i + 1,
    }));
    await testDb.qaRuns.bulkAdd(clones);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadQaRuns();
    expect(store.getState().qaRuns).toHaveLength(100);
    expect(store.getState().qaRunsHasMore).toBe(true);
    // Newest first: the last clone leads.
    expect(store.getState().qaRuns[0].name).toBe("QA-CLONE-103");

    await store.getState().loadMoreQaRuns();
    expect(store.getState().qaRuns).toHaveLength(105);
    expect(store.getState().qaRunsHasMore).toBe(false);
  });

  it("paginates a run's stored issues beyond the first page", async () => {
    const { project, dataset, run, issue } =
      await seedWithIssue(testDb);
    const clones = Array.from({ length: 104 }, () => ({
      ...issue,
      id: crypto.randomUUID(),
    }));
    await testDb.qaIssues.bulkAdd(clones);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().selectQaRun(run);
    expect(store.getState().qaIssues).toHaveLength(100);
    expect(store.getState().qaIssuesHasMore).toBe(true);

    await store.getState().loadMoreQaIssues();
    expect(store.getState().qaIssues).toHaveLength(105);
    expect(store.getState().qaIssuesHasMore).toBe(false);
  });
});

describe("QA store — gates (P-04, §6.5)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  it("Field evaluates and reads but cannot save or resolve (AC-07/D-60)", async () => {
    const { project, dataset, run } = await seedWithIssue(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    store.getState().setActingUserId(FIELD_ID);
    await store.getState().loadQaRole();
    expect(store.getState().qaRole).toBe("field");
    expect(canWriteQa(store.getState().qaRole)).toBe(false);

    await store.getState().evaluateQa();
    expect(store.getState().qaResult).not.toBeNull();
    expect(store.getState().qaError).toBeNull();

    store.getState().setQaSaveName("QA-FIELD");
    await store.getState().saveQaRunAction();
    expect(store.getState().qaSavedRun).toBeNull();
    expect(store.getState().qaError).toContain("permission denied");

    await store.getState().selectQaRun(run);
    expect(store.getState().qaIssues).toHaveLength(1);
    store.getState().openQaResolve(store.getState().qaIssues[0]);
    await store.getState().resolveQaIssueAction();
    expect(store.getState().qaError).toContain("permission denied");
    expect(store.getState().qaIssues[0].status).toBe("open");
  });

  it("a non-member gets exactly the dataset not-found error (AC-07)", async () => {
    const { project, dataset } = await seedQaDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    store.getState().setActingUserId(OUTSIDER_ID);
    await store.getState().evaluateQa();
    expect(store.getState().qaResult).toBeNull();
    expect(store.getState().qaError).toContain(
      `dataset ${dataset.id} not found in project ${project.id}`,
    );
  });

  it("an archived dataset still evaluates; saving is frozen (AC-05)", async () => {
    const { project, dataset } = await seedQaDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await archiveDataset(project.id, dataset.id, testDb, ADMIN_ID);

    await store.getState().evaluateQa();
    expect(store.getState().qaResult).not.toBeNull();
    expect(store.getState().qaError).toBeNull();

    store.getState().setQaSaveName("QA-ARCHIVED");
    await store.getState().saveQaRunAction();
    expect(store.getState().qaSavedRun).toBeNull();
    expect(store.getState().qaError).toContain("archived");
    expect(store.getState().qaWorking).toBe(false);
  });

  it("clearQa resets transient state but keeps the loaded role", async () => {
    const { project, dataset } = await seedQaDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadQaRole();
    await store.getState().evaluateQa();
    expect(store.getState().qaResult).not.toBeNull();

    store.getState().clearQa();
    const state = store.getState();
    expect(state.qaResult).toBeNull();
    expect(state.qaRuns).toEqual([]);
    expect(state.qaSelectedRun).toBeNull();
    expect(state.qaRole).toBe("admin");
    expect(state.qaRoleLoaded).toBe(true);
  });
});

describe("QA store — stale context + filter/save hygiene (P-07 m6)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  it("a slow evaluation from the previous dataset does not repopulate the new context", async () => {
    const { project, dataset } = await seedQaDataset(testDb);
    const other = await makeDatasetAs(
      testDb,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    await selectWorkspace(store, project.id, dataset.id);

    // Delay the evaluation's read transaction so the dataset
    // switch lands first; without the context guard the stale
    // result would be written into dataset B's QA state.
    const original = testDb.transaction.bind(testDb);
    const spy = vi
      .spyOn(testDb, "transaction")
      .mockImplementation((async (...args: unknown[]) => {
        if (args[0] === "r") {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return (original as (...a: unknown[]) => Promise<unknown>)(...args);
      }) as typeof testDb.transaction);
    try {
      const evaluating = store.getState().evaluateQa();
      await store.getState().selectDataset(other.id);
      await evaluating;
    } finally {
      spy.mockRestore();
    }
    const state = store.getState();
    expect(state.activeDatasetId).toBe(other.id);
    expect(state.qaResult).toBeNull();
    expect(state.qaError).toBeNull();
  });

  it("a resolved issue leaves the open filter instead of lingering", async () => {
    const { project, dataset, run, issue } = await seedWithIssue(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadQaRuns();
    await store.getState().selectQaRun(run);
    await store.getState().setQaIssueStatusFilter("open");
    expect(store.getState().qaIssues.map((i) => i.id)).toEqual([issue.id]);

    store.getState().openQaResolve(store.getState().qaIssues[0]);
    await store.getState().resolveQaIssueAction();
    expect(store.getState().qaError).toBeNull();
    expect(store.getState().qaIssues).toEqual([]);
  });

  it("editing the save name after saving does not re-arm the save", async () => {
    const { project, dataset } = await seedQaDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().evaluateQa();
    store.getState().setQaSaveName("QA-01");
    await store.getState().saveQaRunAction();
    expect(store.getState().qaSavedRun?.name).toBe("QA-01");

    store.getState().setQaSaveName("QA-02");
    // The saved marker survives the name edit, so the view stays
    // disarmed for this result (m6).
    expect(store.getState().qaSavedRun?.name).toBe("QA-01");
  });
});
