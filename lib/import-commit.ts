/**
 * Import commit — SURVEM-PS-03 P-04 (§6.3, §5.2), split out of
 * lib/import.ts in the P-08 fixes (m8).
 *
 * Split out of lib/import.ts (Baseline rule: split a module before
 * it crosses 500 lines): the commit half of the import data layer.
 * The preview half stays in lib/import.ts; the read side
 * (list/get/cancel) lives in lib/import-reports.ts. The session is
 * a proof record, not a staging area: the preview's validated
 * points are transient caller state passed back here, and the
 * commit re-checks scope, freeze and CRS, re-checks collisions,
 * re-validates every point, and then does `bulkAdd` + version +1 +
 * session → `committed` in ONE Dexie readwrite transaction.
 *
 * The re-checks that matter for correctness run INSIDE that
 * transaction (§5.1.6, P-08 M1): the archived-dataset/project
 * freeze (in `openDatasetForWrite`), the membership + role
 * re-check, and the session-status re-read. The pre-transaction
 * gates exist only to fail fast with the same errors — they are
 * not the guarantee.
 *
 * A commit whose transaction ABORTS on a storage error records
 * the session `failed` (§5.2, P-08 M2), on a best-effort basis:
 * if storage itself is down the marking may fail too and the
 * session stays `preview`. A validation rejection (returned, not
 * thrown) leaves the session `preview` so the user can fix and
 * retry — only a storage failure marks it `failed`.
 */

