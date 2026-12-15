/**
 * Field/enum label maps for data-layer error localization —
 * SURVEM-PS-11 P-07 (M1/M2, m1). English dictionary values for
 * these keys are the raw field/enum text, so English rendering of
 * a matched message stays byte-identical; Arabic carries the
 * translated term instead of leaking the raw identifier.
 */

import type { MessageKey } from "./en";
import type { TranslateFn } from "./index";

/** Field identifiers that have a dictionary label; others stay raw. */
export const FIELD_KEYS: Record<string, MessageKey> = {
  easting: "error.field.easting",
  northing: "error.field.northing",
  elevation: "error.field.elevation",
  code: "error.field.code",
  description: "error.field.description",
  owner: "error.field.owner",
  name: "error.field.name",
  instrument: "error.field.instrument",
  notes: "error.field.notes",
  distance: "error.fieldDistance",
  azimuth: "error.fieldAzimuth",
  value: "error.field.value",
  heightKind: "error.field.heightKind",
  accuracy: "error.field.accuracy",
  status: "error.field.status",
  type: "error.field.type",
  crs: "error.field.crs",
  method: "error.field.method",
  id: "error.field.id",
  projectId: "error.field.projectId",
  datasetId: "error.field.datasetId",
  pointId: "error.field.pointId",
  userId: "error.field.userId",
  ownerId: "error.field.ownerId",
  sourceRecordId: "error.field.sourceRecordId",
  createdBy: "error.field.createdBy",
  createdAt: "error.field.createdAt",
  updatedAt: "error.field.updatedAt",
  measuredAt: "error.field.measuredAt",
  version: "error.field.version",
  datasetVersion: "error.field.datasetVersion",
  targetCode: "error.field.targetCode",
  sigmaE: "error.field.sigmaE",
  sigmaN: "error.field.sigmaN",
  sigmaH: "error.field.sigmaH",
  fix: "error.field.fix",
  values: "error.field.values",
  source: "error.field.source",
  point: "error.field.point",
  dataset: "error.field.dataset",
  project: "error.field.project",
  membership: "error.field.membership",
  observation: "error.field.observation",
  record: "error.field.record",
  derivedFrom: "error.field.derivedFrom",
  slopeDist: "error.field.slopeDist",
  vAngle: "error.field.vAngle",
  angleDeg: "error.field.angleDeg",
  startAzimuthDeg: "error.field.startAzimuthDeg",
  closingAzimuthDeg: "error.field.closingAzimuthDeg",
  closingStationAngleDeg: "error.field.closingStationAngleDeg",
  labelHeightM: "error.field.labelHeightM",
  limit: "error.field.limit",
  offset: "error.field.offset",
  // QA parameter form labels and parameter names (M1/M2).
  "proximity radius": "error.label.proximityRadius",
  "z-outlier threshold": "error.label.zOutlierThreshold",
  "z-outlier minimum sample": "error.label.zOutlierMinSample",
  "horizontal accuracy limit": "error.label.accuracyHorizontalLimit",
  "vertical accuracy limit": "error.label.accuracyVerticalLimit",
  "angular closure tolerance": "error.label.closureAngularTolerance",
  "linear closure ratio": "error.label.closureLinearRatio",
  "leveling tolerance per sqrt km": "error.label.levelingToleranceKm",
  "leveling tolerance per sqrt setup":
    "error.label.levelingToleranceSetup",
  proximityRadiusM: "error.param.proximityRadiusM",
  zOutlierThreshold: "error.param.zOutlierThreshold",
  zOutlierMinSample: "error.param.zOutlierMinSample",
  accuracyHorizontalLimitM: "error.param.accuracyHorizontalLimitM",
  accuracyVerticalLimitM: "error.param.accuracyVerticalLimitM",
  closureAngularArcsecPerSqrtN: "error.param.closureAngularArcsecPerSqrtN",
  closureLinearRatio: "error.param.closureLinearRatio",
  levelingToleranceMmPerSqrtKm: "error.param.levelingToleranceMmPerSqrtKm",
  levelingToleranceMmPerSqrtSetup:
    "error.param.levelingToleranceMmPerSqrtSetup",
  enabledChecks: "error.param.enabledChecks",
  // Traverse / COGO form labels.
  "start point": "error.label.startPoint",
  "closing point": "error.label.closingPoint",
  "backsight point": "error.label.backsightPoint",
  "start azimuth": "error.label.startAzimuth",
  "closing azimuth": "error.label.closingAzimuth",
  "closing station angle": "error.label.closingStationAngle",
  "radius 1": "error.label.radius1",
  "radius 2": "error.label.radius2",
  "transient easting": "error.label.transientEasting",
  "transient northing": "error.label.transientNorthing",
  "circle reading": "error.label.circleReading",
  "start elevation": "error.label.startElevation",
  "closing elevation": "error.label.closingElevation",
  "leveling tolerance": "error.label.levelingTolerance",
  "backsight reading": "error.label.backsightReading",
  "foresight reading": "error.label.foresightReading",
  "setup distance": "error.label.setupDistancePlain",
  "intermediate reading": "error.label.intermediateReading",
  "start benchmark elevation": "error.label.startBenchmarkElevation",
  "closing benchmark elevation": "error.label.closingBenchmarkElevation",
};

