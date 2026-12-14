/**
 * Outbox + audit proof for run-record write paths — SURVEM-PS-10
 * P-03 (§5.5, FR-02): import preview/commit/cancel, traverse
 * save/apply, QA save/resolve, export generate, COGO save. Core
 * paths are proved in sync-hooks.test.ts. Import-session lifecycle
 * writes (preview/failed/cancelled) carry an outbox intent but NO
 * audit row: the closed §5.5 list names import.commit alone and an
 * action outside the list is never invented (§4.3).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveCogoPoint } from "../cogo-save";
import type { SurvemDb } from "../db";
import { DEFAULT_EXPORT_PARAMETERS } from "../export-types";
import { generateExport } from "../export-runs";
import { commitImport } from "../import-commit";
import { previewImport } from "../import";
import { cancelImport } from "../import-reports";
import { detectMapping } from "../import-mapping";
import { resolveQaIssue } from "../qa-issues";
import { applyTraverse } from "../traverse-apply";
import type { AuditAction, SyncEntity } from "../sync-types";
import { TEST_CRS_ID, createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import { forwardResult } from "./cogo-points-helpers";
import { ADMIN_ID, seedCrsProject } from "./permissions-helpers";
import { seedWithIssue } from "./qa-runs-helpers";
import { savedSquareRun, seedSquare } from "./traverse-runs-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

interface Snapshot {
  auditIds: Set<string>;
  outboxIds: Set<string>;
}

async function snapshot(): Promise<Snapshot> {
  const [audit, outbox] = await Promise.all([
    db.auditLog.toArray(),
    db.syncOutbox.toArray(),
  ]);
  return {
    auditIds: new Set(audit.map((row) => row.id)),
    outboxIds: new Set(outbox.map((row) => row.id)),
  };
}

async function newAudit(before: Snapshot) {
  return (await db.auditLog.toArray()).filter(
    (row) => !before.auditIds.has(row.id),
  );
}

async function newOutbox(before: Snapshot) {
  return (await db.syncOutbox.toArray()).filter(
    (row) => !before.outboxIds.has(row.id),
  );
}

async function expectHook(
  before: Snapshot,
  action: AuditAction,
  entities: SyncEntity[],
): Promise<void> {
  const audit = await newAudit(before);
  expect(audit).toHaveLength(1);
  expect(audit[0].action).toBe(action);
  const outbox = await newOutbox(before);
  for (const entity of entities) {
    expect(
      outbox.some((row) => row.entity === entity),
      `expected a ${entity} intent for ${action}`,
    ).toBe(true);
  }
  expect(
    outbox.some(
      (row) => row.entity === "auditLog" && row.recordId === audit[0].id,
    ),
  ).toBe(true);
}

function csvBytes(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text);
  return encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength,
  );
}

async function previewCsv(projectId: string, datasetId: string, text: string) {
  const bytes = csvBytes(text);
  const { mapping } = detectMapping(["code", "easting", "northing"]);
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
    },
    db,
    ADMIN_ID,
  );
}

describe("import hooks", () => {
  it("preview + cancel: outbox intent, no audit row (closed list)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    let before = await snapshot();
    const preview = await previewCsv(
      project.id,
      dataset.id,
      "code,easting,northing\nIMP-1,500000,1000000\n",
    );
    if (!preview.ok) throw new Error(preview.errors.join("; "));
    expect(await newAudit(before)).toHaveLength(0);
    expect(
      (await newOutbox(before)).some(
        (row) =>
          row.entity === "imports" &&
          row.recordId === preview.value.session.id,
      ),
    ).toBe(true);

    before = await snapshot();
    const cancelled = await cancelImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      db,
      ADMIN_ID,
    );
    expect(cancelled.ok).toBe(true);
    expect(await newAudit(before)).toHaveLength(0);
    expect(
      (await newOutbox(before)).some((row) => row.entity === "imports"),
    ).toBe(true);
  });

  it("commit: import.commit + point/dataset/import intents", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const preview = await previewCsv(
      project.id,
      dataset.id,
      "code,easting,northing\nIMP-1,500000,1000000\nIMP-2,500100,1000000\n",
    );
    if (!preview.ok) throw new Error(preview.errors.join("; "));
    const before = await snapshot();
    const committed = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      preview.value.points,
      db,
      ADMIN_ID,
    );
    if (!committed.ok) throw new Error(committed.errors.join("; "));
    await expectHook(before, "import.commit", ["points", "datasets", "imports"]);
    const pointIntents = (await newOutbox(before)).filter(
      (row) => row.entity === "points",
    );
    expect(pointIntents).toHaveLength(2);
  });
});

describe("traverse / QA / export / COGO hooks", () => {
  it("traverse.save then traverse.apply with adjusted-point intents", async () => {
    const { project, dataset } = await seedSquare(db);
    let before = await snapshot();
    const run = await savedSquareRun(db, project.id, dataset.id);
    await expectHook(before, "traverse.save", ["traverses"]);

    before = await snapshot();
    const applied = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: { S2: "S2-ADJ", S3: "S3-ADJ", S4: "S4-ADJ" } },
      db,
      ADMIN_ID,
    );
    if (!applied.ok) throw new Error(applied.errors.join("; "));
    await expectHook(before, "traverse.apply", [
      "points",
      "datasets",
      "traverses",
    ]);
    expect(
      (await newOutbox(before)).filter((row) => row.entity === "points"),
    ).toHaveLength(3);
  });

  it("qa.save (run + issue intents) then qa.resolve", async () => {
    // seedWithIssue evaluates + saves; snapshot around a resolve of
    // its stored issue, and check the save hook landed during seed.
    const { project, dataset, issue } = await seedWithIssue(db);
    const saveAudit = (await db.auditLog.toArray()).filter(
      (row) => row.action === "qa.save",
    );
    expect(saveAudit).toHaveLength(1);
    expect(
      (await db.syncOutbox.toArray()).some((row) => row.entity === "qaRuns"),
    ).toBe(true);
    expect(
      (await db.syncOutbox.toArray()).some((row) => row.entity === "qaIssues"),
    ).toBe(true);

    const before = await snapshot();
    const resolved = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "acknowledged", note: "seen" },
      db,
      ADMIN_ID,
    );
    if (!resolved.ok) throw new Error(resolved.errors.join("; "));
    await expectHook(before, "qa.resolve", ["qaIssues"]);
    const audit = await newAudit(before);
    expect(audit[0].details?.toStatus).toBe("acknowledged");
  });

  it("export.generate carries the export intent; preview writes nothing", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await makePoint(db, project.id, dataset.id, "EXP-1", {}, ADMIN_ID);
    const before = await snapshot();
    const generated = await generateExport(
      project.id,
      dataset.id,
      DEFAULT_EXPORT_PARAMETERS,
      db,
      ADMIN_ID,
    );
    if (!generated.ok) throw new Error(generated.errors.join("; "));
    await expectHook(before, "export.generate", ["exports"]);
  });

  it("COGO save is point.create with derived origin in details", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await makePoint(db, project.id, dataset.id, "P1", {}, ADMIN_ID);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    const before = await snapshot();
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result, code: "DERIVED-1" },
      db,
      ADMIN_ID,
    );
    if (!saved.ok) throw new Error(saved.errors.join("; "));
    await expectHook(before, "point.create", ["points", "datasets"]);
    const audit = await newAudit(before);
    expect(audit[0].details?.origin).toBe("derived");
    expect(audit[0].details?.cogoFunction).toBe("forward");
  });
});
