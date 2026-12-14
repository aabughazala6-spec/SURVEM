/**
 * Export byte-identity across locales — SURVEM-PS-11 P-06 (D-130).
 *
 * Export files are engineering deliverables: their bytes must not
 * depend on the UI language. The export engine takes no locale
 * input; this test proves the observable consequence by serializing
 * the same snapshot under both dictionary contexts (the translator
 * is exercised between runs, as the panel does when rendering) and
 * asserting identical bytes for every format. It also pins that no
 * export-engine module imports the i18n layer, so a future locale
 * leak into file bytes fails here first.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { serializeExport } from "../../export";
import { exportFileName } from "../../export-filename";
import {
  DEFAULT_EXPORT_PARAMETERS,
  type ExportFormat,
  type ExportSnapshot,
} from "../../export-types";
import { translatorFor } from "../index";
import { localizeMessage } from "../errors";

const UTM = { id: "EPSG:32636", name: "WGS84 / UTM zone 36N", family: "utm" } as const;
const WGS84 = { id: "EPSG:4326", name: "WGS84", family: "wgs84-geographic" } as const;

function snapshot(crs: typeof UTM | typeof WGS84): ExportSnapshot {
  const geographic = crs.id === "EPSG:4326";
  return {
    datasetName: "Site A — موقع",
    datasetVersion: 3,
    crs: { ...crs },
    points: [
      {
        id: "point-1",
        datasetId: "dataset-1",
        code: "P1",
        easting: geographic ? 31.25 : 500000.125,
        northing: geographic ? 30.05 : 3000000.5,
        elevation: 25.75,
        heightKind: "orthometric",
        crs: crs.id,
        origin: "manual",
        status: "active",
        description: "control نقطة",
        createdBy: "user-1",
        createdAt: 0,
        updatedAt: 0,
      },
    ],
    observations: [],
    traverseRuns: [],
    qaRuns: [],
    qaIssues: [],
    levelingRuns: [],
  };
}

describe("export bytes are locale-invariant (D-130)", () => {
  const cases: Array<{ format: ExportFormat; crs: typeof UTM | typeof WGS84 }> = [
    { format: "csv", crs: UTM },
    { format: "txt", crs: UTM },
    { format: "xyz", crs: UTM },
    { format: "dxf", crs: UTM },
    { format: "kml", crs: WGS84 },
  ];

  for (const { format, crs } of cases) {
    it(`${format}: identical bytes under English and Arabic UI`, () => {
      const parameters = { ...DEFAULT_EXPORT_PARAMETERS, format };
      const enT = translatorFor("en");
      expect(enT("export.title")).toBeTruthy();
      const english = serializeExport(snapshot(crs), parameters);
      const arT = translatorFor("ar");
      // Exercise the Arabic UI path the panel takes before download.
      expect(localizeMessage(arT, "preview the export before generating it")).toMatch(
        /[\u0600-\u06FF]/,
      );
      const arabic = serializeExport(snapshot(crs), parameters);
      expect(arabic.content).toBe(english.content);
      expect(arabic.recordCount).toBe(english.recordCount);
      expect(arabic.archivedCount).toBe(english.archivedCount);
      expect(arabic.warnings).toEqual(english.warnings);
    });
  }

  it("file name and content hash are locale-invariant (P-07 m6)", () => {
    const parameters = { ...DEFAULT_EXPORT_PARAMETERS, format: "csv" as const };
    const snap = snapshot(UTM);
    const enT = translatorFor("en");
    expect(enT("export.fileName", { file: "x" })).toBeTruthy();
    const englishName = exportFileName(snap.datasetName, parameters, 3);
    const english = serializeExport(snap, parameters);
    const arT = translatorFor("ar");
    expect(arT("export.fileName", { file: englishName })).toContain(
      englishName,
    );
    const arabicName = exportFileName(snap.datasetName, parameters, 3);
    const arabic = serializeExport(snap, parameters);
    expect(arabicName).toBe(englishName);
    const hash = (content: string) =>
      createHash("sha256").update(content, "utf8").digest("hex");
    expect(hash(arabic.content)).toBe(hash(english.content));
  });

  it("no export-engine module imports the i18n layer", () => {
    const libDir = join(__dirname, "..", "..");
    const offenders = readdirSync(libDir)
      .filter((name) => name.startsWith("export") && name.endsWith(".ts"))
      .filter((name) =>
        /from\s+["'][^"']*i18n/.test(readFileSync(join(libDir, name), "utf8")),
      );
    expect(offenders).toEqual([]);
  });
});
