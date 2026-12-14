/**
 * Project data-layer functions — SURVEM-PS-01 P-03 (§7), permissions
 * enforced in P-06 (§6.3).
 *
 * Every function returns the P-02 discriminated result
 *   { ok: true, value } | { ok: false, errors: string[] }
 * so failures are explicit and must be handled by the caller. A missing
 * project is a clear error, never misleading empty data (FR-10).
 *
 * Permissions (§6.3, approved D-04) are enforced HERE, at the data
 * layer, never in the UI alone (§6.2). Every function takes the acting
 * user as an explicit final parameter; when the caller does not pass
 * one, the local-user placeholder applies (lib/permissions.ts resolves
 * it — Auth wiring replaces that one source, not every call site).
 *
 * - createProject: only an admin may create a project
 *   (canCreateProject in lib/memberships.ts: admin somewhere, or no
 *   memberships at all for the bootstrap first project). The creator
 *   becomes the project's `admin` member automatically, inserted in
 *   the same Dexie transaction as the project itself.
 * - listProjects (FR-02): only the projects the acting user is a
 *   member of. A user with no memberships gets an empty list.
 * - getProjectById: a non-member gets exactly the same "not found"
 *   error as for a missing project (AC-07) — the two cases are
 *   indistinguishable, so no existence or detail leaks.
 * - updateProject / archiveProject / unarchiveProject: admin only.
 *   A member with the wrong role gets an explicit permission-denied
 *   error.
 *
 * FR-03: an archived project cannot be edited except by unarchiving it.
 * An edit that unarchives (status back to "active") may carry other
 * field changes, because the resulting state is an active project being
 * edited; an edit on an archived project that does not unarchive it is
 * rejected. The permission check runs before the FR-03 check, so an
 * engineer editing an archived project is denied for the role, not
 * for the archive state.
 */

import { db, type SurvemDb } from "./db";
import { withStorageErrors } from "./storage-errors";
import {
  buildAdminMembership,
  canCreateProject,
  requireProjectAccess,
  requireProjectRole,
} from "./memberships";
import {
  permissionDeniedError,
  projectNotFoundError,
  resolveActingUserId,
} from "./permissions";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { Project, ProjectStatus } from "./types";
import {
  isUuid,
  validateProject,
  type ValidationResult,
} from "./validation";

export interface CreateProjectInput {
  name: string;
  description?: string;
  createdBy: string;
}

export interface UpdateProjectInput {
  name?: string;
  description?: string;
  status?: ProjectStatus;
}

/**
 * Create a project (FR-01). New projects start `active`. The acting
 * user must satisfy canCreateProject (admin somewhere, or no
 * memberships at all for the bootstrap first project); the creator
 * becomes the project's admin member automatically, in the same
 * transaction as the project insert — a project never exists without
 * its admin.
 */
