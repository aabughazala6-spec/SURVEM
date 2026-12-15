/**
 * PS-16 triangulation tests (D-196): known-answer grids,
 * degenerate inputs, determinism, and a brute-force Delaunay
 * property check on small random sets (every triangle's
 * circumcircle must contain no other point strictly inside).
 */
import { describe, expect, it } from "vitest";
import { incircleStrict } from "../surface-predicates";
import { triangulate } from "../surface-triangulation";

function grid(nx: number, ny: number, ox = 0, oy = 0) {
  const points = [];
  for (let y = 0; y < ny; y += 1) {
    for (let x = 0; x < nx; x += 1) {
      points.push({ easting: ox + x * 10, northing: oy + y * 10 });
    }
  }
  return points;
}

/** Deterministic RNG (mulberry32) — never Math.random. */
function rng(seed: number): () => number {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("triangulate known answers", () => {
  it("single triangle", () => {
    const result = triangulate([
      { easting: 0, northing: 0 },
      { easting: 10, northing: 0 },
      { easting: 0, northing: 10 },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.triangles).toEqual([[0, 1, 2]]);
      expect(result.hullPointCount).toBe(3);
    }
  });

  it("square with centre: 4 triangles, hull 4", () => {
    const result = triangulate([
      { easting: 0, northing: 0 },
      { easting: 10, northing: 0 },
      { easting: 10, northing: 10 },
      { easting: 0, northing: 10 },
      { easting: 5, northing: 5 },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.triangles).toHaveLength(4);
      expect(result.hullPointCount).toBe(4);
    }
  });

  it("5x5 grid: Euler count 32, hull 16 (collinear hull points count)", () => {
    const result = triangulate(grid(5, 5));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.triangles).toHaveLength(32);
      expect(result.hullPointCount).toBe(16);
    }
  });

  it("two collinear rows: strip triangulates, hull is all 10", () => {
    const points = [
      ...[0, 1, 2, 3, 4].map((x) => ({ easting: x * 10, northing: 0 })),
      ...[0, 1, 2, 3, 4].map((x) => ({ easting: x * 10, northing: 10 })),
    ];
    const result = triangulate(points);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.triangles).toHaveLength(8);
      expect(result.hullPointCount).toBe(10);
    }
  });

  it("collinear hull edge with interior point", () => {
    const result = triangulate([
      { easting: 0, northing: 0 },
      { easting: 10, northing: 0 },
      { easting: 20, northing: 0 },
      { easting: 10, northing: 10 },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.triangles).toHaveLength(2);
  });

  it("large UTM coordinates triangulate identically to local", () => {
    const local = triangulate(grid(6, 6));
    const utm = triangulate(grid(6, 6, 500000, 3000000));
    expect(local.ok && utm.ok).toBe(true);
    if (local.ok && utm.ok) {
      expect(utm.triangles).toEqual(local.triangles);
    }
  });

  it("Egypt 1907-scale coordinates", () => {
    const result = triangulate(grid(8, 8, 615000, 810000));
    expect(result.ok).toBe(true);
  });

  it("deterministic: same input, byte-identical triangles", () => {
    const random = rng(7);
    const points = Array.from({ length: 300 }, () => ({
      easting: random() * 1000,
      northing: random() * 1000,
    }));
    const first = triangulate(points);
    const second = triangulate(points);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("fewer than 3 points refuses", () => {
    expect(triangulate([{ easting: 0, northing: 0 }]).ok).toBe(false);
  });
});

describe("triangulate vs brute-force Delaunay property", () => {
  it.each([11, 23, 97])(
    "seed %i: no point strictly inside any circumcircle",
    (seed) => {
      const random = rng(seed);
      const points = Array.from({ length: 60 }, () => ({
        easting: random() * 500,
        northing: random() * 500,
      }));
      const result = triangulate(points);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      for (const [a, b, c] of result.triangles) {
        const pa = points[a];
        const pb = points[b];
        const pc = points[c];
        points.forEach((p, index) => {
          if (index === a || index === b || index === c) return;
          expect(
            incircleStrict(
              pa.easting, pa.northing,
              pb.easting, pb.northing,
              pc.easting, pc.northing,
              p.easting, p.northing,
            ),
          ).toBe(false);
        });
      }
    },
  );

  it("clustered + sparse mix stays integral", () => {
    const random = rng(5);
    const points = [
      ...Array.from({ length: 200 }, () => ({
        easting: random() * 10,
        northing: random() * 10,
      })),
      ...Array.from({ length: 50 }, () => ({
        easting: random() * 5000,
        northing: random() * 5000,
      })),
    ];
    const result = triangulate(points);
    expect(result.ok).toBe(true);
  });

  it("points on a circle plus centre (cocircular stress)", () => {
    const points = Array.from({ length: 24 }, (_, i) => {
      const angle = (i / 24) * Math.PI * 2;
      return {
        easting: 100 + 50 * Math.cos(angle),
        northing: 100 + 50 * Math.sin(angle),
      };
    });
    points.push({ easting: 100, northing: 100 });
    const result = triangulate(points);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.hullPointCount).toBe(24);
  });
});
