/**
 * Shared setup for the P-06 permission tests.
 *
 * Test files must import "fake-indexeddb/auto" as their FIRST import
 * (Dexie captures the IndexedDB globals when its module loads), then
 * this module. The users below are plain string ids: the data layer
 * treats any non-empty user id as an actor, and the acting user is
 * passed explicitly to every call under test.
 */
import { addMember, getMembershipRole } from "../memberships";
import { createDataset } from "../datasets";
import { createProject } from "../projects";
import type { SurvemDb } from "../db";
import type { CrsDescriptor, DatasetType, ProjectRole } from "../types";
import {
  TEST_CRS,
  UNKNOWN_ID,
  createTestDb,
  destroyTestDb,
} from "./db-helpers";

export { TEST_CRS, UNKNOWN_ID, createTestDb, destroyTestDb };

export const ADMIN_ID = "user-admin";
export const ENGINEER_ID = "user-engineer";
export const FIELD_ID = "user-field";
export const OUTSIDER_ID = "user-outsider";
export const FRESH_ID = "user-fresh";

/** Create a project acting as `creatorId`. The creator becomes admin. */
export async function makeProjectAs(
  db: SurvemDb,
  creatorId: string,
  name = "Cairo Metro Line 4",
) {
  const result = await createProject(
    { name, description: "test project", createdBy: creatorId },
    db,
    creatorId,
  );
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value;
}

/** Create a dataset acting as `actorId`, owned by them. */
export async function makeDatasetAs(
  db: SurvemDb,
  projectId: string,
  actorId: string,
  name: string,
  type: DatasetType = "field",
  crs?: CrsDescriptor,
) {
  const result = await createDataset(
    {
      projectId,
      name,
      type,
      ownerId: actorId,
      source: { kind: "total-station", reference: "TS-014" },
      ...(crs !== undefined ? { crs } : {}),
    },
    db,
    actorId,
  );
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value;
}

/** Add `userId` to a project, acting as `adminId` (an admin there). */
export async function addMemberAs(
  db: SurvemDb,
  projectId: string,
  adminId: string,
  userId: string,
  role: ProjectRole,
) {
  const result = await addMember(projectId, userId, role, db, adminId);
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value;
}

export interface SeededProject {
  project: Awaited<ReturnType<typeof makeProjectAs>>;
  dataset: Awaited<ReturnType<typeof makeDatasetAs>>;
}

/**
 * Seed one project: created by ADMIN_ID (who becomes its admin),
 * with ENGINEER_ID as engineer and FIELD_ID as field member, plus one
 * dataset created by the admin. OUTSIDER_ID is a member of nothing.
 */
export async function seedProject(
  db: SurvemDb,
  name = "Cairo Metro Line 4",
): Promise<SeededProject> {
  const project = await makeProjectAs(db, ADMIN_ID, name);
  await addMemberAs(db, project.id, ADMIN_ID, ENGINEER_ID, "engineer");
  await addMemberAs(db, project.id, ADMIN_ID, FIELD_ID, "field");
  const dataset = await makeDatasetAs(
    db,
    project.id,
    ADMIN_ID,
    "Dataset A",
    "field",
  );
  return { project, dataset };
}

/**
 * Like `seedProject`, but the dataset declares TEST_CRS (Egypt 1907),
 * so points can be created in it. Used by the PS-02 data-layer tests
 * that need a member-seeded project with a CRS dataset.
 */
export async function seedCrsProject(
  db: SurvemDb,
  name = "Cairo Metro Line 4",
): Promise<SeededProject> {
  const project = await makeProjectAs(db, ADMIN_ID, name);
  await addMemberAs(db, project.id, ADMIN_ID, ENGINEER_ID, "engineer");
  await addMemberAs(db, project.id, ADMIN_ID, FIELD_ID, "field");
  const dataset = await makeDatasetAs(
    db,
    project.id,
    ADMIN_ID,
    "Dataset A",
    "field",
    TEST_CRS,
  );
  return { project, dataset };
}

/** The acting user's role in a project (null when not a member). */
export async function roleOf(
  db: SurvemDb,
  projectId: string,
  userId: string,
) {
  return getMembershipRole(projectId, userId, db);
}
