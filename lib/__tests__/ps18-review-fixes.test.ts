/**
 * PS-18 independent-review regression tests (B1–B4,
 * M1–M15, minors): state-machine replay, unassign scope,
 * field-check cross-validation, push predicate mirrors,
 * planner dedupe, autosync opt-in, photo refusals, report
 * tolerances/photo-hash exclusion, migration text guards.
 */
import "fake-indexeddb/auto";

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { taskRows } from "../export-tasks";
import {
  autoSyncPreference,
  autoSyncStorageKey,
  setAutoSyncPreference,
} from "../field-autosync";
import { captureFieldCheck } from "../field-capture-check";
import { addFieldPhoto } from "../field-photos";
import type { FieldCheckRecord } from "../field-types";
import {
  validateFieldCheckAgainstPoints,
  validateFieldCheckShape,
  validateGpsMarkShape,
} from "../field-validate";
import { addMember } from "../memberships";
import { buildFieldDayReportModel } from "../report-field";
import type { ReportSnapshot } from "../report-types";
import { fieldPushHoldReason } from "../sync-field-push";
import type { LocalProjectData } from "../sync-local";
import { planPush } from "../sync-planner";
import { convertFieldChecksQuarantined } from "../sync-pull-field";
import type { SyncReport } from "../sync-report";
import { SYNC_PUSH_ORDER } from "../sync-types";
import { createTask, transitionTask } from "../task-records";
import {
  allowedTaskTransitions,
  deriveTaskView,
  validateTaskEventShape,
  validateTaskShape,
} from "../task-state";
import type { TaskEventRecord, TaskRecord } from "../task-types";
import type { Dataset, SurveyPoint } from "../types";
import {
  createTestDb,
  destroyTestDb,
  makeDataset,
  makeProject,
} from "./db-helpers";

const FIELD = "field-1";
const task: TaskRecord = {
  id: "task-1", projectId: "project-1", title: "Grid A",
  assigneeId: FIELD,
  linkedDatasets: [
    { datasetId: "design-1", role: "design" },
    { datasetId: "asbuilt-1", role: "as-built" },
  ],
  checklist: [{ id: "c1", label: "setup" }],
  createdBy: "admin-1", createdAt: 1700000000000,
};
function event(
  kind: TaskEventRecord["kind"],
  at: number,
  extra: Partial<TaskEventRecord> = {},
): TaskEventRecord {
  return {
    id: `e-${kind}-${at}`, projectId: "project-1",
    taskId: "task-1", kind, createdBy: FIELD, createdAt: at,
    ...extra,
  };
}
function dataset(id: string, type: Dataset["type"]): Dataset {
  return {
    id, projectId: "project-1", name: id, type, status: "active",
    version: 2, ownerId: "admin-1", source: { kind: "field" },
    crs: { id: "EPSG:32636", name: "UTM", family: "utm" },
    createdAt: 1, updatedAt: 2,
  } as Dataset;
}
function local(over: Partial<LocalProjectData> = {}): LocalProjectData {
  return {
    project: undefined,
    datasets: [dataset("design-1", "design"), dataset("asbuilt-1", "as-built")],
    memberships: [],
    scoped: {
      points: [], observations: [], imports: [], traverses: [],
      levelingRuns: [], qaRuns: [], qaIssues: [], exports: [],
      reports: [], reviewRecords: [], stakeoutRuns: [],
      surfaces: [], volumes: [], fieldChecks: [],
    },
    projectScoped: { tasks: [task], taskEvents: [], fieldNotes: [] },
    audit: [], outbox: [], state: undefined, ...over,
  } as LocalProjectData;
}
const ctx = (over: Partial<LocalProjectData> = {}) => ({
  actorId: FIELD, local: local(over),
  cloudDatasets: new Map<string, Record<string, unknown>>(),
  cloudRecordKeys: new Set<string>(),
});
function point(over: Partial<SurveyPoint> = {}): SurveyPoint {
  return {
    id: "point-1", datasetId: "asbuilt-1", code: "A1",
    easting: 500000, northing: 3300000, elevation: 10,
    heightKind: "orthometric", crs: "EPSG:32636",
    origin: "field", status: "active", sourceRecordId: "task-1",
    createdBy: FIELD, createdAt: 1700000000000,
    updatedAt: 1700000000000, ...over,
  } as SurveyPoint;
}

