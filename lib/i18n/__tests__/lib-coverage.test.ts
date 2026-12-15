/**
 * Lib message coverage — SURVEM-PS-11 P-07 M2.
 *
 * Every sentence-like string literal in lib/ (outside i18n) is
 * extracted with the TypeScript AST, template substitutions are
 * sampled (counts as 3, operation as sign-in, entity/kind as
 * points, …), and the result is probed through localizeMessage:
 * a user-facing message must localize into Arabic, and its
 * English rendering must stay byte-identical. Anything that does
 * not localize must be declared below as a non-UI exclusion with
 * its reason — a new unmapped user-facing literal fails here.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { translatorFor } from "../index";
import { localizeMessage } from "../errors";

const LIB = join(__dirname, "..", "..");

/** Declared non-UI literals (exact sampled text), by reason. */
const EXCLUSIONS: ReadonlySet<string> = new Set([
  // PS-19 basemap: Esri tile URL templates and the mandatory
  // attribution text (D-256: shown verbatim, never translated),
  // internal error strings, EPSG:3857 proj4 definition
  "https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1/arcgis",
  "https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token={token}",
  "3/streets/static/tile/{z}/{y}/{x}?token={token}",
  "3/outdoor/static/tile/{z}/{y}/{x}?token={token}",
  "Powered by Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community",
  "Powered by Esri — Sources: Esri, HERE, Garmin, OpenStreetMap contributors, and the GIS user community",
  "basemap display conversion did not yield geographic",
  "basemap affine is degenerate",
  // PS-19 review fixes: BasemapTransformError internal
  // strings (declared error state in UI, never rendered raw)
  "basemap display conversion needs finite longitude/latitude",
  "basemap display conversion is blocked for Egypt 1907 (EPSG:22992) until owner ground-truth (D-99/D-260)",
  "basemap display conversion needs finite coordinates",
  "basemap display conversion needs a positive panel size",
  "basemap display affine is degenerate",
  "basemap view cannot be placed on the earth: ",
  "+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs +type=crs",
  // internal codes/identifiers/probe substrings, never rendered as prose
  "angular-closure-exceeds-limit",
  "angular-closure-not-checked",
  "checkMapSnapshotFreshness",
  "closing-azimuth-for-closed",
  "closing-station-angle-for-closed",
  "closing_station_angle_deg",
  "closureAngularArcsecPerSqrtN",
  "cogo:3:a, b:a, b",
  "easting-outside-crs-family-range",
  "export-conversion-blocked",
  "export-source-run-not-found",
  "field-pull-audit (M4)",
  // PS-18: Dexie schema strings, error codes, audit summaries,
  // QA label, enum token, sync hold "what" labels — not prose
  "id, projectId, createdAt, [projectId+createdAt]",
  "id, projectId, taskId, createdAt, [taskId+createdAt], [projectId+createdAt]",
  "id, projectId, taskId, datasetId, pointId, createdAt, [projectId+createdAt]",
  "id, projectId, taskId, datasetId, createdAt, [datasetId+createdAt], [taskId+createdAt]",
  "id, projectId, taskId, pointId, createdAt",
  "field capture point 3",
  "field capture observation for 3",
  "field-capture-dataset-type",
  "field-photo-quota-exceeded",
  "field-gps-egypt1907-blocked",
  "field-check-target-invalid",
  "Field handoff",
  "coordinate-range/coordinate-range",
  "enum:fieldVerdict:coordinate-range",
  "field day state",
  "QA field-handoff issue",
  "tasks export",
  "field-day report",
  "field-captured point",
  "phone-GPS point",
  "task-dataset-link-invalid",
  "task-checklist-cap-exceeded",
  "survem.reportOrganization",
  "has no declared CRS",
  "horizontal-sigma-exceeds-limit",
  "horizontal-sigma-incomplete",
  "interior-angle-out-of-range",
  "intersection-behind-station",
  "leg-distance-not-positive",
  "closing-elevation-mismatch",
  "closing-station-not-start",
  "intermediate-code-required",
  "setup-distance-not-positive",
  "leveling-closure-exceeds-limit",
  "leveling-run-data-invalid",
  "leveling-too-many-stations",
  "levelingToleranceMmPerSqrtKm",
  "levelingToleranceMmPerSqrtSetup",
  "linear-closure-exceeds-limit",
  "listObservationsByTargetCode",
  "northing-outside-crs-family-range",
  "point-crs-differs-from-dataset",
  "point-id-references-archived-point",
  "point-id-references-missing-point",
  "polygon-too-many-vertices",
  "self-intersecting-polygon",
  "tabular-formula-sanitized",
  "target-code-matches-no-active-point",
  "traverse-too-few-stations",
  "values-missing-required-keys",
  "vertical-sigma-exceeds-limit",
  // field-label params (translated via fieldLabel at use) and label fragments
  " (+3 more)",
  "3 angle",
  "start benchmark elevation",
  "closing benchmark elevation",
  "setup 3",
  "3 backsight",
  "3 foresight",
  "3 intermediate 3 reading",
  "3 distance",
  "3 from point",
  "3 to point",
  "Lon 3 · Lat 3",
  "angular closure tolerance",
  "leveling tolerance per sqrt km",
  "leveling tolerance per sqrt setup",
  "backsight point",
  "checkResults has coordinate-range entries, expected 3",
  "circle reading",
  "backsight reading",
  "closing elevation",
  "foresight reading",
  "intermediate reading",
  "leveling tolerance",
  "setup distance",
  "start elevation",
  "closing azimuth",
  "closing point",
  "closing station angle",
  "cloud row is not an object",
  "crs: 3",
  "easting 3 is outside the EPSG:32636 range EPSG:32636..EPSG:32636 (§5.3)",
  "horizontal accuracy limit",
  "issueCounts.error claims error but drafts carry error",
  "leg 3",
  "linear closure ratio",
  "northing 3 is outside the EPSG:32636 range EPSG:32636..EPSG:32636 (§5.3)",
  "points 3",
  "points record 3",
  "proximity radius",
  "radius 1",
  "radius 2",
  "row 3: a, b",
  "start azimuth",
  "start point",
  "transient (3, 3)",
  "transient easting",
  "transient northing",
  "vertical accuracy limit",
  "z-outlier minimum sample",
  "z-outlier threshold",
  // stored audit/description text (record data, not UI chrome)
  "3 (conflict copy 3)",
  "3 observation for 3",
  "3 point 3",
  "Adjusted from traverse 3",
  "Adjusted from leveling 3",
  "Derived from bearingBearing from 3 and 3",
  "Derived from distanceDistance from 3 and 3",
  "Derived from forward from 3",
  "Derived from offset from 3",
  "added derived point 3 (cogo 3)",
  "added observation for 3",
  "added point 3",
  "applied traverse run 3 (3 adjusted points)",
  "applied leveling run 3 (3 adjusted points)",
  "edited point 3",
  "imported 3 points from 3",
  // CRS catalog data (proj strings, names, range labels translated as params)
  "+proj=longlat +datum=WGS84 +no_defs +type=crs",
  "+proj=tmerc +lat_0=30 +lon_0=31 +k=1 +x_0=615000 +y_0=810000 +a=6378200 +rf=298.3 +towgs84=3 +units=m +no_defs +type=crs",
  "+proj=utm +zone=36 +datum=WGS84 +units=m +no_defs +type=crs",
  "+towgs84=-130.5,-105.3,145.6,0,0,0,0",
  "Egypt 1907 / Red Belt",
  "Egypt 1907 / Red Belt area of use (longitude 29°E–34.27°E, latitude 21.99°N–33.82°N)",
  "UTM zone 36N (longitude 30°E–36°E, latitude 0°–84°N)",
  "WGS84 / UTM zone 36N",
  "longitude [-180, 180], latitude [-90, 90]",
  // Dexie schema/index strings, never rendered
  "[datasetId+status+createdAt]",
  "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status]",
  "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
  "id, datasetId, createdAt, [datasetId+createdAt]",
  "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode]",
  "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
  "id, datasetId, status, createdAt, [datasetId+createdAt]",
  "id, projectId, datasetId, actorId, action, at, [projectId+at], [entity+recordId]",
  "id, projectId, datasetId, entity, createdAt, [projectId+createdAt], [projectId+entity]",
  "id, projectId, status, [projectId+name], createdAt",
  "id, projectId, status, [projectId+status], [projectId+name], createdAt",
  "id, projectId, updatedAt",
  "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
  "id, runId, datasetId, [runId+severity], [datasetId+status]",
  "id, status, createdAt",
  // export file-format bytes (locale-invariant, D-130)
  "# SURVEM 33",
  "3<ExtendedData>33</ExtendedData>",
  "3<Point><altitudeMode>absolute</altitudeMode><coordinates>3,3,3</coordinates></Point>",
  "3<Point><altitudeMode>clampToGround</altitudeMode><coordinates>3,3</coordinates></Point>",
  "3<description>3</description>",
  "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
  "<Data name=\"3\"><value>3</value></Data>",
  "<Placemark>3<name>3</name>",
  "<description>3</description>",
  "<kml xmlns=\"http://www.opengis.net/kml/2.2\">",
  "SURVEM export",
  "Solid line",
  "converted export: sourceCrs=EPSG:32636; targetCrs=EPSG:32636; units=3; axes=3; parameterSetVersion=3; validationStatus=unvalidated; sigmaE/sigmaN/sigmaH as recorded in source CRS (EPSG:32636), metres, not transformed; elevation as recorded in metres, not converted",
  "crs: EPSG:32636",
  "crs: EPSG:32636; units: degrees (elevation metres); datasetVersion: 3; kind: points; recordCount: 3; 3; 3",
  // PS-14 export approval header bytes + converter problem strings
  // (internal named-refusal detail, same class as "cloud row is
  // not an object") and the approval warning code.
  "row format: code longitude latitude elevation(metres)",
  "# SURVEM a, b33",
  "# SURVEM 33# SURVEM 33",
  "approval-previous-version",
  "approval: approved by 3 at 3, dataset version 3, QA verdict 3, self-approval (sole approver)",
  "UNAPPROVED (PS-14 D-171): dataset version 3 has no current approval (approval exists on previous version 3)",
  "approval.status must be approved or unapproved",
  "an approved mark carries its proof (record, actor, time, version, QA verdict)",
  "an unapproved mark carries no approval proof",
  "a submission names no submission and a decision always names the submission it decides",
  "a rejection always carries its reason",
  "QA evidence exists exactly on approvals (qaRunId and qaVerdict together)",
  "an approval names its QA run and verdict",
  "a fail QA verdict can never approve",
  "self-approval exists only on approvals",
  // P-07 chain-derivation invalid reasons + converter problem
  // strings (internal named-refusal detail, same class as
  // above; the panel renders only their count, localized) and
  // the approval warning code / sync-note carrier fragments.
  "approval-source-version-differs",
  "parallel submission while another submission is pending on the same or a newer version",
  "submission on a version already approved — parallel duplicate, the approval stands",
  "orphan decision — its submission is not in the record set",
  "second decision on an already-decided submission",
  "decision on a submission that is not the pending one (superseded or parallel)",
  "decision dataset version does not match its submission",
  "approval without passing QA evidence (D-169)",
  "separation of duties inconsistent with the declared self-approval flag (D-167)",
  "rejection without its mandatory reason (D-172)",
  "timestamp outside the declared sanity bounds (before 2020 or future beyond the 48h clock-skew allowance)",
  "decision whose submission never became pending",
  'approval carries unknown key "3"',
  "approval proof fields are malformed",
  "approval.qaVerdict is not a QA verdict",
  "approval.selfApproval/previousVersionApproval must be booleans",
  "approved mark covers dataset version 3 but the register record is version 3 — approval is current at generation or the mark is unapproved (D-171)",
  "approval.approvedAt is outside the declared timestamp sanity bounds",
  "an approved mark carries no previous-version declaration",
  "previousVersionApproval and previousVersion must agree",
  "previousVersion must be a strictly older dataset version",
  "parameters.format/kind disagree with the record format/kind",
  "parameters.includeArchived/includeLabels must be booleans",
  "parameters.targetCrs is not a catalog CRS id",
  "parameters are not in normalized form (they do not match the choices that produce a file)",
  "parameters.conversion is malformed",
  "parameters.conversion.targetCrs disagrees with parameters.targetCrs",
  "comment must be in trimmed canonical form, non-empty, and at most 3 characters",
  "createdAt is outside the declared timestamp sanity bounds (before 2020, or future beyond the 48h clock-skew allowance) — refused by name, never derived from (P-07 B1)",
  "createdBy carries whitespace/control characters",
  "reports record 3",
  "reports record 3 (preserved local mark)",
  "exports record 3",
  "dataset: 3",
  "datasetVersion: 3",
  "invalid-export-combination",
  "kind: points",
  "points|3|EPSG:32636->EPSG:32636",
  "recordCount: 3",
  "units: metres",
  // lib display helpers mirrored localized in lib/i18n/display.ts
  "3 record(s) • dataset v3 • EPSG:32636 • 3 bytes • SHA-256 3… • 3 • 3",
  "Accuracy verdict",
  "Attribute completeness",
  "Coordinate range",
  "Duplicate proximity",
  "Elevation z-outlier (MAD)",
  "Height-kind mix",
  "Observation consistency",
  "Pass with warnings",
  "QA issues",
  "QA runs",
  "Traverse closure",
  "Leveling closure",
  "Leveling stations",
  "Traverse stations",
  "Units / CRS consistency",
  "application/vnd.google-earth.kml+xml;charset=utf-8",
  "archived included",
  "checks: 3",
  "closure angular 3″√n",
  "closure linear 1:3",
  "computed on dataset v3",
  "computed on dataset v3 — dataset is now v3",
  "converted EPSG:32636 → EPSG:32636 (3, unvalidated)",
  "horizontal sigma limit 3 m",
  "labels 3 m",
  "no labels",
  "proximity radius 3 m",
  "source run 3",
  "target CRS EPSG:32636",
  "leveling run",
  "leveling tolerance 3mm√K / 3mm√n",
  "traverse run",
  "vertical sigma limit 3 m",
  "z min sample 3",
  "z threshold 3",
  // PS-15 stakeout: Dexie index spec, enum tokens, option-name
  // format, refusal fragments (the full code:message localizes
  // via error-patterns/exact), QA reason codes, and internal
  // shape-validation/converter poison messages (never rendered
  // as prose; the QA/report surfaces name the data invalid)
  "id, projectId, datasetId, designDatasetId, createdAt, [datasetId+createdAt], [designDatasetId+createdAt]",
  "3 (pass, 3)",
  "stakeout-run-data-invalid",
  "stakeout-deviation-exceeds-tolerance",
  "enum:stakeoutVerdict:pass",
  "enum:stakeoutPointVerdict:pass",
  'a run compares one design dataset with one as-built dataset; got design slot "3" and as-built slot "3"',
  "stakeout-different-project",
  "the design and as-built datasets belong to different projects",
  "the project or one of the datasets is archived — no new stakeout run is allowed, the history stays readable",
  "both datasets must declare a CRS before comparison (design: EPSG:32636, as-built: EPSG:32636)",
  "design CRS EPSG:32636 differs from as-built CRS EPSG:32636 — comparison across CRSs is refused, no conversion is performed",
  "stakeout-tolerance-invalid",
  "tolerances must be finite, above 0 and at most 3 m (got horizontal 3, vertical 3)",
  "more than 3 matched points — a stored run carries at most 3 results (D-194); split the datasets, nothing was truncated",
  "design and as-built datasets must differ",
  "tolerances must be finite, above 0 and at most 3 m",
  "results carries 3 rows, above the 3 cap (D-194)",
  "3 carries 3 codes, above the declared 3 bound",
  "3 carries an invalid code",
  '3 duplicates matched code "3"',
  "3 design/as-built codes do not match after normalization",
  "3.3 must be finite",
  "3.horizontalM disagrees with hypot(deltaE, deltaN)",
  "3.deltaH must be finite or null",
  "3 deltaH / reason / heightKind / horizontalOnly pairing is inconsistent (D-182)",
  "3 carries an unknown deltaH unavailable reason",
  "3 carries an unknown heightKind",
  "3 carries an unknown verdict",
  "3 verdict disagrees with the stored tolerances (D-183)",
  "summary.3 is 3, expected 3",
  "summary.verdict is unknown",
  "summary.verdict is pass, expected 3",
  "createdAt is outside the declared timestamp sanity bounds (before 2020, or future beyond the 48h clock-skew allowance) — refused by name, never derived from",
  "designApproval invalid: 3",
  // P-07: new refusal fragments + internal shape messages +
  // held-record labels (full messages localize via patterns)
  "blank or overlong point code",
  'code "3" has a non-finite easting/northing',
  'code "3" has a non-finite elevation',
  'code "3" has a missing or unknown heightKind',
  "the 3 dataset version 3 is not a sane dataset version — nothing was computed",
  "more than 3 unmatched design points — a stored run carries at most 3 unmatched codes per side; split the datasets, nothing was truncated",
  'the matched code "3" produces a non-finite deviation (coordinate overflow) — fix the point data, nothing was computed',
  'the matched code "3" produces a non-finite ΔH (elevation overflow) — fix the point data, nothing was computed',
  "more than 3 unmatched as-built points — a stored run carries at most 3 unmatched codes per side; split the datasets, nothing was truncated",
  "stakeout run must be an object",
  "3 must be a non-empty id without whitespace/control characters (P-07 m1)",
  'crs "EPSG:32636" is not a declared catalog CRS id',
  "3 must be an integer between 1 and 3",
  "createdAt is outside the declared timestamp sanity bounds (before 2020, or future beyond the 48h clock-skew allowance)",
  "designApproval invalid: approval must be an object",
  '3 duplicates unmatched code "3"',
  "3 is not in stored sorted order",
  'code "3" is unmatched on both sides — a matched code cannot be unmatched',
  '3 code "3" is both matched and unmatched',
  "3 breaks the stored results order (largest deviation first)",
  "3 must be an object",
  "stakeoutRuns record 3",
  "QA asbuilt-deviation issue",
  "stakeout-runs export",
  "stakeout report",
  "./sync-push-stakeout-hold",
  // PS-16 surface: Dexie index spec, enum tokens, option-name
  // format, refusal fragments (full code:message localizes via
  // error-patterns/exact), QA reason codes, integrity/validator
  // poison messages, held-record labels
  "id, projectId, datasetId, createdAt, [datasetId+createdAt]",
  "contour interval 3 m",
  "surface-exclusion-share-high",
  "3 3 not found in this dataset",
  "QA run",
  "stakeout run",
  "contour interval must be finite and above 0 metres",
  "3 (3 pts, 3)",
  "surface-height-kind-unknown",
  "surface-max-edge-filtered",
  "excludedHeightKindMismatch",
  "excludedDuplicateLocation",
  "enum:surfaceExclusionReason:3",
  "surface-contour-interval-invalid",
  "surface-height-kind-invalid",
  "surface-triangulation-failed",
  "no triangles",
  "triangle index out of range",
  "duplicate triangle",
  "zero-area or clockwise triangle",
  "directed edge repeated",
  "edge shared by >2 triangles",
  "interior edge missing opposite",
  "local Delaunay property violated",
  "Euler characteristic failed: T=3, n=3, h=3",
  "boundary vertex has two successors",
  "no boundary",
  "boundary loop broken",
  "boundary is not a single loop",
  "hull area not positive",
  "fewer than 3 points",
  "degenerate extent",
  "point location failed at 3",
  "cavity boundary degenerate at 3",
  "surface record must be an object",
  "3 must be a non-empty id without whitespace/control characters",
  "crs EPSG:4326 is geographic — a surface needs a projected CRS (D-198)",
  "datasetVersion must be an integer between 1 and 3",
  "heightKind \"3\" is unknown",
  "points carries 3 rows, above the 3 cap (D-210)",
  "points carries fewer than 3 rows — no surface exists",
  "excluded carries 3 rows, above the declared 3 bound",
  "triangles carries 3 rows, above the declared 3 bound",
  "3 duplicates used code \"3\"",
  "3 breaks the stored normalized-code order",
  "3 carries an unknown exclusion reason",
  "3 code \"3\" is both used and excluded",
  "3 must be a 3-index array",
  "3 is not in canonical rotation (smallest index first)",
  "3 breaks the stored sorted triangle order",
  "3 carries an edge above maxEdgeLengthM (D-200)",
  "triangulation integrity failed: 3",
  "summary.removedByMaxEdgeCount is non-zero with no max-edge filter",
  "triangle count 3 disagrees with Euler identity 3",
  "summary.excludedByReason must be an object",
  "summary.excludedByReason.3 is 3, expected 3",
  "unused points: 3 of 3 in no triangle",
  "convex hull degenerate (collinear points)",
  "boundary is not the convex hull: a hull vertex is missing from the boundary (boundary vertices 3, hull vertices 3)",
  "plan area sum 3 disagrees with convex hull area 3",
  "boundary carries no hull vertex",
  "boundary vertex 3 dents the convex hull by 3 m, above the declared tolerance 3 m",
  "all points collinear",
  "no supertriangle attempt ran",
  "parameters must carry exactly maxEdgeLengthM, null or finite and above 0",
  "3 duplicates excluded code \"3\"",
  "triangles carries no rows — no surface exists",
  "points[3] duplicates the location of points[3] (D-199)",
  "stored points do not re-triangulate: 3",
  "stored triangles are not the deterministic triangulation of the stored points under maxEdgeLengthM (D-196/D-200)",
  "summary.removedByMaxEdgeCount is 3, expected 3 from re-triangulation",
  "QA surface-coverage issue",
  "points export",
  "surface report",
  // PS-17 volume: Dexie index spec, enum tokens, option-name
  // format, refusal/QA reason codes, validator poison
  // messages, held-record labels
  "id, projectId, datasetId, comparisonDatasetId, createdAt, [datasetId+createdAt], [comparisonDatasetId+createdAt]",
  "3 (manual, 3, net 3)",
  "volume-height-kind-unknown",
  "enum:volumeArea:intersection",
  "enum:volumeArea:comparisonHull",
  "enum:volumeArea:outsideBase",
  "enum:volumeArea:outsideComparison",
  "volumes record 3",
  "QA volume-consistency issue",
  "volume-records export",
  "volume report",
  "admin surface carries no usable snapshot",
  "admin surface CRS is not a declared projected CRS",
  "admin surface height kind is not a declared kind",
  "volume-height-kind-mismatch",
  "volume-fragment-cap-exceeded",
  "volume-candidate-cap-exceeded",
  "admin surface snapshot carries a non-finite point",
  'volume record carries unknown key "3"',
  "id must be a bounded non-empty string",
  "projectId must be a bounded non-empty string",
  "datasetId must be a bounded non-empty string",
  "baseSurfaceId must be a bounded non-empty string",
  "baseDatasetId must be a bounded non-empty string",
  'results carries unknown key "3"',
  "intersection area exceeds the comparison hull area (D-214)",
  "intersection area must be positive (D-214)",
  "base hull area must be positive (D-214)",
  "comparison hull area must be positive (D-214)",
  "createdBy must be a bounded non-empty string",
  "volume-computation-failed",
  "[comparisonDatasetId+createdAt]",
  "volume record is not an object",
  "datasetId must be the base surface dataset (primary scope)",
  "baseDatasetVersion is outside the declared version bound",
  'method "manual" is not a declared method',
  'purpose "3" is not a declared purpose',
  "two-surface volume must name its comparison surface",
  "two-surface volume must name its comparison dataset",
  "comparisonDatasetVersion is outside the declared version bound",
  "two-surface volume carries no datum level",
  "base and comparison are the same surface (D-212)",
  "two-surface volume carries the comparison approval mark",
  "datum-plane volume carries no comparison surface or mark",
  "datum-plane volume datum level must be finite (D-213)",
  "crs must be a declared projected CRS id",
  "heightKind is not a declared height kind",
  "unknownHeightBasis must agree with heightKind (D-215)",
  "baseApproval: 3",
  "comparisonApproval: 3",
  "results.3 must be a finite number >= 0",
  "results.netM3 must be finite",
  "results.netM3 must equal fillM3 - cutM3 (D-216)",
  "two-surface results carry comparison hull/outside areas",
  "datum-plane results carry no comparison areas",
  "intersection area exceeds the base hull area (D-214)",
  "outsideBaseAreaM2 must be base hull minus intersection",
  "outsideComparisonAreaM2 must be comparison hull minus intersection",
  "results.fragmentCount is outside the declared fragment cap",
  "createdAt is outside the declared timestamp sanity bounds",
]);

