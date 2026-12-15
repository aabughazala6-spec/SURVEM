/**
 * PS-15 app layer (D-184–D-187, D-191): save flow with
 * audit + outbox, role gating, immutable snapshot, stale
 * derivation, archived freeze, design approval mark.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { approveReview, submitReview } from "../review-records";
import {
  computeStakeoutPreview,
  getStakeoutRun,
  listStakeoutRuns,
  saveStakeoutRun,
} from "../stakeout-runs";
import { STAKEOUT_DEFAULT_TOLERANCES } from "../stakeout-types";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
  TEST_CRS,
  addMemberAs,
  makeDatasetAs,
  makeProjectAs,
} from "./permissions-helpers";
import { savedRun } from "./qa-runs-helpers";

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

interface Seeded {
  projectId: string;
  designId: string;
  asBuiltId: string;
}

async function seed(): Promise<Seeded> {
  const project = await makeProjectAs(db, ADMIN_ID);
  await addMemberAs(db, project.id, ADMIN_ID, ENGINEER_ID, "engineer");
  await addMemberAs(db, project.id, ADMIN_ID, FIELD_ID, "field");
  const design = await makeDatasetAs(
    db, project.id, ADMIN_ID, "Design", "design", TEST_CRS,
  );
  const asBuilt = await makeDatasetAs(
    db, project.id, ADMIN_ID, "AsBuilt", "as-built", TEST_CRS,
  );
  await makePoint(db, project.id, design.id, "A1", {}, ADMIN_ID);
  await makePoint(db, project.id, design.id, "A2", {}, ADMIN_ID);
  await makePoint(
    db, project.id, asBuilt.id, "a1",
    { easting: 500_000.01, elevation: 100.005 }, ENGINEER_ID,
  );
  await makePoint(
    db, project.id, asBuilt.id, "A2",
    { easting: 500_000.09 }, ENGINEER_ID,
  );
  await makePoint(db, project.id, asBuilt.id, "X9", {}, ENGINEER_ID);
  return { projectId: project.id, designId: design.id, asBuiltId: asBuilt.id };
}

describe("stakeout save flow (D-185/D-186)", () => {
  it("engineer saves an immutable run with audit + outbox", async () => {
    const { projectId, designId, asBuiltId } = await seed();
    const saved = await saveStakeoutRun(
      projectId, designId, asBuiltId,
      STAKEOUT_DEFAULT_TOLERANCES, db, ENGINEER_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const run = saved.value;
    expect(run.datasetId).toBe(asBuiltId);
    expect(run.designDatasetId).toBe(designId);
    expect(run.summary.matchedCount).toBe(2);
    expect(run.summary.outsideCount).toBe(1);
    expect(run.summary.verdict).toBe("outside");
    expect(run.unmatchedAsBuiltCodes).toEqual(["X9"]);
    expect(run.designApproval.status).toBe("unapproved");
    expect(run.createdBy).toBe(ENGINEER_ID);

    const stored = await db.stakeoutRuns.get(run.id);
    expect(stored).toEqual(run);
    const audit = await db.auditLog
      .where("action")
      .equals("stakeout.save")
      .toArray();
    expect(audit).toHaveLength(1);
    expect(audit[0]?.recordId).toBe(run.id);
    expect(audit[0]?.actorId).toBe(ENGINEER_ID);
    const outbox = await db.syncOutbox.toArray();
    expect(
      outbox.some(
        (row) => row.entity === "stakeoutRuns" && row.recordId === run.id,
      ),
    ).toBe(true);
  });

  it("field computes and views but cannot save (D-187)", async () => {
    const { projectId, designId, asBuiltId } = await seed();
    const preview = await computeStakeoutPreview(
      projectId, designId, asBuiltId,
      STAKEOUT_DEFAULT_TOLERANCES, db, FIELD_ID,
    );
    expect(preview.ok).toBe(true);
    const refused = await saveStakeoutRun(
      projectId, designId, asBuiltId,
      STAKEOUT_DEFAULT_TOLERANCES, db, FIELD_ID,
    );
    expect(refused.ok).toBe(false);
    expect(await db.stakeoutRuns.count()).toBe(0);

    const saved = await saveStakeoutRun(
      projectId, designId, asBuiltId,
      STAKEOUT_DEFAULT_TOLERANCES, db, ADMIN_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const viewed = await getStakeoutRun(
      projectId, asBuiltId, saved.value.id, db, FIELD_ID,
    );
    expect(viewed.ok).toBe(true);
    const outsider = await listStakeoutRuns(
      projectId, asBuiltId, {}, db, OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
  });

  it("version movement marks the run stale, snapshot unchanged", async () => {
    const { projectId, designId, asBuiltId } = await seed();
    const saved = await saveStakeoutRun(
      projectId, designId, asBuiltId,
      STAKEOUT_DEFAULT_TOLERANCES, db, ADMIN_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const before = await getStakeoutRun(
      projectId, asBuiltId, saved.value.id, db, ADMIN_ID,
    );
    expect(before.ok && before.value.stale).toBe(false);

    await makePoint(db, projectId, asBuiltId, "NEW", {}, ENGINEER_ID);
    const after = await getStakeoutRun(
      projectId, asBuiltId, saved.value.id, db, ADMIN_ID,
    );
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(after.value.stale).toBe(true);
    expect(after.value.run).toEqual(saved.value);
    expect(after.value.currentAsBuiltVersion).toBeGreaterThan(
      saved.value.datasetVersion,
    );
  });

  it("approved design carries its proof mark on the run (D-184)", async () => {
    const { projectId, designId, asBuiltId } = await seed();
    await savedRun(db, projectId, designId, `QA-${Date.now()}`);
    const submitted = await submitReview(
      projectId, designId, null, db, ENGINEER_ID,
    );
    expect(submitted.ok).toBe(true);
    const approved = await approveReview(
      projectId, designId, null, db, ADMIN_ID,
    );
    expect(approved.ok).toBe(true);

    const saved = await saveStakeoutRun(
      projectId, designId, asBuiltId,
      STAKEOUT_DEFAULT_TOLERANCES, db, ENGINEER_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.designApproval.status).toBe("approved");
    expect(saved.value.designApproval.datasetVersion).toBe(
      saved.value.designDatasetVersion,
    );
    expect(saved.value.designApproval.approvedBy).toBe(ADMIN_ID);
  });

  it("archived dataset freezes new runs, history stays readable (D-191)", async () => {
    const { projectId, designId, asBuiltId } = await seed();
    const saved = await saveStakeoutRun(
      projectId, designId, asBuiltId,
      STAKEOUT_DEFAULT_TOLERANCES, db, ADMIN_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    await db.datasets.update(asBuiltId, { status: "archived" });
    const refused = await saveStakeoutRun(
      projectId, designId, asBuiltId,
      STAKEOUT_DEFAULT_TOLERANCES, db, ADMIN_ID,
    );
    expect(refused.ok).toBe(false);
    const history = await listStakeoutRuns(
      projectId, asBuiltId, {}, db, ADMIN_ID,
    );
    expect(history.ok).toBe(true);
    if (!history.ok) return;
    expect(history.value).toHaveLength(1);
    expect(history.value[0]?.archived).toBe(true);
  });

  it("foreign design dataset is not-found, never leaked", async () => {
    const { projectId, asBuiltId } = await seed();
    const other = await seed();
    const refused = await saveStakeoutRun(
      projectId, other.designId, asBuiltId,
      STAKEOUT_DEFAULT_TOLERANCES, db, ADMIN_ID,
    );
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.errors.join(" ")).toContain("not found");
  });
});
