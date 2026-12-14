/**
 * Map scene / assessment tests — SURVEM-PS-08 P-02 (§5.3–§5.6,
 * AC-02 determinism, D-81/D-84/D-89). Degenerate matrix, archived
 * distinction, label cap/overlap determinism, input-order
 * independence, and declared counts.
 */
import { describe, expect, it } from "vitest";
import {
  LABEL_CAP,
  assessMapSnapshot,
  buildMapScene,
  pointRadiusPx,
  selectDisplayedPoints,
} from "../map-scene";
import {
  DEFAULT_MAP_LAYERS,
  type MapLayers,
  type MapPoint,
  type MapSnapshot,
  type MapViewState,
} from "../map-types";
import type { CrsDescriptor } from "../types";

const UTM: CrsDescriptor = { id: "EPSG:32636", name: "WGS84 / UTM zone 36N", family: "utm" };
const WGS84: CrsDescriptor = { id: "EPSG:4326", name: "WGS84", family: "wgs84-geographic" };
const SIZE = { width: 800, height: 600 };
const VIEW: MapViewState = { centerEasting: 0, centerNorthing: 0, scale: 1 };

let seq = 0;
function point(overrides: Partial<MapPoint> = {}): MapPoint {
  seq += 1;
  return {
    id: `point-${seq}`,
    code: `P${seq}`,
    easting: seq * 10,
    northing: 0,
    elevation: null,
    heightKind: "unknown",
    origin: "manual",
    status: "active",
    ...overrides,
  };
}

function snapshot(
  points: MapPoint[],
  crs: CrsDescriptor | null = UTM,
): MapSnapshot {
  return { datasetId: "dataset-1", datasetVersion: 3, crs, points };
}

function scene(
  points: MapPoint[],
  overrides: {
    layers?: MapLayers;
    view?: MapViewState;
    size?: { width: number; height: number };
    selectedPointId?: string | null;
    crs?: CrsDescriptor | null;
  } = {},
) {
  return buildMapScene({
    snapshot: snapshot(points, overrides.crs === undefined ? UTM : overrides.crs),
    view: overrides.view ?? VIEW,
    layers: overrides.layers ?? DEFAULT_MAP_LAYERS,
    size: overrides.size ?? SIZE,
    selectedPointId: overrides.selectedPointId ?? null,
  });
}

describe("degenerate assessment matrix (D-89, §5.6)", () => {
  it("empty Dataset", () => {
    const assessment = assessMapSnapshot(snapshot([]), DEFAULT_MAP_LAYERS);
    expect(assessment.kind).toBe("empty");
    expect(assessment.displayedCount).toBe(0);
    expect(assessment.displayedExtent).toBeNull();
    expect(assessment.counts).toMatchObject({ activeLoaded: 0, archivedLoaded: 0 });
  });

  it("all archived with the layer off, then on", () => {
    const points = [
      point({ status: "archived" }),
      point({ status: "archived" }),
    ];
    expect(assessMapSnapshot(snapshot(points), DEFAULT_MAP_LAYERS).kind).toBe(
      "all-archived-hidden",
    );
    const on = assessMapSnapshot(snapshot(points), {
      ...DEFAULT_MAP_LAYERS,
      showArchived: true,
    });
    expect(on.kind).toBe("normal");
    expect(on.displayedCount).toBe(2);
  });

  it("active points all non-finite: none-drawable, counted", () => {
    const assessment = assessMapSnapshot(
      snapshot([point({ easting: Number.NaN }), point({ northing: Number.POSITIVE_INFINITY })]),
      DEFAULT_MAP_LAYERS,
    );
    expect(assessment.kind).toBe("none-drawable");
    expect(assessment.counts.undrawable).toBe(2);
  });

  it("single displayed point and zero extent", () => {
    expect(assessMapSnapshot(snapshot([point()]), DEFAULT_MAP_LAYERS).kind).toBe(
      "single-displayed",
    );
    const coincident = [
      point({ easting: 5, northing: 5 }),
      point({ easting: 5, northing: 5 }),
      point({ easting: 5, northing: 5 }),
    ];
    expect(assessMapSnapshot(snapshot(coincident), DEFAULT_MAP_LAYERS).kind).toBe(
      "zero-extent",
    );
  });

  it("undeclared CRS: raw plot flags, unknown units", () => {
    const assessment = assessMapSnapshot(snapshot([point(), point()], null), DEFAULT_MAP_LAYERS);
    expect(assessment.crsDeclared).toBe(false);
    expect(assessment.units).toBe("unknown");
    expect(assessment.geographicDistortion).toBe(false);
    expect(assessment.kind).toBe("normal");
  });

  it("geographic: distortion flag and out-of-range count, drawn raw", () => {
    const points = [
      point({ easting: 31.2, northing: 30.0 }),
      point({ easting: 190, northing: 30.0 }), // longitude out of range
      point({ easting: 31.3, northing: -95 }), // latitude out of range
    ];
    const assessment = assessMapSnapshot(snapshot(points, WGS84), DEFAULT_MAP_LAYERS);
    expect(assessment.units).toBe("degrees");
    expect(assessment.geographicDistortion).toBe(true);
    expect(assessment.counts.outOfRangeGeographic).toBe(2);
    // Out-of-range points still display at their raw values.
    expect(assessment.displayedCount).toBe(3);
  });
});

