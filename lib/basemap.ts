/**
 * Esri basemap tiles — SURVEM-PS-19 (D-251–D-268, approved
 * 2026-12-15 with D-252 amended after the P-02 live terms
 * check). Pure tile mathematics: no DOM, no network, no
 * storage. The application layer (components/use-basemap.ts)
 * owns image loading; this module only decides WHICH tiles a
 * view needs and where each lands on screen.
 *
 * Licensing ground rules baked in (P-02 findings):
 * - Official route only: ArcGIS Location Platform API key
 *   with the Static basemap tiles privilege, referrer-
 *   restricted, expiring ≤ 1 year. The key is declared
 *   non-secret client configuration (D-254) supplied via
 *   NEXT_PUBLIC_ESRI_API_KEY; absent key = named unavailable
 *   state. There is NO keyless fallback — the classic
 *   keyless endpoints are not clearly licensed for
 *   commercial use and are never requested.
 * - Online only (D-258): SURVEM never writes tiles to the
 *   service-worker cache (cross-origin is uncacheable there)
 *   nor to any persistent store; the in-memory image cache
 *   dies with the page. Honest limit (review m4): the
 *   browser's own HTTP cache may still hold tile responses
 *   per Esri's cache headers — that is outside SURVEM's
 *   control and is declared in the privacy disclosure.
 * - Attribution is part of the layer definition and is
 *   rendered whenever tiles show (D-256).
 *
 * Display transform (D-253): dataset coordinates convert to
 * WGS84 through the PS-09 engine, then to EPSG:3857 Web
 * Mercator by its exact spherical definition below. EPSG:3857
 * is display-only — never a dataset CRS, import, export, or
 * capture source — and converted values are never stored.
 * The screen↔Mercator mapping is the affine fit through three
 * transformed screen points, so meridian convergence and
 * local scale are honoured instead of assumed away; over a
 * survey-sized extent the affine residual is sub-pixel.
 */
import { convertCoordinate } from "./crs-engine";
import { isCrsId, type CrsId } from "./crs-types";
import { screenToWorld } from "./map-geometry";
import type { MapPanelSize, MapViewState } from "./map-types";

/** Separate display parameter version (D-253): PS-09 export
 * fingerprints under CRS_PARAMETER_SET_VERSION never move. */
export const BASEMAP_DISPLAY_PARAMETER_VERSION = "basemap-display-v1";

/** EPSG:3857 sphere radius (exact definition, metres). */
export const WEB_MERCATOR_RADIUS_M = 6378137;
/** Half the EPSG:3857 world extent: π·R = 20037508.342789244. */
export const WEB_MERCATOR_HALF_EXTENT_M = Math.PI * WEB_MERCATOR_RADIUS_M;
/** Latitude where Mercator y reaches the half extent. */
export const WEB_MERCATOR_MAX_LATITUDE = 85.05112878;
/** Tile edge in pixels for every Esri layer here. */
export const BASEMAP_TILE_SIZE_PX = 256;
/** Declared zoom bounds (D-257): beyond these the basemap
 * declares its limit instead of inventing detail. */
export const BASEMAP_MIN_ZOOM = 0;
export const BASEMAP_MAX_ZOOM = 19;
/** In-memory tile image cap (D-263); oldest evicted first. */
export const BASEMAP_TILE_CACHE_MAX = 256;
/** Hung-tile timeout (review M4): a tile that neither loads
 * nor errors within this window is treated as failed (and
 * the lower-zoom fallback engages) instead of loading
 * forever. */
export const BASEMAP_TILE_TIMEOUT_MS = 15_000;
/** Lowest zoom the 404 fallback may descend to (review M3):
 * below this the tile is declared failed, not invented. */
export const BASEMAP_FALLBACK_MIN_ZOOM = 0;

/**
 * Named basemap transform refusal (review M2): the view
 * cannot be placed on the earth (centre outside CRS
 * validity, Egypt 1907 defence-in-depth, non-finite input).
 * Callers declare the basemap unavailable; the grid keeps
 * drawing (D-262).
 */
export class BasemapTransformError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BasemapTransformError";
  }
}

/** The three approved layers (D-252 amended): imagery
 * default, streets, outdoor — no plain topographic style
 * exists in the Static Basemap Tiles service. */
export const BASEMAP_LAYER_IDS = ["imagery", "streets", "outdoor"] as const;
export type BasemapLayerId = (typeof BASEMAP_LAYER_IDS)[number];

export interface BasemapLayer {
  id: BasemapLayerId;
  /** Tile URL template; {z}/{y}/{x} and {token} substituted. */
  urlTemplate: string;
  /** Mandatory attribution, shown whenever tiles show. */
  attribution: string;
}

