/**
 * Map types — SURVEM-PS-08 P-02 (§4, decisions D-79–D-92 approved
 * 2026-12-14).
 *
 * Pure types only: no Dexie, no DOM, no React. The pure modules
 * `lib/map-geometry.ts` (transforms/extent/grid), `lib/map-index.ts`
 * (grid index + hit-testing), and `lib/map-scene.ts` (deterministic
 * scene-command list, D-80) take a snapshot + view state + layers +
 * panel size and return screen positions, draw commands, and hit
 * results — they never see a `projectId` and never touch storage
 * (§6.3). Scope and permission checks live in the application layer
 * (`lib/map-data.ts`, P-03), not here.
 *
 * The map plots one Dataset's points in their stored coordinates
 * exactly as recorded (D-79): no CRS conversion, no basemap, no
 * network. Easting is the horizontal axis, northing the vertical,
 * north up, one scale for both axes (1:1, §5.2). A snapshot is a
 * declared read image at a Dataset version (§4.1) — never a source
 * of truth, and building a scene never writes anything (FR-09).
 *
 * Invalid view parameters are named `MapError`s (§4.3), never a
 * silently drawn corrupt view. Degenerate data (empty, single
 * point, zero extent, undeclared CRS, non-finite coordinates) is
 * classified and counted, never hidden (D-89, invariant 7).
 */
import type {
  CrsDescriptor,
  HeightKind,
  PointAccuracy,
  PointOrigin,
  PointStatus,
} from "./types";

// ---------------------------------------------------------------------------
// Units and CRS context — §4.1/§4.4
// ---------------------------------------------------------------------------

/**
 * Axis units of the plotted coordinates (§4.1): `metres` for a
 * projected CRS (UTM / Egypt 1907), `degrees` for geographic
 * EPSG:4326, `unknown` when the Dataset declares no CRS. Units are
 * part of the display, never an implicit assumption — a scale bar
 * in metres is only ever drawn for `metres` (D-88).
 */
export const MAP_UNITS = ["metres", "degrees", "unknown"] as const;
export type MapUnits = (typeof MAP_UNITS)[number];

/** Units a CRS descriptor implies; null (undeclared) is `unknown`. */
export function mapUnitsForCrs(crs: CrsDescriptor | null): MapUnits {
  if (crs === null) return "unknown";
  return crs.family === "wgs84-geographic" ? "degrees" : "metres";
}

// ---------------------------------------------------------------------------
// MapPoint — §4.2 transient display point (not a record)
// ---------------------------------------------------------------------------

/**
 * Lightweight display point (§4.2). The snapshot load (P-03) reads
 * full `SurveyPoint` records and converts them to this shape at
 * once; full records are not retained in panel state. The inspector
 * card reads the full record on selection via the existing
 * `getPoint` path. Coordinates are exactly as stored — a
 * non-finite coordinate is excluded from drawing and counted
 * (FR-10), never repaired here.
 */
export interface MapPoint {
  /** Point identity — selection lands in `selectedPointId` (D-83). */
  id: string;
  /** Point code — label, search, and deterministic tie-breaks. */
  code: string;
  /** X in the Dataset's CRS, exactly as stored. */
  easting: number;
  /** Y in the Dataset's CRS, exactly as stored. */
  northing: number;
  /** Z in metres, null for a 2D point — inspector only (D-09). */
  elevation: number | null;
  heightKind: HeightKind;
  origin: PointOrigin;
  status: PointStatus;
  /** Inspector only; never drawn as a label (§5.3). */
  description?: string;
  /** Accuracy as recorded (D-08) — inspector only. */
  accuracy?: PointAccuracy;
}

/** A point can be plotted only with finite stored coordinates. */
export function isDrawablePoint(point: MapPoint): boolean {
  return Number.isFinite(point.easting) && Number.isFinite(point.northing);
}

// ---------------------------------------------------------------------------
// Snapshot — §4.1 declared read image
// ---------------------------------------------------------------------------

/**
 * Pure-layer snapshot input: one Dataset's points (active and
 * archived together, §4.2 — the archived layer toggles without a
 * re-read) plus the context that must travel with the drawing.
 * Counts are derived by the pure layer (`assessMapSnapshot`), so
 * the panel context and the scene can never disagree; P-03 fills
 * the §4.1 context from the same derivation.
 */
export interface MapSnapshot {
  datasetId: string;
  /** Dataset version at the snapshot read (§4.1, D-91). */
  datasetVersion: number;
  /** CRS descriptor at load; null when undeclared (D-89). */
  crs: CrsDescriptor | null;
  points: readonly MapPoint[];
}

