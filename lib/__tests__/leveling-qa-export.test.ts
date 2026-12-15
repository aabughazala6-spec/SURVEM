/**
 * Leveling QA + export tests — SURVEM-PS-12 P-05 (D-147/D-148).
 *
 * QA: `leveling-closure` appended at the catalogue end — no
 * runs is a declared skip, exceedance is an error judged
 * against the QA tolerance coefficients (distance and setup
 * forms), and every run is judged historically.
 *
 * AC-10: a stored pre-PS-12 QA run (9 checks, no leveling
 * parameters/examined count) stays readable, exportable and
 * syncable exactly as stored; shape validation applies only
 * to new runs being saved.
 *
 * Export: `leveling-runs` tabular CSV/TXT/XYZ, one row per
 * station, preview-bound generation, and byte-identical
 * output across languages (D-130).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generateExport } from "../export-runs";
import { DEFAULT_EXPORT_PARAMETERS } from "../export-types";
import type { LevelingRun } from "../leveling-types";
import { runQaChecks } from "../qa-checks";
import { validateComputedQaRun } from "../qa-run-validation";
import { formatQaParameters } from "../qa-result";
import {
  getQaRun,
  listQaRuns,
  runQaQc,
  saveQaRun,
  type ComputedQaRun,
} from "../qa-runs";
import {
  DEFAULT_QA_PARAMETERS,
  QA_CHECK_IDS,
  type QaDatasetSnapshot,
  type QaRun,
} from "../qa-types";
import { qaRunFromCloud, qaRunToCloud } from "../sync-convert-records";
import {
  createTestDb,
  destroyTestDb,
} from "./db-helpers";
import {
  fabricatedLevelingRun,
  savedLinkRun,
  seedLeveling,
} from "./leveling-runs-helpers";
import { ADMIN_ID } from "./permissions-helpers";
import type { SurvemDb } from "../db";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

function qaSnapshot(
  overrides: Partial<QaDatasetSnapshot> = {},
): QaDatasetSnapshot {
  return {
    datasetCrs: "EPSG:22992",
    points: [],
    observations: [],
    traverseRuns: [],
    levelingRuns: [],
    archivedPointIds: [],
    archivedCounts: { points: 0, observations: 0 },
    ...overrides,
  };
}

function levelingResult(evaluation: ReturnType<typeof runQaChecks>) {
  const result = evaluation.checkResults.find(
    (entry) => entry.checkId === "leveling-closure",
  );
  if (result === undefined) throw new Error("leveling-closure missing");
  return result;
}

describe("leveling-closure QA check (D-147)", () => {
  it("is appended at the catalogue end", () => {
    // PS-15 appended asbuilt-deviation after it (D-190), PS-16
    // surface-coverage, PS-17 volume-consistency (D-223); the
    // catalogue stays append-only, leveling-closure keeps its
    // position.
    expect(QA_CHECK_IDS[QA_CHECK_IDS.length - 5]).toBe("leveling-closure");
    expect(QA_CHECK_IDS[QA_CHECK_IDS.length - 4]).toBe("asbuilt-deviation");
    expect(QA_CHECK_IDS[QA_CHECK_IDS.length - 3]).toBe("surface-coverage");
    expect(QA_CHECK_IDS[QA_CHECK_IDS.length - 2]).toBe("volume-consistency");
    expect(QA_CHECK_IDS[QA_CHECK_IDS.length - 1]).toBe("field-handoff");
    expect(QA_CHECK_IDS).toHaveLength(14); // PS-18 D-242
  });

  it("no runs is a declared skip, never a claimed pass", () => {
    const evaluation = runQaChecks(qaSnapshot(), DEFAULT_QA_PARAMETERS);
    const result = levelingResult(evaluation);
    expect(result.status).toBe("skipped");
    expect(result.skipReason).toBe("no leveling runs to examine");
    expect(evaluation.examined.levelingRuns).toBe(0);
  });

  it("a run within the setup-form tolerance passes", () => {
    // 2 setups, no distances: limit 6mm√2 ≈ 0.00849 > 0.008.
    const evaluation = runQaChecks(
      qaSnapshot({ levelingRuns: [fabricatedLevelingRun("ds-1")] }),
      DEFAULT_QA_PARAMETERS,
    );
    expect(levelingResult(evaluation).status).toBe("pass");
    expect(evaluation.examined.levelingRuns).toBe(1);
  });

  it("exceedance is an error issue naming the run and both numbers", () => {
    const run = fabricatedLevelingRun("ds-1", {
      misclosureM: 0.02,
      exceedsTolerance: true,
    });
    const evaluation = runQaChecks(
      qaSnapshot({ levelingRuns: [run] }),
      DEFAULT_QA_PARAMETERS,
    );
    expect(levelingResult(evaluation).status).toBe("fail");
    expect(evaluation.verdict).toBe("fail");
    const issue = evaluation.issues.find(
      (entry) => entry.checkId === "leveling-closure",
    );
    expect(issue?.severity).toBe("error");
    expect(issue?.affected).toEqual([
      { kind: "levelingRun", id: run.id, code: run.name },
    ]);
    expect(issue?.measured.misclosureM).toBe(0.02);
    expect(issue?.measured.toleranceLimitM).toBeCloseTo(
      0.006 * Math.sqrt(2),
      12,
    );
    expect(issue?.measured.reasons).toEqual([
      "leveling-closure-exceeds-limit",
    ]);
  });

  it("judges every run historically, not just the latest", () => {
    const old = fabricatedLevelingRun("ds-1", {
      name: "LV-OLD",
      misclosureM: 0.05,
      status: "applied",
    });
    const fresh = fabricatedLevelingRun("ds-1", { name: "LV-NEW" });
    const evaluation = runQaChecks(
      qaSnapshot({ levelingRuns: [fresh, old] }),
      DEFAULT_QA_PARAMETERS,
    );
    expect(levelingResult(evaluation).issueCount).toBe(1);
    expect(
      evaluation.issues.find((i) => i.checkId === "leveling-closure")
        ?.affected[0]?.code,
    ).toBe("LV-OLD");
  });

  it("uses the distance coefficient when the run carries distances", () => {
    // 4 km total: limit 12mm√4 = 0.024 m; 0.02 passes by
    // distance form but would fail the setup form (0.00849).
    const run = fabricatedLevelingRun("ds-1", {
      misclosureM: 0.02,
      totalDistanceM: 4000,
      distributionMethod: "distance",
    });
    const evaluation = runQaChecks(
      qaSnapshot({ levelingRuns: [run] }),
      DEFAULT_QA_PARAMETERS,
    );
    expect(levelingResult(evaluation).status).toBe("pass");
  });

  it("the QA coefficients are parameters: tightening them flips the verdict", () => {
    const run = fabricatedLevelingRun("ds-1");
    const tightened = runQaChecks(qaSnapshot({ levelingRuns: [run] }), {
      ...DEFAULT_QA_PARAMETERS,
      levelingToleranceMmPerSqrtSetup: 3,
    });
    // Limit 3mm√2 ≈ 0.00424 < 0.008 misclosure.
    expect(levelingResult(tightened).status).toBe("fail");
    expect(tightened.parameters.levelingToleranceMmPerSqrtSetup).toBe(3);
  });

  it("out-of-bounds coefficients are named parameter errors", () => {
    expect(() =>
      runQaChecks(qaSnapshot(), {
        ...DEFAULT_QA_PARAMETERS,
        levelingToleranceMmPerSqrtKm: 0,
      }),
    ).toThrow(/levelingToleranceMmPerSqrtKm/);
  });

  it("runQaQc judges stored leveling runs end to end and saves", async () => {
    const { project, dataset } = await seedLeveling(db);
    await savedLinkRun(db, project.id, dataset.id);
    const evaluated = await runQaQc(
      project.id,
      dataset.id,
      DEFAULT_QA_PARAMETERS,
      db,
      ADMIN_ID,
    );
    if (!evaluated.ok) throw new Error(evaluated.errors.join("; "));
    expect(evaluated.value.checkResults).toHaveLength(14); // PS-18 D-242
    expect(evaluated.value.examined.levelingRuns).toBe(1);
    const result = evaluated.value.checkResults.find(
      (entry) => entry.checkId === "leveling-closure",
    );
    expect(result?.status).toBe("pass");
    const saved = await saveQaRun(
      project.id,
      dataset.id,
      { run: evaluated.value, name: "QA-LV" },
      db,
      ADMIN_ID,
    );
    if (!saved.ok) throw new Error(saved.errors.join("; "));
    expect(saved.value.run.parameters.levelingToleranceMmPerSqrtKm).toBe(12);
  });
});

/** A stored pre-PS-12 QA run: 9 checks, no leveling fields. */
function oldQaRun(datasetId: string): QaRun {
  const checkIds = QA_CHECK_IDS.slice(0, 9);
  const old = {
    id: crypto.randomUUID(),
    datasetId,
    name: "QA-OLD",
    datasetVersion: 1,
    crs: "EPSG:22992",
    units: { distance: "metres" },
    parameters: {
      enabledChecks: checkIds,
      proximityRadiusM: 0.05,
      zOutlierThreshold: 3.5,
      zOutlierMinSample: 8,
      accuracyHorizontalLimitM: 0.05,
      accuracyVerticalLimitM: 0.1,
      closureAngularArcsecPerSqrtN: 30,
      closureLinearRatio: 5000,
    },
    examined: {
      points: 2,
      observations: 0,
      traverseRuns: 0,
      archivedPoints: 0,
      archivedObservations: 0,
    },
    checkResults: checkIds.map((checkId) => ({
      checkId,
      status: "pass",
      issueCount: 0,
      storedIssueCount: 0,
    })),
    verdict: "pass",
    issueCounts: { error: 0, warning: 0, info: 0 },
    createdBy: ADMIN_ID,
    createdAt: 1000,
    computedAt: 1000,
  };
  return old as unknown as QaRun;
}

