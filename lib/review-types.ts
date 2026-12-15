/**
 * Review/approval types — SURVEM-PS-14 P-02 (§4, decisions
 * D-165–D-178 approved 2026-12-15).
 *
 * Pure types only: no Dexie, no data layer, no store. The pure
 * state derivation + transition guards live in
 * `lib/review-state.ts`; the stored record `ReviewRecord` (§4)
 * is defined here for the application layer (P-03) to fill in;
 * the Dexie table itself lands in P-03 (schema v12).
 *
 * Conventions: one record per transition (D-165) — a submission,
 * an approval, and a rejection are each their own immutable
 * record; resubmission after rejection is a NEW `submitted`
 * record, never an edit of the old one. There is no `reviewed`
 * state and no stored status field on the dataset: current
 * state is DERIVED from the decision records (§4, §10.4), so
 * there is no second, tamperable copy of the truth.
 */
import type { QaVerdict } from "./qa-types";

// ---------------------------------------------------------------------------
// Transitions / derived status — D-165, closed enums
// ---------------------------------------------------------------------------

/**
 * Stored transitions (D-165): `draft` is the absence of records,
 * never a stored transition. Extension is by spec revision only
 * (D-02 pattern).
 */
export const REVIEW_TRANSITIONS = [
  "submitted",
  "approved",
  "rejected",
] as const;
export type ReviewTransition = (typeof REVIEW_TRANSITIONS)[number];

/** Derived workflow status: draft → submitted → approved/rejected. */
export const REVIEW_STATUSES = [
  "draft",
  "submitted",
  "approved",
  "rejected",
] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** Declared comment/reason bound (§5): outside = named refusal.
 *  Counted in Unicode code points, matching Postgres
 *  `char_length` exactly (P-07 B1/minor parity: JS `.length`
 *  counts UTF-16 units, so an astral character counted 2 in JS
 *  and 1 in Postgres — a comment legal cloud-side could be
 *  refused on pull and poison the dataset). */
export const REVIEW_COMMENT_MAX_LENGTH = 2000;

/** Code-point length (Postgres `char_length` parity). */
export function reviewCommentLength(comment: string): number {
  return [...comment].length;
}

/**
 * Timestamp sanity bounds (P-07 B1): a decision record stamped
 * before the floor or further into the future than the declared
 * clock-skew allowance is poison (forged or a broken device
 * clock), never evidence. The converter refuses it by name in
 * both directions, derivation ignores it with a declared
 * warning, and migration 0007 enforces the same bounds at
 * insert. Floor: 2020-01-01T00:00:00Z — before SURVEM existed,
 * so no legitimate record can predate it. Skew: 48 hours —
 * generous for a mis-set device clock, useless to a forger
 * trying to brick the workflow with a year-2999 approval.
 */
export const REVIEW_TIMESTAMP_FLOOR_MS = Date.UTC(2020, 0, 1);
export const REVIEW_TIMESTAMP_SKEW_MS = 48 * 60 * 60 * 1000;

/** True when an epoch-ms stamp is inside the declared bounds. */
export function isSaneReviewTimestamp(
  epochMs: number,
  nowMs: number,
): boolean {
  return (
    Number.isFinite(epochMs) &&
    epochMs >= REVIEW_TIMESTAMP_FLOOR_MS &&
    epochMs <= nowMs + REVIEW_TIMESTAMP_SKEW_MS
  );
}

// ---------------------------------------------------------------------------
// Stored record — §4 (Dexie table `reviewRecords`, P-03)
// ---------------------------------------------------------------------------

/**
 * A stored decision record (§4, D-174): proof that this actor
 * made this transition on this dataset version at this time.
 * The record never edits and never deletes (immutability is
 * enforced locally by the absence of any update/delete path and
 * cloud-side by migration 0007 having no update/delete policy);
 * creating it does not bump the dataset version (D-73 pattern —
 * a decision about the data is not a change to the data).
 *
 * Field rules (enforced by the pure guards, the sync converter,
 * and 0007 CHECKs/triggers alike):
 * - `submissionId` names the `submitted` record a decision
 *   decides; null exactly for `submitted` records.
 * - `comment` is the optional transition comment (D-172); for
 *   `rejected` it IS the mandatory rejection reason, non-empty.
 * - `qaRunId`/`qaVerdict` carry the QA gate evidence (D-169):
 *   set exactly for `approved`, naming the latest stored QA run
 *   on the same dataset version and its verdict (`fail` can
 *   never appear — it blocks approval).
 * - `selfApproval` is true exactly for the declared sole-approver
 *   exception (D-167): the submitter approved their own
 *   submission because no other member could. It is recorded,
 *   never silent.
 * - `createdBy` is the acting user (the decision's actor,
 *   D-173); the name follows the ReportRecord/ExportRecord
 *   convention so the sync creator gate and the cloud
 *   `created_by = auth.uid()` policy apply unchanged.
 */
