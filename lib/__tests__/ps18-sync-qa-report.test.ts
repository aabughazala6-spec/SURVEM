/**
 * PS-18 sync predicate (D-230 forgery matrix), QA check 14
 * (D-242), report 8 (D-243), export tasks (D-243),
 * converters, PWA shell (D-229/D-232).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TASK_COLUMNS, taskRows } from "../export-tasks";
import { checkFieldHandoff } from "../qa-checks-field";
import type { QaDatasetSnapshot } from "../qa-types";
import { buildFieldDayReportModel } from "../report-field";
import type { ReportSnapshot } from "../report-types";
import {
  fieldCheckFromCloud,
  fieldCheckToCloud,
  taskEventFromCloud,
  taskEventToCloud,
  taskRecordFromCloud,
  taskRecordToCloud,
} from "../sync-convert-field";
import { fieldPushHoldReason } from "../sync-field-push";
import type { LocalProjectData } from "../sync-local";
import type { TaskRecord } from "../task-types";
import type { Dataset, SurveyPoint } from "../types";

const FIELD = "field-1";
const task: TaskRecord = {
  id: "task-1",
  projectId: "project-1",
  title: "Grid A",
  assigneeId: FIELD,
  linkedDatasets: [
    { datasetId: "design-1", role: "design" },
    { datasetId: "asbuilt-1", role: "as-built" },
  ],
  checklist: [{ id: "c1", label: "setup" }],
  createdBy: "admin-1",
  createdAt: 1700000000000,
};

function dataset(id: string, type: Dataset["type"]): Dataset {
  return {
    id, projectId: "project-1", name: id, type,
    status: "active", version: 2, ownerId: "admin-1",
    source: { kind: "field" }, createdAt: 1, updatedAt: 2,
  } as Dataset;
}

function local(): LocalProjectData {
  return {
    project: undefined,
    datasets: [dataset("design-1", "design"), dataset("asbuilt-1", "as-built")],
    memberships: [],
    scoped: {
      points: [], observations: [], imports: [], traverses: [],
      levelingRuns: [], qaRuns: [], qaIssues: [], exports: [],
      reports: [], reviewRecords: [], stakeoutRuns: [],
      surfaces: [], volumes: [], pointClouds: [], cloudProducts: [], fieldChecks: [],
    },
    projectScoped: { tasks: [task], taskEvents: [], fieldNotes: [] },
    audit: [], outbox: [], state: undefined,
  } as LocalProjectData;
}

function point(overrides: Partial<SurveyPoint>): SurveyPoint {
  return {
    id: "point-1", datasetId: "asbuilt-1", code: "A1",
    easting: 1, northing: 2, elevation: null,
    heightKind: "unknown", crs: "EPSG:32636",
    origin: "field", status: "active", sourceRecordId: "task-1",
    createdBy: FIELD, createdAt: 1700000000000,
    updatedAt: 1700000000000, ...overrides,
  } as SurveyPoint;
}

const ctx = () => ({
  actorId: FIELD,
  local: local(),
  cloudDatasets: new Map<string, Record<string, unknown>>(),
  cloudRecordKeys: new Set<string>(),
});

describe("D-230 field push predicate", () => {
  it("allows own capture in assigned as-built dataset", () => {
    expect(fieldPushHoldReason(ctx(), "points", point({}))).toBeNull();
  });
  it("refuses design dataset, others' records, approval, tasks", () => {
    expect(
      fieldPushHoldReason(ctx(), "points", point({ datasetId: "design-1" })),
    ).toContain("never design");
    expect(
      fieldPushHoldReason(ctx(), "points", point({ createdBy: "other" })),
    ).toContain("only its own work");
    expect(
      fieldPushHoldReason(ctx(), "reviewRecords", point({})),
    ).not.toBeNull();
    expect(fieldPushHoldReason(ctx(), "tasks", task)).toContain(
      "Admin/Engineer",
    );
    expect(
      fieldPushHoldReason(ctx(), "stakeoutRuns", point({})),
    ).not.toBeNull();
    expect(
      fieldPushHoldReason(ctx(), "memberships", point({})),
    ).not.toBeNull();
  });
  it("refuses office task-event kinds and unassigned events", () => {
    const done = {
      id: "e1", projectId: "project-1", taskId: "task-1",
      kind: "done", createdBy: FIELD, createdAt: 1700000001000,
    };
    expect(
      fieldPushHoldReason(ctx(), "taskEvents", done as never),
    ).toContain("Admin/Engineer only");
    const started = { ...done, kind: "started" };
    expect(
      fieldPushHoldReason(ctx(), "taskEvents", started as never),
    ).toBeNull();
  });
});

describe("QA field-handoff (D-242)", () => {
  const base = {
    datasetCrs: "EPSG:32636", datasetType: "as-built",
    datasetVersion: 1, latestStakeoutRun: null,
    latestSurface: null, latestVolume: null,
    points: [], observations: [], traverseRuns: [],
    levelingRuns: [], archivedPointIds: [],
    archivedCounts: { points: 0, observations: 0 },
  } as unknown as QaDatasetSnapshot;

  it("skips declared when no field state", () => {
    const outcome = checkFieldHandoff({ ...base, fieldHandoff: null });
    expect(outcome.status).toBe("skipped");
  });
  it("warns ready-without-evidence and outside-without-comment", () => {
    const outcome = checkFieldHandoff({
      ...base,
      fieldHandoff: {
        tasks: [{
          taskId: "task-1", title: "Grid A", status: "ready",
          assigneeId: FIELD, checkCount: 0, capturedPointCount: 0,
        }],
        checks: [{
          id: "check-1", verdict: "outside", horizontalM: 0.2,
          deltaH: null, tolerances: { horizontalM: 0.05, verticalM: 0.05 },
          design: { code: "D1" },
        } as never],
        notes: [],
      },
    });
    expect(outcome.status).toBe("warning");
    expect(outcome.issues.length).toBe(2);
  });
});

describe("report field-day + export tasks (D-243)", () => {
  it("builds deterministic model with declared warnings", () => {
    const snapshot = {
      projectName: "P", datasetName: "AB", datasetType: "as-built",
      datasetStatus: "active", datasetVersion: 3, crs: "EPSG:32636",
      points: [], qaRun: null, qaIssues: [], traverseRun: null,
      levelingRun: null,
    } as unknown as ReportSnapshot;
    const model = buildFieldDayReportModel(
      snapshot,
      {
        reportType: "field-day", sourceRecordId: null,
        language: "ar", includeArchived: false,
        orientation: "portrait",
      },
      {
        tasks: [{
          id: "task-1", title: "Grid A", status: "ready",
          assigneeId: FIELD, checkedCount: 1, checklistCount: 1,
          dueAt: null, createdAt: 1700000000000,
        }],
        checks: [], notes: [], localPhotoCount: 2,
        phoneGpsPointCount: 1,
      },
    );
    expect(model.warnings).toContain("field-photos-local");
    expect(model.warnings).toContain("field-phone-gps");
    expect(model.recordCount).toBe(1);
  });

  it("task rows are deterministic tabular cells", () => {
    const rows = taskRows([{
      task, status: "assigned", assigneeId: FIELD, checkedCount: 0,
    }]);
    expect(rows[0].length).toBe(TASK_COLUMNS.length);
    expect(rows[0][1]).toBe("Grid A");
  });
});

describe("converters round-trip", () => {
  it("task + event survive cloud shape", () => {
    expect(taskRecordFromCloud(taskRecordToCloud(task))).toEqual(task);
    const event = {
      id: "e1", projectId: "project-1", taskId: "task-1",
      kind: "checklist" as const, checkedItemIds: ["c1"],
      createdBy: FIELD, createdAt: 1700000001000,
    };
    expect(taskEventFromCloud(taskEventToCloud(event))).toEqual(event);
  });
  it("field check survives cloud shape", () => {
    const check = {
      id: "check-1", projectId: "project-1", taskId: "task-1",
      datasetId: "asbuilt-1", designDatasetId: "design-1",
      crs: "EPSG:32636",
      design: {
        pointId: "d1", code: "D1", easting: 0, northing: 0,
        elevation: 10, heightKind: "orthometric" as const,
      },
      asBuilt: {
        pointId: "a1", code: "A1", easting: 0.03, northing: 0.04,
        elevation: 10.02, heightKind: "orthometric" as const,
      },
      deltaE: 0.03, deltaN: 0.04, horizontalM: 0.05,
      deltaH: 0.02, deltaHUnavailableReason: null,
      heightKind: "orthometric" as const,
      tolerances: { horizontalM: 0.051, verticalM: 0.05 },
      verdict: "within" as const, horizontalOnly: false,
      createdBy: FIELD, createdAt: 1700000001000,
    };
    expect(fieldCheckFromCloud(fieldCheckToCloud(check))).toEqual(check);
  });
});

describe("PWA shell (D-229/D-232)", () => {
  it("manifest is installable and worker caches shell only", () => {
    const root = join(__dirname, "..", "..");
    const manifest = JSON.parse(
      readFileSync(join(root, "public/manifest.webmanifest"), "utf8"),
    ) as { start_url: string; display: string; icons: unknown[] };
    expect(manifest.start_url).toBe("/field");
    expect(manifest.display).toBe("standalone");
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
    const sw = readFileSync(join(root, "public/sw.js"), "utf8");
    expect(sw).toContain("SKIP_WAITING");
    expect(sw).toContain("/rest/");
    expect(sw).not.toContain("supabase.co");
  });
});
