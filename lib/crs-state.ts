/**
 * CRS panel store state — SURVEM-PS-09 P-05 (§6.4).
 *
 * Transient session state only (D-94): target choice, the last
 * readout with its context, manual-conversion inputs/result,
 * working/error. Nothing is persisted; dataset/project switch
 * clears it (`clearCrs`), and changing the target or the
 * selected point clears the shown readout so a stale result is
 * never displayed as current (§6.4). There is deliberately no
 * parameter editor, no validation-promotion button, and no
 * block override anywhere in this state — parameters and
 * validation status are code/document facts (§6.4).
 */
import type {
  ConvertedManualReadout,
  ConvertedPointReadout,
} from "./crs-data";
import type { CrsId } from "./crs-types";

export interface CrsStateData {
  /** Chosen readout target CRS. */
  crsTarget: CrsId;
  /** Last selected-point readout, or null. */
  crsReadout: ConvertedPointReadout | null;
  /** Manual conversion source CRS choice. */
  crsManualSource: CrsId;
  /** Manual first axis as typed (longitude or easting). */
  crsManualFirst: string;
  /** Manual second axis as typed (latitude or northing). */
  crsManualSecond: string;
  /** Last manual conversion result, or null. */
  crsManualResult: ConvertedManualReadout | null;
  /** True while a readout conversion is in flight. */
  crsWorking: boolean;
  /** Last CRS failure (named data-layer error), or null. */
  crsError: string | null;
}

export interface CrsStateActions {
  /** Choose the readout target (clears the shown readout). */
  setCrsTarget: (target: CrsId) => void;
  /** Convert the shared selected point to the target CRS. */
  convertSelectedPointAction: () => Promise<void>;
  /** Choose the manual source CRS (clears the manual result). */
  setCrsManualSource: (source: CrsId) => void;
  /** Edit a manual axis input (clears the manual result). */
  setCrsManualAxis: (axis: "first" | "second", value: string) => void;
  /** Convert the manual coordinate to the target CRS. */
  convertManualAction: () => void;
  /** Clear all transient CRS state (dataset/project switch). */
  clearCrs: () => void;
}

export type CrsState = CrsStateData & CrsStateActions;

export function initialCrsData(): CrsStateData {
  return {
    crsTarget: "EPSG:4326",
    crsReadout: null,
    crsManualSource: "EPSG:4326",
    crsManualFirst: "",
    crsManualSecond: "",
    crsManualResult: null,
    crsWorking: false,
    crsError: null,
  };
}
