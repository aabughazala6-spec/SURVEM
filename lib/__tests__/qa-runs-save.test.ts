/**
 * QA save tests — SURVEM-PS-06 P-03 (§6.3, D-52/D-60/D-61).
 *
 * `saveQaRun` persists run + issues in ONE atomic transaction:
 * issue storage capped at 500/check with exact counts (FR-07),
 * name unique within the dataset (§4.2), zero dataset-version
 * bump (D-61), freeze + membership/role re-checked INSIDE the
 * transaction (PS-04 P-07 M2 pattern, `db.transaction` spy).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { archiveDataset } from "../datasets";
import type { SurvemDb } from "../db";
import { changeMemberRole, removeMember } from "../memberships";
import { archiveProject } from "../projects";
import { DEFAULT_QA_PARAMETERS } from "../qa-types";
import { listQaRuns, runQaQc, saveQaRun } from "../qa-runs";
import type { SurveyPoint } from "../types";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
} from "./permissions-helpers";
import {
  ARCHIVED_DATASET,
  ARCHIVED_PROJECT,
  WRITE_DENIED,
  datasetNotFound,
  datasetVersion,
  evaluatedRun,
  savedRun,
  seedQaDataset,
  withMidWriteInterference,
} from "./qa-runs-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("saveQaRun — persist run + issues (D-52/D-61)", () => {
  it("saves the run and its issues; version does not move", async () => {
    const { project, dataset } = await seedQaDataset(db);
    // One accuracy exceedance: sigmaE 0.2 m against the 0.05 m limit.
    await db.points.add({
      id: crypto.randomUUID(),
      datasetId: dataset.id,
      code: "BAD-SIGMA",
      easting: 500_200,
      northing: 1_000_000,
      elevation: 100,
      heightKind: "orthometric",
      crs: "EPSG:22992",
      description: "noisy fix",
      accuracy: { sigmaE: 0.2, sigmaN: 0.01, sigmaH: 0.02 },
      origin: "manual",
      status: "active",
      createdBy: ADMIN_ID,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    } satisfies SurveyPoint);
    const versionBefore = await datasetVersion(db, project.id, dataset.id);

    const { run, issues } = await savedRun(db, project.id, dataset.id);

    expect(run.name).toBe("QA-01");
    expect(run.verdict).toBe("fail");
    expect(run.datasetVersion).toBe(versionBefore);
    expect(run.createdBy).toBe(ADMIN_ID);
    expect(issues).toHaveLength(1);
    expect(issues[0].checkId).toBe("accuracy-verdict");
    expect(issues[0].severity).toBe("error");
    expect(issues[0].status).toBe("open");
    expect(issues[0].runId).toBe(run.id);
    expect(issues[0].datasetId).toBe(dataset.id);
    // Stored, and the dataset version never moved (D-61).
    expect(await db.qaRuns.count()).toBe(1);
    expect(await db.qaIssues.count()).toBe(1);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );
    // The run appears in the dataset's history (AC-04).
    const listed = await listQaRuns(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.map((r) => r.id)).toEqual([run.id]);
  });

  it("caps stored issues at 500 per check with exact counts (FR-07)", async () => {
    const { project, dataset } = await seedQaDataset(db);
    // 600 points, each with sigmaE 1 m (over the 0.05 m limit,
    // under the 100 m recording guard): 600 accuracy errors.
    // Spaced 1 m apart so no proximity cluster forms.
    const stamp = 1_700_000_000_000;
    const noisy: SurveyPoint[] = Array.from({ length: 600 }, (_, i) => ({
      id: crypto.randomUUID(),
      datasetId: dataset.id,
      code: `N-${String(i).padStart(3, "0")}`,
      easting: 500_000 + i,
      northing: 1_010_000,
      elevation: 100,
      heightKind: "orthometric",
      crs: "EPSG:22992",
      description: "noisy",
      accuracy: { sigmaE: 1, sigmaN: 0.01, sigmaH: 0.02 },
      origin: "manual",
      status: "active",
      createdBy: ADMIN_ID,
      createdAt: stamp,
      updatedAt: stamp,
    }));
    await db.points.bulkAdd(noisy);

    const { run, issues } = await savedRun(db, project.id, dataset.id);

    const accuracy = run.checkResults.find(
      (r) => r.checkId === "accuracy-verdict",
    );
    expect(accuracy?.issueCount).toBe(600);
    expect(accuracy?.storedIssueCount).toBe(500);
    expect(run.issueCounts.error).toBe(600);
    const storedAccuracy = issues.filter(
      (i) => i.checkId === "accuracy-verdict",
    );
    expect(storedAccuracy).toHaveLength(500);
    expect(await db.qaIssues.count()).toBe(issues.length);
  });

  it("rejects a duplicate run name (case-insensitive) with zero writes", async () => {
    const { project, dataset } = await seedQaDataset(db);
    await savedRun(db, project.id, dataset.id, "QA-01");
    const run = await evaluatedRun(db, project.id, dataset.id);

    const duplicate = await saveQaRun(
      project.id,
      dataset.id,
      { run, name: " qa-01 " },
      db,
      ADMIN_ID,
    );
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.errors).toEqual([
        'QA run name "qa-01" already exists in this Dataset',
      ]);
    }
    expect(await db.qaRuns.count()).toBe(1);
  });

  it("rejects a blank/overlong name and a foreign run before any write", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const run = await evaluatedRun(db, project.id, dataset.id);

    for (const name of ["   ", "x".repeat(65)]) {
      const rejected = await saveQaRun(
        project.id,
        dataset.id,
        { run, name },
        db,
        ADMIN_ID,
      );
      expect(rejected.ok).toBe(false);
      if (!rejected.ok) {
        expect(rejected.errors).toEqual([
          "run name must be 1–64 characters",
        ]);
      }
    }
    const foreign = await saveQaRun(
      project.id,
      dataset.id,
      { run: { ...run, datasetId: "another-dataset" }, name: "QA-01" },
      db,
      ADMIN_ID,
    );
    expect(foreign.ok).toBe(false);
    if (!foreign.ok) {
      expect(foreign.errors).toEqual([
        `QA run belongs to dataset another-dataset, not ${dataset.id}`,
      ]);
    }
    expect(await db.qaRuns.count()).toBe(0);
    expect(await db.qaIssues.count()).toBe(0);
  });

  it("field is denied, outsider gets exact not-found (AC-07)", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const run = await evaluatedRun(db, project.id, dataset.id);

    const asField = await saveQaRun(
      project.id,
      dataset.id,
      { run, name: "QA-01" },
      db,
      FIELD_ID,
    );
    expect(asField.ok).toBe(false);
    if (!asField.ok) {
      expect(asField.errors).toEqual([WRITE_DENIED]);
    }
    const asOutsider = await saveQaRun(
      project.id,
      dataset.id,
      { run, name: "QA-01" },
      db,
      OUTSIDER_ID,
    );
    expect(asOutsider.ok).toBe(false);
    if (!asOutsider.ok) {
      expect(asOutsider.errors).toEqual([
        datasetNotFound(project.id, dataset.id),
      ]);
    }
    expect(await db.qaRuns.count()).toBe(0);
  });

  it("archived dataset/project freeze the save with exact errors (AC-05)", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const run = await evaluatedRun(db, project.id, dataset.id);
    const archived = await archiveDataset(
      project.id,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);

    const frozenDataset = await saveQaRun(
      project.id,
      dataset.id,
      { run, name: "QA-01" },
      db,
      ADMIN_ID,
    );
    expect(frozenDataset.ok).toBe(false);
    if (!frozenDataset.ok) {
      expect(frozenDataset.errors).toEqual([ARCHIVED_DATASET]);
    }
    expect(await db.qaRuns.count()).toBe(0);

    const second = await seedQaDataset(db);
    const run2 = await evaluatedRun(db, second.project.id, second.dataset.id);
    const archivedProject = await archiveProject(
      second.project.id,
      db,
      ADMIN_ID,
    );
    expect(archivedProject.ok).toBe(true);
    const frozenProject = await saveQaRun(
      second.project.id,
      second.dataset.id,
      { run: run2, name: "QA-01" },
      db,
      ADMIN_ID,
    );
    expect(frozenProject.ok).toBe(false);
    if (!frozenProject.ok) {
      expect(frozenProject.errors).toEqual([ARCHIVED_PROJECT]);
    }
    expect(await db.qaRuns.count()).toBe(0);
  });

  it("storage failure mid-save leaves zero run and zero issues (atomicity)", async () => {
    const { project, dataset } = await seedQaDataset(db);
    // One issue, so the issue write is part of the transaction.
    await db.points.add({
      id: crypto.randomUUID(),
      datasetId: dataset.id,
      code: "BAD-SIGMA",
      easting: 500_200,
      northing: 1_000_000,
      elevation: 100,
      heightKind: "orthometric",
      crs: "EPSG:22992",
      description: "noisy fix",
      accuracy: { sigmaE: 0.2 },
      origin: "manual",
      status: "active",
      createdBy: ADMIN_ID,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    } satisfies SurveyPoint);
    const run = await evaluatedRun(db, project.id, dataset.id);
    expect(run.issues.length).toBeGreaterThan(0);

    // Connection loss during the issue write (§8 failure case):
    // the whole transaction aborts — no partial run, no orphans.
    const bulkAddSpy = vi
      .spyOn(db.qaIssues, "bulkAdd")
      .mockRejectedValueOnce(new Error("connection lost"));
    try {
      const failed = await saveQaRun(
        project.id,
        dataset.id,
        { run, name: "QA-01" },
        db,
        ADMIN_ID,
      );
      expect(failed.ok).toBe(false);
      if (!failed.ok) {
        expect(failed.errors[0]).toContain("local storage failed");
      }
    } finally {
      bulkAddSpy.mockRestore();
    }
    expect(await db.qaRuns.count()).toBe(0);
    expect(await db.qaIssues.count()).toBe(0);
  });
});

describe("saveQaRun — in-transaction re-checks (PS-04 P-07 M2)", () => {
  it("membership removal mid-write is caught: exact not-found, zero writes", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const run = await evaluatedRun(
      db,
      project.id,
      dataset.id,
      DEFAULT_QA_PARAMETERS,
      ENGINEER_ID,
    );
    const result = await withMidWriteInterference(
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
        saveQaRun(
          project.id,
          dataset.id,
          { run, name: "QA-01" },
          db,
          ENGINEER_ID,
        ),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([
        datasetNotFound(project.id, dataset.id),
      ]);
    }
    expect(await db.qaRuns.count()).toBe(0);
    expect(await db.qaIssues.count()).toBe(0);
  });

  it("demotion mid-write is caught: exact denial, zero writes", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const run = await evaluatedRun(
      db,
      project.id,
      dataset.id,
      DEFAULT_QA_PARAMETERS,
      ENGINEER_ID,
    );
    const result = await withMidWriteInterference(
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
        saveQaRun(
          project.id,
          dataset.id,
          { run, name: "QA-01" },
          db,
          ENGINEER_ID,
        ),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([WRITE_DENIED]);
    }
    expect(await db.qaRuns.count()).toBe(0);
    expect(await db.qaIssues.count()).toBe(0);
  });

  it("dataset archive mid-write is caught: exact F-08 error, zero writes", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const run = await evaluatedRun(db, project.id, dataset.id);
    const result = await withMidWriteInterference(
      db,
      async () => {
        const archived = await archiveDataset(
          project.id,
          dataset.id,
          db,
          ADMIN_ID,
        );
        expect(archived.ok).toBe(true);
      },
      () =>
        saveQaRun(
          project.id,
          dataset.id,
          { run, name: "QA-01" },
          db,
          ADMIN_ID,
        ),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([ARCHIVED_DATASET]);
    }
    expect(await db.qaRuns.count()).toBe(0);
    expect(await db.qaIssues.count()).toBe(0);
  });

  it("runQaQc + save round-trip: recompute from saved context is identical (AC-02)", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const { run } = await savedRun(db, project.id, dataset.id);
    // Same data, same parameters from the saved record: the
    // evaluation reproduces verdict + counts exactly.
    const recomputed = await runQaQc(
      project.id,
      dataset.id,
      run.parameters,
      db,
      ADMIN_ID,
    );
    expect(recomputed.ok).toBe(true);
    if (!recomputed.ok) return;
    expect(recomputed.value.verdict).toBe(run.verdict);
    expect(recomputed.value.issueCounts).toEqual(run.issueCounts);
    expect(recomputed.value.checkResults).toEqual(run.checkResults);
    expect(recomputed.value.datasetVersion).toBe(run.datasetVersion);
  });
});