describe("scene building (D-80/D-81)", () => {
  it("archived off by default and counted; on = distinguished batch first", () => {
    const points = [
      point({ code: "A1", easting: 0, northing: 0 }),
      point({ code: "X1", easting: 10, northing: 0, status: "archived" }),
      point({ code: "X2", easting: 20, northing: 0, status: "archived" }),
    ];
    const off = scene(points);
    expect(off.counts).toMatchObject({
      activeLoaded: 1,
      archivedLoaded: 2,
      displayedActive: 1,
      displayedArchived: 0,
    });
    expect(off.commands.filter((c) => c.type === "points")).toHaveLength(1);

    const on = scene(points, {
      layers: { ...DEFAULT_MAP_LAYERS, showArchived: true },
    });
    const batches = on.commands.filter((c) => c.type === "points");
    expect(batches).toHaveLength(2);
    expect(batches[0]).toMatchObject({ status: "archived", shape: "hollow-square" });
    expect(batches[1]).toMatchObject({ status: "active", shape: "circle" });
    expect(on.counts.displayedArchived).toBe(2);
  });

  it("non-finite points excluded, counted, first codes deterministic", () => {
    const undrawable = ["U7", "U3", "U1", "U5", "U2", "U6", "U4"].map((code) =>
      point({ code, easting: Number.NaN }),
    );
    const built = scene([point({ code: "A1", easting: 0, northing: 0 }), ...undrawable]);
    expect(built.counts.undrawable).toBe(7);
    expect(built.counts.undrawableCodes).toEqual(["U1", "U2", "U3", "U4", "U5"]);
    const batch = built.commands.find((c) => c.type === "points");
    expect(batch?.type === "points" && batch.points.map((p) => p.code)).toEqual(["A1"]);
  });

  it("grid and scale bar follow the grid layer; north arrow always", () => {
    const on = scene([point()]);
    expect(on.commands.some((c) => c.type === "grid-line")).toBe(true);
    expect(on.commands.some((c) => c.type === "scale-bar")).toBe(true);
    const off = scene([point()], {
      layers: { ...DEFAULT_MAP_LAYERS, showGrid: false },
    });
    expect(off.commands.some((c) => c.type === "grid-line")).toBe(false);
    expect(off.commands.some((c) => c.type === "scale-bar")).toBe(false);
    expect(off.commands.at(-1)).toEqual({ type: "north-arrow" });
  });

  it("geographic scale bar never claims metres", () => {
    const built = scene([point({ easting: 31.2, northing: 30 })], {
      crs: WGS84,
      view: { centerEasting: 31.2, centerNorthing: 30, scale: 10_000 },
    });
    const bar = built.commands.find((c) => c.type === "scale-bar");
    expect(bar?.type === "scale-bar" && bar.label).toBe("0.01°");
  });

  it("off-frame points still draw (no silent drop) but are not in-frame", () => {
    const built = scene([
      point({ code: "IN", easting: 0, northing: 0 }),
      point({ code: "OUT", easting: 100_000, northing: 0 }),
    ]);
    expect(built.counts.inFrame).toBe(1);
    const batch = built.commands.find((c) => c.type === "points");
    expect(batch?.type === "points" && batch.points).toHaveLength(2);
  });

  it("zero-size panel: empty declared scene, counts intact", () => {
    const built = scene([point(), point({ status: "archived" })], {
      size: { width: 0, height: 0 },
    });
    expect(built.zeroSize).toBe(true);
    expect(built.commands).toEqual([]);
    expect(built.counts).toMatchObject({ activeLoaded: 1, archivedLoaded: 1 });
    // Zero-size honesty (m9): every displayed point is
    // unlabelled and outside the (absent) view.
    expect(built.counts.labelsHidden).toBe(1);
    expect(built.counts.outsideView).toBe(1);
  });

  it("selected point gets ring and label; hidden archived selection gets neither", () => {
    const active = point({ code: "A1", easting: 0, northing: 0 });
    const archived = point({ code: "X1", easting: 10, northing: 0, status: "archived" });
    const built = scene([active, archived], { selectedPointId: active.id });
    expect(built.commands.find((c) => c.type === "selected")).toMatchObject({
      id: active.id,
      code: "A1",
      x: 400,
      y: 300,
    });
    expect(
      built.commands.some((c) => c.type === "label" && c.id === active.id),
    ).toBe(true);

    const hidden = scene([active, archived], { selectedPointId: archived.id });
    expect(hidden.commands.some((c) => c.type === "selected")).toBe(false);
    expect(hidden.commands.some((c) => c.type === "label" && c.id === archived.id)).toBe(false);
  });
});

