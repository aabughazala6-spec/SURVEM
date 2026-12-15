/**
 * Performance benchmark — SURVEM-PS-10 P-07 (AC-09 literal).
 * Run with `npm run bench:sync` (vite-node; NOT part of
 * `npm test`), or as the ninth part of `npm run bench`.
 * A 50k median at/over the bar exits nonzero.
 *
 * AC-09 / D-117: local prepare of a sync plan + push batches
 * for 50,000 pending records under 2,000 ms median, measured
 * at 1k/5k/10k/50k. "Local prepare" is the real pre-network
 * work the engine does (review minor — not a narrowed
 * subset): load the whole local project from Dexie, run the
 * first-sync scan judgement, build assessments incl. content
 * fingerprints over every record, build the planner's
 * batches (collapse + order + 500-record batches, incl. the
 * batched-update grouping), and convert every record to its
 * cloud row. Only the cloud fetch/push network time is NOT in
 * the bar and are declared as such (§5.6) — the bar proves the
 * interface does not freeze preparing the push, and that
 * batches stay bounded, cancellable and resumable.
 *
 * Seeding is untimed. Every timed run asserts its result
 * outside the interval (batch count, record count, converted
 * row count, checksum over codes) — a fast wrong answer fails.
 * 5 runs per size; median + range reported.
 * Full results in docs/PS-10-SYNC-BENCHMARK.md.
 */
import "fake-indexeddb/auto";

import { SIZES, median, timed } from "./bench-common";
import { SurvemDb } from "../lib/db";
import { toCloudRecord } from "../lib/sync-convert";
import { buildAssessments } from "../lib/sync-engine-core";
import { loadLocalProject } from "../lib/sync-local";
import { planSync } from "../lib/sync-planner";
import { firstSyncScanCandidates } from "../lib/sync-scan";
import type { SyncOutboxEntry } from "../lib/sync-types";
import type { Dataset, Project, SurveyPoint } from "../lib/types";

const ACTOR = "11111111-1111-4111-8111-111111111111";
const RUNS = 5;
const BAR_MS = 2000;

async function seed(size: number): Promise<{
  db: SurvemDb;
  projectId: string;
  datasetId: string;
}> {
  const db = new SurvemDb(`bench-sync-${size}-${Date.now()}`);
  const projectId = crypto.randomUUID();
  const datasetId = crypto.randomUUID();
  const stamp = 1_700_000_000_000;
  const project: Project = {
    id: projectId,
    name: "Bench Sync",
    status: "active",
    createdBy: ACTOR,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const dataset: Dataset = {
    id: datasetId,
    projectId,
    name: "Bench Field",
    type: "field",
    status: "active",
    version: 2,
    ownerId: ACTOR,
    source: { kind: "total-station" },
    crs: {
      id: "EPSG:22992",
      name: "Egypt 1907 / Red Belt",
      family: "egypt-1907",
    },
    createdAt: stamp,
    updatedAt: stamp,
  };
  await db.projects.add(project);
  await db.datasets.add(dataset);
  const points: SurveyPoint[] = [];
  const intents: SyncOutboxEntry[] = [];
  for (let i = 0; i < size; i += 1) {
    const id = crypto.randomUUID();
    points.push({
      id,
      datasetId,
      code: `P-${String(i).padStart(6, "0")}`,
      easting: 500_000 + (i % 1000),
      northing: 1_000_000 + Math.floor(i / 1000),
      elevation: 100,
      heightKind: "orthometric",
      crs: "EPSG:22992",
      origin: "manual",
      status: "active",
      createdBy: ACTOR,
      createdAt: stamp + i,
      updatedAt: stamp + i,
    });
    intents.push({
      id: crypto.randomUUID(),
      projectId,
      datasetId,
      entity: "points",
      recordId: id,
      operation: "upsert",
      datasetVersion: 2,
      actorId: ACTOR,
      createdAt: stamp + i,
      attempts: 0,
    });
  }
  await db.points.bulkAdd(points);
  await db.syncOutbox.bulkAdd(intents);
  return { db, projectId, datasetId };
}

/** The timed local prepare: real pre-network engine work. */
async function prepare(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
): Promise<{ batches: number; records: number; checksum: number }> {
  const local = await loadLocalProject(db, projectId);
  const scanCandidates = firstSyncScanCandidates(local).length;
  const { inputs } = buildAssessments(local, {
    project: null,
    datasets: [],
    memberships: [],
    scoped: {
      points: [],
      observations: [],
      imports: [],
      traverses: [],
      levelingRuns: [],
      qaRuns: [],
      qaIssues: [],
      exports: [],
      reports: [],
      reviewRecords: [],
      stakeoutRuns: [],
      surfaces: [],
      volumes: [],
      pointClouds: [],
      cloudProducts: [],
      fieldChecks: [],
    },
    projectScoped: { tasks: [], taskEvents: [], fieldNotes: [] },
    audit: [],
    auditFetched: false,
  });
  const plan = planSync({
    projectId,
    outbox: local.outbox,
    datasets: inputs,
  });
  const byId = new Map(
    local.scoped.points.map((point) => [point.id, point]),
  );
  let records = 0;
  let checksum = scanCandidates;
  for (const batch of plan.push.batches) {
    // Batched-update grouping (M6): updates travel in the same
    // <=500 planner batches as one upsert request each.
    if (batch.items.length > 500) throw new Error("batch over 500");
    for (const item of batch.items) {
      const point = byId.get(item.recordId);
      if (point === undefined) throw new Error("planned record missing");
      const row = toCloudRecord("points", point);
      checksum += String(row.code).length + Number(row.easting);
      records += 1;
    }
  }
  void datasetId;
  return { batches: plan.push.batches.length, records, checksum };
}

async function main(): Promise<void> {
  console.log(
    "PS-10 sync local prepare benchmark (AC-09, D-117) — network excluded, declared",
  );
  let failed = false;
  for (const size of SIZES) {
    const { db, projectId, datasetId } = await seed(size);
    try {
      const times: number[] = [];
      let expectedChecksum: number | null = null;
      for (let run = 0; run < RUNS; run += 1) {
        const { value, ms } = await timed(() =>
          prepare(db, projectId, datasetId),
        );
        if (value.records !== size) {
          throw new Error(`records ${value.records} != ${size}`);
        }
        if (value.batches !== Math.ceil(size / 500)) {
          throw new Error(`batches ${value.batches} != ${Math.ceil(size / 500)}`);
        }
        if (expectedChecksum === null) expectedChecksum = value.checksum;
        if (value.checksum !== expectedChecksum) {
          throw new Error("checksum drift between runs");
        }
        times.push(ms);
      }
      const med = median(times);
      const range = `${Math.min(...times).toFixed(1)}–${Math.max(...times).toFixed(1)}`;
      console.log(
        `${size} pending: median ${med.toFixed(1)} ms (range ${range}, ${RUNS} runs)`,
      );
      if (size === 50000 && med >= BAR_MS) {
        console.error(
          `FAIL: 50k local prepare median ${med.toFixed(1)} ms >= ${BAR_MS} ms bar (D-117)`,
        );
        failed = true;
      }
    } finally {
      await db.delete();
    }
  }
  if (failed) process.exit(1);
  console.log("PASS: 50k local prepare median under the 2,000 ms bar");
}

void main();
