/**
 * Leveling apply path — SURVEM-PS-12 P-03 (D-143/D-144).
 *
 * `applyLeveling` creates adjusted points as NEW points with
 * `origin: "adjusted"`, copying E/N from each station's existing
 * point and carrying the run's adjusted elevation + height kind,
 * in ONE Dexie transaction that also bumps the dataset version
 * by exactly 1, flips the run to `applied`, and writes the sync
 * intents + `leveling.apply` audit row. ALL candidates are
 * validated BEFORE any point is added (structural atomicity).
 * Benchmark stations are never applied; a station without an
 * existing point is declared in `notApplied`, never silently
 * dropped and never invented coordinates for (FR-05). Apply
 * requires a declared dataset CRS (FR-07) — points need one.
 *
 * Also holds the run-record reads (`listLevelingRuns` /
 * `getLevelingRun`), gated on `viewLevelingRun` (D-146).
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
import {
  encodeLevelingDerivedFrom,
  normalizeStationCode,
} from "./leveling";
import type {
  ApplyLevelingInput,
  ApplyLevelingResult,
} from "./leveling-runs";
import type { LevelingRun } from "./leveling-types";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import { resolveStationPoints } from "./traverse-guards";
import type { SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";
import { validatePoint } from "./validation-points";

/** Non-benchmark stations of a run, walk order (apply candidates). */
function applicableStations(run: LevelingRun): string[] {
  return run.adjustedElevations
    .slice(1, -1)
    .map((station) => station.code);
}