const STATIC_TILES =
  "https://static-map-tiles-api.arcgis.com/arcgis/rest/services/" +
  "static-basemap-tiles-service/v1/arcgis";

export const BASEMAP_LAYERS: Record<BasemapLayerId, BasemapLayer> = {
  imagery: {
    id: "imagery",
    // World Imagery tile service with token, as Esri
    // documents for imagery-base display (P-02).
    urlTemplate:
      "https://ibasemaps-api.arcgis.com/arcgis/rest/services/" +
      "World_Imagery/MapServer/tile/{z}/{y}/{x}?token={token}",
    attribution:
      "Powered by Esri — Source: Esri, Maxar, Earthstar " +
      "Geographics, and the GIS User Community",
  },
  streets: {
    id: "streets",
    urlTemplate: `${STATIC_TILES}/streets/static/tile/{z}/{y}/{x}?token={token}`,
    attribution:
      "Powered by Esri — Sources: Esri, HERE, Garmin, " +
      "OpenStreetMap contributors, and the GIS user community",
  },
  outdoor: {
    id: "outdoor",
    urlTemplate: `${STATIC_TILES}/outdoor/static/tile/{z}/{y}/{x}?token={token}`,
    attribution:
      "Powered by Esri — Sources: Esri, HERE, Garmin, " +
      "OpenStreetMap contributors, and the GIS user community",
  },
};

/** Build one tile URL. The key travels only to Esri. */
export function basemapTileUrl(
  layer: BasemapLayerId,
  z: number,
  x: number,
  y: number,
  apiKey: string,
): string {
  return BASEMAP_LAYERS[layer].urlTemplate
    .replace("{z}", String(z))
    .replace("{y}", String(y))
    .replace("{x}", String(x))
    .replace("{token}", encodeURIComponent(apiKey));
}

/** Declared key state (D-254): absent/blank is unavailable,
 * never a silent keyless request. */
export function basemapApiKey(raw: string | undefined): string | null {
  const key = raw?.trim() ?? "";
  return key === "" ? null : key;
}

/**
 * Whether the basemap may run on a dataset CRS (D-260):
 * Egypt 1907 is blocked by name until owner ground-truth
 * (satellite imagery under >100 m-uncertain points misleads
 * more than an empty grid); an undeclared/unknown CRS cannot
 * be placed on the earth at all.
 */
export type BasemapEligibility =
  | { ok: true; crsId: CrsId }
  | { ok: false; reason: "egypt-1907-blocked" | "crs-undeclared" };

export function basemapEligibility(
  crsId: string | null | undefined,
): BasemapEligibility {
  if (crsId === "EPSG:22992") {
    return { ok: false, reason: "egypt-1907-blocked" };
  }
  if (crsId === null || crsId === undefined || !isCrsId(crsId)) {
    return { ok: false, reason: "crs-undeclared" };
  }
  return { ok: true, crsId };
}

/** WGS84 longitude/latitude → EPSG:3857 metres (exact
 * spherical Mercator). Declared latitude clamp (review m5):
 * latitudes beyond ±85.05112878° clamp to the Mercator
 * validity edge (the poles have no finite Mercator y) —
 * display only, stored coordinates never change. Longitude
 * is never wrapped. Non-finite input is a named refusal,
 * never a NaN tile. */
export function lonLatToWebMercator(
  longitude: number,
  latitude: number,
): { x: number; y: number } {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
    throw new BasemapTransformError(
      "basemap display conversion needs finite longitude/latitude",
    );
  }
  const clamped = Math.max(
    -WEB_MERCATOR_MAX_LATITUDE,
    Math.min(WEB_MERCATOR_MAX_LATITUDE, latitude),
  );
  const lonRad = (longitude * Math.PI) / 180;
  const latRad = (clamped * Math.PI) / 180;
  return {
    x: WEB_MERCATOR_RADIUS_M * lonRad,
    y:
      WEB_MERCATOR_RADIUS_M *
      Math.log(Math.tan(Math.PI / 4 + latRad / 2)),
  };
}

/** EPSG:3857 metres → WGS84 longitude/latitude (inverse). */
export function webMercatorToLonLat(
  x: number,
  y: number,
): { longitude: number; latitude: number } {
  return {
    longitude: (x / WEB_MERCATOR_RADIUS_M) * (180 / Math.PI),
    latitude:
      (2 * Math.atan(Math.exp(y / WEB_MERCATOR_RADIUS_M)) - Math.PI / 2) *
      (180 / Math.PI),
  };
}

