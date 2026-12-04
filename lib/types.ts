/**
 * Canonical data model — SURVEM-PS-01 §4.
 *
 * Field names are binding as written: they must stay identical between the
 * code and every future spec. TypeScript `strict` mode is on (see
 * tsconfig.json); `any` is forbidden in Project / Dataset models (§6.1).
 *
 * Timestamps (`createdAt` / `updatedAt`) are epoch milliseconds (number),
 * not ISO strings — Dexie indexes and compares numbers cheaply, and the
 * cloud (PostgreSQL timestamptz) mapping is defined in the sync contract
 * (P-03 and later), not here.
 */

// ---------------------------------------------------------------------------
// Project (§4.1)
// ---------------------------------------------------------------------------

export const PROJECT_STATUSES = ["active", "archived"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export interface Project {
  /** Stable identity, never changes. */
  id: string; // UUID
  /** Display name. Required, non-empty. */
  name: string;
  /** Free-form description. */
  description?: string;
  status: ProjectStatus;
  /** User id of the creator. */
  createdBy: string;
  /** Epoch milliseconds, set on every change. */
  createdAt: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// Dataset (§4.2)
// ---------------------------------------------------------------------------

/**
 * Dataset.type — CLOSED enum, approved 2026-12-03 (decision D-02).
 * Values: field (رفع ميداني), design (تصميم), as-built (رفع تنفيذي),
 * imported (بيانات مكتب مستوردة).
 * Extension rule: a new type is added ONLY by a spec revision + migration.
 * Free-text types are not allowed — they would break filtering and every
 * spec that consumes Dataset.type.
 */
export const DATASET_TYPES = [
  "field",
  "design",
  "as-built",
  "imported",
] as const;
export type DatasetType = (typeof DATASET_TYPES)[number];

/**
 * Dataset.status — lifecycle is deliberately simpler than Review & Approval
 * (Post-MVP): draft / active / archived.
 */
export const DATASET_STATUSES = ["draft", "active", "archived"] as const;
export type DatasetStatus = (typeof DATASET_STATUSES)[number];

/**
 * Source metadata (§4.2). The source artifact must stay distinguishable
 * from any data derived from it.
 */
export interface DatasetSource {
  /** Kind of source, e.g. "total-station", "csv-import", "design-file". */
  kind: string;
  /** Reference to the source artifact (file name, import id, ...). */
  reference?: string;
}

export interface Dataset {
  /** Stable identity, never changes. */
  id: string; // UUID
  /** Parent link — a Dataset without a project is invalid. */
  projectId: string; // Project id, required
  /**
   * Required. Unique within its project (decision D-04, approved
   * 2026-12-03). Uniqueness is enforced by validateDataset() against the
   * sibling names of the same project — the same name in a different
   * project is allowed.
   */
  name: string;
  type: DatasetType;
  status: DatasetStatus;
  /**
   * Integer, starts at 1. Increments ONLY on a documented material change
   * to the engineering data (decision D-03, approved 2026-12-03) — see
   * lib/versioning.ts. Metadata-only edits must NOT bump it.
   */
  version: number;
  /** Current owner of the Dataset. */
  ownerId: string;
  source: DatasetSource;
  /** Lineage: reserved from v1 even though full use comes later. */
  sourceRecordId?: string;
  derivedFrom?: string;
  /** Epoch milliseconds, set on every change. */
  createdAt: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// Project membership (§6.3, P-06)
// ---------------------------------------------------------------------------

/**
 * MVP roles (decision D-04, approved 2026-12-03). Roles are PER PROJECT:
 * a user is an admin of one project and a field member of another at the
 * same time. There is no global role.
 */
export const PROJECT_ROLES = ["admin", "engineer", "field"] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

/**
 * Membership record: ties one user to one project with one role.
 * The creator of a project becomes its `admin` member automatically
 * (P-06). Membership changes (add / remove / change role) go through
 * lib/memberships.ts and require an admin of that project.
 */
export interface ProjectMembership {
  /** Stable identity, never changes. */
  id: string; // UUID
  /** The project this membership belongs to. */
  projectId: string; // Project id, required
  /** The member's user id (a Supabase Auth uid once auth wiring lands). */
  userId: string;
  role: ProjectRole;
  /** Epoch milliseconds, set on every change. */
  createdAt: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// Dataset-scoped records (§4.3) — rules for FUTURE specs, stated here.
// ---------------------------------------------------------------------------

/**
 * Any engineering record that belongs to a Dataset (Point, Observation,
 * Calculation, QA Result) must carry `datasetId`. A floating record with
 * no Dataset is forbidden (FR-09, AC-05).
 */
export interface DatasetScopedRecord {
  datasetId: string;
}

/**
 * Calculations and QA/QC results must additionally record the
 * `datasetVersion` they ran against, so results stay reproducible and
 * auditable.
 */
export interface DatasetVersionedRecord extends DatasetScopedRecord {
  datasetVersion: number;
}
