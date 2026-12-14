/**
 * Map permissions tests — SURVEM-PS-08 P-05 (§6.5, D-85,
 * AC-07).
 *
 * Full matrix enforcement on the map data-layer operations
 * (`loadMapSnapshot` / `checkMapSnapshotFreshness`) × every
 * role (admin / engineer / field / non-member / anonymous),
 * with EXACT error-string assertions: the map is a read
 * surface, so every assigned member — Field included — loads
 * and freshness-checks (D-85, the read rule of D-60/D-31, not
 * the export rule of D-72); a non-member gets exactly the
 * dataset not-found error, never a point code, a count or a
 * version. Cross-dataset / cross-project isolation, archived
 * reads and membership revocation live in
 * map-permissions-scope.test.ts. The P-03 gates were already
 * complete except for the row name — this file is the proof
 * that the named `viewMap` row now governs.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import {
  checkMapSnapshotFreshness,
  loadMapSnapshot,
} from "../map-data";
import {
  PERMISSION_MATRIX,
  canPerform,
  permissionDeniedError,
} from "../permissions";
import { createTestDb, destroyTestDb } from "./db-helpers";
import { datasetVersion, seedMapDataset } from "./map-data-helpers";
import { VIEW_DENIED, datasetNotFound } from "./map-permissions-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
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

describe("the named row as data (§6.5)", () => {
  it("viewMap is any assigned member, Field included (D-85)", () => {
    expect(PERMISSION_MATRIX.viewMap).toEqual([
      "admin",
      "engineer",
      "field",
    ]);
    for (const role of ["admin", "engineer", "field"] as const) {
      expect(canPerform("viewMap", role)).toBe(true);
    }
    expect(canPerform("viewMap", null)).toBe(false);
    expect(
      permissionDeniedError("viewMap", PERMISSION_MATRIX.viewMap),
    ).toBe(VIEW_DENIED);
  });
});

describe("loadMapSnapshot matrix (§6.5, AC-07)", () => {
  it("admin, engineer and field may load; outsider and anonymous get the exact not-found error; loads write nothing", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const versionBefore = await datasetVersion(
      db,
      project.id,
      dataset.id,
    );
    const pointsBefore = await db.points.toArray();

    for (const actor of [ADMIN_ID, ENGINEER_ID, FIELD_ID]) {
      const result = await loadMapSnapshot(
        project.id,
        dataset.id,
        db,
        actor,
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.snapshot.datasetId).toBe(dataset.id);
      expect(
        result.value.snapshot.points.map((p) => p.code).sort(),
      ).toEqual(["A1", "A2", "A3"]);
      expect(result.value.context.totalLoaded).toBe(3);
      expect(result.value.context.datasetVersion).toBe(versionBefore);
    }

    for (const actor of [OUTSIDER_ID, undefined]) {
      const result = await loadMapSnapshot(
        project.id,
        dataset.id,
        db,
        actor,
      );
      expect(result).toEqual({ ok: false, errors: [notFound] });
    }

    // A read surface: no writes, no version bump (FR-09),
    // whoever loaded and whoever was refused.
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );
    expect(await db.points.toArray()).toEqual(pointsBefore);
  });
});

describe("checkMapSnapshotFreshness matrix (§6.5, AC-07)", () => {
  it("admin, engineer and field may check; outsider and anonymous get the exact not-found error; checks write nothing", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const loaded = await loadMapSnapshot(
      project.id,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const { snapshot } = loaded.value;
    const versionBefore = await datasetVersion(
      db,
      project.id,
      dataset.id,
    );
    const pointsBefore = await db.points.toArray();

    for (const actor of [ADMIN_ID, ENGINEER_ID, FIELD_ID]) {
      const result = await checkMapSnapshotFreshness(
        project.id,
        dataset.id,
        snapshot,
        db,
        actor,
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.stale).toBe(false);
      expect(result.value.currentVersion).toBe(
        snapshot.datasetVersion,
      );
      expect(result.value.currentPointCount).toBe(3);
    }

    for (const actor of [OUTSIDER_ID, undefined]) {
      const result = await checkMapSnapshotFreshness(
        project.id,
        dataset.id,
        snapshot,
        db,
        actor,
      );
      expect(result).toEqual({ ok: false, errors: [notFound] });
    }

    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );
    expect(await db.points.toArray()).toEqual(pointsBefore);
  });
});
