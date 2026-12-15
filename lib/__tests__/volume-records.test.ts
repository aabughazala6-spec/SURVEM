/**
 * PS-17 app layer (D-212–D-225): preview writes nothing,
 * save with audit + outbox, role gating (Field computes/
 * views, cannot save), approval marks stored, same-dataset
 * two versions, cross-dataset comparison, archived freeze,
 * history from both sides, no dataset version bump.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset } from "../dataset-status";
import type { SurvemDb } from "../db";
import { saveSurface } from "../surface-records";
import {
  computeVolumePreview,
  listVolumes,
  saveVolume,
} from "../volume-records";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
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

async function seedDataset(
  projectId: string,
  name: string,
  lift: number,
): Promise<string> {
  const dataset = await makeDatasetAs(
    db, projectId, ADMIN_ID, name, "field", TEST_CRS,
  );
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      await makePoint(
        db, projectId, dataset.id, `G${row}${col}`,
        {
          easting: 615_000 + col * 10,
          northing: 810_000 + row * 10,
          elevation: 100 + lift + col,
        },
        ENGINEER_ID,
      );
    }
  }
  return dataset.id;
}

async function seed(): Promise<{
  projectId: string;
  baseDatasetId: string;
  comparisonDatasetId: string;
  baseSurfaceId: string;
  comparisonSurfaceId: string;
}> {
  const project = await makeProjectAs(db, ADMIN_ID);
  await addMemberAs(db, project.id, ADMIN_ID, ENGINEER_ID, "engineer");
  await addMemberAs(db, project.id, ADMIN_ID, FIELD_ID, "field");
  const baseDatasetId = await seedDataset(project.id, "Base", 0);
  const comparisonDatasetId = await seedDataset(
    project.id, "Comparison", 2,
  );
  const base = await saveSurface(
    project.id, baseDatasetId, "orthometric",
    { maxEdgeLengthM: null }, db, ENGINEER_ID,
  );
  const comparison = await saveSurface(
    project.id, comparisonDatasetId, "orthometric",
    { maxEdgeLengthM: null }, db, ENGINEER_ID,
  );
  if (!base.ok || !comparison.ok) throw new Error("surface seed failed");
  return {
    projectId: project.id,
    baseDatasetId,
    comparisonDatasetId,
    baseSurfaceId: base.value.id,
    comparisonSurfaceId: comparison.value.id,
  };
}

describe("volume save flow (D-220/D-221/D-222)", () => {
  it("preview writes nothing; field can compute, cannot save", async () => {
    const s = await seed();
    const request = {
      baseSurfaceId: s.baseSurfaceId,
      comparisonSurfaceId: s.comparisonSurfaceId,
      datumLevelM: null,
      purpose: "cut-fill" as const,
    };
    const preview = await computeVolumePreview(
      s.projectId, s.baseDatasetId, request, db, FIELD_ID,
    );
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.value.computation.results.fillM3).toBeCloseTo(
        800, 6,
      );
      expect(preview.value.baseApproval.status).toBe("unapproved");
    }
    expect(await db.volumes.count()).toBe(0);
    const denied = await saveVolume(
      s.projectId, s.baseDatasetId, request, db, FIELD_ID,
    );
    expect(denied.ok).toBe(false);
    expect(await db.volumes.count()).toBe(0);
  });

  it("engineer saves immutable volume with audit + outbox, no version bump", async () => {
    const s = await seed();
    const before = await db.datasets.get(s.baseDatasetId);
    const saved = await saveVolume(
      s.projectId,
      s.baseDatasetId,
      {
        baseSurfaceId: s.baseSurfaceId,
        comparisonSurfaceId: s.comparisonSurfaceId,
        datumLevelM: null,
        purpose: "progress",
      },
      db,
      ENGINEER_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.datasetId).toBe(s.baseDatasetId);
    expect(saved.value.comparisonDatasetId).toBe(
      s.comparisonDatasetId,
    );
    expect(saved.value.results.netM3).toBeCloseTo(800, 6);
    expect(saved.value.baseApproval.status).toBe("unapproved");
    expect(saved.value.comparisonApproval?.status).toBe("unapproved");
    const after = await db.datasets.get(s.baseDatasetId);
    expect(after?.version).toBe(before?.version);
    const audit = await db.auditLog
      .where("action")
      .equals("volume.save")
      .toArray();
    expect(audit).toHaveLength(1);
    expect(audit[0]?.recordId).toBe(saved.value.id);
    const outbox = await db.syncOutbox
      .where("entity")
      .equals("volumes")
      .toArray();
    expect(outbox).toHaveLength(1);
    // History readable from both sides.
    const fromBase = await listVolumes(
      s.projectId, s.baseDatasetId, { limit: 10, offset: 0 },
      db, FIELD_ID,
    );
    const fromComparison = await listVolumes(
      s.projectId, s.comparisonDatasetId, { limit: 10, offset: 0 },
      db, FIELD_ID,
    );
    expect(fromBase.ok && fromBase.value).toHaveLength(1);
    expect(fromComparison.ok && fromComparison.value).toHaveLength(1);
  });

  it("datum-plane save; same surface refused by name", async () => {
    const s = await seed();
    const datum = await saveVolume(
      s.projectId,
      s.baseDatasetId,
      {
        baseSurfaceId: s.baseSurfaceId,
        comparisonSurfaceId: null,
        datumLevelM: 101,
        purpose: "stockpile",
      },
      db,
      ADMIN_ID,
    );
    expect(datum.ok).toBe(true);
    if (datum.ok) {
      expect(datum.value.results.cutM3).toBeCloseTo(100, 6);
      expect(datum.value.results.fillM3).toBeCloseTo(100, 6);
      expect(datum.value.comparisonApproval).toBeNull();
    }
    const same = await saveVolume(
      s.projectId,
      s.baseDatasetId,
      {
        baseSurfaceId: s.baseSurfaceId,
        comparisonSurfaceId: s.baseSurfaceId,
        datumLevelM: null,
        purpose: "cut-fill",
      },
      db,
      ENGINEER_ID,
    );
    expect(same.ok).toBe(false);
    if (!same.ok) {
      expect(same.errors.join(" ")).toContain("volume-same-surface");
    }
  });

  it("archived dataset freezes new volumes, history readable (D-225)", async () => {
    const s = await seed();
    const request = {
      baseSurfaceId: s.baseSurfaceId,
      comparisonSurfaceId: null,
      datumLevelM: 101,
      purpose: "stockpile" as const,
    };
    const saved = await saveVolume(
      s.projectId, s.baseDatasetId, request, db, ENGINEER_ID,
    );
    expect(saved.ok).toBe(true);
    const archived = await archiveDataset(
      s.projectId, s.baseDatasetId, db, ADMIN_ID,
    );
    expect(archived.ok).toBe(true);
    const refused = await saveVolume(
      s.projectId, s.baseDatasetId, request, db, ENGINEER_ID,
    );
    expect(refused.ok).toBe(false);
    const history = await listVolumes(
      s.projectId, s.baseDatasetId, { limit: 10, offset: 0 },
      db, FIELD_ID,
    );
    expect(history.ok && history.value).toHaveLength(1);
    if (history.ok) expect(history.value[0]?.archived).toBe(true);
  });
});
