/**
 * Enum value -> message key maps — SURVEM-PS-11.
 *
 * Display labels for the closed enums of the core surfaces. English
 * values in the dictionary match the raw enum text shown before
 * PS-11 where the UI displayed the raw value, so English rendering
 * is unchanged; Arabic carries the translated term (D-129).
 */

import type {
  DatasetStatus,
  DatasetType,
  HeightKind,
  ObservationMethod,
  PointOrigin,
  PointStatus,
  ProjectStatus,
} from "../types";
import type { VolumeMethod, VolumePurpose } from "../volume-types";
import type { MessageKey } from "./en";

export const PROJECT_STATUS_KEYS: Record<ProjectStatus, MessageKey> = {
  active: "common.status.active",
  archived: "common.status.archived",
};

export const DATASET_STATUS_KEYS: Record<DatasetStatus, MessageKey> = {
  draft: "common.status.draft",
  active: "common.status.active",
  archived: "common.status.archived",
};

export const POINT_STATUS_KEYS: Record<PointStatus, MessageKey> = {
  active: "common.status.active",
  archived: "common.status.archived",
};

export const DATASET_TYPE_KEYS: Record<DatasetType, MessageKey> = {
  field: "common.datasetType.field",
  design: "common.datasetType.design",
  "as-built": "common.datasetType.as-built",
  imported: "common.datasetType.imported",
  "point-cloud": "common.datasetType.point-cloud",
};

export const DATASET_TYPE_SHORT_KEYS: Record<DatasetType, MessageKey> = {
  field: "common.datasetTypeShort.field",
  design: "common.datasetTypeShort.design",
  "as-built": "common.datasetTypeShort.as-built",
  imported: "common.datasetTypeShort.imported",
  "point-cloud": "common.datasetTypeShort.point-cloud",
};

/** Dataset source kind: stored as a free string, so known
 * kinds map to labels and unknown kinds fall back to raw. */
export const SOURCE_KIND_KEYS: Record<string, MessageKey> = {
  manual: "common.sourceKind.manual",
  "csv-import": "common.sourceKind.csv-import",
  "design-file": "common.sourceKind.design-file",
  field: "common.sourceKind.field",
  "total-station": "common.sourceKind.total-station",
};

export const HEIGHT_KIND_KEYS: Record<HeightKind, MessageKey> = {
  orthometric: "common.heightKindValue.orthometric",
  ellipsoidal: "common.heightKindValue.ellipsoidal",
  unknown: "common.heightKindValue.unknown",
};

export const HEIGHT_KIND_RAW_KEYS: Record<HeightKind, MessageKey> = {
  orthometric: "common.heightKindRaw.orthometric",
  ellipsoidal: "common.heightKindRaw.ellipsoidal",
  unknown: "common.heightKindRaw.unknown",
};

export const POINT_ORIGIN_KEYS: Record<PointOrigin, MessageKey> = {
  manual: "common.originValue.manual",
  imported: "common.originValue.imported",
  derived: "common.originValue.derived",
  adjusted: "common.originValue.adjusted",
  field: "common.originValue.field",
};

export const OBSERVATION_METHOD_KEYS: Record<
  ObservationMethod,
  MessageKey
> = {
  "total-station": "common.method.total-station",
  gnss: "common.method.gnss",
  level: "common.method.level",
  manual: "common.method.manual",
  other: "common.method.other",
};

import type { ImportStatus } from "../import-types";

export const IMPORT_STATUS_KEYS: Record<ImportStatus, MessageKey> = {
  preview: "import.status.preview",
  committed: "import.status.committed",
  failed: "import.status.failed",
  cancelled: "import.status.cancelled",
};

import type {
  TraverseRunStatus,
  TraverseType,
} from "../traverse-types";

export const TRAVERSE_TYPE_KEYS: Record<TraverseType, MessageKey> = {
  closed: "trav.typeRaw.closed",
  link: "trav.typeRaw.link",
};

export const TRAVERSE_STATUS_KEYS: Record<TraverseRunStatus, MessageKey> =
  {
    computed: "trav.status.computed",
    applied: "trav.status.applied",
  };

import type {
  LevelingDistributionMethod,
  LevelingRunStatus,
  LevelingType,
} from "../leveling-types";

export const LEVELING_TYPE_KEYS: Record<LevelingType, MessageKey> = {
  link: "level.typeRaw.link",
  closed: "level.typeRaw.closed",
};

