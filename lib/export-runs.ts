/**
 * Export application layer — SURVEM-PS-07 P-03 (§6.3, D-71–D-77).
 *
 * `previewExport` assesses an export without generating it
 * (D-77): scope/role gate, one consistent snapshot read, the
 * P-02 pure assessment — counts, warnings, eligibility errors —
 * and NO writes. `generateExport` takes the same snapshot,
 * serializes with the P-02 pure writers, hashes the UTF-8 bytes
 * (SHA-256, the PS-03 `sha256Hex`), and writes the `ExportRecord`
 * (Dexie v8 `exports`, D-71) in a transaction that re-checks
 * membership, role, and that the dataset version is still the
 * snapshot's version (§6.3 — moved = named refusal, re-preview).
 * Only after the record lands does the caller get the content
 * for download (D-77): a record-write failure returns an error
 * and NO content, so no file leaves the system without its
 * audit trace. The file itself is never stored (D-71).
 *
 * Gates (§6.5, D-72): preview + generate are admin/engineer —
 * export is data leaving the system, so it follows the write
 * rule, not the compute rule that lets Field evaluate QA
 * (D-60). Reading export records is any assigned member; those
 * reads live in `lib/export-records.ts` (500-line split). A
 * non-member gets exactly the dataset not-found error (AC-07).
 *
 * Permission rows are the named §6.5 rows since P-05:
 * `exportDataset` (admin/engineer) gates preview + generate
 * and `viewExport` (all members) gates the record reads,
 * matching D-72's role sets exactly.
 *
 * Archiving does NOT freeze export (invariant 4, D-71): an
 * archived dataset/project still exports and the record is
 * still written, as an audit trace of a picture leaving — the
 * deliberate opposite of the QA save/resolve freeze, because
 * those write into the dataset's own record and this proves
 * what left it. There is therefore NO `requireDatasetWritable`
 * / `openDatasetForWrite` call in this module. Export never
 * bumps the dataset version (D-73).
 */

import { db, type SurvemDb } from "./db";
import { requireMembershipInTransaction } from "./dataset-write";
import { assessExport, serializeExport } from "./export";
import {
  ExportError,
  type ExportAssessment,
  type ExportConversionContext,
  type ExportParameters,
  type ExportRecord,
} from "./export-types";
import {
  EXPORT_PREVIEW_STALE_MESSAGE,
  bindingMatches,
  encodeAndHash,
  type ExportPreviewBinding,
} from "./export-binding";
import { exportFileName } from "./export-filename";
import {
  effectiveExportUnits,
  resolveExportConversion,
} from "./export-convert";
import { normalizeExportParameters } from "./export-shared";
import { readExportSnapshot } from "./export-snapshot";
import { resolveActingUserId } from "./permissions";
import { readApprovalMark } from "./review-records";
import type { ApprovalMark } from "./review-types";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { ValidationResult } from "./validation";

// Input / output types
// ---------------------------------------------------------------------------

/**
 * What `previewExport` returns (D-77): the pure assessment plus
 * the context the preview displays (§6.4) — dataset version,
 * CRS, units, and the deterministic file name generation would
 * produce (D-76). Preview writes nothing.
 */
export interface ExportPreview {
  parameters: ExportParameters;
  /** Binding generation must match (M1); null when refused. */
  binding: ExportPreviewBinding | null;
  /** Dataset version at snapshot time (§4.1). */
  datasetVersion: number;
  /** Dataset CRS id at snapshot time; null when undeclared. */
  crs: string | null;
  /** Units the file would declare (§4.1; target units when converting, PS-09). */
  units: "metres" | "degrees";
  /**
   * Conversion context the record would carry (PS-09 §4.3), or
   * null when unconverted/identity/blocked. The preview shows
   * source → target, parameter version, and validation status
   * before anything is generated (FR-06).
   */
  conversion: ExportConversionContext | null;
  /** True when target equals dataset CRS — declared no-conversion. */
  conversionIdentity: boolean;
  /** Approval mark the file would carry (PS-14 D-171). */
  approval: ApprovalMark;
  /** Deterministic file name (D-76). */
  fileName: string;
  assessment: ExportAssessment;
}

