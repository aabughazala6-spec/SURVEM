/**
 * Map label selection — SURVEM-PS-08 (§5.4), split from
 * `lib/map-scene.ts` by the 500-line rule in the P-07 fix
 * round. Pure and deterministic (AC-02): same placed points,
 * size, radius and selection = same labels, input order free.
 *
 * Honesty rules (P-07 m6/m7):
 * - The selected point is always labelled *when in frame*; an
 *   off-frame selected label is neither drawn nor counted, so
 *   it cannot consume a cap slot invisibly.
 * - Label width is capped at the declared 140px in both the
 *   overlap rectangle and the drawn text: a long code is
 *   truncated with an ellipsis in `text`, never condensed by
 *   canvas `fillText` max-width. The full code stays on the
 *   command, in the inspector and in search.
 */
import { compareMapPoints } from "./map-geometry";
import type { LabelCommand, MapPanelSize, MapPoint } from "./map-types";

/** Label cap per frame (§5.4 proposal, deterministic). */
export const LABEL_CAP = 300;
/** Approximate label character width at the panel font, px. */
export const LABEL_CHAR_WIDTH_PX = 7;
/** Approximate label height, px, for overlap estimation. */
export const LABEL_HEIGHT_PX = 12;
/** Declared label width cap, px — rect and text agree (m7). */
export const LABEL_MAX_WIDTH_PX = 140;

/**
 * Displayed points placed on screen by the scene builder, as
 * parallel arrays — no wrapper object per point on the redraw
 * path (P-07 M4).
 */
export interface PlacedMapPoints {
  points: readonly MapPoint[];
  xs: Float64Array;
  ys: Float64Array;
  inFrame: Uint8Array;
}

/**
 * Drawn label text for a code: the code itself when it fits
 * the declared width cap at the approximate character width,
 * otherwise truncated by code point with a trailing ellipsis
 * so the drawn width estimate never exceeds the cap (m7).
 */
export function labelTextForCode(code: string): string {
  const maxChars = Math.floor(
    (LABEL_MAX_WIDTH_PX - 4) / LABEL_CHAR_WIDTH_PX,
  );
  const chars = Array.from(code);
  if (chars.length <= maxChars) return code;
  return `${chars.slice(0, maxChars - 1).join("")}…`;
}

/** Overlap-rectangle width for a code — capped with the text. */
export function labelWidthPx(code: string): number {
  // Fast path for ordinary codes (the redraw hot path): UTF-16
  // length is the code-point length for BMP text. Only long
  // codes pay for code-point counting/truncation.
  const maxChars = Math.floor(
    (LABEL_MAX_WIDTH_PX - 4) / LABEL_CHAR_WIDTH_PX,
  );
  if (code.length <= maxChars) {
    return code.length * LABEL_CHAR_WIDTH_PX + 4;
  }
  return Math.min(
    Array.from(labelTextForCode(code)).length * LABEL_CHAR_WIDTH_PX + 4,
    LABEL_MAX_WIDTH_PX,
  );
}

interface LabelRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function rectsOverlap(
  left: number,
  right: number,
  top: number,
  bottom: number,
  other: LabelRect,
): boolean {
  return (
    left < other.right &&
    other.left < right &&
    top < other.bottom &&
    other.top < bottom
  );
}

/**
 * Deterministic label selection (§5.4): the selected point is
 * labelled first when displayed and in frame; the rest are
 * taken nearest to the panel center first, ties by code then
 * id, skipping any whose approximate label rectangle overlaps
 * an accepted one, until the declared cap. Overlap checks use
 * a coarse spatial hash so 50k in-frame candidates stay
 * linear-ish, never pairwise. Returns label commands in
 * acceptance order (selected first, then nearest-center
 * order) — fully input-order free. Every returned label is
 * in-frame, so `labels.length` is the honest shown count.
 */