describe("labels: cap, overlap, determinism (§5.4, AC-02)", () => {
  it("cap 300 with declared hidden count on a 400-point grid", () => {
    // 20×20 grid, 40px spacing at scale 1 in a 1600×1600 panel:
    // label rectangles (≤32px wide, 12px high) never overlap, so
    // only the cap hides labels: 400 in frame, 300 shown, 100 hidden.
    const points: MapPoint[] = [];
    for (let i = 0; i < 20; i += 1) {
      for (let j = 0; j < 20; j += 1) {
        points.push(
          point({
            id: `g-${i}-${j}`,
            code: `G${i}x${j}`,
            easting: i * 40 - 380,
            northing: j * 40 - 380,
          }),
        );
      }
    }
    const built = scene(points, { size: { width: 1600, height: 1600 } });
    expect(built.counts.inFrame).toBe(400);
    expect(built.counts.labelsShown).toBe(LABEL_CAP);
    expect(built.counts.labelsHidden).toBe(100);
    const labeled = new Set(
      built.commands.filter((c) => c.type === "label").map((c) => c.id),
    );
    // Nearest-center first: the center point is labeled, a corner is not.
    expect(labeled.has("g-9-9")).toBe(true);
    expect(labeled.has("g-0-0")).toBe(false);
  });

  it("overlapping labels: nearer center wins, hidden counted", () => {
    const near = point({ id: "near", code: "NEARPOINT", easting: 0, northing: 0 });
    const far = point({ id: "far", code: "FARPOINT", easting: 5, northing: 0 });
    const built = scene([far, near]);
    const labels = built.commands.filter((c) => c.type === "label");
    expect(labels.map((c) => c.id)).toEqual(["near"]);
    expect(built.counts.labelsHidden).toBe(1);
  });

  it("selected label is unconditional even when it overlaps", () => {
    const a = point({ id: "a", code: "AAAAAAA", easting: 0, northing: 0 });
    const b = point({ id: "b", code: "BBBBBBB", easting: 5, northing: 0 });
    const built = scene([a, b], { selectedPointId: "b" });
    const labels = built.commands.filter((c) => c.type === "label");
    expect(labels[0]?.id).toBe("b");
  });

  it("labels off: none shown, hidden count stays honest (P-07 m9)", () => {
    const built = scene(
      [
        point({ easting: 0, northing: 0 }),
        point({ easting: 50, northing: 0 }),
      ],
      { layers: { ...DEFAULT_MAP_LAYERS, showLabels: false } },
    );
    expect(built.commands.some((c) => c.type === "label")).toBe(false);
    expect(built.counts.labelsShown).toBe(0);
    expect(built.counts.labelsHidden).toBe(built.counts.inFrame);
    expect(built.counts.labelsHidden).toBeGreaterThan(0);
  });

  it("scene is identical under input shuffling (AC-02)", () => {
    const points: MapPoint[] = [];
    for (let i = 0; i < 60; i += 1) {
      points.push(
        point({
          id: `s-${i}`,
          code: `S${String(i).padStart(2, "0")}`,
          easting: (i % 10) * 37 - 160,
          northing: Math.floor(i / 10) * 53 - 130,
          status: i % 7 === 0 ? "archived" : "active",
        }),
      );
    }
    const layers = { ...DEFAULT_MAP_LAYERS, showArchived: true };
    const forward = scene(points, { layers, selectedPointId: "s-25" });
    const reversed = scene([...points].reverse(), {
      layers,
      selectedPointId: "s-25",
    });
    expect(reversed).toEqual(forward);
    // Same input again: byte-identical command list.
    expect(scene(points, { layers, selectedPointId: "s-25" })).toEqual(forward);
  });
});

