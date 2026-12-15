/**
 * Deterministic next-step suggestions — SURVEM-PS-21
 * (D-293/D-294/D-306). Pure function over a declared workflow
 * snapshot the caller assembles from records it may read.
 * Suggestions only: nothing here executes, approves, or writes.
 * Archived datasets get a read-only note and NO edit-implying
 * suggestions (D-306). Task titles are untrusted free-text
 * (D-303): sanitized in prose, cited as data, never able to
 * create or reorder a suggestion.
 */
import type { QaVerdict } from "./qa-types";
import type { ReviewStatus } from "./review-types";
import type { TaskStatus } from "./task-types";
import type { DatasetStatus } from "./types";
import {
  aiEnvelope,
  sanitizeAiFreeText,
  type AiCitation,
  type AiDraftOutput,
  type AiLanguage,
} from "./ai-types";

/** Declared workflow snapshot — the ONLY input. Counts/versions
 * are copied from records by the caller; this layer derives
 * ordering and wording, never engineering values. */
export interface AiWorkflowSnapshot {
  datasetId: string;
  datasetStatus: DatasetStatus;
  datasetVersion: number;
  /** Latest stored QA run for the dataset; null = none. */
  latestQa: {
    runId: string;
    datasetVersion: number;
    verdict: QaVerdict;
    openErrorCount: number;
    openWarningCount: number;
  } | null;
  reviewStatus: ReviewStatus;
  /** Version the current approval covers; null = not approved. */
  approvedVersion: number | null;
  tasks: readonly {
    id: string;
    title: string;
    status: TaskStatus;
    /** Epoch ms the task became ready, when known. */
    readySinceMs?: number | null;
  }[];
  /** A report exists generated from the current dataset version. */
  hasReportForCurrentVersion: boolean;
  /** Caller-supplied clock (pure: no Date.now inside). */
  nowMs: number;
}

export const AI_SUGGESTION_CODES = [
  "archived-read-only",
  "run-qa-missing",
  "run-qa-stale",
  "fix-qa-errors",
  "review-rejected-resubmit",
  "await-review-decision",
  "approval-version-moved",
  "handoff-ready-tasks",
  "submit-for-review",
  "generate-report",
  "all-clear",
] as const;
export type AiSuggestionCode = (typeof AI_SUGGESTION_CODES)[number];

export interface AiSuggestion {
  code: AiSuggestionCode;
  /** Lower = sooner. Deterministic total order with code tiebreak. */
  priority: number;
  text: string;
  citations: AiCitation[];
}

export interface AiNextSteps extends AiDraftOutput {
  ok: true;
  datasetId: string;
  suggestions: AiSuggestion[];
}

const DAY_MS = 86_400_000;