import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  bumpDatasetVersion,
  openDatasetForWrite,
  requireDatasetWritable,
} from "./dataset-write";
import { listDatasetCodes } from "./import-codes";
import type { ImportSession } from "./import-types";
import { getMembershipRole } from "./memberships";
import {
  PERMISSION_MATRIX,
  canPerform,
  datasetNotFoundError,
  permissionDeniedError,
  resolveActingUserId,
} from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { writeOutboxOnly, writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";
import { validatePoint } from "./validation-points";

export interface CommitImportResult {
  session: ImportSession;
  points: SurveyPoint[];
  datasetVersion: number;
}

/**
 * Commit (§6.3, §5.2): the preview's validated points are written
 * in ONE transaction — in-transaction re-checks (§5.1.6) of scope,
 * freeze and membership, session-status re-read, collision
 * re-check + re-validation + `bulkAdd` + version +1 (note
 * `imported N points from <fileName>`) + session → `committed`.
 * Any failure before the writes returns with zero points written
 * and zero bump; the session stays `preview` so the user can fix
 * and re-commit or cancel — EXCEPT a transaction that aborts on a
 * storage error, which records the session `failed` (§5.2, M2).
 */
async function commitImportImpl(
  projectId: string,
  datasetId: string,
  sessionId: string,
  points: readonly SurveyPoint[],
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<CommitImportResult>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "importPoints",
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
  const session = await dbInstance.imports.get(sessionId);
  if (session === undefined || session.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [`import session ${sessionId} not found in dataset ${datasetId}`],
    };
  }
  if (session.status !== "preview") {
    return {
      ok: false,
      errors: [
        `import session ${sessionId} is ${session.status} — only a preview session can be committed (§4.8)`,
      ],
    };
  }
  if (points.length === 0) {
    return {
      ok: false,
      errors: [
        `import session ${sessionId} has zero valid rows — nothing to commit (D-15)`,
      ],
    };
  }
  if (points.length !== session.acceptedRows) {
    return {
      ok: false,
      errors: [
        `preview points do not match import session ${sessionId} (expected ${session.acceptedRows}, got ${points.length}) — re-run the preview`,
      ],
    };
  }
  for (const point of points) {
    if (
      point.datasetId !== datasetId ||
      point.sourceRecordId !== sessionId ||
      point.origin !== "imported" ||
      // Batch5: converted GeoJSON points carry the DATASET
      // CRS (their coordinates were converted at preview);
      // every other format's points carry the file CRS,
      // which equals the dataset CRS by D-18.
      point.crs !==
        (session.format === "geojson" &&
        session.fileCrs === "EPSG:4326" &&
        scope.value.crs !== undefined &&
        scope.value.crs.id !== session.fileCrs
          ? scope.value.crs.id
          : session.fileCrs)
    ) {
      return {
        ok: false,
        errors: [
          `preview point ${point.id} does not belong to import session ${sessionId} — re-run the preview`,
        ],
      };
    }
  }
  if (scope.value.crs === undefined) {
    return {
      ok: false,
      errors: [
        `dataset ${datasetId} has no declared CRS — declare it before importing (FR-09)`,
      ],
    };
  }
  // Batch5: the one declared import conversion — GeoJSON
  // longitude/latitude into UTM (never Egypt 1907, D-99) —
  // re-checked here exactly as at preview, so a dataset CRS
  // changed between preview and commit refuses.
  const datasetCrsId = scope.value.crs.id;
  const geoJsonConversion =
    session.format === "geojson" &&
    session.fileCrs === "EPSG:4326" &&
    (scope.value.crs.id === "EPSG:32635" ||
      scope.value.crs.id === "EPSG:32636");
  if (scope.value.crs.id !== session.fileCrs && !geoJsonConversion) {
    return {
      ok: false,
      errors: [
        `file CRS ${session.fileCrs} does not match the Dataset CRS ${scope.value.crs.id} — conversion is not supported in PS-03 (D-18)`,
      ],
    };
  }

  const stamp = now();
  const changeNote = `imported ${points.length} points from ${session.fileName}`;
  // M2 (§5.2): a transaction that ABORTS on a storage error must
  // record the session `failed` — best-effort, because if storage
  // itself is down the marking may fail too and the session stays
  // `preview`. Validation rejections (returned, not thrown) leave
  // the session `preview` so the user can fix and retry.
  let transactionResult: ValidationResult<CommitImportResult>;
  try {
    transactionResult = await dbInstance.transaction(
      "rw",
      [
        dbInstance.points,
        dbInstance.datasets,
        dbInstance.imports,
      // `memberships` + `projects` are in scope for the
      // in-transaction membership re-check (M1) and the freeze
      // re-check inside `openDatasetForWrite` (M1): a table read
      // inside a Dexie transaction must be in scope.
        dbInstance.memberships,
        dbInstance.projects,
        dbInstance.syncOutbox,
        dbInstance.auditLog,
      ],
      async () => {
        // Re-read inside the transaction (§5.1.6): the dataset or
        // project may have been archived, or its CRS changed,
        // since the pre-transaction gates.
        const dataset = await openDatasetForWrite(
          dbInstance,
          projectId,
          datasetId,
          // Expected CRS inside the transaction is the
          // dataset CRS the points carry (== file CRS except
          // converted GeoJSON, batch5).
          datasetCrsId,
          "points",
        );
        if (!dataset.ok) return dataset;
        // Membership re-check inside the transaction (M1): the
        // actor may have been removed, or demoted, after the
        // pre-transaction gate. Same error wording as the gate,
        // so a non-member still gets the dataset not-found error.
        const role = await getMembershipRole(projectId, actor, dbInstance);
        if (role === null) {
          return {
            ok: false,
            errors: [datasetNotFoundError(projectId, datasetId)],
          };
        }
        if (!canPerform("importPoints", role)) {
          return {
            ok: false,
            errors: [
              permissionDeniedError(
                "importPoints",
                PERMISSION_MATRIX.importPoints,
              ),
            ],
          };
        }
        // Session re-read inside the transaction (m2): a
        // concurrent commit of the same session may have landed
        // after the pre-transaction status check.
        const freshSession = await dbInstance.imports.get(sessionId);
        if (
          freshSession === undefined ||
          freshSession.datasetId !== datasetId
        ) {
          return {
            ok: false,
            errors: [
              `import session ${sessionId} not found in dataset ${datasetId}`,
            ],
          };
        }
        if (freshSession.status !== "preview") {
          return {
            ok: false,
            errors: [
              freshSession.status === "committed"
                ? `import session ${sessionId} is already committed (§4.8)`
                : `import session ${sessionId} is ${freshSession.status} — only a preview session can be committed (§4.8)`,
            ],
          };
        }
        const freshCodes = await listDatasetCodes(dbInstance, datasetId);
        const seen = new Set<string>();
        const errors: string[] = [];
        for (const point of points) {
          const normalized = point.code.trim().toLowerCase();
          if (freshCodes.has(normalized) || seen.has(normalized)) {
            errors.push(
              `code "${point.code.trim()}" already exists in this Dataset (codes must be unique within a Dataset, D-07)`,
            );
            continue;
          }
          seen.add(normalized);
          const validated = validatePoint(point, {
            crsFamily: dataset.value.crs?.family,
            siblingCodes: [],
          });
          if (!validated.ok) errors.push(...validated.errors);
        }
        if (errors.length > 0) return { ok: false, errors };
        // All checks passed — only now do the writes happen.
        await dbInstance.points.bulkAdd([...points]);
        const bumped = await bumpDatasetVersion(
          dbInstance,
          projectId,
          datasetId,
          changeNote,
          stamp,
        );
        // Structural atomicity (m1): throw, don't return — a
        // returned error value would commit the transaction with
        // the points already added.
        if (!bumped.ok) throw new Error(bumped.errors.join("; "));
        const committed: ImportSession = {
          ...freshSession,
          status: "committed",
          updatedAt: stamp,
        };
        await dbInstance.imports.put(committed);
        await writeSyncHook(dbInstance, {
          projectId,
          datasetId,
          actorId: actor,
          action: "import.commit",
          entity: "imports",
          recordId: committed.id,
          intents: [
            ...points.map((point) => ({
              entity: "points" as const,
              recordId: point.id,
              datasetId,
              datasetVersion: bumped.value.version,
            })),
            { entity: "datasets", recordId: datasetId, datasetId, datasetVersion: bumped.value.version },
            { entity: "imports", recordId: committed.id, datasetId, datasetVersion: bumped.value.version },
          ],
          details: {
            fileName: committed.fileName,
            pointCount: points.length,
            changeNote,
            datasetVersionBefore: bumped.value.version - 1,
            datasetVersionAfter: bumped.value.version,
          },
          at: stamp,
        });
        return {
          ok: true,
          value: {
            session: committed,
            points: [...points],
            datasetVersion: bumped.value.version,
          },
        };
      },
    );
  } catch (caught) {
    // The transaction aborted (storage failure): record the
    // session `failed` (§5.2, M2) on a best-effort basis, then
    // re-throw so `withStorageErrors` produces the standard
    // storage error — the caller still sees the failure, and the
    // session now says so too.
    await markSessionFailed(dbInstance, projectId, datasetId, sessionId, actor);
    throw caught;
  }
  return transactionResult;
}