export const LEVELING_STATUS_KEYS: Record<LevelingRunStatus, MessageKey> =
  {
    computed: "level.status.computed",
    applied: "level.status.applied",
  };

export const LEVELING_DISTRIBUTION_KEYS: Record<
  LevelingDistributionMethod,
  MessageKey
> = {
  distance: "level.distribution.distance",
  equal: "level.distribution.equal",
};

import type {
  QaCheckId,
  QaCheckStatus,
  QaIssueStatus,
  QaSeverity,
  QaVerdict,
} from "../qa-types";

export const QA_CHECK_KEYS: Record<QaCheckId, MessageKey> = {
  "coordinate-range": "qa.check.coordinate-range",
  "attribute-completeness": "qa.check.attribute-completeness",
  "duplicate-proximity": "qa.check.duplicate-proximity",
  "z-outlier": "qa.check.z-outlier",
  "height-kind-mix": "qa.check.height-kind-mix",
  "traverse-closure": "qa.check.traverse-closure",
  "accuracy-verdict": "qa.check.accuracy-verdict",
  "unit-crs": "qa.check.unit-crs",
  "observation-consistency": "qa.check.observation-consistency",
  "leveling-closure": "qa.check.leveling-closure",
  "asbuilt-deviation": "qa.check.asbuilt-deviation",
  "surface-coverage": "qa.check.surface-coverage",
  "volume-consistency": "qa.check.volume-consistency",
  "field-handoff": "qa.check.field-handoff",
};

export const QA_VERDICT_KEYS: Record<QaVerdict, MessageKey> = {
  pass: "qa.verdict.pass",
  "pass-with-warnings": "qa.verdict.pass-with-warnings",
  fail: "qa.verdict.fail",
};

export const QA_CHECK_STATUS_KEYS: Record<QaCheckStatus, MessageKey> = {
  pass: "qa.checkStatus.pass",
  warning: "qa.checkStatus.warning",
  fail: "qa.checkStatus.fail",
  skipped: "qa.checkStatus.skipped",
};

export const QA_SEVERITY_KEYS: Record<QaSeverity, MessageKey> = {
  error: "qa.severity.error",
  warning: "qa.severity.warning",
  info: "qa.severity.info",
};

export const QA_ISSUE_STATUS_KEYS: Record<QaIssueStatus, MessageKey> = {
  open: "qa.issueStatus.open",
  acknowledged: "qa.issueStatus.acknowledged",
  resolved: "qa.issueStatus.resolved",
};

import type { ExportFormat, ExportKind } from "../export-types";

export const EXPORT_KIND_KEYS: Record<ExportKind, MessageKey> = {
  points: "export.kind.points",
  observations: "export.kind.observations",
  "traverse-runs": "export.kind.traverse-runs",
  "qa-runs": "export.kind.qa-runs",
  "qa-issues": "export.kind.qa-issues",
  "leveling-runs": "export.kind.leveling-runs",
  "stakeout-runs": "export.kind.stakeout-runs",
  "surface-triangles": "export.kind.surface-triangles",
  "surface-contours": "export.kind.surface-contours",
  "volume-records": "export.kind.volume-records",
  tasks: "export.kind.tasks",
  "cloud-xyz": "export.kind.cloud-xyz",
  "cloud-section": "export.kind.cloud-section",
};

export const EXPORT_FORMAT_KEYS: Record<ExportFormat, MessageKey> = {
  csv: "export.format.csv",
  txt: "export.format.txt",
  xyz: "export.format.xyz",
  dxf: "export.format.dxf",
  kml: "export.format.kml",
  landxml: "export.format.landxml",
  geojson: "export.format.geojson",
  xlsx: "export.format.xlsx",
};

import type { ProjectRole } from "../types";

export const ROLE_KEYS: Record<ProjectRole, MessageKey> = {
  admin: "common.role.admin",
  engineer: "common.role.engineer",
  field: "common.role.field",
};

import type { AuditEntity } from "../sync-types";

