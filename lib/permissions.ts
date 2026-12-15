/**
 * Permission policy — SURVEM-PS-01 §6.3 (P-06), extended by
 * SURVEM-PS-02 §6.5 (P-06) with the point/observation rows,
 * SURVEM-PS-03 §6.5 (P-06) with the import rows, SURVEM-PS-04
 * §6.5 (P-05) with the COGO rows, SURVEM-PS-05 §6.5 (P-05)
 * with the traverse rows, and SURVEM-PS-06 §6.5 (P-05) with
 * the QA/QC rows, SURVEM-PS-07 (P-05) with the export rows, and
 * SURVEM-PS-08 §6.5 (P-05) with the map row, and SURVEM-PS-10
 * §6.5 with the sync/audit rows (D-115/D-121).
 *
 * This module is PURE: it knows the approved §6.3 matrix and the
 * §6.5 extension, the acting-user placeholder and the safe error
 * strings, but it never touches Dexie. The data layer
 * (lib/memberships.ts, lib/projects.ts, lib/datasets.ts,
 * lib/points.ts, lib/observations.ts) calls into it; the matrix
 * below is the single source of truth for which role may do what,
 * so a role check can never drift from the approved matrix by being
 * re-typed at a call site.
 *
 * Error discipline (spec §6.3 / AC-07, PS-02 §6.5): a user without
 * membership gets exactly the same "not found" error as for a
 * missing record — the message names only the id the caller already
 * supplied, never a project name, member or other detail. A member
 * with the wrong role gets an explicit permission-denied error:
 * they already know the project exists, so the denial leaks nothing
 * new.
 */

import { LOCAL_USER_ID } from "./local-user";
import type { ProjectRole } from "./types";

/** Every data-layer operation the matrix governs. */
export type PermissionOperation =
  | "createProject"
  | "updateProject"
  | "archiveProject"
  | "createDataset"
  | "updateDataset"
  | "archiveDataset"
  | "viewProject"
  | "viewDataset"
  | "manageMembers"
  | "createPoint"
  | "updatePoint"
  | "archivePoint"
  | "viewPoint"
  | "createObservation"
  | "archiveObservation"
  | "viewObservation"
  | "importPoints"
  | "viewImport"
  | "runCogo"
  | "saveCogoPoint"
  | "computeTraverse"
  | "saveTraverseRun"
  | "applyTraverse"
  | "viewTraverseRun"
  | "computeLeveling"
  | "saveLevelingRun"
  | "applyLeveling"
  | "viewLevelingRun"
  | "runQaQc"
  | "saveQaRun"
  | "resolveQaIssue"
  | "viewQaRun"
  | "exportDataset"
  | "viewExport"
  | "generateReport"
  | "viewReport"
  | "submitReview"
  | "reviewDataset"
  | "approveDataset"
  | "viewReview"
  | "computeStakeout"
  | "saveStakeoutRun"
  | "viewStakeoutRun"
  | "computeSurface"
  | "saveSurface"
  | "viewSurface"
  | "computeVolume"
  | "saveVolume"
  | "viewVolume"
  | "importCloud"
  | "deriveCloud"
  | "viewCloud"
  | "viewMap"
  | "viewBasemap"
  | "viewConverted"
  | "createTask"
  | "assignTask"
  | "transitionTask"
  | "captureField"
  | "pushOwnFieldWork"
  | "syncProject"
  | "pullProject"
  | "forceSyncProject"
  | "viewAuditLog"
  | "useAssistant";

/**
 * The approved §6.3 matrix (decision D-04, 2026-12-03), as data,
 * extended by the approved §6.5 rows (PS-02, decided 2026-12-04):
 * point/observation writes are admin/engineer only, reads are any
 * assigned member. Roles are per project; "field" is read-only
 * everywhere. There is deliberately NO updateObservation row:
 * observations are immutable (D-05), so no update operation exists
 * to govern.
 *
 * `createProject` is special: there is no project (and therefore no
 * role) yet when it runs, so it cannot be checked with canPerform().
 * Its enforcement lives in lib/memberships.ts as canCreateProject():
 * an acting user may create a project when they hold an admin
 * membership in at least one project, or hold no memberships at all
 * (bootstrap — the first project must be creatable). An engineer or
 * field member with no admin membership anywhere is denied.
 */
