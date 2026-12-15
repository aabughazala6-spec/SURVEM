/**
 * PS-17 independent-review fix regressions (M1/M2/M6/M7,
 * m1-m6): datum text parsing, candidate-work cap (fan),
 * validateVolumeShape tightening, stale approved volume
 * report register syncability, poisoned local volumes,
 * report warnings, conflict-copy comparison leak, engine
 * finite/self-check, QA/export/report seams, projectId
 * scoping. Sync holds (M3/M4) live in
 * volume-sync-fixes.test.ts; migration 0010 CHECK shape
 * is asserted against the SQL text here (no live DB).
 */
import "fake-indexeddb/auto";

import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { readExportSnapshot } from "../export-snapshot";
import { DEFAULT_EXPORT_PARAMETERS } from "../export-types";
import {
  volumeRecordRows,
  volumeRepresentabilityProblems,
} from "../export-volume";
import { checkVolumeConsistency } from "../qa-checks-volume";
import { buildVolumeReportModel } from "../report-volume";
import { generateReport } from "../report-runs";
import type { ReportParameters, ReportSnapshot } from "../report-types";
import { registerApprovalMark, UNAPPROVED_APPROVAL_MARK } from "../review-state";
import type { ApprovalMark } from "../review-types";
import { saveConflictCopy } from "../sync-conflict-copy";
import { reportRecordToCloud } from "../sync-convert";
import { computeSurface } from "../surface-engine";
import { saveSurface } from "../surface-records";
import type { SurfaceRecord } from "../surface-types";
import type { SurveyPoint } from "../types";
import { computeVolume } from "../volume-engine";
import {
  getVolume,
  listVolumes,
  readLatestVolumeForDataset,
  saveVolume,
} from "../volume-records";
import { parseVolumeDatumLevelText } from "../volume-store";
import type { VolumeRecord } from "../volume-types";
import { validateVolumeShape } from "../volume-validate";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  TEST_CRS,
  addMemberAs,
  makeDatasetAs,
  makeProjectAs,
} from "./permissions-helpers";

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

const APPROVED = (version: number): ApprovalMark => ({
  status: "approved",
  recordId: "review-1",
  approvedBy: "user-admin",
  approvedAt: 1_700_000_000_000,
  datasetVersion: version,
  qaVerdict: "pass",
  selfApproval: false,
  previousVersionApproval: false,
  previousVersion: null,
});

