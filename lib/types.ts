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
  // PS-20 D-270: point-cloud dataset (decimated points local
  // only, metadata/products sync) — spec + migration 0012.
  "point-cloud",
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
  /**
   * CRS context of the Dataset (SURVEM-PS-02 §4.3) — closes the PS-01
   * §5.3 gap: PS-01 promised a Dataset "must be able to carry" a CRS
   * context, but the implemented §4.2 model had no `crs` field.
   * Optional: datasets created before PS-02 have no `crs` and stay
   * valid for reading/archiving, but new points are rejected until an
   * Admin/Engineer declares the CRS (FR-09). Adding the field is a
   * metadata change (D-03) — it does not bump existing versions.
   */
  crs?: CrsDescriptor;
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

// ---------------------------------------------------------------------------
// Points & Observations — SURVEM-PS-02 §4 (decisions D-05–D-12, approved
// 2026-12-04). Timestamps are epoch milliseconds, like PS-01.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// CRS descriptor (§4.4)
// ---------------------------------------------------------------------------

/**
 * CRS family — the Baseline direction only: WGS84 geographic and UTM,
 * and Egypt 1907 families (Red / Purple / Blue Belt). Any CRS outside
 * these families is rejected until the CRS spec extends the catalog.
 */
export const CRS_FAMILIES = ["wgs84-geographic", "utm", "egypt-1907"] as const;
export type CrsFamily = (typeof CRS_FAMILIES)[number];

/**
 * CRS descriptor (§4.4). `towgs84` is recorded only — it is NEVER used
 * for conversion in PS-02, and its correctness is a Ground Truth task
 * for the CRS spec (§5.3), not a fact asserted here.
 */
export interface CrsDescriptor {
  /** CRS id as recorded on points, e.g. "EPSG:4326", "EPSG:32636", "EPSG:22992". */
  id: string;
  /** Human-readable name, e.g. "WGS84 / UTM zone 36N", "Egypt 1907 / Red Belt". */
  name: string;
  /** The family — drives the §5.3 validation ranges. */
  family: CrsFamily;
  /** Datum parameters as documented — recorded only, never converted. */
  towgs84?: string;
}

// ---------------------------------------------------------------------------
// SurveyPoint (§4.1)
// ---------------------------------------------------------------------------

/**
 * Height kind (D-09, approved 2026-12-04): a single elevation in metres
 * plus this kind. Default `unknown`. No conversion between kinds in PS-02.
 */
export const HEIGHT_KINDS = ["orthometric", "ellipsoidal", "unknown"] as const;
export type HeightKind = (typeof HEIGHT_KINDS)[number];

/** How the point entered the Dataset. `derived` is reserved for COGO results; `adjusted` for traverse-adjusted points (PS-05 D-45); `field` for PS-18 field capture (D-235, field/as-built datasets only). */
export const POINT_ORIGINS = ["manual", "imported", "derived", "adjusted", "field"] as const;

/**
 * Phone-GPS mark (PS-18 D-238): the coordinate was proposed by
 * the phone's Geolocation and converted from WGS84 through the
 * PS-09 chain. The device accuracy (metres) and reading time
 * are part of the record; every surface marks the point
 * "phone GPS". It never silently replaces a survey coordinate.
 */
export interface PointGpsMark {
  source: "phone";
  /** Device-reported horizontal accuracy, metres (> 0). */
  accuracyM: number;
  /** Epoch ms of the Geolocation reading. */
  capturedAt: number;
  /** Raw WGS84 reading as reported (evidence, degrees). */
  latitude: number;
  longitude: number;
}
export type PointOrigin = (typeof POINT_ORIGINS)[number];

/**
 * Point lifecycle (§4.5): `active` <-> `archived` only. Archiving never
 * deletes data and only removes the point from the active list. There is
 * no `draft` state and no third state (lesson from PS-01 F-07).
 */
export const POINT_STATUSES = ["active", "archived"] as const;
export type PointStatus = (typeof POINT_STATUSES)[number];

/**
 * Accuracy as recorded (D-08, approved 2026-12-04): sigmas and `fix`
 * are stored exactly as recorded, never recomputed. Computed QA
 * verdicts ("this point is not accurate enough") belong to the QA/QC
 * spec, not to storage.
 *
 * `fix` is a free-form label (e.g. "fixed", "float") — the spec does
 * not close its values, so this type does not either; a later spec may
 * close it. Sigmas are metres, ≥ 0, with a 100 m upper guard (§4.1).
 */
export interface PointAccuracy {
  /** Standard deviation in easting, metres. */
  sigmaE?: number;
  /** Standard deviation in northing, metres. */
  sigmaN?: number;
  /** Standard deviation in height, metres. */
  sigmaH?: number;
  /** Fix / solution label as recorded, e.g. "fixed". */
  fix?: string;
}