/** Localized field label, or the raw field when unmapped. */
export function fieldLabel(t: TranslateFn, field: string): string {
  const leg = /^leg (\d+)(?: (from point|to point|angle|distance|raw circle reading))?$/.exec(
    field,
  );
  if (leg !== null) {
    const key: MessageKey =
      leg[2] === "from point"
        ? "error.label.legFromPoint"
        : leg[2] === "to point"
          ? "error.label.legToPoint"
          : leg[2] === "angle"
            ? "error.label.legAngle"
            : leg[2] === "distance"
              ? "error.label.legDistance"
              : leg[2] === "raw circle reading"
                ? "error.label.legRawReading"
                : "error.label.leg";
    return t(key, { n: leg[1] });
  }
  const setup =
    /^setup (\d+)(?: (from station|to station|backsight|foresight|distance)| intermediate (\d+)( reading)?)?$/.exec(
      field,
    );
  if (setup !== null) {
    if (setup[3] !== undefined) {
      return t(
        setup[4] !== undefined
          ? "error.label.setupIntermediateReading"
          : "error.label.setupIntermediate",
        { n: setup[1], m: setup[3] },
      );
    }
    const key: MessageKey =
      setup[2] === "from station"
        ? "error.label.setupFromStation"
        : setup[2] === "to station"
          ? "error.label.setupToStation"
          : setup[2] === "backsight"
            ? "error.label.setupBacksight"
            : setup[2] === "foresight"
              ? "error.label.setupForesight"
              : setup[2] === "distance"
                ? "error.label.setupDistance"
                : "error.label.setup";
    return t(key, { n: setup[1] });
  }
  const dotted = /^accuracy\.(sigmaE|sigmaN|sigmaH|fix)$/.exec(field);
  if (dotted !== null) {
    const suffix =
      dotted[1] === "fix"
        ? "accuracyFix"
        : `accuracy${dotted[1][0].toUpperCase()}${dotted[1].slice(1)}`;
    return t(`error.field.${suffix}` as MessageKey);
  }
  const key = FIELD_KEYS[field];
  return key === undefined ? field : t(key);
}

const ROLE_KEYS: Record<string, MessageKey> = {
  // Membership roles and CRS conversion sides share the param name
  // "role"; their value sets are disjoint.
  source: "error.crsRole.source",
  target: "error.crsRole.target",
  admin: "error.role.admin",
  engineer: "error.role.engineer",
  field: "error.role.field",
};

const ENTITY_KEYS: Record<string, MessageKey> = {
  projects: "error.entity.projects",
  datasets: "error.entity.datasets",
  memberships: "error.entity.memberships",
  points: "error.entity.points",
  observations: "error.entity.observations",
  imports: "error.entity.imports",
  traverses: "error.entity.traverses",
  levelingRuns: "error.entity.levelingRuns",
  qaRuns: "error.entity.qaRuns",
  qaIssues: "error.entity.qaIssues",
  exports: "error.entity.exports",
  auditLog: "error.entity.auditLog",
};

function prefixed(
  prefix: string,
  values: readonly string[],
): Record<string, MessageKey> {
  return Object.fromEntries(
    values.map((value) => [value, `${prefix}${value}` as MessageKey]),
  );
}

