/**
 * Sync planner + conflict policy reference tests — SURVEM-PS-10
 * P-02 (§5.2, §5.4, AC-03/AC-04 pure halves). No network, no Dexie:
 * the plan is a pure function of the outbox and the two sides'
 * dataset summaries, so conflict behaviour is proved here before
 * any engine exists.
 */
import { describe, expect, it } from "vitest";
import {
  assessDatasetSync,
  datasetFingerprint,
  isProjectSynced,
  planPush,
  planSync,
  type DatasetConflictInput,
} from "../sync-planner";
import type { SyncOutboxEntry } from "../sync-types";

const PROJECT = "project-1";
let seq = 0;
function intent(
  overrides: Partial<SyncOutboxEntry> = {},
): SyncOutboxEntry {
  seq += 1;
  return {
    id: `intent-${seq}`,
    projectId: PROJECT,
    entity: "points",
    recordId: `record-${seq}`,
    operation: "upsert",
    actorId: "actor-1",
    createdAt: seq,
    attempts: 0,
    ...overrides,
  };
}

describe("planPush", () => {
  it("orders by FK-safe entity order with audit last (§5.2)", () => {
    const plan = planPush(PROJECT, [
      intent({ entity: "auditLog", recordId: "a1" }),
      intent({ entity: "points", recordId: "p1", datasetId: "d1" }),
      intent({ entity: "projects", recordId: PROJECT }),
      intent({ entity: "datasets", recordId: "d1", datasetId: "d1" }),
      intent({ entity: "memberships", recordId: "m1" }),
      intent({ entity: "qaIssues", recordId: "i1", datasetId: "d1" }),
      intent({ entity: "qaRuns", recordId: "r1", datasetId: "d1" }),
    ]);
    expect(plan.batches.map((batch) => batch.entity)).toEqual([
      "projects",
      "memberships",
      "datasets",
      "points",
      "qaRuns",
      "qaIssues",
      "auditLog",
    ]);
  });

  it("collapses repeated intents per record, keeping every intent id (D-109)", () => {
    const first = intent({ recordId: "p1", datasetId: "d1", datasetVersion: 2 });
    const second = intent({ recordId: "p1", datasetId: "d1", datasetVersion: 3 });
    const plan = planPush(PROJECT, [first, second]);
    expect(plan.batches).toHaveLength(1);
    expect(plan.batches[0].items).toHaveLength(1);
    expect(plan.batches[0].items[0].outboxIds).toEqual([first.id, second.id]);
    expect(plan.batches[0].items[0].datasetVersion).toBe(3);
    expect(plan.pending.totalRecords).toBe(1);
    expect(plan.pending.totalIntents).toBe(2);
    expect(plan.pending.recordsByEntity.points).toBe(1);
  });

  it("add-then-remove membership pushes as a delete, never a zombie upsert", () => {
    const plan = planPush(PROJECT, [
      intent({ entity: "memberships", recordId: "m1" }),
      intent({
        entity: "memberships",
        recordId: "m1",
        operation: "membership-delete",
        membershipUserId: "user-9",
      }),
    ]);
    expect(plan.batches).toHaveLength(1);
    expect(plan.batches[0].operation).toBe("membership-delete");
    expect(plan.batches[0].items[0].membershipUserId).toBe("user-9");
  });

  it("batches at 500 by default and honours a smaller batch size (D-117)", () => {
    const many = Array.from({ length: 1200 }, (_, i) =>
      intent({ recordId: `p${i}`, datasetId: "d1" }),
    );
    const plan = planPush(PROJECT, many);
    expect(plan.batches.map((batch) => batch.items.length)).toEqual([
      500, 500, 200,
    ]);
    expect(planPush(PROJECT, many.slice(0, 5), 2).batches).toHaveLength(3);
  });

  it("excludes other projects' intents by name (AC-03 isolation)", () => {
    const foreign = intent({ projectId: "project-2", recordId: "p9" });
    const plan = planPush(PROJECT, [foreign, intent({ recordId: "p1" })]);
    expect(plan.pending.totalRecords).toBe(1);
    expect(plan.excluded).toEqual([
      {
        outboxId: foreign.id,
        reason: expect.stringContaining("project-2"),
      },
    ]);
  });

  it("empty outbox is a declared zero plan, not an error (§5.8)", () => {
    const plan = planPush(PROJECT, []);
    expect(plan.batches).toEqual([]);
    expect(plan.pending.totalRecords).toBe(0);
  });
});

function conflictInput(
  overrides: Partial<DatasetConflictInput> = {},
): DatasetConflictInput {
  return {
    datasetId: "d1",
    localVersion: 5,
    cloudVersion: 5,
    lastSyncedVersion: 5,
    hasPendingLocal: false,
    ...overrides,
  };
}

