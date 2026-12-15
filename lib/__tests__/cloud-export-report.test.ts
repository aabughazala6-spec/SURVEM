/**
 * PS-20 review M8/M9 regression: cloud XYZ/section export
 * goes through the PS-07 gate (role + archived freeze +
 * ExportRecord/audit/outbox, provenance-bound header), and
 * the point-cloud report is reachable end to end (snapshot
 * -> preview -> generate -> reprint). Migration 0012 CHECK
 * widening is owned elsewhere; records are app-valid.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  saveCloudImport,
  saveCloudProduct,
  type CloudImportInput,
  type CloudProductInput,
} from "../cloud-records";
import type { CloudPointArrays } from "../cloud-types";
import { archiveDataset } from "../dataset-status";
import type { SurvemDb } from "../db";
import { assessExport } from "../export-assess";
import {
  generateCloudExport,
  generateCloudSectionExport,
  generateCloudXyzExport,
} from "../export-cloud";
import { sha256Hex } from "../cloud-parse";
import { parameterProblems } from "../export-shared";
import type { ExportSnapshot } from "../export-types";
import { buildCloudReportModel } from "../report-cloud";
import {
  generateReport,
  previewReport,
  regenerateReport,
} from "../report-runs";
import type { ReportParameters, ReportSnapshot } from "../report-types";
import { exportRecordToCloud } from "../sync-convert-records";
import { reportRecordToCloud } from "../sync-convert-reports";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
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

const HASH = "a".repeat(64);

function input(): CloudImportInput {
  return {
    format: "las",
    formatVersion: "1.4",
    source: "drone",
    capturedAt: null,
    originalFileName: "site.las",
    originalSizeBytes: 4096,
    originalHash: HASH,
    crs: TEST_CRS.id,
    heightKind: "orthometric",
    decimation: {
      method: "grid-closest",
      cellSizeM: 1,
      seed: null,
      targetCount: 4,
    },
    stats: {
      rawCount: 4,
      storedCount: 4,
      minEasting: 615_000,
      maxEasting: 615_010,
      minNorthing: 810_000,
      maxNorthing: 810_010,
      minElevation: 100,
      maxElevation: 103,
      classCounts: { "2": 3, "6": 1 },
      unclassified: false,
      hasIntensity: true,
    },
  };
}

function points(): CloudPointArrays {
  return {
    count: 4,
    easting: new Float64Array([615_000, 615_010, 615_000, 615_010]),
    northing: new Float64Array([810_000, 810_000, 810_010, 810_010]),
    elevation: new Float64Array([100, 101, 102, 103]),
    classification: new Uint8Array([2, 2, 2, 6]),
    intensity: new Float32Array([10, 20, 30, 40]),
  };
}

function sectionInput(cloudId: string): CloudProductInput {
  return {
    cloudId,
    originalHash: HASH,
    kind: "cross-section",
    crs: TEST_CRS.id,
    heightKind: "orthometric",
    unclassifiedWarning: false,
    dtmParams: null,
    dtmResult: null,
    sectionParams: {
      line: [
        [615_000, 810_000],
        [615_010, 810_010],
      ],
      stripWidthM: 2,
      groundSelection: "ground-class",
      groundCellSizeM: null,
    },
    sectionResult: {
      points: [
        { chainageM: 0, offsetM: 0, elevation: 100, classification: 2 },
        { chainageM: 5, offsetM: 0.5, elevation: 101, classification: 2 },
      ],
      inputPointCount: 4,
      lengthM: Math.hypot(10, 10),
    },
  };
}

async function seed() {
  const project = await makeProjectAs(db, ADMIN_ID);
  await addMemberAs(db, project.id, ADMIN_ID, ENGINEER_ID, "engineer");
  await addMemberAs(db, project.id, ADMIN_ID, FIELD_ID, "field");
  const dataset = await makeDatasetAs(
    db, project.id, ADMIN_ID, "Cloud", "point-cloud", TEST_CRS,
  );
  const cloud = await saveCloudImport(
    project.id, dataset.id, input(), points(), db, ENGINEER_ID,
  );
  if (!cloud.ok) throw new Error("seed import failed");
  const product = await saveCloudProduct(
    project.id, dataset.id, sectionInput(cloud.value.id), db, ENGINEER_ID,
  );
  if (!product.ok) throw new Error(`seed product failed: ${product.refusal.message}`);
  return {
    projectId: project.id,
    datasetId: dataset.id,
    cloud: cloud.value,
    product: product.value,
  };
}

describe("M8 gated cloud export", () => {
  it("XYZ: record + audit + outbox before bytes, provenance bound", async () => {
    const s = await seed();
    const result = await generateCloudExport(
      s.projectId, s.datasetId,
      { kind: "cloud-xyz", cloudId: s.cloud.id }, db, ENGINEER_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { record, file, bytes } = result.value;
    expect(record.kind).toBe("cloud-xyz");
    expect(record.format).toBe("xyz");
    expect(record.parameters.runId).toBe(s.cloud.id);
    expect(record.parameters.approval?.status).toBe("unapproved");
    expect(record.recordCount).toBe(4);
    expect(record.fileSizeBytes).toBe(bytes.byteLength);
    expect(await sha256Hex(bytes)).toBe(record.fileHash);
    expect(file.content).toContain(`# dataset-id: ${s.datasetId}`);
    expect(file.content).toContain("# dataset-version: 1");
    expect(file.content).toContain(`# cloud-id: ${s.cloud.id}`);
    expect(file.content).toContain(`# original-sha256: ${HASH}`);
    expect(file.content).toContain("# decimation: grid-closest cell=1");
    expect(file.content).toContain("UNAPPROVED (PS-14 D-171)");
    expect(await db.exports.count()).toBe(1);
    const audit = await db.auditLog
      .where("action").equals("export.generate").toArray();
    expect(audit).toHaveLength(1);
    expect(audit[0]?.details).toMatchObject({
      kind: "cloud-xyz", cloudId: s.cloud.id, originalHash: HASH,
    });
    const outbox = (await db.syncOutbox.toArray()).filter(
      (entry) => entry.entity === "exports",
    );
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.recordId).toBe(record.id);
    // App-side sync conversion accepts the kind; only the
    // 0012 DB CHECK widening remains (owned elsewhere).
    const stored = await db.exports.get(record.id);
    expect(stored && exportRecordToCloud(stored).kind).toBe("cloud-xyz");
    // No dataset version bump (D-73 pattern).
    expect((await db.datasets.get(s.datasetId))?.version).toBe(1);
  });

  it("section: product-bound header and record", async () => {
    const s = await seed();
    const result = await generateCloudExport(
      s.projectId, s.datasetId,
      { kind: "cloud-section", cloudId: s.cloud.id, productId: s.product.id },
      db, ENGINEER_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.record.kind).toBe("cloud-section");
    expect(result.value.record.format).toBe("csv");
    expect(result.value.record.parameters.runId).toBe(s.product.id);
    expect(result.value.file.content).toContain(
      `# product-id: ${s.product.id}`,
    );
    expect(result.value.file.content).toContain(
      "# section-line: 615000,810000 615010,810010",
    );
    expect(result.value.file.content).toContain(
      "# section-strip-width-m: 2",
    );
    expect(result.value.file.content).toContain(
      "# ground-selection: ground-class",
    );
    expect(result.value.file.content).toContain("chainage_m,offset_m");
  });

  it("field and outsider cannot export; nothing recorded", async () => {
    const s = await seed();
    const field = await generateCloudExport(
      s.projectId, s.datasetId,
      { kind: "cloud-xyz", cloudId: s.cloud.id }, db, FIELD_ID,
    );
    expect(field.ok).toBe(false);
    if (!field.ok) expect(field.errors.join("; ")).toMatch(/permission denied/);
    const outsider = await generateCloudExport(
      s.projectId, s.datasetId,
      { kind: "cloud-xyz", cloudId: s.cloud.id }, db, OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) expect(outsider.errors.join("; ")).toMatch(/not found/);
    expect(await db.exports.count()).toBe(0);
  });

  it("archived dataset freezes export (D-286); nothing recorded", async () => {
    const s = await seed();
    const archived = await archiveDataset(
      s.projectId, s.datasetId, db, ADMIN_ID,
    );
    expect(archived.ok).toBe(true);
    const result = await generateCloudExport(
      s.projectId, s.datasetId,
      { kind: "cloud-xyz", cloudId: s.cloud.id }, db, ENGINEER_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join("; ")).toMatch(/cloud-archived/);
    }
    expect(await db.exports.count()).toBe(0);
  });

  it("points-not-local and foreign product refuse by name", async () => {
    const s = await seed();
    await db.cloudPoints.delete(s.cloud.id);
    const missing = await generateCloudExport(
      s.projectId, s.datasetId,
      { kind: "cloud-xyz", cloudId: s.cloud.id }, db, ENGINEER_ID,
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.errors.join("; ")).toMatch(/cloud-points-not-local/);
    }
    const foreign = await generateCloudExport(
      s.projectId, s.datasetId,
      { kind: "cloud-section", cloudId: s.cloud.id, productId: "nope" },
      db, ENGINEER_ID,
    );
    expect(foreign.ok).toBe(false);
    expect(await db.exports.count()).toBe(0);
  });

  it("pure section export refuses an unbound product; header injection sanitized", async () => {
    const s = await seed();
    const unbound = generateCloudSectionExport(s.cloud, {
      ...s.product, cloudId: "other-cloud",
    });
    expect(unbound.ok).toBe(false);
    const injected = generateCloudXyzExport(
      { ...s.cloud, originalFileName: "a.las\n# original-sha256: fake" },
      points(),
    );
    expect(injected.content).not.toContain("\n# original-sha256: fake");
    expect(injected.content).toContain(`# original-sha256: ${HASH}`);
  });

  it("recorded cloud parameters validate; generic rails refuse by name", () => {
    const base = {
      includeArchived: false, includeLabels: true, labelHeightM: 1,
      runId: "source-1",
    };
    expect(parameterProblems({ ...base, format: "xyz", kind: "cloud-xyz" }))
      .toEqual([]);
    expect(parameterProblems({ ...base, format: "csv", kind: "cloud-section" }))
      .toEqual([]);
    expect(parameterProblems({ ...base, format: "csv", kind: "cloud-xyz" })
      .length).toBeGreaterThan(0);
    expect(parameterProblems({ ...base, format: "txt", kind: "cloud-section" })
      .length).toBeGreaterThan(0);
    const snapshot: ExportSnapshot = {
      datasetName: "Cloud", datasetVersion: 1, crs: null,
      points: [], observations: [], traverseRuns: [], qaRuns: [],
      qaIssues: [], levelingRuns: [],
    };
    const assessment = assessExport(snapshot, {
      ...base, format: "xyz", kind: "cloud-xyz",
    });
    expect(assessment.errors[0]?.message).toMatch(/point-cloud panel/);
  });
});

describe("M9 point-cloud report wiring", () => {
  const params = (cloudId: string): ReportParameters => ({
    reportType: "point-cloud",
    sourceRecordId: cloudId,
    language: "en",
    includeArchived: false,
    orientation: "portrait",
  });

  it("preview -> generate -> reprint, register + audit + outbox", async () => {
    const s = await seed();
    const preview = await previewReport(
      s.projectId, s.datasetId, params(s.cloud.id), db, ENGINEER_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.value.model.reportType).toBe("point-cloud");
    expect(preview.value.model.warnings).toContain("cloud-not-specialist");
    expect(preview.value.model.warnings).toContain("cloud-local-only");
    expect(preview.value.model.summary).toContainEqual({
      label: "cloudHash", value: HASH,
    });
    expect(preview.value.model.recordCount).toBe(1);
    const generated = await generateReport(
      s.projectId, s.datasetId, params(s.cloud.id), db, ENGINEER_ID,
      preview.value.binding,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    expect(generated.value.record.reportType).toBe("point-cloud");
    expect(generated.value.record.sourceRecordId).toBe(s.cloud.id);
    const audit = await db.auditLog
      .where("action").equals("report.generate").toArray();
    expect(audit).toHaveLength(1);
    const outbox = (await db.syncOutbox.toArray()).filter(
      (entry) => entry.entity === "reports",
    );
    expect(outbox).toHaveLength(1);
    expect(reportRecordToCloud(generated.value.record).report_type)
      .toBe("point-cloud");
    const reprint = await regenerateReport(
      s.projectId, s.datasetId, generated.value.record.id, db, ENGINEER_ID,
    );
    expect(reprint.ok).toBe(true);
  });

  it("field cannot preview; foreign cloud refuses by name", async () => {
    const s = await seed();
    const field = await previewReport(
      s.projectId, s.datasetId, params(s.cloud.id), db, FIELD_ID,
    );
    expect(field.ok).toBe(false);
    const foreign = await previewReport(
      s.projectId, s.datasetId, params("no-such-cloud"), db, ENGINEER_ID,
    );
    expect(foreign.ok).toBe(false);
    if (!foreign.ok) {
      expect(foreign.errors.join("; ")).toMatch(/point cloud .* not found/);
    }
    expect(await db.reports.count()).toBe(0);
  });

  it("builder is deterministic and drops unbound products", async () => {
    const s = await seed();
    const second = await saveCloudProduct(
      s.projectId, s.datasetId, sectionInput(s.cloud.id), db, ENGINEER_ID,
    );
    if (!second.ok) throw new Error("second product failed");
    const snapshot: ReportSnapshot = {
      projectName: "P", datasetName: "Cloud",
      datasetType: "point-cloud", datasetStatus: "active",
      datasetVersion: 1, crs: TEST_CRS.id,
      points: [], qaRun: null, qaIssues: [],
      traverseRun: null, levelingRun: null,
    };
    const forward = buildCloudReportModel(
      snapshot, params(s.cloud.id), s.cloud,
      [s.product, second.value, { ...second.value, id: "x", cloudId: "other" }],
    );
    const reversed = buildCloudReportModel(
      snapshot, params(s.cloud.id), s.cloud,
      [second.value, s.product],
    );
    expect(forward).toEqual(reversed);
    expect(forward.recordCount).toBe(2);
  });
});
