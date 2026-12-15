/**
 * PS-20 converters (D-279/D-280): round-trip both
 * records, strict refusals (hash, caps, pointsLocalOnly,
 * pairing, timestamp sanity), dispatch wiring and push
 * order (after volumes, before fieldChecks).
 */
import { describe, expect, it } from "vitest";
import type {
  CloudProductRecord,
  PointCloudRecord,
} from "../cloud-types";
import {
  fromCloudRecord,
  toCloudRecord,
} from "../sync-convert";
import {
  cloudProductRecordFromCloud,
  cloudProductRecordToCloud,
  pointCloudRecordFromCloud,
  pointCloudRecordToCloud,
} from "../sync-convert-cloud";
import {
  SYNC_CLOUD_TABLES,
  SYNC_ENTITIES,
  SYNC_PUSH_ORDER,
} from "../sync-types";

const HASH = "a".repeat(64);
const NOW = Date.now();

function cloud(
  overrides: Partial<PointCloudRecord> = {},
): PointCloudRecord {
  return {
    id: "cloud-1",
    projectId: "project-1",
    datasetId: "dataset-1",
    datasetVersion: 1,
    format: "las",
    formatVersion: "1.4",
    source: "drone",
    capturedAt: NOW - 86_400_000,
    originalFileName: "site.las",
    originalSizeBytes: 4096,
    originalHash: HASH,
    crs: "EPSG:22992",
    heightKind: "ellipsoidal",
    heightBasisUncertain: true,
    decimation: {
      method: "seeded-sample",
      cellSizeM: null,
      seed: 42,
      targetCount: 4,
    },
    stats: {
      rawCount: 10,
      storedCount: 4,
      minEasting: 615_000,
      maxEasting: 615_010,
      minNorthing: 810_000,
      maxNorthing: 810_010,
      minElevation: 100,
      maxElevation: 103,
      classCounts: { "0": 10 },
      unclassified: true,
      hasIntensity: false,
    },
    pointsLocalOnly: true,
    createdBy: "user-engineer",
    createdAt: NOW,
    ...overrides,
  };
}

function product(
  overrides: Partial<CloudProductRecord> = {},
): CloudProductRecord {
  return {
    id: "product-1",
    projectId: "project-1",
    datasetId: "dataset-1",
    datasetVersion: 1,
    cloudId: "cloud-1",
    originalHash: HASH,
    kind: "cross-section",
    crs: "EPSG:22992",
    heightKind: "orthometric",
    heightBasisUncertain: false,
    unclassifiedWarning: true,
    dtmParams: null,
    dtmResult: null,
    sectionParams: {
      line: [[615_000, 810_000], [615_010, 810_000]],
      stripWidthM: 4,
      groundSelection: "all-points",
      groundCellSizeM: null,
    },
    sectionResult: {
      points: [
        { chainageM: 0, offsetM: 1, elevation: 100, classification: 0 },
        { chainageM: 10, offsetM: -1, elevation: 101, classification: 2 },
      ],
      inputPointCount: 4,
      lengthM: 10,
    },
    createdBy: "user-engineer",
    createdAt: NOW,
    ...overrides,
  };
}

describe("point cloud converter", () => {
  it("round-trips through the cloud row shape", () => {
    const record = cloud();
    const row = pointCloudRecordToCloud(record);
    expect(row.points_local_only).toBe(true);
    expect(row.original_hash).toBe(HASH);
    expect(pointCloudRecordFromCloud(row)).toEqual(record);
    expect(toCloudRecord("pointClouds", record)).toEqual(row);
    expect(fromCloudRecord("pointClouds", row)).toEqual(record);
  });

  it("refuses pointsLocalOnly false in both directions", () => {
    const row = pointCloudRecordToCloud(cloud());
    expect(() =>
      pointCloudRecordFromCloud({ ...row, points_local_only: false }),
    ).toThrow(/points_local_only must be true/);
    const poisoned = {
      ...cloud(),
      pointsLocalOnly: false,
    } as unknown as PointCloudRecord;
    expect(() => pointCloudRecordToCloud(poisoned)).toThrow(
      /pointsLocalOnly must be true/,
    );
  });

  it("refuses bad hash, caps and inconsistent stats", () => {
    expect(() =>
      pointCloudRecordToCloud(cloud({ originalHash: "ABC" })),
    ).toThrow(/SHA-256/);
    expect(() =>
      pointCloudRecordToCloud(
        cloud({ originalSizeBytes: 500 * 1024 * 1024 + 1 }),
      ),
    ).toThrow(/originalSizeBytes/);
    const stats = { ...cloud().stats, classCounts: { "2": 3 } };
    expect(() => pointCloudRecordToCloud(cloud({ stats }))).toThrow(
      /classCounts must sum to stats.rawCount/,
    );
    expect(() =>
      pointCloudRecordToCloud(
        cloud({ heightBasisUncertain: false }),
      ),
    ).toThrow(/heightBasisUncertain/);
  });

  it("refuses stale/future timestamps by name", () => {
    expect(() =>
      pointCloudRecordToCloud(
        cloud({ createdAt: Date.UTC(2019, 0, 1) }),
      ),
    ).toThrow(/timestamp sanity/);
    const row = pointCloudRecordToCloud(cloud());
    expect(() =>
      pointCloudRecordFromCloud({
        ...row,
        created_at: new Date(NOW + 72 * 3600_000).toISOString(),
      }),
    ).toThrow(/timestamp sanity/);
  });
});

