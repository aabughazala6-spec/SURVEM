/**
 * CRS store slice — SURVEM-PS-09 P-05 (§6.4).
 *
 * Orchestrates the P-04 readout data layer for the active
 * dataset + shared selected point. Async actions capture their
 * (project, dataset, point, target) context and re-check it
 * after the await (PS-06 P-07 m6 lesson): a switch mid-flight
 * never refills a stale readout into the new context. Every
 * failure shows a named message and exits the working state.
 * Readout writes nothing (D-94) — this slice only displays.
 */
import type { StoreApi } from "zustand";
import {
  convertDatasetPoint,
  convertManualCoordinate,
} from "./crs-data";
import {
  initialCrsData,
  type CrsState,
} from "./crs-state";
import type { CrsCoordinate } from "./crs-types";
import type { SurvemDb } from "./db";
import type { SurvemState } from "./store";

export {
  initialCrsData,
  type CrsState,
} from "./crs-state";

export function createCrsState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): CrsState {
  return {
    ...initialCrsData(),

    setCrsTarget: (target) => {
      set({ crsTarget: target, crsReadout: null, crsManualResult: null, crsError: null });
    },

    convertSelectedPointAction: async () => {
      const {
        activeProjectId,
        activeDatasetId,
        selectedPointId,
        crsTarget,
        actingUserId,
      } = get();
      if (activeProjectId === null || activeDatasetId === null) {
        set({ crsError: "no active dataset — select a dataset first" });
        return;
      }
      if (selectedPointId === null) {
        set({
          crsError:
            "select a point in the table or map first, then convert it",
          crsReadout: null,
        });
        return;
      }
      const datasetVersionAtStart = get().datasets.find(
        (entry) => entry.id === activeDatasetId,
      )?.version;
      set({ crsWorking: true, crsError: null });
      const result = await convertDatasetPoint(
        activeProjectId,
        activeDatasetId,
        selectedPointId,
        crsTarget,
        dbInstance,
        actingUserId,
      );
      // Stale-context guard (m6): the context that asked must
      // still be the context on screen.
      const current = get();
      if (
        current.activeProjectId !== activeProjectId ||
        current.activeDatasetId !== activeDatasetId ||
        current.selectedPointId !== selectedPointId ||
        current.crsTarget !== crsTarget
      ) {
        set({ crsWorking: false });
        return;
      }
      if (!result.ok) {
        set({
          crsWorking: false,
          crsReadout: null,
          crsError: result.errors.join("; "),
        });
        return;
      }
      // Data moved during the conversion (P-08 m1): the
      // dataset version on screen changed while converting
      // and is newer than the snapshot converted — refuse to
      // install it as current. (A merely stale dataset list
      // older than the readout is not staleness.)
      const datasetNow = current.datasets.find(
        (entry) => entry.id === activeDatasetId,
      );
      if (
        datasetNow !== undefined &&
        datasetVersionAtStart !== undefined &&
        datasetNow.version !== datasetVersionAtStart &&
        result.value.context.datasetVersion !== undefined &&
        datasetNow.version > result.value.context.datasetVersion
      ) {
        set({
          crsWorking: false,
          crsReadout: null,
          crsError:
            "the dataset changed during conversion — convert again for current values",
        });
        return;
      }
      set({ crsWorking: false, crsReadout: result.value, crsError: null });
    },

    setCrsManualSource: (source) => {
      set({ crsManualSource: source, crsManualResult: null, crsError: null });
    },

    setCrsManualAxis: (axis, value) => {
      set(
        axis === "first"
          ? { crsManualFirst: value, crsManualResult: null }
          : { crsManualSecond: value, crsManualResult: null },
      );
    },

    convertManualAction: () => {
      const { crsManualSource, crsManualFirst, crsManualSecond, crsTarget } =
        get();
      const first = Number(crsManualFirst.trim());
      const second = Number(crsManualSecond.trim());
      if (
        crsManualFirst.trim().length === 0 ||
        crsManualSecond.trim().length === 0 ||
        !Number.isFinite(first) ||
        !Number.isFinite(second)
      ) {
        set({
          crsManualResult: null,
          crsError: "manual coordinate axes must both be numbers",
        });
        return;
      }
      const coordinate: CrsCoordinate =
        crsManualSource === "EPSG:4326"
          ? { kind: "geographic", longitude: first, latitude: second }
          : { kind: "projected", easting: first, northing: second };
      const result = convertManualCoordinate(
        coordinate,
        crsManualSource,
        crsTarget,
      );
      if (!result.ok) {
        set({ crsManualResult: null, crsError: result.errors.join("; ") });
        return;
      }
      set({ crsManualResult: result.value, crsError: null });
    },

    clearCrs: () => {
      set({ ...initialCrsData() });
    },
  };
}