export const PERMISSION_MATRIX: Record<
  PermissionOperation,
  readonly ProjectRole[]
> = {
  createProject: ["admin"],
  updateProject: ["admin"],
  archiveProject: ["admin"],
  createDataset: ["admin", "engineer"],
  updateDataset: ["admin", "engineer"],
  archiveDataset: ["admin", "engineer"],
  viewProject: ["admin", "engineer", "field"],
  viewDataset: ["admin", "engineer", "field"],
  manageMembers: ["admin"],
  createPoint: ["admin", "engineer"],
  updatePoint: ["admin", "engineer"],
  archivePoint: ["admin", "engineer"],
  viewPoint: ["admin", "engineer", "field"],
  createObservation: ["admin", "engineer"],
  archiveObservation: ["admin", "engineer"],
  viewObservation: ["admin", "engineer", "field"],
  importPoints: ["admin", "engineer"],
  viewImport: ["admin", "engineer", "field"],
  // PS-04 §6.5 extension (decided 2026-12-06): running COGO is
  // any assigned member (a run writes nothing); saving a derived
  // point is a write, admin/engineer only — same role sets as
  // viewPoint / createPoint, now named after the operations.
  runCogo: ["admin", "engineer", "field"],
  saveCogoPoint: ["admin", "engineer"],
  // PS-05 §6.5 extension (decided 2026-12-06): evaluating a
  // traverse and reading its stored runs is any assigned member
  // (a run writes nothing — D-48); saving a run and applying
  // adjusted points are writes, admin/engineer only. The row
  // names are the §6.5 operation names themselves
  // (`computeTraverse`, `saveTraverseRun`, `applyTraverse`); the
  // run-record reads follow the viewX pattern of viewPoint /
  // viewObservation / viewImport, since §6.5 names no separate
  // list/get operation.
  computeTraverse: ["admin", "engineer", "field"],
  saveTraverseRun: ["admin", "engineer"],
  applyTraverse: ["admin", "engineer"],
  viewTraverseRun: ["admin", "engineer", "field"],
  // PS-12 §6.3 extension (decided 2026-12-14, D-146): evaluating
  // a leveling run and reading its stored runs is any assigned
  // member (evaluation writes nothing); saving a run and applying
  // adjusted points are writes, admin/engineer only — the
  // traverse D-48 pattern.
  computeLeveling: ["admin", "engineer", "field"],
  saveLevelingRun: ["admin", "engineer"],
  applyLeveling: ["admin", "engineer"],
  viewLevelingRun: ["admin", "engineer", "field"],
  // PS-06 §6.5 extension (decided 2026-12-13, D-60): evaluating
  // QA/QC and reading stored runs/issues is any assigned member
  // (evaluation writes nothing); saving a run and resolving an
  // issue are writes, admin/engineer only. The row names are the
  // §6.5 operation names themselves, including `viewQaRun` for
  // the run/issue record reads.
  runQaQc: ["admin", "engineer", "field"],
  saveQaRun: ["admin", "engineer"],
  resolveQaIssue: ["admin", "engineer"],
  viewQaRun: ["admin", "engineer", "field"],
  // PS-07 §6.5 extension (decided 2026-12-13, D-72): previewing
  // and generating an export is data leaving the system, so it
  // follows the write rule — admin/engineer only, unlike QA
  // evaluation (D-60) and COGO runs (D-31), which send nothing
  // out. Reading the export records is governance information
  // every assigned member may see (the viewImport / viewQaRun
  // pattern). The row names are the §6.5 operation names
  // themselves: `exportDataset` (preview + generate) and
  // `viewExport` (record reads).
  exportDataset: ["admin", "engineer"],
  viewExport: ["admin", "engineer", "field"],
  // PS-13 extension (decided 2026-12-15, D-160): generating a
  // report is data leaving the system — the export rule
  // (admin/engineer). Reading the delivery register is governance
  // information every assigned member may see (viewExport pattern).
  generateReport: ["admin", "engineer"],
  viewReport: ["admin", "engineer", "field"],
  // PS-14 extension (decided 2026-12-15, D-166): no new roles —
  // separation of duties on the existing matrix. Submitting,
  // rejecting (reviewDataset) and approving (approveDataset)
  // are writes, admin/engineer only; Field reads the state and
  // history (viewReview, the viewReport pattern). The
  // submitter-cannot-approve rule (D-167) is a workflow guard
  // in lib/review-state.ts, not a matrix row: it depends on who
  // submitted, which the matrix cannot see.
  submitReview: ["admin", "engineer"],
  reviewDataset: ["admin", "engineer"],
  approveDataset: ["admin", "engineer"],
  viewReview: ["admin", "engineer", "field"],
  // PS-15 extension (decided 2026-12-15, D-187): computing a
  // design/as-built comparison and reading its stored runs is
  // any assigned member (compute writes nothing); saving a run
  // is a write, admin/engineer only. Field neither saves nor
  // pushes (D-121 stands; field recording is PS-18's question).
  computeStakeout: ["admin", "engineer", "field"],
  saveStakeoutRun: ["admin", "engineer"],
  viewStakeoutRun: ["admin", "engineer", "field"],
  // PS-16 extension (decided 2026-12-15, D-205): computing,
  // viewing and querying a surface is any assigned member
  // (compute writes nothing); saving a surface is a write,
  // admin/engineer only. Field neither saves nor pushes
  // (D-121 stands).
  computeSurface: ["admin", "engineer", "field"],
  saveSurface: ["admin", "engineer"],
  viewSurface: ["admin", "engineer", "field"],
  // PS-17 extension (decided 2026-12-15, D-222): computing
  // a volume and reading its stored records is any assigned
  // member (compute writes nothing); saving a volume is a
  // write, admin/engineer only. Field neither saves nor
  // pushes (D-121 stands).
  computeVolume: ["admin", "engineer", "field"],
  saveVolume: ["admin", "engineer"],
  viewVolume: ["admin", "engineer", "field"],
  // PS-20 extension (decided 2026-12-15, D-269–D-288 spec
  // §6): importing a point cloud and deriving products are
  // writes, admin/engineer only; Field views the decimated
  // cloud and its products (viewVolume pattern).
  importCloud: ["admin", "engineer"],
  deriveCloud: ["admin", "engineer"],
  viewCloud: ["admin", "engineer", "field"],
  // PS-08 §6.5 extension (decided 2026-12-14, D-85): the map is
  // a read surface over data every member already sees in the
  // table, and nothing leaves the system from it (no file, no
  // network — D-79), so it follows the read rule (D-60/D-31),
  // not the export rule (D-72): any assigned member, Field
  // included. The row name is the §6.5 operation name itself:
  // `viewMap` (snapshot load + freshness check).
  viewMap: ["admin", "engineer", "field"],
  // PS-19 extension (decided 2026-12-15, D-251/D-255, spec
  // §6): the Esri basemap is a view-only overlay on the map
  // every member already sees, so it follows the read rule
  // (D-85) — any assigned member, Field included. Unlike
  // viewMap it does send the job area to Esri, which is why
  // enabling is explicit, default-off and disclosure-gated
  // (D-255) rather than role-gated; key/policy administration
  // stays with the owner outside the app (D-254).
  viewBasemap: ["admin", "engineer", "field"],
  // PS-09 §6.5 extension (decided 2026-12-14, D-102): converted
  // readout is a read surface over data every member already
  // sees and nothing leaves the system from it, so it follows
  // the read rule (D-60/D-31/D-85), Field included. Converted
  // EXPORT stays on the existing `exportDataset` row
  // (admin/engineer, D-72) — data leaving the system — and the
  // Egypt 1907 block (D-99) sits above every role, Admin
  // included; it is an engineering block, not a permission.
  viewConverted: ["admin", "engineer", "field"],
  // PS-10 §6.5 extension (decided 2026-12-14, D-115/D-121): pull
  // is a read — every assigned member, Field included. Full push
  // is a cloud write and follows the write rule (admin/engineer).
  // PS-18 D-230 flips D-121 in restricted form only: Field pushes
  // its own work via pushOwnFieldWork above, never this row.
  // Force-push overwrites a
  // newer cloud state (§5.4) — admin only. Audit read is admin
  // only (O-3 settled by D-115, mirroring the tested cloud policy).
  // Enforcement in the sync data layer lands in PS-10 P-05–P-07;
  // the matrix rows are declared now so 0004 RLS mirrors them.
  pullProject: ["admin", "engineer", "field"],
  // PS-18 extension (decided 2026-12-15, D-230/D-233/D-234):
  // creating and assigning tasks is office work
  // (admin/engineer). Transitioning is the assignee or the
  // office — the matrix row admits every member and the
  // workflow guard in lib/task-records.ts enforces assignee /
  // kind rules (done/returned/cancelled/assigned are office
  // only, D-234), exactly like the D-167 submitter guard.
  // Field capture (points/observations/notes/checks/photos
  // under an assigned task, field/as-built datasets only) is
  // every member; the assigned-task + dataset-type scope is
  // enforced in lib/field-capture.ts and mirrored in RLS
  // (migration 0011).
  createTask: ["admin", "engineer"],
  assignTask: ["admin", "engineer"],
  transitionTask: ["admin", "engineer", "field"],
  captureField: ["admin", "engineer", "field"],
  // D-230 restricted flip of D-121: Field pushes ONLY its own
  // work (own field/as-built points/observations, own task
  // transitions on assigned tasks, own notes/checks, and the
  // version-only dataset bump those captures caused). The row
  // is Field-only because admin/engineer already hold
  // syncProject; the own-work predicate itself lives in
  // lib/sync-field-push.ts and is mirrored policy-by-policy
  // in migration 0011. Force stays admin-only, always.
  pushOwnFieldWork: ["field"],
  syncProject: ["admin", "engineer"],
  forceSyncProject: ["admin"],
  viewAuditLog: ["admin"],
  // PS-21 extension (decided 2026-12-15, D-302): the AI
  // assistant (deterministic + optional cloud) is
  // admin/engineer only in v1; Field explanation is deferred
  // until its value is proven without leaking context beyond
  // Field's tasks. The assistant reads only what the user
  // themselves may read — this row never widens data access,
  // and the cloud path re-checks the same roles server-side
  // (Edge Function + RLS, migration 0013).
  useAssistant: ["admin", "engineer"],
};

