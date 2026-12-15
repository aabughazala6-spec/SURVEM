/**
 * Stakeout run converters — SURVEM-PS-15 P-03 (D-185/D-186,
 * migration 0008).
 *
 * The ReviewRecord pattern (camelCase<->snake_case,
 * epoch-ms<->timestamptz, closed enums refused by name) PLUS
 * full internal-consistency validation in both directions
 * (lib/stakeout-validate.ts): results, ΔH pairing, verdicts
 * against the stored tolerances, summary recomputed from the
 * results, the D-194 cap, and the design approval mark shape
 * against the design dataset version (D-184, shared PS-14
 * validator). A poisoned cloud row is refused by name here
 * and never reaches the panel; a poisoned local row is
 * refused before it can push. Migration 0008 carries matching
 * CHECKs and a trigger for the rules that need other rows
 * (both datasets exist in one project with the right types,
 * versions not from the future, design approval proof).
 */
import { validateApprovalMark } from "./review-state";
import {
  isSaneStakeoutTimestamp,
  type StakeoutRun,
} from "./stakeout-types";
import { validateStakeoutRunShape } from "./stakeout-validate";
import {
  asCloudRow,
  cloneJson,
  epochToIso,
  isoToEpoch,
  reqString,
  type CloudRow,
} from "./sync-convert-shared";
import { SyncError } from "./sync-types";

function fail(
  direction: "local" | "cloud",
  recordId: string | undefined,
  problem: string,
): never {
  throw new SyncError(
    direction === "local" ? "invalid-local-record" : "invalid-cloud-record",
    `stakeoutRuns record${recordId !== undefined ? ` ${recordId}` : ""} cannot sync: ${problem}`,
    {
      entity: "stakeoutRuns",
      ...(recordId !== undefined ? { recordId } : {}),
    },
  );
}

function saneTimestamp(
  direction: "local" | "cloud",
  id: string,
  epochMs: number,
): number {
  if (!isSaneStakeoutTimestamp(epochMs, Date.now())) {
    fail(
      direction,
      id,
      "createdAt is outside the declared timestamp sanity bounds (before 2020, or future beyond the 48h clock-skew allowance) — refused by name, never derived from",
    );
  }
  return epochMs;
}

/** Whole-run validation shared by both directions. */
function validatedRun(
  direction: "local" | "cloud",
  run: StakeoutRun,
): StakeoutRun {
  const problems = validateStakeoutRunShape(run);
  if (problems.length > 0) {
    fail(direction, run.id, problems.join("; "));
  }
  const mark = validateApprovalMark(
    run.designApproval,
    run.designDatasetVersion,
  );
  if (!mark.ok) {
    fail(direction, run.id, `designApproval invalid: ${mark.problem}`);
  }
  saneTimestamp(direction, run.id, run.createdAt);
  return { ...run, designApproval: mark.mark };
}

export function stakeoutRunToCloud(record: StakeoutRun): CloudRow {
  const id = reqString("local", "stakeoutRuns", undefined, "id", record.id);
  const run = validatedRun("local", record);
  return {
    id,
    project_id: run.projectId,
    dataset_id: run.datasetId,
    dataset_version: run.datasetVersion,
    design_dataset_id: run.designDatasetId,
    design_dataset_version: run.designDatasetVersion,
    crs: run.crs,
    tolerances: cloneJson(
      "local", "stakeoutRuns", id, "tolerances", run.tolerances,
    ),
    design_approval: cloneJson(
      "local", "stakeoutRuns", id, "designApproval", run.designApproval,
    ),
    results: cloneJson("local", "stakeoutRuns", id, "results", run.results),
    unmatched_design_codes: cloneJson(
      "local", "stakeoutRuns", id, "unmatchedDesignCodes",
      run.unmatchedDesignCodes,
    ),
    unmatched_asbuilt_codes: cloneJson(
      "local", "stakeoutRuns", id, "unmatchedAsBuiltCodes",
      run.unmatchedAsBuiltCodes,
    ),
    summary: cloneJson("local", "stakeoutRuns", id, "summary", run.summary),
    created_by: run.createdBy,
    created_at: epochToIso("stakeoutRuns", id, "createdAt", run.createdAt),
  };
}

export function stakeoutRunFromCloud(value: unknown): StakeoutRun {
  const row = asCloudRow("stakeoutRuns", value);
  const id = reqString("cloud", "stakeoutRuns", undefined, "id", row.id);
  const run: StakeoutRun = {
    id,
    projectId: reqString(
      "cloud", "stakeoutRuns", id, "project_id", row.project_id,
    ),
    datasetId: reqString(
      "cloud", "stakeoutRuns", id, "dataset_id", row.dataset_id,
    ),
    datasetVersion: row.dataset_version as number,
    designDatasetId: reqString(
      "cloud", "stakeoutRuns", id, "design_dataset_id",
      row.design_dataset_id,
    ),
    designDatasetVersion: row.design_dataset_version as number,
    crs: reqString("cloud", "stakeoutRuns", id, "crs", row.crs),
    tolerances: cloneJson(
      "cloud", "stakeoutRuns", id, "tolerances",
      row.tolerances as StakeoutRun["tolerances"],
    ),
    designApproval: cloneJson(
      "cloud", "stakeoutRuns", id, "design_approval",
      row.design_approval as StakeoutRun["designApproval"],
    ),
    results: cloneJson(
      "cloud", "stakeoutRuns", id, "results",
      row.results as StakeoutRun["results"],
    ),
    unmatchedDesignCodes: cloneJson(
      "cloud", "stakeoutRuns", id, "unmatched_design_codes",
      row.unmatched_design_codes as string[],
    ),
    unmatchedAsBuiltCodes: cloneJson(
      "cloud", "stakeoutRuns", id, "unmatched_asbuilt_codes",
      row.unmatched_asbuilt_codes as string[],
    ),
    summary: cloneJson(
      "cloud", "stakeoutRuns", id, "summary",
      row.summary as StakeoutRun["summary"],
    ),
    createdBy: reqString(
      "cloud", "stakeoutRuns", id, "created_by", row.created_by,
    ),
    createdAt: isoToEpoch(
      "stakeoutRuns", id, "created_at", row.created_at,
    ),
  };
  return validatedRun("cloud", run);
}
