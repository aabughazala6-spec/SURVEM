/**
 * Review panel — SURVEM-PS-14 P-04 (D-165–D-177).
 *
 * Lives in the dataset workspace after the Report panel:
 * derived state (draft/submitted/approved/rejected, previous-
 * version declaration D-170), QA gate evidence (D-169),
 * submit/approve/reject with comment/reason (D-172), declared
 * self-approval note (D-167), and the decision history.
 * Role gating is display-only; the data layer is the guard
 * (D-166). No freeze prop: an archived dataset shows its
 * history marked and refuses new transitions (D-176).
 */

"use client";

import { useEffect, useState } from "react";
import { formatDateTime } from "../lib/i18n";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { canDecideReview } from "../lib/review-store";
import { useSurvemStore } from "../lib/store";
import { Bidi, Ltr } from "./Iso";

const inputClass =
  "mt-1 block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm text-neutral-100 disabled:opacity-50";
const buttonClass =
  "rounded bg-neutral-100 px-3 py-1 text-sm font-semibold text-neutral-900 disabled:opacity-50";

export default function ReviewPanel() {
  const { t, locale } = useT();
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const context = useSurvemStore((s) => s.reviewContext);
  const contextLoaded = useSurvemStore((s) => s.reviewContextLoaded);
  const records = useSurvemStore((s) => s.reviewRecords);
  const recordsLoaded = useSurvemStore((s) => s.reviewRecordsLoaded);
  const recordsHasMore = useSurvemStore((s) => s.reviewRecordsHasMore);
  const recordsError = useSurvemStore((s) => s.reviewRecordsError);
  const working = useSurvemStore((s) => s.reviewWorking);
  const error = useSurvemStore((s) => s.reviewError);
  const role = useSurvemStore((s) => s.reviewRole);
  const roleLoaded = useSurvemStore((s) => s.reviewRoleLoaded);
  const loadReview = useSurvemStore((s) => s.loadReview);
  const loadMore = useSurvemStore((s) => s.loadMoreReviewRecords);
  const submit = useSurvemStore((s) => s.submitReviewAction);
  const approve = useSurvemStore((s) => s.approveReviewAction);
  const reject = useSurvemStore((s) => s.rejectReviewAction);
  const [comment, setComment] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (activeProjectId === null || activeDatasetId === null) return;
    void loadReview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId, activeDatasetId, actingUserId]);

  const canDecide = canDecideReview(role);
  const state = context?.state ?? null;
  const pending = state?.pendingSubmission ?? null;
  const canSubmit =
    canDecide &&
    context !== null &&
    !context.archived &&
    state !== null &&
    !(state.status === "submitted" && state.current) &&
    !state.approvalCurrent;
  const canJudge =
    canDecide &&
    context !== null &&
    !context.archived &&
    pending !== null &&
    state !== null &&
    pending.datasetVersion === state.datasetVersion;
  const selfApprovalCase =
    canJudge &&
    pending !== null &&
    pending.createdBy === actingUserId &&
    context !== null &&
    context.soleApprover;
  // P-07 minor: the approve button only appears when approval
  // could actually succeed — not for a submitter barred by
  // separation of duties, and not while the QA gate blocks.
  const selfApprovalBlocked =
    canJudge &&
    pending !== null &&
    pending.createdBy === actingUserId &&
    context !== null &&
    !context.soleApprover;
  const qaGateBlocks =
    context === null ||
    context.latestQa === null ||
    context.latestQa.verdict === "fail";
  const canApprove = canJudge && !selfApprovalBlocked && !qaGateBlocks;

  return (
    <section
      aria-label={t("review.title")}
      className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
    >
      <h2 className="text-base font-semibold text-neutral-100">
        {t("review.title")}
      </h2>
      {!roleLoaded || !contextLoaded ? (
        <p className="mt-2 text-sm text-neutral-400">{t("review.loading")}</p>
      ) : (
        <>
          {!canDecide && (
            <p className="mt-2 text-sm text-neutral-400">
              {t("review.fieldNote")}
            </p>
          )}
          {state !== null && (
            <div className="mt-3 text-sm text-neutral-200">
              <p className="font-semibold">
                {t("review.stateSummary", {
                  status: t(`review.status.${state.status}`),
                  version: state.datasetVersion,
                })}
              </p>
              {!state.current && state.recordVersion !== null && (
                <p className="mt-1 text-amber-300">
                  {t("review.previousVersion", {
                    recordVersion: state.recordVersion,
                    version: state.datasetVersion,
                  })}
                </p>
              )}
              {state.approval !== null && (
                <p className="mt-1">
                  {t("review.approvedSummary", {
                    by: state.approval.createdBy,
                    when: formatDateTime(locale, state.approval.createdAt),
                    version: state.approval.datasetVersion,
                    verdict:
                      state.approval.qaVerdict === null
                        ? ""
                        : t(`qa.verdict.${state.approval.qaVerdict}`),
                  })}
                  {state.approval.selfApproval &&
                    ` • ${t("review.selfApprovalMark")}`}
                  {state.approval.qaVerdict === "pass-with-warnings" &&
                    ` • ${t("review.passWithWarningsMark")}`}
                </p>
              )}
              {pending !== null && (
                <p className="mt-1">
                  {t("review.submittedSummary", {
                    by: pending.createdBy,
                    when: formatDateTime(locale, pending.createdAt),
                    version: pending.datasetVersion,
                  })}
                  {pending.comment !== null &&
                    ` • ${t("review.comment", { comment: pending.comment })}`}
                </p>
              )}
              {state.status === "rejected" && state.latest !== null && (
                <p className="mt-1">
                  {t("review.rejectedSummary", {
                    by: state.latest.createdBy,
                    when: formatDateTime(locale, state.latest.createdAt),
                    version: state.latest.datasetVersion,
                  })}
                  {state.latest.comment !== null &&
                    ` • ${t("review.reason", { reason: state.latest.comment })}`}
                </p>
              )}
              {context !== null &&
                (context.latestQa === null ? (
                  <p className="mt-1 text-amber-300">
                    {t("review.qaGateNone")}
                  </p>
                ) : context.latestQa.verdict === "fail" ? (
                  <p className="mt-1 text-red-300">
                    {t("review.qaGateFail")}
                  </p>
                ) : (
                  <p className="mt-1 text-neutral-400">
                    {t("review.qaGate", {
                      verdict: t(`qa.verdict.${context.latestQa.verdict}`),
                    })}
                  </p>
                ))}
              {state.approval !== null && !state.approvalCurrent && (
                <p className="mt-1 text-amber-300">
                  {t("review.previousApprovalNote", {
                    version: state.approval.datasetVersion,
                  })}
                </p>
              )}
              {state.invalidRecords.length > 0 && (
                <p className="mt-1 text-amber-300">
                  {t("review.invalidRecordsNote", {
                    count: state.invalidRecords.length,
                  })}
                </p>
              )}
              {context?.archived === true && (
                <p className="mt-1 text-amber-300">
                  {t("review.archivedNote")}
                </p>
              )}
            </div>
          )}

          {canDecide && context?.archived !== true && (
            <div className="mt-4">
              <label className="block text-sm text-neutral-300">
                {t("review.commentLabel")}
                <input
                  className={inputClass}
                  value={comment}
                  onChange={(event) => setComment(event.target.value)}
                  disabled={working}
                />
              </label>
              {selfApprovalCase && (
                <p className="mt-2 text-sm text-amber-300">
                  {t("review.selfApprovalNote")}
                </p>
              )}
              {selfApprovalBlocked && (
                <p className="mt-2 text-sm text-amber-300">
                  {t("review.selfApprovalBlockedNote")}
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {canSubmit && (
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={working}
                    onClick={() => {
                      void submit(comment).then((ok) => {
                        if (ok) setComment("");
                      });
                    }}
                  >
                    {t("review.submit")}
                  </button>
                )}
                {canApprove && (
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={working}
                    onClick={() => {
                      void approve(comment).then((ok) => {
                        if (ok) setComment("");
                      });
                    }}
                  >
                    {t("review.approve")}
                  </button>
                )}
              </div>
              {canJudge && (
                <div className="mt-3">
                  <label className="block text-sm text-neutral-300">
                    {t("review.reasonLabel")}
                    <input
                      className={inputClass}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      disabled={working}
                    />
                  </label>
                  <button
                    type="button"
                    className={`${buttonClass} mt-2`}
                    disabled={working || reason.trim() === ""}
                    onClick={() => {
                      void reject(reason).then((ok) => {
                        if (ok) setReason("");
                      });
                    }}
                  >
                    {t("review.reject")}
                  </button>
                </div>
              )}
              {working && (
                <p className="mt-2 text-sm text-neutral-400">
                  {t("review.working")}
                </p>
              )}
            </div>
          )}

          {error !== null && (
            <p className="mt-3 text-sm text-red-300" role="alert">
              <Bidi>{localizeMessage(t, error)}</Bidi>
            </p>
          )}

          <h3 className="mt-5 text-sm font-semibold text-neutral-100">
            {t("review.historyTitle")}
          </h3>
          {!recordsLoaded ? (
            <p className="mt-2 text-sm text-neutral-400">
              {t("review.historyLoading")}
            </p>
          ) : recordsError !== null ? (
            <p className="mt-2 text-sm text-red-300">
              {t("review.historyError", {
                error: localizeMessage(t, recordsError),
              })}
            </p>
          ) : records.length === 0 ? (
            <p className="mt-2 text-sm text-neutral-400">
              {t("review.historyEmpty")}
            </p>
          ) : (
            <ul className="mt-2 space-y-2 text-sm text-neutral-200">
              {records.map((record) => (
                <li
                  key={record.id}
                  className="rounded border border-neutral-800 px-3 py-2"
                >
                  <Ltr>
                    {t("review.recordSummary", {
                      transition: t(
                        `review.transition.${record.transition}`,
                      ),
                      version: record.datasetVersion,
                      by: record.createdBy,
                      when: formatDateTime(locale, record.createdAt),
                    })}
                  </Ltr>
                  {record.qaVerdict !== null && (
                    <span>
                      {" • "}
                      {t("review.recordQa", {
                        verdict: t(`qa.verdict.${record.qaVerdict}`),
                      })}
                    </span>
                  )}
                  {record.selfApproval && (
                    <span>{` • ${t("review.selfApprovalMark")}`}</span>
                  )}
                  {record.comment !== null && (
                    <p className="mt-1 text-neutral-400">
                      <Bidi>{record.comment}</Bidi>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
          {recordsHasMore && (
            <button
              type="button"
              className={`${buttonClass} mt-3`}
              onClick={() => void loadMore()}
            >
              {t("review.loadMore")}
            </button>
          )}
        </>
      )}
    </section>
  );
}