function sample(expr: ts.Expression): string {
  const text = expr.getText();
  if (ts.isConditionalExpression(expr)) {
    const branch = expr.whenTrue;
    if (ts.isStringLiteral(branch)) return branch.text;
    if (
      ts.isTemplateExpression(branch) ||
      ts.isNoSubstitutionTemplateLiteral(branch)
    ) {
      return render(branch) ?? "3";
    }
    return sample(branch);
  }
  if (ts.isCallExpression(expr)) {
    if (/\.join\(/.test(text)) return "a, b";
    if (/JSON\.stringify/.test(text)) return "{}";
    if (/^String\(/.test(text) && expr.arguments[0] !== undefined) {
      return sample(expr.arguments[0]);
    }
    return "3";
  }
  if (/operation/.test(text)) return "sign-in";
  if (/entity/.test(text)) return "points";
  if (/\.kind|kind\b/.test(text)) return "points";
  if (/status/.test(text)) return "open";
  if (/method/.test(text)) return "manual";
  if (/format/.test(text)) return "csv";
  if (/role/.test(text)) return "admin";
  if (/noun/.test(text)) return "points";
  if (/check/.test(text)) return "coordinate-range";
  if (/severity/.test(text)) return "error";
  if (/verdict/.test(text)) return "pass";
  if (/validationStatus/.test(text)) return "unvalidated";
  if (/crs/i.test(text)) return "EPSG:32636";
  return "3";
}

function render(node: ts.Node): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    let out = node.head.text;
    for (const span of node.templateSpans) {
      out += sample(span.expression) + span.literal.text;
    }
    return out;
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = render(node.left);
    const right = render(node.right);
    return left !== null && right !== null ? left + right : null;
  }
  if (ts.isParenthesizedExpression(node)) return render(node.expression);
  if (ts.isConditionalExpression(node)) {
    return render(node.whenTrue) ?? "";
  }
  return null;
}

