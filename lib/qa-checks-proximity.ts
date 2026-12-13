/**
 * QA/QC proximity + z-outlier checks — SURVEM-PS-06 P-02 (§5.2).
 *
 * duplicate-proximity (D-11 deferred, D-54 as amended §10.4):
 * connected-component clusters by dual-tree traversal over a
 * kd-tree spatial index (`lib/qa-proximity-clusters.ts`) — never
 * pairwise brute force at any size (Engineering Truth §11,
 * FR-02). The P-02 R-tree neighbour enumeration was quadratic in
 * a dense crowd (P-07 review M2); the index is still built in
 * memory per evaluation and never stored: data can change
 * between runs and a stored index would silently go stale
 * (§5.2).
 *
 * z-outlier (D-55): modified z-score by MAD (Iglewicz–Hoaglin),
 * grouped by heightKind so a geoid offset between orthometric and
 * ellipsoidal heights does not flag everything. Null elevations
 * are filtered deterministically — a point without an elevation
 * is not in the sample and never counts as zero.
 */
import {
  QA_CLUSTER_AFFECTED_CAP,
  type QaCheckOutcome,
  type QaDatasetSnapshot,
  type QaIssueDraft,
  type QaParameters,
} from "./qa-types";
import type { HeightKind, SurveyPoint } from "./types";
import { findCrsById } from "./crs";
import { proximityClusters } from "./qa-proximity-clusters";

function skipped(reason: string): QaCheckOutcome {
  return { status: "skipped", skipReason: reason, issues: [] };
}

// ---------------------------------------------------------------------------
// duplicate-proximity (§5.2, D-54)
// ---------------------------------------------------------------------------

/**
 * Clusters of active points whose horizontal distance chains at
 * ≤ radius (connected components: A near B and B near C is one
 * cluster). One warning issue per cluster with exact member count
 * and the nearest pair distance inside it. Distance exactly equal
 * to the radius IS proximity (§5.4 equality rule).
 *
 * Skips, declared: geographic CRS (a metre radius on degrees is
 * meaningless, D-63) and fewer than 2 examinable points. Points
 * with non-finite coordinates cannot be measured for distance —
 * coordinate-range flags them; they are excluded here and the
 * exclusion is noted, never silent.
 */
export function checkDuplicateProximity(
  snapshot: QaDatasetSnapshot,
  parameters: QaParameters,
): QaCheckOutcome {
  const { datasetCrs, points } = snapshot;
  if (
    datasetCrs !== null &&
    findCrsById(datasetCrs)?.family === "wgs84-geographic"
  ) {
    return skipped(
      "geographic CRS — a metre radius does not apply to degrees",
    );
  }
  const finite = points.filter(
    (p) => Number.isFinite(p.easting) && Number.isFinite(p.northing),
  );
  if (finite.length === 0) return skipped("no active points to examine");
  const notes: string[] = [];
  if (finite.length < points.length) {
    notes.push(
      `${points.length - finite.length} point(s) with non-finite coordinates excluded from proximity`,
    );
  }
  if (finite.length === 1) {
    // One examinable point was examined; no pair can exist. Pass,
    // not skipped — unlike zero records, something was checked.
    return { status: "pass", notes: notes.length ? notes : undefined, issues: [] };
  }

  const radius = parameters.proximityRadiusM;
  // Dual-tree connected components + exact closest pair per
  // cluster (M2): a dense crowd merges wholesale at high tree
  // levels instead of enumerating every neighbour pair.
  const clusters = proximityClusters(finite, radius);
  const issues: QaIssueDraft[] = clusters.map((cluster) => {
    const members = cluster.memberIndexes.map((i) => finite[i]);
    // Members arrive in the orchestrator's deterministic point
    // order (code identity, then id); the affected list is capped
    // for display/storage, the count stays exact (§4.3).
    return {
      checkId: "duplicate-proximity" as const,
      severity: "warning" as const,
      affected: members
        .slice(0, QA_CLUSTER_AFFECTED_CAP)
        .map((p) => ({ kind: "point" as const, id: p.id, code: p.code })),
      measured: {
        memberCount: members.length,
        nearestDistanceM: cluster.nearestDistanceM,
        radiusM: radius,
      },
    };
  });
  return {
    status: issues.length > 0 ? "warning" : "pass",
    notes: notes.length ? notes : undefined,
    issues,
  };
}

