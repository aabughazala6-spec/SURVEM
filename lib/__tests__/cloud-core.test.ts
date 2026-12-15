/**
 * PS-20 core engine tests: hand-built LAS fixtures (1.2
 * format 1, 1.4 format 6), XYZ/CSV heuristic, LAZ named
 * refusals, caps, deterministic decimation, DTM/section
 * known geometry, colours and exports.
 */
import { describe, expect, it } from "vitest";
import {
  dryRunCloudFile,
  parseCloudFile,
  sha256Hex,
} from "../cloud-parse";
import {
  chooseDecimation,
  decimateCloud,
  displayDecimate,
} from "../cloud-decimate";
import {
  cloudColor,
  deriveDtm,
  deriveSection,
  dtmToSurfacePoints,
  exportCloudXyz,
  exportSectionCsv,
  selectGround,
} from "../cloud-derive";
import type { CloudPointArrays } from "../cloud-types";

interface FixturePoint {
  x: number; y: number; z: number;
  intensity: number; cls: number;
}

const RECORD_LENGTH: Record<number, number> = {
  0: 20, 1: 28, 2: 26, 3: 34, 4: 57, 5: 63,
  6: 30, 7: 36, 8: 38, 9: 59, 10: 67,
};

/** Build a minimal valid LAS file in memory. */
function makeLas(opts: {
  minor: 2 | 3 | 4;
  format: number;
  points: FixturePoint[];
  rawFormatByte?: number;
  declaredCount?: number;
  laszipVlr?: boolean;
}): Uint8Array {
  const headerSize = opts.minor === 4 ? 375 : 227;
  const recordLength = RECORD_LENGTH[opts.format] ?? 20;
  const vlrBytes = opts.laszipVlr ? 54 + 4 : 0;
  const offset = headerSize + vlrBytes;
  const bytes = new Uint8Array(offset + opts.points.length * recordLength);
  const view = new DataView(bytes.buffer);
  bytes.set([0x4c, 0x41, 0x53, 0x46], 0); // LASF
  view.setUint8(24, 1);
  view.setUint8(25, opts.minor);
  view.setUint16(94, headerSize, true);
  view.setUint32(96, offset, true);
  view.setUint32(100, opts.laszipVlr ? 1 : 0, true);
  view.setUint8(104, opts.rawFormatByte ?? opts.format);
  view.setUint16(105, recordLength, true);
  const declared = opts.declaredCount ?? opts.points.length;
  view.setUint32(107, Math.min(declared, 0xffffffff), true);
  view.setFloat64(131, 0.001, true);
  view.setFloat64(139, 0.001, true);
  view.setFloat64(147, 0.001, true);
  view.setFloat64(155, 500_000, true);
  view.setFloat64(163, 3_300_000, true);
  view.setFloat64(171, 0, true);
  if (opts.minor === 4) view.setBigUint64(247, BigInt(declared), true);
  if (opts.laszipVlr) {
    const userId = "laszip encoded";
    for (let i = 0; i < userId.length; i += 1) {
      view.setUint8(headerSize + 2 + i, userId.charCodeAt(i));
    }
    view.setUint16(headerSize + 20, 4, true); // VLR data length
  }
  opts.points.forEach((p, i) => {
    const at = offset + i * recordLength;
    view.setInt32(at, Math.round((p.x - 500_000) / 0.001), true);
    view.setInt32(at + 4, Math.round((p.y - 3_300_000) / 0.001), true);
    view.setInt32(at + 8, Math.round(p.z / 0.001), true);
    view.setUint16(at + 12, p.intensity, true);
    if (opts.format <= 5) {
      // Flag bit above the 5-bit class must be masked off.
      view.setUint8(at + 15, p.cls | 0x20);
    } else {
      view.setUint8(at + 16, p.cls);
    }
  });
  return bytes;
}

