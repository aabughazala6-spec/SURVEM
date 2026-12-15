/**
 * QA field-handoff check — SURVEM-PS-18 D-242.
 *
 * Appended at the catalogue end (PS-12 D-147 pattern). Judges
 * the handoff state of tasks linked to this dataset:
 * - a task ready for handoff with no field checks and no
 *   captured points in this dataset (warning: ready claims
 *   work the dataset does not show);
 * - a field check outside tolerance with no comment
 *   (warning: an unexplained exceedance);
 * - an orphan field note whose task/dataset/point link does
 *   not resolve in the project (warning).
 * No tasks/checks/notes at all = declared `skipped`, never a
 * silent pass (D-53). Severities are warnings: handoff
 * evidence gaps are declared, the office decides.
 */
import type {
  QaCheckOutcome,
  QaDatasetSnapshot,
  QaIssueDraft,
} from "./qa-types";

export function checkFieldHandoff(
  snapshot: QaDatasetSnapshot,
): QaCheckOutcome {
  const field = snapshot.fieldHandoff ?? null;
  if (
    field === null ||
    (field.tasks.length === 0 &&
      field.checks.length === 0 &&
      field.notes.length === 0)
  ) {
    return {
      status: "skipped",
      skipReason:
        "no tasks, field checks or field notes for this dataset — handoff has not been judged",
      issues: [],
    };
  }
  const issues: QaIssueDraft[] = [];
  for (const task of field.tasks) {
    if (
      task.status === "ready" &&
      task.checkCount === 0 &&
      task.capturedPointCount === 0
    ) {
      issues.push({
        checkId: "field-handoff",
        severity: "warning",
        affected: [{ kind: "task", id: task.taskId, code: task.title }],
        measured: {
          taskStatus: task.status,
          checkCount: task.checkCount,
          capturedPointCount: task.capturedPointCount,
          reasons: ["field-ready-no-evidence"],
        },
      });
    }
  }
  for (const check of field.checks) {
    if (
      check.verdict === "outside" &&
      (check.comment === undefined || check.comment.trim().length === 0)
    ) {
      issues.push({
        checkId: "field-handoff",
        severity: "warning",
        affected: [
          { kind: "fieldCheck", id: check.id, code: check.design.code },
        ],
        measured: {
          horizontalM: check.horizontalM,
          deltaH: check.deltaH,
          toleranceHorizontalM: check.tolerances.horizontalM,
          toleranceVerticalM: check.tolerances.verticalM,
          reasons: ["field-outside-no-comment"],
        },
      });
    }
  }
  for (const entry of field.notes) {
    if (!entry.resolves) {
      issues.push({
        checkId: "field-handoff",
        severity: "warning",
        affected: [{ kind: "fieldNote", id: entry.note.id }],
        measured: {
          taskId: entry.note.taskId ?? null,
          datasetId: entry.note.datasetId ?? null,
          pointId: entry.note.pointId ?? null,
          reasons: ["field-orphan-note"],
        },
      });
    }
  }
  const notes = [
    `field-handoff-basis: ${field.tasks.length} task(s) linked, ${field.checks.length} field check(s), ${field.notes.length} field note(s) judged (D-242)`,
  ];
  return {
    status: issues.length > 0 ? "warning" : "pass",
    notes,
    issues,
  };
}
