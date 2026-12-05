/**
 * Import data-layer tests — SURVEM-PS-03 P-04 (§6.3, §7).
 *
 * Preview (exact counters, no writes), unreadable-file sessions,
 * CRS / freeze gates, re-import warnings, reports, cancel, and
 * role gating. Commit tests live in import-commit.test.ts.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { archiveDataset } from "../datasets";
import { commitImport } from "../import-commit";
import {
  previewImport,
  type PreviewImportInput,
} from "../import";
import { cancelImport, getImport, listImports } from "../import-reports";
import { detectMapping } from "../import-mapping";
import { TEST_CRS_ID, createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
  seedCrsProject,
  seedProject,
} from "./permissions-helpers";
import { listPoints } from "../points";
import { archiveProject } from "../projects";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

function csvBytes(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text);
  return encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength,
  );
}

async function previewCsv(
  projectId: string,
  datasetId: string,
  text: string,
  actor: string = ADMIN_ID,
  overrides: Partial<PreviewImportInput> = {},
) {
  const bytes = csvBytes(text);
  const headers = text.split("\n")[0].split(",");
  const { mapping } = detectMapping(headers);
  return previewImport(
    projectId,
    datasetId,
    {
      fileName: "points.csv",
      fileSizeBytes: bytes.byteLength,
      bytes,
      format: "csv",
      fileCrs: TEST_CRS_ID,
      mapping,
      ...overrides,
    },
    db,
    actor,
  );
}

const TWO_ROWS =
  "code,easting,northing\nP-001,500000,1000000\nP-002,500100,1000100\n";

describe("previewImport (§6.3)", () => {
  it("returns exact counters, records a preview session, writes no points", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const result = await previewCsv(
      project.id,
      dataset.id,
      "code,easting,northing\nP-001,500000,1000000\nP-002,abc,1000000\nP-003,500200,1000200\n",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.session.status).toBe("preview");
    expect(result.value.session.totalRows).toBe(3);
    expect(result.value.session.acceptedRows).toBe(2);
    expect(result.value.session.rejectedRows).toBe(1);
    expect(result.value.session.warningRows).toBe(0);
    expect(result.value.session.rowErrors).toEqual([
      { rowNumber: 2, reason: 'row 2: easting "abc" is not a number' },
    ]);
    expect(result.value.points).toHaveLength(2);
    expect(result.value.warnings).toEqual([]);
    const points = await listPoints(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(points.ok).toBe(true);
    if (!points.ok) return;
    expect(points.value).toHaveLength(0);
  });

  it("a semicolon file with commas in text fields misdetects as comma by default and imports once overridden (M3)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    // Semicolon rows whose text fields contain commas: the comma
    // wins the 3-vs-3 detection tie and is detected first.
    const text =
      "500000;1000000;hello, world, again\n500100;1000100;foo, bar, baz\n";
    const bytes = csvBytes(text);
    const input: PreviewImportInput = {
      fileName: "points.csv",
      fileSizeBytes: bytes.byteLength,
      bytes,
      format: "csv",
      fileCrs: TEST_CRS_ID,
      mapping: {
        code: { kind: "generated", prefix: "IMP-" },
        easting: { by: "index", index: 0 },
        northing: { by: "index", index: 1 },
        ignoredColumns: [],
      },
    };
    // Auto-detection reads the `;` file as `,`: the only data
    // row's easting is not a number, so nothing is accepted.
    const detected = await previewImport(
      project.id,
      dataset.id,
      input,
      db,
      ADMIN_ID,
    );
    expect(detected.ok).toBe(true);
    if (!detected.ok) return;
    expect(detected.value.session.acceptedRows).toBe(0);
    expect(detected.value.session.rejectedRows).toBe(1);
    // With the override, the same file previews cleanly.
    const overridden = await previewImport(
      project.id,
      dataset.id,
      { ...input, delimiter: ";" },
      db,
      ADMIN_ID,
    );
    expect(overridden.ok).toBe(true);
    if (!overridden.ok) return;
    expect(overridden.value.session.acceptedRows).toBe(1);
    expect(overridden.value.points[0].code).toBe("IMP-0001");
  });

  it("warns about an ignored column as a session-level warning, not a warning row (P-08 m4)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const result = await previewCsv(
      project.id,
      dataset.id,
      "code,easting,northing,junk\nP-001,500000,1000000,x\n",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.warnings).toEqual([
      'column "junk" was ignored (§4.2)',
    ]);
    // The ignored column is a session-level warning only — no
    // row-level warning exists here, so warningRows is 0.
    expect(result.value.session.warningRows).toBe(0);
  });

  it("rejects rows whose code already exists (case-insensitive)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const result = await previewCsv(
      project.id,
      dataset.id,
      "code,easting,northing\nP-001,500000,1000000\np-001,500100,1000100\nP-002,500200,1000200\n",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.session.acceptedRows).toBe(1);
    expect(result.value.session.rejectedRows).toBe(2);
    expect(result.value.points[0].code).toBe("P-002");
  });

  it("rejects a CRS mismatch with no session recorded", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const result = await previewCsv(project.id, dataset.id, TWO_ROWS, ADMIN_ID, {
      fileCrs: "EPSG:4326",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/does not match the Dataset CRS/);
    const listed = await listImports(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value).toHaveLength(0);
  });

  it("rejects a dataset with no declared CRS, naming the adoption step", async () => {
    const { project, dataset } = await seedProject(db);
    const result = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/has no declared CRS/);
    expect(result.errors.join(" ")).toMatch(/adopt the file CRS/);
  });

  it("rejects preview into an archived dataset or archived project", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const archived = await archiveDataset(project.id, dataset.id, db, ADMIN_ID);
    expect(archived.ok).toBe(true);
    const intoArchived = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(intoArchived.ok).toBe(false);
    if (intoArchived.ok) return;
    expect(intoArchived.errors.join(" ")).toMatch(/archived/);

    const second = await seedCrsProject(db, "Second project");
    const archivedProject = await archiveProject(second.project.id, db, ADMIN_ID);
    expect(archivedProject.ok).toBe(true);
    const intoArchivedProject = await previewCsv(
      second.project.id,
      second.dataset.id,
      TWO_ROWS,
    );
    expect(intoArchivedProject.ok).toBe(false);
    if (intoArchivedProject.ok) return;
    expect(intoArchivedProject.errors.join(" ")).toMatch(/archived/);
  });

  it("records a failed session for an unreadable file", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const result = await previewCsv(project.id, dataset.id, "abc\ndef\n");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/could not detect a delimiter/);
    const listed = await listImports(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value).toHaveLength(1);
    expect(listed.value[0].status).toBe("failed");
    expect(listed.value[0].fileName).toBe("points.csv");
  });

  it("allows a preview with zero valid rows (commit is what rejects it)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const result = await previewCsv(
      project.id,
      dataset.id,
      "code,easting,northing\nP-001,abc,1000000\n",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.points).toHaveLength(0);
    expect(result.value.session.acceptedRows).toBe(0);
    expect(result.value.session.rejectedRows).toBe(1);
  });

  it("warns (does not block) when the same file was already imported", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const first = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const committed = await commitImport(
      project.id,
      dataset.id,
      first.value.session.id,
      first.value.points,
      db,
      ADMIN_ID,
    );
    expect(committed.ok).toBe(true);
    const second = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.warnings[0]).toMatch(/was already imported/);
    // The rows are rejected as duplicates anyway (D-16).
    expect(second.value.session.acceptedRows).toBe(0);
  });

  it("rejects an incomplete mapping with no session recorded", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const { mapping } = detectMapping(["code", "northing"]);
    const bytes = csvBytes(TWO_ROWS);
    const result = await previewImport(
      project.id,
      dataset.id,
      {
        fileName: "points.csv",
        fileSizeBytes: bytes.byteLength,
        bytes,
        format: "csv",
        fileCrs: TEST_CRS_ID,
        mapping,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/easting is not mapped/);
    const listed = await listImports(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value).toHaveLength(0);
  });

  it("caps the stored row errors at 500 while the count stays exact", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const lines = ["code,easting,northing"];
    for (let i = 0; i < 600; i += 1) {
      lines.push(`P-${i},abc,1000000`);
    }
    const result = await previewCsv(project.id, dataset.id, lines.join("\n"));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.session.rejectedRows).toBe(600);
    expect(result.value.session.rowErrors).toHaveLength(500);
    expect(result.value.session.rowErrors[499].rowNumber).toBe(500);
  });
});

describe("previewImport roles (§6.5)", () => {
  it("lets an Engineer preview; Field and outsiders cannot", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const engineer = await previewCsv(
      project.id,
      dataset.id,
      TWO_ROWS,
      ENGINEER_ID,
    );
    expect(engineer.ok).toBe(true);

    const field = await previewCsv(project.id, dataset.id, TWO_ROWS, FIELD_ID);
    expect(field.ok).toBe(false);
    if (field.ok) return;
    expect(field.errors.join(" ")).toMatch(/permission denied/);

    const outsider = await previewCsv(
      project.id,
      dataset.id,
      TWO_ROWS,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (outsider.ok) return;
    expect(outsider.errors.join(" ")).toMatch(/not found/);
  });
});

describe("listImports / getImport / cancelImport (§6.3)", () => {
  it("lists sessions in creation order and reads one back", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const first = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = await previewCsv(
      project.id,
      dataset.id,
      "code,easting,northing\nP-009,500000,1000000\n",
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const listed = await listImports(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.map((session) => session.id)).toEqual([
      first.value.session.id,
      second.value.session.id,
    ]);
    const one = await getImport(
      project.id,
      dataset.id,
      first.value.session.id,
      db,
      FIELD_ID,
    );
    expect(one.ok).toBe(true);
    if (!one.ok) return;
    expect(one.value.fileName).toBe("points.csv");
  });

  it("reads work on an archived dataset; a wrong dataset reads as missing", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const preview = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    await archiveDataset(project.id, dataset.id, db, ADMIN_ID);
    const listed = await listImports(project.id, dataset.id, {}, db, FIELD_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value).toHaveLength(1);

    const other = await seedCrsProject(db, "Other project");
    const wrong = await getImport(
      other.project.id,
      other.dataset.id,
      preview.value.session.id,
      db,
      ADMIN_ID,
    );
    expect(wrong.ok).toBe(false);
    if (wrong.ok) return;
    expect(wrong.errors.join(" ")).toMatch(/not found/);
  });

  it("cancels a preview session; a second cancel fails", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const preview = await previewCsv(project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    const cancelled = await cancelImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      db,
      ADMIN_ID,
    );
    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) return;
    expect(cancelled.value.status).toBe("cancelled");
    const again = await cancelImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      db,
      ADMIN_ID,
    );
    expect(again.ok).toBe(false);
    if (again.ok) return;
    expect(again.errors.join(" ")).toMatch(/only a preview session/);
  });
});
