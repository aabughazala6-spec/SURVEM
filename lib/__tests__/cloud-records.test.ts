/**
 * PS-20 app layer (D-269–D-288): import into an existing
 * point-cloud dataset lands metadata + local points +
 * outbox + cloud.import audit atomically; Field views but
 * cannot import/derive; archived freeze, CRS declaration,
 * product source binding (FR-06), points-not-local.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getCloudPoints,
  listCloudProducts,
  listClouds,
  saveCloudImport,
  saveCloudProduct,
  type CloudImportInput,
  type CloudProductInput,
} from "../cloud-records";
import type { CloudPointArrays } from "../cloud-types";
import { archiveDataset } from "../dataset-status";
import type { SurvemDb } from "../db";
import { createTestDb, destroyTestDb } from "./db-helpers";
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

const HASH = "a".repeat(64);

function input(
  overrides: Partial<CloudImportInput> = {},
): CloudImportInput {
  return {
    format: "las",
    formatVersion: "1.4",
    source: "drone",
    capturedAt: null,
    originalFileName: "site.las",
    originalSizeBytes: 4096,
    originalHash: HASH,
    crs: TEST_CRS.id,
    heightKind: "orthometric",
    decimation: {
      method: "grid-closest",
      cellSizeM: 1,
      seed: null,
      targetCount: 4,
    },
    stats: {
      rawCount: 4,
      storedCount: 4,
      minEasting: 615_000,
      maxEasting: 615_010,
      minNorthing: 810_000,
      maxNorthing: 810_010,
      minElevation: 100,
      maxElevation: 103,
      classCounts: { "2": 3, "6": 1 },
      unclassified: false,
      hasIntensity: true,
    },
    ...overrides,
  };
}

function points(): CloudPointArrays {
  return {
    count: 4,
    easting: new Float64Array([615_000, 615_010, 615_000, 615_010]),
    northing: new Float64Array([810_000, 810_000, 810_010, 810_010]),
    elevation: new Float64Array([100, 101, 102, 103]),
    classification: new Uint8Array([2, 2, 2, 6]),
    intensity: new Float32Array([10, 20, 30, 40]),
  };
}

const GEO_CRS = {
  id: "EPSG:4326", name: "WGS84", family: "wgs84-geographic" as const,
};

async function seed(
  type: "point-cloud" | "field" = "point-cloud",
  crs: typeof TEST_CRS | typeof GEO_CRS = TEST_CRS,
) {
  const project = await makeProjectAs(db, ADMIN_ID);
  await addMemberAs(db, project.id, ADMIN_ID, ENGINEER_ID, "engineer");
  await addMemberAs(db, project.id, ADMIN_ID, FIELD_ID, "field");
  const dataset = await makeDatasetAs(
    db, project.id, ADMIN_ID, "Cloud", type, crs,
  );
  return { projectId: project.id, datasetId: dataset.id };
}

function dtmInput(cloudId: string): CloudProductInput {
  return {
    cloudId,
    originalHash: HASH,
    kind: "dtm-grid",
    crs: TEST_CRS.id,
    heightKind: "orthometric",
    unclassifiedWarning: false,
    dtmParams: {
      cellSizeM: 10,
      cellRule: "min",
      groundSelection: "ground-class",
      groundCellSizeM: null,
    },
    dtmResult: {
      originEasting: 615_000,
      originNorthing: 810_000,
      cellSizeM: 10,
      columns: 2,
      rows: 1,
      cells: [100, null],
      emptyCellCount: 1,
      inputPointCount: 4,
      groundPointCount: 3,
    },
    sectionParams: null,
    sectionResult: null,
  };
}

describe("cloud import (D-270/D-279/D-280)", () => {
  it("lands record, local points, outbox and audit atomically", async () => {
    const s = await seed();
    const saved = await saveCloudImport(
      s.projectId, s.datasetId, input(), points(), db, ENGINEER_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.pointsLocalOnly).toBe(true);
    expect(saved.value.heightBasisUncertain).toBe(false);
    expect(await db.pointClouds.count()).toBe(1);
    const stored = await getCloudPoints(
      s.projectId, s.datasetId, saved.value.id, db, FIELD_ID,
    );
    expect(stored.ok).toBe(true);
    if (stored.ok) {
      expect(stored.value.count).toBe(4);
      expect(Array.from(stored.value.elevation)).toEqual([
        100, 101, 102, 103,
      ]);
    }
    const outbox = (await db.syncOutbox.toArray()).filter(
      (entry) => entry.entity === "pointClouds",
    );
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.recordId).toBe(saved.value.id);
    const audit = await db.auditLog
      .where("action").equals("cloud.import").toArray();
    expect(audit).toHaveLength(1);
    expect(audit[0]?.action).toBe("cloud.import");
    expect(audit[0]?.entity).toBe("pointClouds");
    expect(audit[0]?.recordId).toBe(saved.value.id);
    // No dataset version bump (D-73 pattern).
    const dataset = await db.datasets.get(s.datasetId);
    expect(dataset?.version).toBe(1);
    const listed = await listClouds(
      s.projectId, s.datasetId, {}, db, FIELD_ID,
    );
    expect(listed.ok && listed.value).toHaveLength(1);
  });

  it("field cannot import; outsider gets not-found", async () => {
    const s = await seed();
    const denied = await saveCloudImport(
      s.projectId, s.datasetId, input(), points(), db, FIELD_ID,
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.refusal.message).toMatch(/permission denied/);
      expect(denied.refusal.message).toMatch(/importCloud/);
    }
    const outsider = await listClouds(
      s.projectId, s.datasetId, {}, db, OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) {
      expect(outsider.refusal.message).toMatch(/not found/);
    }
    expect(await db.pointClouds.count()).toBe(0);
  });

  it("refuses a non-point-cloud dataset and a CRS mismatch", async () => {
    const field = await seed("field");
    const wrongType = await saveCloudImport(
      field.projectId, field.datasetId, input(), points(), db,
      ENGINEER_ID,
    );
    expect(wrongType.ok).toBe(false);
    if (!wrongType.ok) {
      expect(wrongType.refusal.code).toBe("cloud-input-invalid");
      expect(wrongType.refusal.message).toMatch(/point-cloud dataset/);
    }
    const s = await seed();
    const mismatch = await saveCloudImport(
      s.projectId, s.datasetId,
      input({ crs: "EPSG:32636" }), points(), db, ENGINEER_ID,
    );
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      expect(mismatch.refusal.message).toMatch(/does not match/);
    }
    const undeclared = await saveCloudImport(
      s.projectId, s.datasetId,
      input({ crs: "" }), points(), db, ENGINEER_ID,
    );
    expect(undeclared.ok).toBe(false);
    if (!undeclared.ok) {
      expect(undeclared.refusal.code).toBe("cloud-crs-undeclared");
    }
  });

  it("archived dataset freezes import, view stays (D-286)", async () => {
    const s = await seed();
    const saved = await saveCloudImport(
      s.projectId, s.datasetId, input(), points(), db, ENGINEER_ID,
    );
    expect(saved.ok).toBe(true);
    const archived = await archiveDataset(
      s.projectId, s.datasetId, db, ADMIN_ID,
    );
    expect(archived.ok).toBe(true);
    const frozen = await saveCloudImport(
      s.projectId, s.datasetId, input(), points(), db, ENGINEER_ID,
    );
    expect(frozen.ok).toBe(false);
    if (!frozen.ok) {
      expect(frozen.refusal.code).toBe("cloud-archived");
    }
    const listed = await listClouds(
      s.projectId, s.datasetId, {}, db, FIELD_ID,
    );
    expect(listed.ok && listed.value).toHaveLength(1);
  });

  it("refuses inconsistent points/stats and bad hash", async () => {
    const s = await seed();
    const badHash = await saveCloudImport(
      s.projectId, s.datasetId,
      input({ originalHash: "xyz" }), points(), db, ENGINEER_ID,
    );
    expect(badHash.ok).toBe(false);
    const short = points();
    short.count = 3;
    const mismatch = await saveCloudImport(
      s.projectId, s.datasetId, input(), short, db, ENGINEER_ID,
    );
    expect(mismatch.ok).toBe(false);
    expect(await db.pointClouds.count()).toBe(0);
    expect(await db.cloudPoints.count()).toBe(0);
  });

  it("points-not-local is a named refusal (D-279)", async () => {
    const s = await seed();
    const saved = await saveCloudImport(
      s.projectId, s.datasetId, input(), points(), db, ENGINEER_ID,
    );
    if (!saved.ok) throw new Error("seed import failed");
    await db.cloudPoints.delete(saved.value.id);
    const missing = await getCloudPoints(
      s.projectId, s.datasetId, saved.value.id, db, ENGINEER_ID,
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.refusal.code).toBe("cloud-points-not-local");
    }
  });
});

describe("cloud derive (D-280/FR-06)", () => {
  it("saves a product bound to its cloud with audit + outbox", async () => {
    const s = await seed();
    const cloud = await saveCloudImport(
      s.projectId, s.datasetId, input(), points(), db, ENGINEER_ID,
    );
    if (!cloud.ok) throw new Error("seed import failed");
    const product = await saveCloudProduct(
      s.projectId, s.datasetId, dtmInput(cloud.value.id), db,
      ENGINEER_ID,
    );
    expect(product.ok).toBe(true);
    if (!product.ok) return;
    const listed = await listCloudProducts(
      s.projectId, s.datasetId, { cloudId: cloud.value.id }, db,
      FIELD_ID,
    );
    expect(listed.ok && listed.value).toHaveLength(1);
    const audit = await db.auditLog
      .where("action").equals("cloud.derive").toArray();
    expect(audit).toHaveLength(1);
    expect(audit[0]?.entity).toBe("cloudProducts");
    expect(audit[0]?.recordId).toBe(product.value.id);
    const denied = await saveCloudProduct(
      s.projectId, s.datasetId, dtmInput(cloud.value.id), db, FIELD_ID,
    );
    expect(denied.ok).toBe(false);
  });

  it("unclassifiedWarning is derived from stats, lying refused (M6)", async () => {
    const s = await seed();
    // Classified cloud (2/6): all-points must warn, ground-class not.
    const cloud = await saveCloudImport(
      s.projectId, s.datasetId, input(), points(), db, ENGINEER_ID,
    );
    if (!cloud.ok) throw new Error("seed import failed");
    const base = dtmInput(cloud.value.id);
    const lyingAllPoints = await saveCloudProduct(
      s.projectId, s.datasetId,
      {
        ...base, unclassifiedWarning: false,
        dtmParams: {
          cellSizeM: 10, cellRule: "min",
          groundSelection: "all-points", groundCellSizeM: null,
        },
      },
      db, ENGINEER_ID,
    );
    expect(lyingAllPoints.ok).toBe(false);
    if (!lyingAllPoints.ok) {
      expect(lyingAllPoints.refusal.message)
        .toMatch(/unclassifiedWarning must be true/);
    }
    const honest = await saveCloudProduct(
      s.projectId, s.datasetId,
      {
        ...base, unclassifiedWarning: true,
        dtmParams: {
          cellSizeM: 10, cellRule: "min",
          groundSelection: "all-points", groundCellSizeM: null,
        },
      },
      db, ENGINEER_ID,
    );
    expect(honest.ok).toBe(true);
    // Over-warning on a classified ground-class product also lies.
    const overWarned = await saveCloudProduct(
      s.projectId, s.datasetId,
      { ...base, unclassifiedWarning: true }, db, ENGINEER_ID,
    );
    expect(overWarned.ok).toBe(false);
    expect(await db.cloudProducts.count()).toBe(1);
  });

  it("classCounts only 0/1 is unclassified; warning enforced (M6)", async () => {
    const s = await seed();
    const stats = {
      ...input().stats,
      classCounts: { "0": 2, "1": 2 },
      unclassified: true,
    };
    const cloud = await saveCloudImport(
      s.projectId, s.datasetId, input({ stats }), points(), db,
      ENGINEER_ID,
    );
    expect(cloud.ok).toBe(true);
    if (!cloud.ok) return;
    // Claiming classified (warning false) over 0/1-only refuses,
    // even with a lowest-in-cell selection.
    const lying = await saveCloudProduct(
      s.projectId, s.datasetId,
      {
        ...dtmInput(cloud.value.id), unclassifiedWarning: false,
        dtmParams: {
          cellSizeM: 10, cellRule: "min",
          groundSelection: "lowest-in-cell", groundCellSizeM: 10,
        },
      },
      db, ENGINEER_ID,
    );
    expect(lying.ok).toBe(false);
    if (!lying.ok) {
      expect(lying.refusal.message).toMatch(/only ASPRS 0\/1/);
    }
    // And stats claiming classified over 0/1-only never import.
    const badStats = await saveCloudImport(
      s.projectId, s.datasetId,
      input({ stats: { ...stats, unclassified: false } }),
      points(), db, ENGINEER_ID,
    );
    expect(badStats.ok).toBe(false);
  });

  it("geographic CRS: grid import and derive refuse, seeded ok (M1)", async () => {
    const s = await seed("point-cloud", GEO_CRS);
    const geoPoints: CloudPointArrays = {
      count: 4,
      easting: new Float64Array([31, 31.001, 31, 31.001]),
      northing: new Float64Array([30, 30, 30.001, 30.001]),
      elevation: new Float64Array([100, 101, 102, 103]),
      classification: new Uint8Array([2, 2, 2, 6]),
      intensity: new Float32Array([10, 20, 30, 40]),
    };
    const geoStats = {
      ...input().stats,
      minEasting: 31, maxEasting: 31.001,
      minNorthing: 30, maxNorthing: 30.001,
    };
    const grid = await saveCloudImport(
      s.projectId, s.datasetId,
      input({ crs: "EPSG:4326", stats: geoStats }),
      geoPoints, db, ENGINEER_ID,
    );
    expect(grid.ok).toBe(false);
    if (!grid.ok) {
      expect(grid.refusal.code).toBe("cloud-geographic-crs");
    }
    const seeded = await saveCloudImport(
      s.projectId, s.datasetId,
      input({
        crs: "EPSG:4326", stats: geoStats,
        decimation: {
          method: "seeded-sample", cellSizeM: null, seed: 1,
          targetCount: 4,
        },
      }),
      geoPoints, db, ENGINEER_ID,
    );
    expect(seeded.ok).toBe(true);
    if (!seeded.ok) return;
    const product = await saveCloudProduct(
      s.projectId, s.datasetId,
      {
        ...dtmInput(seeded.value.id), crs: "EPSG:4326",
        dtmResult: {
          originEasting: 31, originNorthing: 30, cellSizeM: 10,
          columns: 1, rows: 1, cells: [100], emptyCellCount: 0,
          inputPointCount: 4, groundPointCount: 3,
        },
      },
      db, ENGINEER_ID,
    );
    expect(product.ok).toBe(false);
    if (!product.ok) {
      expect(product.refusal.code).toBe("cloud-geographic-crs");
    }
    expect(await db.cloudProducts.count()).toBe(0);
  });

  it("refuses a product with wrong hash or unknown cloud", async () => {
    const s = await seed();
    const cloud = await saveCloudImport(
      s.projectId, s.datasetId, input(), points(), db, ENGINEER_ID,
    );
    if (!cloud.ok) throw new Error("seed import failed");
    const wrongHash = await saveCloudProduct(
      s.projectId, s.datasetId,
      { ...dtmInput(cloud.value.id), originalHash: "b".repeat(64) },
      db, ENGINEER_ID,
    );
    expect(wrongHash.ok).toBe(false);
    const unknown = await saveCloudProduct(
      s.projectId, s.datasetId, dtmInput("no-such-cloud"), db,
      ENGINEER_ID,
    );
    expect(unknown.ok).toBe(false);
    expect(await db.cloudProducts.count()).toBe(0);
  });
});