/**
 * One dataset coordinate → EPSG:3857 display metres, via the
 * PS-09 engine to WGS84 (never for Egypt 1907: eligibility
 * blocks it before any conversion, D-260).
 */
export function datasetToWebMercator(
  crsId: CrsId,
  easting: number,
  northing: number,
): { x: number; y: number } {
  // Defence in depth (review m2, D-260): eligibility blocks
  // Egypt 1907 in the UI, and the tile mathematics refuses
  // it again here, so no future caller can place Egypt 1907
  // points on imagery by skipping the eligibility check.
  if (crsId === "EPSG:22992") {
    throw new BasemapTransformError(
      "basemap display conversion is blocked for Egypt 1907 " +
        "(EPSG:22992) until owner ground-truth (D-99/D-260)",
    );
  }
  if (!Number.isFinite(easting) || !Number.isFinite(northing)) {
    throw new BasemapTransformError(
      "basemap display conversion needs finite coordinates",
    );
  }
  if (crsId === "EPSG:4326") {
    return lonLatToWebMercator(easting, northing);
  }
  const result = convertCoordinate(
    { kind: "projected", easting, northing },
    crsId,
    "EPSG:4326",
  );
  if (result.coordinate.kind !== "geographic") {
    throw new BasemapTransformError(
      "basemap display conversion did not yield geographic",
    );
  }
  return lonLatToWebMercator(
    result.coordinate.longitude,
    result.coordinate.latitude,
  );
}

