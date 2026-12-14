/**
 * Sync engine proof — SURVEM-PS-10 P-05 (§5.2–§5.4, AC-01/02/
 * 04/07 local halves). Mock cloud with failure injection; the
 * live two-account proof is P-08 and is not claimed here.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset, createDataset } from "../datasets";
import type { SurvemDb } from "../db";
import { addMember, removeMember } from "../memberships";
import { createPoint } from "../points";
import { archiveProject, createProject } from "../projects";
import {
  executeSyncProject,
  previewSyncProject,
} from "../sync-engine";
import { pullCloudProject } from "../sync-queries";
import { forcePushDataset, resolveConflictPull } from "../sync-resolve";
import {
  TEST_CRS,
  TEST_CRS_ID,
  createTestDb,
  destroyTestDb,
  makeObservation,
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

describe("push then pull round-trip (AC-01)", () => {
  it("pushes every entity and a fresh device pulls it back identically", async () => {
    const { project, dataset, point } = await seedProject(db);
    const preview = await previewSyncProject(db, cloud, project.id, ADMIN);
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.value.cloudExists).toBe(false);
      expect(preview.value.pending.totalRecords).toBeGreaterThan(0);
    }

    const pushed = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(pushed.ok).toBe(true);
    if (!pushed.ok) return;
    expect(pushed.value.status).toBe("completed");
    expect(pushed.value.pendingAfter).toBe(0);
    expect(cloud.rows("projects")).toHaveLength(1);
    expect(cloud.rows("datasets")).toHaveLength(1);
    expect(cloud.rows("points")[0]?.origin).toBe("adjusted");
    expect(cloud.rows("observations")).toHaveLength(1);
    expect(cloud.rows("audit_log").length).toBeGreaterThan(0);
    expect(
      cloud.rows("audit_log").every((row) => row.actor === ADMIN),
    ).toBe(true);
    // Membership identity: one row, cloud id adopted locally.
    expect(cloud.rows("memberships")).toHaveLength(1);
    const localMembers = await db.memberships.toArray();
    expect(localMembers[0]?.id).toBe(cloud.rows("memberships")[0]?.id);

    // Fresh device: pull the whole project by id.
    const db2 = createTestDb();
    try {
      const pulled = await pullCloudProject(db2, cloud, project.id, ADMIN);
      expect(pulled.ok).toBe(true);
      const pulledPoint = await db2.points.get(point.id);
      expect(pulledPoint?.code).toBe("P-001");
      expect(pulledPoint?.origin).toBe("adjusted");
      expect(pulledPoint?.easting).toBe(500_000);
      const pulledDataset = await db2.datasets.get(dataset.id);
      expect(pulledDataset?.version).toBeGreaterThanOrEqual(1);
      expect(await db2.observations.count()).toBe(1);
      expect(await db2.auditLog.count()).toBeGreaterThan(0);
      const state = await db2.syncState.get(project.id);
      expect(state?.datasets[0]?.lastSyncedVersion).toBe(
        pulledDataset?.version,
      );
    } finally {
      await destroyTestDb(db2);
    }
  });

  it("re-sync with an empty outbox is a declared zero operation (AC-02)", async () => {
    const { project } = await seedProject(db);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    const again = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.value.status).toBe("completed");
    expect(again.value.pendingAfter).toBe(0);
    expect(cloud.rows("points")).toHaveLength(1);
  });
});

describe("partial failure, resume, cancellation (AC-02)", () => {
  it("a mid-push failure keeps the rest pending and resume completes without duplicates", async () => {
    const { project } = await seedProject(db);
    cloud.failTable = "points";
    const failed = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(failed.ok).toBe(true);
    if (!failed.ok) return;
    expect(failed.value.status).toBe("partial");
    expect(failed.value.errors.join(" ")).toContain("points");
    expect(failed.value.pendingAfter).toBeGreaterThan(0);
    const pending = await db.syncOutbox.toArray();
    expect(pending.some((entry) => entry.lastError !== undefined)).toBe(true);

    cloud.failTable = null;
    const resumed = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) return;
    expect(resumed.value.pendingAfter).toBe(0);
    expect(cloud.rows("points")).toHaveLength(1);
    const auditIds = cloud.rows("audit_log").map((row) => row.id);
    expect(new Set(auditIds).size).toBe(auditIds.length);
  });

  it("cancellation between batches leaves the remainder pending", async () => {
    const { project } = await seedProject(db);
    const controller = new AbortController();
    controller.abort();
    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync", {
      signal: controller.signal,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.cancelled).toBe(true);
    expect(result.value.pendingAfter).toBeGreaterThan(0);
  });
});

describe("conflict (AC-04)", () => {
  async function conflictedProject() {
    const seeded = await seedProject(db);
    await executeSyncProject(db, cloud, seeded.project.id, ADMIN, "sync");
    // Cloud moves (another device): bump dataset version + point edit.
    const cloudDataset = cloud.rows("datasets")[0] as Record<string, unknown>;
    cloudDataset.version = Number(cloudDataset.version) + 1;
    // Local moves too.
    const local = await createPoint(
      seeded.project.id,
      seeded.dataset.id,
      {
        code: "P-002",
        easting: 500_100,
        northing: 1_000_100,
        elevation: null,
        heightKind: "unknown",
        crs: TEST_CRS_ID,
      },
      db,
      ADMIN,
    );
    if (!local.ok) throw new Error(local.errors.join("; "));
    return seeded;
  }

  it("refuses the conflicted dataset before any write, by name", async () => {
    const { project } = await conflictedProject();
    const cloudPointsBefore = cloud.rows("points").length;
    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.status).toBe("conflict");
    expect(result.value.conflicts).toHaveLength(1);
    expect(result.value.conflicts[0]?.localVersion).not.toBeNull();
    expect(result.value.conflicts[0]?.cloudVersion).not.toBeNull();
    expect(cloud.rows("points")).toHaveLength(cloudPointsBefore);
    expect(result.value.held.some((held) => held.reason.includes("FR-05"))).toBe(true);
    const state = await db.syncState.get(project.id);
    expect(state?.datasets[0]?.conflict).toBeDefined();
  });

  it("pull-over-local saves a conflict copy first", async () => {
    const { project, dataset } = await conflictedProject();
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    const resolved = await resolveConflictPull(
      db,
      cloud,
      project.id,
      dataset.id,
      ADMIN,
    );
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.value.notes.join(" ")).toContain("conflict copy");
    const datasets = await db.datasets.toArray();
    expect(datasets.some((entry) => entry.name.includes("conflict copy"))).toBe(true);
    const audit = await db.auditLog.toArray();
    expect(audit.some((entry) => entry.action === "sync.conflict-resolve")).toBe(true);
  });

  it("admin force-push overwrites with an audit row; engineer cannot", async () => {
    const { project, dataset } = await conflictedProject();
    await addMember(project.id, ENGINEER, "engineer", db, ADMIN);
    const denied = await forcePushDataset(
      db,
      cloud,
      project.id,
      dataset.id,
      ENGINEER,
    );
    expect(denied.ok).toBe(false);
    const forced = await forcePushDataset(db, cloud, project.id, dataset.id, ADMIN);
    expect(forced.ok).toBe(true);
    if (!forced.ok) return;
    expect(cloud.rows("points").some((row) => row.code === "P-002")).toBe(true);
    const audit = await db.auditLog.toArray();
    expect(audit.some((entry) => entry.action === "sync.force-push")).toBe(true);
    expect(
      cloud.rows("audit_log").some((row) => row.action === "sync.force-push"),
    ).toBe(true);
  });
});

describe("archived sequencing (FR-11)", () => {
  it("records created before archive push first, archived state last", async () => {
    const { project, dataset } = await seedProject(db);
    await archiveDataset(project.id, dataset.id, db, ADMIN);
    await archiveProject(project.id, db, ADMIN);
    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.pendingAfter).toBe(0);
    expect(cloud.rows("points")).toHaveLength(1);
    expect(cloud.rows("datasets")[0]?.status).toBe("archived");
    expect(cloud.rows("projects")[0]?.status).toBe("archived");
    const archiveUpdate = cloud.log.findIndex((entry) =>
      entry.includes("update projects"),
    );
    const pointUpsert = cloud.log.findIndex((entry) =>
      entry.includes("upsert points"),
    );
    expect(pointUpsert).toBeGreaterThanOrEqual(0);
    expect(archiveUpdate).toBeGreaterThan(pointUpsert);
  });

  it("cloud-archived project with pending child writes is a named hold", async () => {
    const { project, dataset } = await seedProject(db);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    // Another admin archives cloud-side; local child write pending.
    const cloudProject = cloud.rows("projects")[0] as Record<string, unknown>;
    cloudProject.status = "archived";
    await archiveProject(project.id, db, ADMIN);
    // Local pending child: direct intent for an existing point edit
    // is impossible under the freeze, so simulate the pre-archive
    // intent by re-adding one for the point.
    const point = (await db.points.toArray())[0] as { id: string };
    await db.syncOutbox.add({
      id: crypto.randomUUID(),
      projectId: project.id,
      datasetId: dataset.id,
      entity: "points",
      recordId: point.id,
      operation: "upsert",
      actorId: ADMIN,
      createdAt: Date.now(),
      attempts: 0,
    });
    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.value.held.some((held) => held.reason.includes("FR-11")),
    ).toBe(true);
  });
});

describe("membership delete", () => {
  it("delete of a never-synced membership is a declared no-op", async () => {
    const { project } = await seedProject(db);
    await addMember(project.id, ENGINEER, "engineer", db, ADMIN);
    await removeMember(project.id, ENGINEER, db, ADMIN);
    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.notes.join(" ")).toContain("no-op");
    expect(cloud.rows("memberships")).toHaveLength(1);
  });

  it("delete of a synced membership removes the cloud row", async () => {
    const { project } = await seedProject(db);
    await addMember(project.id, ENGINEER, "engineer", db, ADMIN);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(cloud.rows("memberships")).toHaveLength(2);
    await removeMember(project.id, ENGINEER, db, ADMIN);
    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(result.ok).toBe(true);
    expect(cloud.rows("memberships")).toHaveLength(1);
  });
});
