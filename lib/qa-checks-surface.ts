/**
 * QA surface-coverage check — SURVEM-PS-16 P-05 (D-206).
 *
 * Appended at the catalogue end (PS-12 D-147 pattern) so
 * stored 11-check runs keep their historical order. The
 * check reads the LATEST stored surface for the dataset (the
 * snapshot carries it; latest is judged by the application
 * layer deterministically) and judges coverage honesty:
 * a high excluded share is an issue, a stale-version surface
 * is declared, and no surface at all is a declared
 * `skipped` — never a silent pass (D-53 pattern). The stored
 * snapshot is read as stored (D-153); a surface whose stored
 * shape is internally inconsistent is an `error` naming the
 * data invalid, never a silent pass.
 *
 * Declared thresholds (§10.4): excluded share above 25% of
 * input points is a `warning`; above 50% is an `error` —
 * the surface then describes a minority of the dataset and
 * must not silently ground deliverables (PS-17 volumes).
 */
import type {
  QaCheckOutcome,
  QaDatasetSnapshot,
  QaIssueDraft,
} from "./qa-types";
import { validateSurfaceShape } from "./surface-validate";

export const SURFACE_COVERAGE_WARNING_SHARE = 0.25;
export const SURFACE_COVERAGE_ERROR_SHARE = 0.5;

function skipped(reason: string): QaCheckOutcome {
  return { status: "skipped", skipReason: reason, issues: [] };
}

export function checkSurfaceCoverage(
  snapshot: QaDatasetSnapshot,
): QaCheckOutcome {
  const surface = snapshot.latestSurface ?? null;
  if (surface === null) {
    return skipped(
      "no surface stored for this dataset — terrain coverage has not been judged",
    );
  }
  const problems = validateSurfaceShape(surface);
  const surfaceId =
    typeof surface.id === "string" && surface.id.length > 0
      ? surface.id
      : "(invalid)";
  if (problems.length > 0) {
    return {
      status: "fail",
      issues: [
        {
          checkId: "surface-coverage",
          severity: "error",
          affected: [{ kind: "surface", id: surfaceId }],
          measured: {
            problemCount: problems.length,
            reasons: ["surface-data-invalid"],
          },
        },
      ],
    };
  }
  const notes: string[] = [];
  if (
    snapshot.datasetVersion !== undefined &&
    surface.datasetVersion !== snapshot.datasetVersion
  ) {
    notes.push(
      `surface-stale: latest surface is bound to dataset version ${surface.datasetVersion}, current version is ${snapshot.datasetVersion} — coverage judges the bound version`,
    );
  }
  if (surface.heightKind === "unknown") {
    notes.push(
      "surface-height-kind-unknown: the latest surface uses unknown height kind — honest as a description, weak as a deliverable basis (D-197)",
    );
  }
  if (surface.parameters.maxEdgeLengthM !== null) {
    notes.push(
      `surface-max-edge-filtered: ${surface.summary.removedByMaxEdgeCount} triangle(s) were removed by the ${surface.parameters.maxEdgeLengthM} m max-edge filter (D-200)`,
    );
  }
  const issues: QaIssueDraft[] = [];
  const { inputCount, usedCount, excludedCount } = surface.summary;
  const excludedShare =
    inputCount === 0 ? 0 : excludedCount / inputCount;
  if (excludedShare > SURFACE_COVERAGE_WARNING_SHARE) {
    issues.push({
      checkId: "surface-coverage",
      severity:
        excludedShare > SURFACE_COVERAGE_ERROR_SHARE
          ? "error"
          : "warning",
      affected: [{ kind: "surface", id: surface.id }],
      measured: {
        inputCount,
        usedCount,
        excludedCount,
        excludedShare,
        warningShare: SURFACE_COVERAGE_WARNING_SHARE,
        errorShare: SURFACE_COVERAGE_ERROR_SHARE,
        reasons: ["surface-exclusion-share-high"],
      },
    });
  }
  if (
    snapshot.datasetVersion !== undefined &&
    surface.datasetVersion !== snapshot.datasetVersion
  ) {
    issues.push({
      checkId: "surface-coverage",
      severity: "warning",
      affected: [{ kind: "surface", id: surface.id }],
      measured: {
        boundVersion: surface.datasetVersion,
        currentVersion: snapshot.datasetVersion,
        reasons: ["surface-stale-version"],
      },
    });
  }
  const status = issues.some((issue) => issue.severity === "error")
    ? "fail"
    : issues.length > 0
      ? "warning"
      : "pass";
  return {
    status,
    ...(notes.length > 0 ? { notes } : {}),
    issues,
  };
}
