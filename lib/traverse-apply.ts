/**
 * Traverse apply path — SURVEM-PS-05 P-03 (§6.3, §4.4).
 *
 * Split out of `lib/traverse-runs.ts` by the 500-line rule.
 * `applyTraverse` creates the adjusted points as NEW points with
 * `origin: "adjusted"` in ONE Dexie transaction that also bumps the
 * dataset version by exactly 1 and flips the run to `applied`
 * (D-47). ALL candidates are validated BEFORE any point is added —
 * a later candidate failing must not leave earlier points written
 * (structural atomicity, PS-03 P-08 m1).
 *
 * It also holds the run-record reads (`listTraverseRuns` /
 * `getTraverseRun`) for the workspace panel (P-04, AC-04) — the
 * runs module hit the 500-line rule, so the reads live here. The
 * reads are gated on the `viewTraverseRun` row (P-05): any assigned
 * member may read a run record, exactly like `viewImport`.
 */

import Dexie from "dexie";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  bumpDatasetVersion,
  findCodeClashes,
  openDatasetForWrite,
  requireDatasetWritable,
  requireMembershipInTransaction,
  validateListOptions,
  type ListOptions,
} from "./dataset-write";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import { encodeTraverseDerivedFrom, normalizeStationCode } from "./traverse";
import type { TraverseRun } from "./traverse-types";
import { requireTraverseProjectedCrs } from "./traverse-guards";
import {
  type ApplyTraverseInput,
  type ApplyTraverseResult,
} from "./traverse-runs";
import type { SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";
import { validatePoint } from "./validation-points";

// applyTraverse — adjusted points in ONE atomic transaction (D-46/D-47)
// ---------------------------------------------------------------------------

/**
 * The intermediate stations of a run: every adjusted coordinate
 * except the first (start) and the last (closing) entry. In a closed
 * traverse the last entry repeats the start code — that repeat is
 * the closure, not a station to apply. Control points are never
 * applied (D-46): they already exist.
 */
function intermediateStations(run: TraverseRun): string[] {
  return run.adjustedCoordinates
    .slice(1, -1)
    .map((coordinate) => coordinate.stationCode);
}

async function applyTraverseImpl(
  projectId: string,
  datasetId: string,
  input: ApplyTraverseInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ApplyTraverseResult>> {
  const actor = resolveActingUserId(actingUserId);
  // Applying writes points: admin/engineer only (D-48 —
  // `applyTraverse` row, P-05).
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "applyTraverse",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const writable = await requireDatasetWritable(
    projectId,
    scope.value,
    dbInstance,
    actor,
    "points",
  );
  if (!writable.ok) return writable;
  const crs = requireTraverseProjectedCrs(scope.value);
  if (!crs.ok) return crs;
  const run = await dbInstance.traverses.get(input.runId);
  if (run === undefined || run.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [`traverse run ${input.runId} not found in dataset ${datasetId}`],
    };
  }
  if (run.status === "applied") {
    return {
      ok: false,
      errors: ["traverse run already applied"],
    };
  }
  const intermediates = intermediateStations(run);
  // Station identity is trimmed + case-folded (P-07 review M2):
  // records computed after the fix carry canonical codes, but the
  // checks here use the identity too, so a case/whitespace variant
  // of a control station can never slip a code past D-46 — and a
  // record whose intermediates somehow include a control station
  // is rejected outright instead of applied.
  const controlIdentities = new Set([
    normalizeStationCode(run.startPointCode),
    normalizeStationCode(run.closingPointCode),
  ]);
  if (
    intermediates.some((stationCode) =>
      controlIdentities.has(normalizeStationCode(stationCode)),
    )
  ) {
    return {
      ok: false,
      errors: [
        "traverse run carries a control station as an intermediate station — control points are never applied (D-46)",
      ],
    };
  }
  const intermediateByIdentity = new Map(
    intermediates.map((stationCode) => [
      normalizeStationCode(stationCode),
      stationCode,
    ]),
  );
  const codeByStation = new Map<string, string>();
  for (const [stationCode, code] of Object.entries(input.codes)) {
    const identity = normalizeStationCode(stationCode);
    const station = intermediateByIdentity.get(identity);
    if (station === undefined) {
      if (controlIdentities.has(identity)) {
        return {
          ok: false,
          errors: [
            `code supplied for control station ${stationCode} — control points are never applied (D-46)`,
          ],
        };
      }
      return {
        ok: false,
        errors: [`unknown station ${stationCode}`],
      };
    }
    codeByStation.set(station, code);
  }
  // Every intermediate station needs a code (D-46).
  for (const stationCode of intermediates) {
    const code = codeByStation.get(stationCode);
    if (code === undefined || code.trim().length === 0) {
      return {
        ok: false,
        errors: [`missing code for station ${stationCode}`],
      };
    }
  }
  const stamp = now();
  const changeNote = `applied traverse run ${run.name} (${intermediates.length} adjusted points)`;
  const coordinatesByStation = new Map(
    run.adjustedCoordinates.map((coordinate) => [
      coordinate.stationCode,
      coordinate,
    ]),
  );
  const candidates: SurveyPoint[] = intermediates.map((stationCode) => {
    const coordinate = coordinatesByStation.get(stationCode) as {
      easting: number;
      northing: number;
    };
    return {
      id: crypto.randomUUID(),
      datasetId,
      code: (codeByStation.get(stationCode) as string).trim(),
      easting: coordinate.easting,
      northing: coordinate.northing,
      elevation: null,
      heightKind: "unknown",
      crs: crs.value,
      origin: "adjusted",
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
      status: "active",
      derivedFrom: encodeTraverseDerivedFrom(
        run.id,
        stationCode,
        run.datasetVersion,
      ),
      createdBy: actor,
      createdAt: stamp,
      updatedAt: stamp,
    };
  });
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.points,
      dbInstance.datasets,
      dbInstance.traverses,
    // `memberships` + `projects` are in scope for the
    // in-transaction membership re-check (M2) and the freeze
    // re-check inside `openDatasetForWrite`: a table read inside a
    // Dexie transaction must be in scope.
      dbInstance.memberships,
      dbInstance.projects,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async () => {
      // Re-read inside the transaction (§5.1 invariant 6, PS-03
      // §5.1.6): the dataset or project may have been archived, or
      // its CRS changed, since the pre-transaction gates.
      const dataset = await openDatasetForWrite(
        dbInstance,
        projectId,
        datasetId,
        run.crs,
        "points",
      );
      if (!dataset.ok) return dataset;
      // Membership + role re-check inside the transaction (M2).
      const membership = await requireMembershipInTransaction(
        dbInstance,
        projectId,
        datasetId,
        actor,
        "applyTraverse",
      );
      if (!membership.ok) return membership;
      // Re-read the run inside the transaction: a concurrent apply
      // of the same run must see `applied` here, not land twice.
      const freshRun = await dbInstance.traverses.get(input.runId);
      if (freshRun === undefined || freshRun.datasetId !== datasetId) {
        return {
          ok: false,
          errors: [
            `traverse run ${input.runId} not found in dataset ${datasetId}`,
          ],
        };
      }
      if (freshRun.status === "applied") {
        return {
          ok: false,
          errors: ["traverse run already applied"],
        };
      }
      // Validate EVERY candidate before adding any: a later
      // candidate failing must not leave earlier points written.
      // Sibling codes for each candidate are the OTHER new codes
      // (an intra-batch duplicate) plus the existing clashes
      // (D-07) — the candidate's own code is never a sibling.
      const newCodes = candidates.map((candidate) => candidate.code);
      const validated: SurveyPoint[] = [];
      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i];
        const clashCodes = await findCodeClashes(
          dbInstance,
          datasetId,
          candidate.code,
        );
        const checked = validatePoint(candidate, {
          crsFamily: dataset.value.crs?.family,
          siblingCodes: [
            ...newCodes.filter((_, j) => j !== i),
            ...clashCodes,
          ],
        });
        if (!checked.ok) return checked;
        validated.push(checked.value);
      }
      for (const point of validated) {
        await dbInstance.points.add(point);
      }
      const bumped = await bumpDatasetVersion(
        dbInstance,
        projectId,
        datasetId,
        changeNote,
        stamp,
      );
      // Structural atomicity (P-08 m1): throw, don't return — a
      // returned error value would commit the transaction with the
      // points already added.
      if (!bumped.ok) throw new Error(bumped.errors.join("; "));
      await dbInstance.traverses.put({
        ...freshRun,
        status: "applied",
        updatedAt: stamp,
      });
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: "traverse.apply",
        entity: "traverses",
        recordId: freshRun.id,
        intents: [
          ...validated.map((point) => ({
            entity: "points" as const,
            recordId: point.id,
            datasetId,
            datasetVersion: bumped.value.version,
          })),
          { entity: "datasets", recordId: datasetId, datasetId, datasetVersion: bumped.value.version },
          { entity: "traverses", recordId: freshRun.id, datasetId, datasetVersion: bumped.value.version },
        ],
        details: {
          name: freshRun.name,
          pointCount: validated.length,
          changeNote,
          datasetVersionBefore: bumped.value.version - 1,
          datasetVersionAfter: bumped.value.version,
        },
        at: stamp,
      });
      return {
        ok: true,
        value: {
          points: validated,
          datasetVersion: bumped.value.version,
        },
      };
    },
  );
}