function makePoints(
  rows: [number, number, number, number?, number?][],
): CloudPointArrays {
  return {
    count: rows.length,
    easting: Float64Array.from(rows.map((r) => r[0])),
    northing: Float64Array.from(rows.map((r) => r[1])),
    elevation: Float64Array.from(rows.map((r) => r[2])),
    classification: Uint8Array.from(rows.map((r) => r[3] ?? 0)),
    intensity: Float32Array.from(rows.map((r) => r[4] ?? NaN)),
  };
}

const text = (s: string): Uint8Array => new TextEncoder().encode(s);

describe("LAS parsing", () => {
  it("parses LAS 1.2 format 1 with scale/offset and masked class", () => {
    const bytes = makeLas({
      minor: 2, format: 1,
      points: [
        { x: 500_010.5, y: 3_300_020.25, z: 101.5, intensity: 700, cls: 2 },
        { x: 500_011, y: 3_300_021, z: 115, intensity: 300, cls: 6 },
        { x: 500_012, y: 3_300_022, z: 99, intensity: 0, cls: 2 },
      ],
    });
    const result = parseCloudFile(bytes, "survey.las");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.format).toBe("las");
    expect(result.value.formatVersion).toBe("1.2");
    expect(result.value.points.count).toBe(3);
    expect(result.value.points.easting[0]).toBeCloseTo(500_010.5, 6);
    expect(result.value.points.northing[0]).toBeCloseTo(3_300_020.25, 6);
    expect(result.value.points.elevation[1]).toBeCloseTo(115, 6);
    expect([...result.value.points.classification]).toEqual([2, 6, 2]);
    expect(result.value.points.intensity[0]).toBe(700);
    expect(result.value.stats.rawCount).toBe(3);
    expect(result.value.stats.classCounts).toEqual({ "2": 2, "6": 1 });
    expect(result.value.stats.unclassified).toBe(false);
    expect(result.value.stats.hasIntensity).toBe(true);
    expect(result.value.stats.minElevation).toBeCloseTo(99, 6);
    expect(result.value.stats.maxElevation).toBeCloseTo(115, 6);
  });

  it("parses LAS 1.4 format 6 with the 64-bit count and full class byte", () => {
    const bytes = makeLas({
      minor: 4, format: 6,
      points: [
        { x: 500_001, y: 3_300_001, z: 50, intensity: 10, cls: 2 },
        { x: 500_002, y: 3_300_002, z: 60, intensity: 20, cls: 18 },
      ],
    });
    const result = parseCloudFile(bytes, "cloud.LAS");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.formatVersion).toBe("1.4");
    expect([...result.value.points.classification]).toEqual([2, 18]);
    expect(result.value.points.elevation[1]).toBeCloseTo(60, 6);
  });

  it("refuses a truncated LAS and a .las without LASF", () => {
    const bytes = makeLas({
      minor: 2, format: 0,
      points: [{ x: 500_001, y: 3_300_001, z: 1, intensity: 0, cls: 0 }],
      declaredCount: 5,
    });
    const truncated = parseCloudFile(bytes, "a.las");
    expect(truncated.ok).toBe(false);
    if (!truncated.ok) expect(truncated.refusal.code).toBe("cloud-parse-failed");
    const fake = parseCloudFile(text("not las at all"), "a.las");
    expect(fake.ok).toBe(false);
    if (!fake.ok) expect(fake.refusal.code).toBe("cloud-parse-failed");
  });

  it("refuses declared raw counts over the cap before allocating", () => {
    const bytes = makeLas({
      minor: 4, format: 6, points: [], declaredCount: 20_000_001,
    });
    const result = parseCloudFile(bytes, "huge.las");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusal.code).toBe("cloud-too-many-points");
  });
});