/**
 * Best-effort (§5.2, M2): record a session `failed` after its
 * commit transaction aborted. Only a session still in `preview`
 * is marked — a session that already reached `committed` must
 * never be rewritten. Failures here are swallowed: if storage
 * itself is down the marking cannot succeed, and the session may
 * remain `preview` — the caller still sees the original failure.
 */
async function markSessionFailed(
  dbInstance: SurvemDb,
  projectId: string,
  datasetId: string,
  sessionId: string,
  actor: string,
): Promise<void> {
  try {
    const current = await dbInstance.imports.get(sessionId);
    if (current === undefined || current.status !== "preview") return;
    const failed: ImportSession = {
      ...current,
      status: "failed",
      updatedAt: now(),
    };
    // Same transaction as the status write (PS-10); still
    // best-effort overall — storage is already failing (M2).
    await dbInstance.transaction(
      "rw",
      dbInstance.imports,
      dbInstance.syncOutbox,
      async () => {
        await dbInstance.imports.put(failed);
        await writeOutboxOnly(dbInstance, {
          projectId,
          actorId: actor,
          at: failed.updatedAt,
          intents: [{ entity: "imports", recordId: failed.id, datasetId }],
        });
      },
    );
  } catch {
    // Best-effort only (M2): storage is already failing.
  }
}

export const commitImport = withStorageErrors(
  "commitImport",
  commitImportImpl,
);
