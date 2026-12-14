/**
 * PS-08 P-03 — scope, permission, archived-read and freshness
 * proofs for the map application layer: Field loads (D-85),
 * non-member exact not-found (AC-07), archived dataset/project
 * still readable (invariant 4), membership revocation between
 * loads, and D-91 staleness detection. Snapshot correctness
 * lives in `map-data.test.ts`. The named `viewMap` row and its
 * matrix proof land in P-05; P-03 gates on the reused
 * `viewPoint` row with the identical role set.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { archiveDataset, updateDataset } from "../datasets";
import {
  checkMapSnapshotFreshness,
  loadMapSnapshot,
} from "../map-data";
import { removeMember } from "../memberships";
import { archivePoint } from "../points-status";
import { archiveProject } from "../projects";
import {
  createTestDb,
  destroyTestDb,
  makeDataset,
  makePoint,
  TEST_CRS,
  UNKNOWN_ID,
} from "./db-helpers";
import {
  datasetNotFound,
  datasetVersion,
  loadedSnapshot,
  seedMapDataset,
} from "./map-data-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
} from "./permissions-helpers";

describe("map scope, permissions, archived reads (PS-08 P-03)", () => {
  let db: SurvemDb;

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(async () => {
    await destroyTestDb(db);
  });

  it("every member role loads the snapshot — Field included (D-85)", async () => {
    const { project, dataset } = await seedMapDataset(db);
    for (const actor of [ADMIN_ID, ENGINEER_ID, FIELD_ID]) {
      const { context } = await loadedSnapshot(
        db,
        project.id,
        dataset.id,
        actor,
      );
      expect(context.totalLoaded).toBe(3);
    }
  });

  it("non-member gets exactly the dataset not-found error (AC-07)", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const result = await loadMapSnapshot(
      project.id,
      dataset.id,
      db,
      OUTSIDER_ID,
    );
    expect(result).toEqual({
      ok: false,
      errors: [datasetNotFound(project.id, dataset.id)],
    });
  });

  it("missing dataset and wrong-project dataset fail identically", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const missing = await loadMapSnapshot(
      project.id,
      UNKNOWN_ID,
      db,
      ADMIN_ID,
    );
    expect(missing).toEqual({
      ok: false,
      errors: [datasetNotFound(project.id, UNKNOWN_ID)],
    });

    const wrongProject = await loadMapSnapshot(
      UNKNOWN_ID,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(wrongProject).toEqual({
      ok: false,
      errors: [datasetNotFound(UNKNOWN_ID, dataset.id)],
    });
  });

  it("membership revoked between loads blocks the next snapshot (AC-07)", async () => {
    const { project, dataset } = await seedMapDataset(db);
    await loadedSnapshot(db, project.id, dataset.id, FIELD_ID);

    const removed = await removeMember(project.id, FIELD_ID, db, ADMIN_ID);
    expect(removed.ok).toBe(true);

    const result = await loadMapSnapshot(
      project.id,
      dataset.id,
      db,
      FIELD_ID,
    );
    expect(result).toEqual({
      ok: false,
      errors: [datasetNotFound(project.id, dataset.id)],
    });
  });

  it("archived dataset still loads and inspects — freeze gates writes, not reads", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const versionBefore = await datasetVersion(db, project.id, dataset.id);
    const archived = await archiveDataset(project.id, dataset.id, db, ADMIN_ID);
    expect(archived.ok).toBe(true);

    const { snapshot, context } = await loadedSnapshot(
      db,
      project.id,
      dataset.id,
      FIELD_ID,
    );
    expect(snapshot.points).toHaveLength(3);
    expect(context.datasetVersion).toBe(versionBefore);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );
  });

  it("archived project still loads its dataset map", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const archived = await archiveProject(project.id, db, ADMIN_ID);
    expect(archived.ok).toBe(true);

    const { context } = await loadedSnapshot(db, project.id, dataset.id);
    expect(context.totalLoaded).toBe(3);
  });
});

describe("checkMapSnapshotFreshness (D-91)", () => {
  let db: SurvemDb;

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(async () => {
    await destroyTestDb(db);
  });

  it("fresh snapshot reports not stale with matching labels", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const { snapshot } = await loadedSnapshot(db, project.id, dataset.id);

    const result = await checkMapSnapshotFreshness(
      project.id,
      dataset.id,
      snapshot,
      db,
      FIELD_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.stale).toBe(false);
    expect(result.value.currentVersion).toBe(snapshot.datasetVersion);
    expect(result.value.currentCrs).toBe("EPSG:22992");
    expect(result.value.currentPointCount).toBe(3);
  });

  it("point added after the snapshot → stale, version and count moved", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const { snapshot } = await loadedSnapshot(db, project.id, dataset.id);
    await makePoint(db, project.id, dataset.id, "A4", {}, ADMIN_ID);

    const result = await checkMapSnapshotFreshness(
      project.id,
      dataset.id,
      snapshot,
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.stale).toBe(true);
    expect(result.value.currentVersion).toBe(snapshot.datasetVersion + 1);
    expect(result.value.snapshotPointCount).toBe(3);
    expect(result.value.currentPointCount).toBe(4);
  });

  it("point archived after the snapshot → stale even though the count held", async () => {
    const { project, dataset, points } = await seedMapDataset(db);
    const { snapshot } = await loadedSnapshot(db, project.id, dataset.id);
    const archived = await archivePoint(
      project.id,
      dataset.id,
      points[0].id,
      db,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);

    const result = await checkMapSnapshotFreshness(
      project.id,
      dataset.id,
      snapshot,
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.stale).toBe(true);
    expect(result.value.currentPointCount).toBe(3);
    expect(result.value.currentVersion).toBe(snapshot.datasetVersion + 1);
  });

  it("CRS declared after the snapshot → stale with no version bump (D-03 metadata)", async () => {
    const { project } = await seedMapDataset(db);
    // A second, empty, undeclared dataset: load its snapshot,
    // then declare the CRS through the data layer — a metadata
    // edit that does not bump the version (D-03), so only the
    // CRS comparison can catch it.
    const bare = await makeDataset(db, project.id, "Bare", "field", undefined, ADMIN_ID);
    const { snapshot, context } = await loadedSnapshot(
      db,
      project.id,
      bare.id,
    );
    expect(context.crs).toBeNull();

    const declared = await updateDataset(
      project.id,
      bare.id,
      { crs: TEST_CRS },
      db,
      ADMIN_ID,
    );
    expect(declared.ok).toBe(true);

    const result = await checkMapSnapshotFreshness(
      project.id,
      bare.id,
      snapshot,
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.stale).toBe(true);
    expect(result.value.snapshotCrs).toBeNull();
    expect(result.value.currentCrs).toBe("EPSG:22992");
    expect(result.value.currentVersion).toBe(snapshot.datasetVersion);
  });

  it("non-member freshness check gets exactly the not-found error", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const { snapshot } = await loadedSnapshot(db, project.id, dataset.id);
    const result = await checkMapSnapshotFreshness(
      project.id,
      dataset.id,
      snapshot,
      db,
      OUTSIDER_ID,
    );
    expect(result).toEqual({
      ok: false,
      errors: [datasetNotFound(project.id, dataset.id)],
    });
  });

  it("freshness check writes nothing and never bumps (FR-09)", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const { snapshot } = await loadedSnapshot(db, project.id, dataset.id);
    const versionBefore = await datasetVersion(db, project.id, dataset.id);
    const pointsBefore = await db.points.toArray();

    await checkMapSnapshotFreshness(project.id, dataset.id, snapshot, db, ADMIN_ID);

    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );
    expect(await db.points.toArray()).toEqual(pointsBefore);
  });
});
