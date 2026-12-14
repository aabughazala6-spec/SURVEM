/**
 * Map benchmark assertions + reporting — split from
 * `scripts/benchmark-map.ts` by the 500-line rule in the
 * P-07 fix round. Every timed run asserts its result here,
 * outside the timed interval, so a fast wrong answer fails.
 */
import { median } from "./bench-common";
import type { MapScene } from "../lib/map-types";

export const BENCH_BARS = { loadScene: 2000, redraw: 100, hit: 16 } as const;

export function benchCode(i: number): string {
  return `P-${String(i + 1).padStart(6, "0")}`;
}

function archivedCount(total: number): number {
  return Math.floor(total / 10);
}

export function fail(label: string, detail: string): never {
  throw new Error(`${label}: ${detail}`);
}

/** Scene signature for cross-run determinism (AC-02). */
export function sceneSignature(scene: MapScene): string {
  const labels = scene.commands
    .filter((command) => command.type === "label")
    .map((command) => (command.type === "label" ? command.code : ""))
    .join(",");
  return [
    scene.counts.displayedActive,
    scene.counts.displayedArchived,
    scene.counts.inFrame,
    scene.counts.labelsShown,
    scene.counts.labelsHidden,
    labels,
  ].join("|");
}

/** Every timed scene must also be the right scene (see header). */
export function assertScene(label: string, total: number, scene: MapScene): void {
  const archived = archivedCount(total);
  const counts = scene.counts;
  if (counts.activeLoaded !== total - archived) {
    fail(label, `activeLoaded ${counts.activeLoaded}, expected ${total - archived}`);
  }
  if (counts.archivedLoaded !== archived) {
    fail(label, `archivedLoaded ${counts.archivedLoaded}, expected ${archived}`);
  }
  if (counts.displayedActive !== total - archived) {
    fail(label, `displayedActive ${counts.displayedActive}`);
  }
  if (counts.displayedArchived !== archived) {
    fail(label, `displayedArchived ${counts.displayedArchived}`);
  }
  if (counts.inFrame !== total) {
    fail(label, `inFrame ${counts.inFrame}, expected ${total} under fit`);
  }
  if (counts.labelsShown > 300) {
    fail(label, `labelsShown ${counts.labelsShown} over the 300 cap`);
  }
  if (counts.outsideView !== 0) {
    fail(label, `outsideView ${counts.outsideView} under fit`);
  }
  if (counts.labelsHidden !== counts.inFrame - counts.labelsShown) {
    fail(label, `labelsHidden ${counts.labelsHidden} inconsistent`);
  }
  const drawn = scene.commands
    .filter((command) => command.type === "points")
    .flatMap((command) =>
      command.type === "points"
        ? command.points.map((point) => point.code)
        : [],
    );
  if (drawn.length !== total) {
    fail(label, `drawn points ${drawn.length}, expected ${total}`);
  }
  if (!drawn.includes(benchCode(0)) || !drawn.includes(benchCode(total - 1))) {
    fail(label, "first/last codes missing from drawn batches");
  }
}

export interface BarRuns {
  loadScene: number[];
  redrawFit: number[];
  redrawLayer: number[];
  redrawPanZoom: number[];
  hit: number[];
  hitCoincident: number[];
}

export function reportBench(
  total: number,
  runs: BarRuns,
  indexBuildMs: number,
  labelsShown: number,
): void {
  const line = (
    name: string,
    values: number[],
    bar: number,
  ): string => {
    const med = median(values);
    const range =
      `${Math.min(...values).toFixed(2)}–${Math.max(...values).toFixed(2)}`;
    const verdict =
      total === 50000
        ? med < bar
          ? `BAR <${bar}ms: PASS`
          : `BAR <${bar}ms: FAIL`
        : "(bar is at 50k)";
    return [
      `${total}`.padStart(6),
      name.padEnd(16),
      `median ${med.toFixed(2).padStart(9)} ms`,
      `range ${range.padStart(15)} ms`,
      verdict,
    ].join(" | ");
  };
  console.log(line("load+scene", runs.loadScene, BENCH_BARS.loadScene));
  console.log(line("redraw-fit", runs.redrawFit, BENCH_BARS.redraw));
  console.log(line("redraw-layer", runs.redrawLayer, BENCH_BARS.redraw));
  console.log(line("redraw-pan/zoom", runs.redrawPanZoom, BENCH_BARS.redraw));
  console.log(line("hit-test", runs.hit, BENCH_BARS.hit));
  console.log(line("hit-coincident", runs.hitCoincident, BENCH_BARS.hit));
  console.log(
    `${`${total}`.padStart(6)} | fit labels   | ${labelsShown} shown ` +
      `(cap 300; overlap rule binds at fit), ${total} in frame`,
  );
  console.log(
    `${`${total}`.padStart(6)} | index build  | ${indexBuildMs.toFixed(2)} ms ` +
      "(once per snapshot/layers, not in the per-click bar)",
  );
}

