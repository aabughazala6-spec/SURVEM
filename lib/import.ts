/**
 * Import data layer — SURVEM-PS-03 P-04 (§6.3, §7).
 *
 * `previewImport` / `commitImport` / `listImports` / `getImport` /
 * `cancelImport`, on the PS-01/PS-02 pattern: every function takes
 * (`projectId`, `datasetId`, …), gates on `requireDatasetRole`
 * (scope first, so a non-member gets exactly the dataset not-found
 * error — AC-07) plus the archived-dataset/project freeze, and
 * returns `Result` wrapped in `withStorageErrors` — no exceptions
 * leak to the UI.
 *
 * CRS-less dataset decision (§4.7, the judgment call left to P-04):
 * `previewImport` REJECTS a dataset with no declared CRS with a
 * clear error naming the file CRS. Adopting the file CRS is a
 * metadata edit (no version bump, explicit confirmation) that the
 * wizard (P-05) performs BEFORE import — the data layer never
 * adopts a CRS silently, and it mirrors `createPoint`, which
 * already rejects CRS-less datasets (FR-09). The error message
 * carries the file CRS id so the wizard can offer the adoption.
 *
 * The session is a proof record, not a staging area: the preview's
 * validated points are transient state held by the caller (the
 * store, §6.4) and passed back to `commitImport`, which re-checks
 * scope, freeze and CRS, re-checks collisions, re-validates every
 * point, and then does `bulkAdd` + version +1 + session →
 * `committed` in ONE Dexie readwrite transaction. A failed commit
 * writes zero points and bumps nothing (§5.2).
 */

