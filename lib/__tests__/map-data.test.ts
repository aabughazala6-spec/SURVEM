/**
 * PS-08 P-03 — `loadMapSnapshot` correctness: snapshot + §4.1
 * context, active/archived together, isolation (AC-03),
 * degenerate stored data (D-89/FR-10), declared cap (D-86),
 * single-transaction atomicity (FR-08), zero writes (FR-09).
 * Scope/permission/archived/freshness proofs live in
 * `map-data-scope.test.ts`.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SurvemDb } from "../db";
import { loadMapSnapshot, MAP_DECLARED_POINT_CAP } from "../map-data";
import { archivePoint } from "../points-status";
import {
  createTestDb,
  destroyTestDb,
  makeDataset,
  makePoint,
  TEST_CRS,
} from "./db-helpers";
import {
  datasetVersion,
  fabricatedPoint,
  loadedSnapshot,
  seedMapDataset,
} from "./map-data-helpers";
import {
  ADMIN_ID,
  makeDatasetAs,
  seedCrsProject,
} from "./permissions-helpers";

describe("loadMapSnapshot (PS-08 P-03)", () => {
  let db: SurvemDb;

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(async () => {
    await destroyTestDb(db);
  });

  it("loads points as MapPoints with the §4.1 context derived from the same snapshot", async () => {
    const { project, dataset, points } = await seedMapDataset(db);
    const version = await datasetVersion(db, project.id, dataset.id);

    const { snapshot, context } = await loadedSnapshot(
      db,
      project.id,
      dataset.id,
    );

    expect(snapshot.datasetId).toBe(dataset.id);
    expect(snapshot.datasetVersion).toBe(version);
    expect(snapshot.crs).toEqual(TEST_CRS);
    expect(snapshot.points.map((point) => point.code).sort()).toEqual([
      "A1",
      "A2",
      "A3",
    ]);
    // Conversion is exact-as-stored (§4.2): coordinates, elevation,
    // kind, origin, status, description and accuracy ride along.
    const a1 = snapshot.points.find((point) => point.code === "A1");
    expect(a1).toEqual({
      id: points[0].id,
      code: "A1",
      easting: 500_000,
      northing: 1_000_000,
      elevation: 100,
      heightKind: "orthometric",
      origin: "manual",
      status: "active",
      description: "control point",
      accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02, fix: "fixed" },
    });
    // A point stored without description/accuracy gains neither.
    const a2 = snapshot.points.find((point) => point.code === "A2");
    expect(a2).not.toHaveProperty("description");
    expect(a2).not.toHaveProperty("accuracy");

    expect(context.datasetId).toBe(dataset.id);
    expect(context.datasetVersion).toBe(version);
    expect(context.crs).toBe("EPSG:22992");
    expect(context.units).toBe("metres");
    expect(context.counts).toEqual({
      activeLoaded: 3,
      archivedLoaded: 0,
      activeDrawable: 3,
      archivedDrawable: 0,
      undrawable: 0,
      undrawableCodes: [],
      outOfRangeGeographic: 0,
    });
    expect(context.displayedCount).toBe(3);
    expect(context.assessment.kind).toBe("normal");
    expect(context.totalLoaded).toBe(3);
    expect(context.overDeclaredCap).toBe(false);
  });

  it("loads archived points with the snapshot, counted and hidden by default layers", async () => {
    const { project, dataset, points } = await seedMapDataset(db);
    const archived = await archivePoint(
      project.id,
      dataset.id,
      points[2].id,
      db,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);

    const { snapshot, context } = await loadedSnapshot(
      db,
      project.id,
      dataset.id,
    );

    // §4.2: archived rides along for instant layer toggling.
    expect(snapshot.points).toHaveLength(3);
    expect(
      snapshot.points.find((point) => point.code === "A3")?.status,
    ).toBe("archived");
    expect(context.counts.activeLoaded).toBe(2);
    expect(context.counts.archivedLoaded).toBe(1);
    // Default layers: archived hidden, count still declared.
    expect(context.displayedCount).toBe(2);
  });

  it("never leaks a sibling dataset's or another project's points (AC-03)", async () => {
    const { project, dataset } = await seedMapDataset(db);
    // Sibling dataset in the same project, with its own points
    // (active + archived).
    const sibling = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    await makePoint(db, project.id, sibling.id, "B1", {}, ADMIN_ID);
    await db.points.add(
      fabricatedPoint(sibling.id, { code: "B2", status: "archived" }),
    );
    // A second project entirely.
    const other = await seedCrsProject(db, "Other Project");
    await makePoint(
      db,
      other.project.id,
      other.dataset.id,
      "C1",
      {},
      ADMIN_ID,
    );

    const { snapshot, context } = await loadedSnapshot(
      db,
      project.id,
      dataset.id,
    );
    expect(snapshot.points.map((point) => point.code).sort()).toEqual([
      "A1",
      "A2",
      "A3",
    ]);
    expect(context.totalLoaded).toBe(3);

    const siblingLoad = await loadedSnapshot(db, project.id, sibling.id);
    expect(
      siblingLoad.snapshot.points.map((point) => point.code).sort(),
    ).toEqual(["B1", "B2"]);
  });

  it("empty dataset loads as a declared empty snapshot, not an error (D-89)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const { snapshot, context } = await loadedSnapshot(
      db,
      project.id,
      dataset.id,
    );
    expect(snapshot.points).toEqual([]);
    expect(context.assessment.kind).toBe("empty");
    expect(context.counts.activeLoaded).toBe(0);
    expect(context.displayedCount).toBe(0);
  });

  it("undeclared CRS: context declares it and stored points still load raw (D-89)", async () => {
    const { project } = await seedCrsProject(db);
    // Dataset without a CRS takes no points via the write path
    // (FR-09 PS-02); a stored point seeded directly is the
    // pre-rule data §4.4 covers.
    const bare = await makeDataset(db, project.id, "No CRS", "field", undefined, ADMIN_ID);
    await db.points.add(fabricatedPoint(bare.id, { code: "RAW-1" }));

    const { snapshot, context } = await loadedSnapshot(
      db,
      project.id,
      bare.id,
    );
    expect(snapshot.crs).toBeNull();
    expect(context.crs).toBeNull();
    expect(context.units).toBe("unknown");
    expect(context.assessment.crsDeclared).toBe(false);
    expect(snapshot.points.map((point) => point.code)).toEqual(["RAW-1"]);
    expect(context.displayedCount).toBe(1);
  });

  it("geographic CRS reports degrees and counts out-of-range points drawn raw", async () => {
    const { project } = await seedCrsProject(db);
    const geo = await makeDatasetAs(db, project.id, ADMIN_ID, "Geo", "field", {
      id: "EPSG:4326",
      name: "WGS84",
      family: "wgs84-geographic",
    });
    await db.points.bulkAdd([
      fabricatedPoint(geo.id, {
        code: "G1",
        easting: 31.25,
        northing: 30.06,
        crs: "EPSG:4326",
      }),
      fabricatedPoint(geo.id, {
        code: "G2",
        easting: 200,
        northing: 30.06,
        crs: "EPSG:4326",
      }),
    ]);

    const { context } = await loadedSnapshot(db, project.id, geo.id);
    expect(context.crs).toBe("EPSG:4326");
    expect(context.units).toBe("degrees");
    expect(context.assessment.geographicDistortion).toBe(true);
    expect(context.counts.outOfRangeGeographic).toBe(1);
    // Out-of-range is drawn at its raw value, never clipped (§5.6).
    expect(context.displayedCount).toBe(2);
  });

  it("non-finite stored coordinates load, are counted undrawable, and do not block the rest (FR-10)", async () => {
    const { project, dataset } = await seedMapDataset(db);
    await db.points.bulkAdd([
      fabricatedPoint(dataset.id, { code: "NAN-1", easting: Number.NaN }),
      fabricatedPoint(dataset.id, {
        code: "INF-1",
        northing: Number.POSITIVE_INFINITY,
        status: "archived",
      }),
    ]);

    const { snapshot, context } = await loadedSnapshot(
      db,
      project.id,
      dataset.id,
    );
    expect(snapshot.points).toHaveLength(5);
    expect(context.counts.undrawable).toBe(2);
    expect(context.counts.undrawableCodes).toEqual(["INF-1", "NAN-1"]);
    expect(context.displayedCount).toBe(3);
    expect(context.assessment.kind).toBe("normal");
  });

  it("reads gate, version and points in ONE readonly transaction (FR-08)", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const txSpy = vi.spyOn(db, "transaction");

    const result = await loadMapSnapshot(project.id, dataset.id, db, ADMIN_ID);
    expect(result.ok).toBe(true);

    const readTransactions = txSpy.mock.calls.filter(
      (call) => call[0] === "r",
    );
    expect(readTransactions).toHaveLength(1);
    const tables = readTransactions[0].slice(1, -1);
    expect(tables).toContain(db.datasets);
    expect(tables).toContain(db.memberships);
    expect(tables).toContain(db.points);
    txSpy.mockRestore();
  });

  it("writes nothing and never moves the dataset version (FR-09)", async () => {
    const { project, dataset } = await seedMapDataset(db);
    const versionBefore = await datasetVersion(db, project.id, dataset.id);
    const pointsBefore = await db.points.toArray();
    const datasetsBefore = await db.datasets.toArray();

    await loadedSnapshot(db, project.id, dataset.id);
    await loadedSnapshot(db, project.id, dataset.id);

    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );
    expect(await db.points.toArray()).toEqual(pointsBefore);
    expect(await db.datasets.toArray()).toEqual(datasetsBefore);
  });

  it(
    "loads whole above the declared 50k cap and declares it — never truncates (D-86)",
    async () => {
      const { project, dataset } = await seedCrsProject(db);
      const total = MAP_DECLARED_POINT_CAP + 1;
      const records = Array.from({ length: total }, (_, index) =>
        fabricatedPoint(dataset.id, {
          code: `P-${index}`,
          easting: 500_000 + (index % 250),
          northing: 1_000_000 + Math.floor(index / 250),
          createdAt: 1_700_000_000_000 + index,
          updatedAt: 1_700_000_000_000 + index,
        }),
      );
      await db.points.bulkAdd(records);

      const { snapshot, context } = await loadedSnapshot(
        db,
        project.id,
        dataset.id,
      );
      expect(snapshot.points).toHaveLength(total);
      expect(context.totalLoaded).toBe(total);
      expect(context.overDeclaredCap).toBe(true);
      expect(context.counts.activeLoaded).toBe(total);
    },
    60_000,
  );
});