/** Snapshot counts (§4.1) — every emptiness is explained. */
export interface MapCounts {
  /** Active points loaded, drawable or not. */
  activeLoaded: number;
  /** Archived points loaded, drawable or not. */
  archivedLoaded: number;
  /** Active points with finite stored coordinates. */
  activeDrawable: number;
  /** Archived points with finite stored coordinates. */
  archivedDrawable: number;
  /** Points excluded from drawing for non-finite coordinates. */
  undrawable: number;
  /** First undrawable codes (deterministic order, capped). */
  undrawableCodes: string[];
  /**
   * Geographic points stored outside longitude/latitude range —
   * drawn raw and counted, never clipped or wrapped (§5.6).
   * Always 0 for projected/undeclared CRS.
   */
  outOfRangeGeographic: number;
}

/** Cap on undrawable codes named in counts (§5.6 "first codes"). */
export const MAX_UNDRAWABLE_CODES = 5;

// ---------------------------------------------------------------------------
// View state and layers — §4.3, transient only (D-87)
// ---------------------------------------------------------------------------

/**
 * View state (§4.3): center in Dataset coordinates, `scale` in
 * screen pixels per Dataset unit. One scale for both axes (1:1).
 * Transient session state — never stored, never part of any
 * engineering computation; it is a lens, not data.
 */
export interface MapViewState {
  centerEasting: number;
  centerNorthing: number;
  /** Screen pixels per Dataset unit; finite and > 0. */
  scale: number;
}

/** Declared layers (D-81). Toggling never re-reads data (FR-04). */
export interface MapLayers {
  /** Archived points — off by default, distinguished when on. */
  showArchived: boolean;
  /** Code labels under the deterministic cap (§5.4). */
  showLabels: boolean;
  /** Coordinate grid + scale bar (§5.5). */
  showGrid: boolean;
}

export const DEFAULT_MAP_LAYERS: MapLayers = {
  showArchived: false,
  showLabels: true,
  showGrid: true,
};

/** Panel size in CSS pixels. Zero means hidden — no draw (§5.6). */
export interface MapPanelSize {
  width: number;
  height: number;
}

/** A screen position in CSS pixels from the panel's top-left. */
export interface ScreenPoint {
  x: number;
  y: number;
}

/** Axis-aligned extent in Dataset coordinates. */
export interface MapExtent {
  minEasting: number;
  maxEasting: number;
  minNorthing: number;
  maxNorthing: number;
}

// ---------------------------------------------------------------------------
// Degenerate classification — D-89 (§5.6)
// ---------------------------------------------------------------------------

/**
 * Primary degenerate kind of a snapshot under the current layers.
 * Geographic distortion and undeclared CRS are orthogonal flags on
 * the assessment, not kinds — a single geographic point is both.
 */
export const MAP_DEGENERATE_KINDS = [
  "empty",
  "all-archived-hidden",
  "archived-drawable-hidden",
  "none-drawable",
  "single-displayed",
  "zero-extent",
  "normal",
] as const;
export type MapDegenerateKind = (typeof MAP_DEGENERATE_KINDS)[number];

/**
 * Snapshot assessment: degenerate kind, units, declared warnings,
 * and counts. Pure and deterministic — input point order never
 * changes it (AC-02).
 */
export interface MapAssessment {
  kind: MapDegenerateKind;
  units: MapUnits;
  /** False when the Dataset declares no CRS (raw plot, D-89). */
  crsDeclared: boolean;
  /**
   * True for geographic CRS: degrees are not distances and the
   * shape is distorted away from the equator — the panel must
   * warn and must not draw a metric scale bar (§4.4, D-88).
   */
  geographicDistortion: boolean;
  /**
   * True when displayed coordinates are so large (or their span
   * overflows a double) that fit/grid arithmetic needs the
   * declared extreme-coordinate guards (P-07 M1, §10.4). The
   * stored values are still plotted/searchable as recorded;
   * grid lines may be omitted where a rounded step is below
   * the representable spacing at that magnitude.
   */
  extremeCoordinates: boolean;
  counts: MapCounts;
  /** Drawable points the current layers display. */
  displayedCount: number;
  /** Extent of displayed drawable points; null when none. */
  displayedExtent: MapExtent | null;
}

// ---------------------------------------------------------------------------
// Scene commands — D-80 pure draw list for the P-04 canvas renderer
// ---------------------------------------------------------------------------

/**
 * One grid line (§5.5): a rounded coordinate value and its screen
 * position. `axis: "easting"` is a vertical line at `screen` px
 * from the left; `"northing"` is horizontal from the top.
 */
export interface GridLineCommand {
  type: "grid-line";
  axis: "easting" | "northing";
  /** Rounded Dataset-coordinate value of the line. */
  value: number;
  /** Screen position in CSS pixels along the cross axis. */
  screen: number;
  /** Axis value label, formatted for the grid step. */
  label: string;
}

/** A plotted point inside a batched points command. */
export interface ScenePoint {
  id: string;
  code: string;
  x: number;
  y: number;
}

/**
 * Batched points (§5.2: one path per layer/state, never a draw
 * call per point). Archived points are distinguished by shape AND
 * tone (D-81, D-90) — the renderer maps tone to its palette, so
 * colors stay a theme concern outside the pure layer.
 */
