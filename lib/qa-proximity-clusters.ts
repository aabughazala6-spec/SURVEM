/**
 * Duplicate-proximity clustering — SURVEM-PS-06 P-07 review fix M2
 * (§5.2, FR-02, D-54 as amended in §10.4).
 *
 * Connected components of the "horizontal distance ≤ radius"
 * graph, plus the exact nearest-pair distance inside each
 * component — without enumerating neighbour pairs.
 *
 * Why not neighbour enumeration: the P-02 implementation queried
 * an R-tree per point and enumerated every returned pair. In a
 * dense crowd (thousands of points mutually within the radius —
 * a duplicated import is exactly this shape) the index returns
 * the whole crowd for every point, so pair enumeration is
 * quadratic: 5,000 points in a 0.04 m patch took ~1,091 ms pure
 * and 50,000 extrapolated to ~100 s, against FR-02's "no
 * pairwise brute force at any size".
 *
 * Component discovery here is a dual-tree traversal over a
 * kd-tree spatial index (median splits, actual-extent bounding
 * boxes):
 *
 * - node pair whose bounding boxes are farther than the radius
 *   apart: pruned — no edge can cross;
 * - node pair whose bounding boxes are entirely within the
 *   radius (max corner distance ≤ radius): every cross pair is
 *   an edge, so the two node member sets merge wholesale —
 *   union-find over members, never pair enumeration. A node
 *   whose members are already known to be one component
 *   (`uniform`) merges by representative only;
 * - otherwise the larger node splits and the traversal recurses;
 *   only leaf–leaf pairs (≤ 16 × 16) ever compare point pairs.
 *
 * A dense crowd therefore merges at high tree levels in
 * O(n log n)-ish work instead of O(n²) pair visits, while
 * membership stays exact: pruning only skips pairs provably
 * farther than the radius, wholesale merge only fires when
 * every cross pair is provably within it, and everything else
 * recurses down to exact leaf comparisons.
 *
 * Nearest-pair distance per component is a separate bounded
 * calculation (the reviewer's prescription): classic
 * divide-and-conquer closest pair, O(m log m) for a component
 * of m members — exact, never sampled or approximated. The
 * nearest pair inside a component is itself within the radius
 * (it is an edge), so this equals the nearest edge distance the
 * P-02 enumeration reported.
 */

export interface ProximityPoint {
  easting: number;
  northing: number;
}

export interface ProximityCluster {
  /** Member indexes into the input list, ascending. */
  memberIndexes: number[];
  /** Exact nearest-pair horizontal distance inside the cluster. */
  nearestDistanceM: number;
}

const LEAF_SIZE = 16;

interface KdNode {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Member indexes (every node carries its members for merges). */
  members: number[];
  left: KdNode | null;
  right: KdNode | null;
  /** All members already known to be one component. */
  uniform: boolean;
}

function buildKdTree(
  points: readonly ProximityPoint[],
  members: number[],
): KdNode {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const i of members) {
    const p = points[i];
    if (p.easting < minX) minX = p.easting;
    if (p.easting > maxX) maxX = p.easting;
    if (p.northing < minY) minY = p.northing;
    if (p.northing > maxY) maxY = p.northing;
  }
  const node: KdNode = {
    minX,
    maxX,
    minY,
    maxY,
    members,
    left: null,
    right: null,
    uniform: members.length <= 1,
  };
  if (members.length <= LEAF_SIZE) return node;
  // Split the wider axis at the median. Identical coordinates
  // (zero extent on both axes) stay a leaf however large: the
  // self-pair diagonal is 0 ≤ radius, so the traversal merges
  // them wholesale without pair enumeration.
  const widthX = maxX - minX;
  const widthY = maxY - minY;
  if (widthX === 0 && widthY === 0) return node;
  const byX = widthX >= widthY;
  const sorted = [...members].sort((a, b) => {
    const pa = points[a];
    const pb = points[b];
    const primary = byX
      ? pa.easting - pb.easting
      : pa.northing - pb.northing;
    if (primary !== 0) return primary;
    const secondary = byX
      ? pa.northing - pb.northing
      : pa.easting - pb.easting;
    return secondary !== 0 ? secondary : a - b;
  });
  const mid = Math.floor(sorted.length / 2);
  node.left = buildKdTree(points, sorted.slice(0, mid));
  node.right = buildKdTree(points, sorted.slice(mid));
  return node;
}

