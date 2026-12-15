/**
 * PS-15 independent-review (P-07) regression proofs: M2–M4
 * and minors m1/m2/m4/m5/m6. Each test names the finding it
 * pins. (M1 lazy panel + M3 panel cap live in
 * components/__tests__/stakeout-panel.test.tsx; m3 E2E in
 * e2e/stakeout-smoke.spec.ts.)
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { checkAsbuiltDeviation } from "../qa-checks-stakeout";
import { runQaQc } from "../qa-runs";
import { DEFAULT_QA_PARAMETERS } from "../qa-types";
import { buildStakeoutReportModel } from "../report-stakeout";
import type { ReportSnapshot } from "../report-types";
import { computeStakeout } from "../stakeout-engine";
import type { StakeoutEngineInput } from "../stakeout-engine";
import {
  listStakeoutRuns,
  readLatestStakeoutRun,
  saveStakeoutRun,
} from "../stakeout-runs";
import {
  STAKEOUT_DEFAULT_TOLERANCES,
  STAKEOUT_MAX_UNMATCHED_CODES,
  type StakeoutRun,
} from "../stakeout-types";
import { validateStakeoutRunShape } from "../stakeout-validate";
import {
  stakeoutRunFromCloud,
  stakeoutRunToCloud,
} from "../sync-convert-stakeout";
import type { SurveyPoint } from "../types";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  TEST_CRS,
  makeDatasetAs,
  makeProjectAs,
} from "./permissions-helpers";
import { ADMIN } from "./sync-engine-helpers";

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

const NOW = Date.now();

function validRun(patch: Partial<StakeoutRun> = {}): StakeoutRun {
  return {
    id: "run-1",
    projectId: "project-1",
    datasetId: "asbuilt-1",
    datasetVersion: 2,
    designDatasetId: "design-1",
    designDatasetVersion: 3,
    crs: "EPSG:22992",
    tolerances: { ...STAKEOUT_DEFAULT_TOLERANCES },
    designApproval: {
      status: "unapproved",
      recordId: null,
      approvedBy: null,
      approvedAt: null,
      datasetVersion: null,
      qaVerdict: null,
      selfApproval: false,
      previousVersionApproval: false,
      previousVersion: null,
    },
    results: [
      {
        code: "A1",
        asBuiltCode: "a1",
        deltaE: 0.01,
        deltaN: 0,
        horizontalM: 0.01,
        deltaH: 0.005,
        deltaHUnavailableReason: null,
        heightKind: "orthometric",
        verdict: "within",
        horizontalOnly: false,
      },
    ],
    unmatchedDesignCodes: ["D1"],
    unmatchedAsBuiltCodes: ["B1"],
    summary: {
      designActiveCount: 2,
      asBuiltActiveCount: 2,
      matchedCount: 1,
      unmatchedDesignCount: 1,
      unmatchedAsBuiltCount: 1,
      archivedDesignCount: 0,
      archivedAsBuiltCount: 0,
      withinCount: 1,
      outsideCount: 0,
      horizontalOnlyCount: 0,
      maxHorizontalM: 0.01,
      maxAbsDeltaH: 0.005,
      verdict: "within",
    },
    createdBy: ADMIN,
    createdAt: NOW,
    ...patch,
  };
}

describe("M2 shape validation completeness", () => {
  it("valid run passes; designApproval null is a named problem, never a throw", () => {
    expect(validateStakeoutRunShape(validRun())).toEqual([]);
    const poison = validRun({
      designApproval: null as unknown as StakeoutRun["designApproval"],
    });
    expect(() => validateStakeoutRunShape(poison)).not.toThrow();
    expect(validateStakeoutRunShape(poison).join(" ")).toContain(
      "designApproval",
    );
    // QA turns it into an error issue instead of crashing.
    const outcome = checkAsbuiltDeviation({
      datasetCrs: "EPSG:22992",
      datasetType: "as-built",
      datasetVersion: 2,
      latestStakeoutRun: poison,
      points: [],
      observations: [],
      traverseRuns: [],
      levelingRuns: [],
      archivedPointIds: [],
      archivedCounts: { points: 0, observations: 0 },
    });
    expect(outcome.status).toBe("fail");
    expect(outcome.issues[0]?.measured["reasons"]).toEqual([
      "stakeout-run-data-invalid",
    ]);
    // Report builder refuses by name instead of crashing.
    const snapshot: ReportSnapshot = {
      projectName: "P",
      datasetName: "AB",
      datasetType: "as-built",
      datasetStatus: "active",
      datasetVersion: 2,
      crs: "EPSG:22992",
      points: [],
      qaRun: null,
      qaIssues: [],
      traverseRun: null,
      levelingRun: null,
      stakeoutRun: poison,
    };
    expect(() =>
      buildStakeoutReportModel(
        snapshot,
        {
          reportType: "stakeout",
          sourceRecordId: poison.id,
          language: "en",
          includeArchived: false,
          orientation: "portrait",
        },
        poison,
      ),
    ).toThrow(/internally inconsistent/);
  });

  it("createdAt bounds, duplicate/overlapping unmatched, matched∩unmatched, ordering", () => {
    const problems = (run: StakeoutRun) =>
      validateStakeoutRunShape(run).join(" ");
    expect(problems(validRun({ createdAt: Date.UTC(2010, 0, 1) })))
      .toContain("createdAt");
    expect(problems(validRun({ createdAt: NOW + 72 * 3600_000 })))
      .toContain("createdAt");
    expect(
      problems(
        validRun({
          unmatchedDesignCodes: ["D1", " d1 "],
          summary: {
            ...validRun().summary,
            designActiveCount: 3,
            unmatchedDesignCount: 2,
          },
        }),
      ),
    ).toContain("duplicates unmatched");
    expect(
      problems(validRun({ unmatchedAsBuiltCodes: ["d1"] })),
    ).toContain("unmatched on both sides");
    expect(
      problems(validRun({ unmatchedDesignCodes: ["a1"] })),
    ).toContain("both matched and unmatched");
    expect(
      problems(
        validRun({
          unmatchedDesignCodes: ["D2", "D1"],
          summary: {
            ...validRun().summary,
            designActiveCount: 3,
            unmatchedDesignCount: 2,
          },
        }),
      ),
    ).toContain("sorted order");
    // Results out of stored order (smaller deviation first).
    const two = validRun();
    two.results = [
      { ...two.results[0]!, code: "A2", asBuiltCode: "A2" },
      {
        ...two.results[0]!,
        deltaE: 0.09,
        horizontalM: 0.09,
        verdict: "outside",
      },
    ];
    two.summary = {
      ...two.summary,
      designActiveCount: 3,
      asBuiltActiveCount: 3,
      matchedCount: 2,
      withinCount: 1,
      outsideCount: 1,
      maxHorizontalM: 0.09,
      verdict: "outside",
    };
    expect(problems(two)).toContain("stored results order");
    // Null result entry is a problem, not a throw.
    const nullResult = validRun({
      results: [null as unknown as StakeoutRun["results"][number]],
    });
    expect(() => validateStakeoutRunShape(nullResult)).not.toThrow();
    expect(problems(nullResult)).toContain("must be an object");
  });

  it("m1 converter rejects absurd crs/version/project locally", () => {
    const cloud = stakeoutRunToCloud(validRun());
    expect(stakeoutRunFromCloud(cloud)).toEqual(validRun());
    expect(() =>
      stakeoutRunFromCloud({ ...cloud, crs: "enum:evil" }),
    ).toThrow(/catalog CRS/);
    expect(() =>
      stakeoutRunFromCloud({ ...cloud, dataset_version: 999_999_999 }),
    ).toThrow(/datasetVersion/);
    expect(() =>
      stakeoutRunFromCloud({ ...cloud, project_id: "has space" }),
    ).toThrow(/projectId/);
    expect(() =>
      stakeoutRunFromCloud({
        ...cloud,
        unmatched_design_codes: ["D1", "D1"],
        summary: {
          ...(cloud["summary"] as Record<string, unknown>),
          designActiveCount: 3,
          unmatchedDesignCount: 2,
        },
      }),
    ).toThrow(/duplicates unmatched/);
  });

  it("m1 report runCrs is freeText-escaped", () => {
    const run = validRun({ crs: "EPSG:22992" });
    const snapshot: ReportSnapshot = {
      projectName: "P",
      datasetName: "AB",
      datasetType: "as-built",
      datasetStatus: "active",
      datasetVersion: 2,
      crs: run.crs,
      points: [],
      qaRun: null,
      qaIssues: [],
      traverseRun: null,
      levelingRun: null,
      stakeoutRun: run,
    };
    const model = buildStakeoutReportModel(
      snapshot,
      {
        reportType: "stakeout",
        sourceRecordId: run.id,
        language: "en",
        includeArchived: false,
        orientation: "portrait",
      },
      run,
    );
    expect(
      model.summary.find((entry) => entry.label === "runCrs")?.value,
    ).toBe("EPSG:22992");
  });
});

// --- engine fixtures -------------------------------------------------------

function point(
  datasetId: string,
  code: string,
  overrides: Partial<SurveyPoint> = {},
): SurveyPoint {
  return {
    id: `${datasetId}-${code}`,
    datasetId,
    code,
    easting: 500_000,
    northing: 1_000_000,
    elevation: 100,
    heightKind: "orthometric",
    crs: "EPSG:22992",
    origin: "manual",
    status: "active",
    createdBy: ADMIN,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function engineInput(
  overrides: Partial<StakeoutEngineInput> = {},
): StakeoutEngineInput {
  return {
    design: {
      id: "design", projectId: "p1", type: "design",
      status: "active", version: 1, crsId: "EPSG:22992",
    },
    asBuilt: {
      id: "asbuilt", projectId: "p1", type: "as-built",
      status: "active", version: 1, crsId: "EPSG:22992",
    },
    designPoints: [point("design", "A1")],
    asBuiltPoints: [point("asbuilt", "A1")],
    tolerances: STAKEOUT_DEFAULT_TOLERANCES,
    projectArchived: false,
    ...overrides,
  };
}

describe("M3 unmatched cap in the engine", () => {
  it("refuses >200k unmatched on either side by name", () => {
    const many = Array.from(
      { length: STAKEOUT_MAX_UNMATCHED_CODES + 1 },
      (_, i) => point("design", `D${i}`),
    );
    const designSide = computeStakeout(
      engineInput({ designPoints: many, asBuiltPoints: [] }),
    );
    expect(designSide.ok).toBe(false);
    if (!designSide.ok) {
      expect(designSide.refusal.code).toBe("stakeout-cap-exceeded");
      expect(designSide.refusal.message).toContain("unmatched design");
    }
    const asBuiltSide = computeStakeout(
      engineInput({
        designPoints: [],
        asBuiltPoints: many.map((p) => ({ ...p, datasetId: "asbuilt" })),
      }),
    );
    expect(asBuiltSide.ok).toBe(false);
    if (!asBuiltSide.ok) {
      expect(asBuiltSide.refusal.message).toContain(
        "unmatched as-built",
      );
    }
  });
});

describe("m2 engine input refusals", () => {
  it("NaN/Infinity/overflow/blank code/heightKind null refuse by name", () => {
    const cases: Array<Partial<SurveyPoint>> = [
      { easting: Number.NaN },
      { northing: Number.POSITIVE_INFINITY },
      { elevation: Number.NaN },
      { code: "   " },
      {
        heightKind: null as unknown as SurveyPoint["heightKind"],
      },
    ];
    for (const patch of cases) {
      const result = computeStakeout(
        engineInput({
          asBuiltPoints: [point("asbuilt", "A1", patch)],
        }),
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.refusal.code).toBe("stakeout-input-invalid");
      }
    }
    // Overflow: finite inputs, infinite delta.
    const overflow = computeStakeout(
      engineInput({
        designPoints: [point("design", "A1", { easting: -1e308 })],
        asBuiltPoints: [point("asbuilt", "A1", { easting: 1e308 })],
      }),
    );
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) {
      expect(overflow.refusal.code).toBe("stakeout-input-invalid");
      expect(overflow.refusal.message).toContain("overflow");
    }
  });
});

// --- seeded project --------------------------------------------------------

interface Seeded {
  projectId: string;
  designId: string;
  asBuiltId: string;
  run: StakeoutRun;
}

async function seedWithRun(): Promise<Seeded> {
  const project = await makeProjectAs(db, ADMIN);
  const design = await makeDatasetAs(
    db, project.id, ADMIN, "Design", "design", TEST_CRS,
  );
  const asBuilt = await makeDatasetAs(
    db, project.id, ADMIN, "AsBuilt", "as-built", TEST_CRS,
  );
  await makePoint(db, project.id, design.id, "A1", {}, ADMIN);
  await makePoint(
    db, project.id, asBuilt.id, "A1",
    { easting: 500_000.09 }, ADMIN,
  );
  const saved = await saveStakeoutRun(
    project.id, design.id, asBuilt.id,
    STAKEOUT_DEFAULT_TOLERANCES, db, ADMIN,
  );
  if (!saved.ok) throw new Error(saved.errors.join("; "));
  return {
    projectId: project.id,
    designId: design.id,
    asBuiltId: asBuilt.id,
    run: saved.value,
  };
}

describe("M4 summary projection + cursor latest", () => {
  it("list returns summaries without results; latest skips future poison and breaks ties by id", async () => {
    const { projectId, asBuiltId, run } = await seedWithRun();
    const history = await listStakeoutRuns(
      projectId, asBuiltId, {}, db, ADMIN,
    );
    expect(history.ok).toBe(true);
    if (!history.ok) return;
    expect(history.value).toHaveLength(1);
    expect("results" in (history.value[0]?.run ?? {})).toBe(false);
    expect(
      "unmatchedDesignCodes" in (history.value[0]?.run ?? {}),
    ).toBe(false);
    expect(history.value[0]?.run.summary.matchedCount).toBe(1);

    // Future-poison + same-stamp tie rows around the real run.
    await db.stakeoutRuns.bulkAdd([
      {
        ...run,
        id: "zzzz-future-poison",
        createdAt: NOW + 365 * 24 * 3600_000,
      },
      { ...run, id: "aaaa-tie", createdAt: run.createdAt },
      { ...run, id: "zzzz-tie", createdAt: run.createdAt },
      { ...run, id: "old", createdAt: run.createdAt - 1000 },
    ]);
    const latest = await readLatestStakeoutRun(db, asBuiltId);
    expect(latest?.id).toBe("zzzz-tie");
  });
});

describe("m5 QA design-version stale note", () => {
  it("design version move is declared in the QA check notes", async () => {
    const { projectId, designId, asBuiltId } = await seedWithRun();
    await db.datasets.update(designId, { version: 99 });
    const evaluated = await runQaQc(
      projectId, asBuiltId, DEFAULT_QA_PARAMETERS, db, ADMIN,
    );
    expect(evaluated.ok).toBe(true);
    if (!evaluated.ok) return;
    const check = evaluated.value.checkResults.find(
      (entry) => entry.checkId === "asbuilt-deviation",
    );
    expect(check?.notes?.join(" ")).toContain(
      "stakeout-run-design-stale",
    );
  });
});