export function suggestNextSteps(
  snapshot: AiWorkflowSnapshot,
  language: AiLanguage,
): AiNextSteps {
  const ar = language === "ar";
  const suggestions: AiSuggestion[] = [];
  const dsCite = (field: string, value: AiCitation["value"]): AiCitation => ({
    recordKind: "dataset",
    recordId: snapshot.datasetId,
    field,
    value,
  });
  const push = (
    code: AiSuggestionCode,
    priority: number,
    text: string,
    citations: AiCitation[],
  ): void => {
    suggestions.push({ code, priority, text, citations });
  };

  if (snapshot.datasetStatus === "archived") {
    push(
      "archived-read-only",
      1,
      ar
        ? "المجموعة مؤرشفة: الشرح والتلخيص قراءةً فقط، ولا خطوات تحرير مقترحة."
        : "Dataset is archived: explanation/summary are read-only, and no editing steps are suggested.",
      [dsCite("status", snapshot.datasetStatus), dsCite("version", snapshot.datasetVersion)],
    );
    return finish(snapshot, language, suggestions);
  }

  const qa = snapshot.latestQa;
  const qaCurrent = qa !== null && qa.datasetVersion === snapshot.datasetVersion;
  if (qa === null) {
    push(
      "run-qa-missing",
      10,
      ar
        ? "لا تشغيل QA محفوظ على هذه المجموعة — الاعتماد سيُرفض بلا دليل QA. شغّل QA أولًا."
        : "No stored QA run on this dataset — approval will be refused without QA evidence. Run QA first.",
      [dsCite("version", snapshot.datasetVersion)],
    );
  } else if (!qaCurrent) {
    push(
      "run-qa-stale",
      10,
      ar
        ? `أحدث QA على نسخة ${qa.datasetVersion} والمجموعة الآن نسخة ${snapshot.datasetVersion} — أعد تشغيل QA على النسخة الحالية.`
        : `Latest QA is on version ${qa.datasetVersion} and the dataset is now version ${snapshot.datasetVersion} — re-run QA on the current version.`,
      [
        { recordKind: "qaRun", recordId: qa.runId, field: "datasetVersion", value: qa.datasetVersion },
        dsCite("version", snapshot.datasetVersion),
      ],
    );
  } else if (qa.verdict === "fail" || qa.openErrorCount > 0) {
    push(
      "fix-qa-errors",
      20,
      ar
        ? `حكم QA المحفوظ ${qa.verdict} مع ${qa.openErrorCount} خطأ مفتوح — عالج الأخطاء أو وثّقها قبل أي اعتماد.`
        : `Stored QA verdict is ${qa.verdict} with ${qa.openErrorCount} open errors — fix or document them before any approval.`,
      [
        { recordKind: "qaRun", recordId: qa.runId, field: "verdict", value: qa.verdict },
        { recordKind: "qaRun", recordId: qa.runId, field: "openErrorCount", value: qa.openErrorCount },
      ],
    );
  }

  if (snapshot.reviewStatus === "rejected") {
    push(
      "review-rejected-resubmit",
      30,
      ar
        ? "آخر قرار مراجعة: مرفوض — عالج سبب الرفض ثم أعد التقديم كسجل جديد."
        : "Latest review decision: rejected — address the rejection reason, then resubmit as a new record.",
      [dsCite("reviewStatus", snapshot.reviewStatus)],
    );
  } else if (snapshot.reviewStatus === "submitted") {
    push(
      "await-review-decision",
      30,
      ar
        ? "المجموعة مقدّمة وبانتظار قرار مراجعة — لا تعديل يغيّر النسخة المقدّمة دون إعادة تقديم."
        : "Dataset is submitted awaiting a review decision — avoid edits that move the submitted version without resubmitting.",
      [dsCite("reviewStatus", snapshot.reviewStatus), dsCite("version", snapshot.datasetVersion)],
    );
  }

  if (
    snapshot.approvedVersion !== null &&
    snapshot.approvedVersion !== snapshot.datasetVersion
  ) {
    push(
      "approval-version-moved",
      25,
      ar
        ? `الاعتماد يغطي نسخة ${snapshot.approvedVersion} والمجموعة الآن نسخة ${snapshot.datasetVersion} — الاعتماد لا يغطي التغييرات اللاحقة.`
        : `Approval covers version ${snapshot.approvedVersion} and the dataset is now version ${snapshot.datasetVersion} — approval does not cover later changes.`,
      [dsCite("approvedVersion", snapshot.approvedVersion), dsCite("version", snapshot.datasetVersion)],
    );
  }

  const ready = snapshot.tasks.filter((t) => t.status === "ready");
  if (ready.length > 0) {
    // Declared display cap: titles shown are capped, the count
    // and citations stay exact over all ready tasks.
    const shownReady = ready.slice(0, 10);
    const moreReady = ready.length - shownReady.length;
    const oldest = ready.reduce<number | null>(
      (acc, t) =>
        t.readySinceMs != null && (acc === null || t.readySinceMs < acc)
          ? t.readySinceMs
          : acc,
      null,
    );
    const days =
      oldest === null ? null : Math.max(0, Math.floor((snapshot.nowMs - oldest) / DAY_MS));
    push(
      "handoff-ready-tasks",
      40,
      ar
        ? `${ready.length} مهمة جاهزة للتسليم${days === null ? "" : ` (أقدمها منذ ${days} يوم)`}: ${shownReady.map((t) => `«${sanitizeAiFreeText(t.title)}»`).join("، ")}${moreReady > 0 ? ` و${moreReady} أخرى (سقف عرض معلَن)` : ""}`
        : `${ready.length} task(s) ready for handoff${days === null ? "" : ` (oldest waiting ${days} day(s))`}: ${shownReady.map((t) => `«${sanitizeAiFreeText(t.title)}»`).join(", ")}${moreReady > 0 ? ` and ${moreReady} more (declared display cap)` : ""}`,
      ready.map((t) => ({
        recordKind: "task",
        recordId: t.id,
        field: "status",
        value: t.status,
      })),
    );
  }

  if (
    snapshot.reviewStatus === "draft" &&
    qaCurrent &&
    qa !== null &&
    qa.verdict !== "fail" &&
    qa.openErrorCount === 0
  ) {
    push(
      "submit-for-review",
      50,
      ar
        ? `QA على النسخة الحالية بحكم ${qa.verdict} وبلا أخطاء مفتوحة — جاهزة للتقديم للمراجعة إن اكتمل العمل.`
        : `QA on the current version verdict ${qa.verdict} with no open errors — ready to submit for review if the work is complete.`,
      [{ recordKind: "qaRun", recordId: qa.runId, field: "verdict", value: qa.verdict }],
    );
  }

  if (
    snapshot.approvedVersion === snapshot.datasetVersion &&
    !snapshot.hasReportForCurrentVersion
  ) {
    push(
      "generate-report",
      60,
      ar
        ? "النسخة الحالية معتمدة ولا تقرير مولّد منها بعد — ولّد تقرير التسليم من النسخة المعتمدة."
        : "Current version is approved with no report generated from it yet — generate the delivery report from the approved version.",
      [dsCite("approvedVersion", snapshot.approvedVersion), dsCite("version", snapshot.datasetVersion)],
    );
  }

  if (suggestions.length === 0) {
    push(
      "all-clear",
      90,
      ar
        ? "لا خطوة عاجلة من حالة سير العمل الحالية."
        : "No urgent next step from the current workflow state.",
      [dsCite("version", snapshot.datasetVersion)],
    );
  }
  return finish(snapshot, language, suggestions);
}

function finish(
  snapshot: AiWorkflowSnapshot,
  language: AiLanguage,
  suggestions: AiSuggestion[],
): AiNextSteps {
  const ordered = [...suggestions].sort(
    (a, b) => a.priority - b.priority || a.code.localeCompare(b.code),
  );
  return {
    ...aiEnvelope(
      language,
      ordered.flatMap((s) => s.citations),
    ),
    ok: true,
    datasetId: snapshot.datasetId,
    suggestions: ordered,
  };
}
