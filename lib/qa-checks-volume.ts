/**
 * QA volume-consistency check — SURVEM-PS-17 P-05 (D-223).
 *
 * Appended at the catalogue end (PS-12 D-147 pattern) so
 * stored 12-check runs keep their historical order. The
 * check reads the LATEST stored volume touching the
 * dataset (either side; latest is judged by the
 * application layer deterministically) and judges its
 * declared basis: a volume bound to a previous dataset
 * version, an unapproved side, or an unknown height basis
 * are issues; no volume at all is a declared `skipped` —
 * never a silent pass (D-53 pattern). The stored record
 * is read as stored (D-153); a volume whose stored shape
 * is internally inconsistent is an `error` naming the
 * data invalid, never a silent pass.
 *
 * Severities (declared §10.4): stale-version and
 * unapproved sides are `warning` (the quantity is honest
 * history, weak as a current deliverable basis — D-219);
 * unknown height basis is `warning` (D-215). Nothing here
 * is an `error` except inconsistent stored data: the
 * marks exist precisely so the quantity may proceed
 * declared.
 */
import type {
  QaCheckOutcome,
  QaDatasetSnapshot,
  QaIssueDraft,
} from "./qa-types";
import { validateVolumeShape } from "./volume-validate";

function skipped(reason: string): QaCheckOutcome {
  return { status: "skipped", skipReason: reason, issues: [] };
}

export function checkVolumeConsistency(
  snapshot: QaDatasetSnapshot,
): QaCheckOutcome {
  const volume = snapshot.latestVolume ?? null;
  if (volume === null) {
    return skipped(
      "no volume stored for this dataset — quantities have not been judged",
    );
  }
  const problems = validateVolumeShape(volume);
  const volumeId =
    typeof volume.id === "string" && volume.id.length > 0
      ? volume.id
      : "(invalid)";
  if (problems.length > 0) {
    return {
      status: "fail",
      issues: [
        {
          checkId: "volume-consistency",
          severity: "error",
          affected: [{ kind: "volume", id: volumeId }],
          measured: {
            problemCount: problems.length,
            reasons: ["volume-data-invalid"],
          },
        },
      ],
    };
  }
  const issues: QaIssueDraft[] = [];
  const notes: string[] = [
    `volume-basis: latest volume is ${volume.method} (${volume.purpose}), cut ${volume.results.cutM3} m3, fill ${volume.results.fillM3} m3, net ${volume.results.netM3} m3 over ${volume.results.intersectionAreaM2} m2 (D-216/D-217)`,
  ];
  const staleSides: string[] = [];
  if (
    snapshot.volumeBaseDatasetVersion !== undefined &&
    snapshot.volumeBaseDatasetVersion !== null &&
    volume.baseDatasetVersion !== snapshot.volumeBaseDatasetVersion
  ) {
    staleSides.push("base");
  }
  if (
    volume.comparisonDatasetVersion !== null &&
    snapshot.volumeComparisonDatasetVersion !== undefined &&
    snapshot.volumeComparisonDatasetVersion !== null &&
    volume.comparisonDatasetVersion !==
      snapshot.volumeComparisonDatasetVersion
  ) {
    staleSides.push("comparison");
  }
  if (staleSides.length > 0) {
    issues.push({
      checkId: "volume-consistency",
      severity: "warning",
      affected: [{ kind: "volume", id: volume.id }],
      measured: {
        staleSides,
        baseBoundVersion: volume.baseDatasetVersion,
        comparisonBoundVersion: volume.comparisonDatasetVersion,
        reasons: ["volume-stale-version"],
      },
    });
  }
  const unapprovedSides: string[] = [];
  if (volume.baseApproval.status !== "approved") {
    unapprovedSides.push("base");
  }
  if (
    volume.comparisonApproval !== null &&
    volume.comparisonApproval.status !== "approved"
  ) {
    unapprovedSides.push("comparison");
  }
  if (unapprovedSides.length > 0) {
    issues.push({
      checkId: "volume-consistency",
      severity: "warning",
      affected: [{ kind: "volume", id: volume.id }],
      measured: {
        unapprovedSides,
        reasons: ["volume-unapproved"],
      },
    });
  }
  if (volume.unknownHeightBasis) {
    issues.push({
      checkId: "volume-consistency",
      severity: "warning",
      affected: [{ kind: "volume", id: volume.id }],
      measured: {
        heightKind: volume.heightKind,
        reasons: ["volume-height-kind-unknown"],
      },
    });
  }
  const status = issues.some((issue) => issue.severity === "error")
    ? "fail"
    : issues.length > 0
      ? "warning"
      : "pass";
  return { status, notes, issues };
}
