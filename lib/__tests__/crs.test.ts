/**
 * CRS catalog tests — SURVEM-PS-02 §4.4.
 *
 * Every catalog entry must pass validateCrsDescriptor, and the
 * lookup/label helpers must behave. Pure data — no Dexie, so no
 * fake-indexeddb import is needed here.
 */
import { describe, expect, it } from "vitest";
import { CRS_CATALOG, crsLabel, findCrsById } from "../crs";
import { validateCrsDescriptor } from "../validation";

describe("CRS catalog (§4.4)", () => {
  it("has exactly the catalog descriptors (35N added batch5)", () => {
    expect(CRS_CATALOG.map((entry) => entry.id)).toEqual([
      "EPSG:4326",
      "EPSG:32635",
      "EPSG:32636",
      "EPSG:22992",
    ]);
  });

  it("every entry passes validateCrsDescriptor", () => {
    for (const entry of CRS_CATALOG) {
      const result = validateCrsDescriptor(entry);
      expect(result.ok).toBe(true);
    }
  });

  it("findCrsById returns the entry and undefined for an unknown id", () => {
    expect(findCrsById("EPSG:22992")).toEqual({
      id: "EPSG:22992",
      name: "Egypt 1907 / Red Belt",
      family: "egypt-1907",
      towgs84: "+towgs84=-130.5,-105.3,145.6,0,0,0,0",
    });
    expect(findCrsById("EPSG:3857")).toBeUndefined();
    expect(findCrsById("")).toBeUndefined();
  });

  it("crsLabel shows the name with the id in parentheses", () => {
    const entry = findCrsById("EPSG:32636");
    if (entry === undefined) {
      throw new Error("catalog entry missing");
    }
    expect(crsLabel(entry)).toBe("WGS84 / UTM zone 36N (EPSG:32636)");
  });
});