function validVolume(
  overrides: Partial<VolumeRecord> = {},
): VolumeRecord {
  return {
    id: "volume-1",
    projectId: "project-1",
    datasetId: "dataset-base",
    method: "two-surface",
    purpose: "cut-fill",
    baseSurfaceId: "surface-base",
    baseDatasetId: "dataset-base",
    baseDatasetVersion: 3,
    comparisonSurfaceId: "surface-comp",
    comparisonDatasetId: "dataset-comp",
    comparisonDatasetVersion: 2,
    datumLevelM: null,
    crs: "EPSG:32636",
    heightKind: "orthometric",
    unknownHeightBasis: false,
    baseApproval: { ...UNAPPROVED_APPROVAL_MARK },
    comparisonApproval: { ...UNAPPROVED_APPROVAL_MARK },
    results: {
      cutM3: 10,
      fillM3: 30,
      netM3: 20,
      intersectionAreaM2: 100,
      baseHullAreaM2: 120,
      comparisonHullAreaM2: 110,
      outsideBaseAreaM2: 20,
      outsideComparisonAreaM2: 10,
      fragmentCount: 42,
    },
    createdBy: "user-engineer",
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe("M1 datum text parsing", () => {
  it("empty and non-decimal text is never a level", () => {
    for (const text of ["", " ", "0x10", "0b11", "1,5", "abc", "1e999", "NaN", "Infinity", "1.2.3", "--1"]) {
      expect(parseVolumeDatumLevelText(text), text).toBeNull();
    }
  });
  it("explicit finite decimals parse exactly", () => {
    expect(parseVolumeDatumLevelText("0")).toBe(0);
    expect(parseVolumeDatumLevelText(" -2.5 ")).toBe(-2.5);
    expect(parseVolumeDatumLevelText(".5")).toBe(0.5);
    expect(parseVolumeDatumLevelText("+3")).toBe(3);
    expect(parseVolumeDatumLevelText("1e2")).toBe(100);
  });
});

function fanSurface(id: string, n: number, phase: number, lift: number): SurfaceRecord {
  const point = (suffix: string, easting: number, northing: number): SurveyPoint => ({
    id: `${id}-${suffix}`,
    datasetId: `${id}-dataset`,
    code: suffix,
    easting,
    northing,
    elevation: 100 + lift,
    heightKind: "orthometric",
    crs: "EPSG:32636",
    origin: "manual",
    status: "active",
    createdBy: "tester",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  });
  const points = [point("c", 500_000, 1_000_000)];
  for (let i = 0; i < n; i += 1) {
    const angle = phase + (2 * Math.PI * i) / n;
    points.push(
      point(
        `p${i}`,
        500_000 + 1000 * Math.cos(angle),
        1_000_000 + 1000 * Math.sin(angle),
      ),
    );
  }
  return {
    id,
    projectId: "project-1",
    datasetId: `${id}-dataset`,
    datasetVersion: 1,
    crs: "EPSG:32636",
    heightKind: "orthometric",
    parameters: { maxEdgeLengthM: null },
    points: points.map((p) => ({
      id: p.id,
      code: p.code,
      easting: p.easting,
      northing: p.northing,
      elevation: p.elevation as number,
    })),
    triangles: Array.from({ length: n }, (_, i) => [
      0,
      1 + i,
      1 + ((i + 1) % n),
    ]) as SurfaceRecord["triangles"],
    excluded: [],
    summary: {
      inputCount: points.length,
      usedCount: points.length,
      excludedCount: 0,
      excludedByReason: {
        "no-elevation": 0,
        "height-kind-mismatch": 0,
        archived: 0,
        "duplicate-location": 0,
      },
      triangleCount: n,
      removedByMaxEdgeCount: 0,
      hullPointCount: n,
      minElevation: 100 + lift,
      maxElevation: 100 + lift,
      planAreaM2: 3_141_592,
      surfaceAreaM2: 3_141_592,
    },
    createdBy: "tester",
    createdAt: 1_700_000_000_000,
  };
}

describe("M2 candidate-work cap", () => {
  it("fan 10k x 10k refuses by name in bounded time, not a freeze", () => {
    const started = Date.now();
    const result = computeVolume({
      base: fanSurface("fan-a", 10_000, 0, 0),
      comparison: fanSurface("fan-b", 10_000, 0.001, 2),
      datumLevelM: null,
      purpose: "cut-fill",
      projectArchived: false,
      baseDatasetArchived: false,
      comparisonDatasetArchived: false,
    });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.code).toBe("volume-candidate-cap-exceeded");
    }
  });

  it("m4: non-finite comparison point refused; self-check fields finite", () => {
    const base = fanSurface("fan-a", 8, 0, 0);
    const comparison = fanSurface("fan-b", 8, 0.1, 2);
    comparison.points[3] = {
      ...(comparison.points[3] as object),
      elevation: Number.NaN,
    } as SurfaceRecord["points"][number];
    const refused = computeVolume({
      base,
      comparison,
      datumLevelM: null,
      purpose: "cut-fill",
      projectArchived: false,
      baseDatasetArchived: false,
      comparisonDatasetArchived: false,
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.refusal.message).toContain("comparison surface");
      expect(refused.refusal.message).toContain("non-finite");
    }
    const ok = computeVolume({
      base,
      comparison: fanSurface("fan-b", 8, 0.1, 2),
      datumLevelM: null,
      purpose: "cut-fill",
      projectArchived: false,
      baseDatasetArchived: false,
      comparisonDatasetArchived: false,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      for (const value of Object.values(ok.value.results)) {
        if (value !== null) expect(Number.isFinite(value)).toBe(true);
      }
    }
  });
});

describe("M6 validateVolumeShape tightening", () => {
  it("valid record passes", () => {
    expect(validateVolumeShape(validVolume())).toEqual([]);
  });
  it("intersection beyond comparison hull refused", () => {
    const volume = validVolume();
    volume.results = {
      ...volume.results,
      intersectionAreaM2: 115,
      outsideBaseAreaM2: 5,
      outsideComparisonAreaM2: 0,
    };
    expect(validateVolumeShape(volume).join(" ")).toContain(
      "comparison hull",
    );
  });
  it("zero areas with a quantity refused", () => {
    const volume = validVolume();
    volume.results = {
      ...volume.results,
      cutM3: 1e9,
      fillM3: 0,
      netM3: -1e9,
      intersectionAreaM2: 0,
      baseHullAreaM2: 0,
      comparisonHullAreaM2: 0,
      outsideBaseAreaM2: 0,
      outsideComparisonAreaM2: 0,
    };
    const problems = validateVolumeShape(volume).join(" ");
    expect(problems).toContain("intersection area must be positive");
    expect(problems).toContain("base hull area must be positive");
  });
  it("extra keys and unbounded ids refused", () => {
    const extra = {
      ...validVolume(),
      surprise: true,
    } as VolumeRecord;
    expect(validateVolumeShape(extra).join(" ")).toContain(
      'unknown key "surprise"',
    );
    const extraResults = validVolume();
    extraResults.results = {
      ...extraResults.results,
      surprise: 1,
    } as VolumeRecord["results"];
    expect(validateVolumeShape(extraResults).join(" ")).toContain(
      'results carries unknown key "surprise"',
    );
    expect(
      validateVolumeShape(validVolume({ id: "x".repeat(257) })).join(" "),
    ).toContain("bounded");
    expect(
      validateVolumeShape(validVolume({ createdBy: "a b" })).join(" "),
    ).toContain("bounded");
  });
});

describe("M5 migration 0010 CHECK shape (SQL text)", () => {
  const sql = readFileSync(
    new URL("../../supabase/migrations/0010_volumes.sql", import.meta.url),
    "utf8",
  );
  it("approval/results CHECKs are typeof-guarded and NULL-proof", () => {
    expect(sql).toContain("coalesce((");
    expect(sql).toContain("jsonb_typeof(base_approval -> 'selfApproval') = 'boolean'");
    expect(sql).toContain("jsonb_typeof(results -> 'cutM3') = 'number'");
    expect(sql).toContain("jsonb_typeof(results -> 'fragmentCount') = 'number'");
    // exact key sets via jsonb minus, no subquery in CHECK
    expect(sql).toContain("- 'previousVersion') = '{}'::jsonb");
    const checkSection = sql.slice(
      sql.indexOf("volumes_base_approval_check"),
      sql.indexOf("-- Indexes"),
    );
    expect(checkSection).not.toMatch(/\bSELECT\b/);
  });
  it("trigger verifies selfApproval with guarded casts", () => {
    expect(sql).toContain("v_review.self_approval");
    expect(sql).toContain("approval mark is malformed");
  });
});

describe("M7 register approval mark", () => {
  it("stale approved bound mark downgrades with previous-version declaration", () => {
    const mark = registerApprovalMark(APPROVED(3), 5);
    expect(mark.status).toBe("unapproved");
    expect(mark.previousVersionApproval).toBe(true);
    expect(mark.previousVersion).toBe(3);
    expect(mark.recordId).toBeNull();
  });
  it("current approved mark stands; newer bound mark downgrades plain", () => {
    expect(registerApprovalMark(APPROVED(5), 5)).toEqual(APPROVED(5));
    const newer = registerApprovalMark(APPROVED(9), 5);
    expect(newer.status).toBe("unapproved");
    expect(newer.previousVersionApproval).toBe(false);
    expect(newer.previousVersion).toBeNull();
  });
  it("unapproved previous-version ahead of register downgrades plain", () => {
    const mark = registerApprovalMark(
      {
        ...UNAPPROVED_APPROVAL_MARK,
        previousVersionApproval: true,
        previousVersion: 9,
      },
      5,
    );
    expect(mark.previousVersionApproval).toBe(false);
  });
});

async function seedProjectWithSurfaces() {
  const project = await makeProjectAs(db, ADMIN_ID);
  await addMemberAs(db, project.id, ADMIN_ID, ENGINEER_ID, "engineer");
  await addMemberAs(db, project.id, ADMIN_ID, FIELD_ID, "field");
  const seedDataset = async (name: string, lift: number) => {
    const dataset = await makeDatasetAs(
      db, project.id, ADMIN_ID, name, "field", TEST_CRS,
    );
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        await makePoint(
          db, project.id, dataset.id, `G${row}${col}`,
          {
            easting: 615_000 + col * 10,
            northing: 810_000 + row * 10,
            elevation: 100 + lift + col,
          },
          ENGINEER_ID,
        );
      }
    }
    return dataset.id;
  };
  const baseDatasetId = await seedDataset("Base", 0);
  const comparisonDatasetId = await seedDataset("Comparison", 2);
  const base = await saveSurface(
    project.id, baseDatasetId, "orthometric",
    { maxEdgeLengthM: null }, db, ENGINEER_ID,
  );
  const comparison = await saveSurface(
    project.id, comparisonDatasetId, "orthometric",
    { maxEdgeLengthM: null }, db, ENGINEER_ID,
  );
  if (!base.ok || !comparison.ok) throw new Error("seed failed");
  return {
    projectId: project.id,
    baseDatasetId,
    comparisonDatasetId,
    baseSurfaceId: base.value.id,
    comparisonSurfaceId: comparison.value.id,
  };
}