export const ENTITY_KEYS: Record<AuditEntity, MessageKey> = {
  projects: "common.entity.projects",
  datasets: "common.entity.datasets",
  memberships: "common.entity.memberships",
  points: "common.entity.points",
  observations: "common.entity.observations",
  imports: "common.entity.imports",
  traverses: "common.entity.traverses",
  levelingRuns: "common.entity.levelingRuns",
  qaRuns: "common.entity.qaRuns",
  qaIssues: "common.entity.qaIssues",
  exports: "common.entity.exports",
  reports: "common.entity.reports",
  reviewRecords: "common.entity.reviewRecords",
  stakeoutRuns: "common.entity.stakeoutRuns",
  surfaces: "common.entity.surfaces",
  volumes: "common.entity.volumes",
  tasks: "common.entity.tasks",
  taskEvents: "common.entity.taskEvents",
  fieldNotes: "common.entity.fieldNotes",
  fieldChecks: "common.entity.fieldChecks",
  pointClouds: "common.entity.pointClouds",
  cloudProducts: "common.entity.cloudProducts",
  auditLog: "common.entity.auditLog",
  aiUsage: "common.entity.aiUsage",
  aiProjectSettings: "common.entity.aiProjectSettings",
};

import type { CrsValidationStatus } from "../crs-types";

export const VALIDATION_STATUS_KEYS: Record<
  CrsValidationStatus,
  MessageKey
> = {
  "reference-validated": "common.validationStatus.reference-validated",
  "ground-truth-validated":
    "common.validationStatus.ground-truth-validated",
  unvalidated: "common.validationStatus.unvalidated",
};

import type { CogoFunction } from "../cogo-types";

/** Short fn names for the result title (English = raw fn name). */
export const COGO_FN_SHORT_KEYS: Record<CogoFunction, MessageKey> = {
  inverse: "cogo.fnShort.inverse",
  forward: "cogo.fnShort.forward",
  angle: "cogo.fnShort.angle",
  bearingBearing: "cogo.fnShort.bearingBearing",
  distanceDistance: "cogo.fnShort.distanceDistance",
  offset: "cogo.fnShort.offset",
  polygon: "cogo.fnShort.polygon",
};

import type { MapUnits } from "../map-types";

export const MAP_UNITS_KEYS: Record<MapUnits, MessageKey> = {
  metres: "cogo.unit.metres",
  degrees: "cogo.unit.degrees",
  unknown: "map.unitsUnknown",
};

import type {
  ReportLanguage,
  ReportOrientation,
  ReportType,
} from "../report-types";

export const REPORT_TYPE_KEYS: Record<ReportType, MessageKey> = {
  "coordinate-table": "report.type.coordinate-table",
  qa: "report.type.qa",
  traverse: "report.type.traverse",
  leveling: "report.type.leveling",
  stakeout: "report.type.stakeout",
  surface: "report.type.surface",
  volume: "report.type.volume",
  "field-day": "report.type.field-day",
  "point-cloud": "report.type.point-cloud",
};

/** Volume method (PS-17 D-212/D-213). */
export const VOLUME_METHOD_KEYS: Record<VolumeMethod, MessageKey> = {
  "two-surface": "volume.method.two-surface",
  "datum-plane": "volume.method.datum-plane",
};

/** Volume purpose (PS-17 D-217, documentary). */
export const VOLUME_PURPOSE_KEYS: Record<VolumePurpose, MessageKey> = {
  "cut-fill": "volume.purpose.cut-fill",
  stockpile: "volume.purpose.stockpile",
  progress: "volume.purpose.progress",
};

/** Volume quantity rows (PS-17 report section). */
export const VOLUME_QUANTITY_KEYS = {
  cut: "volume.quantity.cut",
  fill: "volume.quantity.fill",
  net: "volume.quantity.net",
} as const;

/** Volume area rows (PS-17 D-214). */
export const VOLUME_AREA_KEYS = {
  intersection: "volume.area.intersection",
  baseHull: "volume.area.baseHull",
  comparisonHull: "volume.area.comparisonHull",
  outsideBase: "volume.area.outsideBase",
  outsideComparison: "volume.area.outsideComparison",
} as const;

/** Stored approval-mark status (PS-14 mark, PS-17 report). */
export const APPROVAL_STATUS_KEYS = {
  approved: "volume.approvalStatus.approved",
  unapproved: "volume.approvalStatus.unapproved",
} as const;

export const REPORT_LANGUAGE_KEYS: Record<ReportLanguage, MessageKey> = {
  ar: "report.language.ar",
  en: "report.language.en",
};

export const REPORT_ORIENTATION_KEYS: Record<
  ReportOrientation,
  MessageKey
