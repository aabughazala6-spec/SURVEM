/**
 * Stakeout run internal-consistency validation — SURVEM-PS-15
 * P-03 (D-185/D-186).
 *
 * A stored run IS the deviation verdict, so save and sync must
 * not persist a self-contradictory one (QA M4 pattern): this
 * module validates everything checkable without re-reading the
 * datasets — result shapes, ΔH/reason pairing (D-182), verdicts
 * recomputed from the stored tolerances (D-183), summary counts
 * recomputed from the results and unmatched lists, the D-194
 * cap, and declared size bounds on the unmatched lists. The
 * designApproval shape (shared PS-14 validator), createdAt
 * sanity bounds, unmatched uniqueness/overlap and stored
 * ordering (P-07 M2). Poison is a named problem, never a
 * throw. The sync converter runs it in both directions;
 * migration 0008
 * carries the matching structural CHECKs. Pure: no Dexie.
 */
import { isCrsId } from "./crs-types";
import { validateApprovalMark } from "./review-state";
import { HEIGHT_KINDS } from "./types";
import {
  STAKEOUT_DELTA_H_UNAVAILABLE_REASONS,
  STAKEOUT_MAX_DATASET_VERSION,
  STAKEOUT_MAX_MATCHED_POINTS,
  STAKEOUT_MAX_UNMATCHED_CODES,
  STAKEOUT_POINT_VERDICTS,
  STAKEOUT_RUN_VERDICTS,
  STAKEOUT_TOLERANCE_MAX_M,
  isSaneStakeoutTimestamp,
  type StakeoutRun,
} from "./stakeout-types";

export { STAKEOUT_MAX_UNMATCHED_CODES };
/** Stored code bound: D-07 codes are 1–64 trimmed; the raw
 *  recorded spelling may carry padding, so the guard is loose. */
export const STAKEOUT_CODE_MAX_LENGTH = 256;

function isNonNegativeInteger(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isInteger(value) && value >= 0
  );
}

function validCode(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    [...value].length <= STAKEOUT_CODE_MAX_LENGTH
  );
}

/**
 * Validate a run's internal consistency. Returns the list of
 * violations (empty = consistent). `run` is typed, but every
 * field is re-checked at runtime: cloud rows and poisoned
 * local rows do not honour TypeScript.
 */