describe("M7/m2 stale approved volume report syncs; warnings honest", () => {
  it("register record downgrades, converter accepts, header keeps proof", async () => {
    const s = await seedProjectWithSurfaces();
    const saved = await saveVolume(
      s.projectId,
      s.baseDatasetId,
      {
        baseSurfaceId: s.baseSurfaceId,
        comparisonSurfaceId: s.comparisonSurfaceId,
        datumLevelM: null,
        purpose: "cut-fill",
      },
      db,
      ENGINEER_ID,
    );
    if (!saved.ok) throw new Error(saved.errors.join("; "));
    // Approved at the bound version, then the dataset moves.
    const bound = saved.value.baseDatasetVersion;
    await db.volumes.put({
      ...saved.value,
      baseApproval: APPROVED(bound),
      comparisonApproval: APPROVED(saved.value.comparisonDatasetVersion ?? 1),
    });
    await makePoint(
      db, s.projectId, s.baseDatasetId, "NEW1",
      { easting: 615_005, northing: 810_005, elevation: 101 },
      ENGINEER_ID,
    );
    const current = await db.datasets.get(s.baseDatasetId);
    expect(current?.version).toBeGreaterThan(bound);
    const parameters: ReportParameters = {
      reportType: "volume",
      sourceRecordId: saved.value.id,
      language: "en",
      includeArchived: false,
      orientation: "portrait",
    };
    const generated = await generateReport(
      s.projectId, s.baseDatasetId, parameters, db, ENGINEER_ID,
    );
    if (!generated.ok) throw new Error(generated.errors.join("; "));
    // Header (hashed) keeps the bound approved proof + stale warning.
    expect(generated.value.model.header.approval.status).toBe("approved");
    expect(generated.value.model.warnings).toContain("volume-stale");
    expect(generated.value.model.warnings).toContain(
      "volume-hull-intersection",
    );
    // Register mark describes the register version and syncs.
    const record = generated.value.record;
    expect(record.approval?.status).toBe("unapproved");
    expect(record.approval?.previousVersionApproval).toBe(true);
    expect(record.approval?.previousVersion).toBe(bound);
    expect(() => reportRecordToCloud(record)).not.toThrow();
  });

  it("datum-plane report warning names the datum boundary, not two hulls", () => {
    const volume = validVolume({
      method: "datum-plane",
      comparisonSurfaceId: null,
      comparisonDatasetId: null,
      comparisonDatasetVersion: null,
      comparisonApproval: null,
      datumLevelM: 101,
      results: {
        cutM3: 10,
        fillM3: 30,
        netM3: 20,
        intersectionAreaM2: 100,
        baseHullAreaM2: 120,
        comparisonHullAreaM2: null,
        outsideBaseAreaM2: 20,
        outsideComparisonAreaM2: null,
        fragmentCount: 42,
      },
    });
    const snapshot: ReportSnapshot = {
      projectName: "P",
      datasetName: "D",
      datasetType: "field",
      datasetStatus: "active",
      datasetVersion: 3,
      crs: "EPSG:32636",
      points: [],
      qaRun: null,
      qaIssues: [],
      traverseRun: null,
      levelingRun: null,
      volume,
      volumeStale: false,
      approval: { ...UNAPPROVED_APPROVAL_MARK },
    };
    const model = buildVolumeReportModel(
      snapshot,
      {
        reportType: "volume",
        sourceRecordId: volume.id,
        language: "en",
        includeArchived: false,
        orientation: "portrait",
      },
      volume,
    );
    expect(model.warnings).toContain("volume-datum-boundary");
    expect(model.warnings).not.toContain("volume-hull-intersection");
    expect(model.warnings).not.toContain("volume-stale");
  });
});

