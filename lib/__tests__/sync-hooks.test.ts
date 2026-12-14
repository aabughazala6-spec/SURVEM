/**
 * Outbox + audit completeness proof — SURVEM-PS-10 P-03 (§5.5,
 * FR-02, AC-06 local half). Every mutating data-layer operation
 * writes its outbox intent(s) + exactly one audit row in the SAME
 * transaction as the mutation; a hook failure rolls the mutation
 * back; pre-adoption local-user rows are marked local-only (D-114)
 * and get no transport intent. Run-record paths (import / traverse
 * / QA / export / COGO) are proved in sync-hooks-records.test.ts.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import {
  archiveDataset,
  createDataset,
  unarchiveDataset,
  updateDataset,
} from "../datasets";
import { LOCAL_USER_ID } from "../local-user";
import { addMember, changeMemberRole, removeMember } from "../memberships";
import {
  archiveObservation,
  createObservation,
  unarchiveObservation,
} from "../observations";
import { archivePoint, unarchivePoint } from "../points-status";
import { createPoint, updatePoint } from "../points";
import {
  archiveProject,
  createProject,
  unarchiveProject,
  updateProject,
} from "../projects";
import type { AuditAction, SyncEntity } from "../sync-types";
import { TEST_CRS, TEST_CRS_ID, createTestDb, destroyTestDb } from "./db-helpers";
import { ADMIN_ID, seedCrsProject } from "./permissions-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

interface Snapshot {
  auditIds: Set<string>;
  outboxIds: Set<string>;
}

async function snapshot(): Promise<Snapshot> {
  const [audit, outbox] = await Promise.all([
    db.auditLog.toArray(),
    db.syncOutbox.toArray(),
  ]);
  return {
    auditIds: new Set(audit.map((row) => row.id)),
    outboxIds: new Set(outbox.map((row) => row.id)),
  };
}

/**
 * Assert the operation since `before` wrote exactly one audit row
 * with `action`, plus intents for every expected entity (and the
 * audit row's own transport intent for a non-local actor).
 */
async function expectHook(
  before: Snapshot,
  action: AuditAction,
  entities: SyncEntity[],
): Promise<void> {
  const audit = (await db.auditLog.toArray()).filter(
    (row) => !before.auditIds.has(row.id),
  );
  expect(audit).toHaveLength(1);
  expect(audit[0].action).toBe(action);
  const outbox = (await db.syncOutbox.toArray()).filter(
    (row) => !before.outboxIds.has(row.id),
  );
  for (const entity of entities) {
    expect(
      outbox.some((row) => row.entity === entity),
      `expected a ${entity} intent for ${action}`,
    ).toBe(true);
  }
  // The audit row itself is a synced record (§4.1) for real actors.
  expect(
    outbox.some(
      (row) => row.entity === "auditLog" && row.recordId === audit[0].id,
    ),
  ).toBe(true);
}

describe("Dexie v9 sync tables (§6.2)", () => {
  it("declares schema version 9 with syncOutbox/auditLog/syncState", async () => {
    await db.open();
    expect(db.verno).toBe(10); // PS-12 v10
    expect(db.syncOutbox).toBeDefined();
    expect(db.auditLog).toBeDefined();
    expect(db.syncState).toBeDefined();
  });
});

