/**
 * Assistant panel data loading — SURVEM-PS-21 (D-293/D-296/
 * D-297/D-302). Reads ONLY, through the existing gated query
 * functions, under the acting user's own permissions: this
 * dataset's points, stored QA runs + the latest run's issues,
 * stored reports, the review context, and the project's
 * tasks. Nothing here writes any record (D-294); the cloud
 * opt-in toggle is the panel's sole write and lives in
 * assistant-cloud.ts.
 *
 * Declared caps: points 10,000, QA runs 100 (newest first),
 * latest-run issues 5,000 (the FR-07 stored cap is 10 × 500),
 * reports 500 (newest first). Counts the deterministic query
 * layer returns are exact over what was loaded; the panel
 * declares this scope in the UI (ai.scopeNote).
 *
 * Latest report's summary entries (M4): the report content
 * model is never stored (PS-13 D-71 — only its hash is), so
 * the entries are recovered through the existing gated
 * `regenerateReport` read, which returns the model ONLY on an
 * exact content-hash match. Mismatch/failure degrades to a
 * declared register-record-only summary in ai-summarize; it
 * never fails the whole panel load and never passes
 * unproven entries.
 */
import type { AiWorkflowSnapshot } from "../lib/ai-next-steps";
import type { AiStoredReportSummary } from "../lib/ai-summarize";
import type { AiQueryCollections } from "../lib/ai-query";
import { getMembershipRole } from "../lib/memberships";
import { canPerform } from "../lib/permissions";
import { listPoints } from "../lib/points-read";
import { listQaIssues, listQaRuns } from "../lib/qa-runs";
import type { QaIssue, QaRun } from "../lib/qa-types";
import { listReportRecords } from "../lib/report-records";
import { regenerateReport } from "../lib/report-runs";
import type { ReportRecord } from "../lib/report-types";
import { getReviewContext } from "../lib/review-records";
import { listTasks } from "../lib/task-records";
import type { Dataset, ProjectRole, SurveyPoint } from "../lib/types";

export const ASSISTANT_POINT_CAP = 10_000;
export const ASSISTANT_QA_RUN_CAP = 100;
export const ASSISTANT_QA_ISSUE_CAP = 5_000;
export const ASSISTANT_REPORT_CAP = 500;

export interface AssistantData {
  points: SurveyPoint[];
  qaRuns: QaRun[];
  /** Latest stored run (newest first list head), or null. */
  latestQaRun: QaRun | null;
  /** Issues of the latest run only (declared scope). */
  qaIssues: QaIssue[];
  reports: ReportRecord[];
  /** Newest stored report, or null. */
  latestReport: ReportRecord | null;
  /** Hash-verified summary entries of `latestReport`, or the
   * declared reason they are withheld; null when no report. */
  latestReportSummary: AiStoredReportSummary | null;
  tasks: { id: string; title: string; status: AiWorkflowSnapshot["tasks"][number]["status"] }[];
  workflow: AiWorkflowSnapshot;
  collections: AiQueryCollections;
  pointAggregates: {
    total: number;
    active: number;
    archived: number;
    missingElevation: number;
    missingDescription: number;
  };
}

export type AssistantLoad =
  | { kind: "ready"; role: ProjectRole; data: AssistantData }
  | { kind: "not-member" }
  | { kind: "role-denied"; role: ProjectRole }
  | { kind: "error"; message: string };

function firstError(errors: string[]): string {
  return errors[0] ?? "unknown error";
}

/**
 * Load everything the panel's deterministic functions need.
 * Role gate first (D-302 useAssistant row): a non-member and
 * a Field member load no record data at all. Archived
 * datasets load read-only (D-306) — every query used here is
 * a read that archived datasets permit.
 */