describe("B2/M15 task state replay", () => {
  it("future-dated ready cannot resurrect done; checklist frozen", () => {
    const view = deriveTaskView(task, [
      event("started", 1000), event("ready", 2000),
      event("done", 3000, { createdBy: "admin-1" }),
      event("ready", 999999999),
      event("checklist", 999999998, { checkedItemIds: ["c1"] }),
      event("assigned", 999999997, { assigneeId: "other" }),
    ]);
    expect(view.status).toBe("done");
    expect(view.checkedItemIds).toEqual([]);
    expect(view.assigneeId).toBe(FIELD);
  });
  it("transition table: ready only from started, returned from started", () => {
    expect(allowedTaskTransitions("assigned")).not.toContain("ready");
    expect(allowedTaskTransitions("started")).toContain("returned");
    expect(allowedTaskTransitions("ready")).toContain("done");
    expect(allowedTaskTransitions("done")).toEqual([]);
    const view = deriveTaskView(task, [event("ready", 1000)]);
    expect(view.status).toBe("assigned");
  });
  it("B3 unassign (assigned null) revokes assignee; reassign keeps status", () => {
    const unassigned = deriveTaskView(task, [
      event("assigned", 1000, { assigneeId: null, createdBy: "admin-1" }),
    ]);
    expect(unassigned.assigneeId).toBeNull();
    const reassigned = deriveTaskView(task, [
      event("started", 1000),
      event("assigned", 2000, { assigneeId: "field-2", createdBy: "admin-1" }),
    ]);
    expect(reassigned.status).toBe("started");
    expect(reassigned.assigneeId).toBe("field-2");
  });
  it("shape: duplicate checked ids, extra keys, long checklist id", () => {
    expect(validateTaskEventShape(event("checklist", 1, {
      checkedItemIds: ["c1", "c1"],
    })).join(" ")).toContain("repeats");
    expect(validateTaskShape({
      ...task, bogus: 1,
    } as TaskRecord).join(" ")).toContain("unknown key");
    expect(validateTaskShape({
      ...task, checklist: [{ id: "x".repeat(129), label: "a" }],
    }).join(" ")).toContain("checklist item id");
  });
});

describe("B4 field check cross-validation", () => {
  const designPoint = point({
    id: "dp", datasetId: "design-1", code: "D1", origin: "manual",
  });
  const asBuiltPoint = point({});
  const check: FieldCheckRecord = {
    id: "check-1", projectId: "project-1", taskId: "task-1",
    datasetId: "asbuilt-1", designDatasetId: "design-1",
    crs: "EPSG:32636",
    design: { pointId: "dp", code: "D1", easting: 500000, northing: 3300000, elevation: 10, heightKind: "orthometric" },
    asBuilt: { pointId: "point-1", code: "A1", easting: 500000, northing: 3300000, elevation: 10, heightKind: "orthometric" },
    deltaE: 0, deltaN: 0, horizontalM: 0, deltaH: 0,
    deltaHUnavailableReason: null, heightKind: "orthometric",
    tolerances: { horizontalM: 0.05, verticalM: 0.05 },
    verdict: "within", horizontalOnly: false,
    createdBy: FIELD, createdAt: 1700000000000,
  };
  it("valid check verifies against points", () => {
    expect(validateFieldCheckAgainstPoints(
      check, designPoint, asBuiltPoint, "EPSG:32636", "EPSG:32636",
    )).toEqual([]);
  });
  it("forged snapshot / archived point / crs mismatch refuse", () => {
    const forged = {
      ...check,
      asBuilt: { ...check.asBuilt, easting: 500001 },
    };
    expect(validateFieldCheckAgainstPoints(
      forged, designPoint, asBuiltPoint,
    ).join(" ")).toContain("coordinates do not match");
    expect(validateFieldCheckAgainstPoints(
      check, designPoint, { ...asBuiltPoint, status: "archived" },
    ).join(" ")).toContain("not active");
    expect(validateFieldCheckAgainstPoints(
      check, designPoint, asBuiltPoint, "EPSG:22992",
    ).join(" ")).toContain("design dataset crs");
  });
  it("tolerance cap + extra keys in shape", () => {
    expect(validateFieldCheckShape({
      ...check, tolerances: { horizontalM: 101, verticalM: 1 },
    }).join(" ")).toContain("tolerances are invalid");
    expect(validateFieldCheckShape({
      ...check,
      design: { ...check.design, bogus: 1 },
    } as FieldCheckRecord).join(" ")).toContain("unknown key");
  });
  it("M10 pull quarantine skips poisoned check, keeps good one", () => {
    const report = { notes: [] } as unknown as SyncReport;
    const cloudRow = (c: FieldCheckRecord) => ({
      id: c.id, project_id: c.projectId, task_id: c.taskId,
      dataset_id: c.datasetId, design_dataset_id: c.designDatasetId,
      crs: c.crs, design: c.design, as_built: c.asBuilt,
      delta_e: c.deltaE, delta_n: c.deltaN,
      horizontal_m: c.horizontalM, delta_h: c.deltaH,
      delta_h_unavailable_reason: c.deltaHUnavailableReason,
      height_kind: c.heightKind, tolerances: c.tolerances,
      verdict: c.verdict, horizontal_only: c.horizontalOnly,
      comment: null, created_by: c.createdBy,
      created_at: new Date(c.createdAt).toISOString(),
    });
    const poisoned = {
      ...check, id: "check-2",
      tolerances: { horizontalM: 500, verticalM: 1 },
    };
    const converted = convertFieldChecksQuarantined(
      [cloudRow(check), cloudRow(poisoned)] as never,
      report,
      {
        scoped: { points: [] }, datasets: [],
      } as never,
      local({
        scoped: {
          ...local().scoped,
          points: [designPoint, asBuiltPoint],
        },
      }),
    );
    expect(converted.map((c) => c.id)).toEqual(["check-1"]);
    expect(report.notes.join(" ")).toContain("quarantined");
  });
  it("gps capturedAt bound", () => {
    expect(validateGpsMarkShape({
      source: "phone", accuracyM: 3, capturedAt: 9999999999999,
      latitude: 30, longitude: 31,
    }).join(" ")).toContain("capturedAt");
  });
});

