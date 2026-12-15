/**
 * Report application layer — SURVEM-PS-13 P-03 (§5.3, D-151–D-164).
 *
 * `previewReport` builds the content model + hash from one
 * snapshot and writes NOTHING; its binding is the exact identity
 * generation must match. `generateReport` rebuilds from a fresh
 * snapshot and refuses by name (`report-snapshot-stale`) when the
 * data moved since preview — the PS-07 M1 pattern — then writes
 * the `ReportRecord` (Dexie v11) with outbox + audit hooks in one
 * transaction that re-checks membership, role, and dataset
 * version. Only after the record lands does the caller get the
 * model for print (D-77 pattern): no report leaves without its
 * register entry.
 *
 * Gates (D-160): preview + generate admin/engineer; register reads
 * any member (lib/report-records.ts). Archived datasets report and
 * record by design (D-161); generation never bumps the dataset
 * version (D-73 pattern). `regenerateReport` rebuilds a stored
 * record's model from current data and compares hashes honestly —
 * a mismatch is declared, never printed under the old record.
 */

import { db, type SurvemDb } from "./db";
import { requireMembershipInTransaction } from "./dataset-write";
import { resolveActingUserId } from "./permissions";
import { buildReportModel } from "./report-model";
import {
  hashReportModel,
  normalizeReportParameters,
  reportParametersEqual,
  serializeReportModel,
} from "./report-serialize";
import {
  readReportSnapshot,
  readReportSnapshotInTransaction,
} from "./report-snapshot";
import {
  REPORT_PRINT_ROW_CAP,
  ReportError,
  type ReportModel,
  type ReportParameters,
  type ReportRecord,
} from "./report-types";
import { getReportRecord } from "./report-records";
import { registerApprovalMark } from "./review-state";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { DatasetStatus } from "./types";
import type { ValidationResult } from "./validation";

/** Named refusal when generation no longer matches the preview. */
export const REPORT_SNAPSHOT_STALE_MESSAGE =
  "report-snapshot-stale: the data changed since the preview — preview again before generating";

/** The exact identity of the report a preview promised. */
export interface ReportPreviewBinding {
  parameters: ReportParameters;
  datasetVersion: number;
  crs: string | null;
  recordCount: number;
  archivedCount: number;
  contentHash: string;
}

export interface ReportPreview {
  parameters: ReportParameters;
  binding: ReportPreviewBinding;
  model: ReportModel;
  /** Current dataset version at preview (secondary for run
   *  reports, whose header binds the run version — M4). */
  datasetVersion: number;
  /** Effective content CRS (run CRS for run reports — M4). */
  crs: string | null;
  /** Current dataset CRS at preview (secondary, M4). */
  currentCrs: string | null;
  /** Dataset archived at preview (D-161 mark, outside hash). */
  archivedDataset: boolean;
  /** True when a table exceeds the declared print cap (D-163). */
  printCapped: boolean;
}

export interface GeneratedReport {
  record: ReportRecord;
  model: ReportModel;
  /** Current dataset context at generation/reprint, shown
   *  secondarily outside the hashed model (M4). */
  currentDatasetVersion: number;
  currentCrs: string | null;
  currentDatasetStatus: DatasetStatus;
}

/**
 * Double-generate idempotency window (PS-13 P-07 minor): an
 * identical report (same dataset, parameters, content hash,
 * generator) generated again within this window returns the
 * existing register record instead of writing a duplicate —
 * a double-click is one delivery. A later identical generation
 * is a new delivery event and records normally.
 */
export const REPORT_IDEMPOTENCY_WINDOW_MS = 60_000;

function printCapped(model: ReportModel): boolean {
  return model.sections.some(
    (section) => section.totalRows > REPORT_PRINT_ROW_CAP,
  );
}

async function buildFromSnapshot(
  projectId: string,
  datasetId: string,
  parameters: ReportParameters,
  actor: string,
  dbInstance: SurvemDb,
): Promise<
  ValidationResult<{
    datasetVersion: number;
    crs: string | null;
    currentCrs: string | null;
    archivedDataset: boolean;
    datasetStatus: DatasetStatus;
    model: ReportModel;
    contentHash: string;
  }>
> {
  const read = await readReportSnapshot(
    projectId,
    datasetId,
    parameters,
    actor,
    dbInstance,
  );
  if (!read.ok) return read;
  let model: ReportModel;
  try {
    model = buildReportModel(read.value.snapshot, parameters);
  } catch (caught) {
    if (caught instanceof ReportError) {
      return { ok: false, errors: [caught.message] };
    }
    throw caught;
  }
  const contentHash = await hashReportModel(model);
  return {
    ok: true,
    value: {
      datasetVersion: read.value.dataset.version,
      // M4: record/binding CRS is the content's effective CRS
      // (run CRS for run reports, from the hashed header).
      crs: model.header.crs,
      currentCrs: read.value.dataset.crs?.id ?? null,
      archivedDataset: read.value.dataset.status === "archived",
      datasetStatus: read.value.dataset.status,
      model,
      contentHash,
    },
  };
}

