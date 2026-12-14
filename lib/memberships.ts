/**
 * Project memberships — SURVEM-PS-01 §6.3 (P-06).
 *
 * Membership is per project: a record ties one user id to one project
 * id with one role (`admin | engineer | field`). The creator of a
 * project becomes its `admin` member automatically (see createProject
 * in lib/projects.ts, which inserts the membership in the same
 * transaction as the project).
 *
 * Enforcement model:
 *
 * - Every data-layer function in lib/projects.ts and lib/datasets.ts
 *   checks access through the guards below (`requireProjectAccess` /
 *   `requireProjectRole`) BEFORE doing any work, so a caller cannot
 *   bypass the matrix by calling a lower function. Hiding things in
 *   the UI alone is not protection (§6.2).
 * - A non-member gets the exact not-found error a missing record
 *   would produce (AC-07): `requireProjectAccess` returns the shared
 *   project-not-found string, never a "no access" hint.
 * - A member with the wrong role gets an explicit permission-denied
 *   error naming the operation and the roles that may do it.
 *
 * Membership changes are data-layer only in this spec: there is no
 * member-management UI. addMember / removeMember / changeMemberRole
 * require an admin of the project. Removing or demoting the LAST admin
 * is rejected — an admin-less project could never be managed again.
 * Removing a member deletes only the membership record (No Blind
 * Deletion, §5.2): the project's datasets and their ownerId fields are
 * untouched.
 */

import { db, type SurvemDb } from "./db";
import { withStorageErrors } from "./storage-errors";
import {
  PERMISSION_MATRIX,
  canPerform,
  permissionDeniedError,
  projectNotFoundError,
  resolveActingUserId,
  type PermissionOperation,
} from "./permissions";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { ProjectMembership, ProjectRole } from "./types";
import {
  isNonEmptyString,
  validateMembership,
  type ValidationResult,
} from "./validation";

/**
 * Result of an access check: either the acting user's role in the
 * project, or a safe error. A non-member failure carries the
 * not-found string; a wrong-role failure carries the denial string.
 */
export type AccessCheck =
  | { ok: true; role: ProjectRole }
  | { ok: false; errors: string[] };

/** The acting user's role in a project, or null when not a member. */
export async function getMembershipRole(
  projectId: string,
  userId: string,
  dbInstance: SurvemDb = db,
): Promise<ProjectRole | null> {
  const member = await dbInstance.memberships
    .where("[projectId+userId]")
    .equals([projectId, userId])
    .first();
  return member === undefined ? null : member.role;
}

/**
 * Membership gate: the acting user must be a member of the project.
 * A non-member (or a missing project — the two are indistinguishable
 * here by design) fails with the project-not-found error (AC-07).
 */
async function requireProjectAccessImpl(
  projectId: string,
  actingUserId: string,
  dbInstance: SurvemDb = db,
): Promise<AccessCheck> {
  const role = await getMembershipRole(projectId, actingUserId, dbInstance);
  if (role === null) {
    return { ok: false, errors: [projectNotFoundError(projectId)] };
  }
  return { ok: true, role };
}

export const requireProjectAccess = withStorageErrors("requireProjectAccess", requireProjectAccessImpl);

/**
 * Role gate: the acting user must be a member AND hold a role the
 * matrix allows for the operation. The matrix
 * (PERMISSION_MATRIX in lib/permissions.ts) is the single source of
 * truth — the allowed roles are never re-typed at a call site.
 */
async function requireProjectRoleImpl(
  projectId: string,
  actingUserId: string,
  operation: PermissionOperation,
  dbInstance: SurvemDb = db,
): Promise<AccessCheck> {
  const access = await requireProjectAccess(
    projectId,
    actingUserId,
    dbInstance,
  );
  if (!access.ok) {
    return access;
  }
  if (!canPerform(operation, access.role)) {
    return {
      ok: false,
      errors: [
        permissionDeniedError(operation, PERMISSION_MATRIX[operation]),
      ],
    };
  }
  return access;
}

