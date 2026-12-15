/**
 * Review record converters — SURVEM-PS-14 P-03 (D-174, migration
 * 0007).
 *
 * The ReportRecord pattern (camelCase<->snake_case,
 * epoch-ms<->timestamptz, absent-optional<->NULL, closed enums
 * refused by name) PLUS the cross-field rules of §4 in both
 * directions: a decision names its submission, a submission
 * names none; a rejection carries a non-empty reason; QA
 * evidence exists exactly on approvals and its verdict is
 * never `fail`; self-approval exists only on approvals. A
 * poisoned cloud row is refused by name here and never reaches
 * the review panel; a poisoned local row is refused before it
 * can push. Migration 0007 carries matching CHECKs and a
 * trigger for the rules that need other rows (submission
 * linkage, separation of duties, QA existence).
 */
import { QA_VERDICTS, type QaVerdict } from "./qa-types";
import {
  REVIEW_COMMENT_MAX_LENGTH,
  REVIEW_TRANSITIONS,
  isSaneReviewTimestamp,
  reviewCommentLength,
  type ReviewRecord,
  type ReviewTransition,
} from "./review-types";
import {
  asCloudRow,
  epochToIso,
  isoToEpoch,
  reqBoolean,
  reqEnum,
  reqString,
  type CloudRow,
} from "./sync-convert-shared";
import { SyncError } from "./sync-types";

function fail(
  direction: "local" | "cloud",
  recordId: string | undefined,
  problem: string,
): never {
  throw new SyncError(
    direction === "local" ? "invalid-local-record" : "invalid-cloud-record",
    `reviewRecords record${recordId !== undefined ? ` ${recordId}` : ""} cannot sync: ${problem}`,
    {
      entity: "reviewRecords",
      ...(recordId !== undefined ? { recordId } : {}),
    },
  );
}

interface ReviewFields {
  transition: ReviewTransition;
  submissionId: string | null;
  comment: string | null;
  qaRunId: string | null;
  qaVerdict: QaVerdict | null;
  selfApproval: boolean;
}

/** Cross-field §4 rules, identical in both directions. */
function validatedFields(
  direction: "local" | "cloud",
  id: string,
  fields: ReviewFields,
): ReviewFields {
  const { transition } = fields;
  if ((transition === "submitted") !== (fields.submissionId === null)) {
    fail(
      direction,
      id,
      "a submission names no submission and a decision always names the submission it decides",
    );
  }
  if (
    fields.comment !== null &&
    (fields.comment !== fields.comment.trim() ||
      fields.comment.length === 0 ||
      reviewCommentLength(fields.comment) > REVIEW_COMMENT_MAX_LENGTH)
  ) {
    // Canonical form only (P-07 minor parity): the app stores
    // JS-trimmed comments and counts code points; migration
    // 0007's CHECK mirrors both (explicit JS whitespace set in
    // btrim, char_length = code points), so a row legal on one
    // side is legal on the other — no poison pull.
    fail(
      direction,
      id,
      `comment must be in trimmed canonical form, non-empty, and at most ${REVIEW_COMMENT_MAX_LENGTH} characters`,
    );
  }
  if (transition === "rejected" && fields.comment === null) {
    fail(direction, id, "a rejection always carries its reason");
  }
  const hasQa = fields.qaRunId !== null || fields.qaVerdict !== null;
  if ((transition === "approved") !== hasQa) {
    fail(
      direction,
      id,
      "QA evidence exists exactly on approvals (qaRunId and qaVerdict together)",
    );
  }
  if (
    transition === "approved" &&
    (fields.qaRunId === null || fields.qaVerdict === null)
  ) {
    fail(direction, id, "an approval names its QA run and verdict");
  }
  if (fields.qaVerdict === "fail") {
    fail(direction, id, "a fail QA verdict can never approve");
  }
  if (fields.selfApproval && transition !== "approved") {
    fail(direction, id, "self-approval exists only on approvals");
  }
  return fields;
}

function nullableString(
  direction: "local" | "cloud",
  id: string,
  field: string,
  value: unknown,
): string | null {
  if (value === null || value === undefined) return null;
  return reqString(direction, "reviewRecords", id, field, value);
}