describe("assessDatasetSync (D-110: version is the conflict unit)", () => {
  it("in-sync when neither side moved", () => {
    expect(assessDatasetSync(conflictInput()).decision).toBe("in-sync");
  });

  it("push when only local moved; pull when only cloud moved", () => {
    expect(
      assessDatasetSync(conflictInput({ localVersion: 6, hasPendingLocal: true }))
        .decision,
    ).toBe("push");
    expect(
      assessDatasetSync(conflictInput({ cloudVersion: 6 })).decision,
    ).toBe("pull");
  });

  it("conflict when both sides moved — no last-writer-wins (AC-04)", () => {
    const result = assessDatasetSync(
      conflictInput({ localVersion: 6, cloudVersion: 7, hasPendingLocal: true }),
    );
    expect(result.decision).toBe("conflict");
    expect(result.reason).toContain("FR-05");
  });

  it("metadata fingerprint movement counts even at equal version (§5.4)", () => {
    const base = conflictInput({
      localFingerprint: "aaa",
      cloudFingerprint: "bbb",
      lastSyncedFingerprint: "ccc",
    });
    expect(assessDatasetSync(base).decision).toBe("conflict");
    expect(
      assessDatasetSync({ ...base, localFingerprint: "ccc" }).decision,
    ).toBe("pull");
    expect(
      assessDatasetSync({ ...base, cloudFingerprint: "ccc" }).decision,
    ).toBe("push");
  });

  it("new local dataset pushes; vanished cloud copy conflicts", () => {
    expect(
      assessDatasetSync(
        conflictInput({ cloudVersion: null, lastSyncedVersion: null }),
      ).decision,
    ).toBe("push");
    expect(
      assessDatasetSync(conflictInput({ cloudVersion: null })).decision,
    ).toBe("conflict");
    expect(
      assessDatasetSync(conflictInput({ localVersion: null })).decision,
    ).toBe("local-missing");
  });

  it("cloud version below last-synced conflicts (cloud went backwards)", () => {
    expect(
      assessDatasetSync(conflictInput({ cloudVersion: 4 })).decision,
    ).toBe("conflict");
  });

  it("never-synced same-id datasets conflict unless provably identical (§5.8)", () => {
    expect(
      assessDatasetSync(conflictInput({ lastSyncedVersion: null })).decision,
    ).toBe("conflict");
    expect(
      assessDatasetSync(
        conflictInput({
          lastSyncedVersion: null,
          localFingerprint: "same",
          cloudFingerprint: "same",
        }),
      ).decision,
    ).toBe("in-sync");
  });
});

describe("planSync + fingerprint + synced definition", () => {
  it("holds back conflicted datasets' records; the rest proceeds (FR-05)", () => {
    const plan = planSync({
      projectId: PROJECT,
      outbox: [
        intent({ recordId: "p-conflicted", datasetId: "d1" }),
        intent({ recordId: "p-fine", datasetId: "d2" }),
        intent({ entity: "projects", recordId: PROJECT }),
      ],
      datasets: [
        conflictInput({ datasetId: "d1", localVersion: 6, cloudVersion: 7, hasPendingLocal: true }),
        conflictInput({ datasetId: "d2", localVersion: 6, hasPendingLocal: true }),
      ],
    });
    expect(plan.assessments.map((a) => a.decision)).toEqual(["conflict", "push"]);
    expect(plan.heldBack).toEqual([
      { entity: "points", recordId: "p-conflicted", datasetId: "d1" },
    ]);
    const pushed = plan.push.batches.flatMap((batch) =>
      batch.items.map((item) => item.recordId),
    );
    expect(pushed).toEqual([PROJECT, "p-fine"]);
  });

  it("fingerprint is stable, metadata-sensitive, version/clock-blind", () => {
    const dataset = {
      name: "Field A",
      type: "field" as const,
      status: "active" as const,
      ownerId: "actor-1",
      source: { kind: "total-station" },
    };
    const counts = {
      points: 3, observations: 0, imports: 0, traverses: 0, levelingRuns: 0,
      qaRuns: 0, qaIssues: 0, exports: 0, reports: 0, reviewRecords: 0,
      stakeoutRuns: 0, surfaces: 0, volumes: 0, pointClouds: 0, cloudProducts: 0, fieldChecks: 0,
    };
    expect(datasetFingerprint(dataset, counts)).toBe(
      datasetFingerprint({ ...dataset }, { ...counts }),
    );
    expect(datasetFingerprint({ ...dataset, name: "Field B" }, counts)).not.toBe(
      datasetFingerprint(dataset, counts),
    );
    expect(datasetFingerprint(dataset, { ...counts, points: 4 })).not.toBe(
      datasetFingerprint(dataset, counts),
    );
  });

  it("synced means zero pending and no conflict — never rounded up (§5.1.4)", () => {
    const state = {
      id: PROJECT,
      projectId: PROJECT,
      datasets: [
        { datasetId: "d1", lastSyncedVersion: 5, fingerprint: "fp-5" },
      ],
      updatedAt: 1,
    };
    expect(isProjectSynced(state, [], PROJECT)).toBe(true);
    expect(isProjectSynced(state, [intent({})], PROJECT)).toBe(false);
    expect(isProjectSynced(undefined, [], PROJECT)).toBe(false);
    expect(
      isProjectSynced(
        {
          ...state,
          datasets: [
            {
              datasetId: "d1",
              lastSyncedVersion: 5,
              fingerprint: "fp-5",
              conflict: {
                localVersion: 6,
                cloudVersion: 7,
                lastSyncedVersion: 5,
                detectedAt: 2,
              },
            },
          ],
        },
        [],
        PROJECT,
      ),
    ).toBe(false);
  });
});
