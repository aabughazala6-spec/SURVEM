/**
 * Versioned CRS definitions — SURVEM-PS-09 P-02 (§4.2, D-97/D-98,
 * approved 2026-12-14).
 *
 * The definitions are OUR data, written in code with their source
 * and handed to proj4 as explicit strings — never proj4 built-ins
 * of unknown version and never fetched over the network (§5.2:
 * zero network in conversion). The whole set sits under one
 * `parameterSetVersion`; changing any parameter means a NEW
 * version + re-validation (§5.4 for Egypt 1907, reference vectors
 * for the rest), never an in-place edit, because stored export
 * records point at the version that produced them (D-105).
 *
 * Sources (accessed 2026-12-14):
 * - EPSG:4326 / EPSG:32635 / EPSG:32636: EPSG Geodetic Parameter
 *   Dataset definitions (WGS84 ellipsoid; UTM Transverse
 *   Mercator, k0 = 0.9996, false easting 500,000 m, false
 *   northing 0 m; zone 35N central meridian 27°E, zone 36N
 *   central meridian 33°E). Zone 35N added in batch5 under
 *   parameter-set v2 — existing definitions unchanged, so v1
 *   results reproduce exactly; the version moves because the
 *   SET grew and a v1 record must not claim a 35N definition
 *   it never carried.
 * - EPSG:22992 Egypt 1907 / Red Belt: EPSG Geodetic Parameter
 *   Dataset via the PROJ 9.5.1 mirror of the dataset — datum
 *   Egypt 1907 on the Helmert 1906 ellipsoid (a = 6,378,200 m,
 *   1/f = 298.3), Transverse Mercator with latitude of origin
 *   30°N, central meridian 31°E, k0 = 1, false easting
 *   615,000 m, false northing 810,000 m; area of use Egypt
 *   onshore 29°E–33°E plus offshore Mediterranean east of 29°E
 *   and Gulf of Suez, bounding box longitude 29°–34.27°,
 *   latitude 21.99°–33.82°.
 *
 * DECLARED CONFLICT (§10.3, D-98 — surfaced, not resolved here):
 * the EPSG registry's published Egypt 1907 → WGS84 operation is
 * a 7-parameter Helmert transformation, while the controlled
 * project requirement recorded in the context pack (and approved
 * as D-97) is the 3-parameter `towgs84=-130.5,-105.3,145.6,0,0,0,0`
 * mounted below exactly as recorded. The two disagree by well
 * over 100 m in places. Per D-97/D-99 the recorded parameters
 * are used as-is, their status is `unvalidated`, converted
 * export touching Egypt 1907 is BLOCKED for every role, and
 * only owner ground-truth validation (§5.4) can change that —
 * no parameter was invented, "corrected", or silently swapped
 * for the registry operation in this code.
 */
import type { CrsId, CrsUnits, CrsValidationStatus } from "./crs-types";

/** Parameter-set version (§4.2); v2 = v1 + EPSG:32635 (batch5). */
export const CRS_PARAMETER_SET_VERSION = "crs-params-v2";

/** proj4 version the definitions are pinned against (D-96). */
export const CRS_PROJ4_VERSION = "2.23.0";

/**
 * Recorded Egypt 1907 datum shift (D-97): 3-parameter towgs84,
 * rotations and scale zero, mounted exactly as recorded in the
 * context pack. Direction (§5.2): proj4 `towgs84` parameters
 * transform FROM the local datum (Egypt 1907) TO WGS84; the
 * inverse direction applies their exact inverse. The sign
 * convention is proven by a directional test, positive and
 * negative (AC-01/§8) — a flipped sign is the classic silent
 * hundreds-of-metres error.
 */
export const EGYPT_1907_TOWGS84 = "-130.5,-105.3,145.6,0,0,0,0";

/** Declared validity range, judged on the WGS84 pivot (§5.5). */
export interface CrsValidityRange {
  minLongitude: number;
  maxLongitude: number;
  minLatitude: number;
  maxLatitude: number;
  /** Human-readable range, named in refusal messages (D-103). */
  label: string;
}

/** One catalog CRS: definition string, units, validity (§4.2/§5.5). */
export interface CrsDefinition {
  id: CrsId;
  /** Explicit proj4 definition string (our data, §5.2). */
  proj4: string;
  units: CrsUnits;
  geographic: boolean;
  validity: CrsValidityRange;
}

