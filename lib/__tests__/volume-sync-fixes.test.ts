/**
 * PS-17 review M3/M4 sync regressions: a volume whose
 * surfaces (created by another user) or approval review
 * records have not landed, or whose comparison dataset is
 * archived cloud-side, is HELD BY NAME — never a
 * whole-batch failure; and a same-id different cloud
 * volume/surface is held as immutable, never updated.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { executeSyncProject } from "../sync-engine";
import { volumePrerequisiteHoldReason } from "../sync-push-volume-hold";
import { saveSurface } from "../surface-records";
import { saveVolume } from "../volume-records";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  TEST_CRS,
  addMemberAs,
  makeDatasetAs,
  makeProjectAs,
} from "./permissions-helpers";
import { MockCloud } from "./sync-engine-helpers";

// Cloud actor ids must look like auth uids for the mock's
// creator policies; local memberships use the same ids.
const ADMIN = "11111111-1111-4111-8111-111111111111";
const ENGINEER = "22222222-2222-4222-8222-222222222222";

let db: SurvemDb;
let cloud: MockCloud;
beforeEach(() => {
  db = createTestDb();
  cloud = new MockCloud();
  cloud.actorId = ADMIN;
});
afterEach(async () => {
  await destroyTestDb(db);
});

async function seed(surfaceCreator: string, volumeCreator: string) {
  const project = await makeProjectAs(db, ADMIN);
  await addMemberAs(db, project.id, ADMIN, ENGINEER, "engineer");
  const seedDataset = async (name: string, lift: number) => {
    const dataset = await makeDatasetAs(
      db, project.id, ADMIN, name, "field", TEST_CRS,
    );
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        await makePoint(
          db, project.id, dataset.id, `G${row}${col}`,
          {
            easting: 615_000 + col * 10,
            northing: 810_000 + row * 10,
            elevation: 100 + lift + col,
          },
          ADMIN,
        );
      }
    }
    return dataset.id;
  };
  const baseDatasetId = await seedDataset("Base", 0);
  const comparisonDatasetId = await seedDataset("Comparison", 2);
  const base = await saveSurface(
    project.id, baseDatasetId, "orthometric",
    { maxEdgeLengthM: null }, db, surfaceCreator,
  );
  const comparison = await saveSurface(
    project.id, comparisonDatasetId, "orthometric",
    { maxEdgeLengthM: null }, db, surfaceCreator,
  );
  if (!base.ok || !comparison.ok) throw new Error("surface seed failed");
  const volume = await saveVolume(
    project.id,
    baseDatasetId,
    {
      baseSurfaceId: base.value.id,
      comparisonSurfaceId: comparison.value.id,
      datumLevelM: null,
      purpose: "cut-fill",
    },
    db,
    volumeCreator,
  );
  if (!volume.ok) throw new Error(volume.errors.join("; "));
  return {
    projectId: project.id,
    baseDatasetId,
    comparisonDatasetId,
    baseSurfaceId: base.value.id,
    comparisonSurfaceId: comparison.value.id,
    volumeId: volume.value.id,
  };
}

describe("M3 volume prerequisite holds", () => {
  it("surfaces by another user unlanded: volume held by name, batch not failed, lands after creators sync", async () => {
    const s = await seed(ENGINEER, ADMIN);
    const first = await executeSyncProject(
      db, cloud, s.projectId, ADMIN, "sync",
    );
    if (!first.ok) throw new Error(first.errors.join("; "));
    expect(cloud.rows("volumes")).toHaveLength(0);
    expect(cloud.rows("surfaces")).toHaveLength(0);
    const held = first.value.held.filter(
      (entry) => entry.entity === "volumes",
    );
    expect(held).toHaveLength(1);
    expect(held[0]?.reason).toContain("has not landed in the cloud yet");
    expect(held[0]?.reason).toContain("surface creator must sync first");
    // Not a batch failure: no volume error, other records pushed.
    expect(
      first.value.errors.filter((error) => error.includes("volumes")),
    ).toEqual([]);
    expect(cloud.rows("datasets").length).toBeGreaterThan(0);
    // Intent kept pending.
    expect(
      await db.syncOutbox.where("entity").equals("volumes").count(),
    ).toBe(1);

    cloud.actorId = ENGINEER;
    const second = await executeSyncProject(
      db, cloud, s.projectId, ENGINEER, "sync",
    );
    if (!second.ok) throw new Error(second.errors.join("; "));
    expect(cloud.rows("surfaces")).toHaveLength(2);
    // Volume creator is ADMIN: still held (creator gate), by name.
    expect(cloud.rows("volumes")).toHaveLength(0);

    cloud.actorId = ADMIN;
    const third = await executeSyncProject(
      db, cloud, s.projectId, ADMIN, "sync",
    );
    if (!third.ok) throw new Error(third.errors.join("; "));
    expect(cloud.rows("volumes")).toHaveLength(1);
    expect(
      await db.syncOutbox.where("entity").equals("volumes").count(),
    ).toBe(0);
  });

  it("archived comparison dataset and unlanded approval hold by name (helper)", () => {
    const volume = {
      id: "volume-1",
      baseSurfaceId: "surface-base",
      comparisonSurfaceId: "surface-comp",
      baseDatasetId: "dataset-base",
      comparisonDatasetId: "dataset-comp",
      baseApproval: { status: "approved", recordId: "review-1" },
      comparisonApproval: { status: "unapproved", recordId: null },
    };
    const landedAll = () => true;
    expect(
      volumePrerequisiteHoldReason(volume, {
        landed: landedAll,
        cloudDatasetStatus: (id) =>
          id === "dataset-comp" ? "archived" : "active",
      }),
    ).toContain("comparison dataset dataset-comp is archived in the cloud");
    expect(
      volumePrerequisiteHoldReason(volume, {
        landed: (entity) => entity !== "reviewRecords",
        cloudDatasetStatus: () => "active",
      }),
    ).toContain("approval review record review-1 has not landed");
    expect(
      volumePrerequisiteHoldReason(volume, {
        landed: landedAll,
        cloudDatasetStatus: () => "active",
      }),
    ).toBeNull();
  });
});

describe("M4 immutable same-id hold", () => {
  it("different cloud volume and surface under same ids are held, never updated", async () => {
    const s = await seed(ADMIN, ADMIN);
    const first = await executeSyncProject(
      db, cloud, s.projectId, ADMIN, "sync",
    );
    if (!first.ok) throw new Error(first.errors.join("; "));
    expect(cloud.rows("volumes")).toHaveLength(1);
    expect(cloud.rows("surfaces")).toHaveLength(2);
    const cloudVolume = { ...cloud.rows("volumes")[0] };
    const cloudSurface = {
      ...cloud
        .rows("surfaces")
        .find((row) => String(row.id) === s.baseSurfaceId),
    };

    // Tamper local copies into different-but-valid records
    // and re-queue their intents (same-id collision).
    const volume = await db.volumes.get(s.volumeId);
    if (volume === undefined) throw new Error("volume missing");
    await db.volumes.put({
      ...volume,
      results: {
        ...volume.results,
        cutM3: volume.results.cutM3 + 1,
        fillM3: volume.results.fillM3 + 1,
      },
    });
    const surface = await db.surfaces.get(s.baseSurfaceId);
    if (surface === undefined) throw new Error("surface missing");
    await db.surfaces.put({
      ...surface,
      createdAt: surface.createdAt + 60_000,
    });
    const stamp = Date.now();
    await db.syncOutbox.bulkAdd([
      {
        id: crypto.randomUUID(),
        projectId: s.projectId,
        datasetId: s.baseDatasetId,
        entity: "volumes",
        recordId: s.volumeId,
        operation: "upsert",
        actorId: ADMIN,
        createdAt: stamp,
        attempts: 0,
      },
      {
        id: crypto.randomUUID(),
        projectId: s.projectId,
        datasetId: s.baseDatasetId,
        entity: "surfaces",
        recordId: s.baseSurfaceId,
        operation: "upsert",
        actorId: ADMIN,
        createdAt: stamp,
        attempts: 0,
      },
    ]);
    const second = await executeSyncProject(
      db, cloud, s.projectId, ADMIN, "sync",
    );
    if (!second.ok) throw new Error(second.errors.join("; "));
    const heldEntities = second.value.held.map((entry) => entry.entity);
    expect(heldEntities).toContain("volumes");
    expect(heldEntities).toContain("surfaces");
    for (const entry of second.value.held) {
      if (entry.entity === "volumes" || entry.entity === "surfaces") {
        expect(entry.reason).toContain("immutable");
      }
    }
    // Cloud rows untouched.
    expect(cloud.rows("volumes")[0]).toEqual(cloudVolume);
    expect(
      cloud
        .rows("surfaces")
        .find((row) => String(row.id) === s.baseSurfaceId),
    ).toEqual(cloudSurface);
  });
});

// Referenced so unused-import lint stays honest about the
// helper ids this file deliberately does not use.
void ADMIN_ID;
void ENGINEER_ID;