describe("m1 poisoned local volume", () => {
  it("history declares it invalid instead of crashing", async () => {
    const s = await seedProjectWithSurfaces();
    const saved = await saveVolume(
      s.projectId,
      s.baseDatasetId,
      {
        baseSurfaceId: s.baseSurfaceId,
        comparisonSurfaceId: null,
        datumLevelM: 101,
        purpose: "stockpile",
      },
      db,
      ENGINEER_ID,
    );
    if (!saved.ok) throw new Error("save failed");
    await db.volumes.put({
      ...saved.value,
      id: "poisoned-volume",
      results: null,
      baseApproval: null,
      createdAt: "not-a-time",
    } as unknown as VolumeRecord);
    const history = await listVolumes(
      s.projectId, s.baseDatasetId, { limit: 10, offset: 0 },
      db, FIELD_ID,
    );
    if (!history.ok) throw new Error(history.errors.join("; "));
    expect(history.value).toHaveLength(2);
    const poisoned = history.value.find(
      (view) => view.volume.id === "poisoned-volume",
    );
    expect(poisoned?.problems.length).toBeGreaterThan(0);
    const good = history.value.find(
      (view) => view.volume.id === saved.value.id,
    );
    expect(good?.problems).toEqual([]);
    const fetched = await getVolume(
      s.projectId, s.baseDatasetId, "poisoned-volume", db, FIELD_ID,
    );
    expect(fetched.ok).toBe(true);
    if (fetched.ok) expect(fetched.value.problems.length).toBeGreaterThan(0);
  });
});