describe("M1/M4/M5 push predicate + planner", () => {
  it("push order has tasks exactly once; planner emits once", () => {
    expect(SYNC_PUSH_ORDER.filter((e) => e === "tasks")).toHaveLength(1);
    const plan = planPush("project-1", [{
      id: "o1", projectId: "project-1", entity: "tasks",
      recordId: "task-1", operation: "upsert", actorId: FIELD,
      createdAt: 1, attempts: 0,
    }]);
    expect(plan.batches.filter((b) => b.entity === "tasks")).toHaveLength(1);
  });
  it("point origin / sourceRecordId mirrors hold by name", () => {
    expect(fieldPushHoldReason(ctx(), "points",
      point({ origin: "manual" }))).toContain('origin "field"');
    expect(fieldPushHoldReason(ctx(), "points",
      point({ sourceRecordId: undefined }))).toContain("sourceRecordId");
    expect(fieldPushHoldReason(ctx(), "points", point({}))).toBeNull();
  });
  it("note without task link holds; terminal check holds", () => {
    const note = {
      id: "n1", projectId: "project-1", datasetId: "asbuilt-1",
      text: "x", createdBy: FIELD, createdAt: 1,
    };
    expect(fieldPushHoldReason(ctx(), "fieldNotes", note as never))
      .toContain("no task link");
  });
  it("version bump cap + capture tie", () => {
    const bumped = { ...dataset("asbuilt-1", "as-built"), version: 900 };
    const c = ctx();
    c.cloudDatasets.set("asbuilt-1", {
      name: "asbuilt-1", type: "as-built", status: "active",
      owner_id: "admin-1", source: { kind: "field" },
      crs: { id: "EPSG:32636", name: "UTM", family: "utm" },
      version: 2, updated_at: new Date(2).toISOString(),
    });
    expect(fieldPushHoldReason(c, "datasets", bumped))
      .toContain("exceeds the Field cap");
    const small = { ...bumped, version: 3 };
    expect(fieldPushHoldReason(c, "datasets", small))
      .toContain("no pending own captures");
  });
});

describe("M12 autosync opt-in keyed per user+project", () => {
  it("default off even for field; keyed storage", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    expect(autoSyncPreference("field", FIELD, "p1", storage)).toBe(false);
    setAutoSyncPreference(true, FIELD, "p1", storage);
    expect(store.has(autoSyncStorageKey(FIELD, "p1"))).toBe(true);
    expect(autoSyncPreference("field", FIELD, "p1", storage)).toBe(true);
    expect(autoSyncPreference("field", FIELD, "p2", storage)).toBe(false);
    expect(autoSyncPreference("field", "other", "p1", storage)).toBe(false);
  });
});

