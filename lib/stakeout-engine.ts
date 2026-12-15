/**
 * Stakeout matching/deviation engine — SURVEM-PS-15 P-02
 * (D-179–D-183, D-193, D-194).
 *
 * PURE: takes the two datasets' metadata + their points (all
 * statuses; the engine applies the active-only rule itself so
 * preview and save can never disagree) + tolerances, and
 * returns the deterministic computation or a named refusal.
 * It never sees Dexie, a store, or the network, and it never
 * converts coordinates: same declared CRS or refusal (D-181).
 *
 * Matching is a hash join on the D-07 normalized code
 * (trim + case-insensitive) — O(n), the D-193 50k×50k bar
 * forbids a quadratic scan. Results sort by horizontal
 * deviation descending, then normalized code, then raw code
 * (codepoint, never locale): the review journey reads the
 * worst deviation first (§3.2) and the stored order is the
 * display/report order (D-185 snapshot).
 */
import { isCrsId } from "./crs-types";
import {
  STAKEOUT_MAX_DATASET_VERSION,
  STAKEOUT_MAX_MATCHED_POINTS,
  STAKEOUT_MAX_UNMATCHED_CODES,
  STAKEOUT_TOLERANCE_MAX_M,
  type StakeoutEngineResult,
  type StakeoutPointResult,
  type StakeoutRefusal,
  type StakeoutSummary,
  type StakeoutTolerances,
} from "./stakeout-types";
import {
  HEIGHT_KINDS,
  type DatasetStatus,
  type DatasetType,
  type SurveyPoint,
} from "./types";

/** The dataset facts the engine judges (no projectId secrets:
 *  both project ids are compared, never revealed onwards). */
export interface StakeoutDatasetContext {
  id: string;
  projectId: string;
  type: DatasetType;
  status: DatasetStatus;
  version: number;
  /** Declared CRS id; null when undeclared (D-181). */
  crsId: string | null;
}

export interface StakeoutEngineInput {
  design: StakeoutDatasetContext;
  asBuilt: StakeoutDatasetContext;
  designPoints: readonly SurveyPoint[];
  asBuiltPoints: readonly SurveyPoint[];
  tolerances: StakeoutTolerances;
  /** Archived project freeze (D-191), judged by the caller
   *  which can read the project row; the engine refuses too. */
  projectArchived: boolean;
}

/** D-07 normalization: trim + case-insensitive. */
export function normalizeStakeoutCode(code: string): string {
  return code.trim().toLowerCase();
}

function refuse(
  code: StakeoutRefusal["code"],
  message: string,
): StakeoutEngineResult {
  return { ok: false, refusal: { code, message: `${code}: ${message}` } };
}

function validTolerance(value: number): boolean {
  return (
    Number.isFinite(value) &&
    value > 0 &&
    value <= STAKEOUT_TOLERANCE_MAX_M
  );
}

interface IndexedSide {
  active: Map<string, SurveyPoint>;
  archivedCount: number;
}

/** Index one side's active points by normalized code; a
 *  duplicate normalized code among active points (impossible
 *  through the data layer, D-07 — poison if present) is a
 *  named refusal, never a silent first-wins. */
