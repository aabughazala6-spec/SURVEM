/**
 * PS-18 field/tasks tests: task lifecycle + permissions,
 * capture scope (D-230/D-235), light check (D-237), GPS
 * (D-238), photos (D-239/D-245), archived freeze (D-247).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { captureFieldPoint } from "../field-capture";
import {
  addFieldNote,
  captureFieldCheck,
} from "../field-capture-check";
import { phoneGpsProposal } from "../field-gps";
import { addFieldPhoto, listFieldPhotos } from "../field-photos";
import { addMember } from "../memberships";
import { createPoint } from "../points";
import { createTask, listTasks, transitionTask } from "../task-records";
import type { CrsDescriptor } from "../types";
import {
  createTestDb,
  destroyTestDb,
  makeDataset,
  makeProject,
} from "./db-helpers";

const UTM: CrsDescriptor = {
  id: "EPSG:32636",
  name: "WGS 84 / UTM zone 36N",
  family: "utm",
};
const ADMIN = "user-1";
const FIELD = "field-1";
const FIELD2 = "field-2";

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

async function setup() {
  const project = await makeProject(db, "Field Project", ADMIN);
  await addMember(project.id, FIELD, "field", db, ADMIN);
  await addMember(project.id, FIELD2, "field", db, ADMIN);
  const design = await makeDataset(db, project.id, "Design", "design", UTM, ADMIN);
  const asBuilt = await makeDataset(db, project.id, "AsBuilt", "as-built", UTM, ADMIN);
  const task = await createTask(
    project.id,
    {
      title: "Stake grid A",
      assigneeId: FIELD,
      linkedDatasets: [
        { datasetId: design.id, role: "design" },
        { datasetId: asBuilt.id, role: "as-built" },
      ],
      checklistLabels: ["setup", "check"],
    },
    db,
    ADMIN,
  );
  if (!task.ok) throw new Error(task.errors.join("; "));
  return { project, design, asBuilt, task: task.value };
}

describe("PS-18 tasks (D-233/D-234)", () => {
  it("derives status/assignee/checklist from events", async () => {
    const { project, task } = await setup();
    expect(task.status).toBe("assigned");
    const started = await transitionTask(
      project.id, task.task.id, { kind: "started" }, db, FIELD,
    );
    expect(started.ok).toBe(true);
    const itemId = task.task.checklist[0].id;
    const checked = await transitionTask(
      project.id, task.task.id,
      { kind: "checklist", checkedItemIds: [itemId] }, db, FIELD,
    );
    expect(checked.ok && checked.value.checkedItemIds).toEqual([itemId]);
    const ready = await transitionTask(
      project.id, task.task.id, { kind: "ready" }, db, FIELD,
    );
    expect(ready.ok && ready.value.status).toBe("ready");
    const returned = await transitionTask(
      project.id, task.task.id,
      { kind: "returned", comment: "redo B2" }, db, ADMIN,
    );
    expect(returned.ok && returned.value.status).toBe("returned");
    const list = await listTasks(project.id, db, ADMIN);
    expect(list.ok && list.value[0].events.length).toBe(4);
  });

  it("refuses field create/done, unassigned transitions, commentless return", async () => {
    const { project, task } = await setup();
    const create = await createTask(
      project.id, { title: "Nope" }, db, FIELD,
    );
    expect(create.ok).toBe(false);
    const done = await transitionTask(
      project.id, task.task.id, { kind: "done" }, db, FIELD,
    );
    expect(done.ok).toBe(false);
    const other = await transitionTask(
      project.id, task.task.id, { kind: "started" }, db, FIELD2,
    );
    expect(other.ok).toBe(false);
    if (!other.ok) expect(other.errors.join(" ")).toContain("field-not-assigned");
    await transitionTask(project.id, task.task.id, { kind: "started" }, db, FIELD);
    await transitionTask(project.id, task.task.id, { kind: "ready" }, db, FIELD);
    const returned = await transitionTask(
      project.id, task.task.id, { kind: "returned" }, db, ADMIN,
    );
    expect(returned.ok).toBe(false);
  });

  it("terminal tasks refuse further transitions", async () => {
    const { project, task } = await setup();
    await transitionTask(project.id, task.task.id, { kind: "started" }, db, FIELD);
    await transitionTask(project.id, task.task.id, { kind: "ready" }, db, FIELD);
    const done = await transitionTask(
      project.id, task.task.id, { kind: "done" }, db, ADMIN,
    );
    expect(done.ok).toBe(true);
    const again = await transitionTask(
      project.id, task.task.id, { kind: "started" }, db, FIELD,
    );
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.errors.join(" ")).toContain("task-terminal");
  });
});

describe("PS-18 capture (D-230/D-235/D-237)", () => {
  it("captures own point offline with outbox + audit, bumps version", async () => {
    const { project, asBuilt, task } = await setup();
    const before = (await db.datasets.get(asBuilt.id))?.version;
    const result = await captureFieldPoint(
      project.id,
      {
        taskId: task.task.id, datasetId: asBuilt.id, code: "A1",
        easting: 500000, northing: 3300000, elevation: 10,
        heightKind: "orthometric",
      },
      db, FIELD,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.origin).toBe("field");
      expect(result.value.sourceRecordId).toBe(task.task.id);
    }
    expect((await db.datasets.get(asBuilt.id))?.version).toBe((before ?? 0) + 1);
    const outbox = await db.syncOutbox.where("projectId").equals(project.id).toArray();
    expect(outbox.some((e) => e.entity === "points")).toBe(true);
    const audit = await db.auditLog.where("projectId").equals(project.id).toArray();
    expect(audit.some((a) => a.action === "field.capture")).toBe(true);
  });

  it("refuses design dataset, unassigned field, code clash", async () => {
    const { project, design, asBuilt, task } = await setup();
    const designCapture = await captureFieldPoint(
      project.id,
      {
        taskId: task.task.id, datasetId: design.id, code: "X1",
        easting: 500000, northing: 3300000, elevation: null,
        heightKind: "unknown",
      },
      db, FIELD,
    );
    expect(designCapture.ok).toBe(false);
    const other = await captureFieldPoint(
      project.id,
      {
        taskId: task.task.id, datasetId: asBuilt.id, code: "X2",
        easting: 500000, northing: 3300000, elevation: null,
        heightKind: "unknown",
      },
      db, FIELD2,
    );
    expect(other.ok).toBe(false);
  });

  it("light check computes deviation + verdict immediately", async () => {
    const { project, design, asBuilt, task } = await setup();
    const designPoint = await createPoint(
      project.id, design.id,
      {
        code: "D1", easting: 500000, northing: 3300000,
        elevation: 10, heightKind: "orthometric", crs: "EPSG:32636",
      },
      db, ADMIN,
    );
    if (!designPoint.ok) throw new Error(designPoint.errors.join("; "));
    const outcome = await captureFieldCheck(
      project.id,
      {
        taskId: task.task.id, datasetId: asBuilt.id,
        designDatasetId: design.id,
        designPointId: designPoint.value.id,
        capture: {
          code: "A1", easting: 500000.03, northing: 3300000.04,
          elevation: 10.02, heightKind: "orthometric",
        },
        tolerances: { horizontalM: 0.051, verticalM: 0.05 },
      },
      db, FIELD,
    );
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.value.check.horizontalM).toBeCloseTo(0.05, 9);
      expect(outcome.value.check.verdict).toBe("within");
      expect(outcome.value.asBuiltPoint.origin).toBe("field");
    }
  });

  it("notes link assigned task; photos local-only with caps", async () => {
    const { project, task } = await setup();
    const note = await addFieldNote(
      project.id, { taskId: task.task.id, text: "windy" }, db, FIELD,
    );
    expect(note.ok).toBe(true);
    const photo = await addFieldPhoto(
      project.id,
      {
        taskId: task.task.id, fileName: "a.jpg",
        mimeType: "image/jpeg",
        blob: new Blob(["x"], { type: "image/jpeg" }),
      },
      db, FIELD,
    );
    expect(photo.ok && photo.value.syncState).toBe("local-only");
    const listed = await listFieldPhotos(project.id, task.task.id, db, FIELD);
    expect(listed.ok && listed.value.length).toBe(1);
    const outbox = await db.syncOutbox.where("projectId").equals(project.id).toArray();
    expect(outbox.some((e) => String(e.entity).includes("photo"))).toBe(false);
    const tooBig = await addFieldPhoto(
      project.id,
      {
        taskId: task.task.id, fileName: "b.jpg",
        mimeType: "image/jpeg",
        blob: new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], { type: "image/jpeg" }),
      },
      db, FIELD,
    );
    expect(tooBig.ok).toBe(false);
    if (!tooBig.ok) {
      expect(tooBig.errors.join(" ")).toContain("field-photo-too-large");
    }
  });
});

describe("PS-18 phone GPS (D-238/D-99)", () => {
  it("converts WGS84 to UTM and records accuracy", () => {
    const proposal = phoneGpsProposal(
      {
        latitude: 30.0444, longitude: 31.2357,
        accuracyM: 4.5, capturedAt: 1700000000000,
      },
      "EPSG:32636",
    );
    expect(proposal.ok).toBe(true);
    if (proposal.ok) {
      expect(proposal.value.gps.accuracyM).toBe(4.5);
      expect(proposal.value.easting).toBeGreaterThan(300000);
      expect(proposal.value.easting).toBeLessThan(400000);
    }
  });

  it("blocks Egypt 1907 by name", () => {
    const proposal = phoneGpsProposal(
      {
        latitude: 30.0444, longitude: 31.2357,
        accuracyM: 4.5, capturedAt: 1700000000000,
      },
      "EPSG:22992",
    );
    expect(proposal.ok).toBe(false);
    if (!proposal.ok) {
      expect(proposal.errors.join(" ")).toContain(
        "field-gps-egypt1907-blocked",
      );
    }
  });
});
