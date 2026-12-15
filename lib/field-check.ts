/**
 * Light field stakeout check — SURVEM-PS-18 D-237.
 *
 * PURE deterministic deviation: as-built minus design, PS-15
 * D-182/D-183 semantics exactly (horizontal distance, ΔH only
 * when both heights exist with the same kind, verdict within
 * iff horizontal ≤ tolerance AND (ΔH unavailable OR |ΔH| ≤
 * vertical tolerance); horizontal-only is marked, never a
 * silent pass on height). This is a check after capture, not
 * live guidance and not a StakeoutRun (D-237 non-goals).
 */
import type { FieldCheckPointSnapshot } from "./field-types";
import type {
  StakeoutDeltaHUnavailableReason,
  StakeoutPointVerdict,
  StakeoutTolerances,
} from "./stakeout-types";
import type { HeightKind } from "./types";

export interface FieldDeviation {
  deltaE: number;
  deltaN: number;
  horizontalM: number;
  deltaH: number | null;
  deltaHUnavailableReason: StakeoutDeltaHUnavailableReason | null;
  heightKind: HeightKind | null;
  verdict: StakeoutPointVerdict;
  horizontalOnly: boolean;
}

export function computeFieldDeviation(
  design: Pick<FieldCheckPointSnapshot, "easting" | "northing" | "elevation" | "heightKind">,
  asBuilt: Pick<FieldCheckPointSnapshot, "easting" | "northing" | "elevation" | "heightKind">,
  tolerances: StakeoutTolerances,
): FieldDeviation {
  const deltaE = asBuilt.easting - design.easting;
  const deltaN = asBuilt.northing - design.northing;
  const horizontalM = Math.hypot(deltaE, deltaN);
  let deltaH: number | null = null;
  let reason: StakeoutDeltaHUnavailableReason | null = null;
  let heightKind: HeightKind | null = null;
  if (design.elevation === null && asBuilt.elevation === null) {
    reason = "both-heights-missing";
  } else if (design.elevation === null) {
    reason = "design-height-missing";
  } else if (asBuilt.elevation === null) {
    reason = "asbuilt-height-missing";
  } else if (design.heightKind !== asBuilt.heightKind) {
    reason = "height-kind-mismatch";
  } else {
    deltaH = asBuilt.elevation - design.elevation;
    heightKind = design.heightKind;
  }
  const horizontalOnly = deltaH === null;
  const within =
    horizontalM <= tolerances.horizontalM &&
    (deltaH === null || Math.abs(deltaH) <= tolerances.verticalM);
  return {
    deltaE,
    deltaN,
    horizontalM,
    deltaH,
    deltaHUnavailableReason: reason,
    heightKind,
    verdict: within ? "within" : "outside",
    horizontalOnly,
  };
}
