/**
 * PS-12 P-07 review fix round — regression tests.
 *
 * M1 fabricated computed run refused at save; M2 sync
 * converter recompute-and-compare both directions + shape
 * rules; M3 overflow/bounds; m1 typed-benchmark kind
 * agreement (also in leveling-runs.test.ts); m2 QA corrupt
 * runs; m3 export representability; m4 station/code caps;
 * m5 apply-range warning; m6 exact observation match.
 * (m2 QA, m3 export, m7 store, m8 i18n, m9 conflict copy:
 * leveling-p07-store.)
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { computeLevelingRun } from "../leveling";
import {
  computeLeveling,
  saveLevelingRun,
  type ComputedLevelingRun,
} from "../leveling-runs";
import {
  LevelingError,
  MAX_LEVELING_STATIONS,
  type LevelingComputeInput,
  type LevelingRun,
} from "../leveling-types";
import { validateComputedLevelingRun } from "../leveling-validate";
import {
  levelingRunFromCloud,
  levelingRunToCloud,
} from "../sync-convert-leveling";
import { createTestDb, destroyTestDb, makeObservation } from "./db-helpers";
import {
  linkDefinition,
  savedLinkRun,
  seedLeveling,
} from "./leveling-runs-helpers";
import { ADMIN_ID } from "./permissions-helpers";

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

function pureInput(
  overrides: Partial<LevelingComputeInput> = {},
): LevelingComputeInput {
  return {
    type: "link",
    startCode: "BM1",
    startElevationM: 100,
    closingCode: "BM2",
    closingElevationM: 101,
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
    ...overrides,
  };
}

async function computedRun(
  projectId: string,
  datasetId: string,
): Promise<ComputedLevelingRun> {
  const result = await computeLeveling(
    projectId,
    datasetId,
    linkDefinition(),
    db,
    ADMIN_ID,
  );
  if (!result.ok) throw new Error(result.errors.join("; "));
  return result.value;
}

describe("M1: saveLevelingRun does not trust the computed object", () => {
  it("refuses a fabricated adjusted elevation by name, writes nothing", async () => {
    const { project, dataset } = await seedLeveling(db);
    const run = await computedRun(project.id, dataset.id);
    const fabricated: ComputedLevelingRun = {
      ...run,
      adjustedElevations: run.adjustedElevations.map((station) =>
        station.code === "TP1"
          ? { ...station, elevationM: station.elevationM + 5 }
          : station,
      ),
    };
    const saved = await saveLevelingRun(
      project.id,
      dataset.id,
      { run: fabricated, name: "LV-FAB" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(false);
    if (!saved.ok) {
      expect(saved.errors).toEqual([
        "leveling run results do not match recomputation from its setups and benchmarks",
      ]);
    }
    expect(await db.levelingRuns.count()).toBe(0);
  });

  it("refuses stripped/invented warnings and a future datasetVersion", async () => {
    const { project, dataset } = await seedLeveling(db);
    const run = await computedRun(project.id, dataset.id);
    const stripped = await saveLevelingRun(
      project.id,
      dataset.id,
      { run: { ...run, heightKind: "unknown" }, name: "LV-W1" },
      db,
      ADMIN_ID,
    );
    expect(stripped.ok).toBe(false);
    if (!stripped.ok) {
      expect(stripped.errors[0]).toContain("warnings do not match");
    }
    const invented = await saveLevelingRun(
      project.id,
      dataset.id,
      { run: { ...run, warnings: ["all good"] }, name: "LV-W2" },
      db,
      ADMIN_ID,
    );
    expect(invented.ok).toBe(false);
    const future = await saveLevelingRun(
      project.id,
      dataset.id,
      { run: { ...run, datasetVersion: run.datasetVersion + 10 }, name: "LV-W3" },
      db,
      ADMIN_ID,
    );
    expect(future.ok).toBe(false);
    if (!future.ok) {
      expect(future.errors).toEqual([
        "leveling run datasetVersion is ahead of the dataset version",
      ]);
    }
    const fractional = await saveLevelingRun(
      project.id,
      dataset.id,
      { run: { ...run, datasetVersion: 1.5 }, name: "LV-W4" },
      db,
      ADMIN_ID,
    );
    expect(fractional.ok).toBe(false);
    expect(await db.levelingRuns.count()).toBe(0);
    // The honest run still saves.
    const honest = await saveLevelingRun(
      project.id,
      dataset.id,
      { run, name: "LV-OK" },
      db,
      ADMIN_ID,
    );
    expect(honest.ok).toBe(true);
  });

  it("validator: transport precision passes, fabrication refuses (live P-08)", async () => {
    const { project, dataset } = await seedLeveling(db);
    const run = await computedRun(project.id, dataset.id);
    expect(validateComputedLevelingRun(run)).toEqual([]);
    // Postgres 15-significant-digit double output differs by
    // nanometres on the cloud round-trip — that must pass.
    const truncated = {
      ...run,
      misclosureM: Number(run.misclosureM.toPrecision(15)),
      toleranceM: Number(run.toleranceM.toPrecision(15)),
    };
    expect(validateComputedLevelingRun(truncated)).toEqual([]);
    // A fabricated 0.5 mm shift is far above transport noise.
    const nudged = {
      ...run,
      misclosureM: run.misclosureM + 0.0005,
    };
    expect(validateComputedLevelingRun(nudged)).toHaveLength(1);
  });
});

describe("M2: sync converter recomputes in both directions", () => {
  it("refuses inconsistent runs leaving and entering", async () => {
    const { project, dataset } = await seedLeveling(db);
    const run = await savedLinkRun(db, project.id, dataset.id);
    const cloud = levelingRunToCloud(run);

    // Fabricated elevation, both directions.
    const badLocal: LevelingRun = {
      ...run,
      adjustedElevations: run.adjustedElevations.map((s, i) =>
        i === 2 ? { ...s, elevationM: s.elevationM + 1 } : s,
      ),
    };
    expect(() => levelingRunToCloud(badLocal)).toThrow(
      /do not match recomputation/,
    );
    const badCloud = structuredClone(cloud);
    (badCloud.adjusted_elevations as { elevationM: number }[])[2].elevationM += 1;
    expect(() => levelingRunFromCloud(badCloud)).toThrow(
      /do not match recomputation/,
    );

    // Distribution method disagreeing with totalDistanceM.
    expect(() =>
      levelingRunToCloud({ ...run, distributionMethod: "distance" }),
    ).toThrow(/do not match recomputation/);
    expect(() =>
      levelingRunFromCloud({ ...cloud, total_distance_m: 400 }),
    ).toThrow(/do not match recomputation/);

    // Misclosure/tolerance/exceeds disagreement.
    expect(() =>
      levelingRunFromCloud({ ...cloud, exceeds_tolerance: true }),
    ).toThrow(/do not match recomputation/);
    expect(() =>
      levelingRunToCloud({ ...run, toleranceM: run.toleranceM * 2 }),
    ).toThrow(/do not match recomputation/);

    // Unchained setups / duplicate stations / closed tie broken.
    const unchained = structuredClone(cloud);
    (unchained.setups as { fromCode: string }[])[1].fromCode = "ELSEWHERE";
    expect(() => levelingRunFromCloud(unchained)).toThrow(/not chained/);
    expect(() =>
      levelingRunFromCloud({ ...cloud, type: "closed" }),
    ).toThrow(/closing station must be the start/);

    // Station list length disagreement.
    const short = structuredClone(cloud);
    (short.corrections as unknown[]).pop();
    expect(() => levelingRunFromCloud(short)).toThrow(
      /do not match recomputation/,
    );
  });

  it("refuses unknown top-level keys, bad name/version, blank codes", async () => {
    const { project, dataset } = await seedLeveling(db);
    const run = await savedLinkRun(db, project.id, dataset.id);
    const cloud = levelingRunToCloud(run);

    expect(() => levelingRunFromCloud({ ...cloud, surprise: 1 })).toThrow(
      /record has unknown keys/,
    );
    expect(() =>
      levelingRunToCloud({ ...run, surprise: 1 } as LevelingRun),
    ).toThrow(/record has unknown keys/);
    expect(() => levelingRunFromCloud({ ...cloud, name: "   " })).toThrow(
      /run name must be 1–64/,
    );
    expect(() =>
      levelingRunToCloud({ ...run, name: "x".repeat(65) }),
    ).toThrow(/run name must be 1–64/);
    expect(() =>
      levelingRunFromCloud({ ...cloud, dataset_version: 0 }),
    ).toThrow(/datasetVersion must be a positive integer/);
    expect(() =>
      levelingRunToCloud({ ...run, datasetVersion: 2.5 }),
    ).toThrow(/datasetVersion must be a positive integer/);
    expect(() =>
      levelingRunFromCloud({ ...cloud, start_code: "  " }),
    ).toThrow(/start_code must be a non-empty string/);
    const blankSetup = structuredClone(cloud);
    (blankSetup.setups as { toCode: string }[])[0].toCode = " ";
    expect(() => levelingRunFromCloud(blankSetup)).toThrow(
      /toCode must be a non-empty string/,
    );
    // Honest round-trip untouched.
    expect(levelingRunFromCloud(cloud)).toEqual(run);
  });
});

describe("M3/m4: overflow, bounds, caps", () => {
  it("huge finite inputs are named invalid-input, never Infinity/NaN out", () => {
    const cases: LevelingComputeInput[] = [
      pureInput({ startElevationM: 1e308 }),
      pureInput({
        setups: [
          {
            fromCode: "BM1",
            toCode: "BM2",
            backsightM: 1e308,
            foresightM: -1e308,
            intermediates: [],
          },
        ],
      }),
      pureInput({
        setups: [
          {
            fromCode: "BM1",
            toCode: "BM2",
            backsightM: 1,
            foresightM: 1,
            distanceM: 1e308,
            intermediates: [],
          },
        ],
      }),
      pureInput({ toleranceMmPerSqrtKm: 1e308 }),
    ];
    for (const input of cases) {
      try {
        computeLevelingRun(input);
        expect.unreachable("should have thrown");
      } catch (caught) {
        expect(caught).toBeInstanceOf(LevelingError);
        expect((caught as LevelingError).code).toBe("invalid-input");
        expect((caught as Error).message).toContain(
          "outside the supported range",
        );
      }
    }
    // At the declared bounds the result is still finite.
    const atBound = computeLevelingRun(
      pureInput({ startElevationM: 1_000_000, closingElevationM: 1_000_000 }),
    );
    expect(Number.isFinite(atBound.misclosureM)).toBe(true);
    expect(
      atBound.adjustedElevations.every((s) => Number.isFinite(s.elevationM)),
    ).toBe(true);
  });

  it("total-stations cap and code-length bound are named", () => {
    const intermediates = Array.from(
      { length: MAX_LEVELING_STATIONS },
      (_, i) => ({ code: `I${i}`, readingM: 1 }),
    );
    try {
      computeLevelingRun(
        pureInput({
          setups: [
            {
              fromCode: "BM1",
              toCode: "BM2",
              backsightM: 1,
              foresightM: 1,
              intermediates,
            },
          ],
        }),
      );
      expect.unreachable("should have thrown");
    } catch (caught) {
      expect((caught as LevelingError).code).toBe(
        "leveling-too-many-stations",
      );
    }
    try {
      computeLevelingRun(pureInput({ startCode: "X".repeat(65) }));
      expect.unreachable("should have thrown");
    } catch (caught) {
      expect((caught as LevelingError).code).toBe("station-code-too-long");
    }
  });
});

describe("m5: apply-range warning at compute/save", () => {
  it("declares out-of-range adjusted stations on the record", async () => {
    const { project, dataset } = await seedLeveling(db);
    const result = await computeLeveling(
      project.id,
      dataset.id,
      linkDefinition({
        start: { code: "BM1", elevationM: 9500, heightKind: "orthometric" },
        closing: { code: "BM2", elevationM: 9501, heightKind: "orthometric" },
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.warnings).toHaveLength(1);
    expect(result.value.warnings[0]).toContain(
      "outside the apply range -500..9000 m",
    );
    expect(result.value.warnings[0]).toContain("TP1");
    // And it saves (warning, not a block) with the warning kept.
    const saved = await saveLevelingRun(
      project.id,
      dataset.id,
      { run: result.value, name: "LV-HIGH" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(true);
    if (saved.ok) expect(saved.value.warnings).toEqual(result.value.warnings);
    // Stripping the warning at save is refused (M1 agreement).
    const stripped = await saveLevelingRun(
      project.id,
      dataset.id,
      { run: { ...result.value, warnings: [] }, name: "LV-HIGH2" },
      db,
      ADMIN_ID,
    );
    expect(stripped.ok).toBe(false);
  });
});

describe("m6: observation link is an exact match", () => {
  it("0.5 mm off and NaN observation values both refuse", async () => {
    const { project, dataset } = await seedLeveling(db);
    const near = await makeObservation(
      db,
      project.id,
      dataset.id,
      "TP1",
      {
        method: "level",
        instrument: "level",
        values: { backsight: 1.5005, foresight: 0.5 },
      },
      ADMIN_ID,
    );
    const definition = linkDefinition();
    definition.setups[0].observationId = near.id;
    const result = await computeLeveling(
      project.id,
      dataset.id,
      definition,
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([
        "setup does not match its observation",
      ]);
    }
    // NaN in the stored observation values (corrupt record
    // written around the validators) must not slip through.
    await db.observations.put({
      ...near,
      values: { backsight: Number.NaN, foresight: 0.5 },
    });
    const nanResult = await computeLeveling(
      project.id,
      dataset.id,
      definition,
      db,
      ADMIN_ID,
    );
    expect(nanResult.ok).toBe(false);
  });
});

