/**
 * PS-10 independent-review MAJOR/minor proofs (M1–M8 + minors).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_EXPORT_PARAMETERS } from "../export-types";
import {
  addMember,
  changeMemberRole,
  removeMember,
} from "../memberships";
import { createPoint, updatePoint } from "../points";
import { updateProject } from "../projects";
import { DEFAULT_QA_PARAMETERS } from "../qa-types";
import { executeSyncProject } from "../sync-engine";
import { listCloudProjects, pullCloudProject } from "../sync-queries";
import { resolveConflictPull } from "../sync-resolve";
import type { SurvemDb } from "../db";
import {
  TEST_CRS_ID,
  createTestDb,
  destroyTestDb,
} from "./db-helpers";
import {
  ADMIN,
  ENGINEER,
  FIELD,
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

describe("M1: conflict blindness closed", () => {
  it("project metadata both-moved conflicts; neither side overwritten", async () => {
    const { project } = await seedProject(db);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    const cloudProject = cloud.rows("projects")[0] as Record<string, unknown>;
    cloudProject.name = "Cloud Rename";
    await updateProject(project.id, { name: "Local Rename" }, db, ADMIN);
    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.status).toBe("conflict");
    expect(result.value.projectConflict).toContain("BOTH sides");
    expect(cloud.rows("projects")[0]?.name).toBe("Cloud Rename");
    expect((await db.projects.get(project.id))?.name).toBe("Local Rename");
    expect(result.value.held.some((held) => held.entity === "projects")).toBe(true);
  });

  it("membership role both-moved: cloud wins, rejected local named", async () => {
    const { project } = await seedProject(db);
    await addMember(project.id, ENGINEER, "engineer", db, ADMIN);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    // Cloud: engineer -> field. Local: engineer -> admin.
    const cloudMember = cloud.rows("memberships").find(
      (row) => row.user_id === ENGINEER,
    ) as Record<string, unknown>;
    cloudMember.role = "field";
    await changeMemberRole(project.id, ENGINEER, "admin", db, ADMIN);
    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.membershipConflicts.join(" ")).toContain("cloud wins");
    expect(result.value.status).not.toBe("completed");
    const local = (await db.memberships.toArray()).find(
      (member) => member.userId === ENGINEER,
    );
    expect(local?.role).toBe("field");
    expect(
      cloud.rows("memberships").find((row) => row.user_id === ENGINEER)?.role,
    ).toBe("field");
  });

  it("never-synced same-id different point content conflicts (fingerprint)", async () => {
    const { project, dataset, point } = await seedProject(db);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    // Fresh device with same ids but different coordinates and
    // no sync state: content fingerprint must catch it.
    const db2 = createTestDb();
    try {
      const pulled = await pullCloudProject(db2, cloud, project.id, ADMIN);
      expect(pulled.ok).toBe(true);
      await db2.syncState.delete(project.id);
      await db2.syncOutbox.clear();
      const localPoint = await db2.points.get(point.id);
      await db2.points.put({
        ...(localPoint as NonNullable<typeof localPoint>),
        easting: 500_999,
      });
      const result = await executeSyncProject(db2, cloud, project.id, ADMIN, "sync");
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.conflicts).toHaveLength(1);
      expect(cloud.rows("points")[0]?.easting).toBe(500_000);
      void dataset;
    } finally {
      await destroyTestDb(db2);
    }
  });
});

describe("M2/M3/M4", () => {
  it("M2: pending membership delete does not resurrect locally", async () => {
    const { project } = await seedProject(db);
    await addMember(project.id, ENGINEER, "engineer", db, ADMIN);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    await removeMember(project.id, ENGINEER, db, ADMIN);
    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(result.ok && result.value.status).toBe("completed");
    const localUsers = (await db.memberships.toArray()).map((m) => m.userId);
    expect(localUsers).not.toContain(ENGINEER);
    expect(
      cloud.rows("memberships").some((row) => row.user_id === ENGINEER),
    ).toBe(false);
  });

  it("M3: pull-over preserves audit intents; conflict copy has all kinds", async () => {
    const { project, dataset } = await seedProject(db);
    const stamp = Date.now();
    await db.imports.add({
      id: crypto.randomUUID(), datasetId: dataset.id, fileName: "x.csv",
      fileHash: "b".repeat(64), fileSizeBytes: 5, format: "csv",
      fileCrs: TEST_CRS_ID,
      mapping: { code: { kind: "column", column: { by: "header", name: "code" } }, easting: { by: "header", name: "easting" }, northing: { by: "header", name: "northing" }, ignoredColumns: [] },
      status: "committed", totalRows: 1, acceptedRows: 1, rejectedRows: 0,
      warningRows: 0, rowErrors: [], createdBy: ADMIN,
      createdAt: stamp, updatedAt: stamp,
    });
    const runId = crypto.randomUUID();
    await db.qaRuns.add({
      id: runId, datasetId: dataset.id, name: "QA-M3", datasetVersion: 1,
      crs: TEST_CRS_ID, units: { distance: "metres" },
      parameters: DEFAULT_QA_PARAMETERS,
      examined: { points: 1, observations: 1, traverseRuns: 0, levelingRuns: 0, stakeoutRuns: 0, surfaces: 0, volumes: 0, archivedPoints: 0, archivedObservations: 0 },
      checkResults: [], verdict: "pass",
      issueCounts: { error: 0, warning: 0, info: 0 },
      createdBy: ADMIN, createdAt: stamp, computedAt: stamp,
    });
    await db.qaIssues.add({
      id: crypto.randomUUID(), runId, datasetId: dataset.id,
      checkId: "duplicate-proximity", severity: "warning", status: "open",
      affected: [], measured: {}, createdAt: stamp,
    });
    await db.exports.add({
      id: crypto.randomUUID(), datasetId: dataset.id, format: "csv",
      kind: "points", parameters: DEFAULT_EXPORT_PARAMETERS,
      datasetVersion: 1, crs: TEST_CRS_ID, fileName: "m3.csv",
      fileHash: "c".repeat(64), fileSizeBytes: 5, recordCount: 1,
      createdBy: ADMIN, createdAt: stamp,
    });
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    const cloudDataset = cloud.rows("datasets")[0] as Record<string, unknown>;
    cloudDataset.version = Number(cloudDataset.version) + 3;
    const localPoint = await createPoint(
      project.id, dataset.id,
      { code: "P-LOCAL", easting: 500_300, northing: 1_000_300, elevation: null, heightKind: "unknown", crs: TEST_CRS_ID },
      db, ADMIN,
    );
    expect(localPoint.ok).toBe(true);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    const auditIntentsBefore = (await db.syncOutbox.toArray()).filter(
      (entry) => entry.entity === "auditLog",
    ).length;
    expect(auditIntentsBefore).toBeGreaterThan(0);
    const resolved = await resolveConflictPull(db, cloud, project.id, dataset.id, ADMIN);
    expect(resolved.ok).toBe(true);
    const auditIntentsAfter = (await db.syncOutbox.toArray()).filter(
      (entry) => entry.entity === "auditLog",
    ).length;
    expect(auditIntentsAfter).toBeGreaterThanOrEqual(auditIntentsBefore);
    const copy = (await db.datasets.toArray()).find((entry) =>
      entry.name.includes("conflict copy"),
    );
    expect(copy).toBeDefined();
    const copyId = copy?.id as string;
    expect(await db.points.where("datasetId").equals(copyId).count()).toBeGreaterThan(0);
    expect(await db.observations.where("datasetId").equals(copyId).count()).toBe(1);
    expect(await db.imports.where("datasetId").equals(copyId).count()).toBe(1);
    expect(await db.qaRuns.where("datasetId").equals(copyId).count()).toBe(1);
    expect(await db.qaIssues.where("datasetId").equals(copyId).count()).toBe(1);
    expect(await db.exports.where("datasetId").equals(copyId).count()).toBe(1);
    // Copy is local-only: a later sync never pushes it.
    const after = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(after.ok).toBe(true);
    expect(
      cloud.rows("datasets").some((row) => String(row.id) === copyId),
    ).toBe(false);
  });

  it("M4: held run is partial; Field pull audit is local-only, pending truthful", async () => {
    const { project } = await seedProject(db);
    await addMember(project.id, FIELD, "field", db, ADMIN);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    const fieldPull = await executeSyncProject(db, cloud, project.id, FIELD, "pull-only");
    expect(fieldPull.ok).toBe(true);
    if (!fieldPull.ok) return;
    expect(fieldPull.value.pendingAfter).toBe(0);
    expect(fieldPull.value.status).toBe("completed");
    const fieldAudit = (await db.auditLog.toArray()).filter(
      (entry) => entry.actorId === FIELD,
    );
    expect(fieldAudit.length).toBeGreaterThan(0);
    expect(fieldAudit.every((entry) => entry.localOnly === true)).toBe(true);
    expect(
      (await db.syncOutbox.toArray()).some(
        (entry) => entry.entity === "auditLog" && entry.actorId === FIELD,
      ),
    ).toBe(false);
  });
});

describe("M6/M8 + minors", () => {
  it("M6: conditional update refuses a row moved after the snapshot", async () => {
    const { project, dataset, point } = await seedProject(db);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    const edited = await updatePoint(
      project.id, dataset.id, point.id,
      { easting: 500_050 }, db, ADMIN,
    );
    expect(edited.ok).toBe(true);
    // Another creator's record: conditional single-row path
    // (batched upsert would trip the creator insert policy).
    const localPoint = await db.points.get(point.id);
    await db.points.put({
      ...(localPoint as NonNullable<typeof localPoint>),
      createdBy: ENGINEER,
    });
    // Race: another device moves the cloud row between our
    // snapshot and our conditional write.
    cloud.beforeUpdate = (table, id) => {
      if (table !== "points") return;
      const row = cloud.table("points").get(id);
      if (row !== undefined) {
        row.easting = 500_777;
        row.updated_at = "2024-06-01T00:00:00+00:00";
      }
      cloud.beforeUpdate = null;
    };
    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.status).not.toBe("completed");
    expect(result.value.errors.join(" ")).toMatch(/conditional|re-preview/);
    // The other device's value was NOT silently overwritten.
    expect(cloud.rows("points")[0]?.easting).toBe(500_777);
  });

  it("M6: own-creator point updates batch into one upsert", async () => {
    const { project, dataset, point } = await seedProject(db);
    const extraIds: string[] = [];
    for (const code of ["P-002", "P-003"]) {
      const created = await createPoint(
        project.id, dataset.id,
        { code, easting: 500_100, northing: 1_000_100, elevation: null, heightKind: "unknown", crs: TEST_CRS_ID },
        db, ADMIN,
      );
      if (!created.ok) throw new Error(created.errors.join("; "));
      extraIds.push(created.value.id);
    }
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    for (const id of [point.id, ...extraIds]) {
      const moved = await updatePoint(
        project.id, dataset.id, id, { easting: 500_200 }, db, ADMIN,
      );
      expect(moved.ok).toBe(true);
    }
    cloud.log = [];
    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(result.ok && result.value.status).toBe("completed");
    const pointUpserts = cloud.log.filter((line) =>
      line.startsWith("upsert points"),
    );
    expect(pointUpserts).toEqual(["upsert points x3"]);
  });

  it("M8: round-trip ALL entities field-identical", async () => {
    const { project, dataset } = await seedProject(db);
    const stamp = 1_700_000_000_123;
    const importId = crypto.randomUUID();
    const traverseId = crypto.randomUUID();
    const runId = crypto.randomUUID();
    const issueId = crypto.randomUUID();
    const exportId = crypto.randomUUID();
    await db.imports.add({
      id: importId, datasetId: dataset.id, fileName: "pts.csv",
      fileHash: "d".repeat(64), fileSizeBytes: 2048, format: "csv",
      fileCrs: TEST_CRS_ID,
      mapping: { code: { kind: "column", column: { by: "header", name: "code" } }, easting: { by: "header", name: "easting" }, northing: { by: "index", index: 2 }, ignoredColumns: [] },
      status: "committed", totalRows: 10, acceptedRows: 9, rejectedRows: 1,
      warningRows: 0, rowErrors: [{ rowNumber: 3, code: "duplicate-code", reason: "dup" }],
      createdBy: ADMIN, createdAt: stamp, updatedAt: stamp + 9,
    });
    await db.traverses.add({
      id: traverseId, datasetId: dataset.id, name: "T-M8", type: "closed",
      startPointCode: "P-001", startAzimuth: 45.5, closingPointCode: "P-001",
      legs: [{ fromCode: "P-001", toCode: "ST2", angleDeg: 90, horizontalDistance: 50 }],
      angularMisclosure: null, linearMisclosureE: 0.01,
      linearMisclosureN: -0.02, linearMisclosure: 0.022,
      relativePrecision: null, exceedsTolerance: false,
      corrections: [{ stationCode: "ST2", dE: 0.005, dN: -0.01 }],
      adjustedCoordinates: [{ stationCode: "ST2", easting: 500_050, northing: 1_000_000 }],
      unadjustedCoordinates: [{ stationCode: "ST2", easting: 500_049.995, northing: 1_000_000.01 }],
      status: "applied", createdBy: ADMIN, createdAt: stamp,
      updatedAt: stamp + 3, datasetVersion: 7, crs: TEST_CRS_ID,
      units: { distance: "metres", angle: "degrees" },
      adjustmentMethod: "compass", computedAt: stamp,
    });
    await db.qaRuns.add({
      id: runId, datasetId: dataset.id, name: "QA-M8", datasetVersion: 7,
      crs: TEST_CRS_ID, units: { distance: "metres" },
      parameters: DEFAULT_QA_PARAMETERS,
      examined: { points: 9, observations: 1, traverseRuns: 1, levelingRuns: 0, stakeoutRuns: 0, surfaces: 0, volumes: 0, archivedPoints: 0, archivedObservations: 0 },
      checkResults: [{ checkId: "coordinate-range", status: "pass", issueCount: 0, storedIssueCount: 0 }],
      verdict: "pass-with-warnings", issueCounts: { error: 0, warning: 1, info: 0 },
      createdBy: ADMIN, createdAt: stamp, computedAt: stamp,
    });
    await db.qaIssues.add({
      id: issueId, runId, datasetId: dataset.id,
      checkId: "duplicate-proximity", severity: "warning", status: "resolved",
      affected: [{ kind: "point", id: "x", code: "P-001" }],
      measured: { distanceM: 0.02 },
      resolutionNote: "checked", resolvedBy: ADMIN, resolvedAt: stamp + 10,
      createdAt: stamp,
    });
    await db.exports.add({
      id: exportId, datasetId: dataset.id, format: "csv", kind: "points",
      parameters: DEFAULT_EXPORT_PARAMETERS, datasetVersion: 7,
      crs: TEST_CRS_ID, fileName: "m8.csv", fileHash: "e".repeat(64),
      fileSizeBytes: 512, recordCount: 9, createdBy: ADMIN, createdAt: stamp,
    });
    const pushed = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(pushed.ok && pushed.value.pendingAfter).toBe(0);

    const db2 = createTestDb();
    try {
      const pulled = await pullCloudProject(db2, cloud, project.id, ADMIN);
      expect(pulled.ok).toBe(true);
      expect(await db2.imports.get(importId)).toEqual(await db.imports.get(importId));
      expect(await db2.traverses.get(traverseId)).toEqual(await db.traverses.get(traverseId));
      expect(await db2.qaRuns.get(runId)).toEqual(await db.qaRuns.get(runId));
      expect(await db2.qaIssues.get(issueId)).toEqual(await db.qaIssues.get(issueId));
      expect(await db2.exports.get(exportId)).toEqual(await db.exports.get(exportId));
      expect(await db2.points.count()).toBe(1);
      expect(await db2.observations.count()).toBe(1);
    } finally {
      await destroyTestDb(db2);
    }
  });

  it("minor: listCloudProjects pages beyond 1000 memberships", async () => {
    for (let i = 0; i < 1005; i += 1) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      cloud.seed("projects", {
        id, name: `P${i}`, description: null, status: "active",
        created_by: ADMIN,
        created_at: "2023-11-14T22:13:20+00:00",
        updated_at: "2023-11-14T22:13:20+00:00",
      });
      cloud.seed("memberships", {
        id: `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        project_id: id, user_id: ADMIN, role: "admin",
        created_at: "2023-11-14T22:13:20+00:00",
        updated_at: "2023-11-14T22:13:20+00:00",
      });
    }
    const listed = await listCloudProjects(cloud, ADMIN);
    expect(listed.ok && listed.value).toHaveLength(1005);
  });

  it("minor: no-op role change and re-archive write no audit/intent", async () => {
    const { project } = await seedProject(db);
    await addMember(project.id, ENGINEER, "engineer", db, ADMIN);
    const auditBefore = await db.auditLog.count();
    const outboxBefore = await db.syncOutbox.count();
    const role = await changeMemberRole(project.id, ENGINEER, "engineer", db, ADMIN);
    expect(role.ok).toBe(true);
    const renamed = await updateProject(
      project.id, { name: project.name }, db, ADMIN,
    );
    expect(renamed.ok).toBe(true);
    expect(await db.auditLog.count()).toBe(auditBefore);
    expect(await db.syncOutbox.count()).toBe(outboxBefore);
  });
});
