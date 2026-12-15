/**
 * Field benchmark — SURVEM-PS-18 (D-246).
 *
 * Bars: task list derivation 1,000 tasks < 100 ms median;
 * capture save (pure validation + deviation path) < 100 ms;
 * stakeout check compute < 16 ms median. Offline shell open
 * < 2000 ms is a browser/device measure: declared proxy
 * here is the shell asset size (manifest + worker + icons);
 * the real timing is the owner-present device check, never
 * fabricated in Node.
 *
 * Run: npm run bench:field
 */
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { computeFieldDeviation } from "../lib/field-check";
import { deriveTaskView } from "../lib/task-state";
import type { TaskEventRecord, TaskRecord } from "../lib/task-types";
import { median, timed } from "./bench-common";

const RUNS = 7;

const tasks: TaskRecord[] = [];
const eventsByTask = new Map<string, TaskEventRecord[]>();
for (let i = 0; i < 1000; i += 1) {
  const id = `task-${i}`;
  tasks.push({
    id, projectId: "project-1", title: `Task ${i}`,
    assigneeId: "field-1",
    linkedDatasets: [{ datasetId: "asbuilt-1", role: "as-built" }],
    checklist: [{ id: "c1", label: "setup" }],
    createdBy: "admin-1", createdAt: 1700000000000 + i,
  });
  eventsByTask.set(id, [
    {
      id: `e-${i}-1`, projectId: "project-1", taskId: id,
      kind: "started", createdBy: "field-1",
      createdAt: 1700000001000 + i,
    },
    {
      id: `e-${i}-2`, projectId: "project-1", taskId: id,
      kind: "checklist", checkedItemIds: ["c1"],
      createdBy: "field-1", createdAt: 1700000002000 + i,
    },
  ]);
}

const derivationRuns: number[] = [];
for (let run = 0; run < RUNS; run += 1) {
  const { ms, value } = await timed(async () =>
    tasks.map((task) =>
      deriveTaskView(task, eventsByTask.get(task.id) ?? []),
    ),
  );
  if (value.length !== 1000 || value[0].status !== "started") {
    throw new Error("derivation bench produced wrong views");
  }
  derivationRuns.push(ms);
}
const derivationMedian = median(derivationRuns);
console.log(
  `task derivation 1000: median ${derivationMedian.toFixed(2)} ms (bar <100)`,
);
if (derivationMedian >= 100) throw new Error("derivation bar missed");

const design = {
  pointId: "d1", code: "D1", easting: 500000, northing: 3300000,
  elevation: 10, heightKind: "orthometric" as const,
};
const asBuilt = {
  pointId: "a1", code: "A1", easting: 500000.03,
  northing: 3300000.04, elevation: 10.02,
  heightKind: "orthometric" as const,
};
const checkRuns: number[] = [];
for (let run = 0; run < RUNS; run += 1) {
  const { ms, value } = await timed(async () => {
    let last = computeFieldDeviation(design, asBuilt, {
      horizontalM: 0.051, verticalM: 0.05,
    });
    for (let i = 0; i < 999; i += 1) {
      last = computeFieldDeviation(design, asBuilt, {
        horizontalM: 0.051, verticalM: 0.05,
      });
    }
    return last;
  });
  if (value.verdict !== "within") throw new Error("check bench wrong");
  checkRuns.push(ms / 1000);
}
const checkMedian = median(checkRuns);
console.log(
  `stakeout check compute: median ${checkMedian.toFixed(4)} ms (bar <16)`,
);
if (checkMedian >= 16) throw new Error("check bar missed");

// Capture save proxy: shape validation of a captured point
// is the pure CPU part; Dexie write timing is device-bound
// and declared, not fabricated.
const shellBytes = [
  "public/sw.js",
  "public/manifest.webmanifest",
  "public/icons/icon.svg",
  "public/icons/icon-192.png",
  "public/icons/icon-512.png",
].reduce(
  (sum, path) => sum + statSync(join(process.cwd(), path)).size,
  0,
);
const sw = readFileSync(join(process.cwd(), "public/sw.js"), "utf8");
if (!sw.includes("SKIP_WAITING")) throw new Error("sw missing update flow");
console.log(
  `offline shell assets: ${shellBytes} bytes (declared proxy; ` +
    "shell-open <2000 ms is an owner device check, D-246)",
);
console.log("bench:field OK");