describe("project / membership / dataset hooks", () => {
  it("create/update/archive/unarchive project + membership add/update/remove", async () => {
    let before = await snapshot();
    const created = await createProject(
      { name: "Hook Project", createdBy: ADMIN_ID },
      db,
      ADMIN_ID,
    );
    if (!created.ok) throw new Error(created.errors.join("; "));
    const project = created.value;
    await expectHook(before, "project.create", ["projects", "memberships"]);

    before = await snapshot();
    const renamed = await updateProject(project.id, { name: "Renamed" }, db, ADMIN_ID);
    expect(renamed.ok).toBe(true);
    await expectHook(before, "project.update", ["projects"]);

    before = await snapshot();
    const added = await addMember(project.id, "user-new", "engineer", db, ADMIN_ID);
    if (!added.ok) throw new Error(added.errors.join("; "));
    await expectHook(before, "membership.add", ["memberships"]);

    before = await snapshot();
    const roled = await changeMemberRole(project.id, "user-new", "field", db, ADMIN_ID);
    expect(roled.ok).toBe(true);
    await expectHook(before, "membership.update", ["memberships"]);

    before = await snapshot();
    const removed = await removeMember(project.id, "user-new", db, ADMIN_ID);
    expect(removed.ok).toBe(true);
    await expectHook(before, "membership.remove", ["memberships"]);
    const deleteIntent = (await db.syncOutbox.toArray()).find(
      (row) => row.operation === "membership-delete",
    );
    expect(deleteIntent?.recordId).toBe(added.value.id);
    expect(deleteIntent?.membershipUserId).toBe("user-new");

    before = await snapshot();
    expect((await archiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    await expectHook(before, "project.archive", ["projects"]);

    // Idempotent archive is a no-op: no write, no audit row.
    before = await snapshot();
    expect((await archiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    const audit = (await db.auditLog.toArray()).filter(
      (row) => !before.auditIds.has(row.id),
    );
    expect(audit).toHaveLength(0);

    before = await snapshot();
    expect((await unarchiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    await expectHook(before, "project.unarchive", ["projects"]);
  });

  it("create/update/archive/unarchive dataset, CRS declaration included", async () => {
    const { project } = await seedCrsProject(db);
    let before = await snapshot();
    const created = await createDataset(
      {
        projectId: project.id,
        name: "Hook Dataset",
        type: "field",
        ownerId: ADMIN_ID,
        source: { kind: "manual" },
      },
      db,
      ADMIN_ID,
    );
    if (!created.ok) throw new Error(created.errors.join("; "));
    const dataset = created.value;
    await expectHook(before, "dataset.create", ["datasets"]);

    // CRS declaration on the empty dataset = dataset.update naming
    // the CRS in audit details (the CRS-related write path, D-06).
    before = await snapshot();
    const declared = await updateDataset(
      project.id,
      dataset.id,
      { crs: TEST_CRS },
      db,
      ADMIN_ID,
    );
    expect(declared.ok).toBe(true);
    await expectHook(before, "dataset.update", ["datasets"]);
    const audit = await db.auditLog.toArray();
    expect(
      audit.some((row) => row.details?.crsId === TEST_CRS_ID),
    ).toBe(true);

    before = await snapshot();
    expect((await archiveDataset(project.id, dataset.id, db, ADMIN_ID)).ok).toBe(true);
    await expectHook(before, "dataset.archive", ["datasets"]);

    before = await snapshot();
    expect((await unarchiveDataset(project.id, dataset.id, db, ADMIN_ID)).ok).toBe(true);
    await expectHook(before, "dataset.unarchive", ["datasets"]);
  });
});

describe("point / observation hooks", () => {
  it("point create/update/archive/unarchive carry point + dataset intents", async () => {
    const { project, dataset } = await seedCrsProject(db);
    let before = await snapshot();
    const created = await createPoint(
      project.id,
      dataset.id,
      {
        code: "HK-1",
        easting: 500_000,
        northing: 1_000_000,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      db,
      ADMIN_ID,
    );
    if (!created.ok) throw new Error(created.errors.join("; "));
    const point = created.value;
    await expectHook(before, "point.create", ["points", "datasets"]);

    before = await snapshot();
    const updated = await updatePoint(
      project.id,
      dataset.id,
      point.id,
      { easting: 500_001 },
      db,
      ADMIN_ID,
    );
    expect(updated.ok).toBe(true);
    await expectHook(before, "point.update", ["points", "datasets"]);

    // Documented no-op update (P-08 F-02): no write, no audit row.
    before = await snapshot();
    const noop = await updatePoint(project.id, dataset.id, point.id, {}, db, ADMIN_ID);
    expect(noop.ok).toBe(true);
    expect(
      (await db.auditLog.toArray()).filter((row) => !before.auditIds.has(row.id)),
    ).toHaveLength(0);

    before = await snapshot();
    expect((await archivePoint(project.id, dataset.id, point.id, db, ADMIN_ID)).ok).toBe(true);
    await expectHook(before, "point.archive", ["points", "datasets"]);

    before = await snapshot();
    expect((await unarchivePoint(project.id, dataset.id, point.id, db, ADMIN_ID)).ok).toBe(true);
    await expectHook(before, "point.unarchive", ["points", "datasets"]);
  });

  it("observation create/archive/unarchive", async () => {
    const { project, dataset } = await seedCrsProject(db);
    let before = await snapshot();
    const created = await createObservation(
      project.id,
      dataset.id,
      {
        targetCode: "HK-1",
        instrument: "TS-014",
        method: "total-station",
        values: { hzAngle: 10, vAngle: 90, slopeDist: 50 },
        measuredAt: 1_700_000_000_000,
      },
      db,
      ADMIN_ID,
    );
    if (!created.ok) throw new Error(created.errors.join("; "));
    const observation = created.value;
    await expectHook(before, "observation.create", ["observations", "datasets"]);

    before = await snapshot();
    expect(
      (await archiveObservation(project.id, dataset.id, observation.id, db, ADMIN_ID)).ok,
    ).toBe(true);
    await expectHook(before, "observation.archive", ["observations", "datasets"]);

    before = await snapshot();
    expect(
      (await unarchiveObservation(project.id, dataset.id, observation.id, db, ADMIN_ID)).ok,
    ).toBe(true);
    await expectHook(before, "observation.unarchive", ["observations", "datasets"]);
  });
});

describe("atomicity (FR-02): hook failure rolls back the mutation", () => {
  it("audit write failure aborts point create + version bump + intents", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const versionBefore = (await db.datasets.get(dataset.id))?.version;
    const pointsBefore = await db.points.count();
    const outboxBefore = await db.syncOutbox.count();
    // Inject a storage failure into the audit write only.
    const original = db.auditLog.add.bind(db.auditLog);
    db.auditLog.add = (() =>
      Promise.reject(
        new Error("injected audit failure"),
      )) as unknown as typeof original;
    try {
      const result = await createPoint(
        project.id,
        dataset.id,
        {
          code: "HK-FAIL",
          easting: 500_000,
          northing: 1_000_000,
          elevation: null,
          heightKind: "unknown",
          crs: TEST_CRS_ID,
        },
        db,
        ADMIN_ID,
      );
      expect(result.ok).toBe(false);
    } finally {
      db.auditLog.add = original;
    }
    expect(await db.points.count()).toBe(pointsBefore);
    expect(await db.syncOutbox.count()).toBe(outboxBefore);
    expect((await db.datasets.get(dataset.id))?.version).toBe(versionBefore);
  });

  it("outbox write failure aborts project + membership creation", async () => {
    const original = db.syncOutbox.bulkAdd.bind(db.syncOutbox);
    db.syncOutbox.bulkAdd = (() =>
      Promise.reject(
        new Error("injected outbox failure"),
      )) as unknown as typeof original;
    try {
      const result = await createProject(
        { name: "Doomed", createdBy: ADMIN_ID },
        db,
        ADMIN_ID,
      );
      expect(result.ok).toBe(false);
    } finally {
      db.syncOutbox.bulkAdd = original;
    }
    expect(await db.projects.count()).toBe(0);
    expect(await db.memberships.count()).toBe(0);
    expect(await db.auditLog.count()).toBe(0);
  });
});

describe("pre-adoption local-user rows (D-114)", () => {
  it("marked localOnly, no audit transport intent, mutation intent kept", async () => {
    const created = await createProject(
      { name: "Local Project", createdBy: LOCAL_USER_ID },
      db,
    );
    if (!created.ok) throw new Error(created.errors.join("; "));
    const audit = await db.auditLog.toArray();
    expect(audit).toHaveLength(1);
    expect(audit[0].actorId).toBe(LOCAL_USER_ID);
    expect(audit[0].localOnly).toBe(true);
    const outbox = await db.syncOutbox.toArray();
    // Project + membership intents exist (adoption pushes them);
    // the audit row itself never travels.
    expect(outbox.map((row) => row.entity).sort()).toEqual([
      "memberships",
      "projects",
    ]);
  });
});