> = {
  portrait: "report.orientation.portrait",
  landscape: "report.orientation.landscape",
};

import type {
  StakeoutDeltaHUnavailableReason,
  StakeoutPointVerdict,
  StakeoutRunVerdict,
} from "../stakeout-types";

export const STAKEOUT_VERDICT_KEYS: Record<StakeoutRunVerdict, MessageKey> = {
  within: "stakeout.verdict.within",
  outside: "stakeout.verdict.outside",
  "no-matches": "stakeout.verdict.no-matches",
};

export const STAKEOUT_POINT_VERDICT_KEYS: Record<
  StakeoutPointVerdict,
  MessageKey
> = {
  within: "stakeout.pointVerdict.within",
  outside: "stakeout.pointVerdict.outside",
};

export const DELTA_H_UNAVAILABLE_KEYS: Record<
  StakeoutDeltaHUnavailableReason,
  MessageKey
> = {
  "design-height-missing": "stakeout.deltaHUnavailable.design-height-missing",
  "asbuilt-height-missing":
    "stakeout.deltaHUnavailable.asbuilt-height-missing",
  "both-heights-missing": "stakeout.deltaHUnavailable.both-heights-missing",
  "height-kind-mismatch": "stakeout.deltaHUnavailable.height-kind-mismatch",
};

import type { SurfaceExclusionReason } from "../surface-types";

export const SURFACE_EXCLUSION_REASON_KEYS: Record<
  SurfaceExclusionReason,
  MessageKey
> = {
  archived: "surface.exclusionReason.archived",
  "no-elevation": "surface.exclusionReason.no-elevation",
  "height-kind-mismatch": "surface.exclusionReason.height-kind-mismatch",
  "duplicate-location": "surface.exclusionReason.duplicate-location",
};

import type { TaskStatus } from "../task-types";

export const TASK_STATUS_KEYS: Record<TaskStatus, MessageKey> = {
  assigned: "task.status.assigned",
  started: "task.status.started",
  ready: "task.status.ready",
  returned: "task.status.returned",
  done: "task.status.done",
  cancelled: "task.status.cancelled",
};

export const FIELD_VERDICT_KEYS: Record<"within" | "outside", MessageKey> = {
  within: "field.verdict.within",
  outside: "field.verdict.outside",
};

import type {
  CloudColorMode,
  CloudDecimationMethod,
  CloudDtmCellRule,
  CloudGroundSelection,
  CloudProductKind,
  CloudSource,
} from "../cloud-types";

/** Cloud source (PS-20). */
export const CLOUD_SOURCE_KEYS: Record<CloudSource, MessageKey> = {
  drone: "cloud.source.drone",
  "terrestrial-lidar": "cloud.source.terrestrial-lidar",
  handheld: "cloud.source.handheld",
  other: "cloud.source.other",
};

/** Cloud decimation method (PS-20 D-274). */
export const CLOUD_DECIMATION_KEYS: Record<
  CloudDecimationMethod,
  MessageKey
> = {
  "grid-closest": "cloud.decimation.grid-closest",
  "grid-lowest": "cloud.decimation.grid-lowest",
  "seeded-sample": "cloud.decimation.seeded-sample",
  none: "cloud.decimation.none",
};

/** Cloud colour mode (PS-20 D-276). */
export const CLOUD_COLOR_KEYS: Record<CloudColorMode, MessageKey> = {
  height: "cloud.color.height",
  classification: "cloud.color.classification",
  intensity: "cloud.color.intensity",
};

/** Cloud ground selection (PS-20 D-278). */
export const CLOUD_GROUND_KEYS: Record<CloudGroundSelection, MessageKey> = {
  "ground-class": "cloud.ground.ground-class",
  "lowest-in-cell": "cloud.ground.lowest-in-cell",
  "all-points": "cloud.ground.all-points",
};

/** Cloud DTM cell rule (PS-20 D-284). */
export const CLOUD_DTM_RULE_KEYS: Record<CloudDtmCellRule, MessageKey> = {
  min: "cloud.dtmRule.min",
  mean: "cloud.dtmRule.mean",
  median: "cloud.dtmRule.median",
};

/** Cloud product kind (PS-20). */
export const CLOUD_PRODUCT_KEYS: Record<CloudProductKind, MessageKey> = {
  "dtm-grid": "cloud.productKind.dtm-grid",
  "cross-section": "cloud.productKind.cross-section",
};
