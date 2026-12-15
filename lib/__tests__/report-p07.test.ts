/**
 * PS-13 P-07 review-fix regressions: B1 fingerprint formula
 * upgrade (PS-12-era and pre-PS-12 leveling-era stored
 * fingerprints), M1 pre-0006 fetch degradation, M3 archived
 * flag, M4 run-bound header + regenerate resilience, M5
 * converter poison refusal, M6 preview/generate re-verification,
 * double-generate idempotency, enum-token injection.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { archiveDataset } from "../datasets";
import { reportCellText, reportTranslator } from "../i18n/report-labels";
import { DEFAULT_QA_PARAMETERS, type QaRun } from "../qa-types";
import { buildReportModel } from "../report-model";
import {
  generateReport,
  previewReport,
  regenerateReport,
  REPORT_SNAPSHOT_STALE_MESSAGE,
} from "../report-runs";
import type { ReportParameters, ReportSnapshot } from "../report-types";
import type { SyncCloudClient } from "../sync-client";
import { reportRecordFromCloud, reportRecordToCloud } from "../sync-convert";
import { fetchCloudProject } from "../sync-fetch";
import {
  datasetFingerprint,
  EMPTY_DATASET_COUNTS,
  legacyDatasetFingerprints,
  type DatasetEntityCounts,
} from "../sync-fingerprint";
import type { LocalProjectData } from "../sync-local";
import { assessDatasetSync } from "../sync-planner";
import { firstSyncScanCandidates } from "../sync-scan";
import type { Dataset, SurveyPoint } from "../types";
import { createTestDb, destroyTestDb } from "./db-helpers";
import { seedExportDataset } from "./export-runs-helpers";
import { ADMIN_ID } from "./permissions-helpers";

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

function params(overrides: Partial<ReportParameters> = {}): ReportParameters {
  return {
    reportType: "coordinate-table",
    sourceRecordId: null,
    language: "en",
    includeArchived: false,
    orientation: "portrait",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// B1 — fingerprint formula upgrade must not fabricate a conflict
// ---------------------------------------------------------------------------

const META: Pick<
  Dataset,
  "name" | "type" | "status" | "ownerId" | "source" | "crs"
> = {
  name: "Field A",
  type: "field",
  status: "active",
  ownerId: "u1",
  source: { kind: "manual" } as Dataset["source"],
  crs: undefined,
};
const COUNTS: DatasetEntityCounts = {
  ...EMPTY_DATASET_COUNTS,
  points: 2,
};
const HASHES = ["points:aaa", "points:bbb"];

describe("B1 fingerprint upgrade", () => {
  it("reports:0 fingerprints identically to the PS-12-era formula", () => {
    const ps12Counts = { ...COUNTS } as Record<string, number>;
    delete ps12Counts.reports;
    const storedPs12 = datasetFingerprint(
      META,
      ps12Counts as unknown as DatasetEntityCounts,
      HASHES,
    );
    const current = datasetFingerprint(META, COUNTS, HASHES);
    expect(current).toBe(storedPs12);
    // A real report changes the fingerprint (real movement).
    expect(
      datasetFingerprint(META, { ...COUNTS, reports: 1 }, [
        ...HASHES,
        "reports:ccc",
      ]),
    ).not.toBe(storedPs12);
  });

  it("first post-upgrade sync with a pending change pushes, not conflicts (review repro)", () => {
    const stored = datasetFingerprint(META, COUNTS, HASHES); // PS-12 era
    const cloud = stored; // cloud unchanged, new code computes same
    const local = datasetFingerprint(META, { ...COUNTS, points: 3 }, [
      ...HASHES,
      "points:ccc",
    ]);
    const assessment = assessDatasetSync({
      datasetId: "d1",
      localVersion: 4,
      cloudVersion: 3,
      lastSyncedVersion: 3,
      localFingerprint: local,
      cloudFingerprint: cloud,
      lastSyncedFingerprint: stored,
      hasPendingLocal: true,
    });
    expect(assessment.decision).toBe("push");
  });

  it("pre-PS-12 stored fingerprint (no levelingRuns key) is recognized via legacy variants", () => {
    const prePs12Counts = { ...COUNTS } as Record<string, number>;
    delete prePs12Counts.reports;
    delete prePs12Counts.levelingRuns;
    const stored = datasetFingerprint(
      META,
      prePs12Counts as unknown as DatasetEntityCounts,
      HASHES,
    );
    const cloud = datasetFingerprint(META, COUNTS, HASHES);
    expect(cloud).not.toBe(stored); // levelingRuns:0 is in current
    const cloudLegacy = legacyDatasetFingerprints(META, COUNTS, HASHES);
    expect(cloudLegacy).toContain(stored);
    const local = datasetFingerprint(META, { ...COUNTS, points: 3 }, [
      ...HASHES,
      "points:ccc",
    ]);
    const assessment = assessDatasetSync({
      datasetId: "d1",
      localVersion: 4,
      cloudVersion: 3,
      lastSyncedVersion: 3,
      localFingerprint: local,
      localLegacyFingerprints: legacyDatasetFingerprints(
        META,
        { ...COUNTS, points: 3 },
        [...HASHES, "points:ccc"],
      ),
      cloudFingerprint: cloud,
      cloudLegacyFingerprints: cloudLegacy,
      lastSyncedFingerprint: stored,
      hasPendingLocal: true,
    });
    expect(assessment.decision).toBe("push");
  });

  it("legacy match does not mask a real cloud-only metadata move, nor a both-sides move", () => {
    const prePs12Counts = { ...COUNTS } as Record<string, number>;
    delete prePs12Counts.reports;
    delete prePs12Counts.levelingRuns;
    const stored = datasetFingerprint(
      META,
      prePs12Counts as unknown as DatasetEntityCounts,
      HASHES,
    );
    const cloudMovedMeta = { ...META, name: "Renamed in cloud" };
    const cloud = datasetFingerprint(cloudMovedMeta, COUNTS, HASHES);
    const local = datasetFingerprint(META, COUNTS, HASHES);
    const pull = assessDatasetSync({
      datasetId: "d1",
      localVersion: 3,
      cloudVersion: 3,
      lastSyncedVersion: 3,
      localFingerprint: local,
      localLegacyFingerprints: legacyDatasetFingerprints(META, COUNTS, HASHES),
      cloudFingerprint: cloud,
      cloudLegacyFingerprints: legacyDatasetFingerprints(
        cloudMovedMeta,
        COUNTS,
        HASHES,
      ),
      lastSyncedFingerprint: stored,
      hasPendingLocal: false,
    });
    expect(pull.decision).toBe("pull");

    const localMovedMeta = { ...META, name: "Renamed locally" };
    const conflict = assessDatasetSync({
      datasetId: "d1",
      localVersion: 3,
      cloudVersion: 3,
      lastSyncedVersion: 3,
      localFingerprint: datasetFingerprint(localMovedMeta, COUNTS, HASHES),
      localLegacyFingerprints: legacyDatasetFingerprints(
        localMovedMeta,
        COUNTS,
        HASHES,
      ),
      cloudFingerprint: cloud,
      cloudLegacyFingerprints: legacyDatasetFingerprints(
        cloudMovedMeta,
        COUNTS,
        HASHES,
      ),
      lastSyncedFingerprint: stored,
      hasPendingLocal: true,
    });
    expect(conflict.decision).toBe("conflict");
  });

  it("legacy variants are withheld when the excluded entity is present", () => {
    expect(
      legacyDatasetFingerprints(META, { ...COUNTS, reports: 1 }, HASHES),
    ).toEqual([]);
    const withLeveling = legacyDatasetFingerprints(
      META,
      { ...COUNTS, levelingRuns: 1 },
      HASHES,
    );
    const prePs12Counts = { ...COUNTS } as Record<string, number>;
    delete prePs12Counts.reports;
    delete prePs12Counts.levelingRuns;
    expect(withLeveling).not.toContain(
      datasetFingerprint(META, prePs12Counts as unknown as DatasetEntityCounts, HASHES),
    );
  });

  it("first-sync scan does not intent every record over a legacy stored fingerprint", () => {
    const prePs12Counts = { ...COUNTS } as Record<string, number>;
    delete prePs12Counts.reports;
    delete prePs12Counts.levelingRuns;
    const stored = datasetFingerprint(
      META,
      prePs12Counts as unknown as DatasetEntityCounts,
      HASHES,
    );
    const dataset = {
      id: "d1",
      projectId: "p1",
      name: META.name,
      type: "field",
      status: "active",
      ownerId: "u1",
      source: { kind: "manual" },
      version: 3,
      createdAt: 1,
      updatedAt: 1,
    } as Dataset;
    // Points whose content hashes are HASHES is impractical to
    // fabricate; instead store the fingerprint of the exact
    // local state under the legacy formula via group hashes:
    // use zero scoped records so counts/hashes are empty.
    const emptyCounts = { ...EMPTY_DATASET_COUNTS };
    const legacyEmpty = (() => {
      const c = { ...emptyCounts } as Record<string, number>;
      delete c.reports;
      delete c.levelingRuns;
      return datasetFingerprint(META, c as unknown as DatasetEntityCounts, []);
    })();
    void stored;
    const local = {
      project: undefined,
      datasets: [dataset],
      memberships: [],
      scoped: {
        points: [],
        observations: [],
        imports: [],
        traverses: [],
        levelingRuns: [],
        qaRuns: [],
        qaIssues: [],
        exports: [],
        reports: [],
        reviewRecords: [],
      },
      audit: [],
      outbox: [],
      state: {
        projectId: "p1",
        datasets: [
          {
            datasetId: "d1",
            lastSyncedVersion: 3,
            fingerprint: legacyEmpty,
          },
        ],
        updatedAt: 1,
      },
    } as unknown as LocalProjectData;
    expect(firstSyncScanCandidates(local)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// M1 — pre-0006 fetch degradation
// ---------------------------------------------------------------------------

describe("M1 reports table missing (0006 pending)", () => {
  function clientMissing(table: string): SyncCloudClient {
    return {
      selectRows: async (name) =>
        name === table
          ? { ok: false, error: { message: "missing", code: "PGRST205" } }
          : { ok: true, value: [] },
      upsertRows: async () => ({ ok: true, value: null }),
      insertRows: async () => ({ ok: true, value: null }),
      updateRow: async () => ({ ok: true, value: 0 }),
      deleteRow: async () => ({ ok: true, value: 0 }),
      rpc: async () => ({ ok: true, value: null }),
    };
  }

  it("reports missing degrades declared; any other table missing refuses", async () => {
    const degraded = await fetchCloudProject(
      clientMissing("reports"),
      "p1",
      ["d1"],
      false,
    );
    expect(degraded.ok).toBe(true);
    if (degraded.ok) {
      expect(degraded.value.reportsTableMissing).toBe(true);
      expect(degraded.value.scoped.reports).toEqual([]);
    }
    const refused = await fetchCloudProject(
      clientMissing("points"),
      "p1",
      ["d1"],
      false,
    );
    expect(refused.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// M3/M4/M6 + idempotency + regenerate resilience
// ---------------------------------------------------------------------------

async function seedQaRun(
  datasetId: string,
  overrides: Partial<QaRun> = {},
): Promise<QaRun> {
  const run: QaRun = {
    id: crypto.randomUUID(),
    datasetId,
    name: "QA-old",
    datasetVersion: 1,
    crs: "EPSG:4326",
    units: { distance: "metres" },
    parameters: DEFAULT_QA_PARAMETERS,
    examined: {
      points: 2,
      observations: 0,
      traverseRuns: 0,
      levelingRuns: 0,
      stakeoutRuns: 0, surfaces: 0, volumes: 0,
            archivedPoints: 0,
      archivedObservations: 0,
    },
    checkResults: [],
    verdict: "pass",
    issueCounts: { error: 0, warning: 0, info: 0 },
    createdBy: ADMIN_ID,
    createdAt: 10,
    computedAt: 10,
    ...overrides,
  };
  await db.qaRuns.add(run);
  return run;
}

describe("M3/M4/M6 report generation", () => {
  it("archived flag is stored on the record (false active, true archived)", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const active = await generateReport(
      project.id, dataset.id, params(), db, ADMIN_ID,
    );
    expect(active.ok && active.value.record.archivedDataset).toBe(false);
    await archiveDataset(project.id, dataset.id, db, ADMIN_ID);
    const archived = await generateReport(
      project.id, dataset.id, params({ language: "ar" }), db, ADMIN_ID,
    );
    expect(archived.ok && archived.value.record.archivedDataset).toBe(true);
  });

  it("run report header/record bind run version+CRS; current is secondary; regenerate survives dataset movement", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const run = await seedQaRun(dataset.id);
    const generated = await generateReport(
      project.id,
      dataset.id,
      params({ reportType: "qa", sourceRecordId: run.id }),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    expect(generated.value.model.header.datasetVersion).toBe(1);
    expect(generated.value.model.header.crs).toBe("EPSG:4326");
    expect(generated.value.record.crs).toBe("EPSG:4326");
    expect(generated.value.currentDatasetVersion).toBeGreaterThan(1);
    expect(generated.value.currentCrs).toBe("EPSG:22992");

    // Dataset moves on (version + CRS): reprint still matches,
    // because the model binds the run, not the current header.
    const current = await db.datasets.get(dataset.id);
    await db.datasets.put({
      ...(current as Dataset),
      version: (current?.version ?? 0) + 5,
      crs: undefined,
    });
    const again = await regenerateReport(
      project.id, dataset.id, generated.value.record.id, db, ADMIN_ID,
    );
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(again.value.currentCrs).toBeNull();
      expect(again.value.model).toEqual(generated.value.model);
    }
  });

  it("QA issue resolution change after preview refuses generation by name (M6 surface)", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const run = await seedQaRun(dataset.id, {
      verdict: "pass-with-warnings",
      issueCounts: { error: 0, warning: 1, info: 0 },
    });
    const issueId = crypto.randomUUID();
    await db.qaIssues.add({
      id: issueId,
      runId: run.id,
      datasetId: dataset.id,
      checkId: "duplicate-proximity",
      severity: "warning",
      status: "open",
      affected: [{ kind: "point", code: "A1" }],
      measured: {},
      createdAt: 10,
    });
    const preview = await previewReport(
      project.id,
      dataset.id,
      params({ reportType: "qa", sourceRecordId: run.id }),
      db,
      ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    // Resolution does not bump the dataset version.
    const issue = await db.qaIssues.get(issueId);
    await db.qaIssues.put({
      ...(issue as NonNullable<typeof issue>),
      status: "resolved",
      resolvedBy: ADMIN_ID,
      resolvedAt: 20,
    });
    const generated = await generateReport(
      project.id,
      dataset.id,
      params({ reportType: "qa", sourceRecordId: run.id }),
      db,
      ADMIN_ID,
      preview.value.binding,
    );
    expect(generated).toEqual({
      ok: false,
      errors: [REPORT_SNAPSHOT_STALE_MESSAGE],
    });
    expect(await db.reports.count()).toBe(0);
  });

  it("double-generate within the window is idempotent; a later identical generation records anew", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const first = await generateReport(
      project.id, dataset.id, params(), db, ADMIN_ID,
    );
    const second = await generateReport(
      project.id, dataset.id, params(), db, ADMIN_ID,
    );
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.value.record.id).toBe(first.value.record.id);
    expect(await db.reports.count()).toBe(1);
    expect(
      await db.auditLog.where("action").equals("report.generate").count(),
    ).toBe(1);

    await db.reports.update(first.value.record.id, {
      createdAt: first.value.record.createdAt - 120_000,
    });
    const third = await generateReport(
      project.id, dataset.id, params(), db, ADMIN_ID,
    );
    expect(third.ok).toBe(true);
    if (third.ok) expect(third.value.record.id).not.toBe(first.value.record.id);
    expect(await db.reports.count()).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// M5 — converter poison refusal
// ---------------------------------------------------------------------------

describe("M5 report converter validation", () => {
  it("refuses poisoned cloud rows by name; round-trips a valid record", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const generated = await generateReport(
      project.id, dataset.id, params(), db, ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    const cloud = reportRecordToCloud(generated.value.record);
    expect(cloud.archived_dataset).toBe(false);
    expect(reportRecordFromCloud(cloud)).toEqual(generated.value.record);

    const poison: [string, Record<string, unknown>][] = [
      ["parameters null", { ...cloud, parameters: null }],
      ["parameters array", { ...cloud, parameters: [] }],
      [
        "parameters type mismatch",
        {
          ...cloud,
          parameters: {
            ...(cloud.parameters as object),
            reportType: "qa",
            sourceRecordId: "x",
          },
        },
      ],
      [
        "parameters language mismatch",
        {
          ...cloud,
          parameters: { ...(cloud.parameters as object), language: "ar" },
        },
      ],
      [
        "parameters unknown key",
        { ...cloud, parameters: { ...(cloud.parameters as object), evil: 1 } },
      ],
      [
        "parameters not normalized (landscape run report)",
        {
          ...cloud,
          report_type: "qa",
          source_record_id: "11111111-1111-4111-8111-111111111111",
          parameters: {
            reportType: "qa",
            sourceRecordId: "11111111-1111-4111-8111-111111111111",
            language: "en",
            includeArchived: false,
            orientation: "landscape",
          },
        },
      ],
      ["hash not hex", { ...cloud, content_hash: "Z".repeat(64) }],
      ["hash uppercase", { ...cloud, content_hash: "A".repeat(64) }],
      ["hash short", { ...cloud, content_hash: "abc" }],
      ["version fractional", { ...cloud, dataset_version: 1.5 }],
      ["version zero", { ...cloud, dataset_version: 0 }],
      ["count negative", { ...cloud, record_count: -1 }],
      ["archived not boolean", { ...cloud, archived_dataset: "yes" }],
      [
        "coordinate with source",
        { ...cloud, source_record_id: "11111111-1111-4111-8111-111111111111" },
      ],
    ];
    for (const [label, row] of poison) {
      expect(() => reportRecordFromCloud(row), label).toThrowError(
        /cannot sync/,
      );
    }
    // Local poison refuses before push too.
    expect(() =>
      reportRecordToCloud({
        ...generated.value.record,
        contentHash: "nope",
      }),
    ).toThrowError(/cannot sync/);
  });
});

// ---------------------------------------------------------------------------
// Enum-token injection + model omissions
// ---------------------------------------------------------------------------

describe("enum-token injection and model omissions", () => {
  it("free text reading enum:... prints as typed, never resolves", () => {
    const point: SurveyPoint = {
      id: "p1",
      datasetId: "d1",
      code: "enum:qaVerdict:pass",
      easting: 1,
      northing: 2,
      elevation: null,
      heightKind: "orthometric",
      crs: "EPSG:22992",
      origin: "manual",
      status: "active",
      description: "enum:qaVerdict:fail",
      createdBy: "u1",
      createdAt: 1,
      updatedAt: 1,
    };
    const snapshot: ReportSnapshot = {
      projectName: "P",
      datasetName: "D",
      datasetType: "field",
      datasetStatus: "active",
      datasetVersion: 1,
      crs: "EPSG:22992",
      points: [point],
      qaRun: null,
      qaIssues: [],
      traverseRun: null,
      levelingRun: null,
    };
    const model = buildReportModel(snapshot, params());
    const row = model.sections[0]?.rows[0] ?? [];
    const t = reportTranslator("en");
    expect(reportCellText(t, row[0] ?? "")).toBe("enum:qaVerdict:pass");
    expect(reportCellText(t, row[7] ?? "")).toBe("enum:qaVerdict:fail");
    // Builder tokens still resolve.
    expect(reportCellText(t, row[4] ?? "")).not.toContain("enum:");
  });
});
