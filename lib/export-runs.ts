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

import Dexie, { type Table } from "dexie";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { requireMembershipInTransaction } from "./dataset-write";
import { assessExport, serializeExport } from "./export";
import {
  ExportError,
  type ExportAssessment,
  type ExportConversionContext,
  type ExportParameters,
  type ExportRecord,
  type ExportSnapshot,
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
import { resolveActingUserId } from "./permissions";
import { orderQaIssues } from "./qa-issues";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import type { Dataset, Observation, SurveyPoint } from "./types";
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

// Consistent snapshot read (§6.3, PS-06 P-07 M5 pattern)
// ---------------------------------------------------------------------------

/**
 * Read one consistent export snapshot: the scope/role gate
 * (dataset + membership) and the chosen kind's tables inside a
 * single Dexie readonly transaction, so the dataset version the
 * export is labelled with is exactly the version of the data
 * serialized (§4.1; PS-06 P-07 M5 — a material change or a
 * membership revocation mid-read cannot produce a file labelled
 * with one version carrying another's data).
 *
 * Only the chosen kind's tables are queried (§6.3); the other
 * snapshot arrays stay empty — the writers select by kind, so
 * preview and file can never disagree. Points/observations read
 * through the status compound index when archived records are
 * excluded and the createdAt compound when they are included
 * (§6.3 performance, PS-06 m8 pattern); the writers still apply
 * the D-67 selection themselves over whatever was read.
 */
async function readExportSnapshot(
  projectId: string,
  datasetId: string,
  parameters: ExportParameters,
  actor: string,
  dbInstance: SurvemDb,
): Promise<ValidationResult<{ dataset: Dataset; snapshot: ExportSnapshot }>> {
  return dbInstance.transaction(
    "r",
    [
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.points,
      dbInstance.observations,
      dbInstance.traverses,
      dbInstance.qaRuns,
      dbInstance.qaIssues,
    ],
    async (): Promise<
      ValidationResult<{ dataset: Dataset; snapshot: ExportSnapshot }>
    > => {
      // Preview + generate: admin/engineer (D-72, the named
      // `exportDataset` row since P-05). Archived datasets stay
      // exportable (D-71) — no freeze gate here, by design.
      const scope = await requireDatasetRole(
        projectId,
        datasetId,
        actor,
        "exportDataset",
        dbInstance,
      );
      if (!scope.ok) return scope;
      const dataset = scope.value;

      const statusScoped = <T extends SurveyPoint | Observation>(
        table: Table<T, string>,
      ): Promise<T[]> =>
        parameters.includeArchived
          ? table
              .where("[datasetId+createdAt]")
              .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
              .toArray()
          : table
              .where("[datasetId+status+createdAt]")
              .between(
                [datasetId, "active", Dexie.minKey],
                [datasetId, "active", Dexie.maxKey],
              )
              .toArray();

      const snapshot: ExportSnapshot = {
        datasetName: dataset.name,
        datasetVersion: dataset.version,
        crs: dataset.crs ?? null,
        points: [],
        observations: [],
        traverseRuns: [],
        qaRuns: [],
        qaIssues: [],
      };
      switch (parameters.kind) {
        case "points":
          snapshot.points = await statusScoped(dbInstance.points);
          break;
        case "observations":
          snapshot.observations = await statusScoped(dbInstance.observations);
          break;
        case "traverse-runs":
          // One chosen run reads only that run (P-07 m6); a
          // missing/foreign run yields an empty pool and the
          // assessment's named source-run refusal.
          if (parameters.runId !== undefined) {
            const run = await dbInstance.traverses.get(parameters.runId);
            snapshot.traverseRuns =
              run !== undefined && run.datasetId === datasetId ? [run] : [];
          } else {
            snapshot.traverseRuns = await dbInstance.traverses
              .where("datasetId")
              .equals(datasetId)
              .toArray();
          }
          break;
        case "qa-runs":
          if (parameters.runId !== undefined) {
            const run = await dbInstance.qaRuns.get(parameters.runId);
            snapshot.qaRuns =
              run !== undefined && run.datasetId === datasetId ? [run] : [];
          } else {
            snapshot.qaRuns = await dbInstance.qaRuns
              .where("datasetId")
              .equals(datasetId)
              .toArray();
          }
          break;
        case "qa-issues": {
          if (parameters.runId !== undefined) {
            // Scope the read to the chosen run (P-07 m6) instead
            // of every run + issue in the dataset.
            const run = await dbInstance.qaRuns.get(parameters.runId);
            if (run !== undefined && run.datasetId === datasetId) {
              snapshot.qaRuns = [run];
              snapshot.qaIssues = orderQaIssues(
                await dbInstance.qaIssues
                  .where("runId")
                  .equals(parameters.runId)
                  .toArray(),
              );
            }
          } else {
            const [qaRuns, qaIssues] = await Promise.all([
              dbInstance.qaRuns
                .where("datasetId")
                .equals(datasetId)
                .toArray(),
              dbInstance.qaIssues
                .where("datasetId")
                .equals(datasetId)
                .toArray(),
            ]);
            snapshot.qaRuns = qaRuns;
            snapshot.qaIssues = orderQaIssues(qaIssues);
          }
          break;
        }
      }
      return { ok: true, value: { dataset, snapshot } };
    },
  );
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
    const { bytes, fileHash } = await encodeAndHash(serialized.content);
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
  const { bytes, fileHash } = await encodeAndHash(serialized.content);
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
    parameters:
      conversion.kind === "converted"
        ? { ...parameters, conversion: conversion.context }
        : parameters,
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
    dbInstance.exports,
    dbInstance.datasets,
    dbInstance.memberships,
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
      await dbInstance.exports.add(record);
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