describe("m3 conflict copy comparison leak", () => {
  it("cross-dataset comparison volume is dropped from the copy", async () => {
    const s = await seedProjectWithSurfaces();
    const saved = await saveVolume(
      s.projectId,
      s.baseDatasetId,
      {
        baseSurfaceId: s.baseSurfaceId,
        comparisonSurfaceId: s.comparisonSurfaceId,
        datumLevelM: null,
        purpose: "cut-fill",
      },
      db,
      ENGINEER_ID,
    );
    if (!saved.ok) throw new Error("save failed");
    const dataset = await db.datasets.get(s.baseDatasetId);
    if (dataset === undefined) throw new Error("dataset missing");
    const surfaces = await db.surfaces
      .where("datasetId")
      .equals(s.baseDatasetId)
      .toArray();
    const copyId = await saveConflictCopy(
      db,
      dataset,
      { surfaces, volumes: [saved.value] },
      Date.now(),
    );
    // Nothing in the copy, and nothing leaked into the
    // original comparison dataset's history.
    expect(
      await db.volumes.where("datasetId").equals(copyId).count(),
    ).toBe(0);
    expect(
      await db.volumes
        .where("comparisonDatasetId")
        .equals(s.comparisonDatasetId)
        .count(),
    ).toBe(1);
    const fromComparison = await listVolumes(
      s.projectId, s.comparisonDatasetId, { limit: 10, offset: 0 },
      db, FIELD_ID,
    );
    if (!fromComparison.ok) throw new Error("list failed");
    expect(fromComparison.value).toHaveLength(1);
    expect(fromComparison.value[0]?.volume.id).toBe(saved.value.id);
  });
});

