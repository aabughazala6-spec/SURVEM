/**
 * Map permissions scope tests — SURVEM-PS-08 P-05 (§6.5,
 * D-85, AC-03/AC-07).
 *
 * Cross-dataset and cross-project isolation, archived
 * dataset/project reads, and membership revocation between
 * loads — on BOTH map operations (`loadMapSnapshot` and
 * `checkMapSnapshotFreshness`), with EXACT error strings.
 * Archiving never refuses a map read (invariant 4: the freeze
 * gates writes, not reads) and there is no freeze error in
 * PS-08 for P-05 to introduce; the `viewMap` gate still
 * applies on an archived dataset/project, so a non-member
 * still gets exactly the dataset not-found error. The role
 * matrix itself lives in map-permissions.test.ts.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset } from "../datasets";
import type { SurvemDb } from "../db";
import {
  checkMapSnapshotFreshness,
  loadMapSnapshot,
} from "../map-data";
import { removeMember } from "../memberships";
import { archiveProject } from "../projects";
import {
  TEST_CRS,
  UNKNOWN_ID,
  createTestDb,
  destroyTestDb,
  makePoint,
} from "./db-helpers";
import {
  datasetVersion,
  loadedSnapshot,
  seedMapDataset,
} from "./map-data-helpers";
import { datasetNotFound } from "./map-permissions-helpers";
import {
  ADMIN_ID,
  FIELD_ID,
  OUTSIDER_ID,
  makeDatasetAs,
  makeProjectAs,
} from "./permissions-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("cross-dataset and cross-project isolation (AC-03)", () => {
  it("a snapshot holds only its own dataset's points, never a sibling's", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const other = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    await makePoint(db, project.id, other.id, "B1", {}, ADMIN_ID);

    const a = await loadedSnapshot(db, project.id, dataset.id, FIELD_ID);
    expect(a.snapshot.points.map((p) => p.code).sort()).toEqual([
      "A1",
      "A2",
      "A3",
    ]);
    expect(a.context.totalLoaded).toBe(3);

    const b = await loadedSnapshot(db, project.id, other.id, FIELD_ID);
    expect(b.snapshot.points.map((p) => p.code)).toEqual(["B1"]);
    expect(b.context.totalLoaded).toBe(1);
  });

  it("a dataset id addressed under another project is the exact not-found error on both map calls", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const otherProject = await makeProjectAs(db, ADMIN_ID, "Other Project");
    const notFound = datasetNotFound(otherProject.id, dataset.id);
    const { snapshot } = await loadedSnapshot(
      db,
      project.id,
      dataset.id,
    );

    // Admin is a member of both projects — the dataset simply
    // does not exist under the other one, and the error says
    // exactly that and nothing more.
    const loaded = await loadMapSnapshot(
      otherProject.id,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(loaded).toEqual({ ok: false, errors: [notFound] });

    const checked = await checkMapSnapshotFreshness(
      otherProject.id,
      dataset.id,
      snapshot,
      db,
      ADMIN_ID,
    );
    expect(checked).toEqual({ ok: false, errors: [notFound] });
  });

  it("membership is per project: a member here is a non-member there", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const otherProject = await makeProjectAs(db, ADMIN_ID, "Other Project");
    const otherDataset = await makeDatasetAs(
      db,
      otherProject.id,
      ADMIN_ID,
      "Dataset C",
      "field",
      TEST_CRS,
    );
    const notFound = datasetNotFound(otherProject.id, otherDataset.id);
    const { snapshot } = await loadedSnapshot(
      db,
      project.id,
      dataset.id,
    );

    // Field belongs to the seeded project, not to Other
    // Project: both calls answer exactly as for a missing
    // dataset, leaking neither its existence nor its points.
    const loaded = await loadMapSnapshot(
      otherProject.id,
      otherDataset.id,
      db,
      FIELD_ID,
    );
    expect(loaded).toEqual({ ok: false, errors: [notFound] });

    const checked = await checkMapSnapshotFreshness(
      otherProject.id,
      otherDataset.id,
      snapshot,
      db,
      FIELD_ID,
    );
    expect(checked).toEqual({ ok: false, errors: [notFound] });

    // The same dataset loads for its own project's admin.
    const own = await loadedSnapshot(
      db,
      otherProject.id,
      otherDataset.id,
      ADMIN_ID,
    );
    expect(own.context.totalLoaded).toBe(0);
  });

  it("a missing dataset fails identically to a non-member on both calls", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const notFound = datasetNotFound(project.id, UNKNOWN_ID);
    const { snapshot } = await loadedSnapshot(
      db,
      project.id,
      dataset.id,
    );

    const loaded = await loadMapSnapshot(
      project.id,
      UNKNOWN_ID,
      db,
      ADMIN_ID,
    );
    expect(loaded).toEqual({ ok: false, errors: [notFound] });

    const checked = await checkMapSnapshotFreshness(
      project.id,
      UNKNOWN_ID,
      snapshot,
      db,
      ADMIN_ID,
    );
    expect(checked).toEqual({ ok: false, errors: [notFound] });
  });
});

describe("archived dataset/project reads (invariant 4)", () => {
  it("load and freshness stay allowed for Field on an archived dataset — no freeze error — while a non-member still gets the exact not-found error", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const versionBefore = await datasetVersion(
      db,
      project.id,
      dataset.id,
    );

    const archived = await archiveDataset(
      project.id,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);

    const { snapshot, context } = await loadedSnapshot(
      db,
      project.id,
      dataset.id,
      FIELD_ID,
    );
    expect(context.totalLoaded).toBe(3);

    const checked = await checkMapSnapshotFreshness(
      project.id,
      dataset.id,
      snapshot,
      db,
      FIELD_ID,
    );
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.value.stale).toBe(false);

    // The gate still applies: archiving changes who may write,
    // never who may read — and never leaks to a non-member.
    const outsiderLoad = await loadMapSnapshot(
      project.id,
      dataset.id,
      db,
      OUTSIDER_ID,
    );
    expect(outsiderLoad).toEqual({ ok: false, errors: [notFound] });
    const outsiderCheck = await checkMapSnapshotFreshness(
      project.id,
      dataset.id,
      snapshot,
      db,
      OUTSIDER_ID,
    );
    expect(outsiderCheck).toEqual({ ok: false, errors: [notFound] });

    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );
  });

  it("load and freshness stay allowed for Field on an archived project, while a non-member still gets the exact not-found error", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const notFound = datasetNotFound(project.id, dataset.id);

    const archived = await archiveProject(project.id, db, ADMIN_ID);
    expect(archived.ok).toBe(true);

    const { snapshot, context } = await loadedSnapshot(
      db,
      project.id,
      dataset.id,
      FIELD_ID,
    );
    expect(context.totalLoaded).toBe(3);

    const checked = await checkMapSnapshotFreshness(
      project.id,
      dataset.id,
      snapshot,
      db,
      FIELD_ID,
    );
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.value.stale).toBe(false);

    const outsiderLoad = await loadMapSnapshot(
      project.id,
      dataset.id,
      db,
      OUTSIDER_ID,
    );
    expect(outsiderLoad).toEqual({ ok: false, errors: [notFound] });
    const outsiderCheck = await checkMapSnapshotFreshness(
      project.id,
      dataset.id,
      snapshot,
      db,
      OUTSIDER_ID,
    );
    expect(outsiderCheck).toEqual({ ok: false, errors: [notFound] });
  });
});

describe("membership revocation between loads (AC-07)", () => {
  it("a revoked member's next load and freshness check get exactly the not-found error", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const notFound = datasetNotFound(project.id, dataset.id);

    const { snapshot } = await loadedSnapshot(
      db,
      project.id,
      dataset.id,
      FIELD_ID,
    );
    const before = await checkMapSnapshotFreshness(
      project.id,
      dataset.id,
      snapshot,
      db,
      FIELD_ID,
    );
    expect(before.ok).toBe(true);

    const removed = await removeMember(project.id, FIELD_ID, db, ADMIN_ID);
    expect(removed.ok).toBe(true);

    const loaded = await loadMapSnapshot(
      project.id,
      dataset.id,
      db,
      FIELD_ID,
    );
    expect(loaded).toEqual({ ok: false, errors: [notFound] });

    // Even holding a snapshot from before the revocation, the
    // freshness check re-gates: it confirms nothing about the
    // dataset's current version, CRS or count.
    const checked = await checkMapSnapshotFreshness(
      project.id,
      dataset.id,
      snapshot,
      db,
      FIELD_ID,
    );
    expect(checked).toEqual({ ok: false, errors: [notFound] });
  });
});