describe("old 9-check QA runs stay readable/exportable/syncable (AC-10)", () => {
  it("reads back through list/get and formats without undefined", async () => {
    const { project, dataset } = await seedLeveling(db);
    const old = oldQaRun(dataset.id);
    await db.qaRuns.add(old);
    const listed = await listQaRuns(project.id, dataset.id, {}, db, ADMIN_ID);
    if (!listed.ok) throw new Error(listed.errors.join("; "));
    expect(listed.value.map((run) => run.name)).toEqual(["QA-OLD"]);
    const fetched = await getQaRun(
      project.id,
      dataset.id,
      old.id,
      db,
      ADMIN_ID,
    );
    if (!fetched.ok) throw new Error(fetched.errors.join("; "));
    expect(fetched.value.checkResults).toHaveLength(9);
    const line = formatQaParameters(fetched.value.parameters);
    expect(line).not.toContain("undefined");
    expect(line).not.toContain("leveling tolerance");
  });

  it("exports as qa-runs with its 9 historical check rows", async () => {
    const { project, dataset } = await seedLeveling(db);
    await db.qaRuns.add(oldQaRun(dataset.id));
    const generated = await generateExport(
      project.id,
      dataset.id,
      { ...DEFAULT_EXPORT_PARAMETERS, format: "csv", kind: "qa-runs" },
      db,
      ADMIN_ID,
    );
    if (!generated.ok) throw new Error(generated.errors.join("; "));
    const text = new TextDecoder().decode(generated.value.bytes);
    expect(generated.value.record.recordCount).toBe(9);
    expect(text).toContain("QA-OLD");
    expect(text).not.toContain("leveling-closure");
  });

  it("round-trips through the sync converters unchanged", () => {
    const old = oldQaRun("ds-1");
    const restored = qaRunFromCloud(qaRunToCloud(old));
    expect(restored.checkResults).toHaveLength(9);
    expect(restored.parameters).toEqual(old.parameters);
    expect(restored.examined).toEqual(old.examined);
  });

  it("shape validation applies to new runs: an old-shaped computed run cannot save", () => {
    const old = oldQaRun("ds-1");
    const computed = {
      ...old,
      issues: [],
    } as unknown as ComputedQaRun;
    const errors = validateComputedQaRun(computed);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.join(" ")).toContain("checkResults has 9 entries");
  });
});