export async function loadAssistantData(
  projectId: string,
  dataset: Dataset,
  actingUserId: string,
): Promise<AssistantLoad> {
  const role = await getMembershipRole(projectId, actingUserId);
  if (role === null) return { kind: "not-member" };
  if (!canPerform("useAssistant", role)) {
    return { kind: "role-denied", role };
  }
  const datasetId = dataset.id;
  const [points, qaRuns, reports, review, tasks] = await Promise.all([
    listPoints(
      projectId,
      datasetId,
      { includeArchived: true, limit: ASSISTANT_POINT_CAP },
      undefined,
      actingUserId,
    ),
    listQaRuns(
      projectId,
      datasetId,
      { limit: ASSISTANT_QA_RUN_CAP },
      undefined,
      actingUserId,
    ),
    listReportRecords(
      projectId,
      datasetId,
      { limit: ASSISTANT_REPORT_CAP },
      undefined,
      actingUserId,
    ),
    getReviewContext(projectId, datasetId, undefined, actingUserId),
    listTasks(projectId, undefined, actingUserId),
  ]);
  for (const result of [points, qaRuns, reports, review, tasks]) {
    if (!result.ok) return { kind: "error", message: firstError(result.errors) };
  }
  if (!points.ok || !qaRuns.ok || !reports.ok || !review.ok || !tasks.ok) {
    return { kind: "error", message: "unknown error" };
  }

  const latestQaRun = qaRuns.value[0] ?? null;
  let qaIssues: QaIssue[] = [];
  if (latestQaRun !== null) {
    const issues = await listQaIssues(
      projectId,
      datasetId,
      latestQaRun.id,
      { limit: ASSISTANT_QA_ISSUE_CAP },
      undefined,
      actingUserId,
    );
    if (!issues.ok) {
      return { kind: "error", message: firstError(issues.errors) };
    }
    qaIssues = issues.value;
  }

  const latestReport = reports.value[0] ?? null;
  let latestReportSummary: AiStoredReportSummary | null = null;
  if (latestReport !== null) {
    try {
      const regenerated = await regenerateReport(
        projectId,
        datasetId,
        latestReport.id,
        undefined,
        actingUserId,
      );
      latestReportSummary = regenerated.ok
        ? { kind: "verified", entries: regenerated.value.model.summary }
        : {
            kind: "unavailable",
            reason: regenerated.errors[0]?.startsWith(
              "report content changed since generation",
            )
              ? "content-changed"
              : "regeneration-failed",
          };
    } catch {
      // Optional proof path: degrade to the declared
      // register-only summary, never break the panel load.
      latestReportSummary = {
        kind: "unavailable",
        reason: "regeneration-failed",
      };
    }
  }

  const taskViews = tasks.value;
  const openCount = (severity: QaIssue["severity"]): number =>
    qaIssues.filter(
      (issue) => issue.severity === severity && issue.status === "open",
    ).length;
  const workflow: AiWorkflowSnapshot = {
    datasetId,
    datasetStatus: dataset.status,
    datasetVersion: dataset.version,
    latestQa:
      latestQaRun === null
        ? null
        : {
            runId: latestQaRun.id,
            datasetVersion: latestQaRun.datasetVersion,
            verdict: latestQaRun.verdict,
            openErrorCount: openCount("error"),
            openWarningCount: openCount("warning"),
          },
    reviewStatus: review.value.state.status,
    approvedVersion: review.value.state.approval?.datasetVersion ?? null,
    tasks: taskViews.map((view) => ({
      id: view.task.id,
      title: view.task.title,
      status: view.status,
      readySinceMs: view.status === "ready" ? view.lastEventAt : null,
    })),
    hasReportForCurrentVersion: reports.value.some(
      (report) => report.datasetVersion === dataset.version,
    ),
    nowMs: Date.now(),
  };
  const taskSummaries = taskViews.map((view) => ({
    id: view.task.id,
    title: view.task.title,
    status: view.status,
  }));
  return {
    kind: "ready",
    role,
    data: {
      points: points.value,
      qaRuns: qaRuns.value,
      latestQaRun,
      qaIssues,
      reports: reports.value,
      latestReport,
      latestReportSummary,
      tasks: taskSummaries,
      workflow,
      collections: {
        points: points.value,
        qaIssues,
        qaRuns: qaRuns.value,
        tasks: taskSummaries,
        reports: reports.value,
      },
      pointAggregates: {
        total: points.value.length,
        active: points.value.filter((p) => p.status === "active").length,
        archived: points.value.filter((p) => p.status === "archived")
          .length,
        missingElevation: points.value.filter((p) => p.elevation === null)
          .length,
        missingDescription: points.value.filter(
          (p) => p.description === undefined || p.description.trim() === "",
        ).length,
      },
    },
  };
}
