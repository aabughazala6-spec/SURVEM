/**
 * Import data layer — SURVEM-PS-03 P-04 (§6.3, §7).
 *
 * `previewImport` here; the commit half lives in
 * lib/import-commit.ts (split out in the P-08 fixes, m8) and the
 * read side (list/get/cancel) in lib/import-reports.ts. Every
 * function takes (`projectId`, `datasetId`, …), gates on
 * `requireDatasetRole` (scope first, so a non-member gets exactly
 * the dataset not-found error — AC-07) plus the archived-dataset/
 * project freeze, and returns `Result` wrapped in
 * `withStorageErrors` — no exceptions leak to the UI.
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
import { requireDatasetWritable } from "./dataset-write";
import { listDatasetCodes } from "./import-codes";
import { validateMapping } from "./import-mapping";
import { mapRowsToPoints } from "./import-rows";
import {
  parseImportFile,
  sha256Hex,
  type ImportDelimiter,
  type ImportFileInput,
} from "./import-parse";
import {
  isStructuredImportFormat,
  parseStructuredImportFile,
} from "./import-structured";
import {
  MAX_STORED_ROW_ERRORS,
  type ImportFormat,
  type ImportMapping,
  type ImportPreview,
  type ImportSession,
} from "./import-types";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { writeOutboxOnly } from "./sync-hooks";
import { now } from "./time";
import type { ValidationResult } from "./validation";

export interface PreviewImportInput extends ImportFileInput {
  format: ImportFormat;
  /** CRS id the file declares (wizard step 1, D-18). */
  fileCrs: string;
  mapping: ImportMapping;
  /**
   * The user's delimiter override (M3, §4.5). Omitted means
   * auto-detection, as before — the wizard passes its override.
   */
  delimiter?: ImportDelimiter;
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
  // Batch5 CRS rules: identity (D-18) for tabular/LandXML/DXF;
  // GeoJSON longitude/latitude (EPSG:4326) may convert into a
  // UTM dataset (declared, reference-validated, warned in the
  // preview) but never into Egypt 1907 (D-99 — unvalidated
  // parameters write no engineering coordinates). LandXML/DXF
  // are projected-metres formats: a geographic dataset refuses.
  const geoJsonConversion =
    input.format === "geojson" &&
    input.fileCrs === "EPSG:4326" &&
    (dataset.crs.id === "EPSG:32635" || dataset.crs.id === "EPSG:32636");
  if (
    (input.format === "landxml" || input.format === "dxf") &&
    dataset.crs.family === "wgs84-geographic"
  ) {
    return {
      ok: false,
      errors: [
        `${input.format === "landxml" ? "LandXML" : "DXF"} import requires a projected CRS in metres; this dataset is geographic (${dataset.crs.id})`,
      ],
    };
  }
  if (dataset.crs.id !== input.fileCrs && !geoJsonConversion) {
    if (
      input.format === "geojson" &&
      input.fileCrs === "EPSG:4326" &&
      dataset.crs.id === "EPSG:22992"
    ) {
      return {
        ok: false,
        errors: [
          "GeoJSON longitude/latitude cannot be converted into an Egypt 1907 dataset — Egypt 1907 parameters are not ground-truth validated (D-99); import into a WGS84 or UTM dataset instead",
        ],
      };
    }
    return {
      ok: false,
      errors: [
        `file CRS ${input.fileCrs} does not match the Dataset CRS ${dataset.crs.id} — conversion is not supported in PS-03 (D-18)`,
      ],
    };
  }

  const fileHash = await sha256Hex(input.bytes);
  const fileInput = {
    fileName: input.fileName,
    fileSizeBytes: input.fileSizeBytes,
    bytes: input.bytes,
  };
  const structured = isStructuredImportFormat(input.format)
    ? parseStructuredImportFile(fileInput, input.format, {
        datasetCrsId: dataset.crs.id,
        fileCrs: input.fileCrs,
      })
    : null;
  const parsed =
    structured !== null
      ? structured.ok
        ? {
            ok: true as const,
            value: {
              headers: structured.value.headers,
              rows: structured.value.rows,
            },
          }
        : structured
      : parseImportFile(fileInput, input.format, input.delimiter);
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
    // PS-10: the session record syncs (outbox intent, same
    // transaction) but no audit row — the closed §5.5 list names
    // import.commit alone (§4.3: never invent an action).
    await dbInstance.transaction(
      "rw",
      dbInstance.imports,
      dbInstance.syncOutbox,
      async () => {
        await dbInstance.imports.add(failed);
        await writeOutboxOnly(dbInstance, {
          projectId,
          actorId: actor,
          at: failed.createdAt,
          intents: [
            { entity: "imports", recordId: failed.id, datasetId },
          ],
        });
      },
    );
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
    ...(structured !== null && structured.ok
      ? { preRejected: structured.value.preRejected }
      : {}),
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
    ...(structured !== null && structured.ok
      ? structured.value.warnings
      : []),
    ...mapped.warnings,
  ];
  await dbInstance.transaction(
    "rw",
    dbInstance.imports,
    dbInstance.syncOutbox,
    async () => {
      await dbInstance.imports.add(session);
      await writeOutboxOnly(dbInstance, {
        projectId,
        actorId: actor,
        at: session.createdAt,
        intents: [{ entity: "imports", recordId: session.id, datasetId }],
      });
    },
  );
  return { ok: true, value: { session, points, warnings } };
}

export const previewImport = withStorageErrors(
  "previewImport",
  previewImportImpl,
);