/**
 * What `generateExport` returns after the record is written
 * (D-77): the stored record and the exact bytes to download —
 * `record.fileHash` / `record.fileSizeBytes` describe `bytes`,
 * so what downloads is provably what was recorded.
 */
export interface GeneratedExport {
  record: ExportRecord;
  /**
   * The exact UTF-8 bytes to download. The pre-encoding content
   * string is deliberately NOT returned (P-07 m9): at 50k KML
   * rows it was a second ~26 MB copy beside the bytes and the
   * download Blob.
   */
  bytes: Uint8Array;
}

// ---------------------------------------------------------------------------

// previewExport — assess only, no writes (D-77)
// ---------------------------------------------------------------------------

async function previewExportImpl(
  projectId: string,
  datasetId: string,
  rawParameters: ExportParameters,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ExportPreview>> {
  const actor = resolveActingUserId(actingUserId);
  // Normalized first (P-07 m7): the preview, the binding, and the
  // eventual record all describe the same effective choices.
  const parameters = normalizeExportParameters(rawParameters);
  const read = await readExportSnapshot(
    projectId,
    datasetId,
    parameters,
    actor,
    dbInstance,
  );
  if (!read.ok) return read;
  const { dataset, snapshot } = read.value;
  const assessment = assessExport(snapshot, parameters);
  const fileName = exportFileName(dataset.name, parameters, dataset.version);
  // Bind the preview to the exact would-be file (P-07 M1): when
  // eligible, serialize + hash now and keep only the identity —
  // the content itself is discarded, never displayed (§6.4) and
  // never stored (D-71). A refused preview binds nothing.
  let binding: ExportPreviewBinding | null = null;
  if (assessment.errors.length === 0) {
    const serialized = serializeExport(snapshot, parameters);
    const { bytes, fileHash } = await encodeAndHash(serialized.content, serialized.bytes);
    binding = {
      parameters,
      datasetVersion: dataset.version,
      crs: dataset.crs?.id ?? null,
      fileName,
      recordCount: serialized.recordCount,
      archivedCount: serialized.archivedCount,
      fileHash,
      fileSizeBytes: bytes.byteLength,
    };
  }
  const conversion = resolveExportConversion(snapshot, parameters);
  return {
    ok: true,
    value: {
      parameters,
      binding,
      datasetVersion: dataset.version,
      crs: dataset.crs?.id ?? null,
      units: effectiveExportUnits(snapshot, parameters),
      conversion:
        conversion.kind === "converted" ? conversion.context : null,
      conversionIdentity: conversion.kind === "identity",
      approval: snapshot.approval as ApprovalMark,
      fileName,
      assessment,
    },
  };
}

export const previewExport = withStorageErrors(
  "previewExport",
  previewExportImpl,
);

// ---------------------------------------------------------------------------

// generateExport — serialize, hash, record, then content (D-71/D-77)
// ---------------------------------------------------------------------------

async function generateExportImpl(
  projectId: string,
  datasetId: string,
  rawParameters: ExportParameters,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
  expectedPreview?: ExportPreviewBinding | null,
): Promise<ValidationResult<GeneratedExport>> {
  const actor = resolveActingUserId(actingUserId);
  const parameters = normalizeExportParameters(rawParameters);
  const read = await readExportSnapshot(
    projectId,
    datasetId,
    parameters,
    actor,
    dbInstance,
  );
  if (!read.ok) return read;
  const { dataset, snapshot } = read.value;

  // Serialize with the pure writers: ineligible format/CRS pairs
  // and unrepresentable records refuse the whole generation with
  // a named error — no file, no record (D-68/D-75, AC-05/AC-08).
  let serialized;
  try {
    serialized = serializeExport(snapshot, parameters);
  } catch (caught) {
    if (caught instanceof ExportError) {
      return { ok: false, errors: [caught.message] };
    }
    throw caught;
  }
  const { bytes, fileHash } = await encodeAndHash(serialized.content, serialized.bytes);
  const fileName = exportFileName(dataset.name, parameters, dataset.version);
  // Preview binding (P-07 M1, D-77): when the caller holds a
  // preview, the file about to be recorded must BE the previewed
  // file — same parameters, version, CRS, name, counts, and
  // bytes (hash). Any drift (a point added/archived, a QA issue
  // resolved, …) refuses by name with zero records; re-preview
  // is the only way forward. Callers without a preview (direct
  // data-layer use) keep the pre-P-07 behaviour; the store/UI
  // path always passes the binding it holds.
  if (expectedPreview !== undefined && expectedPreview !== null) {
    const candidate: ExportPreviewBinding = {
      parameters,
      datasetVersion: dataset.version,
      crs: dataset.crs?.id ?? null,
      fileName,
      recordCount: serialized.recordCount,
      archivedCount: serialized.archivedCount,
      fileHash,
      fileSizeBytes: bytes.byteLength,
    };
    if (!bindingMatches(expectedPreview, candidate)) {
      return { ok: false, errors: [EXPORT_PREVIEW_STALE_MESSAGE] };
    }
  }
  // Recorded conversion context (PS-09 §4.3): computed here
  // from the snapshot + parameters that produced the file —
  // never caller-supplied (normalization strips any supplied
  // value). Blocked conversions never reach this line: the
  // writer refused them by name above (FR-05).
  const conversion = resolveExportConversion(snapshot, parameters);
  const record: ExportRecord = {
    id: crypto.randomUUID(),
    datasetId,
    format: parameters.format,
    kind: parameters.kind,
    parameters: {
      ...parameters,
      ...(conversion.kind === "converted"
        ? { conversion: conversion.context }
        : {}),
      // PS-14 D-171: recorded approval context, app-filled.
      approval: snapshot.approval as ApprovalMark,
    },
    datasetVersion: dataset.version,
    crs: dataset.crs?.id ?? null,
    fileName,
    fileHash,
    fileSizeBytes: bytes.byteLength,
    recordCount: serialized.recordCount,
    createdBy: actor,
    createdAt: now(),
  };

  // Write the record BEFORE the content is returned for download
  // (D-77), re-checking inside the transaction (PS-04 P-07 M2):
  // membership + role may have changed since the snapshot read,
  // and the dataset version must still be the snapshot's (§6.3 —
  // a file must not leave labelled with a version that stopped
  // being current before issuance; moved = re-preview). No
  // freeze re-check: archived datasets export and record by
  // design (D-71). No version bump (D-73).
  const written = await dbInstance.transaction(
    "rw",
    [
      dbInstance.exports,
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.reviewRecords,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async (): Promise<ValidationResult<ExportRecord>> => {
      const membership = await requireMembershipInTransaction(
        dbInstance,
        projectId,
        datasetId,
        actor,
        "exportDataset",
      );
      if (!membership.ok) return membership;
      const current = await dbInstance.datasets.get(datasetId);
      if (current === undefined || current.projectId !== projectId) {
        return {
          ok: false,
          errors: [`dataset ${datasetId} not found in project ${projectId}`],
        };
      }
      if (current.version !== dataset.version) {
        return {
          ok: false,
          errors: [
            `dataset version changed from ${dataset.version} to ${current.version} since the export snapshot — preview again before generating`,
          ],
        };
      }
      // PS-14 D-171: the approval mark must still be the
      // snapshot's — a decision landing between snapshot and
      // issuance would make the header lie. Moved = re-preview.
      const currentMark = await readApprovalMark(
        dbInstance,
        datasetId,
        current.version,
      );
      if (
        JSON.stringify(currentMark) !==
        JSON.stringify(snapshot.approval)
      ) {
        return { ok: false, errors: [EXPORT_PREVIEW_STALE_MESSAGE] };
      }
      await dbInstance.exports.add(record);
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: "export.generate",
        entity: "exports",
        recordId: record.id,
        intents: [
          { entity: "exports", recordId: record.id, datasetId, datasetVersion: record.datasetVersion },
        ],
        details: {
          format: record.format,
          kind: record.kind,
          fileName: record.fileName,
          recordCount: record.recordCount,
          datasetVersion: record.datasetVersion,
        },
        at: record.createdAt,
      });
      return { ok: true, value: record };
    },
  );
  if (!written.ok) return written;
  return {
    ok: true,
    value: { record, bytes },
  };
}

export const generateExport = withStorageErrors(
  "generateExport",
  generateExportImpl,
);

export {
  EXPORT_PREVIEW_STALE_MESSAGE,
  type ExportPreviewBinding,
} from "./export-binding";
export { exportDatasetSlug, exportFileName } from "./export-filename";
export { getExportRecord, listExportRecords } from "./export-records";