/** Affine screen(px) → Mercator(m): [a b; c d] + [e f]. */
export interface ScreenMercatorAffine {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

/**
 * Fit the affine through three transformed screen points.
 * Corner validity (review M2): at wide zooms the panel
 * corners can leave the CRS validity range while the view
 * centre is perfectly placeable — sampling only the corners
 * would kill the whole basemap for a valid job. So sampling
 * shrinks toward the panel centre (interior sampling): try
 * the corners first, then progressively inset triples, and
 * fit the affine from whichever triple converts. Only when
 * even a near-centre triple cannot convert (the view itself
 * is off the earth) is a named BasemapTransformError
 * thrown — the caller declares basemap unavailable and the
 * grid keeps drawing (D-262). Tiles beyond validity simply
 * have no rows to request (y-clamp in basemapTilesForView).
 */
const AFFINE_SAMPLE_INSETS = [0, 0.2, 0.35, 0.45, 0.49] as const;

export function screenMercatorAffine(
  crsId: CrsId,
  view: MapViewState,
  size: MapPanelSize,
): ScreenMercatorAffine {
  if (!(size.width > 0) || !(size.height > 0)) {
    throw new BasemapTransformError(
      "basemap display conversion needs a positive panel size",
    );
  }
  const at = (sx: number, sy: number) => {
    const world = screenToWorld(view, size, { x: sx, y: sy });
    return datasetToWebMercator(crsId, world.easting, world.northing);
  };
  let lastError: unknown = null;
  for (const inset of AFFINE_SAMPLE_INSETS) {
    const x0 = inset * size.width;
    const y0 = inset * size.height;
    const spanX = (1 - 2 * inset) * size.width;
    const spanY = (1 - 2 * inset) * size.height;
    try {
      const origin = at(x0, y0);
      const right = at(x0 + spanX, y0);
      const down = at(x0, y0 + spanY);
      const affine: ScreenMercatorAffine = {
        a: (right.x - origin.x) / spanX,
        b: (down.x - origin.x) / spanY,
        c: (right.y - origin.y) / spanX,
        d: (down.y - origin.y) / spanY,
        e: 0,
        f: 0,
      };
      affine.e = origin.x - affine.a * x0 - affine.b * y0;
      affine.f = origin.y - affine.c * x0 - affine.d * y0;
      if (
        ![affine.a, affine.b, affine.c, affine.d, affine.e, affine.f]
          .every(Number.isFinite) ||
        affine.a * affine.d - affine.b * affine.c === 0
      ) {
        throw new BasemapTransformError(
          "basemap display affine is degenerate",
        );
      }
      return affine;
    } catch (error) {
      lastError = error;
    }
  }
  throw new BasemapTransformError(
    "basemap view cannot be placed on the earth: " +
      (lastError instanceof Error ? lastError.message : "conversion failed"),
  );
}

/** Apply the affine: screen px → Mercator metres. */
export function affineToMercator(
  affine: ScreenMercatorAffine,
  sx: number,
  sy: number,
): { x: number; y: number } {
  return {
    x: affine.a * sx + affine.b * sy + affine.e,
    y: affine.c * sx + affine.d * sy + affine.f,
  };
}

/** Inverse affine: Mercator metres → screen px. */
export function affineToScreen(
  affine: ScreenMercatorAffine,
  mx: number,
  my: number,
): { x: number; y: number } {
  const det = affine.a * affine.d - affine.b * affine.c;
  if (det === 0) {
    throw new BasemapTransformError("basemap affine is degenerate");
  }
  const dx = mx - affine.e;
  const dy = my - affine.f;
  return {
    x: (affine.d * dx - affine.b * dy) / det,
    y: (affine.a * dy - affine.c * dx) / det,
  };
}

/** Mercator metres per screen pixel along x (zoom driver). */
export function mercatorMetresPerPixel(affine: ScreenMercatorAffine): number {
  return Math.hypot(affine.a, affine.c);
}

/**
 * Tile zoom whose native resolution (156543.03392 / 2^z
 * Mercator m/px at the equator) is closest to the view's,
 * clamped to the declared bounds.
 */
export function basemapZoomFor(affine: ScreenMercatorAffine): number {
  const mpp = mercatorMetresPerPixel(affine);
  if (!Number.isFinite(mpp) || mpp <= 0) return BASEMAP_MIN_ZOOM;
  const exact = Math.log2((2 * WEB_MERCATOR_HALF_EXTENT_M) /
    BASEMAP_TILE_SIZE_PX / mpp);
  return Math.max(
    BASEMAP_MIN_ZOOM,
    Math.min(BASEMAP_MAX_ZOOM, Math.round(exact)),
  );
}

/** One tile to draw: identity + its screen quad corners
 * (top-left, top-right, bottom-left in CSS px). */
export interface BasemapTilePlacement {
  z: number;
  x: number;
  y: number;
  /** Cache/identity key "layer/z/y/x". */
  key: string;
  topLeft: { x: number; y: number };
  topRight: { x: number; y: number };
  bottomLeft: { x: number; y: number };
}

/**
 * Every tile intersecting the panel at the fitted zoom.
 * Tile x wraps at the antimeridian (the earth repeats);
 * tile y never wraps — rows outside [0, 2^z) do not exist
 * and are simply not requested.
 */
export function basemapTilesForView(
  layer: BasemapLayerId,
  crsId: CrsId,
  view: MapViewState,
  size: MapPanelSize,
): { zoom: number; tiles: BasemapTilePlacement[] } {
  const affine = screenMercatorAffine(crsId, view, size);
  const zoom = basemapZoomFor(affine);
  const count = 2 ** zoom;
  const tileMetres = (2 * WEB_MERCATOR_HALF_EXTENT_M) / count;
  // Mercator bounds of the four screen corners.
  const corners = [
    affineToMercator(affine, 0, 0),
    affineToMercator(affine, size.width, 0),
    affineToMercator(affine, 0, size.height),
    affineToMercator(affine, size.width, size.height),
  ];
  const minX = Math.min(...corners.map((c) => c.x));
  const maxX = Math.max(...corners.map((c) => c.x));
  const minY = Math.min(...corners.map((c) => c.y));
  const maxY = Math.max(...corners.map((c) => c.y));
  const x0 = Math.floor((minX + WEB_MERCATOR_HALF_EXTENT_M) / tileMetres);
  const x1 = Math.floor((maxX + WEB_MERCATOR_HALF_EXTENT_M) / tileMetres);
  const y0 = Math.floor((WEB_MERCATOR_HALF_EXTENT_M - maxY) / tileMetres);
  const y1 = Math.floor((WEB_MERCATOR_HALF_EXTENT_M - minY) / tileMetres);
  const tiles: BasemapTilePlacement[] = [];
  for (let ty = y0; ty <= y1; ty += 1) {
    if (ty < 0 || ty >= count) continue;
    for (let tx = x0; tx <= x1; tx += 1) {
      const wrappedX = ((tx % count) + count) % count;
      const mercLeft = -WEB_MERCATOR_HALF_EXTENT_M + tx * tileMetres;
      const mercTop = WEB_MERCATOR_HALF_EXTENT_M - ty * tileMetres;
      tiles.push({
        z: zoom,
        x: wrappedX,
        y: ty,
        key: `${layer}/${zoom}/${ty}/${wrappedX}`,
        topLeft: affineToScreen(affine, mercLeft, mercTop),
        topRight: affineToScreen(affine, mercLeft + tileMetres, mercTop),
        bottomLeft: affineToScreen(affine, mercLeft, mercTop - tileMetres),
      });
    }
  }
  return { zoom, tiles };
}
