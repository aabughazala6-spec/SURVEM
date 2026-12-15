/**
 * Batch6 points search/sort: pure logic + data-layer page.
 */
import "fake-indexeddb/auto";

import { afterEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import {
  comparePointCodes,
  filterSortPoints,
  isPointsQueryActive,
  matchesPointSearch,
  queryPointsPage,
} from "../points-query";
import type { SurveyPoint } from "../types";
import {
  TEST_CRS,
  createTestDb,
  destroyTestDb,
  makeDataset,
  makePoint,
  makeProject,
} from "./db-helpers";

function point(overrides: Partial<SurveyPoint>): SurveyPoint {
  return {
    id: crypto.randomUUID(),
    datasetId: crypto.randomUUID(),
    code: "P-1",
    easting: 500000,
    northing: 1000000,
    elevation: 100,
    heightKind: "orthometric",
    crs: "EPSG:22992",
    origin: "manual",
    status: "active",
    createdBy: "user-1",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe("batch6 points search/sort logic", () => {
  it("code sort is natural-numeric (P-2 before P-10)", () => {
    expect(comparePointCodes("P-2", "P-10")).toBeLessThan(0);
    expect(comparePointCodes("p-10", "P-2")).toBeGreaterThan(0);
    const sorted = filterSortPoints(
      [point({ code: "P-10" }), point({ code: "P-2" }), point({ code: "P-1" })],
      { search: "", sortKey: "code", sortDir: "asc" },
      false,
    );
    expect(sorted.map((p) => p.code)).toEqual(["P-1", "P-2", "P-10"]);
  });

  it("E/N sort numerically, desc reverses, input not mutated", () => {
    const input = [
      point({ code: "A", easting: 300, northing: 30 }),
      point({ code: "B", easting: 100, northing: 10 }),
      point({ code: "C", easting: 200, northing: 20 }),
    ];
    const byE = filterSortPoints(
      input,
      { search: "", sortKey: "easting", sortDir: "desc" },
      false,
    );
    expect(byE.map((p) => p.code)).toEqual(["A", "C", "B"]);
    expect(input.map((p) => p.code)).toEqual(["A", "B", "C"]);
  });

  it("elevation nulls are last in both directions", () => {
    const input = [
      point({ code: "2D", elevation: null }),
      point({ code: "HI", elevation: 50 }),
      point({ code: "LO", elevation: 10 }),
    ];
    const asc = filterSortPoints(
      input,
      { search: "", sortKey: "elevation", sortDir: "asc" },
      false,
    );
    const desc = filterSortPoints(
      input,
      { search: "", sortKey: "elevation", sortDir: "desc" },
      false,
    );
    expect(asc.map((p) => p.code)).toEqual(["LO", "HI", "2D"]);
    expect(desc.map((p) => p.code)).toEqual(["HI", "LO", "2D"]);
  });

  it("search tokens match code/description/coordinates, case-insensitive", () => {
    const p = point({
      code: "CP-01",
      description: "Control near gate",
      easting: 320000,
    });
    expect(matchesPointSearch(p, "cp-01")).toBe(true);
    expect(matchesPointSearch(p, "control gate")).toBe(true);
    expect(matchesPointSearch(p, "320000")).toBe(true);
    expect(matchesPointSearch(p, "control missing")).toBe(false);
    expect(matchesPointSearch(p, "  ")).toBe(true);
  });

  it("archived excluded unless requested; query-active detection", () => {
    const input = [
      point({ code: "A" }),
      point({ code: "B", status: "archived" }),
    ];
    const query = { search: "", sortKey: "code", sortDir: "asc" } as const;
    expect(filterSortPoints(input, query, false)).toHaveLength(1);
    expect(filterSortPoints(input, query, true)).toHaveLength(2);
    expect(
      isPointsQueryActive({ search: "", sortKey: "created", sortDir: "asc" }),
    ).toBe(false);
    expect(isPointsQueryActive(query)).toBe(true);
    expect(
      isPointsQueryActive({ search: "x", sortKey: "created", sortDir: "asc" }),
    ).toBe(true);
  });
});

describe("batch6 queryPointsPage (data layer)", () => {
  let db: SurvemDb;
  afterEach(async () => {
    await destroyTestDb(db);
  });

  it("searches + sorts the whole dataset and pages with total", async () => {
    db = createTestDb();
    const project = await makeProject(db);
    const dataset = await makeDataset(db, project.id, "Field", "field", TEST_CRS);
    await makePoint(db, project.id, dataset.id, "P-10", { easting: 500010 });
    await makePoint(db, project.id, dataset.id, "P-2", { easting: 500002 });
    await makePoint(db, project.id, dataset.id, "Q-1", { easting: 500001 });

    const page = await queryPointsPage(
      project.id,
      dataset.id,
      { search: "p-", sortKey: "code", sortDir: "asc" },
      { limit: 1, offset: 0 },
      db,
    );
    expect(page.ok).toBe(true);
    if (page.ok) {
      expect(page.value.total).toBe(2);
      expect(page.value.points.map((p) => p.code)).toEqual(["P-2"]);
    }
    const denied = await queryPointsPage(
      project.id,
      dataset.id,
      { search: "", sortKey: "code", sortDir: "asc" },
      { limit: 10, offset: 0 },
      db,
      "stranger",
    );
    expect(denied.ok).toBe(false);
  });
});