describe("displayed selection and radius (§5.4)", () => {
  it("selectDisplayedPoints: active always, archived by layer, sorted", () => {
    const points = [
      point({ code: "B2", status: "archived" }),
      point({ code: "A1" }),
      point({ code: "A0", easting: Number.NaN }),
    ];
    expect(
      selectDisplayedPoints(points, DEFAULT_MAP_LAYERS).map((p) => p.code),
    ).toEqual(["A1"]);
    expect(
      selectDisplayedPoints(points, { ...DEFAULT_MAP_LAYERS, showArchived: true }).map(
        (p) => p.code,
      ),
    ).toEqual(["A1", "B2"]);
  });

  it("point radius shrinks with in-frame density within bounds", () => {
    expect(pointRadiusPx(0)).toBe(4);
    expect(pointRadiusPx(199)).toBe(4);
    expect(pointRadiusPx(200)).toBe(3.5);
    expect(pointRadiusPx(1_000)).toBe(3);
    expect(pointRadiusPx(5_000)).toBe(2.5);
    expect(pointRadiusPx(20_000)).toBe(2);
    expect(pointRadiusPx(50_000)).toBe(2);
  });
});

describe("P-07 scene honesty (M1/m4/m6/m7/m9)", () => {
  it("in-frame vs outside-view counts split by status (m4)", () => {
    const built = scene(
      [
        point({ code: "IN-A", easting: 0, northing: 0 }),
        point({ code: "OUT-A", easting: 100_000, northing: 0 }),
        point({
          code: "IN-X",
          easting: 10,
          northing: 0,
          status: "archived",
        }),
        point({
          code: "OUT-X",
          easting: -100_000,
          northing: 0,
          status: "archived",
        }),
      ],
      { layers: { ...DEFAULT_MAP_LAYERS, showArchived: true } },
    );
    expect(built.counts).toMatchObject({
      displayedActive: 2,
      displayedArchived: 2,
      inFrame: 2,
      inFrameActive: 1,
      inFrameArchived: 1,
      outsideView: 2,
    });
  });

  it("off-frame selected label neither draws nor consumes the cap (m6)", () => {
    const selected = point({
      id: "sel",
      code: "SEL",
      easting: 100_000,
      northing: 0,
    });
    const inside = point({ id: "in", code: "IN", easting: 0, northing: 0 });
    const built = scene([selected, inside], { selectedPointId: "sel" });
    const labels = built.commands.filter((c) => c.type === "label");
    expect(labels.map((c) => c.id)).toEqual(["in"]);
    expect(built.counts.labelsShown).toBe(1);
    expect(built.counts.labelsHidden).toBe(0);
    // The ring still marks the selected point (clamped drawing).
    expect(built.commands.some((c) => c.type === "selected")).toBe(true);
  });

  it("long code truncates with ellipsis at the 140px cap (m7)", () => {
    const longCode = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    const built = scene([
      point({ id: "long", code: longCode, easting: 0, northing: 0 }),
    ]);
    const label = built.commands.find((c) => c.type === "label");
    expect(label?.type).toBe("label");
    if (label?.type === "label") {
      expect(label.code).toBe(longCode);
      expect(label.text.endsWith("…")).toBe(true);
      expect(Array.from(label.text).length).toBeLessThanOrEqual(19);
    }
  });

  it("archived drawable hidden is not 'none-drawable' (m9)", () => {
    const points = [
      point({ code: "BAD", easting: Number.NaN }),
      point({ code: "OLD", easting: 10, northing: 0, status: "archived" }),
    ];
    const assessment = assessMapSnapshot(snapshot(points), DEFAULT_MAP_LAYERS);
    expect(assessment.kind).toBe("archived-drawable-hidden");
    expect(assessment.counts.archivedDrawable).toBe(1);
    expect(assessment.counts.activeDrawable).toBe(0);
    // All archived but all undrawable: none-drawable, honestly.
    const undrawableArchived = assessMapSnapshot(
      snapshot([
        point({ code: "OLD-BAD", easting: Number.NaN, status: "archived" }),
      ]),
      DEFAULT_MAP_LAYERS,
    );
    expect(undrawableArchived.kind).toBe("none-drawable");
  });

  it("extreme coordinates: finite scene, declared flag (M1)", () => {
    const points = [
      point({ id: "west", code: "WEST", easting: -1e308, northing: 0 }),
      point({ id: "east", code: "EAST", easting: 1e308, northing: 0 }),
    ];
    const assessment = assessMapSnapshot(snapshot(points), DEFAULT_MAP_LAYERS);
    expect(assessment.extremeCoordinates).toBe(true);
    const built = scene(points, {
      view: { centerEasting: -1e308, centerNorthing: 0, scale: 1 },
    });
    const batch = built.commands.find((c) => c.type === "points");
    expect(batch?.type).toBe("points");
    if (batch?.type === "points") {
      expect(
        batch.points.every(
          (entry) => Number.isFinite(entry.x) && Number.isFinite(entry.y),
        ),
      ).toBe(true);
    }
    expect(built.counts.inFrame).toBe(1);
    expect(built.counts.outsideView).toBe(1);
  });
});
