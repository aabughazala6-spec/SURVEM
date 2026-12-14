/**
 * PS-06 P-07 review-fix tests — data layer (M4, M5, m8).
 *
 * M4: `saveQaRun` must reject a fabricated / self-contradictory
 * computed run with zero writes, while a genuinely stale but
 * self-consistent run still saves (D-61).
 * M5: evaluation snapshot + version attribution are atomic —
 * a concurrent material change yields either the old version
 * judging old data or the new version judging new data, never
 * a mixed-version verdict.
 * m8: archived records are counted/identified through indexes,
 * not materialized — behavior asserted here (counts + archived
 * point-id distinction); the query shape is in lib/qa-runs.ts.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SurvemDb } from "../db";
import { updatePoint } from "../points";
import { archivePoint } from "../points-status";
import {
  DEFAULT_QA_PARAMETERS,
  QA_CHECK_IDS,
} from "../qa-types";
import { runQaQc, saveQaRun, type ComputedQaRun } from "../qa-runs";
import { createTestDb, destroyTestDb, makeObservation, makePoint } from "./db-helpers";
import { ADMIN_ID } from "./permissions-helpers";
import {
  datasetVersion,
  evaluatedRun,
  seedQaDataset,
} from "./qa-runs-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("saveQaRun internal consistency (P-07 M4)", () => {
  it("rejects the reviewer's fabricated pass with zero writes", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const genuine = await evaluatedRun(db, project.id, dataset.id);
    // The reviewer's fabrication, verbatim in shape: never
    // evaluated, future version, wrong CRS, negative radius,
    // invented examined count, one error draft, a summary
    // claiming pass/zero issues, verdict "pass".
    const fabricated: ComputedQaRun = {
      ...genuine,
      datasetVersion: 999,
      crs: "EPSG:4326",
      parameters: { ...genuine.parameters, proximityRadiusM: -5 },
      examined: { ...genuine.examined, points: 123456 },
      checkResults: genuine.checkResults.map((result) => ({
        ...result,
        status: "pass" as const,
        skipReason: undefined,
        issueCount: 0,
        storedIssueCount: 0,
      })),
      verdict: "pass",
      issueCounts: { error: 0, warning: 0, info: 0 },
      issues: [
        {
          checkId: "unit-crs",
          severity: "error",
          affected: [{ kind: "dataset" }],
          measured: { reasons: ["dataset-crs-undeclared"] },
        },
      ],
    };
    const result = await saveQaRun(
      project.id,
      dataset.id,
      { run: fabricated, name: "QA-FAKE" },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join("; ")).toMatch(/internally inconsistent/);
    expect(await db.qaRuns.count()).toBe(0);
    expect(await db.qaIssues.count()).toBe(0);
  });

  it("rejects a verdict that does not aggregate from the summaries", async () => {
    const { project, dataset } = await seedQaDataset(db);
    await makePoint(
      db,
      project.id,
      dataset.id,
      "BAD",
      {
        easting: 500_200,
        description: "noisy",
        accuracy: { sigmaE: 0.2, sigmaN: 0.01, sigmaH: 0.02 },
      },
      ADMIN_ID,
    );
    const genuine = await evaluatedRun(db, project.id, dataset.id);
    expect(genuine.verdict).toBe("fail");
    const lying: ComputedQaRun = { ...genuine, verdict: "pass" };
    const result = await saveQaRun(
      project.id,
      dataset.id,
      { run: lying, name: "QA-LIE" },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join("; ")).toMatch(
        /verdict "pass" does not aggregate/,
      );
    }
    expect(await db.qaRuns.count()).toBe(0);
    expect(await db.qaIssues.count()).toBe(0);
  });

  it("rejects counts that disagree with the drafts", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const genuine = await evaluatedRun(db, project.id, dataset.id);
    const lying: ComputedQaRun = {
      ...genuine,
      issueCounts: { error: 7, warning: 0, info: 0 },
    };
    const result = await saveQaRun(
      project.id,
      dataset.id,
      { run: lying, name: "QA-COUNT" },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join("; ")).toMatch(/issueCounts\.error claims 7/);
    }
    expect(await db.qaRuns.count()).toBe(0);
  });

  it("a stale but self-consistent run still saves (D-61)", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const stale = await evaluatedRun(db, project.id, dataset.id);
    const versionAtCompute = stale.datasetVersion;
    // Material change after computing: version moves, run is stale.
    const points = await db.points
      .where("datasetId")
      .equals(dataset.id)
      .toArray();
    const moved = await updatePoint(
      project.id,
      dataset.id,
      points[0].id,
      { easting: points[0].easting + 5, changeNote: "shift A1" },
      db,
      ADMIN_ID,
    );
    expect(moved.ok).toBe(true);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionAtCompute + 1,
    );
    const saved = await saveQaRun(
      project.id,
      dataset.id,
      { run: stale, name: "QA-STALE" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.value.run.datasetVersion).toBe(versionAtCompute);
    }
  });

  it("a future datasetVersion alone is rejected inside the transaction", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const genuine = await evaluatedRun(db, project.id, dataset.id);
    const future: ComputedQaRun = {
      ...genuine,
      datasetVersion: genuine.datasetVersion + 10,
    };
    const result = await saveQaRun(
      project.id,
      dataset.id,
      { run: future, name: "QA-FUTURE" },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join("; ")).toMatch(
        /exceeds the dataset's current version/,
      );
    }
    expect(await db.qaRuns.count()).toBe(0);
  });

  it("every catalogue check is present in a genuine run (sanity)", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const genuine = await evaluatedRun(db, project.id, dataset.id);
    expect(genuine.checkResults.map((r) => r.checkId)).toEqual([
      ...QA_CHECK_IDS,
    ]);
  });
});

describe("runQaQc atomic snapshot (P-07 M5)", () => {
  it("concurrent material change never yields a mixed-version verdict", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const bad = await makePoint(
      db,
      project.id,
      dataset.id,
      "BAD",
      {
        easting: 500_200,
        description: "noisy",
        accuracy: { sigmaE: 0.2, sigmaN: 0.01, sigmaH: 0.02 },
      },
      ADMIN_ID,
    );
    const versionBefore = await datasetVersion(db, project.id, dataset.id);
    // Race the evaluation against fixing the bad sigma (a
    // material change, +1 version). The snapshot must be one
    // side or the other: old version + accuracy error present,
    // or new version + error gone. Mixed = old version with the
    // error gone, or new version still judging the old sigma.
    const [evaluation, fix] = await Promise.all([
      runQaQc(project.id, dataset.id, DEFAULT_QA_PARAMETERS, db, ADMIN_ID),
      updatePoint(
        project.id,
        dataset.id,
        bad.id,
        {
          accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02 },
          changeNote: "fix BAD sigma",
        },
        db,
        ADMIN_ID,
      ),
    ]);
    expect(fix.ok).toBe(true);
    expect(evaluation.ok).toBe(true);
    if (!evaluation.ok) return;
    const run = evaluation.value;
    const hasAccuracyError = run.issues.some(
      (issue) => issue.checkId === "accuracy-verdict",
    );
    if (run.datasetVersion === versionBefore) {
      expect(hasAccuracyError).toBe(true);
      expect(run.verdict).toBe("fail");
    } else {
      expect(run.datasetVersion).toBe(versionBefore + 1);
      expect(hasAccuracyError).toBe(false);
    }
  });

  it("evaluation runs inside one read transaction over all its tables", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const original = db.transaction.bind(db);
    const seen: Array<{ mode: string; tables: string[] }> = [];
    const spy = vi
      .spyOn(db, "transaction")
      .mockImplementation((async (...args: unknown[]) => {
        const [mode, ...rest] = args as [string, ...unknown[]];
        // PS-12: the snapshot transaction passes its tables as
        // one array (Dexie variadic typing caps below 7 tables).
        const tableArgs = Array.isArray(rest[0])
          ? (rest[0] as unknown[])
          : rest.slice(0, -1);
        const tables = tableArgs.map(
          (table) => (table as { name: string }).name,
        );
        seen.push({ mode, tables });
        return (original as (...a: unknown[]) => Promise<unknown>)(...args);
      }) as typeof db.transaction);
    try {
      const result = await runQaQc(
        project.id,
        dataset.id,
        DEFAULT_QA_PARAMETERS,
        db,
        ADMIN_ID,
      );
      expect(result.ok).toBe(true);
    } finally {
      spy.mockRestore();
    }
    expect(seen).toHaveLength(1);
    expect(seen[0].mode).toBe("r");
    expect(seen[0].tables).toEqual(
      expect.arrayContaining([
        "datasets",
        "memberships",
        "points",
        "observations",
        "traverses",
        "levelingRuns",
      ]),
    );
  });
});

describe("runQaQc archived scope via indexes (P-07 m8)", () => {
  it("archived counts and archived point-id distinction stay exact", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const archived = await makePoint(
      db,
      project.id,
      dataset.id,
      "OLD",
      {
        easting: 500_300,
        description: "archived point",
        accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02 },
      },
      ADMIN_ID,
    );
    await makeObservation(
      db,
      project.id,
      dataset.id,
      "OLD",
      { pointId: archived.id },
      ADMIN_ID,
    );
    const archivedObs = await makeObservation(
      db,
      project.id,
      dataset.id,
      "A1",
      {},
      ADMIN_ID,
    );
    await db.observations.update(archivedObs.id, { status: "archived" });
    const arch = await archivePoint(
      project.id,
      dataset.id,
      archived.id,
      db,
      ADMIN_ID,
    );
    expect(arch.ok).toBe(true);

    const run = await evaluatedRun(db, project.id, dataset.id);
    expect(run.examined.archivedPoints).toBe(1);
    expect(run.examined.archivedObservations).toBe(1);
    expect(run.examined.points).toBe(2);
    // The active observation pointing at the archived point is
    // distinguished from a missing point — archived ids arrived
    // via the index primary keys, not full records.
    const consistency = run.issues.filter(
      (issue) => issue.checkId === "observation-consistency",
    );
    expect(consistency).toHaveLength(1);
    expect(consistency[0].measured.reasons).toContain(
      "point-id-references-archived-point",
    );
  });
});
