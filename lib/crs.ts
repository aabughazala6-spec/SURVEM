/**
 * CRS catalog — SURVEM-PS-02 §4.4. Closes the P-07 headline gap: no
 * UI let a user declare a CRS on a dataset, so a browser user could
 * not create points at all (FR-09 — a dataset without a CRS takes
 * no points).
 *
 * The catalog is data, not UI strings: the dataset forms consume it
 * (CreateDatasetForm, the registry edit). Every entry must pass
 * validateCrsDescriptor (lib/__tests__/crs.test.ts).
 *
 * `towgs84` on EPSG:22992 is the documented Baseline value,
 * recorded only — it is NEVER used for conversion in PS-02, and its
 * correctness is a Ground Truth task for the CRS spec (§5.3), not a
 * geodetic fact asserted here.
 */
import type { CrsDescriptor } from "./types";

/**
 * The descriptors: WGS84 geographic, UTM zones 35N/36N (35N
 * added batch5 for western Egypt), and Egypt 1907 / Red Belt. Names follow
 * the spec's own examples (§4.4).
 */
export const CRS_CATALOG: readonly CrsDescriptor[] = [
  { id: "EPSG:4326", name: "WGS84", family: "wgs84-geographic" },
  { id: "EPSG:32635", name: "WGS84 / UTM zone 35N", family: "utm" },
  { id: "EPSG:32636", name: "WGS84 / UTM zone 36N", family: "utm" },
  {
    id: "EPSG:22992",
    name: "Egypt 1907 / Red Belt",
    family: "egypt-1907",
    towgs84: "+towgs84=-130.5,-105.3,145.6,0,0,0,0",
  },
];

/** The catalog entry for a CRS id, or undefined when it is not one. */
export function findCrsById(id: string): CrsDescriptor | undefined {
  return CRS_CATALOG.find((descriptor) => descriptor.id === id);
}

/**
 * Display label for a descriptor, e.g.
 * "Egypt 1907 / Red Belt (EPSG:22992)".
 */
export function crsLabel(descriptor: CrsDescriptor): string {
  return `${descriptor.name} (${descriptor.id})`;
}