/** Squared distance between bounding boxes (0 when they overlap). */
function bboxMinDistSq(a: KdNode, b: KdNode): number {
  const dx = Math.max(a.minX - b.maxX, b.minX - a.maxX, 0);
  const dy = Math.max(a.minY - b.maxY, b.minY - a.maxY, 0);
  return dx * dx + dy * dy;
}

/** Squared farthest corner distance between bounding boxes. */
function bboxMaxDistSq(a: KdNode, b: KdNode): number {
  const dx = Math.max(
    Math.abs(a.minX - b.maxX),
    Math.abs(a.maxX - b.minX),
  );
  const dy = Math.max(
    Math.abs(a.minY - b.maxY),
    Math.abs(a.maxY - b.minY),
  );
  return dx * dx + dy * dy;
}

/**
 * Exact closest-pair distance among `members` (≥ 2) by
 * divide and conquer: sort by x, recurse on halves, scan the
 * central strip in y order comparing each point only with the
 * next few — O(m log m), exact.
 */
function closestPairDistance(
  points: readonly ProximityPoint[],
  members: readonly number[],
): number {
  if (members.length <= 64) {
    let best = Infinity;
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const a = points[members[i]];
        const b = points[members[j]];
        const d = Math.hypot(a.easting - b.easting, a.northing - b.northing);
        if (d < best) best = d;
        if (best === 0) return 0;
      }
    }
    return best;
  }
  const byX = [...members].sort((a, b) => {
    const pa = points[a];
    const pb = points[b];
    return pa.easting - pb.easting || pa.northing - pb.northing || a - b;
  });
  // Duplicate coordinates: distance 0, no recursion needed.
  for (let i = 1; i < byX.length; i++) {
    const a = points[byX[i - 1]];
    const b = points[byX[i]];
    if (a.easting === b.easting && a.northing === b.northing) return 0;
  }

  // Recursive step: `px` sorted by x; returns the same indexes
  // sorted by y plus the closest distance inside the subset.
  function recurse(px: number[]): { py: number[]; best: number } {
    if (px.length <= 3) {
      let best = Infinity;
      for (let i = 0; i < px.length; i++) {
        for (let j = i + 1; j < px.length; j++) {
          const a = points[px[i]];
          const b = points[px[j]];
          const d = Math.hypot(
            a.easting - b.easting,
            a.northing - b.northing,
          );
          if (d < best) best = d;
        }
      }
      const py = [...px].sort(
        (a, b) =>
          points[a].northing - points[b].northing ||
          points[a].easting - points[b].easting ||
          a - b,
      );
      return { py, best };
    }
    const mid = Math.floor(px.length / 2);
    const midX = points[px[mid]].easting;
    const left = recurse(px.slice(0, mid));
    const right = recurse(px.slice(mid));
    let best = Math.min(left.best, right.best);
    // Merge the y-sorted halves.
    const py: number[] = [];
    let li = 0;
    let ri = 0;
    while (li < left.py.length && ri < right.py.length) {
      const a = left.py[li];
      const b = right.py[ri];
      if (
        points[a].northing < points[b].northing ||
        (points[a].northing === points[b].northing && a < b)
      ) {
        py.push(a);
        li++;
      } else {
        py.push(b);
        ri++;
      }
    }
    while (li < left.py.length) py.push(left.py[li++]);
    while (ri < right.py.length) py.push(right.py[ri++]);
    // Central strip: points within `best` of the dividing line,
    // in y order; each compares only with successors closer
    // than `best` in y (a bounded handful — the packing bound).
    const strip = py.filter(
      (i) => Math.abs(points[i].easting - midX) < best,
    );
    for (let i = 0; i < strip.length; i++) {
      const a = points[strip[i]];
      for (let j = i + 1; j < strip.length; j++) {
        const b = points[strip[j]];
        if (b.northing - a.northing >= best) break;
        const d = Math.hypot(a.easting - b.easting, a.northing - b.northing);
        if (d < best) best = d;
      }
    }
    return { py, best };
  }

  return recurse(byX).best;
}

/**
 * Connected components (size ≥ 2) of the ≤ radius graph over
 * `points`, each with its exact nearest-pair distance. Clusters
 * are ordered by their first member index; members ascending —
 * deterministic for a deterministic input order.
 */
