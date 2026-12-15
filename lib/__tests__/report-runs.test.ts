/**
 * PS-13 P-03 report application layer (§5.3, D-155/D-160/D-161):
 * gates, preview binding + stale refusal (AC-02), register record
 * + audit/outbox hooks, archived generation, regeneration hash
 * match/mismatch (AC-05), converter round-trip.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { archiveDataset } from "../datasets";
import { makePoint } from "./db-helpers";
import {
  generateReport,
  getReportRecord,
  listReportRecords,
  previewReport,
  regenerateReport,
  REPORT_SNAPSHOT_STALE_MESSAGE,
} from "../report-runs";
import type { ReportParameters } from "../report-types";
import { reportRecordFromCloud, reportRecordToCloud } from "../sync-convert";
import { createTestDb, destroyTestDb } from "./db-helpers";
import { seedExportDataset } from "./export-runs-helpers";
import {
  ADMIN_ID,
  FIELD_ID,
  OUTSIDER_ID,
} from "./permissions-helpers";

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

function params(overrides: Partial<ReportParameters> = {}): ReportParameters {
  return {
    reportType: "coordinate-table",
    sourceRecordId: null,
    language: "ar",
    includeArchived: false,
    orientation: "portrait",
    ...overrides,
  };
}

describe("report gates (D-160, AC-06)", () => {
  it("Field may not preview/generate but reads the register; outsider sees not-found", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const generated = await generateReport(
      project.id, dataset.id, params(), db, ADMIN_ID,
    );
    expect(generated.ok).toBe(true);

    const preview = await previewReport(
      project.id, dataset.id, params(), db, FIELD_ID,
    );
    expect(preview).toEqual({
      ok: false,
      errors: ["permission denied: generateReport requires admin or engineer"],
    });
    const generate = await generateReport(
      project.id, dataset.id, params(), db, FIELD_ID,
    );
    expect(generate.ok).toBe(false);

    const register = await listReportRecords(
      project.id, dataset.id, {}, db, FIELD_ID,
    );
    expect(register.ok && register.value.length).toBe(1);

    const outsider = await listReportRecords(
      project.id, dataset.id, {}, db, OUTSIDER_ID,
    );
    expect(outsider).toEqual({
      ok: false,
      errors: [`dataset ${dataset.id} not found in project ${project.id}`],
    });
    const outsiderGenerate = await generateReport(
      project.id, dataset.id, params(), db, OUTSIDER_ID,
    );
    expect(outsiderGenerate).toEqual(outsider);
  });
});

describe("preview binding and generation (AC-02/AC-05)", () => {
  it("preview writes nothing; generate records hash/version/language + audit/outbox", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const preview = await previewReport(
      project.id, dataset.id, params({ language: "en" }), db, ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(await db.reports.count()).toBe(0);
    expect(preview.value.model.recordCount).toBe(2);
    expect(preview.value.printCapped).toBe(false);

    const generated = await generateReport(
      project.id, dataset.id, params({ language: "en" }), db, ADMIN_ID,
      preview.value.binding,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    const record = generated.value.record;
    expect(record.contentHash).toBe(preview.value.binding.contentHash);
    expect(record.language).toBe("en");
    expect(record.datasetVersion).toBe(preview.value.datasetVersion);
    expect(record.crs).toBe("EPSG:22992");
    expect(record.recordCount).toBe(2);
    expect(record.createdBy).toBe(ADMIN_ID);

    const audit = await db.auditLog
      .where("action").equals("report.generate").toArray();
    expect(audit).toHaveLength(1);
    expect(audit[0]?.entity).toBe("reports");
    expect(audit[0]?.recordId).toBe(record.id);
    const intents = await db.syncOutbox
      .where("entity").equals("reports").toArray();
    expect(intents).toHaveLength(1);
    expect(intents[0]?.recordId).toBe(record.id);

    // Dataset version untouched by generation (D-73 pattern).
    const after = await db.datasets.get(dataset.id);
    expect(after?.version).toBe(record.datasetVersion);
  });

  it("data moved after preview = named stale refusal, zero records", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const preview = await previewReport(
      project.id, dataset.id, params(), db, ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    await makePoint(db, project.id, dataset.id, "A3", {}, ADMIN_ID);
    const generated = await generateReport(
      project.id, dataset.id, params(), db, ADMIN_ID, preview.value.binding,
    );
    expect(generated).toEqual({
      ok: false,
      errors: [REPORT_SNAPSHOT_STALE_MESSAGE],
    });
    expect(await db.reports.count()).toBe(0);
  });

  it("missing source run refuses by name; invalid params refuse by name", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const missing = await previewReport(
      project.id, dataset.id,
      params({ reportType: "qa", sourceRecordId: "nope" }), db, ADMIN_ID,
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors[0]).toContain("not found");
    const invalid = await previewReport(
      project.id, dataset.id,
      params({ reportType: "traverse", sourceRecordId: null }), db, ADMIN_ID,
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.errors[0]).toContain("report requires a source run");
  });

  it("archived dataset generates and is marked (D-161)", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const archived = await archiveDataset(project.id, dataset.id, db, ADMIN_ID);
    expect(archived.ok).toBe(true);
    const generated = await generateReport(
      project.id, dataset.id, params(), db, ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    expect(generated.value.record.archivedDataset).toBe(true);
    expect(generated.value.currentDatasetStatus).toBe("archived");
  });

  it("regeneration matches on same data, declares mismatch after a change", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const generated = await generateReport(
      project.id, dataset.id, params(), db, ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    const record = generated.value.record;

    const again = await regenerateReport(
      project.id, dataset.id, record.id, db, ADMIN_ID,
    );
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(again.value.model).toEqual(generated.value.model);
    }

    await makePoint(db, project.id, dataset.id, "A3", {}, ADMIN_ID);
    const moved = await regenerateReport(
      project.id, dataset.id, record.id, db, ADMIN_ID,
    );
    expect(moved.ok).toBe(false);
    if (!moved.ok) {
      expect(moved.errors[0]).toContain("report content changed");
    }
    // Field cannot regenerate (content production), foreign record 404s.
    const field = await regenerateReport(
      project.id, dataset.id, record.id, db, FIELD_ID,
    );
    expect(field.ok).toBe(false);
    const foreign = await getReportRecord(
      project.id, dataset.id, "nope", db, ADMIN_ID,
    );
    expect(foreign.ok).toBe(false);
  });

  it("register lists newest first with pagination", async () => {
    const { project, dataset } = await seedExportDataset(db);
    await generateReport(project.id, dataset.id, params(), db, ADMIN_ID);
    await generateReport(
      project.id, dataset.id, params({ language: "en" }), db, ADMIN_ID,
    );
    const page = await listReportRecords(
      project.id, dataset.id, { limit: 1, offset: 0 }, db, ADMIN_ID,
    );
    expect(page.ok && page.value.length).toBe(1);
    if (page.ok) expect(page.value[0]?.language).toBe("en");
    const rest = await listReportRecords(
      project.id, dataset.id, { limit: 1, offset: 1 }, db, ADMIN_ID,
    );
    if (rest.ok) expect(rest.value[0]?.language).toBe("ar");
  });
});

describe("report sync converter (D-155)", () => {
  it("round-trips a record exactly and refuses bad enums", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const generated = await generateReport(
      project.id, dataset.id,
      params({ organizationName: "Org", orientation: "landscape" }),
      db, ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    const record = generated.value.record;
    const cloud = reportRecordToCloud(record);
    expect(cloud.report_type).toBe("coordinate-table");
    expect(cloud.source_record_id).toBeNull();
    expect(reportRecordFromCloud(cloud)).toEqual(record);
    expect(() =>
      reportRecordFromCloud({ ...cloud, language: "fr" }),
    ).toThrowError(/language/);
  });
});