describe("cloud product converter", () => {
  it("round-trips through the cloud row shape", () => {
    const record = product();
    const row = cloudProductRecordToCloud(record);
    expect(row.cloud_id).toBe("cloud-1");
    expect(cloudProductRecordFromCloud(row)).toEqual(record);
    expect(fromCloudRecord("cloudProducts", row)).toEqual(record);
  });

  it("refuses kind/params mispairing and strip violations", () => {
    expect(() =>
      cloudProductRecordToCloud(
        product({
          dtmParams: {
            cellSizeM: 10,
            cellRule: "min",
            groundSelection: "all-points",
            groundCellSizeM: null,
          },
        }),
      ),
    ).toThrow(/dtm params\/result must be null/);
    const section = product().sectionResult;
    if (section === null) throw new Error("fixture");
    expect(() =>
      cloudProductRecordToCloud(
        product({
          sectionResult: {
            ...section,
            points: [
              {
                chainageM: 0,
                offsetM: 99,
                elevation: 100,
                classification: 0,
              },
            ],
          },
        }),
      ),
    ).toThrow(/inside the strip/);
  });
});

describe("geographic CRS and unclassified semantics (M1/M6)", () => {
  it("refuses a geographic product and grid-decimated cloud", () => {
    expect(() =>
      cloudProductRecordToCloud(product({ crs: "EPSG:4326" })),
    ).toThrow(/cloud-geographic-crs/);
    const row = cloudProductRecordToCloud(product());
    expect(() =>
      cloudProductRecordFromCloud({ ...row, crs: "EPSG:4326" }),
    ).toThrow(/cloud-geographic-crs/);
    expect(() =>
      pointCloudRecordToCloud(cloud({
        crs: "EPSG:4326",
        decimation: {
          method: "grid-closest", cellSizeM: 1, seed: null,
          targetCount: 4,
        },
      })),
    ).toThrow(/cloud-geographic-crs/);
    // Seeded geographic cloud metadata syncs (points local).
    expect(pointCloudRecordToCloud(
      cloud({ crs: "EPSG:4326" }),
    ).crs).toBe("EPSG:4326");
  });

  it("classCounts only 0/1 cannot claim classified stats", () => {
    const stats = {
      ...cloud().stats,
      classCounts: { "0": 5, "1": 5 },
      unclassified: false,
    };
    expect(() =>
      pointCloudRecordToCloud(cloud({ stats })),
    ).toThrow(/beyond ASPRS 0\/1/);
    const honest = { ...stats, unclassified: true };
    expect(pointCloudRecordToCloud(cloud({ stats: honest })))
      .toBeTruthy();
  });
});

describe("sync wiring", () => {
  it("entities, tables and push order are declared", () => {
    expect(SYNC_ENTITIES).toContain("pointClouds");
    expect(SYNC_ENTITIES).toContain("cloudProducts");
    expect(SYNC_CLOUD_TABLES.pointClouds).toBe("point_clouds");
    expect(SYNC_CLOUD_TABLES.cloudProducts).toBe("cloud_products");
    const order = [...SYNC_PUSH_ORDER];
    expect(order.indexOf("pointClouds")).toBeGreaterThan(
      order.indexOf("volumes"),
    );
    expect(order.indexOf("cloudProducts")).toBe(
      order.indexOf("pointClouds") + 1,
    );
    expect(order.indexOf("cloudProducts")).toBeLessThan(
      order.indexOf("fieldChecks"),
    );
  });
});