export const requireProjectRole = withStorageErrors("requireProjectRole", requireProjectRoleImpl);

/**
 * Who may create a project (§6.3 matrix row "create project: admin
 * only"). Roles exist only inside a project, so the rule is: an acting
 * user may create a project when they hold an admin membership in at
 * least one project, or hold no memberships at all (bootstrap — the
 * first project must be creatable, and its creator becomes its admin).
 * An engineer or field member with no admin membership anywhere is
 * denied. This interpretation is documented because the matrix row
 * alone does not say how a role-less user creates the first project.
 */
export async function canCreateProject(
  userId: string,
  dbInstance: SurvemDb = db,
): Promise<boolean> {
  const memberships = await dbInstance.memberships
    .where("userId")
    .equals(userId)
    .toArray();
  if (memberships.length === 0) {
    return true;
  }
  return memberships.some((member) => member.role === "admin");
}

/**
 * Build the admin membership a project's creator gets automatically.
 * Pure construction + validation: the caller (createProject) inserts
 * the record in the same transaction as the project itself.
 */
export function buildAdminMembership(
  projectId: string,
  userId: string,
  stamp: number,
): ValidationResult<ProjectMembership> {
  return validateMembership({
    id: crypto.randomUUID(),
    projectId,
    userId,
    role: "admin",
    createdAt: stamp,
    updatedAt: stamp,
  });
}

/**
 * List a project's members (admin only — membership is administered
 * by the project's admins, §3.1). A non-member gets the not-found
 * error, exactly as for a missing project (AC-07).
 */