function extractLiterals(): Map<string, string> {
  const out = new Map<string, string>();
  for (const file of readdirSync(LIB).filter((f) => f.endsWith(".ts"))) {
    const source = readFileSync(join(LIB, file), "utf8");
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node, inside: boolean): void => {
      const candidate =
        ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateExpression(node) ||
        (ts.isBinaryExpression(node) &&
          node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
          render(node) !== null);
      if (candidate && !inside) {
        const text = render(node);
        if (
          text !== null &&
          /[A-Za-z]{3,}/.test(text) &&
          (text.includes(" ") || text.length >= 25) &&
          !out.has(text)
        ) {
          out.set(text, file);
        }
        node.forEachChild((child) => visit(child, true));
        return;
      }
      node.forEachChild((child) => visit(child, inside));
    };
    visit(sf, false);
  }
  return out;
}

describe("lib message coverage (M2)", () => {
  const en = translatorFor("en");
  const ar = translatorFor("ar");
  const literals = extractLiterals();

  it("extracts a substantial literal set", () => {
    expect(literals.size).toBeGreaterThan(500);
  });

  it("every non-excluded literal localizes; English is identical", () => {
    const unmapped: string[] = [];
    const englishDiffs: string[] = [];
    for (const [text, file] of literals) {
      if (EXCLUSIONS.has(text)) continue;
      if (localizeMessage(ar, text) === text) {
        unmapped.push(`${file} :: ${JSON.stringify(text)}`);
      } else if (localizeMessage(en, text) !== text) {
        englishDiffs.push(
          `${file} :: ${JSON.stringify(text)} => ${JSON.stringify(localizeMessage(en, text))}`,
        );
      }
    }
    expect(unmapped).toEqual([]);
    expect(englishDiffs).toEqual([]);
  });

  it("exclusions are all still present (no stale declarations)", () => {
    const stale = [...EXCLUSIONS].filter((text) => !literals.has(text));
    expect(stale).toEqual([]);
  });
});