export function buildMapLabels(
  placed: PlacedMapPoints,
  size: MapPanelSize,
  radiusPx: number,
  selectedPointId: string | null,
): LabelCommand[] {
  const { points, xs, ys, inFrame } = placed;
  const centerX = size.width / 2;
  const centerY = size.height / 2;
  let selectedIndex = -1;
  if (selectedPointId !== null) {
    for (let i = 0; i < points.length; i += 1) {
      if (points[i].id === selectedPointId && inFrame[i] === 1) {
        selectedIndex = i;
        break;
      }
    }
  }

  // Candidate indices sorted by centre distance; sorting
  // indices into typed distances avoids 50k wrapper objects on
  // the redraw path (P-07 M4) without changing the order.
  const candidateIndices: number[] = [];
  const distances = new Float64Array(points.length);
  for (let i = 0; i < points.length; i += 1) {
    if (inFrame[i] !== 1 || points[i].id === selectedPointId) continue;
    distances[i] = Math.hypot(xs[i] - centerX, ys[i] - centerY);
    candidateIndices.push(i);
  }
  candidateIndices.sort((a, b) => {
    if (distances[a] !== distances[b]) return distances[a] - distances[b];
    return compareMapPoints(points[a], points[b]);
  });

  const labels: LabelCommand[] = [];
  const rects: LabelRect[] = [];
  const buckets = new Map<number, number[]>();
  const CELL = 64;
  // Integer bucket hash: collisions only add overlap checks
  // against far rectangles (which never overlap), never hide
  // a real neighbour — correctness does not depend on it.
  const bucketKey = (ix: number, iy: number): number =>
    (ix * 1_000_003) ^ iy;

  const register = (rect: LabelRect): void => {
    const rectIndex = rects.length;
    rects.push(rect);
    const minIx = Math.floor(rect.left / CELL);
    const maxIx = Math.floor(rect.right / CELL);
    const minIy = Math.floor(rect.top / CELL);
    const maxIy = Math.floor(rect.bottom / CELL);
    for (let ix = minIx; ix <= maxIx; ix += 1) {
      for (let iy = minIy; iy <= maxIy; iy += 1) {
        const key = bucketKey(ix, iy);
        const bucket = buckets.get(key);
        if (bucket) bucket.push(rectIndex);
        else buckets.set(key, [rectIndex]);
      }
    }
  };

  const accept = (index: number): void => {
    const point = points[index];
    const left = xs[index] + radiusPx + 3;
    register({
      left,
      right: left + labelWidthPx(point.code),
      top: ys[index] - LABEL_HEIGHT_PX / 2,
      bottom: ys[index] + LABEL_HEIGHT_PX / 2,
    });
    labels.push({
      type: "label",
      id: point.id,
      code: point.code,
      text: labelTextForCode(point.code),
      x: xs[index],
      y: ys[index],
    });
  };

  if (selectedIndex >= 0) {
    // The selected label is unconditional in-frame (§5.4): it
    // bypasses the overlap rule but still registers its
    // rectangle and counts toward the cap. Off-frame it is
    // absent entirely (m6).
    accept(selectedIndex);
  }
  for (const index of candidateIndices) {
    if (labels.length >= LABEL_CAP) break;
    const left = xs[index] + radiusPx + 3;
    const right = left + labelWidthPx(points[index].code);
    const top = ys[index] - LABEL_HEIGHT_PX / 2;
    const bottom = ys[index] + LABEL_HEIGHT_PX / 2;
    const minIx = Math.floor(left / CELL);
    const maxIx = Math.floor(right / CELL);
    const minIy = Math.floor(top / CELL);
    const maxIy = Math.floor(bottom / CELL);
    let blocked = false;
    for (let ix = minIx; ix <= maxIx && !blocked; ix += 1) {
      for (let iy = minIy; iy <= maxIy && !blocked; iy += 1) {
        const bucket = buckets.get(bucketKey(ix, iy));
        if (bucket) {
          for (const rectIndex of bucket) {
            if (
              rectsOverlap(left, right, top, bottom, rects[rectIndex])
            ) {
              blocked = true;
              break;
            }
          }
        }
      }
    }
    if (!blocked) accept(index);
  }
  return labels;
}
