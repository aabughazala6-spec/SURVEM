/**
 * Field day / handoff report builder — SURVEM-PS-18 D-243:
 * the eighth report type. Dataset-scoped snapshot (no source
 * record): tasks linked to the dataset with derived status,
 * field checks, field notes, the local-only photo count on
 * the generating device (declared device-dependent), and
 * the phone-GPS point count with its warning. Deterministic
 * and hashable like every report (D-152/D-162); stored
 * records render as stored (D-153).
 */
import { formatExportNumber } from "./export-format";
import {
  ReportError,
  type ReportFieldSnapshot,
  type ReportModel,
  type ReportParameters,
  type ReportSection,
  type ReportSnapshot,
  type ReportSummaryEntry,
} from "./report-types";
import { UNAPPROVED_APPROVAL_MARK } from "./review-state";

function formatTimestampUtc(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

function freeText(value: string): string {
  return value.startsWith("enum:") ? `enum\\:${value.slice(5)}` : value;
}

function exact(value: number): string {
  try {
    return formatExportNumber(value);
  } catch {
    throw new ReportError(
      "report-unrepresentable",
      `non-finite value ${String(value)} cannot be reported`,
    );
  }
}

function section(
  title: string,
  columns: string[],
  rows: string[][],
): ReportSection {
  return { title, columns, rows, totalRows: rows.length };
}

export function buildFieldDayReportModel(
  snapshot: ReportSnapshot,
  parameters: ReportParameters,
  field: ReportFieldSnapshot,
): ReportModel {
  const warnings: string[] = [];
  if (field.localPhotoCount > 0) warnings.push("field-photos-local");
  if (field.phoneGpsPointCount > 0) warnings.push("field-phone-gps");
  const approval = snapshot.approval ?? UNAPPROVED_APPROVAL_MARK;
  if (approval.status === "unapproved") {
    warnings.push(
      approval.previousVersionApproval
        ? "approval-previous-version"
        : "unapproved",
    );
  }
  const within = field.checks.filter(
    (check) => check.verdict === "within",
  ).length;
  const summary: ReportSummaryEntry[] = [
    { label: "taskCount", value: String(field.tasks.length) },
    { label: "fieldCheckCount", value: String(field.checks.length) },
    { label: "readyTaskCount", value: String(field.tasks.filter((x) => x.status === "ready").length) },
    { label: "doneTaskCount", value: String(field.tasks.filter((x) => x.status === "done").length) },
    {
      label: "outsideCheckCount",
      value: String(field.checks.length - within),
    },
    { label: "fieldNoteCount", value: String(field.notes.length) },
    {
      label: "localPhotoCount",
      value: String(field.localPhotoCount),
    },
    {
      label: "phoneGpsPointCount",
      value: String(field.phoneGpsPointCount),
    },
  ];
  const taskRows = field.tasks.map((task) => [
    freeText(task.title),
    `enum:taskStatus:${task.status}`,
    task.assigneeId === null ? "" : freeText(task.assigneeId),
    `${task.checkedCount}/${task.checklistCount}`,
    task.dueAt === null ? "" : formatTimestampUtc(task.dueAt),
    formatTimestampUtc(task.createdAt),
  ]);
  const checkRows = field.checks.map((check) => [
    freeText(check.design.code),
    freeText(check.asBuilt.code),
    exact(check.deltaE),
    exact(check.deltaN),
    exact(check.horizontalM),
    check.deltaH === null ? "" : exact(check.deltaH),
    `enum:fieldVerdict:${check.verdict}`,
    check.comment === undefined ? "" : freeText(check.comment),
    formatTimestampUtc(check.createdAt),
  ]);
  const noteRows = field.notes.map((note) => [
    freeText(note.text),
    note.taskId === undefined ? "" : freeText(note.taskId),
    freeText(note.createdBy),
  ]);
  return {
    reportType: "field-day",
    language: parameters.language,
    orientation: parameters.orientation,
    header: {
      projectName: snapshot.projectName,
      datasetName: snapshot.datasetName,
      datasetType: snapshot.datasetType,
      datasetVersion: snapshot.datasetVersion,
      crs: snapshot.crs,
      organizationName: parameters.organizationName ?? null,
      sourceName: null,
      sourceComputedAt: null,
      approval,
    },
    summary,
    sections: [
      section(
        "tasks",
        [
          "taskTitle",
          "taskStatus",
          "assignee",
          "checklist",
          "dueAt",
          "createdAt",
        ],
        taskRows,
      ),
      section(
        "fieldChecks",
        [
          "designCode",
          "asBuiltCode",
          "deltaE",
          "deltaN",
          "horizontal",
          "deltaH",
          "verdict",
          "comment",
          "createdAt",
        ],
        checkRows,
      ),
      section("fieldNotes", ["noteText", "taskTitle", "actor"], noteRows),
    ],
    warnings,
    recordCount:
      field.tasks.length + field.checks.length + field.notes.length,
    archivedCount: 0,
  };
}
