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
