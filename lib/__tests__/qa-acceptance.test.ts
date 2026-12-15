/**
 * QA/QC acceptance tests — SURVEM-PS-06 P-06 (§8 AC-01–AC-10).
 *
 * Coverage map first, then fill: AC-01–AC-08 and most §8 failure
 * cases were already proven by the P-02–P-05 suites (851 tests).
 * The full map lives in docs/ACCEPTANCE-PS-06.md; this file holds
 * only the gaps P-06 found:
 *
 * - AC-03 same-project isolation: dataset B in the SAME project
 *   carries a duplicate pair, a bad-sigma point, an exceeding
 *   traverse run and an orphan observation under the same codes
 *   as A; evaluating, saving and resolving in A must never read
 *   or write B (the P-03/P-05 suites proved cross-project and
 *   foreign-id invisibility, not same-project data isolation).
 * - Correction/recheck + staleness (§3.2, AC-04, D-61): a
 *   duplicate pair is evaluated, saved and acknowledged, the
 *   data is then corrected through `updatePoint` (a material
 *   change, exactly +1 version), and re-evaluation on the new
 *   version no longer produces the issue — while the old run
 *   stays listed on its old version with its resolution intact.
 * - §8 huge proximity cluster: 600 points at one location are
 *   ONE cluster issue with exact `memberCount` and the affected
 *   list capped at 50 (§4.3) — the storage-cap test in P-03
 *   proved 500/check on accuracy issues, not the cluster shape.
 * - D-63 geographic CRS at data-layer scale: a full `runQaQc`
 *   on EPSG:4326 reports duplicate-proximity `skipped` with its
 *   declared reason and does not fail the verdict on degrees
 *   (P-02 proved the pure check; the composed run is P-06).
 * - AC-05 resolve in an archived PROJECT (P-03 proved resolve
 *   in an archived dataset and save in an archived project):
 *   exact FR-03 freeze error, status unmoved, evaluation still
 *   works.
 * - AC-02 repeated data-layer evaluation: two `runQaQc` calls
 *   on unchanged data give identical check results, issues and
 *   verdict (P-02 proved input-order determinism in the pure
 *   layer; P-03 proved recompute from the saved context).
 *
 * Cancellation during save-name entry (§8) is proven at panel
 * level in components/__tests__/qa-acceptance-panel.test.tsx
 * (the QA save form has no Cancel button, so the proof is:
 * typing a name and abandoning it writes nothing, then saving
 * the same evaluation still works).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { makeObservation, makePoint } from "./db-helpers";
import { createTestDb, destroyTestDb, TEST_CRS } from "./db-helpers";
import { updatePoint } from "../points";
import { archiveProject } from "../projects";
import { DEFAULT_QA_PARAMETERS } from "../qa-types";
import {
  listQaRuns,
  resolveQaIssue,
  runQaQc,
} from "../qa-runs";
import type { SurveyPoint } from "../types";
import { ADMIN_ID, makeDatasetAs } from "./permissions-helpers";
import {
  ARCHIVED_PROJECT,
  datasetVersion,
  evaluatedRun,
  fabricatedTraverseRun,
  savedRun,
  seedQaDataset,
  seedWithIssue,
} from "./qa-runs-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

const CLEAN = {
  description: "control point",
  accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02, fix: "fixed" },
};

describe("AC-03 — same-project dataset isolation", () => {
  it("dirty dataset B is never read or written by evaluate/save/resolve in A", async () => {
    const { project, dataset: datasetA } = await seedQaDataset(db);
    // A carries exactly one finding of its own (bad sigma), so
    // save + resolve have something real to write in A.
    await makePoint(db, project.id, datasetA.id, "BAD-A", {
      ...CLEAN,
      easting: 500_200,
      accuracy: { sigmaE: 0.2, sigmaN: 0.01, sigmaH: 0.02 },
    }, ADMIN_ID);
    // B, same project, same codes, dirty in four ways A is not:
    // a duplicate pair at A1's coordinates, a bad-sigma point,
    // an exceeding traverse run, an orphan observation.
    const datasetB = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    await makePoint(db, project.id, datasetB.id, "A1", CLEAN, ADMIN_ID);
    await makePoint(db, project.id, datasetB.id, "A1-DUP", CLEAN, ADMIN_ID);
    await makePoint(db, project.id, datasetB.id, "BAD-B", {
      ...CLEAN,
      easting: 500_300,
      accuracy: { sigmaE: 0.2, sigmaN: 0.01, sigmaH: 0.02 },
    }, ADMIN_ID);
    await db.traverses.add(
      fabricatedTraverseRun(datasetB.id, {
        name: "TR-BAD",
        angularMisclosure: 1, // 3,600″ against a 60″ limit
        linearMisclosure: 1,
        relativePrecision: 100, // against 1:5,000
      }),
    );
    await makeObservation(db, project.id, datasetB.id, "GHOST", {}, ADMIN_ID);

    const versionB = await datasetVersion(db, project.id, datasetB.id);
    const pointsB = await db.points
      .where("datasetId")
      .equals(datasetB.id)
      .count();

    // Evaluate A: only A's three points, only A's one issue.
    const evaluatedA = await evaluatedRun(db, project.id, datasetA.id);
    expect(evaluatedA.verdict).toBe("fail");
    expect(evaluatedA.examined).toEqual({
      points: 3,
      observations: 0,
      traverseRuns: 0,
      levelingRuns: 0,
      stakeoutRuns: 0, surfaces: 0, volumes: 0, fieldTasks: 0,
            archivedPoints: 0,
      archivedObservations: 0,
    });
    expect(evaluatedA.issues).toHaveLength(1);
    expect(evaluatedA.issues[0].checkId).toBe("accuracy-verdict");
    expect(evaluatedA.issues[0].affected[0].code).toBe("BAD-A");

    // Save + resolve in A.
    const { run, issues } = await savedRun(db, project.id, datasetA.id);
    expect(run.datasetId).toBe(datasetA.id);
    const resolved = await resolveQaIssue(
      project.id,
      datasetA.id,
      { issueId: issues[0].id, status: "resolved", note: "A only" },
      db,
      ADMIN_ID,
    );
    expect(resolved.ok).toBe(true);

    // B untouched: no runs, no issues, same version, same points.
    expect(
      await db.qaRuns.where("datasetId").equals(datasetB.id).count(),
    ).toBe(0);
    expect(
      await db.qaIssues.where("datasetId").equals(datasetB.id).count(),
    ).toBe(0);
    expect(await datasetVersion(db, project.id, datasetB.id)).toBe(versionB);
    expect(
      await db.points.where("datasetId").equals(datasetB.id).count(),
    ).toBe(pointsB);
    const runsB = await listQaRuns(project.id, datasetB.id, {}, db, ADMIN_ID);
    expect(runsB.ok && runsB.value).toEqual([]);

    // Sanity: B's own evaluation sees all four of its findings —
    // the isolation above is scoping, not blindness.
    const evaluatedB = await evaluatedRun(db, project.id, datasetB.id);
    expect(evaluatedB.verdict).toBe("fail");
    expect(evaluatedB.examined.points).toBe(3);
    expect(evaluatedB.examined.observations).toBe(1);
    expect(evaluatedB.examined.traverseRuns).toBe(1);
    const checkIds = new Set(evaluatedB.issues.map((i) => i.checkId));
    expect(checkIds).toContain("duplicate-proximity");
    expect(checkIds).toContain("accuracy-verdict");
    expect(checkIds).toContain("traverse-closure");
    expect(checkIds).toContain("observation-consistency");
  });
});

describe("correction/recheck + staleness (§3.2, AC-04, D-61)", () => {
  it("fixing the data makes the issue vanish on the new version; the old run stays as history", async () => {
    const { project, dataset } = await seedQaDataset(db);
    // A duplicate of A1 at the same coordinates (different code —
    // creatable in PS-02, judged here, D-11).
    const dup = await makePoint(db, project.id, dataset.id, "A1-DUP", CLEAN, ADMIN_ID);
    const versionBefore = await datasetVersion(db, project.id, dataset.id);

    const { run, issues } = await savedRun(db, project.id, dataset.id);
    expect(run.verdict).toBe("pass-with-warnings");
    expect(run.datasetVersion).toBe(versionBefore);
    expect(issues).toHaveLength(1);
    expect(issues[0].checkId).toBe("duplicate-proximity");
    // Save bumped nothing (D-61).
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );

    const acknowledged = await resolveQaIssue(
      project.id,
      dataset.id,
      {
        issueId: issues[0].id,
        status: "acknowledged",
        note: "will move the duplicate",
      },
      db,
      ADMIN_ID,
    );
    expect(acknowledged.ok).toBe(true);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );

    // Correct the data in the data tools (FR-12: QA never edits):
    // move the duplicate 50 m east — a material change, +1.
    const moved = await updatePoint(
      project.id,
      dataset.id,
      dup.id,
      { easting: 500_050, changeNote: "moved duplicate A1-DUP" },
      db,
      ADMIN_ID,
    );
    expect(moved.ok).toBe(true);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore + 1,
    );

    // Re-evaluate: new version, proximity passes, verdict pass.
    const rechecked = await evaluatedRun(db, project.id, dataset.id);
    expect(rechecked.datasetVersion).toBe(versionBefore + 1);
    expect(rechecked.verdict).toBe("pass");
    expect(rechecked.issues).toEqual([]);
    const proximity = rechecked.checkResults.find(
      (r) => r.checkId === "duplicate-proximity",
    );
    expect(proximity?.status).toBe("pass");

    // The old run is still listed on its old version, resolution
    // intact — history, not rewritten (D-59/D-61).
    const listed = await listQaRuns(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value).toHaveLength(1);
    expect(listed.value[0].id).toBe(run.id);
    expect(listed.value[0].datasetVersion).toBe(versionBefore);
    const storedIssue = await db.qaIssues.get(issues[0].id);
    expect(storedIssue?.status).toBe("acknowledged");
    expect(storedIssue?.resolutionNote).toBe("will move the duplicate");
  });
});

describe("§8 failure cases — huge cluster, geographic CRS, archived project", () => {
  it("600 points at one location are one cluster issue, memberCount exact, affected capped at 50", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const stamp = 1_700_000_000_000;
    const crowd: SurveyPoint[] = Array.from({ length: 600 }, (_, i) => ({
      id: crypto.randomUUID(),
      datasetId: dataset.id,
      code: `C-${String(i).padStart(3, "0")}`,
      easting: 500_500,
      northing: 1_000_500,
      elevation: 100,
      heightKind: "orthometric",
      crs: "EPSG:22992",
      description: "crowd",
      accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02 },
      origin: "manual",
      status: "active",
      createdBy: ADMIN_ID,
      createdAt: stamp,
      updatedAt: stamp,
    }));
    await db.points.bulkAdd(crowd);

    const { run, issues } = await savedRun(db, project.id, dataset.id);
    expect(run.verdict).toBe("pass-with-warnings");
    expect(run.examined.points).toBe(602);
    // One issue for the whole cluster — not 600, not pairwise.
    expect(issues).toHaveLength(1);
    expect(issues[0].checkId).toBe("duplicate-proximity");
    expect(issues[0].severity).toBe("warning");
    expect(issues[0].measured.memberCount).toBe(600);
    expect(issues[0].measured.nearestDistanceM).toBe(0);
    expect(issues[0].affected).toHaveLength(50);
    const proximity = run.checkResults.find(
      (r) => r.checkId === "duplicate-proximity",
    );
    expect(proximity?.issueCount).toBe(1);
    expect(proximity?.storedIssueCount).toBe(1);
    expect(run.issueCounts).toEqual({ error: 0, warning: 1, info: 0 });
  });

  it("geographic CRS: proximity skipped with declared reason, verdict not failed on degrees (D-63)", async () => {
    const { project } = await seedQaDataset(db);
    const geo = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Geo dataset",
      "field",
      { id: "EPSG:4326", name: "WGS84", family: "wgs84-geographic" },
    );
    // Two points at identical degrees — proximity would flag
    // them in metres; on degrees the check must skip, declared.
    const stamp = 1_700_000_000_000;
    const pair: SurveyPoint[] = ["G1", "G2"].map((code) => ({
      id: crypto.randomUUID(),
      datasetId: geo.id,
      code,
      easting: 31.25,
      northing: 30.05,
      elevation: 100,
      heightKind: "orthometric",
      crs: "EPSG:4326",
      description: "geo point",
      accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02 },
      origin: "manual",
      status: "active",
      createdBy: ADMIN_ID,
      createdAt: stamp,
      updatedAt: stamp,
    }));
    await db.points.bulkAdd(pair);

    const evaluated = await evaluatedRun(db, project.id, geo.id);
    expect(evaluated.crs).toBe("EPSG:4326");
    const proximity = evaluated.checkResults.find(
      (r) => r.checkId === "duplicate-proximity",
    );
    expect(proximity?.status).toBe("skipped");
    expect(proximity?.skipReason).toContain("geographic CRS");
    // No false fail, no silent pass: the skip is in the summary
    // and the verdict reflects only the checks that ran.
    expect(evaluated.verdict).toBe("pass");
    expect(
      evaluated.issues.some((i) => i.checkId === "duplicate-proximity"),
    ).toBe(false);
  });

  it("resolve in an archived project is frozen with the exact FR-03 error; evaluation still works (AC-05)", async () => {
    const { project, dataset, issue } = await seedWithIssue(db);
    const archived = await archiveProject(project.id, db, ADMIN_ID);
    expect(archived.ok).toBe(true);

    const resolved = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "resolved", note: "too late" },
      db,
      ADMIN_ID,
    );
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) expect(resolved.errors).toEqual([ARCHIVED_PROJECT]);
    const stored = await db.qaIssues.get(issue.id);
    expect(stored?.status).toBe("open");
    expect(stored?.resolvedBy).toBeUndefined();

    // Freeze gates writes, not reads (invariant 4).
    const evaluated = await runQaQc(
      project.id,
      dataset.id,
      DEFAULT_QA_PARAMETERS,
      db,
      ADMIN_ID,
    );
    expect(evaluated.ok).toBe(true);
  });
});

describe("AC-02 — repeated data-layer evaluation is identical", () => {
  it("two runQaQc calls on unchanged data give identical results", async () => {
    const { project, dataset } = await seedQaDataset(db);
    await makePoint(db, project.id, dataset.id, "A1-DUP", CLEAN, ADMIN_ID);
    await makePoint(db, project.id, dataset.id, "BAD", {
      ...CLEAN,
      easting: 500_200,
      accuracy: { sigmaE: 0.2, sigmaN: 0.01, sigmaH: 0.02 },
    }, ADMIN_ID);

    const first = await evaluatedRun(db, project.id, dataset.id);
    const second = await evaluatedRun(db, project.id, dataset.id);
    // computedAt is the only field allowed to differ (§4.1).
    const strip = (run: typeof first) => ({ ...run, computedAt: 0 });
    expect(JSON.stringify(strip(second))).toBe(
      JSON.stringify(strip(first)),
    );
    expect(first.verdict).toBe("fail");
    expect(first.issues.map((i) => i.checkId)).toEqual([
      "duplicate-proximity",
      "accuracy-verdict",
    ]);
  });
});