/**
 * Pure matrix check. A null role means "not a member": it may do
 * nothing, and the caller must answer with a not-found error, never
 * with this denial (AC-07).
 */
export function canPerform(
  operation: PermissionOperation,
  role: ProjectRole | null,
): boolean {
  if (role === null) {
    return false;
  }
  return PERMISSION_MATRIX[operation].includes(role);
}

/**
 * Resolve the acting user for a data-layer call. Callers pass the
 * acting user explicitly; when they do not (the UI and the store,
 * which have no session yet), the local-user placeholder applies.
 * Auth wiring replaces this one source (lib/local-user.ts), not every
 * call site.
 */
export function resolveActingUserId(actingUserId?: string): string {
  return actingUserId !== undefined && actingUserId.trim().length > 0
    ? actingUserId
    : LOCAL_USER_ID;
}

/**
 * The project-not-found message. This exact string is used both for a
 * genuinely missing project and for a project the acting user is not a
 * member of (AC-07) — the two cases must be indistinguishable.
 */
export function projectNotFoundError(id: string): string {
  return `project ${id} not found`;
}

/**
 * The dataset-not-found message. Same discipline as
 * projectNotFoundError: wrong project, missing dataset and non-member
 * all produce this exact string.
 */
export function datasetNotFoundError(
  projectId: string,
  datasetId: string,
): string {
  return `dataset ${datasetId} not found in project ${projectId}`;
}

/** Permission-denied message for a member with the wrong role. */
export function permissionDeniedError(
  operation: PermissionOperation,
  allowed: readonly ProjectRole[],
): string {
  return `permission denied: ${operation} requires ${allowed.join(" or ")}`;
}
