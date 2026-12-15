/**
 * Permission matrix tests — SURVEM-PS-01 P-06 (§6.3, §8 AC-07).
 *
 * Crosses every §6.3 operation with admin / engineer / field /
 * non-member and asserts allowed vs denied. AC-07 error-equivalence
 * (non-member errors identical to missing-record errors) lives in
 * permissions-ac07.test.ts.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import {
  archiveDataset,
  createDataset,
  getDatasetById,
  listDatasets,
  unarchiveDataset,
  updateDataset,
} from "../datasets";
import {
  addMember,
  changeMemberRole,
  getMembershipRole,
  listMembers,
  removeMember,
} from "../memberships";
import { PERMISSION_MATRIX } from "../permissions";
import {
  archiveProject,
  createProject,
  getProjectById,
  listProjects,
  unarchiveProject,
  updateProject,
} from "../projects";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  FRESH_ID,
  OUTSIDER_ID,
  addMemberAs,
  createTestDb,
  destroyTestDb,
  makeDatasetAs,
  makeProjectAs,
  seedProject,
} from "./permissions-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("the §6.3 matrix as data", () => {
  it("matches the approved table, role for role", () => {
    expect(PERMISSION_MATRIX).toEqual({
      createProject: ["admin"],
      updateProject: ["admin"],
      archiveProject: ["admin"],
      createDataset: ["admin", "engineer"],
      updateDataset: ["admin", "engineer"],
      archiveDataset: ["admin", "engineer"],
      viewProject: ["admin", "engineer", "field"],
      viewDataset: ["admin", "engineer", "field"],
      manageMembers: ["admin"],
      // PS-02 §6.5 extension (decided 2026-12-04): point/observation
      // writes are admin/engineer only, reads are any assigned
      // member. No updateObservation row — observations are
      // immutable (D-05), so no update operation exists to govern.
      createPoint: ["admin", "engineer"],
      updatePoint: ["admin", "engineer"],
      archivePoint: ["admin", "engineer"],
      viewPoint: ["admin", "engineer", "field"],
      createObservation: ["admin", "engineer"],
      archiveObservation: ["admin", "engineer"],
      viewObservation: ["admin", "engineer", "field"],
      // PS-03 §6.5 extension (decided 2026-12-05): import writes
      // are admin/engineer only, import reports are readable by any
      // assigned member. The gate lands in P-04; the full matrix
      // behavior coverage lands in P-06.
      importPoints: ["admin", "engineer"],
      viewImport: ["admin", "engineer", "field"],
      // PS-04 §6.5 extension (decided 2026-12-06): running COGO is
      // any assigned member (a run writes nothing); saving a derived
      // point is a write, admin/engineer only.
      runCogo: ["admin", "engineer", "field"],
      saveCogoPoint: ["admin", "engineer"],
      // PS-05 §6.5 extension (decided 2026-12-06): evaluating a
      // traverse and reading its stored runs is any assigned
      // member; saving a run and applying adjusted points are
      // writes, admin/engineer only.
      computeTraverse: ["admin", "engineer", "field"],
      saveTraverseRun: ["admin", "engineer"],
      applyTraverse: ["admin", "engineer"],
      viewTraverseRun: ["admin", "engineer", "field"],
      // PS-12 §6.3 extension (decided 2026-12-14, D-146): leveling
      // evaluation/reads any member; save/apply admin/engineer.
      computeLeveling: ["admin", "engineer", "field"],
      computeStakeout: ["admin", "engineer", "field"], // PS-15 D-187
      computeSurface: ["admin", "engineer", "field"], // PS-16 D-205
      computeVolume: ["admin", "engineer", "field"], // PS-17 D-222
      viewVolume: ["admin", "engineer", "field"], // PS-17 D-222
      importCloud: ["admin", "engineer"], // PS-20 §6
      deriveCloud: ["admin", "engineer"], // PS-20 §6
      viewCloud: ["admin", "engineer", "field"], // PS-20 §6
      saveLevelingRun: ["admin", "engineer"],
      applyLeveling: ["admin", "engineer"],
      viewLevelingRun: ["admin", "engineer", "field"],
      // PS-06 §6.5 extension (decided 2026-12-13, D-60): QA
      // evaluation and run/issue reads are any assigned member;
      // saving a run and resolving an issue are writes,
      // admin/engineer only.
      runQaQc: ["admin", "engineer", "field"],
      saveQaRun: ["admin", "engineer"],
      saveStakeoutRun: ["admin", "engineer"], // PS-15 D-187
      saveSurface: ["admin", "engineer"], // PS-16 D-205
      saveVolume: ["admin", "engineer"], // PS-17 D-222
      resolveQaIssue: ["admin", "engineer"],
      viewQaRun: ["admin", "engineer", "field"],
      // PS-07 §6.5 extension (decided 2026-12-13, D-72): preview
      // + generate is data leaving the system, admin/engineer
      // only; reading export records is any assigned member.
      exportDataset: ["admin", "engineer"],
      viewExport: ["admin", "engineer", "field"],
      generateReport: ["admin", "engineer"],
      viewReport: ["admin", "engineer", "field"],
      // PS-14 extension (decided 2026-12-15, D-166): no new
      // roles; submit/reject/approve admin/engineer, read all.
      submitReview: ["admin", "engineer"],
      reviewDataset: ["admin", "engineer"],
      approveDataset: ["admin", "engineer"],
      viewReview: ["admin", "engineer", "field"],
      viewStakeoutRun: ["admin", "engineer", "field"], // PS-15 D-187
      viewSurface: ["admin", "engineer", "field"], // PS-16 D-205
      // PS-08 §6.5 extension (decided 2026-12-14, D-85): the map
      // is a read surface — any assigned member, Field included.
      viewMap: ["admin", "engineer", "field"],
      // PS-19 §6 extension (decided 2026-12-15, D-251/D-255):
      // basemap overlay is view-only, any assigned member.
      viewBasemap: ["admin", "engineer", "field"],
      viewConverted: ["admin", "engineer", "field"],
      // PS-10 §6.5 extension (decided 2026-12-14, D-115/D-121):
      // pull any member (Field pull-only), push admin/engineer,
      // force-push and audit read admin only.
      pullProject: ["admin", "engineer", "field"],
      syncProject: ["admin", "engineer"],
      // PS-18 D-230/D-233: tasks office-created, transitions
      // + capture include Field (scope-guarded), restricted
      // own-work push is Field-only.
      createTask: ["admin", "engineer"],
      assignTask: ["admin", "engineer"],
      transitionTask: ["admin", "engineer", "field"],
      captureField: ["admin", "engineer", "field"],
      pushOwnFieldWork: ["field"],
      forceSyncProject: ["admin"],
      viewAuditLog: ["admin"],
      // PS-21 D-302: assistant admin/engineer only, Field deferred.
      useAssistant: ["admin", "engineer"],
    });
  });
});

describe("creator becomes admin", () => {
  it("a fresh user creating a project becomes its admin and sees it listed", async () => {
    const project = await makeProjectAs(db, FRESH_ID, "First Project");
    expect(
      await getMembershipRole(project.id, FRESH_ID, db),
    ).toBe("admin");
    const listed = await listProjects(db, FRESH_ID);
    expect(listed.map((p) => p.id)).toEqual([project.id]);
  });
});

describe("create project", () => {
  it("an admin of another project may create a new one", async () => {
    await seedProject(db, "Project A");
    const created = await createProject(
      { name: "Project B", createdBy: ADMIN_ID },
      db,
      ADMIN_ID,
    );
    expect(created.ok).toBe(true);
  });

  it("an engineer or field member with no admin membership may not create one", async () => {
    await seedProject(db, "Project A");
    for (const userId of [ENGINEER_ID, FIELD_ID]) {
      const created = await createProject(
        { name: "Sneaky Project", createdBy: userId },
        db,
        userId,
      );
      expect(created.ok).toBe(false);
      if (!created.ok) {
        expect(created.errors.join(" ")).toMatch(/permission denied/);
        expect(created.errors.join(" ")).toMatch(/createProject/);
      }
    }
    // Nothing was created: the list is still just Project A.
    expect(await listProjects(db, ADMIN_ID)).toHaveLength(1);
  });
});

describe("project write operations", () => {
  it("admin may update, archive and unarchive; engineer and field may not", async () => {
    const { project } = await seedProject(db);
    for (const userId of [ENGINEER_ID, FIELD_ID]) {
      const updated = await updateProject(
        project.id,
        { name: "Hijacked" },
        db,
        userId,
      );
      expect(updated.ok).toBe(false);
      if (!updated.ok) {
        expect(updated.errors.join(" ")).toMatch(/permission denied/);
      }
      const archived = await archiveProject(project.id, db, userId);
      expect(archived.ok).toBe(false);
    }
    expect(
      (await updateProject(project.id, { name: "Renamed" }, db, ADMIN_ID))
        .ok,
    ).toBe(true);
    expect((await archiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    // A non-admin cannot "archive" even an already-archived project:
    // the role check runs before the idempotent early return.
    expect((await archiveProject(project.id, db, ENGINEER_ID)).ok).toBe(
      false,
    );
    expect((await unarchiveProject(project.id, db, ADMIN_ID)).ok).toBe(
      true,
    );
    const reread = await getProjectById(project.id, db, ADMIN_ID);
    if (!reread.ok) {
      throw new Error("setup read failed");
    }
    expect(reread.value.name).toBe("Renamed");
  });
});

describe("dataset write operations", () => {
  it("admin and engineer may create datasets; field may not", async () => {
    const { project } = await seedProject(db);
    const byEngineer = await makeDatasetAs(
      db,
      project.id,
      ENGINEER_ID,
      "Engineer Dataset",
      "design",
    );
    expect(byEngineer.name).toBe("Engineer Dataset");
    const byField = await createDataset(
      {
        projectId: project.id,
        name: "Field Dataset",
        type: "field",
        ownerId: FIELD_ID,
        source: { kind: "total-station" },
      },
      db,
      FIELD_ID,
    );
    expect(byField.ok).toBe(false);
    if (!byField.ok) {
      expect(byField.errors.join(" ")).toMatch(/permission denied/);
      expect(byField.errors.join(" ")).toMatch(/createDataset/);
    }
  });

  it("admin and engineer may update and archive datasets; field may not", async () => {
    const { project, dataset } = await seedProject(db);
    const renamed = await updateDataset(
      project.id,
      dataset.id,
      { name: "Renamed by engineer" },
      db,
      ENGINEER_ID,
    );
    expect(renamed.ok).toBe(true);
    const archived = await archiveDataset(
      project.id,
      dataset.id,
      db,
      ENGINEER_ID,
    );
    expect(archived.ok).toBe(true);
    const restored = await unarchiveDataset(
      project.id,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(restored.ok).toBe(true);
    for (const userId of [FIELD_ID]) {
      expect(
        (
          await updateDataset(
            project.id,
            dataset.id,
            { name: "Hijacked" },
            db,
            userId,
          )
        ).ok,
      ).toBe(false);
      expect((await archiveDataset(project.id, dataset.id, db, userId)).ok).toBe(
        false,
      );
    }
    const reread = await getDatasetById(project.id, dataset.id, db, ADMIN_ID);
    if (!reread.ok) {
      throw new Error("setup read failed");
    }
    expect(reread.value.name).toBe("Renamed by engineer");
    expect(reread.value.status).toBe("active");
  });
});

describe("field is read-only, not locked out", () => {
  it("a field member may read the project and its datasets", async () => {
    const { project, dataset } = await seedProject(db);
    expect((await getProjectById(project.id, db, FIELD_ID)).ok).toBe(true);
    const listed = await listDatasets(project.id, {}, db, FIELD_ID);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value.map((d) => d.id)).toEqual([dataset.id]);
    }
    expect(
      (await getDatasetById(project.id, dataset.id, db, FIELD_ID)).ok,
    ).toBe(true);
  });
});

describe("listProjects membership filtering (FR-02)", () => {
  it("each user sees only the projects they belong to", async () => {
    const a = await seedProject(db, "Project A");
    const b = await makeProjectAs(db, "user-admin-2", "Project B");
    expect(await listProjects(db, ADMIN_ID)).toHaveLength(1);
    expect((await listProjects(db, ADMIN_ID))[0].id).toBe(a.project.id);
    expect((await listProjects(db, ENGINEER_ID))[0].id).toBe(a.project.id);
    expect((await listProjects(db, FIELD_ID))[0].id).toBe(a.project.id);
    expect(await listProjects(db, "user-admin-2")).toHaveLength(1);
    expect((await listProjects(db, "user-admin-2"))[0].id).toBe(b.id);
    expect(await listProjects(db, OUTSIDER_ID)).toEqual([]);
  });
});

describe("membership changes", () => {
  it("manageMembers is admin-only", async () => {
    const { project } = await seedProject(db);
    for (const userId of [ENGINEER_ID, FIELD_ID]) {
      expect(
        (
          await addMember(project.id, "user-new", "field", db, userId)
        ).ok,
      ).toBe(false);
      expect(
        (
          await removeMember(project.id, ENGINEER_ID, db, userId)
        ).ok,
      ).toBe(false);
      expect(
        (
          await changeMemberRole(project.id, ENGINEER_ID, "field", db, userId)
        ).ok,
      ).toBe(false);
      expect((await listMembers(project.id, db, userId)).ok).toBe(false);
    }
    const added = await addMember(project.id, "user-new", "field", db, ADMIN_ID);
    expect(added.ok).toBe(true);
    const members = await listMembers(project.id, db, ADMIN_ID);
    expect(members.ok).toBe(true);
    if (members.ok) {
      expect(members.value.map((m) => m.userId).sort()).toEqual(
        [ADMIN_ID, ENGINEER_ID, FIELD_ID, "user-new"].sort(),
      );
    }
  });

  it("adding an existing member or an invalid role is an error", async () => {
    const { project } = await seedProject(db);
    expect(
      (await addMember(project.id, ENGINEER_ID, "field", db, ADMIN_ID)).ok,
    ).toBe(false);
    expect(
      (
        await addMember(
          project.id,
          "user-new",
          "superuser" as never,
          db,
          ADMIN_ID,
        )
      ).ok,
    ).toBe(false);
  });

  it("a role change takes effect immediately", async () => {
    const { project } = await seedProject(db);
    expect(
      (
        await changeMemberRole(project.id, ENGINEER_ID, "field", db, ADMIN_ID)
      ).ok,
    ).toBe(true);
    expect(
      (
        await createDataset(
          {
            projectId: project.id,
            name: "No longer allowed",
            type: "field",
            ownerId: ENGINEER_ID,
            source: { kind: "total-station" },
          },
          db,
          ENGINEER_ID,
        )
      ).ok,
    ).toBe(false);
    expect(
      (
        await changeMemberRole(
          project.id,
          FIELD_ID,
          "engineer",
          db,
          ADMIN_ID,
        )
      ).ok,
    ).toBe(true);
    const created = await makeDatasetAs(
      db,
      project.id,
      FIELD_ID,
      "Now allowed",
      "design",
    );
    expect(created.name).toBe("Now allowed");
  });

  it("removing a member takes effect immediately", async () => {
    const { project } = await seedProject(db);
    expect(
      (await removeMember(project.id, ENGINEER_ID, db, ADMIN_ID)).ok,
    ).toBe(true);
    const read = await getProjectById(project.id, db, ENGINEER_ID);
    expect(read.ok).toBe(false);
    if (!read.ok) {
      expect(read.errors.join(" ")).toMatch(/not found/);
    }
    expect(await listProjects(db, ENGINEER_ID)).toEqual([]);
  });

  it("the last admin can neither be removed nor demoted", async () => {
    const { project } = await seedProject(db);
    expect(
      (await removeMember(project.id, ADMIN_ID, db, ADMIN_ID)).ok,
    ).toBe(false);
    expect(
      (
        await changeMemberRole(project.id, ADMIN_ID, "engineer", db, ADMIN_ID)
      ).ok,
    ).toBe(false);
    // With a second admin, removing the first one is fine.
    await addMemberAs(db, project.id, ADMIN_ID, "user-admin-2", "admin");
    expect(
      (await removeMember(project.id, ADMIN_ID, db, "user-admin-2")).ok,
    ).toBe(true);
    expect(
      await getMembershipRole(project.id, "user-admin-2", db),
    ).toBe("admin");
  });

  it("removing a non-member is an error", async () => {
    const { project } = await seedProject(db);
    expect(
      (await removeMember(project.id, OUTSIDER_ID, db, ADMIN_ID)).ok,
    ).toBe(false);
    expect(
      (
        await changeMemberRole(project.id, OUTSIDER_ID, "field", db, ADMIN_ID)
      ).ok,
    ).toBe(false);
  });
});

describe("archived project still enforces the matrix", () => {
  it("engineer and field stay denied; admin hits the FR-03 rule instead", async () => {
    const { project } = await seedProject(db);
    expect((await archiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    for (const userId of [ENGINEER_ID, FIELD_ID]) {
      const updated = await updateProject(
        project.id,
        { name: "Hijacked" },
        db,
        userId,
      );
      expect(updated.ok).toBe(false);
      if (!updated.ok) {
        expect(updated.errors.join(" ")).toMatch(/permission denied/);
      }
    }
    const adminEdit = await updateProject(
      project.id,
      { name: "Still blocked" },
      db,
      ADMIN_ID,
    );
    expect(adminEdit.ok).toBe(false);
    if (!adminEdit.ok) {
      expect(adminEdit.errors.join(" ")).toMatch(/archived/);
    }
    expect((await unarchiveProject(project.id, db, ADMIN_ID)).ok).toBe(
      true,
    );
  });

  it("an archived dataset reports the archived error to a permitted role", async () => {
    const { project, dataset } = await seedProject(db);
    expect((await archiveDataset(project.id, dataset.id, db, ADMIN_ID)).ok).toBe(
      true,
    );
    const engineerEdit = await updateDataset(
      project.id,
      dataset.id,
      { name: "Blocked" },
      db,
      ENGINEER_ID,
    );
    expect(engineerEdit.ok).toBe(false);
    if (!engineerEdit.ok) {
      expect(engineerEdit.errors.join(" ")).toMatch(/archived/);
    }
  });
});
