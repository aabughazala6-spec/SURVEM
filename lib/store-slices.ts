/**
 * Feature-slice composition — extracted from `lib/store.ts` in
 * SURVEM-PS-07 P-04 by the 500-line rule (the store-base
 * pattern): `lib/store.ts` was at 496 lines and wiring the
 * export slice would cross the limit. Pure move — the initial
 * data spreads and the slice-factory spreads that
 * `createSurvemStore` and `reset` used inline now live here;
 * behavior is unchanged.
 */

import type { StoreApi } from "zustand";
import {
  createCogoState,
  initialCogoData,
} from "./cogo-store";
import { createCrsState, initialCrsData } from "./crs-store";
import type { SurvemDb } from "./db";
import {
  createExportState,
  initialExportData,
} from "./export-store";
import { createImportCrsState } from "./import-crs-store";
import { createImportFileState } from "./import-file-store";
import { createImportReportsState } from "./import-reports-store";
import {
  createImportState,
  initialImportData,
} from "./import-store";
import {
  createLevelingState,
  initialLevelingData,
} from "./leveling-store";
import { createMapState, initialMapData } from "./map-store";
import {
  createReviewState,
  initialReviewData,
} from "./review-store";
import {
  createReportState,
  initialReportData,
} from "./report-store";
import {
  createPointsState,
  initialPointsData,
} from "./points-store";
import {
  createQaState,
  initialQaData,
} from "./qa-store";
import type { SurvemState } from "./store";
import {
  createStakeoutState,
  initialStakeoutData,
} from "./stakeout-store";
import {
  createSurfaceState,
  initialSurfaceData,
} from "./surface-store";
import {
  createVolumeState,
  initialVolumeData,
} from "./volume-store";
import { createSyncState, initialSyncData } from "./sync-store";
import {
  createTraverseState,
  initialTraverseData,
} from "./traverse-store";

/** Initial data of every feature slice (store creation + reset). */
export function initialFeatureData() {
  return {
    ...initialPointsData(),
    ...initialImportData(),
    ...initialCogoData(),
    ...initialTraverseData(),
    ...initialLevelingData(),
    ...initialQaData(),
    ...initialExportData(),
    ...initialReportData(),
    ...initialReviewData(),
    ...initialStakeoutData(),
    ...initialSurfaceData(),
    ...initialVolumeData(),
    ...initialMapData(),
    ...initialCrsData(),
    ...initialSyncData(),
  };
}

/** Every feature slice's actions, bound to the shared set/get. */
export function createFeatureSlices(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
) {
  return {
    ...createPointsState(dbInstance, set, get),
    ...createImportState(dbInstance, set, get),
    ...createImportCrsState(dbInstance, set, get),
    ...createImportFileState(set, get),
    ...createImportReportsState(dbInstance, set, get),
    ...createCogoState(dbInstance, set, get),
    ...createTraverseState(dbInstance, set, get),
    ...createLevelingState(dbInstance, set, get),
    ...createQaState(dbInstance, set, get),
    ...createExportState(dbInstance, set, get),
    ...createReportState(dbInstance, set, get),
    ...createReviewState(dbInstance, set, get),
    ...createStakeoutState(dbInstance, set, get),
    ...createSurfaceState(dbInstance, set, get),
    ...createVolumeState(dbInstance, set, get),
    ...createMapState(dbInstance, set, get),
    ...createCrsState(dbInstance, set, get),
    ...createSyncState(dbInstance, set, get),
  };
}
