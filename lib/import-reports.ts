/**
 * Import reports — SURVEM-PS-03 P-04 (§6.3).
 *
 * Split out of lib/import.ts (Baseline rule: split a module before
 * it crosses 500 lines): the import module keeps the write path
 * (preview + commit); this module holds the read path
 * (`listImports` / `getImport`) and `cancelImport`. Same gates as
 * the rest of the data layer — scope first (AC-07), role from the
 * §6.5 matrix, `Result` wrapped in `withStorageErrors`.
 *
 * Reads are unaffected by the archived freeze (AC-06): a report
 * stays readable after the dataset or project is archived. Cancel
 * is cleanup, not a data change — it needs the import role but no
 * freeze check, so a preview can still be cancelled after the
 * dataset is archived.
 */

import Dexie from "dexie";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  validateListOptions,
  type ListOptions,
} from "./dataset-write";
import type { ImportSession } from "./import-types";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { writeOutboxOnly } from "./sync-hooks";
import { now } from "./time";
import type { ValidationResult } from "./validation";
/** Read import reports (§6.3): any assigned member may read. */
async function listImportsImpl(
  projectId: string,
  datasetId: string,
  options: ListOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ImportSession[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewImport",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const validated = validateListOptions(options);
  if (!validated.ok) return validated;
  const rows = await dbInstance.imports
    .where("[datasetId+createdAt]")
    .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
    .offset(validated.offset)
    .limit(validated.limit)
    .toArray();
  return { ok: true, value: rows };
}

export const listImports = withStorageErrors("listImports", listImportsImpl);

async function getImportImpl(
  projectId: string,
  datasetId: string,
  sessionId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ImportSession>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewImport",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const session = await dbInstance.imports.get(sessionId);
  if (session === undefined || session.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [`import session ${sessionId} not found in dataset ${datasetId}`],
    };
  }
  return { ok: true, value: session };
}

export const getImport = withStorageErrors("getImport", getImportImpl);

/**
 * Cancel a `preview` session (§4.8). Only a preview session can be
 * cancelled; a committed / failed / cancelled one is final. No
 * points are written or removed by a cancel — the preview wrote
 * none — and the dataset version never moves.
 */
async function cancelImportImpl(
  projectId: string,
  datasetId: string,
  sessionId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ImportSession>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "importPoints",
    dbInstance,
  );
  if (!scope.ok) return scope;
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
        `import session ${sessionId} is ${session.status} — only a preview session can be cancelled (§4.8)`,
      ],
    };
  }
  const cancelled: ImportSession = {
    ...session,
    status: "cancelled",
    updatedAt: now(),
  };
  // PS-10: session syncs, no audit row (closed §5.5 list — see
  // lib/import.ts preview note).
  await dbInstance.transaction(
    "rw",
    dbInstance.imports,
    dbInstance.syncOutbox,
    async () => {
      await dbInstance.imports.put(cancelled);
      await writeOutboxOnly(dbInstance, {
        projectId,
        actorId: actor,
        at: cancelled.updatedAt,
        intents: [{ entity: "imports", recordId: cancelled.id, datasetId }],
      });
    },
  );
  return { ok: true, value: cancelled };
}

export const cancelImport = withStorageErrors(
  "cancelImport",
  cancelImportImpl,
);