// ---------------------------------------------------------------------------
// z-outlier (§5.2, D-55) — modified z-score by MAD, per heightKind group
// ---------------------------------------------------------------------------

/** Median of a non-empty list; even counts average the middle pair. */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Mz = 0.6745 × (x − med) / MAD per heightKind group; |Mz| above
 * the threshold is a warning per point. A group below the minimum
 * sample is skipped with a declared reason — never a silent pass
 * (FR-03). MAD = 0 (more than half the values identical): any
 * value different from the median is an issue with an unbounded
 * score, declared as such in `measured` (§5.2) — not a silent
 * division by zero and not a silent skip.
 */
export function checkZOutlier(
  snapshot: QaDatasetSnapshot,
  parameters: QaParameters,
): QaCheckOutcome {
  const groups = new Map<HeightKind, SurveyPoint[]>();
  for (const point of snapshot.points) {
    if (point.elevation === null || !Number.isFinite(point.elevation)) {
      continue; // deterministic null/NaN filtering (§5.2)
    }
    const group = groups.get(point.heightKind);
    if (group) group.push(point);
    else groups.set(point.heightKind, [point]);
  }
  if (groups.size === 0) {
    return skipped("no points with an elevation to examine");
  }

  const issues: QaIssueDraft[] = [];
  const notes: string[] = [];
  let examinedGroups = 0;
  // Fixed group order so notes/issues are input-order independent.
  for (const kind of ["orthometric", "ellipsoidal", "unknown"] as const) {
    const group = groups.get(kind);
    if (group === undefined) continue;
    if (group.length < parameters.zOutlierMinSample) {
      notes.push(
        `${kind} group skipped: ${group.length} elevation(s) below minimum sample ${parameters.zOutlierMinSample}`,
      );
      continue;
    }
    examinedGroups += 1;
    const elevations = group.map((p) => p.elevation as number);
    const med = median(elevations);
    const mad = median(elevations.map((x) => Math.abs(x - med)));
    for (const point of group) {
      const elevation = point.elevation as number;
      const deviation = elevation - med;
      if (mad === 0) {
        if (deviation !== 0) {
          issues.push({
            checkId: "z-outlier",
            severity: "warning",
            affected: [{ kind: "point", id: point.id, code: point.code }],
            measured: {
              elevationM: elevation,
              medianM: med,
              madM: 0,
              modifiedZScore: null, // unbounded — declared, §5.2
              madZero: true,
              threshold: parameters.zOutlierThreshold,
              heightKind: kind,
              sampleSize: group.length,
            },
          });
        }
        continue;
      }
      const modifiedZScore = (0.6745 * deviation) / mad;
      if (Math.abs(modifiedZScore) > parameters.zOutlierThreshold) {
        issues.push({
          checkId: "z-outlier",
          severity: "warning",
          affected: [{ kind: "point", id: point.id, code: point.code }],
          measured: {
            elevationM: elevation,
            medianM: med,
            madM: mad,
            modifiedZScore,
            threshold: parameters.zOutlierThreshold,
            heightKind: kind,
            sampleSize: group.length,
          },
        });
      }
    }
  }

  if (examinedGroups === 0) {
    return {
      status: "skipped",
      skipReason: `every heightKind group below minimum sample ${parameters.zOutlierMinSample}`,
      notes,
      issues: [],
    };
  }
  return {
    status: issues.length > 0 ? "warning" : "pass",
    notes: notes.length ? notes : undefined,
    issues,
  };
}
