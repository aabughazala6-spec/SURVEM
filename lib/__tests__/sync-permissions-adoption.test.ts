/**
 * Sync permissions (P-07, §6.5) + adoption (P-06, §5.3) proof —
 * SURVEM-PS-10 (AC-03/05/06/07 local halves).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { addMember } from "../memberships";
import { canPerform, PERMISSION_MATRIX } from "../permissions";
import { createProject } from "../projects";
import { createDataset } from "../datasets";
import { createPoint } from "../points";
import {
  adoptProject,
  declineAdoption,
  listAdoptableProjects,
} from "../sync-adoption";
import { executeSyncProject } from "../sync-engine";
import { listAuditLog, pullCloudProject } from "../sync-queries";
import {
  TEST_CRS,
  TEST_CRS_ID,
  createTestDb,
  destroyTestDb,
} from "./db-helpers";
import {
  ADMIN,
  ENGINEER,
  FIELD,
  MockCloud,
  OUTSIDER,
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

describe("permission matrix rows (§6.5, D-115/D-121)", () => {
  it("pull all members, push admin/engineer, force + audit admin only", () => {
    expect(PERMISSION_MATRIX.pullProject).toEqual([
      "admin",
      "engineer",
      "field",
    ]);
    expect(canPerform("syncProject", "field")).toBe(false);
    expect(canPerform("syncProject", "engineer")).toBe(true);
    expect(canPerform("forceSyncProject", "engineer")).toBe(false);
    expect(canPerform("forceSyncProject", "admin")).toBe(true);
    expect(canPerform("viewAuditLog", "engineer")).toBe(false);
    expect(canPerform("viewAuditLog", "admin")).toBe(true);
    expect(canPerform("pullProject", null)).toBe(false);
  });
});

describe("data-layer gates (P-07)", () => {
  it("Field syncs restricted own-work only (D-230); engineer pushes; non-member gets not-found", async () => {
    const { project } = await seedProject(db);
    await addMember(project.id, ENGINEER, "engineer", db, ADMIN);
    await addMember(project.id, FIELD, "field", db, ADMIN);
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");

    // D-230 restricted flip: Field sync runs, but only its
    // own work may push — office records are held by name.
    const fieldPush = await executeSyncProject(db, cloud, project.id, FIELD, "sync");
    expect(fieldPush.ok).toBe(true);
    if (fieldPush.ok) {
      expect(
        fieldPush.value.notes?.join(" ") ?? "",
      ).toContain("field restricted push");
    }
    const fieldPull = await executeSyncProject(
      db,
      cloud,
      project.id,
      FIELD,
      "pull-only",
    );
    expect(fieldPull.ok).toBe(true);

    cloud.actorId = ENGINEER;
    const engineerPush = await executeSyncProject(
      db,
      cloud,
      project.id,
      ENGINEER,
      "sync",
    );
    expect(engineerPush.ok).toBe(true);

    const outsider = await executeSyncProject(
      db,
      cloud,
      project.id,
      OUTSIDER,
      "pull-only",
    );
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) {
      expect(outsider.errors[0]).toBe(`project ${project.id} not found`);
    }
    const outsiderPull = await pullCloudProject(db, cloud, project.id, OUTSIDER);
    expect(outsiderPull.ok).toBe(false);
  });

  it("audit read is admin-only; signed-out sync is declared unavailable", async () => {
    const { project } = await seedProject(db);
    await addMember(project.id, ENGINEER, "engineer", db, ADMIN);
    const engineerAudit = await listAuditLog(db, project.id, ENGINEER);
    expect(engineerAudit.ok).toBe(false);
    const adminAudit = await listAuditLog(db, project.id, ADMIN);
    expect(adminAudit.ok).toBe(true);
    if (adminAudit.ok) expect(adminAudit.value.total).toBeGreaterThan(0);

    const signedOut = await executeSyncProject(
      db,
      cloud,
      project.id,
      "local-user",
      "sync",
    );
    expect(signedOut.ok).toBe(false);
  });

  it("another user's audit rows and new records are held, declared", async () => {
    const { project, dataset } = await seedProject(db);
    await addMember(project.id, ENGINEER, "engineer", db, ADMIN);
    // Engineer creates a point locally (audit actor = engineer).
    const point = await createPoint(
      project.id,
      dataset.id,
      {
        code: "P-ENG",
        easting: 500_200,
        northing: 1_000_200,
        elevation: null,
        heightKind: "unknown",
        crs: TEST_CRS_ID,
      },
      db,
      ENGINEER,
    );
    expect(point.ok).toBe(true);
    // Admin syncs first: engineer's new point + audit row held.
    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.value.held.some(
        (held) => held.entity === "points" && held.reason.includes("creator"),
      ),
    ).toBe(true);
    expect(
      result.value.held.some((held) => held.entity === "auditLog"),
    ).toBe(true);
    expect(cloud.rows("points").some((row) => row.code === "P-ENG")).toBe(false);
    // Engineer then pushes their own.
    cloud.actorId = ENGINEER;
    const own = await executeSyncProject(db, cloud, project.id, ENGINEER, "sync");
    expect(own.ok).toBe(true);
    expect(cloud.rows("points").some((row) => row.code === "P-ENG")).toBe(true);
  });
});

describe("adoption (D-112/D-114)", () => {
  async function seedLocalUserProject() {
    const project = await createProject(
      { name: "Local Work", createdBy: "local-user" },
      db,
      "local-user",
    );
    if (!project.ok) throw new Error(project.errors.join("; "));
    const dataset = await createDataset(
      {
        projectId: project.value.id,
        name: "Field A",
        type: "field",
        ownerId: "local-user",
        source: { kind: "total-station" },
        crs: TEST_CRS,
      },
      db,
      "local-user",
    );
    if (!dataset.ok) throw new Error(dataset.errors.join("; "));
    const point = await createPoint(
      project.value.id,
      dataset.value.id,
      {
        code: "P-001",
        easting: 500_000,
        northing: 1_000_000,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      db,
      "local-user",
    );
    if (!point.ok) throw new Error(point.errors.join("; "));
    return { project: project.value, dataset: dataset.value };
  }

  it("requires consent, rewrites identity, keeps pre-adoption audit local", async () => {
    const { project } = await seedLocalUserProject();
    const listed = await listAdoptableProjects(db, ADMIN);
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.value).toHaveLength(1);

    const noConsent = await adoptProject(db, cloud, project.id, ADMIN, false);
    expect(noConsent.ok).toBe(false);
    expect(cloud.rows("projects")).toHaveLength(0);

    const adopted = await adoptProject(db, cloud, project.id, ADMIN, true);
    expect(adopted.ok).toBe(true);
    if (!adopted.ok) return;
    // PS-12 live P-08: adoption sync must finish clean — the
    // replaced local membership's intent is superseded by the
    // cloud row, never held pending forever.
    expect(adopted.value.sync.status).toBe("completed");
    expect(adopted.value.sync.pendingAfter).toBe(0);
    expect(cloud.rows("projects")).toHaveLength(1);
    expect(cloud.rows("points")).toHaveLength(1);
    expect(cloud.rows("points")[0]?.created_by).toBe(ADMIN);
    const localProject = await db.projects.get(project.id);
    expect(localProject?.createdBy).toBe(ADMIN);
    const audit = await db.auditLog.toArray();
    expect(audit.some((entry) => entry.action === "project.adopt")).toBe(true);
    const localOnly = audit.filter((entry) => entry.localOnly === true);
    expect(localOnly.length).toBeGreaterThan(0);
    // No local-only row reached the cloud (D-114).
    const cloudAuditIds = new Set(cloud.rows("audit_log").map((row) => row.id));
    expect(localOnly.every((entry) => !cloudAuditIds.has(entry.id))).toBe(true);
    const state = await db.syncState.get(project.id);
    expect(state?.adoptedAt).toBeDefined();
  });

  it("declining keeps the project local and declared", async () => {
    const { project } = await seedLocalUserProject();
    const declined = await declineAdoption(db, project.id, ADMIN);
    expect(declined.ok).toBe(true);
    const listed = await listAdoptableProjects(db, ADMIN);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value[0]?.declined).toBe(true);
    }
    expect(cloud.rows("projects")).toHaveLength(0);
    // Normal sync refuses a local-user project by name.
    const sync = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(sync.ok).toBe(false);
  });

  it("same-id collision under another owner is refused, nothing rewritten", async () => {
    const { project } = await seedLocalUserProject();
    cloud.seed("projects", {
      id: project.id,
      name: "Someone Else",
      description: null,
      status: "active",
      created_by: OUTSIDER,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    const adopted = await adoptProject(db, cloud, project.id, ADMIN, true);
    expect(adopted.ok).toBe(false);
    const localProject = await db.projects.get(project.id);
    expect(localProject?.createdBy).toBe("local-user");
  });
});