async function listMembersImpl(
  projectId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ProjectMembership[]>> {
  const actor = resolveActingUserId(actingUserId);
  const access = await requireProjectRole(
    projectId,
    actor,
    "manageMembers",
    dbInstance,
  );
  if (!access.ok) {
    return access;
  }
  const members = await dbInstance.memberships
    .where("projectId")
    .equals(projectId)
    .sortBy("createdAt");
  return { ok: true, value: members };
}

export const listMembers = withStorageErrors("listMembers", listMembersImpl);

/**
 * Add a member to a project (admin only). The user id needs no
 * registry in this MVP: any non-empty user id string is acceptable,
 * and the role must be a valid MVP role. Adding someone who is
 * already a member is an error, not a silent no-op.
 */
async function addMemberImpl(
  projectId: string,
  userId: string,
  role: ProjectRole,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ProjectMembership>> {
  const actor = resolveActingUserId(actingUserId);
  const access = await requireProjectRole(
    projectId,
    actor,
    "manageMembers",
    dbInstance,
  );
  if (!access.ok) {
    return access;
  }
  if (!isNonEmptyString(userId)) {
    return {
      ok: false,
      errors: ["userId is required and must be a non-empty string"],
    };
  }
  const stamp = now();
  const candidate: ProjectMembership = {
    id: crypto.randomUUID(),
    projectId,
    userId,
    role,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const validated = validateMembership(candidate);
  if (!validated.ok) {
    return validated;
  }
  const existing = await getMembershipRole(projectId, userId, dbInstance);
  if (existing !== null) {
    return {
      ok: false,
      errors: [
        `user ${userId} is already a member of project ${projectId}`,
      ],
    };
  }
  await dbInstance.transaction(
    "rw",
    dbInstance.memberships,
    dbInstance.syncOutbox,
    dbInstance.auditLog,
    async () => {
      await dbInstance.memberships.add(validated.value);
      await writeSyncHook(dbInstance, {
        projectId,
        actorId: actor,
        action: "membership.add",
        entity: "memberships",
        recordId: validated.value.id,
        intents: [{ entity: "memberships", recordId: validated.value.id }],
        details: { userId, role },
        at: stamp,
      });
    },
  );
  return validated;
}

export const addMember = withStorageErrors("addMember", addMemberImpl);

/**
 * Remove a member from a project (admin only). Removing the LAST admin
 * is rejected — an admin-less project could never be managed again.
 * Only the membership record is deleted; the project's datasets and
 * their ownerId fields are untouched (No Blind Deletion, §5.2).
 */
async function removeMemberImpl(
  projectId: string,
  userId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ProjectMembership>> {
  const actor = resolveActingUserId(actingUserId);
  const access = await requireProjectRole(
    projectId,
    actor,
    "manageMembers",
    dbInstance,
  );
  if (!access.ok) {
    return access;
  }
  const member = await dbInstance.memberships
    .where("[projectId+userId]")
    .equals([projectId, userId])
    .first();
  if (member === undefined) {
    return {
      ok: false,
      errors: [`user ${userId} is not a member of project ${projectId}`],
    };
  }
  if (member.role === "admin") {
    const members = await dbInstance.memberships
      .where("projectId")
      .equals(projectId)
      .toArray();
    const adminCount = members.filter((m) => m.role === "admin").length;
    if (adminCount <= 1) {
      return {
        ok: false,
        errors: ["cannot remove the last admin of a project"],
      };
    }
  }
  await dbInstance.transaction(
    "rw",
    dbInstance.memberships,
    dbInstance.syncOutbox,
    dbInstance.auditLog,
    async () => {
      await dbInstance.memberships.delete(member.id);
      // The one synced delete (D-120): the intent carries the
      // identifiers because the record itself is gone (§4.2).
      await writeSyncHook(dbInstance, {
        projectId,
        actorId: actor,
        action: "membership.remove",
        entity: "memberships",
        recordId: member.id,
        intents: [
          {
            entity: "memberships",
            recordId: member.id,
            operation: "membership-delete",
            membershipUserId: userId,
          },
        ],
        details: { userId, role: member.role },
        at: now(),
      });
    },
  );
  return { ok: true, value: member };
}

export const removeMember = withStorageErrors("removeMember", removeMemberImpl);

/**
 * Change a member's role (admin only). Demoting the LAST admin is
 * rejected, for the same reason removing one is. Changing to the
 * role the member already has succeeds.
 */
async function changeMemberRoleImpl(
  projectId: string,
  userId: string,
  newRole: ProjectRole,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ProjectMembership>> {
  const actor = resolveActingUserId(actingUserId);
  const access = await requireProjectRole(
    projectId,
    actor,
    "manageMembers",
    dbInstance,
  );
  if (!access.ok) {
    return access;
  }
  const member = await dbInstance.memberships
    .where("[projectId+userId]")
    .equals([projectId, userId])
    .first();
  if (member === undefined) {
    return {
      ok: false,
      errors: [`user ${userId} is not a member of project ${projectId}`],
    };
  }
  // No-op role change: succeeds with no write/audit/intent.
  if (member.role === newRole) {
    return { ok: true, value: member };
  }
  if (member.role === "admin" && newRole !== "admin") {
    const members = await dbInstance.memberships
      .where("projectId")
      .equals(projectId)
      .toArray();
    const adminCount = members.filter((m) => m.role === "admin").length;
    if (adminCount <= 1) {
      return {
        ok: false,
        errors: ["cannot demote the last admin of a project"],
      };
    }
  }
  const merged: ProjectMembership = {
    ...member,
    role: newRole,
    updatedAt: now(),
  };
  const validated = validateMembership(merged);
  if (!validated.ok) {
    return validated;
  }
  await dbInstance.transaction(
    "rw",
    dbInstance.memberships,
    dbInstance.syncOutbox,
    dbInstance.auditLog,
    async () => {
      await dbInstance.memberships.put(validated.value);
      await writeSyncHook(dbInstance, {
        projectId,
        actorId: actor,
        action: "membership.update",
        entity: "memberships",
        recordId: validated.value.id,
        intents: [{ entity: "memberships", recordId: validated.value.id }],
        details: { userId, fromRole: member.role, toRole: newRole },
        at: validated.value.updatedAt,
      });
    },
  );
  return validated;
}

export const changeMemberRole = withStorageErrors("changeMemberRole", changeMemberRoleImpl);