async function createProjectImpl(
  input: CreateProjectInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Project>> {
  const actor = resolveActingUserId(actingUserId);
  if (!(await canCreateProject(actor, dbInstance))) {
    return {
      ok: false,
      errors: [permissionDeniedError("createProject", ["admin"])],
    };
  }
  const stamp = now();
  const candidate: Project = {
    id: crypto.randomUUID(),
    name: input.name.trim(),
    ...(input.description !== undefined
      ? { description: input.description }
      : {}),
    status: "active",
    createdBy: input.createdBy,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const validated = validateProject(candidate);
  if (!validated.ok) {
    return validated;
  }
  const membership = buildAdminMembership(validated.value.id, actor, stamp);
  if (!membership.ok) {
    return membership;
  }
  await dbInstance.transaction(
    "rw",
    dbInstance.projects,
    dbInstance.memberships,
    // PS-10 FR-02: outbox intents + audit row in the SAME
    // transaction as the mutation — failure rolls back all of it.
    dbInstance.syncOutbox,
    dbInstance.auditLog,
    async () => {
      await dbInstance.projects.add(validated.value);
      await dbInstance.memberships.add(membership.value);
      await writeSyncHook(dbInstance, {
        projectId: validated.value.id,
        actorId: actor,
        action: "project.create",
        entity: "projects",
        recordId: validated.value.id,
        intents: [
          { entity: "projects", recordId: validated.value.id },
          { entity: "memberships", recordId: membership.value.id },
        ],
        details: { createdBy: validated.value.createdBy },
        at: stamp,
      });
    },
  );
  return validated;
}

export const createProject = withStorageErrors("createProject", createProjectImpl);

/**
 * List projects in creation order, filtered to the acting user's
 * memberships (FR-02). A user with no memberships gets an empty list,
 * never another user's projects.
 */
export async function listProjects(
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<Project[]> {
  const actor = resolveActingUserId(actingUserId);
  const memberships = await dbInstance.memberships
    .where("userId")
    .equals(actor)
    .toArray();
  // Dedupe without spreading a Set: the tsconfig target does not allow
  // downlevel iteration of a Set.
  const ids: string[] = [];
  for (const member of memberships) {
    if (!ids.includes(member.projectId)) {
      ids.push(member.projectId);
    }
  }
  if (ids.length === 0) {
    return [];
  }
  const projects = await dbInstance.projects.bulkGet(ids);
  return projects
    .filter((project): project is Project => project !== undefined)
    .sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Get one project by id, or a clear error when it does not exist
 * (FR-10). A non-member gets exactly the same error (AC-07).
 */
async function getProjectByIdImpl(
  id: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Project>> {
  if (!isUuid(id)) {
    return { ok: false, errors: ["id must be a valid UUID"] };
  }
  const actor = resolveActingUserId(actingUserId);
  const access = await requireProjectAccess(id, actor, dbInstance);
  if (!access.ok) {
    return access;
  }
  const project = await dbInstance.projects.get(id);
  if (project === undefined) {
    // Unreachable in practice (a membership implies the project
    // exists — projects are never hard-deleted), kept as a guard.
    return { ok: false, errors: [projectNotFoundError(id)] };
  }
  return { ok: true, value: project };
}

export const getProjectById = withStorageErrors("getProjectById", getProjectByIdImpl);

/**
 * F-03 freeze (owner decision 2026-12-04): an archived project
 * freezes ALL dataset writes inside it. Callers in lib/datasets.ts
 * check this after the role check — so a wrong-role actor is denied
 * for the role, not for the archive state (the same convention as
 * the FR-03 check in updateProject) — and before doing any dataset
 * work. Reads are unaffected: archived data stays readable (AC-06).
 * A non-member gets the project-not-found error via getProjectById
 * (AC-07); for a member the project always exists here.
 */
export async function requireProjectNotArchived(
  id: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<{ ok: true } | { ok: false; errors: string[] }> {
  const current = await getProjectById(id, dbInstance, actingUserId);
  if (!current.ok) {
    return current;
  }
  if (current.value.status === "archived") {
    return {
      ok: false,
      errors: [
        "project is archived — unarchive the project before changing its datasets (FR-03)",
      ],
    };
  }
  return { ok: true };
}

/**
 * Edit name / description / status (FR-03). Admin only. The archived-
 * project guard below applies. `updatedAt` is refreshed on every
 * accepted edit.
 */
async function updateProjectImpl(
  id: string,
  changes: UpdateProjectInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Project>> {
  const actor = resolveActingUserId(actingUserId);
  const access = await requireProjectRole(
    id,
    actor,
    "updateProject",
    dbInstance,
  );
  if (!access.ok) {
    return access;
  }
  const current = await getProjectById(id, dbInstance, actor);
  if (!current.ok) {
    return current;
  }
  const project = current.value;
  // No-op edit (incl. re-archive): succeeds with no write, no
  // audit row and no sync intent (PS-10 review minor).
  const isNoOp =
    (changes.name === undefined || changes.name.trim() === project.name) &&
    (changes.description === undefined ||
      changes.description === project.description) &&
    (changes.status === undefined || changes.status === project.status);
  if (isNoOp) return current;
  if (project.status === "archived" && changes.status !== "active") {
    return {
      ok: false,
      errors: [
        "project is archived — unarchive it before editing (FR-03)",
      ],
    };
  }
  const merged: Project = {
    ...project,
    ...(changes.name !== undefined ? { name: changes.name.trim() } : {}),
    ...(changes.description !== undefined
      ? { description: changes.description }
      : {}),
    ...(changes.status !== undefined ? { status: changes.status } : {}),
    updatedAt: now(),
  };
  const stamp = merged.updatedAt;
  const validated = validateProject(merged);
  if (!validated.ok) {
    return validated;
  }
  // PS-10 §5.5: archive/unarchive are their own audit actions;
  // any other accepted edit is project.update. (archiveProject /
  // unarchiveProject delegate here; their idempotent no-op returns
  // before this point, so a no-op writes no audit row.)
  const action =
    project.status !== "archived" && validated.value.status === "archived"
      ? "project.archive"
      : project.status === "archived" && validated.value.status === "active"
        ? "project.unarchive"
        : "project.update";
  await dbInstance.transaction(
    "rw",
    dbInstance.projects,
    dbInstance.syncOutbox,
    dbInstance.auditLog,
    async () => {
      await dbInstance.projects.put(validated.value);
      await writeSyncHook(dbInstance, {
        projectId: id,
        actorId: actor,
        action,
        entity: "projects",
        recordId: id,
        intents: [{ entity: "projects", recordId: id }],
        details: {
          statusBefore: project.status,
          statusAfter: validated.value.status,
        },
        at: stamp,
      });
    },
  );
  return validated;
}

export const updateProject = withStorageErrors("updateProject", updateProjectImpl);

/**
 * Archive a project. Admin only. Idempotent: archiving an archived
 * project succeeds — but the role check runs first, so a non-admin
 * cannot "archive" even an already-archived project.
 */
async function archiveProjectImpl(
  id: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Project>> {
  const actor = resolveActingUserId(actingUserId);
  const access = await requireProjectRole(
    id,
    actor,
    "archiveProject",
    dbInstance,
  );
  if (!access.ok) {
    return access;
  }
  const current = await getProjectById(id, dbInstance, actor);
  if (!current.ok) {
    return current;
  }
  if (current.value.status === "archived") {
    return current;
  }
  return updateProject(id, { status: "archived" }, dbInstance, actor);
}

export const archiveProject = withStorageErrors("archiveProject", archiveProjectImpl);

/**
 * Unarchive a project (status back to `active`). Admin only.
 * Idempotent.
 */
async function unarchiveProjectImpl(
  id: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Project>> {
  const actor = resolveActingUserId(actingUserId);
  const access = await requireProjectRole(
    id,
    actor,
    "archiveProject",
    dbInstance,
  );
  if (!access.ok) {
    return access;
  }
  const current = await getProjectById(id, dbInstance, actor);
  if (!current.ok) {
    return current;
  }
  if (current.value.status === "active") {
    return current;
  }
  return updateProject(id, { status: "active" }, dbInstance, actor);
}

export const unarchiveProject = withStorageErrors("unarchiveProject", unarchiveProjectImpl);
