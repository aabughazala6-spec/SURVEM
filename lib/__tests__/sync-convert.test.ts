/**
 * Sync converter reference tests — SURVEM-PS-10 P-02 (§4.1, §6.3,
 * AC-01 pure half). Every entity round-trips local -> cloud ->
 * local field-for-field, including an `adjusted` point (PS-05
 * D-45) and a pre-adoption local-only audit row, which must be
 * REFUSED by name (D-114), never pushed under a false actor.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_EXPORT_PARAMETERS, type ExportRecord } from "../export-types";
import type { ImportSession } from "../import-types";
import { LOCAL_USER_ID } from "../local-user";
import { DEFAULT_QA_PARAMETERS, type QaIssue, type QaRun } from "../qa-types";
import {
  fromCloudRecord,
  toCloudRecord,
} from "../sync-convert";
import { SyncError, type AuditEntry } from "../sync-types";
import type { TraverseRun } from "../traverse-types";
import type {
  Dataset,
  Observation,
  Project,
  ProjectMembership,
  SurveyPoint,
} from "../types";

const STAMP = 1_700_000_000_123;
const PROJECT_ID = "00000000-0000-4000-8000-0000000000a1";
const DATASET_ID = "00000000-0000-4000-8000-0000000000a2";
const ACTOR = "00000000-0000-4000-8000-0000000000a3";

const project: Project = {
  id: PROJECT_ID,
  name: "Cairo Metro Line 4",
  description: "test",
  status: "active",
  createdBy: ACTOR,
  createdAt: STAMP,
  updatedAt: STAMP + 1,
};

const dataset: Dataset = {
  id: DATASET_ID,
  projectId: PROJECT_ID,
  name: "Field A",
  type: "field",
  status: "active",
  version: 7,
  ownerId: ACTOR,
  source: { kind: "total-station", reference: "TS-014" },
  crs: { id: "EPSG:22992", name: "Egypt 1907 / Red Belt", family: "egypt-1907" },
  sourceRecordId: "src-1",
  createdAt: STAMP,
  updatedAt: STAMP + 2,
};

const membership: ProjectMembership = {
  id: "00000000-0000-4000-8000-0000000000a4",
  projectId: PROJECT_ID,
  userId: ACTOR,
  role: "engineer",
  createdAt: STAMP,
  updatedAt: STAMP,
};

const adjustedPoint: SurveyPoint = {
  id: "00000000-0000-4000-8000-0000000000a5",
  datasetId: DATASET_ID,
  code: "ADJ-1",
  easting: 500_000.125,
  northing: 1_000_000.5,
  elevation: null,
  heightKind: "unknown",
  crs: "EPSG:22992",
  origin: "adjusted",
  status: "active",
  derivedFrom: "traverse:run-1:ST2:v3",
  createdBy: ACTOR,
  createdAt: STAMP,
  updatedAt: STAMP,
};

const observation: Observation = {
  id: "00000000-0000-4000-8000-0000000000a6",
  datasetId: DATASET_ID,
  targetCode: "ADJ-1",
  instrument: "TS-014",
  method: "total-station",
  values: { hzAngle: 123.456, slopeDist: 45.67 },
  measuredAt: STAMP - 1000,
  notes: "field note",
  status: "archived",
  createdBy: ACTOR,
  createdAt: STAMP,
  updatedAt: STAMP + 5,
};

const importSession: ImportSession = {
  id: "00000000-0000-4000-8000-0000000000a7",
  datasetId: DATASET_ID,
  fileName: "points.csv",
  fileHash: "a".repeat(64),
  fileSizeBytes: 2048,
  format: "csv",
  fileCrs: "EPSG:22992",
  mapping: {
    code: { kind: "column", column: { by: "header", name: "code" } },
    easting: { by: "header", name: "easting" },
    northing: { by: "index", index: 2 },
    ignoredColumns: [{ by: "header", name: "junk" }],
  },
  status: "committed",
  totalRows: 10,
  acceptedRows: 9,
  rejectedRows: 1,
  warningRows: 0,
  rowErrors: [{ rowNumber: 3, code: "duplicate-code", reason: "dup" }],
  createdBy: ACTOR,
  createdAt: STAMP,
  updatedAt: STAMP + 9,
};

const traverseRun: TraverseRun = {
  id: "00000000-0000-4000-8000-0000000000a8",
  datasetId: DATASET_ID,
  name: "T1",
  type: "closed",
  startPointCode: "P-001",
  startAzimuth: 45.5,
  closingPointCode: "P-001",
  legs: [
    { fromCode: "P-001", toCode: "ST2", angleDeg: 90, horizontalDistance: 50 },
    { fromCode: "ST2", toCode: "P-001", angleDeg: 270, horizontalDistance: 50 },
  ],
  angularMisclosure: null,
  linearMisclosureE: 0.01,
  linearMisclosureN: -0.02,
  linearMisclosure: 0.022,
  relativePrecision: null,
  exceedsTolerance: false,
  corrections: [{ stationCode: "ST2", dE: 0.005, dN: -0.01 }],
  adjustedCoordinates: [{ stationCode: "ST2", easting: 500_050, northing: 1_000_000 }],
  unadjustedCoordinates: [{ stationCode: "ST2", easting: 500_049.995, northing: 1_000_000.01 }],
  status: "applied",
  createdBy: ACTOR,
  createdAt: STAMP,
  updatedAt: STAMP + 3,
  datasetVersion: 7,
  crs: "EPSG:22992",
  units: { distance: "metres", angle: "degrees" },
  adjustmentMethod: "compass",
  computedAt: STAMP,
};

const qaRun: QaRun = {
  id: "00000000-0000-4000-8000-0000000000a9",
  datasetId: DATASET_ID,
  name: "QA1",
  datasetVersion: 7,
  crs: "EPSG:22992",
  units: { distance: "metres" },
  parameters: DEFAULT_QA_PARAMETERS,
  examined: { points: 9, observations: 1, traverseRuns: 1, levelingRuns: 0, stakeoutRuns: 0, surfaces: 0, volumes: 0, archivedPoints: 0, archivedObservations: 1 },
  checkResults: [
    { checkId: "coordinate-range", status: "pass", issueCount: 0, storedIssueCount: 0 },
  ],
  verdict: "pass-with-warnings",
  issueCounts: { error: 0, warning: 1, info: 0 },
  createdBy: ACTOR,
  createdAt: STAMP,
  computedAt: STAMP,
};

const qaIssue: QaIssue = {
  id: "00000000-0000-4000-8000-0000000000aa",
  runId: qaRun.id,
  datasetId: DATASET_ID,
  checkId: "duplicate-proximity",
  severity: "warning",
  status: "resolved",
  affected: [{ kind: "point", id: adjustedPoint.id, code: "ADJ-1" }],
  measured: { distanceM: 0.02, modifiedZScore: null, madZero: true },
  resolutionNote: "checked in field",
  resolvedBy: ACTOR,
  resolvedAt: STAMP + 10,
  createdAt: STAMP,
};

const exportRecord: ExportRecord = {
  id: "00000000-0000-4000-8000-0000000000ab",
  datasetId: DATASET_ID,
  format: "csv",
  kind: "points",
  parameters: DEFAULT_EXPORT_PARAMETERS,
  datasetVersion: 7,
  crs: "EPSG:22992",
  fileName: "field-a-points-v7.csv",
  fileHash: "b".repeat(64),
  fileSizeBytes: 512,
  recordCount: 9,
  createdBy: ACTOR,
  createdAt: STAMP,
};

const auditEntry: AuditEntry = {
  id: "00000000-0000-4000-8000-0000000000ac",
  projectId: PROJECT_ID,
  datasetId: DATASET_ID,
  actorId: ACTOR,
  action: "point.create",
  entity: "points",
  recordId: adjustedPoint.id,
  details: { code: "ADJ-1", changeNote: "added point ADJ-1" },
  at: STAMP,
};

describe("sync converters round-trip (AC-01 pure half)", () => {
  it.each([
    ["projects", project],
    ["datasets", dataset],
    ["memberships", membership],
    ["points", adjustedPoint],
    ["observations", observation],
    ["imports", importSession],
    ["traverses", traverseRun],
    ["qaRuns", qaRun],
    ["qaIssues", qaIssue],
    ["exports", exportRecord],
    ["auditLog", auditEntry],
  ] as const)("%s: local -> cloud -> local is identical", (entity, record) => {
    const cloud = toCloudRecord(entity, record);
    expect(fromCloudRecord(entity, cloud)).toEqual(record);
  });

  it("carries adjusted origin and snake_case + ISO timestamps cloud-side", () => {
    const cloud = toCloudRecord("points", adjustedPoint);
    expect(cloud.origin).toBe("adjusted");
    expect(cloud.dataset_id).toBe(DATASET_ID);
    expect(cloud.elevation).toBeNull();
    expect(cloud.created_at).toBe(new Date(STAMP).toISOString());
  });

  it("puts audit datasetId inside cloud details and restores it", () => {
    const cloud = toCloudRecord("auditLog", auditEntry);
    expect(cloud.table_name).toBe("points");
    expect(cloud.actor).toBe(ACTOR);
    expect(cloud.details).toEqual({
      code: "ADJ-1",
      changeNote: "added point ADJ-1",
      datasetId: DATASET_ID,
    });
  });

  it("refuses a pre-adoption local-only audit row by name (D-114)", () => {
    const localOnly: AuditEntry = {
      ...auditEntry,
      actorId: LOCAL_USER_ID,
      localOnly: true,
    };
    expect(() => toCloudRecord("auditLog", localOnly)).toThrow(SyncError);
    try {
      toCloudRecord("auditLog", localOnly);
    } catch (caught) {
      expect((caught as SyncError).code).toBe("local-only-audit");
    }
    // Even without the flag, a local-user actor never converts.
    expect(() =>
      toCloudRecord("auditLog", { ...auditEntry, actorId: LOCAL_USER_ID }),
    ).toThrow(/local-only/);
  });

  it("refuses corrupt records by name instead of repairing them (§5.8)", () => {
    expect(() =>
      toCloudRecord("points", { ...adjustedPoint, easting: Number.NaN }),
    ).toThrow(/easting must be a finite number/);
    expect(() =>
      fromCloudRecord("points", {
        ...toCloudRecord("points", adjustedPoint),
        origin: "teleported",
      }),
    ).toThrow(/origin/);
    expect(() => fromCloudRecord("datasets", { id: DATASET_ID })).toThrow(
      SyncError,
    );
    expect(() =>
      toCloudRecord("datasets", { ...dataset, version: 0 }),
    ).toThrow(/version/);
  });

  it("does not alias nested JSON fields", () => {
    const cloud = toCloudRecord("datasets", dataset);
    (cloud.source as { kind: string }).kind = "mutated";
    expect(dataset.source.kind).toBe("total-station");
  });
});
