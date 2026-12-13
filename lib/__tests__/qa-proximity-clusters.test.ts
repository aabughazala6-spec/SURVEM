/**
 * Duplicate-proximity clustering tests — SURVEM-PS-06 P-07
 * review fix M2 (§5.2, FR-02).
 *
 * The dual-tree connected-components + closest-pair engine in
 * `lib/qa-proximity-clusters.ts` is checked against a brute-force
 * reference (test-only pairwise enumeration) on deterministic
 * pseudo-random point sets across densities and radii: cluster
 * membership and exact nearest-pair distance must match. The
 * dense-crowd shapes that were quadratic under neighbour-pair
 * enumeration (5,000 points in a 0.04 m patch; two separated
 * dense crowds; identical coordinates) are asserted correct —
 * the literal timing evidence lives in `npm run bench:qa`
 * (scripts/benchmark-qa.ts stress section, 5k and 50k).
 */
import { describe, expect, it } from "vitest";
import {
  proximityClusters,
  type ProximityPoint,
} from "../qa-proximity-clusters";

/** Deterministic LCG so the reference cases never change. */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/** Brute-force reference: pairwise union + pairwise nearest. */
function referenceClusters(
  points: ProximityPoint[],
  radius: number,
): Array<{ members: number[]; nearest: number }> {
  const parent = points.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i];
    return i;
  };
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const d = Math.hypot(
        points[i].easting - points[j].easting,
        points[i].northing - points[j].northing,
      );
      if (d <= radius) parent[find(j)] = find(i);
    }
  }
  const byRoot = new Map<number, number[]>();
  points.forEach((_, i) => {
    const root = find(i);
    const members = byRoot.get(root);
    if (members) members.push(i);
    else byRoot.set(root, [i]);
  });
  const clusters: Array<{ members: number[]; nearest: number }> = [];
  byRoot.forEach((members) => {
    if (members.length < 2) return;
    let nearest = Infinity;
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const d = Math.hypot(
          points[members[i]].easting - points[members[j]].easting,
          points[members[i]].northing - points[members[j]].northing,
        );
        if (d < nearest) nearest = d;
      }
    }
    clusters.push({ members, nearest });
  });
  clusters.sort((a, b) => a.members[0] - b.members[0]);
  return clusters;
}

describe("proximityClusters vs brute-force reference (M2)", () => {
  it("matches membership and nearest distance across densities/radii", () => {
    const cases: Array<{ seed: number; n: number; span: number; radius: number }> = [
      { seed: 1, n: 200, span: 10, radius: 0.05 }, // sparse: no clusters
      { seed: 2, n: 300, span: 2, radius: 0.05 }, // mixed chains
      { seed: 3, n: 300, span: 0.5, radius: 0.05 }, // dense
      { seed: 4, n: 250, span: 0.04, radius: 0.05 }, // one crowd
      { seed: 5, n: 300, span: 5, radius: 1.5 }, // large radius
      { seed: 6, n: 400, span: 1, radius: 0.2 }, // boundary-rich
      { seed: 7, n: 120, span: 0.1, radius: 0.05 },
    ];
    for (const { seed, n, span, radius } of cases) {
      const rand = rng(seed);
      const points: ProximityPoint[] = Array.from({ length: n }, () => ({
        easting: 500_000 + rand() * span,
        northing: 1_000_000 + rand() * span,
      }));
      const expected = referenceClusters(points, radius);
      const actual = proximityClusters(points, radius);
      expect(actual.length, `seed ${seed}`).toBe(expected.length);
      actual.forEach((cluster, i) => {
        expect(cluster.memberIndexes, `seed ${seed} cluster ${i}`).toEqual(
          expected[i].members,
        );
        expect(
          cluster.nearestDistanceM,
          `seed ${seed} cluster ${i} nearest`,
        ).toBeCloseTo(expected[i].nearest, 12);
      });
    }
  });

  it("chains, radius equality and identical coordinates stay exact", () => {
    const points: ProximityPoint[] = [
      { easting: 0, northing: 0 },
      { easting: 0.05, northing: 0 }, // exactly at radius from 0
      { easting: 0.1, northing: 0 }, // chained through 1
      { easting: 5, northing: 5 },
      { easting: 5, northing: 5 }, // identical: nearest 0
      { easting: 9, northing: 9 }, // alone
    ];
    const clusters = proximityClusters(points, 0.05);
    expect(clusters).toHaveLength(2);
    expect(clusters[0].memberIndexes).toEqual([0, 1, 2]);
    expect(clusters[0].nearestDistanceM).toBeCloseTo(0.05, 12);
    expect(clusters[1].memberIndexes).toEqual([3, 4]);
    expect(clusters[1].nearestDistanceM).toBe(0);
  });

  it("5,000-point dense crowd is one exact cluster (M2 shape)", () => {
    const cols = Math.ceil(Math.sqrt(5000));
    const points: ProximityPoint[] = Array.from({ length: 5000 }, (_, i) => ({
      easting: 500_000 + (i % cols) * (0.04 / cols),
      northing: 1_000_000 + Math.floor(i / cols) * (0.04 / cols),
    }));
    const clusters = proximityClusters(points, 0.05);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].memberIndexes).toHaveLength(5000);
    expect(clusters[0].nearestDistanceM).toBeCloseTo(0.04 / cols, 9);
  });

  it("two separated dense crowds stay two clusters", () => {
    const crowd = (offsetE: number): ProximityPoint[] =>
      Array.from({ length: 2000 }, (_, i) => ({
        easting: offsetE + (i % 45) * 0.001,
        northing: 1_000_000 + Math.floor(i / 45) * 0.001,
      }));
    // Crowds 0.2 m apart edge-to-edge: no cross edge at r = 0.05.
    const points = [...crowd(500_000), ...crowd(500_000.245)];
    const clusters = proximityClusters(points, 0.05);
    expect(clusters).toHaveLength(2);
    expect(clusters[0].memberIndexes).toHaveLength(2000);
    expect(clusters[1].memberIndexes).toHaveLength(2000);
    expect(clusters[0].nearestDistanceM).toBeCloseTo(0.001, 9);
  });

  it("50,000 identical coordinates are one cluster at distance 0", () => {
    const points: ProximityPoint[] = Array.from({ length: 50_000 }, () => ({
      easting: 500_000,
      northing: 1_000_000,
    }));
    const clusters = proximityClusters(points, 0.05);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].memberIndexes).toHaveLength(50_000);
    expect(clusters[0].nearestDistanceM).toBe(0);
  });
});
