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
 * Permission rows are REUSED in P-03 (the PS-05/PS-06 P-03
 * pattern): `createPoint` (admin/engineer) gates preview +
 * generate and `viewPoint` (all members) gates the record
 * reads, matching D-72's role sets exactly. The named rows
 * (`exportDataset` / `viewExport`, §6.5) land in P-05;
 * `lib/permissions.ts` is untouched here.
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
  type ExportParameters,
  type ExportRecord,
  type ExportSnapshot,
} from "./export-types";
import { sha256Hex } from "./import-parse";
import { resolveActingUserId } from "./permissions";
import { QA_CHECK_IDS, type QaIssue, type QaSeverity } from "./qa-types";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import { normalizeStationCode } from "./traverse";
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
  /** Dataset version at snapshot time (§4.1). */
  datasetVersion: number;
  /** Dataset CRS id at snapshot time; null when undeclared. */
  crs: string | null;
  /** Units the file would declare (§4.1): degrees only for KML. */
  units: "metres" | "degrees";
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
  /** File content as text (the writers' output, pre-encoding). */
  content: string;
  /** The UTF-8 bytes of `content` — hand these to the download. */
  bytes: Uint8Array;
}

// ---------------------------------------------------------------------------

// Deterministic file name (D-76)
// ---------------------------------------------------------------------------

/**
 * Dataset-name slug for the file name (D-76): Arabic letters are
 * preserved; path/control characters and whitespace runs become
 * single hyphens, edge hyphens are trimmed, and a name with
 * nothing left falls back to "dataset" — the name is always
 * usable and deterministic (no timestamp).
 */
export function exportDatasetSlug(datasetName: string): string {
  const slug = datasetName
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > 0 ? slug : "dataset";
}

/** `<dataset-slug>-<kind>-v<datasetVersion>.<ext>` (D-76). */
export function exportFileName(
  datasetName: string,
  parameters: ExportParameters,
  datasetVersion: number,
): string {
  return `${exportDatasetSlug(datasetName)}-${parameters.kind}-v${datasetVersion}.${parameters.format}`;
}

// ---------------------------------------------------------------------------

// Consistent snapshot read (§6.3, PS-06 P-07 M5 pattern)
// ---------------------------------------------------------------------------

const SEVERITY_RANK: Record<QaSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
};

/** Identity key of an issue's first affected record, for ordering. */
function affectedKey(issue: QaIssue): string {
  const first = issue.affected[0];
  if (first === undefined) return "";
  const identity =
    first.code !== undefined
      ? normalizeStationCode(first.code)
      : (first.id ?? "");
  return `${first.kind}:${identity}:${first.id ?? ""}`;
}

/**
 * Stored QA issues in the evaluation's deterministic order
 * (§5.5): check catalogue order, severity, affected identity,
 * measured content as total-order tiebreak. The P-02 snapshot
 * contract requires issues in stored order within each run;
 * stored rows share one `createdAt` and random ids, so the order
 * is reproduced by sorting — the same comparator
 * `lib/qa-issues.ts` uses for its reads (private there, and
 * P-03 touches no existing file, so it is mirrored here; the
 * two must move together).
 */
function orderIssues(issues: QaIssue[]): QaIssue[] {
  return [...issues].sort((a, b) => {
    const byCheck =
      QA_CHECK_IDS.indexOf(a.checkId) - QA_CHECK_IDS.indexOf(b.checkId);
    if (byCheck !== 0) return byCheck;
    const bySeverity = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (bySeverity !== 0) return bySeverity;
    const keyA = affectedKey(a);
    const keyB = affectedKey(b);
    if (keyA !== keyB) return keyA < keyB ? -1 : 1;
    const measuredA = JSON.stringify(a.measured);
    const measuredB = JSON.stringify(b.measured);
    return measuredA < measuredB ? -1 : measuredA > measuredB ? 1 : 0;
  });
}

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
      // Preview + generate: admin/engineer (D-72; reused
      // `createPoint` row until P-05 names `exportDataset`).
      // Archived datasets stay exportable (D-71) — no freeze
      // gate here, by design.
      const scope = await requireDatasetRole(
        projectId,
        datasetId,
        actor,
        "createPoint",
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
          snapshot.traverseRuns = await dbInstance.traverses
            .where("datasetId")
            .equals(datasetId)
            .toArray();
          break;
        case "qa-runs":
          snapshot.qaRuns = await dbInstance.qaRuns
            .where("datasetId")
            .equals(datasetId)
            .toArray();
          break;
        case "qa-issues": {
          const [qaRuns, qaIssues] = await Promise.all([
            dbInstance.qaRuns.where("datasetId").equals(datasetId).toArray(),
            dbInstance.qaIssues.where("datasetId").equals(datasetId).toArray(),
          ]);
          snapshot.qaRuns = qaRuns;
          snapshot.qaIssues = orderIssues(qaIssues);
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
  parameters: ExportParameters,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ExportPreview>> {
  const actor = resolveActingUserId(actingUserId);
  const read = await readExportSnapshot(
    projectId,
    datasetId,
    parameters,
    actor,
    dbInstance,
  );
  if (!read.ok) return read;
  const { dataset, snapshot } = read.value;
  return {
    ok: true,
    value: {
      parameters,
      datasetVersion: dataset.version,
      crs: dataset.crs?.id ?? null,
      units: parameters.format === "kml" ? "degrees" : "metres",
      fileName: exportFileName(dataset.name, parameters, dataset.version),
      assessment: assessExport(snapshot, parameters),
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
  parameters: ExportParameters,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<GeneratedExport>> {
  const actor = resolveActingUserId(actingUserId);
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
  const bytes = new TextEncoder().encode(serialized.content);
  const fileHash = await sha256Hex(
    bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer,
  );
  const record: ExportRecord = {
    id: crypto.randomUUID(),
    datasetId,
    format: parameters.format,
    kind: parameters.kind,
    parameters,
    datasetVersion: dataset.version,
    crs: dataset.crs?.id ?? null,
    fileName: exportFileName(dataset.name, parameters, dataset.version),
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
        "createPoint",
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
    value: { record, content: serialized.content, bytes },
  };
}

export const generateExport = withStorageErrors(
  "generateExport",
  generateExportImpl,
);

export { getExportRecord, listExportRecords } from "./export-records";
