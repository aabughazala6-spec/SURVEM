/**
 * PS-16 app layer (D-195–D-208): save flow with audit +
 * outbox, role gating (Field computes/queries, cannot save),
 * immutable snapshot, stale derivation, archived freeze,
 * summary projection, latest read.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset } from "../dataset-status";
import type { SurvemDb } from "../db";
import {
  computeSurfacePreview,
  getSurface,
  listSurfaces,
  readLatestSurface,
  saveSurface,
} from "../surface-records";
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

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

interface Seeded {
  projectId: string;
  datasetId: string;
}

async function seed(): Promise<Seeded> {
  const project = await makeProjectAs(db, ADMIN_ID);
  await addMemberAs(db, project.id, ADMIN_ID, ENGINEER_ID, "engineer");
  await addMemberAs(db, project.id, ADMIN_ID, FIELD_ID, "field");
  const dataset = await makeDatasetAs(
    db, project.id, ADMIN_ID, "Terrain", "field", TEST_CRS,
  );
  // 3x3 grid, 10 m spacing, plane z = 100 + 0.1 * dx.
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      await makePoint(
        db, project.id, dataset.id, `G${row}${col}`,
        {
          easting: 500_000 + col * 10,
          northing: 1_000_000 + row * 10,
          elevation: 100 + col,
        },
        ENGINEER_ID,
      );
    }
  }
  // Excluded: no elevation + other height kind.
  await makePoint(
    db, project.id, dataset.id, "NOZ",
    { easting: 500_005, northing: 1_000_005, elevation: null },
    ENGINEER_ID,
  );
  await makePoint(
    db, project.id, dataset.id, "ELL",
    {
      easting: 500_006,
      northing: 1_000_006,
      elevation: 130,
      heightKind: "ellipsoidal",
    },
    ENGINEER_ID,
  );
  return { projectId: project.id, datasetId: dataset.id };
}

describe("surface save flow (D-203/D-204)", () => {
  it("engineer saves an immutable surface with audit + outbox", async () => {
    const { projectId, datasetId } = await seed();
    const saved = await saveSurface(
      projectId, datasetId, "orthometric", { maxEdgeLengthM: null },
      db, ENGINEER_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const surface = saved.value;
    expect(surface.summary.usedCount).toBe(9);
    expect(surface.summary.excludedCount).toBe(2);
    expect(surface.summary.excludedByReason["no-elevation"]).toBe(1);
    expect(surface.summary.excludedByReason["height-kind-mismatch"]).toBe(1);
    expect(surface.summary.triangleCount).toBe(8);
    expect(surface.createdBy).toBe(ENGINEER_ID);

    const stored = await db.surfaces.get(surface.id);
    expect(stored).toEqual(surface);
    const audit = await db.auditLog
      .where("action")
      .equals("surface.save")
      .toArray();
    expect(audit).toHaveLength(1);
    expect(audit[0]?.recordId).toBe(surface.id);
    expect(audit[0]?.actorId).toBe(ENGINEER_ID);
    const outbox = await db.syncOutbox.toArray();
    expect(
      outbox.some(
        (row) => row.entity === "surfaces" && row.recordId === surface.id,
      ),
    ).toBe(true);
    const latest = await readLatestSurface(db, datasetId);
    expect(latest?.id).toBe(surface.id);
  });

  it("field computes and views but cannot save (D-205)", async () => {
    const { projectId, datasetId } = await seed();
    const preview = await computeSurfacePreview(
      projectId, datasetId, "orthometric", { maxEdgeLengthM: null },
      db, FIELD_ID,
    );
    expect(preview.ok).toBe(true);
    const refused = await saveSurface(
      projectId, datasetId, "orthometric", { maxEdgeLengthM: null },
      db, FIELD_ID,
    );
    expect(refused.ok).toBe(false);
    expect(await db.surfaces.count()).toBe(0);
  });

  it("outsider cannot compute, save or list", async () => {
    const { projectId, datasetId } = await seed();
    for (const attempt of [
      computeSurfacePreview(
        projectId, datasetId, "orthometric", { maxEdgeLengthM: null },
        db, OUTSIDER_ID,
      ),
      saveSurface(
        projectId, datasetId, "orthometric", { maxEdgeLengthM: null },
        db, OUTSIDER_ID,
      ),
      listSurfaces(projectId, datasetId, {}, db, OUTSIDER_ID),
    ]) {
      expect((await attempt).ok).toBe(false);
    }
  });

  it("list returns summary views without snapshots; get returns full", async () => {
    const { projectId, datasetId } = await seed();
    const saved = await saveSurface(
      projectId, datasetId, "orthometric", { maxEdgeLengthM: null },
      db, ADMIN_ID,
    );
    if (!saved.ok) throw new Error("save failed");
    const list = await listSurfaces(projectId, datasetId, {}, db, FIELD_ID);
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    expect(list.value).toHaveLength(1);
    expect(list.value[0]?.stale).toBe(false);
    expect(
      (list.value[0]?.surface as Record<string, unknown>).points,
    ).toBeUndefined();
    const detail = await getSurface(
      projectId, datasetId, saved.value.id, db, FIELD_ID,
    );
    expect(detail.ok).toBe(true);
    if (!detail.ok) return;
    expect(detail.value.surface.points).toHaveLength(9);
    const missing = await getSurface(
      projectId, datasetId, "no-such-id", db, FIELD_ID,
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.errors[0]).toContain("not found in dataset");
    }
  });

  it("staleness is declared after the dataset moves (D-203)", async () => {
    const { projectId, datasetId } = await seed();
    const saved = await saveSurface(
      projectId, datasetId, "orthometric", { maxEdgeLengthM: null },
      db, ADMIN_ID,
    );
    if (!saved.ok) throw new Error("save failed");
    await makePoint(
      db, projectId, datasetId, "NEW",
      { easting: 500_003, northing: 1_000_003, elevation: 100.3 },
      ENGINEER_ID,
    );
    const list = await listSurfaces(projectId, datasetId, {}, db, ADMIN_ID);
    if (!list.ok) throw new Error("list failed");
    expect(list.value[0]?.stale).toBe(true);
    expect(list.value[0]?.currentDatasetVersion).toBeGreaterThan(
      saved.value.datasetVersion,
    );
  });

  it("archived dataset refuses new surfaces, history readable (D-208)", async () => {
    const { projectId, datasetId } = await seed();
    const saved = await saveSurface(
      projectId, datasetId, "orthometric", { maxEdgeLengthM: null },
      db, ADMIN_ID,
    );
    if (!saved.ok) throw new Error("save failed");
    const archived = await archiveDataset(projectId, datasetId, db, ADMIN_ID);
    expect(archived.ok).toBe(true);
    const refused = await saveSurface(
      projectId, datasetId, "orthometric", { maxEdgeLengthM: null },
      db, ADMIN_ID,
    );
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.errors[0]).toContain("surface-archived");
    }
    const list = await listSurfaces(projectId, datasetId, {}, db, ADMIN_ID);
    if (!list.ok) throw new Error("list failed");
    expect(list.value[0]?.archived).toBe(true);
  });
});
