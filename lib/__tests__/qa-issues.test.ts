/**
 * QA issue resolution + read tests — SURVEM-PS-06 P-03
 * (§6.3, D-59/D-60/D-61).
 *
 * `resolveQaIssue` moves one issue's status with note/who/when;
 * content never edits and the dataset version never moves.
 * Freeze + membership/role are re-checked INSIDE the transaction
 * (PS-04 P-07 M2 pattern). The read paths live in
 * qa-reads.test.ts (500-line rule).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset } from "../datasets";
import type { SurvemDb } from "../db";
import { changeMemberRole, removeMember } from "../memberships";
import { resolveQaIssue } from "../qa-runs";
import { UNKNOWN_ID, createTestDb, destroyTestDb } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
} from "./permissions-helpers";
import {
  ARCHIVED_DATASET,
  RESOLVE_DENIED,
  datasetNotFound,
  datasetVersion,
  seedQaDataset,
  seedWithIssue,
  withMidWriteInterference,
} from "./qa-runs-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("resolveQaIssue — lifecycle (D-59)", () => {
  it("open → acknowledged → resolved records note/who/when; content immutable; no bump", async () => {
    const { project, dataset, issue } = await seedWithIssue(db);
    const versionBefore = await datasetVersion(db, project.id, dataset.id);

    const acknowledged = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "acknowledged", note: "  looking into it  " },
      db,
      ENGINEER_ID,
    );
    expect(acknowledged.ok).toBe(true);
    if (!acknowledged.ok) return;
    expect(acknowledged.value.status).toBe("acknowledged");
    expect(acknowledged.value.resolutionNote).toBe("looking into it");
    expect(acknowledged.value.resolvedBy).toBe(ENGINEER_ID);
    expect(acknowledged.value.resolvedAt).toBeGreaterThan(0);
    // Content carried over untouched (D-59).
    expect(acknowledged.value.checkId).toBe(issue.checkId);
    expect(acknowledged.value.severity).toBe(issue.severity);
    expect(acknowledged.value.affected).toEqual(issue.affected);
    expect(acknowledged.value.measured).toEqual(issue.measured);
    expect(acknowledged.value.createdAt).toBe(issue.createdAt);

    const resolved = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "resolved", note: "accepted as-is" },
      db,
      ADMIN_ID,
    );
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.value.status).toBe("resolved");
    expect(resolved.value.resolutionNote).toBe("accepted as-is");
    expect(resolved.value.resolvedBy).toBe(ADMIN_ID);
    expect(resolved.value.resolvedAt).toBeGreaterThanOrEqual(
      acknowledged.value.resolvedAt as number,
    );
    // Persisted, and the dataset version never moved (D-61).
    const stored = await db.qaIssues.get(issue.id);
    expect(stored?.status).toBe("resolved");
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );
  });

  it("open → resolved directly; reopening works; blank note clears the last note", async () => {
    const { project, dataset, issue } = await seedWithIssue(db);
    const resolved = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "resolved", note: "documented" },
      db,
      ADMIN_ID,
    );
    expect(resolved.ok).toBe(true);

    const reopened = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "open" },
      db,
      ADMIN_ID,
    );
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.status).toBe("open");
    // The note belonged to the previous move; it does not linger.
    expect(reopened.value.resolutionNote).toBeUndefined();
    expect(reopened.value.resolvedBy).toBe(ADMIN_ID);
  });

  it("same-status move is a named error, never a silent no-op", async () => {
    const { project, dataset, issue } = await seedWithIssue(db);
    const result = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "open", note: "still open" },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual(["QA issue is already open"]);
    }
    const stored = await db.qaIssues.get(issue.id);
    expect(stored?.status).toBe("open");
    expect(stored?.resolutionNote).toBeUndefined();
  });

  it("unknown issue and foreign-dataset issue read as not-found", async () => {
    const { project, dataset, issue } = await seedWithIssue(db);
    const unknown = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: UNKNOWN_ID, status: "resolved" },
      db,
      ADMIN_ID,
    );
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.errors).toEqual([
        `QA issue ${UNKNOWN_ID} not found in dataset ${dataset.id}`,
      ]);
    }
    // The real issue addressed through another dataset of the same
    // project: still not-found, never resolved across scope.
    const other = await seedQaDataset(db);
    const crossed = await resolveQaIssue(
      other.project.id,
      other.dataset.id,
      { issueId: issue.id, status: "resolved" },
      db,
      ADMIN_ID,
    );
    expect(crossed.ok).toBe(false);
    if (!crossed.ok) {
      expect(crossed.errors).toEqual([
        `QA issue ${issue.id} not found in dataset ${other.dataset.id}`,
      ]);
    }
    expect((await db.qaIssues.get(issue.id))?.status).toBe("open");
  });

  it("field is denied, outsider gets exact not-found (AC-07)", async () => {
    const { project, dataset, issue } = await seedWithIssue(db);
    const asField = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "resolved" },
      db,
      FIELD_ID,
    );
    expect(asField.ok).toBe(false);
    if (!asField.ok) {
      expect(asField.errors).toEqual([RESOLVE_DENIED]);
    }
    const asOutsider = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "resolved" },
      db,
      OUTSIDER_ID,
    );
    expect(asOutsider.ok).toBe(false);
    if (!asOutsider.ok) {
      expect(asOutsider.errors).toEqual([
        datasetNotFound(project.id, dataset.id),
      ]);
    }
    expect((await db.qaIssues.get(issue.id))?.status).toBe("open");
  });

  it("archived dataset freezes resolution with the exact F-08 error (AC-05)", async () => {
    const { project, dataset, issue } = await seedWithIssue(db);
    const archived = await archiveDataset(
      project.id,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);
    const frozen = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "resolved" },
      db,
      ADMIN_ID,
    );
    expect(frozen.ok).toBe(false);
    if (!frozen.ok) {
      expect(frozen.errors).toEqual([ARCHIVED_DATASET]);
    }
    expect((await db.qaIssues.get(issue.id))?.status).toBe("open");
  });
});

describe("resolveQaIssue — in-transaction re-checks (PS-04 P-07 M2)", () => {
  it("membership removal mid-write is caught: exact not-found, status unmoved", async () => {
    const { project, dataset, issue } = await seedWithIssue(db);
    const result = await withMidWriteInterference(
      db,
      async () => {
        const removed = await removeMember(
          project.id,
          ENGINEER_ID,
          db,
          ADMIN_ID,
        );
        expect(removed.ok).toBe(true);
      },
      () =>
        resolveQaIssue(
          project.id,
          dataset.id,
          { issueId: issue.id, status: "resolved" },
          db,
          ENGINEER_ID,
        ),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([
        datasetNotFound(project.id, dataset.id),
      ]);
    }
    expect((await db.qaIssues.get(issue.id))?.status).toBe("open");
  });

  it("demotion mid-write is caught: exact denial, status unmoved", async () => {
    const { project, dataset, issue } = await seedWithIssue(db);
    const result = await withMidWriteInterference(
      db,
      async () => {
        const demoted = await changeMemberRole(
          project.id,
          ENGINEER_ID,
          "field",
          db,
          ADMIN_ID,
        );
        expect(demoted.ok).toBe(true);
      },
      () =>
        resolveQaIssue(
          project.id,
          dataset.id,
          { issueId: issue.id, status: "resolved" },
          db,
          ENGINEER_ID,
        ),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([RESOLVE_DENIED]);
    }
    expect((await db.qaIssues.get(issue.id))?.status).toBe("open");
  });

  it("dataset archive mid-write is caught: exact F-08 error, status unmoved", async () => {
    const { project, dataset, issue } = await seedWithIssue(db);
    const result = await withMidWriteInterference(
      db,
      async () => {
        const archived = await archiveDataset(
          project.id,
          dataset.id,
          db,
          ADMIN_ID,
        );
        expect(archived.ok).toBe(true);
      },
      () =>
        resolveQaIssue(
          project.id,
          dataset.id,
          { issueId: issue.id, status: "resolved" },
          db,
          ADMIN_ID,
        ),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([ARCHIVED_DATASET]);
    }
    expect((await db.qaIssues.get(issue.id))?.status).toBe("open");
  });
});