function indexSide(
  points: readonly SurveyPoint[],
  side: "design" | "as-built",
): IndexedSide | StakeoutRefusal {
  const active = new Map<string, SurveyPoint>();
  let archivedCount = 0;
  for (const point of points) {
    if (point.status === "archived") {
      archivedCount += 1;
      continue;
    }
    // P-07 m2: poisoned active points refuse by name at
    // preview — blank/overlong codes, non-finite coordinates
    // or elevation, and a missing/unknown heightKind (the
    // ΔH pairing D-182 cannot be judged) never compute.
    const invalid = (detail: string): StakeoutRefusal => ({
      code: "stakeout-input-invalid",
      message:
        `stakeout-input-invalid: the ${side} dataset carries an ` +
        `active point that cannot be compared (${detail}) — ` +
        `fix the point data, nothing was computed`,
    });
    if (
      typeof point.code !== "string" ||
      point.code.trim().length === 0 ||
      [...point.code].length > 256
    ) {
      return invalid("blank or overlong point code");
    }
    if (
      !Number.isFinite(point.easting) ||
      !Number.isFinite(point.northing)
    ) {
      return invalid(
        `code "${point.code.trim()}" has a non-finite easting/northing`,
      );
    }
    if (
      point.elevation !== null &&
      !Number.isFinite(point.elevation)
    ) {
      return invalid(
        `code "${point.code.trim()}" has a non-finite elevation`,
      );
    }
    if (!HEIGHT_KINDS.includes(point.heightKind)) {
      return invalid(
        `code "${point.code.trim()}" has a missing or unknown heightKind`,
      );
    }
    const key = normalizeStakeoutCode(point.code);
    if (active.has(key)) {
      return {
        code: "stakeout-duplicate-code",
        message:
          `stakeout-duplicate-code: the ${side} dataset carries two active ` +
          `points with normalized code "${key}" — matching by code would be ambiguous`,
      };
    }
    active.set(key, point);
  }
  return { active, archivedCount };
}

function isRefusal(
  value: IndexedSide | StakeoutRefusal,
): value is StakeoutRefusal {
  return "code" in value;
}

function byCodepoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function computeStakeout(
  input: StakeoutEngineInput,
): StakeoutEngineResult {
  const { design, asBuilt, tolerances } = input;
  // D-179: exactly one design × one as-built, same project.
  if (design.type !== "design" || asBuilt.type !== "as-built") {
    return refuse(
      "stakeout-dataset-type",
      `a run compares one design dataset with one as-built dataset; got design slot "${design.type}" and as-built slot "${asBuilt.type}"`,
    );
  }
  if (design.projectId !== asBuilt.projectId) {
    return refuse(
      "stakeout-different-project",
      "the design and as-built datasets belong to different projects",
    );
  }
  // D-191: archived dataset/project freezes new runs.
  if (
    input.projectArchived ||
    design.status === "archived" ||
    asBuilt.status === "archived"
  ) {
    return refuse(
      "stakeout-archived",
      "the project or one of the datasets is archived — no new stakeout run is allowed, the history stays readable",
    );
  }
  // P-07 m1/m2: absurd bound versions refuse by name.
  for (const [side, version] of [
    ["design", design.version],
    ["as-built", asBuilt.version],
  ] as const) {
    if (
      !Number.isInteger(version) ||
      version < 1 ||
      version > STAKEOUT_MAX_DATASET_VERSION
    ) {
      return refuse(
        "stakeout-input-invalid",
        `the ${side} dataset version ${String(version)} is not a sane dataset version — nothing was computed`,
      );
    }
  }
  // D-181: same declared CRS, no conversion ever. A CRS id
  // outside the declared catalog (D-106) is undeclared for
  // comparison purposes (P-07 m1).
  if (
    design.crsId === null ||
    asBuilt.crsId === null ||
    !isCrsId(design.crsId) ||
    !isCrsId(asBuilt.crsId)
  ) {
    return refuse(
      "stakeout-crs-missing",
      `both datasets must declare a CRS before comparison (design: ${design.crsId ?? "undeclared"}, as-built: ${asBuilt.crsId ?? "undeclared"})`,
    );
  }
  if (design.crsId !== asBuilt.crsId) {
    return refuse(
      "stakeout-crs-mismatch",
      `design CRS ${design.crsId} differs from as-built CRS ${asBuilt.crsId} — comparison across CRSs is refused, no conversion is performed`,
    );
  }
  // D-183: tolerances are declared per-run parameters.
  if (
    !validTolerance(tolerances.horizontalM) ||
    !validTolerance(tolerances.verticalM)
  ) {
    return refuse(
      "stakeout-tolerance-invalid",
      `tolerances must be finite, above 0 and at most ${STAKEOUT_TOLERANCE_MAX_M} m (got horizontal ${tolerances.horizontalM}, vertical ${tolerances.verticalM})`,
    );
  }

  const designSide = indexSide(input.designPoints, "design");
  if (isRefusal(designSide)) return { ok: false, refusal: designSide };
  const asBuiltSide = indexSide(input.asBuiltPoints, "as-built");
  if (isRefusal(asBuiltSide)) return { ok: false, refusal: asBuiltSide };

  const results: StakeoutPointResult[] = [];
  const unmatchedDesignCodes: string[] = [];
  let withinCount = 0;
  let horizontalOnlyCount = 0;
  let maxHorizontalM: number | null = null;
  let maxAbsDeltaH: number | null = null;

  for (const [key, designPoint] of designSide.active) {
    const asBuiltPoint = asBuiltSide.active.get(key);
    if (asBuiltPoint === undefined) {
      // P-07 M3: the unmatched bound is enforced in the
      // engine at preview/save, not only on stored shape.
      if (
        unmatchedDesignCodes.length >= STAKEOUT_MAX_UNMATCHED_CODES
      ) {
        return refuse(
          "stakeout-cap-exceeded",
          `more than ${STAKEOUT_MAX_UNMATCHED_CODES} unmatched design points — a stored run carries at most ${STAKEOUT_MAX_UNMATCHED_CODES} unmatched codes per side; split the datasets, nothing was truncated`,
        );
      }
      unmatchedDesignCodes.push(designPoint.code);
      continue;
    }
    // D-194 cap, checked as matches accumulate so an oversized
    // run refuses by name instead of truncating silently.
    if (results.length >= STAKEOUT_MAX_MATCHED_POINTS) {
      return refuse(
        "stakeout-cap-exceeded",
        `more than ${STAKEOUT_MAX_MATCHED_POINTS} matched points — a stored run carries at most ${STAKEOUT_MAX_MATCHED_POINTS} results (D-194); split the datasets, nothing was truncated`,
      );
    }
    const deltaE = asBuiltPoint.easting - designPoint.easting;
    const deltaN = asBuiltPoint.northing - designPoint.northing;
    const horizontalM = Math.hypot(deltaE, deltaN);
    // P-07 m2: finite inputs can still overflow the delta.
    if (
      !Number.isFinite(deltaE) ||
      !Number.isFinite(deltaN) ||
      !Number.isFinite(horizontalM)
    ) {
      return refuse(
        "stakeout-input-invalid",
        `the matched code "${designPoint.code.trim()}" produces a non-finite deviation (coordinate overflow) — fix the point data, nothing was computed`,
      );
    }
    // D-182: ΔH only with both heights of the same kind.
    let deltaH: number | null = null;
    let reason: StakeoutPointResult["deltaHUnavailableReason"] = null;
    let heightKind: StakeoutPointResult["heightKind"] = null;
    if (
      designPoint.elevation === null &&
      asBuiltPoint.elevation === null
    ) {
      reason = "both-heights-missing";
    } else if (designPoint.elevation === null) {
      reason = "design-height-missing";
    } else if (asBuiltPoint.elevation === null) {
      reason = "asbuilt-height-missing";
    } else if (designPoint.heightKind !== asBuiltPoint.heightKind) {
      reason = "height-kind-mismatch";
    } else {
      deltaH = asBuiltPoint.elevation - designPoint.elevation;
      if (!Number.isFinite(deltaH)) {
        return refuse(
          "stakeout-input-invalid",
          `the matched code "${designPoint.code.trim()}" produces a non-finite ΔH (elevation overflow) — fix the point data, nothing was computed`,
        );
      }
      heightKind = designPoint.heightKind;
    }
    const horizontalOnly = deltaH === null;
    const within =
      horizontalM <= tolerances.horizontalM &&
      (deltaH === null || Math.abs(deltaH) <= tolerances.verticalM);
    if (within) withinCount += 1;
    if (horizontalOnly) horizontalOnlyCount += 1;
    if (maxHorizontalM === null || horizontalM > maxHorizontalM) {
      maxHorizontalM = horizontalM;
    }
    if (
      deltaH !== null &&
      (maxAbsDeltaH === null || Math.abs(deltaH) > maxAbsDeltaH)
    ) {
      maxAbsDeltaH = Math.abs(deltaH);
    }
    results.push({
      code: designPoint.code,
      asBuiltCode: asBuiltPoint.code,
      deltaE,
      deltaN,
      horizontalM,
      deltaH,
      deltaHUnavailableReason: reason,
      heightKind,
      verdict: within ? "within" : "outside",
      horizontalOnly,
    });
  }

  // P-07 M3: same declared bound on the as-built side,
  // judged from counts before the list is built/sorted.
  if (
    asBuiltSide.active.size - results.length >
    STAKEOUT_MAX_UNMATCHED_CODES
  ) {
    return refuse(
      "stakeout-cap-exceeded",
      `more than ${STAKEOUT_MAX_UNMATCHED_CODES} unmatched as-built points — a stored run carries at most ${STAKEOUT_MAX_UNMATCHED_CODES} unmatched codes per side; split the datasets, nothing was truncated`,
    );
  }
  const unmatchedAsBuiltCodes: string[] = [];
  for (const [key, asBuiltPoint] of asBuiltSide.active) {
    if (!designSide.active.has(key)) {
      unmatchedAsBuiltCodes.push(asBuiltPoint.code);
    }
  }

  results.sort(
    (a, b) =>
      b.horizontalM - a.horizontalM ||
      byCodepoint(
        normalizeStakeoutCode(a.code),
        normalizeStakeoutCode(b.code),
      ) ||
      byCodepoint(a.code, b.code),
  );
  const sortCodes = (codes: string[]): string[] =>
    codes.sort(
      (a, b) =>
        byCodepoint(normalizeStakeoutCode(a), normalizeStakeoutCode(b)) ||
        byCodepoint(a, b),
    );

  const matchedCount = results.length;
  const outsideCount = matchedCount - withinCount;
  const summary: StakeoutSummary = {
    designActiveCount: designSide.active.size,
    asBuiltActiveCount: asBuiltSide.active.size,
    matchedCount,
    unmatchedDesignCount: unmatchedDesignCodes.length,
    unmatchedAsBuiltCount: unmatchedAsBuiltCodes.length,
    archivedDesignCount: designSide.archivedCount,
    archivedAsBuiltCount: asBuiltSide.archivedCount,
    withinCount,
    outsideCount,
    horizontalOnlyCount,
    maxHorizontalM,
    maxAbsDeltaH,
    verdict:
      matchedCount === 0
        ? "no-matches"
        : outsideCount > 0
          ? "outside"
          : "within",
  };

  return {
    ok: true,
    value: {
      crs: design.crsId,
      tolerances: { ...tolerances },
      designDatasetVersion: design.version,
      datasetVersion: asBuilt.version,
      results,
      unmatchedDesignCodes: sortCodes(unmatchedDesignCodes),
      unmatchedAsBuiltCodes: sortCodes(unmatchedAsBuiltCodes),
      summary,
    },
  };
}

/** D-185 staleness, derived at read: either dataset version
 *  moved past the version the run bound. */
export function isStakeoutRunStale(
  run: { designDatasetVersion: number; datasetVersion: number },
  currentDesignVersion: number | null,
  currentAsBuiltVersion: number | null,
): boolean {
  return (
    (currentDesignVersion !== null &&
      currentDesignVersion !== run.designDatasetVersion) ||
    (currentAsBuiltVersion !== null &&
      currentAsBuiltVersion !== run.datasetVersion)
  );
}
