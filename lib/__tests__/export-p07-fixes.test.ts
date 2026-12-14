/**
 * PS-07 P-07 fix-round tests (1 MAJOR + 9 MINOR): M1 preview
 * binding · m1 unrepresentable text · m2 formula sanitization ·
 * m3 DXF hardening · m6 scoped qa-issues read · m7 parameter
 * normalization · m8 file-name cap · m9 bytes only.
 * (m4/m5 + m6 paging: export-p07-store.test.ts; panel copy:
 * component tests.)
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { assessExport, serializeExport } from "../export";
import { exportFileName } from "../export-filename";
import { formatExportParameters } from "../export-result";
import {
  EXPORT_PREVIEW_STALE_MESSAGE,
  generateExport,
  previewExport,
} from "../export-runs";
import {
  DEFAULT_EXPORT_PARAMETERS,
  type ExportParameters,
  type ExportSnapshot,
} from "../export-types";
import { resolveQaIssue } from "../qa-runs";
import type { SurveyPoint } from "../types";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  generatedText,
  params,
  seedExportDataset,
  seedGeographicDataset,
} from "./export-runs-helpers";
import { ADMIN_ID } from "./permissions-helpers";
import { seedWithIssue } from "./qa-runs-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

const UTM = { id: "EPSG:32636", name: "UTM 36N", family: "utm" } as const;
const WGS84 = {
  id: "EPSG:4326",
  name: "WGS84",
  family: "wgs84-geographic",
} as const;

let seq = 0;
function point(overrides: Partial<SurveyPoint> = {}): SurveyPoint {
  seq += 1;
  return {
    id: `point-${seq}`,
    datasetId: "dataset-1",
    code: `P${seq}`,
    easting: 500000 + seq,
    northing: 3000000,
    elevation: 10,
    heightKind: "orthometric",
    crs: "EPSG:32636",
    origin: "manual",
    status: "active",
    createdBy: "user-1",
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function snapshot(overrides: Partial<ExportSnapshot> = {}): ExportSnapshot {
  return {
    datasetName: "Site A",
    datasetVersion: 9,
    crs: { ...UTM },
    points: [],
    observations: [],
    traverseRuns: [],
    qaRuns: [],
    qaIssues: [],
    levelingRuns: [],
    ...overrides,
  };
}

function pureParams(
  overrides: Partial<ExportParameters> = {},
): ExportParameters {
  return { ...DEFAULT_EXPORT_PARAMETERS, ...overrides };
}

describe("M1 — generation is bound to the preview (D-77)", () => {
  it("reviewer reproduction: add point after preview refuses, zero records; re-preview succeeds", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const preview = await previewExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.value.assessment.recordCount).toBe(2);
    expect(preview.value.binding).not.toBeNull();

    await makePoint(
      db,
      project.id,
      dataset.id,
      "A3",
      { easting: 500_200 },
      ADMIN_ID,
    );
    const refused = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
      preview.value.binding,
    );
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.errors).toEqual([EXPORT_PREVIEW_STALE_MESSAGE]);
    }
    expect(await db.exports.count()).toBe(0);

    const repreview = await previewExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
    );
    expect(repreview.ok).toBe(true);
    if (!repreview.ok) return;
    const generated = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
      repreview.value.binding,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    expect(generated.value.record.recordCount).toBe(3);
    expect(generated.value.record.fileHash).toBe(
      repreview.value.binding?.fileHash,
    );
    expect(await db.exports.count()).toBe(1);
  });

  it("archiving a point after preview (no version move) refuses", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const preview = await previewExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    const versionBefore = (await db.datasets.get(dataset.id))?.version;

    const points = await db.points
      .where("datasetId")
      .equals(dataset.id)
      .toArray();
    const a2 = points.find((p) => p.code === "A2");
    if (a2 === undefined) throw new Error("setup failed: no A2");
    // Direct status change WITHOUT a version move (the API's
    // archivePoint bumps the version as a material change; this
    // simulates any drift the version alone would not catch —
    // the binding hash must refuse on its own).
    await db.points.update(a2.id, { status: "archived" });
    expect((await db.datasets.get(dataset.id))?.version).toBe(versionBefore);

    const refused = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
      preview.value.binding,
    );
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.errors).toEqual([EXPORT_PREVIEW_STALE_MESSAGE]);
    }
    expect(await db.exports.count()).toBe(0);
  });

  it("resolving a QA issue after preview refuses; re-preview succeeds", async () => {
    const { project, dataset, issue } = await seedWithIssue(db);
    const parameters = params({ kind: "qa-issues" });
    const preview = await previewExport(
      project.id,
      dataset.id,
      parameters,
      db,
      ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

    const resolved = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "resolved", note: "fixed" },
      db,
      ADMIN_ID,
    );
    expect(resolved.ok).toBe(true);

    const refused = await generateExport(
      project.id,
      dataset.id,
      parameters,
      db,
      ADMIN_ID,
      preview.value.binding,
    );
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.errors).toEqual([EXPORT_PREVIEW_STALE_MESSAGE]);
    }
    expect(await db.exports.count()).toBe(0);

    const repreview = await previewExport(
      project.id,
      dataset.id,
      parameters,
      db,
      ADMIN_ID,
    );
    expect(repreview.ok).toBe(true);
    if (!repreview.ok) return;
    const generated = await generateExport(
      project.id,
      dataset.id,
      parameters,
      db,
      ADMIN_ID,
      repreview.value.binding,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    expect(generatedText(generated.value)).toContain("resolved");
  });
});

describe("m1 — unrepresentable text refuses by name (D-75)", () => {
  it('KML dataset name "Bad\\u0001Name" is refused at assessment', () => {
    const geo = snapshot({
      datasetName: "Bad\u0001Name",
      crs: { ...WGS84 },
      points: [
        point({ code: "G1", easting: 31.25, northing: 30.05, crs: "EPSG:4326" }),
      ],
    });
    const assessment = assessExport(geo, pureParams({ format: "kml" }));
    expect(assessment.errors).toHaveLength(1);
    expect(assessment.errors[0].message).toContain("dataset name");
    expect(assessment.errors[0].message).toContain("XML");
    expect(() =>
      serializeExport(geo, pureParams({ format: "kml" })),
    ).toThrowError(/dataset name/);
  });

  it("lone surrogates in content-bound text refuse in tabular and DXF", () => {
    const bad = snapshot({
      points: [point({ code: "P1", description: "bad \ud800 text" })],
    });
    const csv = assessExport(bad, pureParams({ format: "csv" }));
    expect(csv.errors.map((e) => e.message).join(" ")).toContain(
      "lone surrogate",
    );
    // Description is omitted from DXF, so it cannot refuse there…
    const dxf = assessExport(bad, pureParams({ format: "dxf" }));
    expect(dxf.errors).toEqual([]);
    // …but a lone surrogate in the code (DXF-bound) refuses.
    const badCode = snapshot({ points: [point({ code: "P\ud800" })] });
    const dxfCode = assessExport(badCode, pureParams({ format: "dxf" }));
    expect(dxfCode.errors.map((e) => e.message).join(" ")).toContain(
      "lone surrogate",
    );
    // A valid surrogate pair (emoji) is fine everywhere.
    const emoji = snapshot({
      points: [point({ code: "P1", description: "site \u{1f4cd}" })],
    });
    expect(assessExport(emoji, pureParams({ format: "csv" })).errors).toEqual([]);
  });
});

describe("m2 — tabular formula injection sanitized (§5.2)", () => {
  it("formula-like text cells are neutralized; numeric cells stay exact", () => {
    const snap = snapshot({
      points: [
        point({
          code: "=2+2",
          description: "@SUM(A1:A9)",
          easting: -500000.5,
          elevation: -12.25,
        }),
        point({ code: "P2", description: "\t=HYPERLINK(x)" }),
        point({ code: "P3", description: " - not a formula" }),
      ],
    });
    const { content, warnings } = serializeExport(
      snap,
      pureParams({ format: "csv" }),
    );
    expect(content).toContain("'=2+2,-500000.5,");
    expect(content).toContain(",-12.25,");
    expect(content).toContain("'@SUM(A1:A9)");
    expect(content).toContain("'\t=HYPERLINK(x)");
    // Whitespace-then-dash is formula-like to spreadsheet readers.
    expect(content).toContain("' - not a formula");
    const warning = warnings.find(
      (w) => w.code === "tabular-formula-sanitized",
    );
    expect(warning?.count).toBe(4);
    // XYZ/DXF/KML are not spreadsheet formats: no sanitization.
    const xyz = serializeExport(snap, pureParams({ format: "xyz" }));
    expect(xyz.content).toContain("=2+2 ");
  });
});

describe("m3 — DXF structural hardening", () => {
  it("$HANDSEED exceeds every handle; symbol records own to their table", () => {
    const { content } = serializeExport(
      snapshot({
        points: [point({ code: "P1" }), point({ code: "P2" })],
      }),
      pureParams({ format: "dxf" }),
    );
    const lines = content.split("\r\n");
    const pairs: Array<[string, string]> = [];
    for (let i = 0; i + 1 < lines.length; i += 2) {
      pairs.push([lines[i], lines[i + 1]]);
    }
    const handSeedIndex = pairs.findIndex(
      ([code, value]) => code === "9" && value === "$HANDSEED",
    );
    expect(handSeedIndex).toBeGreaterThan(-1);
    const seed = parseInt(pairs[handSeedIndex + 1][1], 16);
    const handles = pairs
      .filter(([code], index) => code === "5" && index !== handSeedIndex + 1)
      .map(([, value]) => parseInt(value, 16));
    expect(handles.length).toBeGreaterThan(0);
    expect(Math.max(...handles)).toBeLessThan(seed);

    // Every symbol-table record's owner (330) is its table handle.
    let tableHandle: string | null = null;
    let checked = 0;
    for (let i = 0; i < pairs.length; i += 1) {
      const [code, value] = pairs[i];
      if (code === "0" && value === "TABLE") {
        tableHandle = pairs[i + 2][1]; // 2/name, then 5/handle
      } else if (code === "0" && value === "ENDTAB") {
        tableHandle = null;
      } else if (tableHandle !== null && code === "330") {
        expect(value).toBe(tableHandle);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe("m6 — qa-issues snapshot scoped to the chosen run", () => {
  it("exporting one run carries only its issues", async () => {
    const { project, dataset, run } = await seedWithIssue(db);
    // A second QA run + issue in the same dataset, written
    // directly (the snapshot read is what is under test).
    const otherRunId = crypto.randomUUID();
    await db.qaRuns.add({
      ...run,
      id: otherRunId,
      name: "QA-OTHER",
      createdAt: run.createdAt + 1000,
    });
    const issues = await db.qaIssues
      .where("runId")
      .equals(run.id)
      .toArray();
    await db.qaIssues.add({
      ...issues[0],
      id: crypto.randomUUID(),
      runId: otherRunId,
      resolutionNote: "OTHER-RUN-MARKER",
    });

    const generated = await generateExport(
      project.id,
      dataset.id,
      params({ kind: "qa-issues", runId: run.id }),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    expect(generated.value.record.recordCount).toBe(1);
    expect(generatedText(generated.value)).not.toContain("OTHER-RUN-MARKER");
  });
});

describe("m7 — irrelevant parameters normalized (§4.1/§4.3)", () => {
  it("CSV with labelHeightM 0 previews and records the default", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const generated = await generateExport(
      project.id,
      dataset.id,
      params({ format: "csv", labelHeightM: 0, includeLabels: false }),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    expect(generated.value.record.parameters.labelHeightM).toBe(1);
    expect(generated.value.record.parameters.includeLabels).toBe(true);
  });

  it("qa-issues includeArchived is recorded false and not rendered", async () => {
    const { project, dataset } = await seedWithIssue(db);
    const generated = await generateExport(
      project.id,
      dataset.id,
      params({ kind: "qa-issues", includeArchived: true }),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    expect(generated.value.record.parameters.includeArchived).toBe(false);
    expect(
      formatExportParameters(generated.value.record.parameters),
    ).not.toContain("archived included");
    // Even a legacy record carrying the flag does not render it.
    expect(
      formatExportParameters(
        params({ kind: "qa-issues", includeArchived: true }),
      ),
    ).not.toContain("archived included");
    expect(formatExportParameters(params())).not.toContain("source run");
  });
});

describe("m8 — file-name length capped deterministically (D-76)", () => {
  it("long Arabic name truncates to ≤200 bytes, suffix preserved, prefix-collision distinguished", () => {
    const longA = `${"موقع ".repeat(60)}أ`;
    const longB = `${"موقع ".repeat(60)}ب`;
    const nameA = exportFileName(longA, pureParams(), 7);
    const nameB = exportFileName(longB, pureParams(), 7);
    const bytes = new TextEncoder().encode(nameA).byteLength;
    expect(bytes).toBeLessThanOrEqual(200);
    expect(nameA.endsWith("-points-v7.csv")).toBe(true);
    expect(nameA).not.toBe(nameB);
    // Deterministic: same input, same name.
    expect(exportFileName(longA, pureParams(), 7)).toBe(nameA);
    // Short names are untouched.
    expect(exportFileName("Dataset A", pureParams(), 3)).toBe(
      "Dataset-A-points-v3.csv",
    );
  });
});

describe("m9 — generated result carries bytes only", () => {
  it("no content copy beside the bytes", async () => {
    const { project, dataset } = await seedGeographicDataset(db);
    const generated = await generateExport(
      project.id,
      dataset.id,
      params({ format: "kml" }),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    expect("content" in generated.value).toBe(false);
    expect(generated.value.bytes.byteLength).toBe(
      generated.value.record.fileSizeBytes,
    );
  });
});