export function validateStakeoutRunShape(run: StakeoutRun): string[] {
  const errors: string[] = [];
  const bad = (detail: string) => errors.push(detail);
  if (run === null || typeof run !== "object" || Array.isArray(run)) {
    return ["stakeout run must be an object"];
  }

  for (const field of [
    "id",
    "projectId",
    "datasetId",
    "designDatasetId",
    "crs",
    "createdBy",
  ] as const) {
    const value: unknown = run[field];
    if (
      typeof value !== "string" ||
      value.length === 0 ||
      [...value].length > STAKEOUT_CODE_MAX_LENGTH ||
      /[\s\u0000-\u001f\u007f]/.test(value)
    ) {
      bad(
        `${field} must be a non-empty id without whitespace/control characters (P-07 m1)`,
      );
    }
  }
  // P-07 m1: a CRS outside the declared catalog is absurd
  // locally (datasets only ever declare catalog ids, D-106);
  // the 0008 trigger additionally binds it to both datasets.
  if (typeof run.crs === "string" && !isCrsId(run.crs)) {
    bad(`crs "${run.crs}" is not a declared catalog CRS id`);
  }
  if (run.datasetId === run.designDatasetId) {
    bad("design and as-built datasets must differ");
  }
  for (const field of ["datasetVersion", "designDatasetVersion"] as const) {
    const value: unknown = run[field];
    if (
      !isNonNegativeInteger(value) ||
      value < 1 ||
      value > STAKEOUT_MAX_DATASET_VERSION
    ) {
      bad(
        `${field} must be an integer between 1 and ${STAKEOUT_MAX_DATASET_VERSION}`,
      );
    }
  }
  // P-07 M2: createdAt sanity (same bounds the converter and
  // 0008 enforce) — a poisoned local row must not crash or
  // silently pass QA/export/report/panel readers.
  if (!isSaneStakeoutTimestamp(run.createdAt, Date.now())) {
    bad(
      "createdAt is outside the declared timestamp sanity bounds (before 2020, or future beyond the 48h clock-skew allowance)",
    );
  }
  // P-07 M2: designApproval shape — null/malformed crashed
  // QA, export, report and panel readers. The shared PS-14
  // validator judges shape + version binding; cross-validation
  // against the decision records happens on pull (m1).
  if (isNonNegativeInteger(run.designDatasetVersion)) {
    const mark = validateApprovalMark(
      run.designApproval,
      run.designDatasetVersion,
    );
    if (!mark.ok) bad(`designApproval invalid: ${mark.problem}`);
  } else if (
    run.designApproval === null ||
    typeof run.designApproval !== "object"
  ) {
    bad("designApproval invalid: approval must be an object");
  }
  const tolerances = run.tolerances;
  if (
    tolerances === null ||
    typeof tolerances !== "object" ||
    ![tolerances.horizontalM, tolerances.verticalM].every(
      (value) =>
        typeof value === "number" &&
        Number.isFinite(value) &&
        value > 0 &&
        value <= STAKEOUT_TOLERANCE_MAX_M,
    )
  ) {
    bad(
      `tolerances must be finite, above 0 and at most ${STAKEOUT_TOLERANCE_MAX_M} m`,
    );
    return errors;
  }
  if (!Array.isArray(run.results)) {
    bad("results must be an array");
    return errors;
  }
  if (run.results.length > STAKEOUT_MAX_MATCHED_POINTS) {
    bad(
      `results carries ${run.results.length} rows, above the ${STAKEOUT_MAX_MATCHED_POINTS} cap (D-194)`,
    );
  }
  for (const field of [
    "unmatchedDesignCodes",
    "unmatchedAsBuiltCodes",
  ] as const) {
    const list: unknown = run[field];
    if (!Array.isArray(list)) {
      bad(`${field} must be an array`);
    } else if (list.length > STAKEOUT_MAX_UNMATCHED_CODES) {
      bad(
        `${field} carries ${list.length} codes, above the declared ${STAKEOUT_MAX_UNMATCHED_CODES} bound`,
      );
    } else if (!list.every(validCode)) {
      bad(`${field} carries an invalid code`);
    }
  }
  if (errors.length > 0) return errors;

  // P-07 M2: unmatched lists are sets of normalized codes —
  // no duplicates inside a list, no overlap between the two
  // lists (a code cannot be unmatched on both sides), in the
  // stored sorted order (normalized, then raw codepoint).
  const unmatchedKeys: Record<string, Set<string>> = {};
  for (const field of [
    "unmatchedDesignCodes",
    "unmatchedAsBuiltCodes",
  ] as const) {
    const seen = new Set<string>();
    let previous: string | null = null;
    for (const code of run[field]) {
      const key = code.trim().toLowerCase();
      if (seen.has(key)) {
        bad(`${field} duplicates unmatched code "${key}"`);
      }
      seen.add(key);
      const orderKey = `${key}\u0000${code}`;
      if (previous !== null && orderKey < previous) {
        bad(`${field} is not in stored sorted order`);
      }
      previous = orderKey;
    }
    unmatchedKeys[field] = seen;
  }
  for (const key of unmatchedKeys["unmatchedDesignCodes"] ?? []) {
    if (unmatchedKeys["unmatchedAsBuiltCodes"]?.has(key)) {
      bad(
        `code "${key}" is unmatched on both sides — a matched code cannot be unmatched`,
      );
    }
  }

  let within = 0;
  let horizontalOnly = 0;
  let maxHorizontal: number | null = null;
  let maxAbsDeltaH: number | null = null;
  const seenCodes = new Set<string>();
  let previousResult: {
    horizontalM: number;
    key: string;
    code: string;
  } | null = null;
  run.results.forEach((result, index) => {
    const at = `results[${index}]`;
    if (
      result === null ||
      typeof result !== "object" ||
      Array.isArray(result)
    ) {
      bad(`${at} must be an object`);
      return;
    }
    if (!validCode(result.code) || !validCode(result.asBuiltCode)) {
      bad(`${at} carries an invalid code`);
      return;
    }
    const key = result.code.trim().toLowerCase();
    if (seenCodes.has(key)) bad(`${at} duplicates matched code "${key}"`);
    seenCodes.add(key);
    // P-07 M2: matched ∩ unmatched must be empty, both sides.
    if (
      unmatchedKeys["unmatchedDesignCodes"]?.has(key) ||
      unmatchedKeys["unmatchedAsBuiltCodes"]?.has(key)
    ) {
      bad(`${at} code "${key}" is both matched and unmatched`);
    }
    // Stored order invariant (D-185 snapshot): horizontal
    // deviation descending, then normalized code, then raw.
    if (Number.isFinite(result.horizontalM)) {
      if (
        previousResult !== null &&
        (result.horizontalM > previousResult.horizontalM ||
          (result.horizontalM === previousResult.horizontalM &&
            (key < previousResult.key ||
              (key === previousResult.key &&
                result.code < previousResult.code))))
      ) {
        bad(`${at} breaks the stored results order (largest deviation first)`);
      }
      previousResult = {
        horizontalM: result.horizontalM,
        key,
        code: result.code,
      };
    }
    if (
      result.asBuiltCode.trim().toLowerCase() !== key
    ) {
      bad(`${at} design/as-built codes do not match after normalization`);
    }
    for (const field of ["deltaE", "deltaN", "horizontalM"] as const) {
      if (!Number.isFinite(result[field])) {
        bad(`${at}.${field} must be finite`);
        return;
      }
    }
    const expectedHorizontal = Math.hypot(result.deltaE, result.deltaN);
    if (
      Math.abs(result.horizontalM - expectedHorizontal) >
      1e-9 * Math.max(1, expectedHorizontal)
    ) {
      bad(`${at}.horizontalM disagrees with hypot(deltaE, deltaN)`);
    }
    const hasDeltaH = result.deltaH !== null;
    if (hasDeltaH && !Number.isFinite(result.deltaH)) {
      bad(`${at}.deltaH must be finite or null`);
    }
    if (
      hasDeltaH !== (result.deltaHUnavailableReason === null) ||
      hasDeltaH !== (result.heightKind !== null) ||
      result.horizontalOnly !== !hasDeltaH
    ) {
      bad(
        `${at} deltaH / reason / heightKind / horizontalOnly pairing is inconsistent (D-182)`,
      );
    }
    if (
      result.deltaHUnavailableReason !== null &&
      !STAKEOUT_DELTA_H_UNAVAILABLE_REASONS.includes(
        result.deltaHUnavailableReason,
      )
    ) {
      bad(`${at} carries an unknown deltaH unavailable reason`);
    }
    if (
      result.heightKind !== null &&
      !HEIGHT_KINDS.includes(result.heightKind)
    ) {
      bad(`${at} carries an unknown heightKind`);
    }
    if (!STAKEOUT_POINT_VERDICTS.includes(result.verdict)) {
      bad(`${at} carries an unknown verdict`);
      return;
    }
    const expectedWithin =
      result.horizontalM <= tolerances.horizontalM &&
      (result.deltaH === null ||
        Math.abs(result.deltaH) <= tolerances.verticalM);
    if ((result.verdict === "within") !== expectedWithin) {
      bad(`${at} verdict disagrees with the stored tolerances (D-183)`);
    }
    if (result.verdict === "within") within += 1;
    if (result.horizontalOnly) horizontalOnly += 1;
    if (maxHorizontal === null || result.horizontalM > maxHorizontal) {
      maxHorizontal = result.horizontalM;
    }
    if (
      result.deltaH !== null &&
      (maxAbsDeltaH === null || Math.abs(result.deltaH) > maxAbsDeltaH)
    ) {
      maxAbsDeltaH = Math.abs(result.deltaH);
    }
  });

  const summary = run.summary;
  if (summary === null || typeof summary !== "object") {
    bad("summary must be an object");
    return errors;
  }
  const matched = run.results.length;
  const expected: Record<string, number | null> = {
    designActiveCount: matched + run.unmatchedDesignCodes.length,
    asBuiltActiveCount: matched + run.unmatchedAsBuiltCodes.length,
    matchedCount: matched,
    unmatchedDesignCount: run.unmatchedDesignCodes.length,
    unmatchedAsBuiltCount: run.unmatchedAsBuiltCodes.length,
    withinCount: within,
    outsideCount: matched - within,
    horizontalOnlyCount: horizontalOnly,
    maxHorizontalM: maxHorizontal,
    maxAbsDeltaH,
  };
  for (const [field, value] of Object.entries(expected)) {
    const actual: unknown = summary[field as keyof typeof summary];
    const equal =
      value === null || actual === null
        ? value === actual
        : typeof actual === "number" &&
          Math.abs(actual - value) <= 1e-9 * Math.max(1, Math.abs(value));
    if (!equal) {
      bad(`summary.${field} is ${String(actual)}, expected ${String(value)}`);
    }
  }
  for (const field of [
    "archivedDesignCount",
    "archivedAsBuiltCount",
  ] as const) {
    if (!isNonNegativeInteger(summary[field])) {
      bad(`summary.${field} must be a non-negative integer`);
    }
  }
  if (!STAKEOUT_RUN_VERDICTS.includes(summary.verdict)) {
    bad("summary.verdict is unknown");
  } else {
    const expectedVerdict =
      matched === 0
        ? "no-matches"
        : matched - within > 0
          ? "outside"
          : "within";
    if (summary.verdict !== expectedVerdict) {
      bad(
        `summary.verdict is ${summary.verdict}, expected ${expectedVerdict}`,
      );
    }
  }
  return errors;
}