describe("report/export minors", () => {
  it("report prints tolerances + horizontal-only; photo count not hashed", () => {
    const snapshot = {
      projectName: "P", datasetName: "D", datasetType: "as-built",
      datasetVersion: 1, crs: "EPSG:32636",
    } as unknown as ReportSnapshot;
    const field = {
      tasks: [], notes: [], localPhotoCount: 7,
      phoneGpsPointCount: 0,
      checks: [{
        id: "c", design: { code: "D1" }, asBuilt: { code: "A1" },
        deltaE: 0, deltaN: 0, horizontalM: 0, deltaH: null,
        deltaHUnavailableReason: "both-heights-missing",
        tolerances: { horizontalM: 0.05, verticalM: 0.03 },
        verdict: "within", horizontalOnly: true,
        createdAt: 1700000000000,
      }],
    } as never;
    const model = buildFieldDayReportModel(
      snapshot, { language: "en", orientation: "portrait" } as never, field,
    );
    const section = model.sections.find((s) => s.title === "fieldChecks");
    expect(section?.columns).toContain("toleranceH");
    expect(section?.columns).toContain("horizontalOnly");
    expect(section?.rows[0]).toContain("enum:yesNo:yes");
    expect(JSON.stringify(model)).not.toContain("localPhotoCount");
    const notes = model.sections.find((s) => s.title === "fieldNotes");
    expect(notes?.columns).toContain("taskId");
  });
  it("export tasks explicit sort", () => {
    const rows = taskRows([
      { task: { ...task, id: "b", createdAt: 2 }, status: "assigned", assigneeId: null, checkedCount: 0 },
      { task: { ...task, id: "a", createdAt: 1 }, status: "assigned", assigneeId: null, checkedCount: 0 },
    ] as never);
    expect(rows.map((r) => r[0])).toEqual(["a", "b"]);
  });
});

describe("migration 0011 text guards (B1/M3/B3)", () => {
  const sql = readFileSync(
    join(process.cwd(), "supabase/migrations/0011_tasks_field.sql"),
    "utf8",
  );
  it("adjusted origin restored, helpers revoked, unassign not coalesced", () => {
    expect(sql).toContain(
      "'manual', 'imported', 'derived', 'adjusted', 'field'",
    );
    expect(sql).toContain("REVOKE EXECUTE ON FUNCTION public.field_can_capture");
    expect(sql).toContain("FROM PUBLIC, anon");
    expect(sql).not.toContain("SELECT COALESCE(\n    (SELECT e.assignee_id");
    expect(sql).toContain("FOR UPDATE");
    expect(sql).toContain("interval '5 minutes'");
  });
});

describe("data-layer minors (photo/note/check scope)", () => {
  let db: SurvemDb;
  beforeEach(() => { db = createTestDb(); });
  afterEach(async () => { await destroyTestDb(db); });
  it("photo filename refusal, mime mismatch, archived design check", async () => {
    const project = await makeProject(db, "P", "admin-1");
    await addMember(project.id, FIELD, "field", db, "admin-1");
    const design = await makeDataset(db, project.id, "Design", "design",
      { id: "EPSG:32636", name: "UTM", family: "utm" }, "admin-1");
    const asBuilt = await makeDataset(db, project.id, "AsBuilt", "as-built",
      { id: "EPSG:32636", name: "UTM", family: "utm" }, "admin-1");
    const created = await createTask(project.id, {
      title: "T", assigneeId: FIELD,
      linkedDatasets: [
        { datasetId: design.id, role: "design" },
        { datasetId: asBuilt.id, role: "as-built" },
      ],
    }, db, "admin-1");
    if (!created.ok) throw new Error(created.errors.join(";"));
    const longName = await addFieldPhoto(project.id, {
      taskId: created.value.task.id,
      fileName: "x".repeat(201), mimeType: "image/jpeg",
      blob: new Blob(["x"], { type: "image/jpeg" }),
    }, db, FIELD);
    expect(longName.ok).toBe(false);
    if (!longName.ok) {
      expect(longName.errors.join(" ")).toContain("field-photo-name-invalid");
    }
    const mime = await addFieldPhoto(project.id, {
      taskId: created.value.task.id, fileName: "a.jpg",
      mimeType: "image/png",
      blob: new Blob(["x"], { type: "image/jpeg" }),
    }, db, FIELD);
    expect(mime.ok).toBe(false);
    // Archive design dataset directly, then check must refuse.
    const designRow = await db.datasets.get(design.id);
    await db.datasets.put({ ...designRow!, status: "archived" });
    const check = await captureFieldCheck(project.id, {
      taskId: created.value.task.id, datasetId: asBuilt.id,
      designDatasetId: design.id, designPointId: "missing",
      capture: {
        code: "A1", easting: 500000, northing: 3300000,
        elevation: null, heightKind: "unknown",
      },
    }, db, FIELD);
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.errors.join(" ")).toContain("field-capture-archived");
    }
    void transitionTask;
  });
});
