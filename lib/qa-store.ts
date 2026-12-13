/**
 * QA/QC store slice — SURVEM-PS-06 P-04 (§6.4, §7).
 *
 * Transient QA state for the ACTIVE dataset only (the parameters
 * form, the last evaluation, the saved-run list, the selected
 * run's issues, the resolve form). It is NOT persisted —
 * `partialize` in lib/store.ts persists only the two active ids,
 * so a reload starts with no QA state (§6.4: the running
 * parameters are transient and clear on reload; only the run
 * records and issues themselves are stored, in `qaRuns` /
 * `qaIssues`). Switching datasets clears the QA state (AC-03).
 *
 * Every data call goes through the P-03 data layer (`runQaQc` /
 * `saveQaRun` / `resolveQaIssue` / `listQaRuns` / `listQaIssues`);
 * the slice never calls Dexie directly. Failures set `qaError`
 * and leave the panel out of its "working" state (PS-01 P-07
 * lesson). The slice enforces no roles itself (P-05's job): it
 * passes the acting user explicitly, loads the role for display
 * gating only (`canWriteQa`, on the named `saveQaRun` /
 * `resolveQaIssue` rows, P-05), and surfaces data-layer
 * errors inline. QA writes never bump the dataset version
 * (D-61), so no dataset reload follows a save or a resolve.
 *
 * Every async action captures its (project, dataset) context
 * and re-checks it after each await (PS-06 P-07 m6): switching
 * project/dataset clears the QA state, and a slow action from
 * the previous context must not repopulate the new context
 * with the old dataset's result, runs, issues or error. The
 * data layer already prevents cross-dataset writes; this is
 * the display/isolation half of the same rule.
 */

import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import { getMembershipRole } from "./memberships";
import { buildQaParameters, initialQaInputs } from "./qa-request";
import {
  listQaIssues,
  listQaRuns,
  resolveQaIssue,
  runQaQc,
  saveQaRun,
} from "./qa-runs";
import {
  initialQaData,
  QA_ISSUES_PAGE_SIZE,
  QA_RUNS_PAGE_SIZE,
  type QaState,
  type QaStateData,
} from "./qa-state";
import type { QaRun } from "./qa-types";
import type { SurvemState } from "./store";

export {
  canWriteQa,
  initialQaData,
  type QaState,
} from "./qa-state";