function saneTimestamp(
  direction: "local" | "cloud",
  id: string,
  epochMs: number,
): number {
  if (!isSaneReviewTimestamp(epochMs, Date.now())) {
    fail(
      direction,
      id,
      "createdAt is outside the declared timestamp sanity bounds (before 2020, or future beyond the 48h clock-skew allowance) — refused by name, never derived from (P-07 B1)",
    );
  }
  return epochMs;
}

function reqActor(
  direction: "local" | "cloud",
  id: string,
  value: unknown,
): string {
  const actor = reqString(direction, "reviewRecords", id, "createdBy", value);
  if (/[\s\u0000-\u001f\u007f]/.test(actor)) {
    fail(direction, id, "createdBy carries whitespace/control characters");
  }
  return actor;
}

function reqVersion(
  direction: "local" | "cloud",
  id: string,
  value: unknown,
): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1
  ) {
    fail(direction, id, "datasetVersion must be an integer >= 1");
  }
  return value as number;
}

export function reviewRecordToCloud(record: ReviewRecord): CloudRow {
  const id = reqString("local", "reviewRecords", undefined, "id", record.id);
  const transition = reqEnum(
    "local", "reviewRecords", id, "transition",
    record.transition, REVIEW_TRANSITIONS,
  );
  const fields = validatedFields("local", id, {
    transition,
    submissionId: nullableString("local", id, "submissionId", record.submissionId),
    comment: nullableString("local", id, "comment", record.comment),
    qaRunId: nullableString("local", id, "qaRunId", record.qaRunId),
    qaVerdict:
      record.qaVerdict === null || record.qaVerdict === undefined
        ? null
        : reqEnum(
            "local", "reviewRecords", id, "qaVerdict",
            record.qaVerdict, QA_VERDICTS,
          ),
    selfApproval: reqBoolean(
      "local", "reviewRecords", id, "selfApproval", record.selfApproval,
    ),
  });
  return {
    id,
    dataset_id: reqString("local", "reviewRecords", id, "datasetId", record.datasetId),
    dataset_version: reqVersion("local", id, record.datasetVersion),
    transition: fields.transition,
    submission_id: fields.submissionId,
    comment: fields.comment,
    qa_run_id: fields.qaRunId,
    qa_verdict: fields.qaVerdict,
    self_approval: fields.selfApproval,
    created_by: reqActor("local", id, record.createdBy),
    created_at: epochToIso(
      "reviewRecords", id, "createdAt",
      saneTimestamp("local", id, record.createdAt),
    ),
  };
}

export function reviewRecordFromCloud(value: unknown): ReviewRecord {
  const row = asCloudRow("reviewRecords", value);
  const id = reqString("cloud", "reviewRecords", undefined, "id", row.id);
  const transition = reqEnum(
    "cloud", "reviewRecords", id, "transition",
    row.transition, REVIEW_TRANSITIONS,
  );
  const fields = validatedFields("cloud", id, {
    transition,
    submissionId: nullableString("cloud", id, "submission_id", row.submission_id),
    comment: nullableString("cloud", id, "comment", row.comment),
    qaRunId: nullableString("cloud", id, "qa_run_id", row.qa_run_id),
    qaVerdict:
      row.qa_verdict === null || row.qa_verdict === undefined
        ? null
        : reqEnum(
            "cloud", "reviewRecords", id, "qa_verdict",
            row.qa_verdict, QA_VERDICTS,
          ),
    selfApproval: reqBoolean(
      "cloud", "reviewRecords", id, "self_approval", row.self_approval,
    ),
  });
  return {
    id,
    datasetId: reqString("cloud", "reviewRecords", id, "dataset_id", row.dataset_id),
    datasetVersion: reqVersion("cloud", id, row.dataset_version),
    transition: fields.transition,
    submissionId: fields.submissionId,
    comment: fields.comment,
    qaRunId: fields.qaRunId,
    qaVerdict: fields.qaVerdict,
    selfApproval: fields.selfApproval,
    createdBy: reqActor("cloud", id, row.created_by),
    createdAt: saneTimestamp(
      "cloud", id,
      isoToEpoch("reviewRecords", id, "created_at", row.created_at),
    ),
  };
}
