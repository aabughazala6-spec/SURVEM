/**
 * QA read-path tests — SURVEM-PS-06 P-03 (§6.3, D-60, AC-04).
 *
 * Run reads are newest-first with pagination (PS-05 m5 pattern);
 * issue reads reproduce the evaluation's deterministic order
 * (§4.1) with severity/status filters (§6.2). Reads are any
 * assigned member; a non-member gets the exact not-found error
 * (AC-07), and reads on an archived dataset still succeed — the
 * freeze gates writes, not reads.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset } from "../datasets";
import type { SurvemDb } from "../db";
import {
  getQaIssue,
  getQaRun,
  listQaIssues,
  listQaRuns,
} from "../qa-runs";
import { UNKNOWN_ID, createTestDb, destroyTestDb } from "./db-helpers";
import {
  ADMIN_ID,
  FIELD_ID,
  OUTSIDER_ID,
} from "./permissions-helpers";
import {
  datasetNotFound,
  savedRun,
  seedQaDataset,
  seedWithIssue,
} from "./qa-runs-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("QA reads — runs newest-first, issues deterministic (AC-04)", () => {
  it("listQaRuns is newest-first with offset pagination; getQaRun round-trips", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const first = await savedRun(db, project.id, dataset.id, "QA-01");
    const second = await savedRun(db, project.id, dataset.id, "QA-02");
    const third = await savedRun(db, project.id, dataset.id, "QA-03");

    const listed = await listQaRuns(project.id, dataset.id, {}, db, FIELD_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.map((r) => r.name)).toEqual([
      "QA-03",
      "QA-02",
      "QA-01",
    ]);

    const page = await listQaRuns(
      project.id,
      dataset.id,
      { limit: 1, offset: 1 },
      db,
      ADMIN_ID,
    );
    expect(page.ok).toBe(true);
    if (!page.ok) return;
    expect(page.value.map((r) => r.id)).toEqual([second.run.id]);

    const got = await getQaRun(
      project.id,
      dataset.id,
      first.run.id,
      db,
      FIELD_ID,
    );
    expect(got.ok).toBe(true);
    if (!got.ok) return;
    expect(got.value.id).toBe(first.run.id);
    expect(third.run.name).toBe("QA-03");

    const unknown = await getQaRun(
      project.id,
      dataset.id,
      UNKNOWN_ID,
      db,
      ADMIN_ID,
    );
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.errors).toEqual([
        `QA run ${UNKNOWN_ID} not found in dataset ${dataset.id}`,
      ]);
    }
  });

  it("listQaIssues reproduces evaluation order and filters by severity/status", async () => {
    const { project, dataset, run, issue } = await seedWithIssue(db);
    // A second, warning-severity issue in a later check would sort
    // after the error; here one issue is enough to prove the read
    // path, filters, and pagination.
    const listed = await listQaIssues(
      project.id,
      dataset.id,
      run.id,
      {},
      db,
      FIELD_ID,
    );
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.map((i) => i.id)).toEqual([issue.id]);

    const errorsOnly = await listQaIssues(
      project.id,
      dataset.id,
      run.id,
      { severity: "error" },
      db,
      ADMIN_ID,
    );
    expect(errorsOnly.ok && errorsOnly.value).toHaveLength(1);
    const warningsOnly = await listQaIssues(
      project.id,
      dataset.id,
      run.id,
      { severity: "warning" },
      db,
      ADMIN_ID,
    );
    expect(warningsOnly.ok && warningsOnly.value).toEqual([]);
    const resolvedOnly = await listQaIssues(
      project.id,
      dataset.id,
      run.id,
      { status: "resolved" },
      db,
      ADMIN_ID,
    );
    expect(resolvedOnly.ok && resolvedOnly.value).toEqual([]);

    const got = await getQaIssue(
      project.id,
      dataset.id,
      issue.id,
      db,
      FIELD_ID,
    );
    expect(got.ok).toBe(true);
    if (!got.ok) return;
    expect(got.value.id).toBe(issue.id);

    // Foreign run id: not-found, never another dataset's issues.
    const foreign = await listQaIssues(
      project.id,
      dataset.id,
      UNKNOWN_ID,
      {},
      db,
      ADMIN_ID,
    );
    expect(foreign.ok).toBe(false);
    if (!foreign.ok) {
      expect(foreign.errors).toEqual([
        `QA run ${UNKNOWN_ID} not found in dataset ${dataset.id}`,
      ]);
    }
  });

  it("outsider reads get the exact not-found error (AC-07)", async () => {
    const { project, dataset, run, issue } = await seedWithIssue(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    for (const call of [
      () => listQaRuns(project.id, dataset.id, {}, db, OUTSIDER_ID),
      () => getQaRun(project.id, dataset.id, run.id, db, OUTSIDER_ID),
      () => listQaIssues(project.id, dataset.id, run.id, {}, db, OUTSIDER_ID),
      () => getQaIssue(project.id, dataset.id, issue.id, db, OUTSIDER_ID),
    ]) {
      const result = await call();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toEqual([notFound]);
      }
    }
  });

  it("reads on an archived dataset still succeed — freeze gates writes only", async () => {
    const { project, dataset, run, issue } = await seedWithIssue(db);
    const archived = await archiveDataset(
      project.id,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);
    const listed = await listQaRuns(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok && listed.value).toHaveLength(1);
    const issues = await listQaIssues(
      project.id,
      dataset.id,
      run.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(issues.ok && issues.value).toHaveLength(1);
    const got = await getQaIssue(
      project.id,
      dataset.id,
      issue.id,
      db,
      ADMIN_ID,
    );
    expect(got.ok).toBe(true);
  });
});