export function proximityClusters(
  points: readonly ProximityPoint[],
  radius: number,
): ProximityCluster[] {
  const n = points.length;
  if (n < 2) return [];
  const radiusSq = radius * radius;

  const parent = points.map((_, i) => i);
  const find = (i: number): number => {
    let root = i;
    while (parent[root] !== root) root = parent[root];
    while (parent[i] !== root) {
      const next = parent[i];
      parent[i] = root;
      i = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootB] = rootA;
  };
  /** Merge every member of `node` into `target`'s component. */
  const unionAll = (node: KdNode, target: number): void => {
    for (const member of node.members) union(member, target);
    node.uniform = true;
  };
  const pairUnion = (a: KdNode, b: KdNode): void => {
    // A zero-extent node is one location however many members it
    // holds (identical coordinates): test that location against
    // the other side instead of enumerating its members.
    const aIsPoint = a.minX === a.maxX && a.minY === a.maxY;
    const bIsPoint = b.minX === b.maxX && b.minY === b.maxY;
    if (aIsPoint && a !== b && a.members.length > 1) {
      pairUnion(
        { ...a, members: [a.members[0]] },
        bIsPoint ? { ...b, members: [b.members[0]] } : b,
      );
      return;
    }
    if (bIsPoint && a !== b && b.members.length > 1) {
      pairUnion(a, { ...b, members: [b.members[0]] });
      return;
    }
    for (const i of a.members) {
      for (const j of b.members) {
        if (i === j) continue;
        const pa = points[i];
        const pb = points[j];
        const dx = pa.easting - pb.easting;
        const dy = pa.northing - pb.northing;
        if (dx * dx + dy * dy <= radiusSq) union(i, j);
      }
    }
  };

  const root = buildKdTree(
    points,
    points.map((_, i) => i),
  );

  // Dual-tree traversal over node pairs. The stack holds pairs
  // (a, b) with a's members disjoint from b's, plus self-pairs
  // (a, a) that resolve a node's internal connectivity.
  const stack: Array<[KdNode, KdNode]> = [[root, root]];
  while (stack.length > 0) {
    const pair = stack.pop();
    if (pair === undefined) break;
    const [a, b] = pair;
    if (a === b) {
      if (a.uniform) continue;
      if (bboxMaxDistSq(a, a) <= radiusSq) {
        // Bounding-box diagonal within the radius: every pair
        // inside is an edge — one component, wholesale.
        unionAll(a, a.members[0]);
        continue;
      }
      if (a.left === null || a.right === null) {
        pairUnion(a, a);
        continue;
      }
      stack.push([a.left, a.left], [a.left, a.right], [a.right, a.right]);
      continue;
    }
    if (bboxMinDistSq(a, b) > radiusSq) continue; // no edge can cross
    if (bboxMaxDistSq(a, b) <= radiusSq) {
      // Every cross pair is an edge: the member sets merge
      // wholesale. Uniform nodes merge by representative only.
      if (a.uniform && b.uniform) {
        union(a.members[0], b.members[0]);
      } else if (a.uniform) {
        unionAll(b, a.members[0]);
        a.uniform = true;
      } else if (b.uniform) {
        unionAll(a, b.members[0]);
        b.uniform = true;
      } else {
        unionAll(a, b.members[0]);
        unionAll(b, a.members[0]);
      }
      continue;
    }
    const aLeaf = a.left === null || a.right === null;
    const bLeaf = b.left === null || b.right === null;
    if (aLeaf && bLeaf) {
      pairUnion(a, b);
      continue;
    }
    // Split the larger node (a leaf never splits).
    if (!aLeaf && (bLeaf || a.members.length >= b.members.length)) {
      const left = a.left as KdNode;
      const right = a.right as KdNode;
      stack.push([left, b], [right, b]);
    } else {
      const left = b.left as KdNode;
      const right = b.right as KdNode;
      stack.push([a, left], [a, right]);
    }
  }

  const byRoot = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    const members = byRoot.get(r);
    if (members) members.push(i);
    else byRoot.set(r, [i]);
  }
  const clusters: ProximityCluster[] = [];
  byRoot.forEach((members) => {
    if (members.length < 2) return;
    clusters.push({
      memberIndexes: members,
      nearestDistanceM: closestPairDistance(points, members),
    });
  });
  clusters.sort(
    (x, y) => x.memberIndexes[0] - y.memberIndexes[0],
  );
  return clusters;
}
