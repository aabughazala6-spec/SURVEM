/**
 * QA permissions scope tests — SURVEM-PS-06 P-05 (§6.5, §7,
 * AC-07).
 *
 * The run/issue reads (`listQaRuns` / `getQaRun` / `listQaIssues`
 * / `getQaIssue`) × every role, cross-project and cross-dataset
 * isolation (AC-03), and reads on an archived dataset (reads are
 * never frozen — the freeze gates writes, not reads). The
 * evaluate/save/resolve matrix lives in qa-permissions.test.ts;
 * the mid-write race tests (removal / demotion / archive between
 * the pre-transaction gates and the transaction, PS-04 P-07 M2
 * pattern) live in qa-runs-save.test.ts / qa-issues.test.ts and
 * now assert the named `saveQaRun` / `resolveQaIssue` denials.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset } from "../datasets";
import type { SurvemDb } from "../db";
import { DEFAULT_QA_PARAMETERS } from "../qa-types";
import {
  getQaIssue,
  getQaRun,
  listQaIssues,
  listQaRuns,
  resolveQaIssue,
  runQaQc,
  saveQaRun,
} from "../qa-runs";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
  makeDatasetAs,
  makeProjectAs,
} from "./permissions-helpers";
import { datasetNotFound } from "./qa-permissions-helpers";
import {
  evaluatedRun,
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

describe("list/get runs and issues matrix (§6.5, AC-07)", () => {
  it("admin, engineer and field may list and get runs and issues; outsider and anonymous get the exact not-found error", async () => {
    const { project, dataset, run, issue } = await seedWithIssue(db);
    const notFound = datasetNotFound(project.id, dataset.id);

    for (const actor of [ADMIN_ID, ENGINEER_ID, FIELD_ID]) {
      const listedRuns = await listQaRuns(
        project.id,
        dataset.id,
        {},
        db,
        actor,
      );
      expect(listedRuns.ok).toBe(true);
      if (!listedRuns.ok) return;
      expect(listedRuns.value.map((r) => r.id)).toEqual([run.id]);

      const gotRun = await getQaRun(
        project.id,
        dataset.id,
        run.id,
        db,
        actor,
      );
      expect(gotRun.ok).toBe(true);
      if (!gotRun.ok) return;
      expect(gotRun.value.id).toBe(run.id);
      expect(gotRun.value.name).toBe("QA-01");

      const listedIssues = await listQaIssues(
        project.id,
        dataset.id,
        run.id,
        {},
        db,
        actor,
      );
      expect(listedIssues.ok).toBe(true);
      if (!listedIssues.ok) return;
      expect(listedIssues.value.map((i) => i.id)).toEqual([issue.id]);

      const gotIssue = await getQaIssue(
        project.id,
        dataset.id,
        issue.id,
        db,
        actor,
      );
      expect(gotIssue.ok).toBe(true);
      if (!gotIssue.ok) return;
      expect(gotIssue.value.id).toBe(issue.id);
    }

    for (const actor of [OUTSIDER_ID, undefined]) {
      for (const call of [
        () => listQaRuns(project.id, dataset.id, {}, db, actor),
        () => getQaRun(project.id, dataset.id, run.id, db, actor),
        () => listQaIssues(project.id, dataset.id, run.id, {}, db, actor),
        () => getQaIssue(project.id, dataset.id, issue.id, db, actor),
      ]) {
        const result = await call();
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.errors).toEqual([notFound]);
        }
      }
    }
  });

  it("a run/issue from another dataset is invisible: empty list, not-found on get and on the issue list", async () => {
    const { project, dataset, run, issue } = await seedWithIssue(db);
    const other = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
    );
    expect(other.id).not.toBe(dataset.id);

    const listed = await listQaRuns(project.id, other.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value).toEqual([]);

    const gotRun = await getQaRun(
      project.id,
      other.id,
      run.id,
      db,
      ADMIN_ID,
    );
    expect(gotRun.ok).toBe(false);
    if (!gotRun.ok) {
      expect(gotRun.errors).toEqual([
        `QA run ${run.id} not found in dataset ${other.id}`,
      ]);
    }

    const listedIssues = await listQaIssues(
      project.id,
      other.id,
      run.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(listedIssues.ok).toBe(false);
    if (!listedIssues.ok) {
      expect(listedIssues.errors).toEqual([
        `QA run ${run.id} not found in dataset ${other.id}`,
      ]);
    }

    const gotIssue = await getQaIssue(
      project.id,
      other.id,
      issue.id,
      db,
      ADMIN_ID,
    );
    expect(gotIssue.ok).toBe(false);
    if (!gotIssue.ok) {
      expect(gotIssue.errors).toEqual([
        `QA issue ${issue.id} not found in dataset ${other.id}`,
      ]);
    }
  });

  it("a dataset in another project is invisible at every QA call", async () => {
    const { project, dataset, run, issue } = await seedWithIssue(db);
    const computed = await evaluatedRun(db, project.id, dataset.id);
    const otherProject = await makeProjectAs(db, "user-admin-2", "Project B");
    const notFound = datasetNotFound(otherProject.id, dataset.id);

    for (const call of [
      () =>
        runQaQc(
          otherProject.id,
          dataset.id,
          DEFAULT_QA_PARAMETERS,
          db,
          ADMIN_ID,
        ),
      () =>
        saveQaRun(
          otherProject.id,
          dataset.id,
          { run: computed, name: "QA-X" },
          db,
          ADMIN_ID,
        ),
      () =>
        resolveQaIssue(
          otherProject.id,
          dataset.id,
          { issueId: issue.id, status: "resolved" },
          db,
          ADMIN_ID,
        ),
      () => listQaRuns(otherProject.id, dataset.id, {}, db, ADMIN_ID),
      () => getQaRun(otherProject.id, dataset.id, run.id, db, ADMIN_ID),
      () =>
        listQaIssues(otherProject.id, dataset.id, run.id, {}, db, ADMIN_ID),
      () => getQaIssue(otherProject.id, dataset.id, issue.id, db, ADMIN_ID),
    ]) {
      const result = await call();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toEqual([notFound]);
      }
    }

    // The cross-project attempts wrote nothing.
    expect(await db.qaRuns.count()).toBe(1);
    expect((await db.qaIssues.get(issue.id))?.status).toBe("open");
  });

  it("reads are never frozen: an archived dataset still evaluates, lists and gets", async () => {
    const { project, dataset, run, issue } = await seedWithIssue(db);
    expect(
      (await archiveDataset(project.id, dataset.id, db, ADMIN_ID)).ok,
    ).toBe(true);

    const evaluated = await runQaQc(
      project.id,
      dataset.id,
      DEFAULT_QA_PARAMETERS,
      db,
      FIELD_ID,
    );
    expect(evaluated.ok).toBe(true);

    const listedRuns = await listQaRuns(
      project.id,
      dataset.id,
      {},
      db,
      FIELD_ID,
    );
    expect(listedRuns.ok).toBe(true);
    if (listedRuns.ok) {
      expect(listedRuns.value.map((r) => r.id)).toEqual([run.id]);
    }

    const gotRun = await getQaRun(
      project.id,
      dataset.id,
      run.id,
      db,
      FIELD_ID,
    );
    expect(gotRun.ok).toBe(true);

    const listedIssues = await listQaIssues(
      project.id,
      dataset.id,
      run.id,
      {},
      db,
      FIELD_ID,
    );
    expect(listedIssues.ok).toBe(true);
    if (listedIssues.ok) {
      expect(listedIssues.value.map((i) => i.id)).toEqual([issue.id]);
    }

    const gotIssue = await getQaIssue(
      project.id,
      dataset.id,
      issue.id,
      db,
      FIELD_ID,
    );
    expect(gotIssue.ok).toBe(true);
  });

  it("a clean dataset's reads stay empty for every member role", async () => {
    const { project, dataset } = await seedQaDataset(db);
    for (const actor of [ADMIN_ID, ENGINEER_ID, FIELD_ID]) {
      const listed = await listQaRuns(
        project.id,
        dataset.id,
        {},
        db,
        actor,
      );
      expect(listed.ok).toBe(true);
      if (!listed.ok) return;
      expect(listed.value).toEqual([]);
    }
  });
});