export function createQaState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): QaState {
  function activeContext(): {
    projectId: string;
    datasetId: string;
  } | null {
    const { activeProjectId, activeDatasetId } = get();
    if (activeProjectId === null || activeDatasetId === null) {
      return null;
    }
    return { projectId: activeProjectId, datasetId: activeDatasetId };
  }

  /** True while the captured context is still the active one (m6). */
  function isCurrent(context: {
    projectId: string;
    datasetId: string;
  }): boolean {
    const current = activeContext();
    return (
      current !== null &&
      current.projectId === context.projectId &&
      current.datasetId === context.datasetId
    );
  }

  /**
   * Clear the QA flow while KEEPING the loaded role: the role
   * belongs to the (project, actor) context, not to one run — same
   * reason as the traverse slice's `resetTraverseState`.
   */
  function resetQaState(overrides: Partial<QaStateData> = {}): void {
    const { qaRole, qaRoleLoaded } = get();
    set({
      ...initialQaData(),
      qaRole,
      qaRoleLoaded,
      ...overrides,
    });
  }

  /** The parameters changed: the shown result no longer matches. */
  function staleResultPatch(): Partial<QaStateData> {
    return { qaResult: null, qaSavedRun: null, qaError: null };
  }

  /** Load page 1 of the selected run's issues under the filters. */
  async function loadQaIssuesPage(run: QaRun): Promise<void> {
    const context = activeContext();
    if (context === null) return;
    const { qaIssueSeverityFilter, qaIssueStatusFilter } = get();
    const result = await listQaIssues(
      context.projectId,
      context.datasetId,
      run.id,
      {
        limit: QA_ISSUES_PAGE_SIZE,
        offset: 0,
        ...(qaIssueSeverityFilter !== "all"
          ? { severity: qaIssueSeverityFilter }
          : {}),
        ...(qaIssueStatusFilter !== "all"
          ? { status: qaIssueStatusFilter }
          : {}),
      },
      dbInstance,
      get().actingUserId,
    );
    if (!isCurrent(context)) return; // stale context (m6)
    if (!result.ok) {
      set({
        qaIssues: [],
        qaIssuesLoaded: true,
        qaIssuesHasMore: false,
        qaError: result.errors.join("; "),
      });
      return;
    }
    set({
      qaIssues: result.value,
      qaIssuesLoaded: true,
      // A full page means another page may exist.
      qaIssuesHasMore: result.value.length === QA_ISSUES_PAGE_SIZE,
    });
  }

  return {
    ...initialQaData(),

    setQaCheckEnabled: (checkId, enabled) => {
      const { qaInputs } = get();
      const enabledChecks = enabled
        ? [...qaInputs.enabledChecks, checkId]
        : qaInputs.enabledChecks.filter((id) => id !== checkId);
      set({
        qaInputs: { ...qaInputs, enabledChecks },
        ...staleResultPatch(),
      });
    },

    setQaParameter: (field, value) => {
      const { qaInputs } = get();
      set({
        qaInputs: { ...qaInputs, [field]: value },
        ...staleResultPatch(),
      });
    },

    resetQaParameters: () => {
      set({ qaInputs: initialQaInputs(), ...staleResultPatch() });
    },

    loadQaRole: async () => {
      const { activeProjectId, actingUserId } = get();
      if (activeProjectId === null) {
        set({ qaRole: null, qaRoleLoaded: true });
        return;
      }
      const role = await getMembershipRole(
        activeProjectId,
        actingUserId,
        dbInstance,
      );
      // A project/actor switch mid-load must not install the
      // previous project's role (m6).
      if (
        get().activeProjectId !== activeProjectId ||
        get().actingUserId !== actingUserId
      ) {
        return;
      }
      set({ qaRole: role, qaRoleLoaded: true });
    },

    loadQaRuns: async () => {
      const context = activeContext();
      if (context === null) {
        set({ qaRuns: [], qaRunsLoaded: true, qaRunsHasMore: false });
        return;
      }
      const result = await listQaRuns(
        context.projectId,
        context.datasetId,
        { limit: QA_RUNS_PAGE_SIZE, offset: 0 },
        dbInstance,
        get().actingUserId,
      );
      if (!isCurrent(context)) return; // stale context (m6)
      if (!result.ok) {
        set({
          qaRuns: [],
          qaRunsLoaded: true,
          qaRunsHasMore: false,
          qaError: result.errors.join("; "),
        });
        return;
      }
      set({
        qaRuns: result.value,
        qaRunsLoaded: true,
        qaRunsHasMore: result.value.length === QA_RUNS_PAGE_SIZE,
      });
    },

    loadMoreQaRuns: async () => {
      const context = activeContext();
      if (context === null || !get().qaRunsHasMore) return;
      const result = await listQaRuns(
        context.projectId,
        context.datasetId,
        { limit: QA_RUNS_PAGE_SIZE, offset: get().qaRuns.length },
        dbInstance,
        get().actingUserId,
      );
      if (!isCurrent(context)) return; // stale context (m6)
      if (!result.ok) {
        set({ qaError: result.errors.join("; ") });
        return;
      }
      set({
        qaRuns: [...get().qaRuns, ...result.value],
        qaRunsHasMore: result.value.length === QA_RUNS_PAGE_SIZE,
      });
    },

    evaluateQa: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          qaError:
            "no active dataset — select a dataset before evaluating QA/QC",
        });
        return;
      }
      const parameters = buildQaParameters(get().qaInputs);
      if (!parameters.ok) {
        set({ qaError: parameters.errors.join("; ") });
        return;
      }
      set({ qaWorking: true, qaError: null });
      const result = await runQaQc(
        context.projectId,
        context.datasetId,
        parameters.value,
        dbInstance,
        get().actingUserId,
      );
      if (!isCurrent(context)) return; // stale context (m6)
      if (!result.ok) {
        // Named data-layer error (invalid parameter / AC-07),
        // surfaced verbatim — no internal details to leak.
        set({ qaWorking: false, qaError: result.errors.join("; ") });
        return;
      }
      set({
        qaResult: result.value,
        qaWorking: false,
        qaError: null,
        qaSavedRun: null,
        qaSelectedRun: null,
        qaIssues: [],
        qaIssuesLoaded: false,
        qaIssuesHasMore: false,
        qaResolveIssueId: null,
      });
    },

    setQaSaveName: (name) => {
      // Deliberately does NOT clear qaSavedRun: after a
      // successful save the form is disarmed, and editing the
      // name must not re-arm saving the same result (m6). A new
      // evaluation clears the saved marker (evaluateQa).
      set({ qaSaveName: name });
    },

    saveQaRunAction: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          qaError: "no active dataset — select a dataset before saving",
        });
        return;
      }
      const { qaResult, qaSaveName } = get();
      if (qaResult === null) {
        set({ qaError: "no QA result to save — evaluate first" });
        return;
      }
      if (qaSaveName.trim().length === 0) {
        set({ qaError: "enter a name for the QA run" });
        return;
      }
      set({ qaWorking: true, qaError: null });
      const result = await saveQaRun(
        context.projectId,
        context.datasetId,
        { run: qaResult, name: qaSaveName.trim() },
        dbInstance,
        get().actingUserId,
      );
      if (!isCurrent(context)) return; // stale context (m6)
      if (!result.ok) {
        set({ qaWorking: false, qaError: result.errors.join("; ") });
        return;
      }
      set({
        qaSavedRun: result.value.run,
        qaWorking: false,
        qaError: null,
      });
      // No version bump to reflect (D-61) — only the runs list
      // gained a record.
      await get().loadQaRuns();
    },

    selectQaRun: async (run) => {
      set({
        qaSelectedRun: run,
        qaIssues: [],
        qaIssuesLoaded: false,
        qaIssuesHasMore: false,
        qaResolveIssueId: null,
        qaError: null,
      });
      if (run !== null) {
        await loadQaIssuesPage(run);
      }
    },

    setQaIssueSeverityFilter: async (filter) => {
      set({ qaIssueSeverityFilter: filter });
      const run = get().qaSelectedRun;
      if (run !== null) await loadQaIssuesPage(run);
    },

    setQaIssueStatusFilter: async (filter) => {
      set({ qaIssueStatusFilter: filter });
      const run = get().qaSelectedRun;
      if (run !== null) await loadQaIssuesPage(run);
    },

    loadMoreQaIssues: async () => {
      const context = activeContext();
      const run = get().qaSelectedRun;
      if (context === null || run === null || !get().qaIssuesHasMore) {
        return;
      }
      const { qaIssueSeverityFilter, qaIssueStatusFilter } = get();
      const result = await listQaIssues(
        context.projectId,
        context.datasetId,
        run.id,
        {
          limit: QA_ISSUES_PAGE_SIZE,
          offset: get().qaIssues.length,
          ...(qaIssueSeverityFilter !== "all"
            ? { severity: qaIssueSeverityFilter }
            : {}),
          ...(qaIssueStatusFilter !== "all"
            ? { status: qaIssueStatusFilter }
            : {}),
        },
        dbInstance,
        get().actingUserId,
      );
      if (!isCurrent(context)) return; // stale context (m6)
      if (!result.ok) {
        set({ qaError: result.errors.join("; ") });
        return;
      }
      set({
        qaIssues: [...get().qaIssues, ...result.value],
        qaIssuesHasMore: result.value.length === QA_ISSUES_PAGE_SIZE,
      });
    },

    openQaResolve: (issue) => {
      set({
        qaResolveIssueId: issue.id,
        // Default move: open/acknowledged → resolved; a resolved
        // issue reopens (any different status is allowed, D-59).
        qaResolveStatus:
          issue.status === "resolved" ? "open" : "resolved",
        qaResolveNote: "",
        qaError: null,
      });
    },

    closeQaResolve: () => {
      set({ qaResolveIssueId: null, qaResolveNote: "" });
    },

    setQaResolveStatus: (status) => {
      set({ qaResolveStatus: status });
    },

    setQaResolveNote: (note) => {
      set({ qaResolveNote: note });
    },

    resolveQaIssueAction: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          qaError: "no active dataset — select a dataset before resolving",
        });
        return;
      }
      const { qaResolveIssueId, qaResolveStatus, qaResolveNote } = get();
      if (qaResolveIssueId === null) {
        set({ qaError: "no QA issue selected to resolve" });
        return;
      }
      set({ qaWorking: true, qaError: null });
      const result = await resolveQaIssue(
        context.projectId,
        context.datasetId,
        {
          issueId: qaResolveIssueId,
          status: qaResolveStatus,
          ...(qaResolveNote.trim().length > 0
            ? { note: qaResolveNote.trim() }
            : {}),
        },
        dbInstance,
        get().actingUserId,
      );
      if (!isCurrent(context)) return; // stale context (m6)
      if (!result.ok) {
        set({ qaWorking: false, qaError: result.errors.join("; ") });
        return;
      }
      // Reflect the moved issue in place (content untouched, D-59);
      // no version bump to reflect (D-61). If a status filter is
      // active and the issue moved out of it, it leaves the list
      // instead of lingering under the wrong filter (m6).
      const statusFilter = get().qaIssueStatusFilter;
      set({
        qaIssues:
          statusFilter !== "all" && result.value.status !== statusFilter
            ? get().qaIssues.filter(
                (issue) => issue.id !== result.value.id,
              )
            : get().qaIssues.map((issue) =>
                issue.id === result.value.id ? result.value : issue,
              ),
        qaResolveIssueId: null,
        qaResolveNote: "",
        qaWorking: false,
        qaError: null,
      });
    },

    clearQa: () => {
      resetQaState();
    },
  };
}