export const CRS_DEFINITIONS: Record<CrsId, CrsDefinition> = {
  "EPSG:4326": {
    id: "EPSG:4326",
    proj4: "+proj=longlat +datum=WGS84 +no_defs +type=crs",
    units: "degrees",
    geographic: true,
    validity: {
      minLongitude: -180,
      maxLongitude: 180,
      minLatitude: -90,
      maxLatitude: 90,
      label: "longitude [-180, 180], latitude [-90, 90]",
    },
  },
  "EPSG:32635": {
    id: "EPSG:32635",
    proj4:
      "+proj=utm +zone=35 +datum=WGS84 +units=m +no_defs +type=crs",
    units: "metres",
    geographic: false,
    validity: {
      // UTM zone 35N: longitude inside the zone (western Egypt),
      // northern latitude inside the UTM definition. A point east
      // of 30°E belongs to zone 36N — refused here, never
      // silently projected into the neighbouring zone.
      minLongitude: 24,
      maxLongitude: 30,
      minLatitude: 0,
      maxLatitude: 84,
      label: "UTM zone 35N (longitude 24°E–30°E, latitude 0°–84°N)",
    },
  },
  "EPSG:32636": {
    id: "EPSG:32636",
    proj4:
      "+proj=utm +zone=36 +datum=WGS84 +units=m +no_defs +type=crs",
    units: "metres",
    geographic: false,
    validity: {
      // UTM zone 36N (§5.5): longitude inside the zone, northern
      // latitude inside the UTM definition. No automatic zone
      // choice and no silent conversion to a neighbouring zone.
      minLongitude: 30,
      maxLongitude: 36,
      minLatitude: 0,
      maxLatitude: 84,
      label: "UTM zone 36N (longitude 30°E–36°E, latitude 0°–84°N)",
    },
  },
  "EPSG:22992": {
    id: "EPSG:22992",
    proj4:
      "+proj=tmerc +lat_0=30 +lon_0=31 +k=1 +x_0=615000 +y_0=810000 " +
      `+a=6378200 +rf=298.3 +towgs84=${EGYPT_1907_TOWGS84} ` +
      "+units=m +no_defs +type=crs",
    units: "metres",
    geographic: false,
    validity: {
      // EPSG area-of-use bounding box (§5.5): the Red Belt
      // onshore 29°E–33°E plus the declared offshore extent.
      // A narrower ground-truth-validated range, once §5.4
      // passes, would tighten this in a new parameter version.
      minLongitude: 29,
      maxLongitude: 34.27,
      minLatitude: 21.99,
      maxLatitude: 33.82,
      label:
        "Egypt 1907 / Red Belt area of use (longitude 29°E–34.27°E, latitude 21.99°N–33.82°N)",
    },
  },
};

/**
 * EPSG:3857 Web Mercator — DISPLAY ONLY (SURVEM-PS-19 D-253,
 * approved 2026-12-15). Deliberately NOT in CRS_DEFINITIONS /
 * CRS_IDS: it can never be a dataset CRS, an import CRS, a
 * converted-export target, or a capture source, so stored
 * data can never carry Web Mercator scale distortion. The
 * basemap layer (lib/basemap.ts) converts dataset → WGS84
 * through this engine, then WGS84 → 3857 by the exact
 * spherical definition, under its own display parameter
 * version so export fingerprints never move. Definition
 * recorded for provenance: EPSG Geodetic Parameter Dataset,
 * spherical Mercator on R = 6,378,137 m.
 */
export const EPSG_3857_DISPLAY_ONLY = {
  id: "EPSG:3857",
  proj4:
    "+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 " +
    "+x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs +type=crs",
  displayOnly: true,
} as const;

/** True when a conversion touches Egypt 1907 on either side. */
export function touchesEgypt1907(source: CrsId, target: CrsId): boolean {
  return source === "EPSG:22992" || target === "EPSG:22992";
}

/**
 * Validation status of a conversion under the current parameter
 * set (§4.1, D-99): WGS84↔UTM is reference-validated; anything
 * touching Egypt 1907 is unvalidated until owner ground-truth
 * validation (§5.4) promotes a parameter-set version — which
 * has NOT happened, so no code path returns
 * `ground-truth-validated` today.
 */
export function crsValidationStatus(
  source: CrsId,
  target: CrsId,
): CrsValidationStatus {
  return touchesEgypt1907(source, target)
    ? "unvalidated"
    : "reference-validated";
}

/**
 * Converted-export block (FR-05, D-99): a non-identity
 * conversion touching Egypt 1907 may not leave the system in a
 * file until ground-truth validation is approved. Identity
 * (same CRS, no conversion) is not a converted export and is
 * not blocked. The block is above permissions — Admin included.
 */
export function isConvertedExportBlocked(
  source: CrsId,
  target: CrsId,
): boolean {
  return source !== target && touchesEgypt1907(source, target);
}

/** Permanent readout warning for unvalidated parameters (§5.4). */
export const EGYPT_1907_UNVALIDATED_WARNING =
  "Egypt 1907 parameters are not ground-truth validated — " +
  "converted readout is indicative only, not an engineering " +
  "deliverable, and converted export is blocked until owner " +
  "ground-truth validation is approved (D-99)";

/**
 * Display/file precision (§5.3, D-100): computation is full
 * double; display rounds projected to 3 decimals (millimetre)
 * and geographic to 8 decimals (≈ millimetre). Converted file
 * coordinates are written at this declared precision.
 */
export function crsDisplayDecimals(units: CrsUnits): number {
  return units === "degrees" ? 8 : 3;
}

/** Format one coordinate value at the declared precision (§5.3). */
export function formatCrsValue(value: number, units: CrsUnits): string {
  return value.toFixed(crsDisplayDecimals(units));
}
