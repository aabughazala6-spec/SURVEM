/**
 * PS-10 independent-review BLOCKER proofs (B1–B5).
 * Mock cloud simulates PostgREST timestamp spelling and the
 * live no-update-policy / archived refusals (B4), so these
 * pass only if the engine behaviour is live-safe.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_EXPORT_PARAMETERS } from "../export-types";
import { addMember } from "../memberships";
import { DEFAULT_QA_PARAMETERS } from "../qa-types";
import { createPoint } from "../points";
import { createProject } from "../projects";
import { adoptProject, listAdoptableProjects } from "../sync-adoption";
import { executeSyncProject } from "../sync-engine";
import { forcePushDataset } from "../sync-resolve";
import type { SurvemDb } from "../db";
import {
  TEST_CRS,
  TEST_CRS_ID,
  createTestDb,
  destroyTestDb,
} from "./db-helpers";
import {
  ADMIN,
  ENGINEER,
  MockCloud,
  seedProject,
} from "./sync-engine-helpers";

let db: SurvemDb;
let cloud: MockCloud;

beforeEach(() => {
  db = createTestDb();
  cloud = new MockCloud();
  cloud.actorId = ADMIN;
});
afterEach(async () => {
  await destroyTestDb(db);
});

async function addPoint(projectId: string, datasetId: string, code: string, actor = ADMIN) {
  const result = await createPoint(
    projectId,
    datasetId,
    {
      code,
      easting: 500_100,
      northing: 1_000_100,
      elevation: null,
      heightKind: "unknown",
      crs: TEST_CRS_ID,
    },
    db,
    actor,
  );
  if (!result.ok) throw new Error(result.errors.join("; "));
  return result.value;
}

describe("B1: sync state advances only for confirmed datasets", () => {
  it("failed child push keeps prior version/fingerprint; resume settles", async () => {
    const { project, dataset } = await seedProject(db);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    const before = (await db.syncState.get(project.id))?.datasets[0];
    expect(before?.fingerprint).toBeDefined();

    await addPoint(project.id, dataset.id, "P-002");
    cloud.failTable = "points";
    const failed = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(failed.ok && failed.value.status).toBe("partial");
    const afterFail = (await db.syncState.get(project.id))?.datasets[0];
    expect(afterFail?.lastSyncedVersion).toBe(before?.lastSyncedVersion);
    expect(afterFail?.fingerprint).toBe(before?.fingerprint);
    // Dataset row itself confirmed: partial marker, not advancement.
    expect(afterFail?.partialPush).toBeDefined();

    cloud.failTable = null;
    const resumed = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(resumed.ok && resumed.value.status).toBe("completed");
    expect(resumed.ok && resumed.value.pendingAfter).toBe(0);
    expect(cloud.rows("points")).toHaveLength(2);
    const settled = (await db.syncState.get(project.id))?.datasets[0];
    expect(settled?.lastSyncedVersion).toBeGreaterThan(
      before?.lastSyncedVersion ?? 0,
    );
    expect(settled?.partialPush).toBeUndefined();
  });

  it("failed dataset-row push and cancellation keep prior state exactly", async () => {
    const { project, dataset } = await seedProject(db);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    const before = (await db.syncState.get(project.id))?.datasets[0];

    await addPoint(project.id, dataset.id, "P-002");
    cloud.failTable = "datasets";
    const failed = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(failed.ok && failed.value.status).toBe("partial");
    const afterFail = (await db.syncState.get(project.id))?.datasets[0];
    expect(afterFail?.lastSyncedVersion).toBe(before?.lastSyncedVersion);
    expect(afterFail?.fingerprint).toBe(before?.fingerprint);
    expect(afterFail?.partialPush).toBeUndefined();

    cloud.failTable = null;
    const controller = new AbortController();
    controller.abort();
    const cancelled = await executeSyncProject(
      db, cloud, project.id, ADMIN, "sync",
      { signal: controller.signal },
    );
    expect(cancelled.ok && cancelled.value.status).toBe("cancelled");
    const afterCancel = (await db.syncState.get(project.id))?.datasets[0];
    expect(afterCancel?.lastSyncedVersion).toBe(before?.lastSyncedVersion);
    expect(afterCancel?.fingerprint).toBe(before?.fingerprint);
  });
});

describe("B2: force-push discipline", () => {
  async function conflicted() {
    const seeded = await seedProject(db);
    await executeSyncProject(db, cloud, seeded.project.id, ADMIN, "sync");
    const cloudDataset = cloud.rows("datasets")[0] as Record<string, unknown>;
    cloudDataset.version = Number(cloudDataset.version) + 5;
    await addPoint(seeded.project.id, seeded.dataset.id, "P-LOCAL");
    return seeded;
  }

  it("refuses force-push without a declared conflict", async () => {
    const { project, dataset } = await seedProject(db);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    const forced = await forcePushDataset(db, cloud, project.id, dataset.id, ADMIN);
    expect(forced.ok).toBe(false);
    if (!forced.ok) expect(forced.errors[0]).toContain("not in a declared conflict");
  });

  it("held records keep intents, report is not completed, audit carries both originals", async () => {
    const { project, dataset } = await conflicted();
    await addMember(project.id, ENGINEER, "engineer", db, ADMIN);
    // Engineer-created record: admin force-push must hold it
    // (creator insert policy), not clear its intent.
    await addPoint(project.id, dataset.id, "P-ENG", ENGINEER);
    const localBefore = await db.datasets.get(dataset.id);
    const forced = await forcePushDataset(db, cloud, project.id, dataset.id, ADMIN);
    expect(forced.ok).toBe(true);
    if (!forced.ok) return;
    expect(forced.value.status).not.toBe("completed");
    expect(forced.value.held.some((held) => held.reason.includes("creator"))).toBe(true);
    const pending = await db.syncOutbox.toArray();
    expect(pending.some((entry) => entry.entity === "points")).toBe(true);
    expect(cloud.rows("points").some((row) => row.code === "P-ENG")).toBe(false);
    const audit = (await db.auditLog.toArray()).find(
      (entry) => entry.action === "sync.force-push",
    );
    expect(audit?.details?.originalLocalVersion).toBe(localBefore?.version);
    expect(typeof audit?.details?.originalCloudVersion).toBe("number");
    expect(
      Number(audit?.details?.originalCloudVersion),
    ).toBeGreaterThan(Number(audit?.details?.originalLocalVersion));
  });
});

describe("B3: first-sync scan for all projects", () => {
  it("pre-v9 records without intents/state push instead of false-synced", async () => {
    const stamp = 1_700_000_000_000;
    const projectId = crypto.randomUUID();
    const datasetId = crypto.randomUUID();
    await db.projects.add({
      id: projectId, name: "Pre-v9", status: "active",
      createdBy: ADMIN, createdAt: stamp, updatedAt: stamp,
    });
    await db.memberships.add({
      id: crypto.randomUUID(), projectId, userId: ADMIN,
      role: "admin", createdAt: stamp, updatedAt: stamp,
    });
    await db.datasets.add({
      id: datasetId, projectId, name: "Old Field", type: "field",
      status: "active", version: 3, ownerId: ADMIN,
      source: { kind: "total-station" }, crs: TEST_CRS,
      createdAt: stamp, updatedAt: stamp,
    });
    await db.points.add({
      id: crypto.randomUUID(), datasetId, code: "OLD-1",
      easting: 500_000, northing: 1_000_000, elevation: 100,
      heightKind: "orthometric", crs: TEST_CRS_ID, origin: "manual",
      status: "active", createdBy: ADMIN,
      createdAt: stamp, updatedAt: stamp,
    });
    expect(await db.syncOutbox.count()).toBe(0);
    const result = await executeSyncProject(db, cloud, projectId, ADMIN, "sync");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.notes.join(" ")).toContain("first-sync scan");
    expect(result.value.pendingAfter).toBe(0);
    expect(cloud.rows("projects")).toHaveLength(1);
    expect(cloud.rows("datasets")).toHaveLength(1);
    expect(cloud.rows("points")).toHaveLength(1);
  });

  it("a record appearing without intent in a confirmed dataset is scanned", async () => {
    const { project, dataset } = await seedProject(db);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    await db.points.add({
      id: crypto.randomUUID(), datasetId: dataset.id, code: "SNEAK-1",
      easting: 500_200, northing: 1_000_200, elevation: null,
      heightKind: "unknown", crs: TEST_CRS_ID, origin: "manual",
      status: "active", createdBy: ADMIN,
      createdAt: Date.now(), updatedAt: Date.now(),
    });
    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(result.ok && result.value.pendingAfter).toBe(0);
    expect(cloud.rows("points").some((row) => row.code === "SNEAK-1")).toBe(true);
  });
});

describe("B4: idempotent re-push against live-shaped refusals", () => {
  it("identical qa/exports/audit/archived rows confirm without rewrite", async () => {
    const { project, dataset, point } = await seedProject(db);
    const stamp = Date.now();
    await db.qaRuns.add({
      id: crypto.randomUUID(), datasetId: dataset.id, name: "QA-B4",
      datasetVersion: 1, crs: TEST_CRS_ID, units: { distance: "metres" },
      parameters: DEFAULT_QA_PARAMETERS,
      examined: { points: 1, observations: 1, traverseRuns: 0, levelingRuns: 0, stakeoutRuns: 0, surfaces: 0, volumes: 0, archivedPoints: 0, archivedObservations: 0 },
      checkResults: [], verdict: "pass",
      issueCounts: { error: 0, warning: 0, info: 0 },
      createdBy: ADMIN, createdAt: stamp, computedAt: stamp,
    });
    await db.exports.add({
      id: crypto.randomUUID(), datasetId: dataset.id, format: "csv",
      kind: "points", parameters: DEFAULT_EXPORT_PARAMETERS, datasetVersion: 1,
      crs: TEST_CRS_ID, fileName: "b4.csv", fileHash: "a".repeat(64),
      fileSizeBytes: 10, recordCount: 1, createdBy: ADMIN, createdAt: stamp,
    });
    const first = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(first.ok && first.value.pendingAfter).toBe(0);
    // PostgREST spelling really is in the mock cloud rows.
    expect(String(cloud.rows("points")[0]?.created_at)).toContain("+00:00");

    // Re-intent everything (resume after a crash that lost the
    // outbox clearing): identical rows must confirm silently.
    const local = {
      points: await db.points.toArray(),
      qaRuns: await db.qaRuns.toArray(),
      exports: await db.exports.toArray(),
      audit: (await db.auditLog.toArray()).filter(
        (entry) => entry.actorId === ADMIN && entry.localOnly !== true,
      ),
    };
    const intent = (entity: string, recordId: string, datasetId?: string) => ({
      id: crypto.randomUUID(), projectId: project.id,
      ...(datasetId !== undefined ? { datasetId } : {}),
      entity: entity as never, recordId, operation: "upsert" as const,
      actorId: ADMIN, createdAt: stamp, attempts: 0,
    });
    await db.syncOutbox.bulkAdd([
      ...local.points.map((row) => intent("points", row.id, dataset.id)),
      ...local.qaRuns.map((row) => intent("qaRuns", row.id, dataset.id)),
      ...local.exports.map((row) => intent("exports", row.id, dataset.id)),
      ...local.audit.map((row) => intent("auditLog", row.id, row.datasetId)),
      intent("datasets", dataset.id, dataset.id),
      intent("projects", project.id),
    ]);
    cloud.log = [];
    const again = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.value.status).toBe("completed");
    expect(again.value.pendingAfter).toBe(0);
    expect(cloud.log.filter((entry) => entry.startsWith("update"))).toEqual([]);
    expect(
      cloud.log.filter(
        (entry) =>
          entry.includes("qa_runs") ||
          entry.includes("exports") ||
          entry.includes("points"),
      ),
    ).toEqual([]);
    void point;
  });
});

describe("B5: adoption ownership", () => {
  it("mere local-user membership does not make a project adoptable", async () => {
    const created = await createProject(
      { name: "Admins Project", createdBy: ADMIN }, db, ADMIN,
    );
    if (!created.ok) throw new Error(created.errors.join("; "));
    await db.memberships.add({
      id: crypto.randomUUID(), projectId: created.value.id,
      userId: "local-user", role: "field",
      createdAt: Date.now(), updatedAt: Date.now(),
    });
    const listed = await listAdoptableProjects(db, ENGINEER);
    expect(listed.ok && listed.value).toEqual([]);
    const adopted = await adoptProject(db, cloud, created.value.id, ENGINEER, true);
    expect(adopted.ok).toBe(false);
    expect(cloud.rows("projects")).toHaveLength(0);
  });

  it("actor already a member merges to one admin membership", async () => {
    const created = await createProject(
      { name: "Local Work", createdBy: "local-user" }, db, "local-user",
    );
    if (!created.ok) throw new Error(created.errors.join("; "));
    await db.memberships.add({
      id: crypto.randomUUID(), projectId: created.value.id,
      userId: ADMIN, role: "engineer",
      createdAt: Date.now(), updatedAt: Date.now(),
    });
    const adopted = await adoptProject(db, cloud, created.value.id, ADMIN, true);
    expect(adopted.ok).toBe(true);
    const members = await db.memberships
      .where("projectId").equals(created.value.id).toArray();
    expect(members).toHaveLength(1);
    expect(members[0]?.userId).toBe(ADMIN);
    expect(members[0]?.role).toBe("admin");
  });

  it("half-adopted state is declared and retry finishes it", async () => {
    const created = await createProject(
      { name: "Half Adopted", createdBy: "local-user" }, db, "local-user",
    );
    if (!created.ok) throw new Error(created.errors.join("; "));
    // Simulate crash after RPC: cloud project + admin exist,
    // local identity untouched, started marker present.
    cloud.seed("projects", {
      id: created.value.id, name: "Half Adopted", description: null,
      status: "active", created_by: ADMIN,
      created_at: "2023-11-14T22:13:20+00:00",
      updated_at: "2023-11-14T22:13:20+00:00",
    });
    const membershipId = crypto.randomUUID();
    cloud.seed("memberships", {
      id: membershipId, project_id: created.value.id,
      user_id: ADMIN, role: "admin",
      created_at: "2023-11-14T22:13:20+00:00",
      updated_at: "2023-11-14T22:13:20+00:00",
    });
    await db.syncState.put({
      id: created.value.id, projectId: created.value.id,
      datasets: [], adoptionStartedAt: Date.now(), updatedAt: Date.now(),
    });
    const listed = await listAdoptableProjects(db, ADMIN);
    expect(listed.ok && listed.value[0]?.started).toBe(true);
    const adopted = await adoptProject(db, cloud, created.value.id, ADMIN, true);
    expect(adopted.ok).toBe(true);
    expect((await db.projects.get(created.value.id))?.createdBy).toBe(ADMIN);
    expect(
      (await db.syncState.get(created.value.id))?.adoptionStartedAt,
    ).toBeUndefined();
  });
});
