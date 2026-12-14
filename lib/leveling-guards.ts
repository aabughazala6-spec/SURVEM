/**
 * Leveling shared guards — SURVEM-PS-12 P-03 (§4.1, D-141).
 *
 * Split from `lib/leveling-runs.ts` by the 500-line rule, the
 * traverse-guards pattern. The application layer calls these;
 * the pure layer never sees them.
 *
 * The match is EXACT (spec §4.1, P-07 m6): the setup readings
 * are the observation's backsight/foresight values as
 * recorded, so any difference at all — 0.5 mm included — is a
 * different measurement, not rounding. (The earlier 1 mm
 * tolerance also let a NaN observation value pass, since
 * `Math.abs(x - NaN) > tolerance` is false; exact inequality
 * refuses NaN by construction.)
 */

import type { SurvemDb } from "./db";
import { normalizeStationCode } from "./leveling";
import type { LevelingSetup } from "./leveling-types";

/**
 * A setup linked to a `level` observation (D-141, §4.1): the
 * observation must exist, belong to this dataset, be a `level`
 * observation, be `active`, have been measured at this setup's
 * target station (`targetCode` ≡ the setup's `toCode` under
 * station identity), and its backsight/foresight values must
 * match the setup readings. A missing / foreign / wrong-method /
 * value-mismatched observation is `setup does not match its
 * observation`; archived and target failures are their own named
 * errors (the traverse D-39 pattern). One observation backing
 * two setups is rejected by the caller, which sees all setups.
 */
export async function matchSetupObservation(
  dbInstance: SurvemDb,
  datasetId: string,
  setup: LevelingSetup,
): Promise<{ ok: true } | { ok: false; errors: string[] }> {
  const mismatch = {
    ok: false as const,
    errors: ["setup does not match its observation"],
  };
  const observation = await dbInstance.observations.get(
    setup.observationId as string,
  );
  if (
    observation === undefined ||
    observation.datasetId !== datasetId ||
    observation.method !== "level"
  ) {
    return mismatch;
  }
  if (observation.status !== "active") {
    return { ok: false, errors: ["setup observation is archived"] };
  }
  if (
    normalizeStationCode(observation.targetCode) !==
    normalizeStationCode(setup.toCode)
  ) {
    return {
      ok: false,
      errors: [
        "setup observation target does not match the setup target station",
      ],
    };
  }
  const backsight = observation.values.backsight;
  const foresight = observation.values.foresight;
  if (typeof backsight !== "number" || typeof foresight !== "number") {
    return mismatch;
  }
  // Non-finite setup readings are the pure layer's
  // `invalid-input`, not a mismatch: skip the match and let the
  // pure validation speak (traverse pattern).
  if (
    !Number.isFinite(setup.backsightM) ||
    !Number.isFinite(setup.foresightM)
  ) {
    return { ok: true };
  }
  if (setup.backsightM !== backsight || setup.foresightM !== foresight) {
    return mismatch;
  }
  return { ok: true };
}
