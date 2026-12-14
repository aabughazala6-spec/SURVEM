/**
 * Leveling export tests — SURVEM-PS-12 P-05 (D-148), split
 * from `leveling-qa-export.test.ts` by the 500-line rule.
 *
 * `leveling-runs` tabular CSV/TXT/XYZ, one row per station,
 * preview-bound generation, and byte-identical output across
 * languages (D-130).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { serializeExport } from "../export";
import { generateExport, previewExport } from "../export-runs";
import {
  DEFAULT_EXPORT_PARAMETERS,
  type ExportParameters,
  type ExportSnapshot,
} from "../export-types";
import { translatorFor } from "../i18n";
import type { LevelingRun } from "../leveling-types";
import type { SurvemDb } from "../db";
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

function exportSnapshot(runs: LevelingRun[]): ExportSnapshot {
  return {
    datasetName: "Field A",
    datasetVersion: 2,
    crs: {
      id: "EPSG:22992",
      name: "Egypt 1907 / Red Belt",
      family: "egypt-1907",
    },
    points: [],
    observations: [],
    traverseRuns: [],
    qaRuns: [],
    qaIssues: [],
    levelingRuns: runs,
  };
}

function levelingParams(
  overrides: Partial<ExportParameters> = {},
): ExportParameters {
  return {
    ...DEFAULT_EXPORT_PARAMETERS,
    format: "csv",
    kind: "leveling-runs",
    ...overrides,
  };
}

describe("leveling-runs export (D-148)", () => {
  it("CSV carries one row per station with audit columns", () => {
    const run = fabricatedLevelingRun("ds-1");
    const content = serializeExport(exportSnapshot([run]), levelingParams());
    expect(content.recordCount).toBe(3);
    const lines = content.content.replace(/^\uFEFF/, "").trimEnd().split("\r\n");
    expect(lines[0]).toContain("runName,runType,runStatus,stationCode");
    expect(lines[0]).toContain("adjustedElevationM");
    expect(lines).toHaveLength(4);
    expect(lines[2]).toContain("LV-FAB,link,computed,TP1,true");
    expect(lines[2]).toContain("100.996");
    expect(lines[2]).toContain("orthometric");
  });

  it("TXT is tab-delimited; XYZ is code + adjusted elevation", () => {
    const run = fabricatedLevelingRun("ds-1");
    const txt = serializeExport(
      exportSnapshot([run]),
      levelingParams({ format: "txt" }),
    );
    expect(txt.content).toContain("stationCode\tisTurningPoint");
    const xyz = serializeExport(
      exportSnapshot([run]),
      levelingParams({ format: "xyz" }),
    );
    expect(xyz.content).toBe("BM1 100\r\nTP1 100.996\r\nBM2 101\r\n");
    expect(xyz.recordCount).toBe(3);
  });

  it("DXF/KML refuse leveling by name with its real format set", () => {
    const run = fabricatedLevelingRun("ds-1");
    for (const format of ["dxf", "kml"] as const) {
      expect(() =>
        serializeExport(
          exportSnapshot([run]),
          levelingParams({ format }),
        ),
      ).toThrow(/leveling-runs exports tabular \(CSV\/TXT\/XYZ\) only/);
    }
  });

  it("XYZ refuses a station code containing whitespace", () => {
    const run = fabricatedLevelingRun("ds-1");
    run.adjustedElevations[1] = {
      ...run.adjustedElevations[1],
      code: "TP 1",
    };
    run.unadjustedElevations[1] = {
      ...run.unadjustedElevations[1],
      code: "TP 1",
    };
    run.corrections[1] = { ...run.corrections[1], code: "TP 1" };
    expect(() =>
      serializeExport(
        exportSnapshot([run]),
        levelingParams({ format: "xyz" }),
      ),
    ).toThrow(/XYZ cannot carry a station code containing whitespace/);
  });

  it("is byte-identical across languages (D-130)", () => {
    const run = fabricatedLevelingRun("ds-1", { name: "LV-ميزانية" });
    for (const format of ["csv", "txt", "xyz"] as const) {
      const en = translatorFor("en");
      void en("level.title");
      const first = serializeExport(
        exportSnapshot([run]),
        levelingParams({ format }),
      ).content;
      const ar = translatorFor("ar");
      void ar("level.title");
      const second = serializeExport(
        exportSnapshot([run]),
        levelingParams({ format }),
      ).content;
      expect(second).toBe(first);
      expect(
        Buffer.from(second, "utf8").equals(Buffer.from(first, "utf8")),
      ).toBe(true);
    }
  });

  it("preview-bound generation: data drift after preview refuses by name", async () => {
    const { project, dataset } = await seedLeveling(db);
    await savedLinkRun(db, project.id, dataset.id);
    const params = levelingParams();
    const preview = await previewExport(
      project.id,
      dataset.id,
      params,
      db,
      ADMIN_ID,
    );
    if (!preview.ok) throw new Error(preview.errors.join("; "));
    expect(preview.value.assessment.errors).toEqual([]);
    // Hand case: BM1, A1, TP1, A2, BM2 = 5 station rows.
    expect(preview.value.assessment.recordCount).toBe(5);
    expect(preview.value.binding).not.toBeNull();

    const generated = await generateExport(
      project.id,
      dataset.id,
      params,
      db,
      ADMIN_ID,
      preview.value.binding,
    );
    if (!generated.ok) throw new Error(generated.errors.join("; "));
    expect(generated.value.record.kind).toBe("leveling-runs");
    expect(generated.value.record.recordCount).toBe(5);
    const text = new TextDecoder().decode(generated.value.bytes);
    expect(text).toContain("LV-01");
    expect(text).toContain("TP1");

    // A second run saved after the preview changes the file:
    // generation against the old binding refuses (D-77).
    await savedLinkRun(db, project.id, dataset.id, "LV-02");
    const drifted = await generateExport(
      project.id,
      dataset.id,
      params,
      db,
      ADMIN_ID,
      preview.value.binding,
    );
    expect(drifted.ok).toBe(false);
    if (!drifted.ok) {
      expect(drifted.errors.join(" ")).toContain("preview again");
    }
  });

  it("runId selects one leveling run; a foreign runId refuses by name", async () => {
    const { project, dataset } = await seedLeveling(db);
    const run = await savedLinkRun(db, project.id, dataset.id);
    const one = await generateExport(
      project.id,
      dataset.id,
      levelingParams({ format: "xyz", runId: run.id }),
      db,
      ADMIN_ID,
    );
    if (!one.ok) throw new Error(one.errors.join("; "));
    expect(one.value.record.recordCount).toBe(5);
    const missing = await previewExport(
      project.id,
      dataset.id,
      levelingParams({ runId: "no-such-run" }),
      db,
      ADMIN_ID,
    );
    if (!missing.ok) throw new Error(missing.errors.join("; "));
    expect(missing.value.assessment.errors[0]?.code).toBe(
      "export-source-run-not-found",
    );
  });
});