/**
 * Raw enum params inside error templates (role, entity, status,
 * kind, format, fn, validationStatus, …) translated by param
 * name. A value outside the map (user content, unknown enum)
 * passes through raw and is bidi-isolated by translate().
 */
export const PARAM_VALUE_KEYS: Record<
  string,
  Record<string, MessageKey>
> = {
  role: ROLE_KEYS,
  local: ROLE_KEYS,
  cloud: ROLE_KEYS,
  entity: ENTITY_KEYS,
  status: prefixed("error.status.", [
    "open", "acknowledged", "resolved", "preview", "committed",
    "failed", "cancelled", "computed", "applied", "active",
    "archived", "draft", "pass", "warning", "fail", "skipped",
  ]),
  aggregate: prefixed("error.status.", [
    "pass", "warning", "fail", "skipped",
  ]),
  kind: prefixed("error.kind.", [
    "points", "observations", "traverse-runs", "qa-runs", "qa-issues",
    "leveling-runs",
    "point", "observation", "traverseRun", "levelingRun", "dataset",
    "orthometric",
    "ellipsoidal", "unknown", "geographic", "projected",
  ]),
  format: prefixed("error.format.", ["csv", "txt", "xyz", "dxf", "kml", "landxml", "geojson", "xlsx"]),
  fn: prefixed("cogo.fnShort.", [
    "inverse", "forward", "angle", "bearingBearing",
    "distanceDistance", "offset", "polygon",
  ]),
  validationStatus: prefixed("error.validationStatus.", [
    "reference-validated", "ground-truth-validated", "unvalidated",
  ]),
  operation: prefixed("error.authOperation.", [
    "sign-in", "sign-up", "sign-out",
  ]),
  writer: { tabular: "error.writer.tabular" },
  severity: prefixed("error.severity.", ["error", "warning", "info"]),
  verdict: prefixed("error.verdict.", [
    "pass", "pass-with-warnings", "fail",
  ]),
  check: prefixed("error.check.", [
    "coordinate-range", "attribute-completeness",
    "duplicate-proximity", "z-outlier", "height-kind-mix",
    "traverse-closure", "accuracy-verdict", "unit-crs",
    "observation-consistency", "leveling-closure",
  ]),
  axes: {
    "longitude/latitude": "error.crsAxes.longitudeLatitude",
    "easting/northing": "error.crsAxes.eastingNorthing",
  },
  range: {
    "longitude [-180, 180], latitude [-90, 90]": "error.crsRange.wgs84",
    "UTM zone 36N (longitude 30°E–36°E, latitude 0°–84°N)":
      "error.crsRange.utm36",
    "Egypt 1907 / Red Belt area of use (longitude 29°E–34.27°E, latitude 21.99°N–33.82°N)":
      "error.crsRange.egypt1907",
  },
  noun: prefixed("error.noun.", [
    "points", "observations", "records", "datasets",
  ]),
};

/** Known Supabase Auth detail strings (M2); unknown stay verbatim. */
export const AUTH_DETAIL_KEYS: Record<string, MessageKey> = {
  "Invalid login credentials": "error.authDetail.invalidCredentials",
  "Email not confirmed": "error.authDetail.emailNotConfirmed",
  "User already registered": "error.authDetail.userRegistered",
  "Password should be at least 6 characters":
    "error.authDetail.passwordShort",
  "Unable to validate email address: invalid format":
    "error.authDetail.emailInvalid",
  "Email rate limit exceeded": "error.authDetail.rateLimit",
  "Signups not allowed for this instance":
    "error.authDetail.signupDisabled",
  "Failed to fetch": "error.authDetail.network",
};

/** Enum-list params ("field, design, …", "admin or engineer"). */
export function translateEnumList(
  t: TranslateFn,
  value: string,
): string {
  return value
    .split(/(\s*,\s*|\s+or\s+)/)
    .map((token) => {
      const key = (
        prefixed("error.enumValue.", [
          "field", "design", "as-built", "imported", "total-station",
          "gnss", "level", "manual", "other", "orthometric",
          "ellipsoidal", "unknown", "wgs84-geographic", "utm",
          "egypt-1907", "admin", "engineer",
        ]) as Record<string, MessageKey>
      )[token];
      return key === undefined ? token : t(key);
    })
    .join("");
}