export interface PointsCommand {
  type: "points";
  status: PointStatus;
  shape: "circle" | "hollow-square";
  /** Symbol radius in CSS pixels — a location symbol, not area. */
  radiusPx: number;
  /** Deterministic order: code, then id (AC-02). */
  points: ScenePoint[];
}

/**
 * A code label anchored at its point's screen position (§5.4).
 * `code` is the full stored code; `text` is what is drawn —
 * truncated with an ellipsis at the declared pixel cap (P-07
 * m7), never condensed by the canvas. The full code stays in
 * the inspector card and search.
 */
export interface LabelCommand {
  type: "label";
  id: string;
  code: string;
  text: string;
  x: number;
  y: number;
}

/** Selection emphasis ring, drawn last above everything (§5.2). */
export interface SelectedCommand {
  type: "selected";
  id: string;
  code: string;
  x: number;
  y: number;
  radiusPx: number;
}

/**
 * Scale bar (§5.5): a rounded 1-2-5 length in Dataset units and
 * its pixel length at the current scale. The label carries the
 * unit only when one is declared — never a claimed metre on
 * degrees or unknown units (D-88).
 */
export interface ScaleBarCommand {
  type: "scale-bar";
  /** Rounded length in Dataset units (1-2-5 series). */
  value: number;
  lengthPx: number;
  /** e.g. "100 m", "0.5°", or bare "100" when units unknown. */
  label: string;
}

/**
 * One surface overlay polyline (PS-16 D-211): contour minor /
 * major, or a TIN edge. Screen points in draw order; `closed`
 * joins last to first. Drawn above the grid, below points.
 */
export interface SurfaceLineCommand {
  type: "surface-line";
  kind: "contour" | "contour-major" | "triangle";
  closed: boolean;
  points: ScreenPoint[];
}

/** Fixed north arrow — north is always up, no view rotation. */
export interface NorthArrowCommand {
  type: "north-arrow";
}

export type MapSceneCommand =
  | GridLineCommand
  | SurfaceLineCommand
  | PointsCommand
  | LabelCommand
  | SelectedCommand
  | ScaleBarCommand
  | NorthArrowCommand;

/** Scene counts — displayed/hidden/label numbers for the panel. */
export interface MapSceneCounts extends MapCounts {
  displayedActive: number;
  displayedArchived: number;
  /** Displayed points whose screen position is inside the panel. */
  inFrame: number;
  /** In-frame displayed active points (P-07 m4 wording). */
  inFrameActive: number;
  /** In-frame displayed archived points (P-07 m4 wording). */
  inFrameArchived: number;
  /** Displayed points outside the current view (layer ≠ frame). */
  outsideView: number;
  /** Labels actually drawn in-frame (P-07 m6). */
  labelsShown: number;
  /**
   * Points without a drawn label because the cap, overlap rule,
   * label layer, or a zero-size panel hid it (§5.4, P-07 m9) —
   * declared, never silent. On a non-zero panel this counts
   * in-frame points only; on a zero-size panel it counts every
   * displayed point, since none can be labelled there.
   */
  labelsHidden: number;
  /** Surface overlay segments drawn (PS-16 D-211 cap). */
  surfaceSegmentsDrawn?: number;
  /** Surface overlay segments past the cap, declared. */
  surfaceSegmentsHidden?: number;
}

/**
 * Built scene: deterministic command list plus the assessment and
 * counts the panel declares alongside it. Same snapshot + view +
 * layers + size + selection = identical scene (AC-02).
 */
export interface MapScene {
  commands: MapSceneCommand[];
  assessment: MapAssessment;
  counts: MapSceneCounts;
  /** True when the panel had zero size — no draw, no crash. */
  zeroSize: boolean;
}

// ---------------------------------------------------------------------------
// Hit-testing — §5.4
// ---------------------------------------------------------------------------

/** Cap on alternative candidates listed in a hit result. */
export const MAX_HIT_ALTERNATIVES = 20;

/**
 * Hit-test result: the nearest displayed point within the declared
 * pixel radius, ties broken deterministically by smaller code then
 * id. `candidateCount` counts every displayed point within the
 * radius (overlap declaration, §5.6); `alternatives` lists the
 * others in the same deterministic order, capped.
 */
export interface MapHitResult {
  point: MapPoint;
  /** Screen distance from the click to the point, CSS pixels. */
  distancePx: number;
  candidateCount: number;
  alternatives: MapPoint[];
}

// ---------------------------------------------------------------------------
// Named errors — §4.3/§6.3
// ---------------------------------------------------------------------------

export const MAP_ERROR_CODES = [
  "invalid-view",
  "invalid-size",
  "invalid-zoom",
] as const;
export type MapErrorCode = (typeof MAP_ERROR_CODES)[number];

/**
 * Named pure-layer error. The layer above converts it to a Result
 * error or keeps the previous view with a declaration (§6.3) — a
 * corrupt view is never drawn.
 */
export class MapError extends Error {
  readonly code: MapErrorCode;

  constructor(code: MapErrorCode, message: string) {
    super(message);
    this.name = "MapError";
    this.code = code;
  }
}