import Dexie from "dexie";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  bumpDatasetVersion,
  openDatasetForWrite,
  requireDatasetWritable,
} from "./dataset-write";
import { validateMapping } from "./import-mapping";
import { mapRowsToPoints } from "./import-rows";
import {
  parseImportFile,
  sha256Hex,
  type ImportFileInput,
} from "./import-parse";
import {
  MAX_STORED_ROW_ERRORS,
  type ImportFormat,
  type ImportMapping,
  type ImportPreview,
  type ImportSession,
} from "./import-types";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import type { SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";
import { validatePoint } from "./validation-points";

export interface PreviewImportInput extends ImportFileInput {
  format: ImportFormat;
  /** CRS id the file declares (wizard step 1, D-18). */
  fileCrs: string;
  mapping: ImportMapping;
}

export interface CommitImportResult {
  session: ImportSession;
  points: SurveyPoint[];
  datasetVersion: number;
}

/**
 * The dataset's existing codes, normalized (trim + lowercase),
 * in ONE bounded range on the `[datasetId+code]` compound index —
 * not a per-code query and not a full-table scan. Used by the
 * preview and again inside the commit transaction (F-01).
 */
async function listDatasetCodes(
  dbInstance: SurvemDb,
  datasetId: string,
): Promise<Set<string>> {
  const keys = await dbInstance.points
    .where("[datasetId+code]")
    .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
    .keys();
  const codes = new Set<string>();
  for (const key of keys) {
    const code = (key as unknown as [string, string])[1];
    if (typeof code === "string") codes.add(code.trim().toLowerCase());
  }
  return codes;
}

/** True when a committed import of the same file hash exists (D-22). */
async function hasCommittedImportWithHash(
  dbInstance: SurvemDb,
  datasetId: string,
  fileHash: string,
): Promise<ImportSession | undefined> {
  const sessions = await dbInstance.imports
    .where("datasetId")
    .equals(datasetId)
    .toArray();
  return sessions.find(
    (session) =>
      session.fileHash === fileHash && session.status === "committed",
  );
}

function newSession(
  base: Omit<ImportSession, "id" | "createdAt" | "updatedAt">,
  id: string = crypto.randomUUID(),
): ImportSession {
  const stamp = now();
  return { ...base, id, createdAt: stamp, updatedAt: stamp };
}

/**
 * Dry run (§6.3): read + map + full validation, NO point writes.
 * Records a `preview` session (the session write is the only
 * storage write). An unreadable file records a `failed` session
 * and returns the file-level error (§4.5). A mapping that is
 * incomplete or invalid returns an error with NO session — the
 * mapping is corrected in the wizard and the preview re-run.
 */
async function previewImportImpl(
  projectId: string,
  datasetId: string,
  input: PreviewImportInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ImportPreview>> {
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
  const dataset = scope.value;
  if (dataset.crs === undefined) {
    return {
      ok: false,
      errors: [
        `dataset ${datasetId} has no declared CRS — adopt the file CRS ${input.fileCrs} as a metadata edit before importing (FR-09, §4.7)`,
      ],
    };
  }
  if (dataset.crs.id !== input.fileCrs) {
    return {
      ok: false,
      errors: [
        `file CRS ${input.fileCrs} does not match the Dataset CRS ${dataset.crs.id} — conversion is not supported in PS-03 (D-18)`,
      ],
    };
  }

  const fileHash = await sha256Hex(input.bytes);
  const parsed = parseImportFile(
    {
      fileName: input.fileName,
      fileSizeBytes: input.fileSizeBytes,
      bytes: input.bytes,
    },
    input.format,
  );
  if (!parsed.ok) {
    // File-level failure (§4.5): the session is recorded `failed`
    // — the proof record exists even though there is no preview.
    const failed = newSession({
      datasetId,
      fileName: input.fileName,
      fileHash,
      fileSizeBytes: input.bytes.byteLength,
      format: input.format,
      fileCrs: input.fileCrs,
      mapping: input.mapping,
      status: "failed",
      totalRows: 0,
      acceptedRows: 0,
      rejectedRows: 0,
      warningRows: 0,
      rowErrors: [],
      createdBy: actor,
    });
    await dbInstance.imports.add(failed);
    return parsed;
  }

  const mappingChecked = validateMapping(input.mapping, parsed.value.headers);
  if (!mappingChecked.ok) return mappingChecked;
  const mapping = mappingChecked.value;

  const existingCodes = await listDatasetCodes(dbInstance, datasetId);
  const prior = await hasCommittedImportWithHash(dbInstance, datasetId, fileHash);
  // The session id is fixed before mapping, so the generated
  // points already carry the real sourceRecordId (§4.3).
  const sessionId = crypto.randomUUID();
  const mapped = await mapRowsToPoints({
    format: input.format,
    rows: parsed.value.rows,
    headers: parsed.value.headers,
    mapping,
    datasetId,
    datasetCrsId: dataset.crs.id,
    crsFamily: dataset.crs.family,
    existingCodes,
    sessionId,
    actor,
  });
  const session = newSession(
    {
      datasetId,
      fileName: input.fileName,
      fileHash,
      fileSizeBytes: input.bytes.byteLength,
      format: input.format,
      fileCrs: input.fileCrs,
      mapping,
      status: "preview",
      totalRows: parsed.value.rows.length,
      acceptedRows: mapped.points.length,
      rejectedRows: mapped.rowErrors.length,
      warningRows: mapped.warningRows,
      rowErrors: mapped.rowErrors.slice(0, MAX_STORED_ROW_ERRORS),
      createdBy: actor,
    },
    sessionId,
  );
  const points = mapped.points;
  const warnings = [
    ...(prior !== undefined
      ? [
          `file "${input.fileName}" was already imported in session ${prior.id} — re-importing warns but does not block (D-22)`,
        ]
      : []),
    ...mapped.warnings,
  ];
  await dbInstance.imports.add(session);
  return { ok: true, value: { session, points, warnings } };
}

export const previewImport = withStorageErrors(
  "previewImport",
  previewImportImpl,
);

/**
 * Commit (§6.3, §5.2): the preview's validated points are written
 * in ONE transaction — collision re-check + re-validation +
 * `bulkAdd` + version +1 (note `imported N points from <fileName>`)
 * + session → `committed`. Any failure before the writes returns
 * with zero points written and zero bump; the session stays
 * `preview` so the user can fix and re-commit or cancel.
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
      point.crs !== session.fileCrs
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
  if (scope.value.crs.id !== session.fileCrs) {
    return {
      ok: false,
      errors: [
        `file CRS ${session.fileCrs} does not match the Dataset CRS ${scope.value.crs.id} — conversion is not supported in PS-03 (D-18)`,
      ],
    };
  }

  const stamp = now();
  const changeNote = `imported ${points.length} points from ${session.fileName}`;
  return dbInstance.transaction(
    "rw",
    dbInstance.points,
    dbInstance.datasets,
    dbInstance.imports,
    async () => {
      // Re-read inside the transaction (§5.1.6): the dataset may
      // have been archived or had its CRS changed since preview.
      const dataset = await openDatasetForWrite(
        dbInstance,
        projectId,
        datasetId,
        session.fileCrs,
      );
      if (!dataset.ok) return dataset;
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
      if (!bumped.ok) return bumped;
      const committed: ImportSession = {
        ...session,
        status: "committed",
        updatedAt: stamp,
      };
      await dbInstance.imports.put(committed);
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
}

export const commitImport = withStorageErrors(
  "commitImport",
  commitImportImpl,
);

