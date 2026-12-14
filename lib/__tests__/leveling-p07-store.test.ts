/**
 * PS-12 P-07 fix round — m2 (QA corrupt runs), m3 (export
 * representability), m7 (store staleness, __proto__ apply
 * code), m8 (i18n residue: description suggestion, finite-
 * error field labels, new refusal/warning messages), m9
 * (conflict copy drops a dangling observationId).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { levelingRepresentabilityProblems } from "../export-leveling";
import type { LevelingRun } from "../leveling-types";
import { checkLevelingClosure } from "../qa-checks-records";
import { DEFAULT_QA_PARAMETERS, type QaDatasetSnapshot } from "../qa-types";
import { translatorFor } from "../i18n";
import { localizeMessage } from "../i18n/errors";
import { initialLevelingInputs } from "../leveling-request";
import { createMemoryStorage, createSurvemStore } from "../store";
import { saveConflictCopy } from "../sync-conflict-copy";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  fabricatedLevelingRun,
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

describe("m7: store staleness + __proto__ station code", () => {
  it("a compute finishing after a dataset switch does not land", async () => {
    const { project, dataset } = await seedLeveling(db);
    const store = createSurvemStore(db, createMemoryStorage());
    const inputs = initialLevelingInputs();
    inputs.startCode = "BM1";
    inputs.closingCode = "BM2";
    inputs.setups = [
      {
        fromCode: "BM1",
        toCode: "TP1",
        backsight: "1.5",
        foresight: "0.5",
        distance: "",
        observationId: "",
        intermediates: [{ code: "A1", reading: "1" }],
      },
      {
        fromCode: "TP1",
        toCode: "BM2",
        backsight: "1.2",
        foresight: "1.192",
        distance: "",
        observationId: "",
        intermediates: [{ code: "A2", reading: "2.2" }],
      },
    ];
    store.setState({
      activeProjectId: project.id,
      activeDatasetId: dataset.id,
      actingUserId: ADMIN_ID,
      levelingInputs: inputs,
    });
    const pending = store.getState().computeLevelingOperation();
    // Switch away before the data layer answers.
    store.setState({ activeDatasetId: "some-other-dataset" });
    await pending;
    expect(store.getState().levelingResult).toBeNull();
    expect(store.getState().levelingError).toBeNull();

    // Without the switch the same compute lands.
    store.setState({ activeDatasetId: dataset.id });
    await store.getState().computeLevelingOperation();
    expect(store.getState().levelingResult).not.toBeNull();
  });

  it("a station coded __proto__ keeps its apply code", async () => {
    const { dataset } = await seedLeveling(db);
    const store = createSurvemStore(db, createMemoryStorage());
    const base = fabricatedLevelingRun(dataset.id);
    const run = {
      ...base,
      adjustedElevations: base.adjustedElevations.map((s, i) =>
        i === 1 ? { ...s, code: "__proto__" } : s,
      ),
    };
    store.getState().openLevelingApply(run);
    const codes = store.getState().levelingApplyCodes;
    expect(Object.prototype.hasOwnProperty.call(codes, "__proto__")).toBe(
      true,
    );
    expect(codes["__proto__"]).toBe("__proto__-ADJ");
    store.getState().setLevelingApplyCode("__proto__", "CUSTOM-ADJ");
    expect(store.getState().levelingApplyCodes["__proto__"]).toBe(
      "CUSTOM-ADJ",
    );
    // Prototype untouched.
    expect(Object.getPrototypeOf(store.getState().levelingApplyCodes)).toBe(
      Object.prototype,
    );
  });
});

describe("m8: i18n residue", () => {
  const en = translatorFor("en");
  const ar = translatorFor("ar");

  it("finite-error field labels localize, English byte-identical", () => {
    const messages = [
      "start elevation must be a finite number",
      "closing elevation must be a finite number",
      "leveling tolerance must be a finite number",
      "backsight reading must be a finite number",
      "foresight reading must be a finite number",
      "setup distance must be a finite number",
      "intermediate reading must be a finite number",
      "start elevation is outside the supported range",
      "leveling has more than 10000 stations",
      "station code must be at most 64 characters",
      "leveling result is not finite — inputs are outside the supported range",
      "leveling run results do not match recomputation from its setups and benchmarks",
      "leveling run warnings do not match its height kind and adjusted elevations",
      "leveling run datasetVersion is ahead of the dataset version",
      "datasetVersion must be a positive integer",
      "adjusted elevations outside the apply range -500..9000 m at 2 station(s): TP1, A2 — those stations cannot be applied as points",
    ];
    for (const message of messages) {
      expect(localizeMessage(en, message), message).toBe(message);
      const localized = localizeMessage(ar, message);
      expect(localized, message).not.toBe(message);
      expect(localized, message).toMatch(/[\u0600-\u06FF]/);
    }
  });

  it("description suggestion is localized by the panel path", async () => {
    const { dataset } = await seedLeveling(db);
    const store = createSurvemStore(db, createMemoryStorage());
    const run = fabricatedLevelingRun(dataset.id, { name: "LV-01" });
    const suggestion = ar("level.applyDescriptionSuggestion", {
      name: run.name,
    });
    expect(suggestion).toContain("LV-01");
    expect(suggestion).toMatch(/[\u0600-\u06FF]/);
    expect(
      en("level.applyDescriptionSuggestion", { name: run.name }),
    ).toBe("Adjusted from leveling LV-01");
    store.getState().openLevelingApply(run, suggestion);
    expect(store.getState().levelingApplyDescription).toBe(suggestion);
  });
});

describe("m9: conflict copy observationId handling", () => {
  it("drops the link when the observation is not in the copy set", async () => {
    const { project, dataset } = await seedLeveling(db);
    const run = await savedLinkRun(db, project.id, dataset.id);
    const linked = {
      ...run,
      setups: run.setups.map((setup, index) =>
        index === 0
          ? { ...setup, observationId: "observation-not-copied" }
          : setup,
      ),
    };
    await db.levelingRuns.put(linked);
    const copyId = await saveConflictCopy(
      db,
      dataset,
      { levelingRuns: [linked] },
      Date.now(),
    );
    const copied = await db.levelingRuns
      .where("datasetId")
      .equals(copyId)
      .toArray();
    expect(copied).toHaveLength(1);
    expect(copied[0].setups[0].observationId).toBeUndefined();
    // Readings survive as manual entry; original untouched.
    expect(copied[0].setups[0].backsightM).toBe(run.setups[0].backsightM);
    const original = await db.levelingRuns.get(run.id);
    expect(original?.setups[0].observationId).toBe("observation-not-copied");
  });
});

describe("m2: QA corrupt-run guards", () => {
  function snapshot(runs: LevelingRun[]): QaDatasetSnapshot {
    return {
      datasetCrs: null,
      points: [],
      observations: [],
      traverseRuns: [],
      levelingRuns: runs,
      archivedPointIds: [],
      archivedCounts: { points: 0, observations: 0 },
    };
  }

  it("non-finite/negative total, method disagreement, NaN misclosure fail", () => {
    const base = fabricatedLevelingRun("ds-1");
    const corrupt: LevelingRun[] = [
      { ...base, id: "a", distributionMethod: "distance", totalDistanceM: Number.NaN },
      { ...base, id: "b", distributionMethod: "distance", totalDistanceM: -400 },
      { ...base, id: "c", distributionMethod: "distance", totalDistanceM: null },
      { ...base, id: "d", distributionMethod: "equal", totalDistanceM: 400 },
      { ...base, id: "e", misclosureM: Number.NaN },
      { ...base, id: "f", setups: [] },
    ];
    const outcome = checkLevelingClosure(
      snapshot(corrupt),
      DEFAULT_QA_PARAMETERS,
    );
    expect(outcome.status).toBe("fail");
    expect(outcome.issues).toHaveLength(corrupt.length);
    for (const issue of outcome.issues) {
      expect(issue.severity).toBe("error");
      expect(issue.measured.reasons).toEqual(["leveling-run-data-invalid"]);
      // Measured values stay JSON-safe.
      expect(JSON.parse(JSON.stringify(issue.measured))).toEqual(
        issue.measured,
      );
    }
    // The honest run still passes; distance form follows the
    // recorded method.
    const honest = checkLevelingClosure(
      snapshot([base]),
      DEFAULT_QA_PARAMETERS,
    );
    expect(honest.status).toBe("pass");
  });
});

describe("m3: export representability", () => {
  it("datasetVersion NaN, empty stations, flag mismatch refuse", () => {
    const base = fabricatedLevelingRun("ds-1");
    const cases: LevelingRun[] = [
      { ...base, datasetVersion: Number.NaN },
      { ...base, datasetVersion: 0 },
      {
        ...base,
        adjustedElevations: [],
        unadjustedElevations: [],
        corrections: [],
      },
      {
        ...base,
        corrections: base.corrections.map((c, i) =>
          i === 1 ? { ...c, isTurningPoint: false } : c,
        ),
      },
      {
        ...base,
        adjustedElevations: base.adjustedElevations.map((s, i) =>
          i === 1 ? { ...s, code: "  " } : s,
        ),
        unadjustedElevations: base.unadjustedElevations.map((s, i) =>
          i === 1 ? { ...s, code: "  " } : s,
        ),
        corrections: base.corrections.map((c, i) =>
          i === 1 ? { ...c, code: "  " } : c,
        ),
      },
    ];
    for (const run of cases) {
      const problems = levelingRepresentabilityProblems([run], "csv");
      expect(problems.length).toBeGreaterThan(0);
      expect(problems[0].code).toBe("export-unrepresentable");
    }
    expect(levelingRepresentabilityProblems([base], "csv")).toEqual([]);
  });
});