export interface ReviewRecord {
  id: string;
  datasetId: string;
  /** Dataset version the transition was made on (D-168). */
  datasetVersion: number;
  transition: ReviewTransition;
  submissionId: string | null;
  comment: string | null;
  qaRunId: string | null;
  qaVerdict: QaVerdict | null;
  selfApproval: boolean;
  createdBy: string;
  /** Epoch ms of the transition. No `updatedAt` — never edited. */
  createdAt: number;
}

// ---------------------------------------------------------------------------
// Derived state — §4 (pure derivation, D-170/D-178)
// ---------------------------------------------------------------------------

/**
 * The approval state of one dataset, derived from its decision
 * records against the dataset's CURRENT version. `current` is
 * the D-170 currency judgement: a latest record on an older
 * version means the approval (or submission) is declared "on a
 * previous version" — history stays, currency does not.
 */
export interface ReviewState {
  status: ReviewStatus;
  /** Current dataset version the state was judged against. */
  datasetVersion: number;
  /** Version of the latest record; null in draft (no records). */
  recordVersion: number | null;
  /** True when the latest record is on the current version
   *  (or there are no records). False = previous-version state. */
  current: boolean;
  latest: ReviewRecord | null;
  /** The undecided submission the chain fold left pending
   *  (P-07 M1: exactly one, the earliest undecided); null when
   *  none. May be on a previous version (stale — a new
   *  submission on a newer version supersedes it, D-168). */
  pendingSubmission: ReviewRecord | null;
  /** The latest valid approval in the chain, whatever the
   *  current status: after a resubmission or a rejection the
   *  previous-version approval stays declared (D-170, P-07 M2)
   *  instead of vanishing from the mark. Null when no valid
   *  approval exists. */
  approval: ReviewRecord | null;
  /** D-170: a valid approval exists AND covers the current
   *  version AND no newer submission is pending. The only state
   *  in which exports/reports carry no unapproved mark (D-171). */
  approvalCurrent: boolean;
  /** Records the chain fold refused to derive from (P-07
   *  B1/M1): orphan decisions, parallel submissions/decisions,
   *  insane timestamps, separation-of-duties violations. They
   *  stay stored and readable in history; they never move the
   *  state, and each is named here with its reason — ignored
   *  with warning, never silently, never bricking. */
  invalidRecords: { id: string; reason: string }[];
}

// ---------------------------------------------------------------------------
// Named refusals (§3.3 FR-01: an undefined transition is a named refusal)
// ---------------------------------------------------------------------------

export const REVIEW_ERROR_CODES = [
  "review-archived",
  "review-already-submitted",
  "review-already-approved",
  "review-no-submission",
  "review-stale-version",
  "review-self-approval",
  "review-qa-missing",
  "review-qa-failed",
  "review-reason-required",
  "review-comment-too-long",
] as const;
export type ReviewErrorCode = (typeof REVIEW_ERROR_CODES)[number];

/** A named guard refusal: stable code + display message. */
export interface ReviewRefusal {
  code: ReviewErrorCode;
  message: string;
}

// ---------------------------------------------------------------------------
// Approval mark — D-171/D-173 (export header + record, report header)
// ---------------------------------------------------------------------------

/**
 * The approval context an export/report carries (D-171): either
 * the current-version approval proof (actor/time/version/QA
 * verdict, D-173) or the declared unapproved state — including
 * whether an approval exists on a PREVIOUS version (D-170), so
 * the mark never implies no approval ever happened. Recorded
 * on the export record's parameters and inside the report
 * content model, so the proof travels with the deliverable.
 */
export interface ApprovalMark {
  status: "approved" | "unapproved";
  /** Approval record id; null when unapproved. */
  recordId: string | null;
  approvedBy: string | null;
  /** Epoch ms of approval; null when unapproved. */
  approvedAt: number | null;
  /** Version the approval covers; null when unapproved. */
  datasetVersion: number | null;
  qaVerdict: QaVerdict | null;
  selfApproval: boolean;
  /** An approval exists on an older version (D-170). */
  previousVersionApproval: boolean;
  /** That older version; null when none. */
  previousVersion: number | null;
}