describe("LAZ refusal (D-275)", () => {
  const point = [{ x: 500_001, y: 3_300_001, z: 1, intensity: 0, cls: 2 }];
  it("by extension, by LASzip VLR, and by compression bits", () => {
    const byExt = parseCloudFile(makeLas({ minor: 2, format: 1, points: point }), "a.laz");
    expect(byExt.ok).toBe(false);
    if (!byExt.ok) {
      expect(byExt.refusal.code).toBe("cloud-laz-unsupported");
      expect(byExt.refusal.message).toMatch(/LAS or XYZ/);
    }
    const byVlr = parseCloudFile(
      makeLas({ minor: 2, format: 1, points: point, laszipVlr: true }), "a.las",
    );
    expect(byVlr.ok).toBe(false);
    if (!byVlr.ok) expect(byVlr.refusal.code).toBe("cloud-laz-unsupported");
    const byBits = parseCloudFile(
      makeLas({ minor: 2, format: 1, points: point, rawFormatByte: 0x81 }), "a.las",
    );
    expect(byBits.ok).toBe(false);
    if (!byBits.ok) expect(byBits.refusal.code).toBe("cloud-laz-unsupported");
  });
});

describe("XYZ/CSV parsing", () => {
  it("parses positional xyz + intensity + classification, skipping comments", () => {
    const result = parseCloudFile(
      text("# drone export\n\n500000 3300000 100.5 900 2\n500001,3300001,101,800,6\n500002;3300002;102;700;2\n"),
      "cloud.xyz",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.format).toBe("xyz");
    expect(result.value.formatVersion).toBeNull();
    expect(result.value.points.count).toBe(3);
    expect([...result.value.points.classification]).toEqual([2, 6, 2]);
    expect(result.value.points.intensity[0]).toBe(900);
    expect(result.value.stats.classCounts).toEqual({ "2": 2, "6": 1 });
  });

  it("maps a named CSV header in any column order", () => {
    const result = parseCloudFile(
      text("classification,elevation,northing,easting,intensity\n2,100,3300000,500000,42\n"),
      "cloud.csv",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.format).toBe("csv");
    expect(result.value.points.easting[0]).toBe(500_000);
    expect(result.value.points.elevation[0]).toBe(100);
    expect(result.value.points.classification[0]).toBe(2);
    expect(result.value.points.intensity[0]).toBe(42);
  });

  it("plain xyz is unclassified with no intensity", () => {
    const result = parseCloudFile(text("1 2 3\n4 5 6\n"), "a.txt");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.stats.unclassified).toBe(true);
    expect(result.value.stats.hasIntensity).toBe(false);
    expect(Number.isNaN(result.value.points.intensity[0])).toBe(true);
  });

  it("non-finite row is a named failure carrying the line", () => {
    const result = parseCloudFile(text("1 2 3\n4 NaN 6\n"), "a.xyz");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.code).toBe("cloud-parse-failed");
      expect(result.refusal.message).toContain("Line 2");
    }
    const short = parseCloudFile(text("1 2\n"), "a.xyz");
    expect(short.ok).toBe(false);
    const badClass = parseCloudFile(text("1 2 3 10 300\n"), "a.xyz");
    expect(badClass.ok).toBe(false);
  });

  it("empty and unsupported files refuse by name; oversize refuses first", () => {
    const empty = parseCloudFile(text("# only a comment\n\n"), "a.xyz");
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.refusal.code).toBe("cloud-empty");
    const unsupported = parseCloudFile(text("1 2 3\n"), "a.ply");
    expect(unsupported.ok).toBe(false);
    if (!unsupported.ok) {
      expect(unsupported.refusal.code).toBe("cloud-format-unsupported");
    }
    const oversize = { byteLength: 500 * 1024 * 1024 + 1, length: 0 };
    const tooLarge = parseCloudFile(
      oversize as unknown as Uint8Array, "a.las",
    );
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) expect(tooLarge.refusal.code).toBe("cloud-file-too-large");
  });

  it("dry-run returns stats and format without points", () => {
    const result = dryRunCloudFile(text("1 2 3\n4 5 9\n"), "a.xyz");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.format).toBe("xyz");
    expect(result.value.stats.rawCount).toBe(2);
    expect(result.value.stats.maxElevation).toBe(9);
  });

  it("sha256Hex matches the known digest of 'abc'", async () => {
    await expect(sha256Hex(text("abc"))).resolves.toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("decimation", () => {
  const grid = makePoints([
    [1, 1, 50], [2, 2, 10], [8, 8, 30], // cell (0,0) at 10 m
    [11, 1, 40], [19, 9, 5], // cell (1,0)
    [1, 11, 20], // cell (0,1)
  ]);

  it("grid-lowest picks the lowest point per cell, deterministically", () => {
    const params = {
      method: "grid-lowest" as const, cellSizeM: 10, seed: null, targetCount: 3,
    };
    const a = decimateCloud(grid, params);
    const b = decimateCloud(grid, params);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect([...a.value.elevation]).toEqual([10, 5, 20]);
    expect([...a.value.easting]).toEqual([...b.value.easting]);
    expect([...a.value.elevation]).toEqual([...b.value.elevation]);
  });

  it("grid-closest picks the point nearest the cell centre", () => {
    const result = decimateCloud(grid, {
      method: "grid-closest", cellSizeM: 10, seed: null, targetCount: 3,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Cell (0,0) centre (5,5): (2,2) and (8,8) tie -> lowest index.
    // Cell (1,0) centre (15,5): (11,1) wins. Cell (0,1): (1,11).
    expect([...result.value.easting]).toEqual([2, 11, 1]);
  });

  it("seeded-sample is deterministic, index-sorted, seed-sensitive", () => {
    const many = makePoints(
      Array.from({ length: 1000 }, (_, i) => [i, i * 2, i % 50] as [number, number, number]),
    );
    const params = {
      method: "seeded-sample" as const, cellSizeM: null, seed: 42, targetCount: 100,
    };
    const a = decimateCloud(many, params);
    const b = decimateCloud(many, params);
    const c = decimateCloud(many, { ...params, seed: 7 });
    expect(a.ok && b.ok && c.ok).toBe(true);
    if (!a.ok || !b.ok || !c.ok) return;
    expect(a.value.count).toBe(100);
    expect([...a.value.easting]).toEqual([...b.value.easting]);
    expect([...a.value.easting]).not.toEqual([...c.value.easting]);
    const sorted = [...a.value.easting].sort((x, y) => x - y);
    expect([...a.value.easting]).toEqual(sorted);
  });

  it("none copies within cap and refuses over cap; bad params refuse", () => {
    const ok = decimateCloud(grid, {
      method: "none", cellSizeM: null, seed: null, targetCount: 6,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.count).toBe(6);
    const huge: CloudPointArrays = { ...grid, count: 2_000_001 };
    const over = decimateCloud(huge, {
      method: "none", cellSizeM: null, seed: null, targetCount: 2_000_001,
    });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.refusal.code).toBe("cloud-cap-exceeded");
    const overSample = decimateCloud(
      { ...grid, count: 3_000_000 },
      { method: "seeded-sample", cellSizeM: null, seed: 1, targetCount: 2_000_001 },
    );
    expect(overSample.ok).toBe(false);
    const badCell = decimateCloud(grid, {
      method: "grid-lowest", cellSizeM: 0, seed: null, targetCount: 1,
    });
    expect(badCell.ok).toBe(false);
    if (!badCell.ok) expect(badCell.refusal.code).toBe("cloud-input-invalid");
  });

  it("chooseDecimation: none when it fits, sized grid otherwise", () => {
    const bounds = {
      minEasting: 0, maxEasting: 2000, minNorthing: 0, maxNorthing: 2000,
    };
    expect(chooseDecimation(1_000_000, bounds).method).toBe("none");
    const chosen = chooseDecimation(10_000_000, bounds);
    expect(chosen.method).toBe("grid-closest");
    expect(chosen.targetCount).toBe(2_000_000);
    expect(chosen.cellSizeM).toBeGreaterThan(1.4);
    expect(chosen.cellSizeM).toBeLessThan(1.6);
  });

  it("geographic CRS refuses grid decimation; auto-choice is seeded (M1)", () => {
    const refused = decimateCloud(grid, {
      method: "grid-closest", cellSizeM: 10, seed: null, targetCount: 3,
    }, "EPSG:4326");
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.refusal.code).toBe("cloud-geographic-crs");
      expect(refused.refusal.message).toMatch(/degrees/);
    }
    // Metre-free paths stay allowed on degrees.
    expect(decimateCloud(grid, {
      method: "seeded-sample", cellSizeM: null, seed: 1, targetCount: 3,
    }, "EPSG:4326").ok).toBe(true);
    const bounds = {
      minEasting: 31, maxEasting: 32, minNorthing: 30, maxNorthing: 31,
    };
    expect(chooseDecimation(10_000_000, bounds, "EPSG:4326").method)
      .toBe("seeded-sample");
    expect(chooseDecimation(10, bounds, "EPSG:4326").method).toBe("none");
    const badSeed = decimateCloud(grid, {
      method: "seeded-sample", cellSizeM: null, seed: 1.5, targetCount: 3,
    });
    expect(badSeed.ok).toBe(false);
  });

  it("displayDecimate strides deterministically under the cap", () => {
    const many = makePoints(
      Array.from({ length: 1000 }, (_, i) => [i, 0, 0] as [number, number, number]),
    );
    const shown = displayDecimate(many, 100);
    expect(shown.total).toBe(1000);
    expect(shown.shown).toBe(100);
    expect(shown.points.easting[1]).toBe(10);
    const all = displayDecimate(many, 5000);
    expect(all.shown).toBe(1000);
  });
});

describe("DTM derivation", () => {
  const cloud = makePoints([
    [1, 1, 10, 2], [2, 2, 12, 2], [11, 1, 20, 2], [1, 11, 30, 6],
  ]);

  it("known grid: mean rule, empty cell null and counted", () => {
    const result = deriveDtm(cloud, {
      cellSizeM: 10, cellRule: "mean",
      groundSelection: "all-points", groundCellSizeM: null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.originEasting).toBe(0);
    expect(result.value.columns).toBe(2);
    expect(result.value.rows).toBe(2);
    expect(result.value.cells).toEqual([11, 20, 30, null]);
    expect(result.value.emptyCellCount).toBe(1);
    expect(result.value.inputPointCount).toBe(4);
    expect(result.value.groundPointCount).toBe(4);
  });

  it("min and median rules; ground-class excludes the building", () => {
    const min = deriveDtm(cloud, {
      cellSizeM: 10, cellRule: "min",
      groundSelection: "ground-class", groundCellSizeM: null,
    });
    expect(min.ok).toBe(true);
    if (min.ok) {
      expect(min.value.groundPointCount).toBe(3);
      // Grid spans the ground extent only (building excluded).
      expect(min.value.cells).toEqual([10, 20]);
      expect(min.value.emptyCellCount).toBe(0);
    }
    const medianCloud = makePoints([[1, 1, 10], [2, 2, 20], [3, 3, 60]]);
    const median = deriveDtm(medianCloud, {
      cellSizeM: 10, cellRule: "median",
      groundSelection: "all-points", groundCellSizeM: null,
    });
    expect(median.ok).toBe(true);
    if (median.ok) expect(median.value.cells).toEqual([20]);
  });

  it("no ground class and over-cap grids refuse by name", () => {
    const unclassified = makePoints([[1, 1, 10], [2, 2, 12]]);
    const noGround = deriveDtm(unclassified, {
      cellSizeM: 10, cellRule: "mean",
      groundSelection: "ground-class", groundCellSizeM: null,
    });
    expect(noGround.ok).toBe(false);
    if (!noGround.ok) expect(noGround.refusal.code).toBe("cloud-no-ground-points");
    const wide = makePoints([[0, 0, 1], [5000, 5000, 2]]);
    const overCap = deriveDtm(wide, {
      cellSizeM: 1, cellRule: "mean",
      groundSelection: "all-points", groundCellSizeM: null,
    });
    expect(overCap.ok).toBe(false);
    if (!overCap.ok) expect(overCap.refusal.code).toBe("cloud-cap-exceeded");
    const badCell = deriveDtm(wide, {
      cellSizeM: -1, cellRule: "mean",
      groundSelection: "all-points", groundCellSizeM: null,
    });
    expect(badCell.ok).toBe(false);
  });

  it("geographic CRS refuses DTM, section and ground paths (M1)", () => {
    const dtm = deriveDtm(cloud, {
      cellSizeM: 10, cellRule: "mean",
      groundSelection: "all-points", groundCellSizeM: null,
    }, "EPSG:4326");
    expect(dtm.ok).toBe(false);
    if (!dtm.ok) expect(dtm.refusal.code).toBe("cloud-geographic-crs");
    const lowest = deriveDtm(cloud, {
      cellSizeM: 10, cellRule: "mean",
      groundSelection: "lowest-in-cell", groundCellSizeM: 10,
    }, "EPSG:4326");
    expect(lowest.ok).toBe(false);
    if (!lowest.ok) {
      expect(lowest.refusal.code).toBe("cloud-geographic-crs");
    }
    const section = deriveSection(cloud, {
      line: [[0, 0], [100, 0]], stripWidthM: 10,
      groundSelection: "ground-class", groundCellSizeM: null,
    }, "EPSG:4326");
    expect(section.ok).toBe(false);
    if (!section.ok) {
      expect(section.refusal.code).toBe("cloud-geographic-crs");
    }
    // Projected CRS derives as before; non-finite refuses.
    expect(deriveDtm(cloud, {
      cellSizeM: 10, cellRule: "mean",
      groundSelection: "all-points", groundCellSizeM: null,
    }, "EPSG:32636").ok).toBe(true);
    const nanCloud = makePoints([[Number.NaN, 1, 10, 2]]);
    expect(deriveDtm(nanCloud, {
      cellSizeM: 10, cellRule: "mean",
      groundSelection: "all-points", groundCellSizeM: null,
    }).ok).toBe(false);
  });

  it("lowest-in-cell ground selection keeps one lowest per cell", () => {
    const ground = selectGround(cloud, "lowest-in-cell", 10);
    expect(ground.count).toBe(3);
    expect([...ground.elevation].sort((a, b) => a - b)).toEqual([10, 20, 30]);
  });

  it("dtmToSurfacePoints gives cell centres and strides over cap", () => {
    const dtm = deriveDtm(cloud, {
      cellSizeM: 10, cellRule: "mean",
      groundSelection: "all-points", groundCellSizeM: null,
    });
    expect(dtm.ok).toBe(true);
    if (!dtm.ok) return;
    const surface = dtmToSurfacePoints(dtm.value);
    expect(surface).toEqual([
      { easting: 5, northing: 5, elevation: 11 },
      { easting: 15, northing: 5, elevation: 20 },
      { easting: 5, northing: 15, elevation: 30 },
    ]);
    expect(dtmToSurfacePoints(dtm.value, 2)).toHaveLength(2);
  });
});

describe("section derivation", () => {
  it("known geometry: strip filter, signed offsets, chainage sort", () => {
    const cloud = makePoints([
      [10, 3, 5, 2], [20, -4, 6, 2], [30, 20, 7, 2], [5, 0, 4, 2],
    ]);
    const result = deriveSection(cloud, {
      line: [[0, 0], [100, 0]], stripWidthM: 10,
      groundSelection: "all-points", groundCellSizeM: null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.lengthM).toBe(100);
    expect(result.value.inputPointCount).toBe(4);
    expect(result.value.points.map((p) => p.chainageM)).toEqual([5, 10, 20]);
    expect(result.value.points.map((p) => p.offsetM)).toEqual([0, 3, -4]);
    expect(result.value.points.map((p) => p.elevation)).toEqual([4, 5, 6]);
  });

  it("polyline chainage accumulates across the bend", () => {
    const cloud = makePoints([[100, 10, 8, 2]]);
    const result = deriveSection(cloud, {
      line: [[0, 0], [100, 0], [100, 100]], stripWidthM: 4,
      groundSelection: "ground-class", groundCellSizeM: null,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.lengthM).toBe(200);
    expect(result.value.points[0]?.chainageM).toBeCloseTo(110, 9);
    expect(result.value.points[0]?.offsetM).toBeCloseTo(0, 9);
  });

  it("invalid lines refuse by name", () => {
    const cloud = makePoints([[1, 1, 1, 2]]);
    const oneVertex = deriveSection(cloud, {
      line: [[0, 0]], stripWidthM: 10,
      groundSelection: "all-points", groundCellSizeM: null,
    });
    expect(oneVertex.ok).toBe(false);
    if (!oneVertex.ok) expect(oneVertex.refusal.code).toBe("cloud-input-invalid");
    const zeroLength = deriveSection(cloud, {
      line: [[5, 5], [5, 5]], stripWidthM: 10,
      groundSelection: "all-points", groundCellSizeM: null,
    });
    expect(zeroLength.ok).toBe(false);
  });
});

describe("colour and export", () => {
  const cloud = makePoints([
    [0, 0, 0, 2, 0], [1, 1, 100, 6, 65535], [2, 2, 50, 9, NaN],
  ]);
  const stats = { minElevation: 0, maxElevation: 100 };

  it("height ramp ends differ; flat range is mid-ramp", () => {
    expect(cloudColor(cloud, 0, "height", stats)).toBe("rgb(49,54,149)");
    expect(cloudColor(cloud, 1, "height", stats)).toBe("rgb(215,60,45)");
    expect(cloudColor(cloud, 2, "height", { minElevation: 5, maxElevation: 5 }))
      .not.toBe("rgb(49,54,149)");
  });

  it("classification palette and intensity grey incl. NaN", () => {
    expect(cloudColor(cloud, 0, "classification")).toBe("rgb(170,125,75)");
    expect(cloudColor(cloud, 1, "classification")).toBe("rgb(220,70,55)");
    expect(cloudColor(cloud, 2, "classification")).toBe("rgb(45,110,220)");
    expect(cloudColor(cloud, 0, "intensity")).toBe("rgb(0,0,0)");
    expect(cloudColor(cloud, 1, "intensity")).toBe("rgb(255,255,255)");
    expect(cloudColor(cloud, 2, "intensity")).toBe("rgb(128,128,128)");
    expect(cloudColor(cloud, 99, "height", stats)).toBe("rgb(0,0,0)");
  });

  it("XYZ export round-trips through the parser with its header", () => {
    const exported = exportCloudXyz(cloud, "decimation: none, seed n/a");
    expect(exported).toContain("# SURVEM point cloud export: 3 points");
    expect(exported).toContain("# decimation: none, seed n/a");
    const back = parseCloudFile(text(exported), "roundtrip.xyz");
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.value.points.count).toBe(3);
    expect([...back.value.points.classification]).toEqual([2, 6, 9]);
    expect(back.value.points.elevation[1]).toBe(100);
  });

  it("section CSV has the declared header and rows", () => {
    const csv = exportSectionCsv({
      points: [{ chainageM: 5, offsetM: -1.5, elevation: 42.25, classification: 2 }],
      inputPointCount: 10,
      lengthM: 100,
    });
    expect(csv).toBe(
      "chainage_m,offset_m,elevation,classification\n5.000,-1.500,42.250,2\n",
    );
  });
});