export const applyTraverse = withStorageErrors(
  "applyTraverse",
  applyTraverseImpl,
);

// ---------------------------------------------------------------------------

// Read paths — run history for the workspace panel (P-04, AC-04)
// ---------------------------------------------------------------------------

async function listTraverseRunsImpl(
  projectId: string,
  datasetId: string,
  options: ListOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<TraverseRun[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewTraverseRun",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const validated = validateListOptions(options);
  if (!validated.ok) return validated;
  // The `[datasetId+createdAt]` compound index (schema v6), scanned
  // in REVERSE: newest first (P-07 review m5). The default page
  // (100) is then the most recent runs — the ones a user views or
  // applies — and older runs stay reachable through offset
  // pagination instead of being cut off behind the cap.
  const rows = await dbInstance.traverses
    .where("[datasetId+createdAt]")
    .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
    .reverse()
    .offset(validated.offset)
    .limit(validated.limit)
    .toArray();
  return { ok: true, value: rows };
}

export const listTraverseRuns = withStorageErrors(
  "listTraverseRuns",
  listTraverseRunsImpl,
);

async function getTraverseRunImpl(
  projectId: string,
  datasetId: string,
  runId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<TraverseRun>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewTraverseRun",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const run = await dbInstance.traverses.get(runId);
  if (run === undefined || run.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [`traverse run ${runId} not found in dataset ${datasetId}`],
    };
  }
  return { ok: true, value: run };
}

export const getTraverseRun = withStorageErrors(
  "getTraverseRun",
  getTraverseRunImpl,
);