async function applyLevelingImpl(
  projectId: string,
  datasetId: string,
  input: ApplyLevelingInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ApplyLevelingResult>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "applyLeveling",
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
  // FR-07: apply creates points, points require a declared CRS.
  if (scope.value.crs === undefined) {
    return {
      ok: false,
      errors: ["leveling apply requires a declared CRS"],
    };
  }
  const crsId = scope.value.crs.id;
  const run = await dbInstance.levelingRuns.get(input.runId);
  if (run === undefined || run.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [
        `leveling run ${input.runId} not found in dataset ${datasetId}`,
      ],
    };
  }
  if (run.status === "applied") {
    return { ok: false, errors: ["leveling run already applied"] };
  }
  const stations = applicableStations(run);
  const benchmarkIdentities = new Set([
    normalizeStationCode(run.startCode),
    normalizeStationCode(run.closingCode),
  ]);
  if (
    stations.some((code) =>
      benchmarkIdentities.has(normalizeStationCode(code)),
    )
  ) {
    return {
      ok: false,
      errors: [
        `code supplied for benchmark station ${run.startCode} — benchmark stations are never applied (D-143)`,
      ],
    };
  }
  const stationByIdentity = new Map(
    stations.map((code) => [normalizeStationCode(code), code]),
  );
  const codeByStation = new Map<string, string>();
  for (const [stationCode, code] of Object.entries(input.codes)) {
    const identity = normalizeStationCode(stationCode);
    const station = stationByIdentity.get(identity);
    if (station === undefined) {
      if (benchmarkIdentities.has(identity)) {
        return {
          ok: false,
          errors: [
            `code supplied for benchmark station ${stationCode} — benchmark stations are never applied (D-143)`,
          ],
        };
      }
      return { ok: false, errors: [`unknown station ${stationCode}`] };
    }
    if (codeByStation.has(station)) {
      return { ok: false, errors: ["duplicate station code"] };
    }
    codeByStation.set(station, code);
  }
  const stamp = now();
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.points,
      dbInstance.datasets,
      dbInstance.levelingRuns,
      dbInstance.memberships,
      dbInstance.projects,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async () => {
      const dataset = await openDatasetForWrite(
        dbInstance,
        projectId,
        datasetId,
        crsId,
        "points",
      );
      if (!dataset.ok) return dataset;
      const membership = await requireMembershipInTransaction(
        dbInstance,
        projectId,
        datasetId,
        actor,
        "applyLeveling",
      );
      if (!membership.ok) return membership;
      const freshRun = await dbInstance.levelingRuns.get(input.runId);
      if (freshRun === undefined || freshRun.datasetId !== datasetId) {
        return {
          ok: false,
          errors: [
            `leveling run ${input.runId} not found in dataset ${datasetId}`,
          ],
        };
      }
      if (freshRun.status === "applied") {
        return { ok: false, errors: ["leveling run already applied"] };
      }
      // Station points re-resolved inside the transaction: a
      // station whose point was archived since compute is
      // declared not-applied, exactly like one that never had a
      // point (D-143) — E/N are copied, never invented.
      const stationPoints = await resolveStationPoints(
        dbInstance,
        datasetId,
        stations,
      );
      const elevationByStation = new Map(
        freshRun.adjustedElevations.map((station) => [
          station.code,
          station.elevationM,
        ]),
      );
      const notApplied: string[] = [];
      const candidates: SurveyPoint[] = [];
      for (const stationCode of stations) {
        const point = stationPoints.get(
          normalizeStationCode(stationCode),
        );
        if (point === undefined) {
          notApplied.push(stationCode);
          continue;
        }
        const code = codeByStation.get(stationCode);
        if (code === undefined || code.trim().length === 0) {
          return {
            ok: false,
            errors: [`missing code for station ${stationCode}`],
          };
        }
        candidates.push({
          id: crypto.randomUUID(),
          datasetId,
          code: code.trim(),
          easting: point.easting,
          northing: point.northing,
          elevation: elevationByStation.get(stationCode) as number,
          heightKind: freshRun.heightKind,
          crs: crsId,
          origin: "adjusted",
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          status: "active",
          derivedFrom: encodeLevelingDerivedFrom(
            freshRun.id,
            stationCode,
            freshRun.datasetVersion,
          ),
          createdBy: actor,
          createdAt: stamp,
          updatedAt: stamp,
        });
      }
      if (candidates.length === 0) {
        return {
          ok: false,
          errors: ["no leveling station has an existing point to apply"],
        };
      }
      // Validate EVERY candidate before adding any.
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
      const changeNote = `applied leveling run ${freshRun.name} (${validated.length} adjusted points)`;
      const bumped = await bumpDatasetVersion(
        dbInstance,
        projectId,
        datasetId,
        changeNote,
        stamp,
      );
      if (!bumped.ok) throw new Error(bumped.errors.join("; "));
      await dbInstance.levelingRuns.put({
        ...freshRun,
        status: "applied",
        updatedAt: stamp,
      });
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: "leveling.apply",
        entity: "levelingRuns",
        recordId: freshRun.id,
        intents: [
          ...validated.map((point) => ({
            entity: "points" as const,
            recordId: point.id,
            datasetId,
            datasetVersion: bumped.value.version,
          })),
          {
            entity: "datasets",
            recordId: datasetId,
            datasetId,
            datasetVersion: bumped.value.version,
          },
          {
            entity: "levelingRuns",
            recordId: freshRun.id,
            datasetId,
            datasetVersion: bumped.value.version,
          },
        ],
        details: {
          name: freshRun.name,
          pointCount: validated.length,
          notApplied,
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
          notApplied,
        },
      };
    },
  );
}

export const applyLeveling = withStorageErrors(
  "applyLeveling",
  applyLevelingImpl,
);

// Read paths — run history (D-146: any assigned member)
// ---------------------------------------------------------------------------

async function listLevelingRunsImpl(
  projectId: string,
  datasetId: string,
  options: ListOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<LevelingRun[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewLevelingRun",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const validated = validateListOptions(options);
  if (!validated.ok) return validated;
  const rows = await dbInstance.levelingRuns
    .where("[datasetId+createdAt]")
    .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
    .reverse()
    .offset(validated.offset)
    .limit(validated.limit)
    .toArray();
  return { ok: true, value: rows };
}

export const listLevelingRuns = withStorageErrors(
  "listLevelingRuns",
  listLevelingRunsImpl,
);

async function getLevelingRunImpl(
  projectId: string,
  datasetId: string,
  runId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<LevelingRun>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewLevelingRun",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const run = await dbInstance.levelingRuns.get(runId);
  if (run === undefined || run.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [`leveling run ${runId} not found in dataset ${datasetId}`],
    };
  }
  return { ok: true, value: run };
}

export const getLevelingRun = withStorageErrors(
  "getLevelingRun",
  getLevelingRunImpl,
);
