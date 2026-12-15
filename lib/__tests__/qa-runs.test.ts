/**
 * QA evaluation tests — SURVEM-PS-06 P-03 (§6.3, D-60/D-61/D-64).
 *
 * `runQaQc` is read-only: it builds the pure layer's snapshot from
 * one dataset (active records judged, archived counted, all
 * traverse runs judged), records the dataset version + parameters
 * in the run context, and writes nothing. Archived datasets still
 * evaluate — the freeze gates writes, not reads (invariant 4).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset } from "../datasets";
import type { SurvemDb } from "../db";
import { makeObservation, makePoint } from "./db-helpers";
import { createTestDb, destroyTestDb } from "./db-helpers";
import { archivePoint } from "../points-status";
import {
  DEFAULT_QA_PARAMETERS,
  type QaParameters,
} from "../qa-types";
import { runQaQc } from "../qa-runs";
import {
  ADMIN_ID,
  FIELD_ID,
  OUTSIDER_ID,
  makeDatasetAs,
  makeProjectAs,
  seedProject,
} from "./permissions-helpers";
import {
  datasetNotFound,
  datasetVersion,
  fabricatedTraverseRun,
  seedQaDataset,
} from "./qa-runs-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("runQaQc — evaluation (read-only, D-60/D-61)", () => {
  it("evaluates a clean dataset: pass verdict, full context, nothing written", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const versionBefore = await datasetVersion(db, project.id, dataset.id);

    const result = await runQaQc(
      project.id,
      dataset.id,
      DEFAULT_QA_PARAMETERS,
      db,
      ADMIN_ID,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const run = result.value;
    expect(run.verdict).toBe("pass");
    expect(run.datasetId).toBe(dataset.id);
    expect(run.datasetVersion).toBe(versionBefore);
    expect(run.crs).toBe("EPSG:22992");
    expect(run.units).toEqual({ distance: "metres" });
    expect(run.parameters).toEqual(DEFAULT_QA_PARAMETERS);
    expect(run.examined).toEqual({
      points: 2,
      observations: 0,
      traverseRuns: 0,
      levelingRuns: 0,
      stakeoutRuns: 0, surfaces: 0, volumes: 0, fieldTasks: 0,
            archivedPoints: 0,
      archivedObservations: 0,
    });
    expect(run.issueCounts).toEqual({ error: 0, warning: 0, info: 0 });
    expect(run.issues).toEqual([]);
    // Skipped checks are declared, never counted as pass (FR-09).
    const byId = new Map(run.checkResults.map((r) => [r.checkId, r]));
    expect(byId.get("traverse-closure")?.status).toBe("skipped");
    expect(byId.get("observation-consistency")?.status).toBe("skipped");
    expect(byId.get("duplicate-proximity")?.status).toBe("pass");
    // Read-only: no run/issue rows, no version bump (D-61).
    expect(await db.qaRuns.count()).toBe(0);
    expect(await db.qaIssues.count()).toBe(0);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );
  });

  it("judges active records only; archived are counted, not judged (D-64)", async () => {
    const { project, dataset } = await seedQaDataset(db);
    // A3 duplicates A1's coordinates exactly, then is archived:
    // out of the check scope, so no proximity cluster forms.
    const a3 = await makePoint(
      db,
      project.id,
      dataset.id,
      "A3",
      {
        description: "duplicate, archived",
        accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02 },
      },
      ADMIN_ID,
    );
    // An observation linked to A3 while it is still active.
    await makeObservation(
      db,
      project.id,
      dataset.id,
      "A3",
      { pointId: a3.id },
      ADMIN_ID,
    );
    const archived = await archivePoint(
      project.id,
      dataset.id,
      a3.id,
      db,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);

    const result = await runQaQc(
      project.id,
      dataset.id,
      DEFAULT_QA_PARAMETERS,
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const run = result.value;
    expect(run.examined.points).toBe(2);
    expect(run.examined.archivedPoints).toBe(1);
    expect(run.examined.observations).toBe(1);
    // No proximity issue: the archived duplicate is not judged.
    expect(
      run.issues.filter((i) => i.checkId === "duplicate-proximity"),
    ).toEqual([]);
    // The observation now points at an archived point — the
    // archived ids in the snapshot tell that apart from missing.
    const consistency = run.issues.filter(
      (i) => i.checkId === "observation-consistency",
    );
    expect(consistency).toHaveLength(1);
    expect(consistency[0].measured.reasons).toContain(
      "point-id-references-archived-point",
    );
    expect(run.verdict).toBe("pass-with-warnings");
  });

  it("judges ALL traverse runs in the dataset (D-57)", async () => {
    const { project, dataset } = await seedQaDataset(db);
    // 0.1° = 360″ against a 30″√4 = 60″ limit: exceedance = error.
    await db.traverses.add(
      fabricatedTraverseRun(dataset.id, {
        name: "TR-BAD",
        angularMisclosure: 0.1,
        exceedsTolerance: true,
      }),
    );
    await db.traverses.add(
      fabricatedTraverseRun(dataset.id, { name: "TR-OK" }),
    );
    // A run in ANOTHER dataset is never judged here (AC-03).
    await db.traverses.add(
      fabricatedTraverseRun("another-dataset", {
        name: "TR-FOREIGN",
        angularMisclosure: 1,
      }),
    );

    const result = await runQaQc(
      project.id,
      dataset.id,
      DEFAULT_QA_PARAMETERS,
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.examined.traverseRuns).toBe(2);
    const closure = result.value.issues.filter(
      (i) => i.checkId === "traverse-closure",
    );
    expect(closure).toHaveLength(1);
    expect(closure[0].severity).toBe("error");
    expect(closure[0].affected[0].code).toBe("TR-BAD");
    expect(result.value.verdict).toBe("fail");
  });

  it("records normalized parameters and rejects invalid ones by name (§5.3)", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const parameters: QaParameters = {
      ...DEFAULT_QA_PARAMETERS,
      enabledChecks: ["unit-crs", "coordinate-range", "unit-crs"],
    };
    const result = await runQaQc(
      project.id,
      dataset.id,
      parameters,
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Deduplicated into catalogue order — canonical recorded form.
    expect(result.value.parameters.enabledChecks).toEqual([
      "coordinate-range",
      "unit-crs",
    ]);
    const skipped = result.value.checkResults.filter(
      (r) => r.status === "skipped",
    );
    expect(skipped.length).toBeGreaterThan(0);
    expect(
      skipped.every((r) => r.skipReason === "disabled by parameters"),
    ).toBe(true);

    const invalid = await runQaQc(
      project.id,
      dataset.id,
      { ...DEFAULT_QA_PARAMETERS, proximityRadiusM: 0 },
      db,
      ADMIN_ID,
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.errors).toEqual([
        "invalid QA parameter: proximityRadiusM must be > 0",
      ]);
    }
  });

  it("empty dataset completes with declared skips; undeclared CRS is an error (D-63)", async () => {
    // seedProject's dataset declares no CRS and holds no records.
    const { project, dataset } = await seedProject(db);
    const result = await runQaQc(
      project.id,
      dataset.id,
      DEFAULT_QA_PARAMETERS,
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.crs).toBeNull();
    expect(result.value.examined).toEqual({
      points: 0,
      observations: 0,
      traverseRuns: 0,
      levelingRuns: 0,
      stakeoutRuns: 0, surfaces: 0, volumes: 0, fieldTasks: 0,
            archivedPoints: 0,
      archivedObservations: 0,
    });
    // unit-crs always runs — it examines the dataset itself.
    const unitCrs = result.value.checkResults.find(
      (r) => r.checkId === "unit-crs",
    );
    expect(unitCrs?.status).toBe("fail");
    expect(result.value.verdict).toBe("fail");
    const others = result.value.checkResults.filter(
      (r) => r.checkId !== "unit-crs",
    );
    expect(others.every((r) => r.status === "skipped")).toBe(true);
  });

  it("field may evaluate; outsider and anonymous get the exact not-found error (AC-07)", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const asField = await runQaQc(
      project.id,
      dataset.id,
      DEFAULT_QA_PARAMETERS,
      db,
      FIELD_ID,
    );
    expect(asField.ok).toBe(true);

    for (const actor of [OUTSIDER_ID, undefined]) {
      const denied = await runQaQc(
        project.id,
        dataset.id,
        DEFAULT_QA_PARAMETERS,
        db,
        actor,
      );
      expect(denied.ok).toBe(false);
      if (!denied.ok) {
        expect(denied.errors).toEqual([
          datasetNotFound(project.id, dataset.id),
        ]);
      }
    }
  });

  it("an archived dataset still evaluates — freeze gates writes, not reads", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const archived = await archiveDataset(
      project.id,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);

    const result = await runQaQc(
      project.id,
      dataset.id,
      DEFAULT_QA_PARAMETERS,
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.verdict).toBe("pass");
  });

  it("does not read another project's dataset (cross-project isolation)", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const otherProject = await makeProjectAs(db, ADMIN_ID, "Other project");
    const otherDataset = await makeDatasetAs(
      db,
      otherProject.id,
      ADMIN_ID,
      "Dataset B",
    );
    // Dataset B addressed through project A: exact not-found.
    const crossed = await runQaQc(
      project.id,
      otherDataset.id,
      DEFAULT_QA_PARAMETERS,
      db,
      ADMIN_ID,
    );
    expect(crossed.ok).toBe(false);
    if (!crossed.ok) {
      expect(crossed.errors).toEqual([
        datasetNotFound(project.id, otherDataset.id),
      ]);
    }
    expect(dataset.id).not.toBe(otherDataset.id);
  });
});