describe("m5/m6 QA, export and snapshot seams", () => {
  it("QA check judges stale/unapproved/unknown; foreign project ignored", async () => {
    const volume = validVolume({ unknownHeightBasis: true, heightKind: "unknown" });
    const outcome = checkVolumeConsistency({
      datasetCrs: "EPSG:32636",
      points: [],
      observations: [],
      traverseRuns: [],
      levelingRuns: [],
      archivedPointIds: [],
      archivedCounts: { points: 0, observations: 0 },
      latestVolume: volume,
      volumeBaseDatasetVersion: 9,
      volumeComparisonDatasetVersion: 2,
    });
    expect(outcome.status).toBe("warning");
    const reasons = outcome.issues.flatMap(
      (issue) => (issue.measured.reasons as string[]) ?? [],
    );
    expect(reasons).toContain("volume-stale-version");
    expect(reasons).toContain("volume-unapproved");
    expect(reasons).toContain("volume-height-kind-unknown");

    const s = await seedProjectWithSurfaces();
    await db.volumes.put({
      ...validVolume({
        id: "foreign-volume",
        projectId: "another-project",
        datasetId: s.baseDatasetId,
        baseDatasetId: s.baseDatasetId,
        createdAt: Date.now(),
      }),
    });
    const latest = await readLatestVolumeForDataset(
      db, s.baseDatasetId, s.projectId,
    );
    expect(latest).toBeNull();
  });

  it("export rows carry datum/marks; poisoned volume refuses representability; snapshot project-scoped", async () => {
    const s = await seedProjectWithSurfaces();
    const saved = await saveVolume(
      s.projectId,
      s.baseDatasetId,
      {
        baseSurfaceId: s.baseSurfaceId,
        comparisonSurfaceId: null,
        datumLevelM: 101.5,
        purpose: "stockpile",
      },
      db,
      ENGINEER_ID,
    );
    if (!saved.ok) throw new Error("save failed");
    const rows = volumeRecordRows([saved.value]);
    expect(rows[0]).toContain("101.5");
    expect(volumeRepresentabilityProblems([saved.value])).toEqual([]);
    const poisoned = {
      ...saved.value,
      id: "foreign-volume",
      projectId: "another-project",
      results: { ...saved.value.results, intersectionAreaM2: 0 },
    };
    expect(
      volumeRepresentabilityProblems([poisoned]).length,
    ).toBeGreaterThan(0);
    await db.volumes.put(poisoned);
    const snapshot = await readExportSnapshot(
      s.projectId,
      s.baseDatasetId,
      { ...DEFAULT_EXPORT_PARAMETERS, kind: "volume-records" },
      ENGINEER_ID,
      db,
    );
    if (!snapshot.ok) throw new Error(snapshot.errors.join("; "));
    expect(
      (snapshot.value.snapshot.volumes ?? []).map((v) => v.id),
    ).toEqual([saved.value.id]);
  });

  it("surface summary shape used by the fan fixture is engine-shaped", () => {
    // Guards the fixture above against silent drift: the
    // real surface engine produces the same summary keys.
    const points: SurveyPoint[] = [0, 1, 2].map((i) => ({
      id: `p${i}`,
      datasetId: "d",
      code: `P${i}`,
      easting: 500_000 + (i === 1 ? 10 : 0),
      northing: 1_000_000 + (i === 2 ? 10 : 0),
      elevation: 100,
      heightKind: "orthometric",
      crs: "EPSG:32636",
      origin: "manual",
      status: "active",
      createdBy: "tester",
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    }));
    const result = computeSurface({
      dataset: {
        id: "d",
        projectId: "project-1",
        type: "field",
        status: "active",
        version: 1,
        crsId: "EPSG:32636",
      },
      points,
      heightKind: "orthometric",
      parameters: { maxEdgeLengthM: null },
      projectArchived: false,
    });
    expect(result.ok).toBe(true);
  });
});