function bindingOf(
  parameters: ReportParameters,
  built: { datasetVersion: number; crs: string | null; model: ReportModel; contentHash: string },
): ReportPreviewBinding {
  return {
    parameters,
    datasetVersion: built.datasetVersion,
    crs: built.crs,
    recordCount: built.model.recordCount,
    archivedCount: built.model.archivedCount,
    contentHash: built.contentHash,
  };
}

function bindingMatches(
  binding: ReportPreviewBinding,
  candidate: ReportPreviewBinding,
): boolean {
  return (
    reportParametersEqual(
      normalizeReportParameters(binding.parameters),
      candidate.parameters,
    ) &&
    binding.datasetVersion === candidate.datasetVersion &&
    binding.crs === candidate.crs &&
    binding.recordCount === candidate.recordCount &&
    binding.archivedCount === candidate.archivedCount &&
    binding.contentHash === candidate.contentHash
  );
}

async function previewReportImpl(
  projectId: string,
  datasetId: string,
  rawParameters: ReportParameters,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ReportPreview>> {
  const actor = resolveActingUserId(actingUserId);
  let parameters: ReportParameters;
  try {
    parameters = normalizeReportParameters(rawParameters);
  } catch (caught) {
    if (caught instanceof ReportError) {
      return { ok: false, errors: [caught.message] };
    }
    throw caught;
  }
  const built = await buildFromSnapshot(
    projectId,
    datasetId,
    parameters,
    actor,
    dbInstance,
  );
  if (!built.ok) return built;
  return {
    ok: true,
    value: {
      parameters,
      binding: bindingOf(parameters, built.value),
      model: built.value.model,
      datasetVersion: built.value.datasetVersion,
      crs: built.value.crs,
      currentCrs: built.value.currentCrs,
      archivedDataset: built.value.archivedDataset,
      printCapped: printCapped(built.value.model),
    },
  };
}

export const previewReport = withStorageErrors(
  "previewReport",
  previewReportImpl,
);

async function generateReportImpl(
  projectId: string,
  datasetId: string,
  rawParameters: ReportParameters,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
  expectedPreview?: ReportPreviewBinding | null,
): Promise<ValidationResult<GeneratedReport>> {
  const actor = resolveActingUserId(actingUserId);
  let parameters: ReportParameters;
  try {
    parameters = normalizeReportParameters(rawParameters);
  } catch (caught) {
    if (caught instanceof ReportError) {
      return { ok: false, errors: [caught.message] };
    }
    throw caught;
  }
  const built = await buildFromSnapshot(
    projectId,
    datasetId,
    parameters,
    actor,
    dbInstance,
  );
  if (!built.ok) return built;
  if (expectedPreview !== undefined && expectedPreview !== null) {
    if (!bindingMatches(expectedPreview, bindingOf(parameters, built.value))) {
      return { ok: false, errors: [REPORT_SNAPSHOT_STALE_MESSAGE] };
    }
  }
  const record: ReportRecord = {
    id: crypto.randomUUID(),
    datasetId,
    reportType: parameters.reportType,
    sourceRecordId: parameters.sourceRecordId,
    parameters,
    language: parameters.language,
    datasetVersion: built.value.datasetVersion,
    crs: built.value.crs,
    archivedDataset: built.value.archivedDataset,
    // PS-14 D-171: approval mark stored on the register
    // record. Review M7: a bound-version header mark
    // (volume/stakeout) is downgraded for the register
    // when it does not cover the register (current)
    // version, so the record always satisfies
    // validateApprovalMark + the 0007 CHECK and syncs;
    // the bound proof stays in the hashed header.
    approval: registerApprovalMark(
      built.value.model.header.approval,
      built.value.datasetVersion,
    ),
    contentHash: built.value.contentHash,
    recordCount: built.value.model.recordCount,
    createdBy: actor,
    createdAt: now(),
  };
  const written = await dbInstance.transaction(
    "rw",
    [
      dbInstance.projects,
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.points,
      dbInstance.traverses,
      dbInstance.levelingRuns,
      dbInstance.qaRuns,
      dbInstance.qaIssues,
      dbInstance.reports,
      dbInstance.reviewRecords,
      dbInstance.stakeoutRuns,
      dbInstance.surfaces,
      dbInstance.volumes,
      dbInstance.tasks,
      dbInstance.taskEvents,
      dbInstance.fieldNotes,
      dbInstance.fieldChecks,
      dbInstance.fieldPhotos,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async (): Promise<ValidationResult<ReportRecord>> => {
      const membership = await requireMembershipInTransaction(
        dbInstance,
        projectId,
        datasetId,
        actor,
        "generateReport",
      );
      if (!membership.ok) return membership;
      const current = await dbInstance.datasets.get(datasetId);
      if (current === undefined || current.projectId !== projectId) {
        return {
          ok: false,
          errors: [`dataset ${datasetId} not found in project ${projectId}`],
        };
      }
      if (current.version !== built.value.datasetVersion) {
        return {
          ok: false,
          errors: [
            `dataset version changed from ${built.value.datasetVersion} to ${current.version} since the report snapshot — preview again before generating`,
          ],
        };
      }
      // M6: re-verify the FULL model inside the write
      // transaction. Version equality alone misses changes
      // that do not bump the version (QA issue resolution
      // status/note, project/dataset rename, run rename).
      // Serialized-model equality is hash equality without
      // awaiting WebCrypto inside a Dexie transaction.
      const recheck = await readReportSnapshotInTransaction(
        projectId,
        datasetId,
        parameters,
        actor,
        dbInstance,
      );
      if (!recheck.ok) return recheck;
      let rebuilt: ReportModel;
      try {
        rebuilt = buildReportModel(recheck.value.snapshot, parameters);
      } catch (caught) {
        if (caught instanceof ReportError) {
          return { ok: false, errors: [caught.message] };
        }
        throw caught;
      }
      if (
        serializeReportModel(rebuilt) !==
          serializeReportModel(built.value.model) ||
        recheck.value.dataset.status !== built.value.datasetStatus
      ) {
        return { ok: false, errors: [REPORT_SNAPSHOT_STALE_MESSAGE] };
      }
      // Idempotency guard: identical generation moments ago by
      // the same actor returns the existing record (no second
      // register entry, audit row, or outbox intent).
      const recent = await dbInstance.reports
        .where("[datasetId+createdAt]")
        .between(
          [datasetId, record.createdAt - REPORT_IDEMPOTENCY_WINDOW_MS],
          [datasetId, record.createdAt],
        )
        .toArray();
      const duplicate = recent.find((candidate) => {
        if (
          candidate.contentHash !== record.contentHash ||
          candidate.createdBy !== actor
        ) {
          return false;
        }
        try {
          return reportParametersEqual(
            normalizeReportParameters(candidate.parameters),
            parameters,
          );
        } catch {
          return false; // a poisoned local row never blocks generation
        }
      });
      if (duplicate !== undefined) return { ok: true, value: duplicate };
      await dbInstance.reports.add(record);
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: "report.generate",
        entity: "reports",
        recordId: record.id,
        intents: [
          {
            entity: "reports",
            recordId: record.id,
            datasetId,
            datasetVersion: record.datasetVersion,
          },
        ],
        details: {
          reportType: record.reportType,
          language: record.language,
          recordCount: record.recordCount,
          datasetVersion: record.datasetVersion,
          contentHash: record.contentHash,
        },
        at: record.createdAt,
      });
      return { ok: true, value: record };
    },
  );
  if (!written.ok) return written;
  return {
    ok: true,
    value: {
      record: written.value,
      model: built.value.model,
      currentDatasetVersion: built.value.datasetVersion,
      currentCrs: built.value.currentCrs,
      currentDatasetStatus: built.value.datasetStatus,
    },
  };
}

