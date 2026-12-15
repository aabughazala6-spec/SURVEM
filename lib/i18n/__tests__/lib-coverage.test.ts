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
  "# SURVEM 3; row format: code longitude latitude elevation(metres)33",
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
  "crs: EPSG:32636; units: degrees (elevation metres); datasetVersion: 3; kind: points; recordCount: 3; 3",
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
