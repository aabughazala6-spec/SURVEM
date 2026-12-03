/**
 * Project data-layer functions — SURVEM-PS-01 P-03 (§7).
 *
 * Every function returns the P-02 discriminated result
 *   { ok: true, value } | { ok: false, errors: string[] }
 * so failures are explicit and must be handled by the caller. A missing
 * project is a clear error, never misleading empty data (FR-10).
 *
 * FR-03: an archived project cannot be edited except by unarchiving it.
 * An edit that unarchives (status back to "active") may carry other
 * field changes, because the resulting state is an active project being
 * edited; an edit on an archived project that does not unarchive it is
 * rejected.
 *
 * Permissions (spec §6.3 / P-06) are NOT enforced here: there is no
 * membership model in P-03, so listProjects() returns every project.
 * User-scoped filtering lands in P-06. This is a documented gap, not a
 * silent assumption.
 */

import { db, type SurvemDb } from "./db";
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

function now(): number {
  return Date.now();
}

function notFoundError(id: string): { ok: false; errors: string[] } {
  return { ok: false, errors: [`project ${id} not found`] };
}

/** Create a project (FR-01). New projects start `active`. */
export async function createProject(
  input: CreateProjectInput,
  dbInstance: SurvemDb = db,
): Promise<ValidationResult<Project>> {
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
  await dbInstance.projects.add(validated.value);
  return validated;
}

/**
 * List projects in creation order. No membership filtering yet — see the
 * module header (P-06).
 */
export async function listProjects(
  dbInstance: SurvemDb = db,
): Promise<Project[]> {
  return dbInstance.projects.orderBy("createdAt").toArray();
}

/** Get one project by id, or a clear error when it does not exist (FR-10). */
export async function getProjectById(
  id: string,
  dbInstance: SurvemDb = db,
): Promise<ValidationResult<Project>> {
  if (!isUuid(id)) {
    return { ok: false, errors: ["id must be a valid UUID"] };
  }
  const project = await dbInstance.projects.get(id);
  if (project === undefined) {
    return notFoundError(id);
  }
  return { ok: true, value: project };
}

/**
 * Edit name / description / status (FR-03). The archived-project guard
 * above applies. `updatedAt` is refreshed on every accepted edit.
 */
export async function updateProject(
  id: string,
  changes: UpdateProjectInput,
  dbInstance: SurvemDb = db,
): Promise<ValidationResult<Project>> {
  const current = await getProjectById(id, dbInstance);
  if (!current.ok) {
    return current;
  }
  const project = current.value;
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
  const validated = validateProject(merged);
  if (!validated.ok) {
    return validated;
  }
  await dbInstance.projects.put(validated.value);
  return validated;
}

/** Archive a project. Idempotent: archiving an archived project succeeds. */
export async function archiveProject(
  id: string,
  dbInstance: SurvemDb = db,
): Promise<ValidationResult<Project>> {
  const current = await getProjectById(id, dbInstance);
  if (!current.ok) {
    return current;
  }
  if (current.value.status === "archived") {
    return current;
  }
  return updateProject(id, { status: "archived" }, dbInstance);
}

/** Unarchive a project (status back to `active`). Idempotent. */
export async function unarchiveProject(
  id: string,
  dbInstance: SurvemDb = db,
): Promise<ValidationResult<Project>> {
  const current = await getProjectById(id, dbInstance);
  if (!current.ok) {
    return current;
  }
  if (current.value.status === "active") {
    return current;
  }
  return updateProject(id, { status: "active" }, dbInstance);
}
