/**
 * Shared setup for the PS-12 P-03 leveling application-layer tests.
 * Points: BM1 (100.000 orthometric), TP1, A2, BM2 (101.000
 * orthometric) — A1 deliberately has NO point (declared
 * not-applied at apply, D-143). The definition is the P-02 hand
 * case: misclosure +0.008, equal distribution.
 */
import "fake-indexeddb/auto";

import type { SurvemDb } from "../db";
import {
  computeLeveling,
  saveLevelingRun,
  type LevelingDefinition,
} from "../leveling-runs";
import type { LevelingRun } from "../leveling-types";
import { makePoint } from "./db-helpers";
import { ADMIN_ID, seedCrsProject } from "./permissions-helpers";

export async function seedLeveling(db: SurvemDb) {
  const { project, dataset } = await seedCrsProject(db);
  const p = (
    code: string,
    easting: number,
    elevation: number,
  ) =>
    makePoint(
      db,
      project.id,
      dataset.id,
      code,
      { easting, elevation, heightKind: "orthometric" },
      ADMIN_ID,
    );
  await p("BM1", 500_000, 100);
  await p("TP1", 500_100, 101);
  await p("A2", 500_150, 100);
  await p("BM2", 500_200, 101);
  return { project, dataset };
}

export function linkDefinition(
  overrides: Partial<LevelingDefinition> = {},
): LevelingDefinition {
  return {
    type: "link",
    start: { code: "BM1" },
    closing: { code: "BM2" },
    setups: [
      {
        fromCode: "BM1",
        toCode: "TP1",
        backsightM: 1.5,
        foresightM: 0.5,
        intermediates: [{ code: "A1", readingM: 1 }],
      },
      {
        fromCode: "TP1",
        toCode: "BM2",
        backsightM: 1.2,
        foresightM: 1.192,
        intermediates: [{ code: "A2", readingM: 2.2 }],
      },
    ],
    ...overrides,
  };
}

export async function savedLinkRun(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
  name = "LV-01",
  actor = ADMIN_ID,
): Promise<LevelingRun> {
  const computed = await computeLeveling(
    projectId,
    datasetId,
    linkDefinition(),
    db,
    actor,
  );
  if (!computed.ok) {
    throw new Error(`setup failed: ${computed.errors.join("; ")}`);
  }
  const saved = await saveLevelingRun(
    projectId,
    datasetId,
    { run: computed.value, name },
    db,
    actor,
  );
  if (!saved.ok) {
    throw new Error(`setup failed: ${saved.errors.join("; ")}`);
  }
  return saved.value;
}
/** A fabricated stored leveling run (closure-check fixture). */
export function fabricatedLevelingRun(
  datasetId: string,
  overrides: Partial<LevelingRun> = {},
): LevelingRun {
  const station = (code: string, elevationM: number) => ({
    code,
    elevationM,
    isTurningPoint: true,
  });
  return {
    id: crypto.randomUUID(),
    datasetId,
    name: "LV-FAB",
    type: "link",
    startCode: "BM1",
    startElevationM: 100,
    closingCode: "BM2",
    closingElevationM: 101,
    heightKind: "orthometric",
    setups: [
      {
        fromCode: "BM1",
        toCode: "TP1",
        backsightM: 1.5,
        foresightM: 0.5,
        intermediates: [],
      },
      {
        fromCode: "TP1",
        toCode: "BM2",
        backsightM: 1.2,
        foresightM: 1.192,
        intermediates: [],
      },
    ],
    misclosureM: 0.008,
    totalDistanceM: null,
    distributionMethod: "equal",
    toleranceM: 0.006 * Math.sqrt(2),
    exceedsTolerance: false,
    corrections: [
      { code: "BM1", correctionM: 0, isTurningPoint: true },
      { code: "TP1", correctionM: -0.004, isTurningPoint: true },
      { code: "BM2", correctionM: -0.008, isTurningPoint: true },
    ],
    adjustedElevations: [
      station("BM1", 100),
      station("TP1", 100.996),
      station("BM2", 101),
    ],
    unadjustedElevations: [
      station("BM1", 100),
      station("TP1", 101),
      station("BM2", 101.008),
    ],
    warnings: [],
    status: "computed",
    createdBy: ADMIN_ID,
    createdAt: 1000,
    updatedAt: 1000,
    datasetVersion: 1,
    crs: "EPSG:22992",
    units: { distance: "metres" },
    computedAt: 1000,
    ...overrides,
  };
}