export const generateReport = withStorageErrors(
  "generateReport",
  generateReportImpl,
);

/**
 * Rebuild a stored record's model from CURRENT data (P-05, AC-05).
 * Returns the model only when the rebuilt hash matches the record
 * exactly; otherwise a named mismatch with both hashes — the
 * caller must not print different content under the old record.
 * Gated as generation (admin/engineer): it produces report content.
 */
async function regenerateReportImpl(
  projectId: string,
  datasetId: string,
  recordId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<GeneratedReport>> {
  const actor = resolveActingUserId(actingUserId);
  // Refetch by id (PS-13 P-07 minor): never trust a caller-held
  // copy of the register record — the stored row is the proof.
  const fetched = await getReportRecord(
    projectId,
    datasetId,
    recordId,
    dbInstance,
    actor,
  );
  if (!fetched.ok) return fetched;
  const record = fetched.value;
  let parameters: ReportParameters;
  try {
    parameters = normalizeReportParameters(record.parameters);
  } catch (caught) {
    if (caught instanceof ReportError) {
      return { ok: false, errors: [caught.message] };
    }
    throw caught;
  }
  const built = await buildFromSnapshot(
    projectId,
    datasetId,
    parameters,
    actor,
    dbInstance,
  );
  if (!built.ok) return built;
  if (built.value.contentHash !== record.contentHash) {
    return {
      ok: false,
      errors: [
        `report content changed since generation — stored hash ${record.contentHash.slice(0, 12)}…, current data hashes to ${built.value.contentHash.slice(0, 12)}…; generate a new report instead of reprinting this record`,
      ],
    };
  }
  return {
    ok: true,
    value: {
      record,
      model: built.value.model,
      currentDatasetVersion: built.value.datasetVersion,
      currentCrs: built.value.currentCrs,
      currentDatasetStatus: built.value.datasetStatus,
    },
  };
}

export const regenerateReport = withStorageErrors(
  "regenerateReport",
  regenerateReportImpl,
);

export { getReportRecord, listReportRecords } from "./report-records";