/**
 * SurveyPoint — the record of record (§4.1). Coordinates are stored as
 * recorded, in the Dataset's CRS, with no conversion. The point records
 * `crs` as the CRS id string copied from the Dataset at write time, so
 * it stays interpretable even if the Dataset descriptor is corrected
 * later.
 */
export interface SurveyPoint {
  /** Stable identity, never changes. */
  id: string; // UUID
  /** Parent link — a Point without a Dataset is invalid (PS-01 FR-09). */
  datasetId: string; // Dataset id, required
  /**
   * Field code (point number). Required; unique within its Dataset
   * (decision D-07, approved 2026-12-04): 1–64 chars after trimming,
   * case-insensitive comparison. Uniqueness is enforced atomically by
   * the data layer (P-04, F-01 pattern) — the validator only checks
   * the shape and, when given sibling codes, the clash.
   */
  code: string;
  /** X in the Dataset's CRS — a finite number, never NaN. */
  easting: number;
  /** Y in the Dataset's CRS — a finite number, never NaN. */
  northing: number;
  /**
   * Z in metres — nullable for a 2D point. When present it must be
   * finite and within -500..9000 m (§5.3).
   */
  elevation: number | null;
  /** Nature of the elevation — default `unknown` (D-09). */
  heightKind: HeightKind;
  /** CRS id the coordinates are recorded in — must equal the Dataset's `crs` at write time (FR-09). */
  crs: string;
  /** Free-form description. */
  description?: string;
  /** Accuracy as recorded (D-08) — optional. */
  accuracy?: PointAccuracy;
  /** Phone-GPS mark (PS-18 D-238) — present only on a
   *  field-captured point whose coordinate came from the
   *  phone; absent means no GPS claim is made. */
  gps?: PointGpsMark;
  /** How the point entered the Dataset. */
  origin: PointOrigin;
  status: PointStatus;
  /** Lineage: source record for `imported` points, source point(s) for `derived` points (§4.6). */
  sourceRecordId?: string;
  derivedFrom?: string;
  /** User id of the creator (the acting user at creation time). */
  createdBy: string;
  /** Epoch milliseconds, set on every change. */
  createdAt: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// Observation (§4.2)
// ---------------------------------------------------------------------------

/** Measurement method — a closed enum. It shapes the expected `values` (D-10). */
export const OBSERVATION_METHODS = [
  "total-station",
  "gnss",
  "level",
  "manual",
  "other",
] as const;
export type ObservationMethod = (typeof OBSERVATION_METHODS)[number];

/** Observation lifecycle (§4.5): same machine as points, `active` <-> `archived`. */
export const OBSERVATION_STATUSES = ["active", "archived"] as const;
export type ObservationStatus = (typeof OBSERVATION_STATUSES)[number];

/**
 * Observation — immutable raw-measurement evidence (§4.2, decision
 * D-05). The observation is the raw reading the point came from, not a
 * computed result: a Total Station reading, a GNSS fix, a leveling run.
 * There is NO edit operation for observations (D-05): a correction is a
 * NEW observation, because rewriting raw measurements would destroy
 * reproducibility (deterministic-engine truth law). `updatedAt` therefore
 * always equals `createdAt`.
 */
export interface Observation {
  /** Stable identity, never changes. */
  id: string; // UUID
  /** Parent link — an Observation without a Dataset is invalid. */
  datasetId: string; // Dataset id, required
  /**
   * Target point, when it exists. Optional by design: an observation
   * may be recorded before its target point is computed or imported;
   * the link is then made by `targetCode` (code matching inside the
   * same Dataset).
   */
  pointId?: string; // SurveyPoint id
  /**
   * Target code as recorded in the field (1–64 chars after trimming)
   * — the human link while `pointId` does not exist yet.
   */
  targetCode: string;
  /** Instrument as recorded (e.g. "total-station", "gnss-receiver", "level") — free text, not a closed enum. */
  instrument: string;
  /** Measurement method — determines the expected shape of `values` (D-10). */
  method: ObservationMethod;
  /**
   * Raw measurements as name→finite-number pairs (e.g.
   * `{ hzAngle, vAngle, slopeDist }`). A generic map in PS-02 (D-10);
   * typed per-method schemas land with the Import spec.
   */
  values: Record<string, number>;
  /** Time of the measurement in the field — may differ from `createdAt`. Epoch milliseconds. */
  measuredAt: number;
  /** Field notes. */
  notes?: string;
  status: ObservationStatus;
  /** Source-file link, when the observation came from an import. */
  sourceRecordId?: string;
  /** User id of the creator. */
  createdBy: string;
  /** Epoch milliseconds. `updatedAt` always equals `createdAt` — observations are never edited. */
  createdAt: number;
  updatedAt: number;
}
