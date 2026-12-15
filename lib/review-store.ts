/**
 * Review store slice — SURVEM-PS-14 P-04 (D-165–D-177).
 *
 * Transient review state for the ACTIVE dataset only; cleared
 * on dataset/project switch including the loaded role (export
 * P-07 m4 pattern). The slice never calls Dexie directly and
 * enforces no roles itself (display gating only — the data
 * layer guards are the real gate, D-166).
 */

import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import { getMembershipRole } from "./memberships";
import { canPerform } from "./permissions";
import {
  approveReview,
  getReviewContext,
  listReviewRecords,
  rejectReview,
  submitReview,
  type ReviewContext,
} from "./review-records";
import type { ReviewRecord } from "./review-types";
import type { SurvemState } from "./store";
import type { ProjectRole } from "./types";

export interface ReviewStateData {
  reviewContext: ReviewContext | null;
  reviewContextLoaded: boolean;
  reviewRecords: ReviewRecord[];
  reviewRecordsLoaded: boolean;
  reviewRecordsHasMore: boolean;
  reviewRecordsError: string | null;
  reviewWorking: boolean;
  reviewError: string | null;
  reviewRole: ProjectRole | null;
  reviewRoleLoaded: boolean;
}

export interface ReviewStateActions {
  loadReview: () => Promise<void>;
  loadMoreReviewRecords: () => Promise<void>;
  submitReviewAction: (comment: string) => Promise<boolean>;
  approveReviewAction: (comment: string) => Promise<boolean>;
  rejectReviewAction: (reason: string) => Promise<boolean>;
  clearReview: () => void;
}

export type ReviewSliceState = ReviewStateData & ReviewStateActions;

export const REVIEW_RECORDS_PAGE_SIZE = 100;

export function initialReviewData(): ReviewStateData {
  return {
    reviewContext: null,
    reviewContextLoaded: false,
    reviewRecords: [],
    reviewRecordsLoaded: false,
    reviewRecordsHasMore: false,
    reviewRecordsError: null,
    reviewWorking: false,
    reviewError: null,
    reviewRole: null,
    reviewRoleLoaded: false,
  };
}

/** Display gating only (D-166) — the data layer is the guard. */
export function canDecideReview(role: ProjectRole | null): boolean {
  if (role === null) return false;
  return canPerform("approveDataset", role);
}

type Context = { projectId: string; datasetId: string };

export function createReviewState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): ReviewSliceState {
  function activeContext(): Context | null {
    const { activeProjectId, activeDatasetId } = get();
    if (activeProjectId === null || activeDatasetId === null) return null;
    return { projectId: activeProjectId, datasetId: activeDatasetId };
  }

  function isCurrent(context: Context, actor?: string): boolean {
    const current = activeContext();
    return (
      current !== null &&
      current.projectId === context.projectId &&
      current.datasetId === context.datasetId &&
      // P-07 minor: a load judged for a previous actor must
      // never land after the acting user changed (stale role /
      // sole-approver picture).
      (actor === undefined || get().actingUserId === actor)
    );
  }

  async function loadAll(context: Context): Promise<void> {
    const actor = get().actingUserId;
    const [role, contextResult, recordsResult] = await Promise.all([
      getMembershipRole(context.projectId, actor, dbInstance),
      getReviewContext(
        context.projectId, context.datasetId, dbInstance, actor,
      ),
      listReviewRecords(
        context.projectId,
        context.datasetId,
        { limit: REVIEW_RECORDS_PAGE_SIZE, offset: 0 },
        dbInstance,
        actor,
      ),
    ]);
    if (!isCurrent(context, actor)) return;
    set({
      reviewRole: role,
      reviewRoleLoaded: true,
      reviewContext: contextResult.ok ? contextResult.value : null,
      reviewContextLoaded: true,
      reviewError: contextResult.ok
        ? null
        : (contextResult.errors[0] ?? null),
      reviewRecords: recordsResult.ok ? recordsResult.value : [],
      reviewRecordsLoaded: true,
      reviewRecordsHasMore:
        recordsResult.ok &&
        recordsResult.value.length === REVIEW_RECORDS_PAGE_SIZE,
      reviewRecordsError: recordsResult.ok
        ? null
        : (recordsResult.errors[0] ?? null),
    });
  }

  async function transition(
    run: (
      context: Context,
      actor: string,
    ) => Promise<{ ok: boolean; errors?: string[] }>,
  ): Promise<boolean> {
    const context = activeContext();
    if (context === null || get().reviewWorking) return false;
    const actor = get().actingUserId;
    set({ reviewWorking: true, reviewError: null });
    try {
      const result = await run(context, actor);
      if (!isCurrent(context, actor)) return false;
      if (!result.ok) {
        set({ reviewError: result.errors?.[0] ?? null });
        return false;
      }
      await loadAll(context);
      return true;
    } finally {
      if (isCurrent(context, actor)) set({ reviewWorking: false });
    }
  }

  return {
    ...initialReviewData(),

    loadReview: async () => {
      const context = activeContext();
      if (context === null) return;
      await loadAll(context);
    },

    loadMoreReviewRecords: async () => {
      const context = activeContext();
      if (context === null) return;
      const actor = get().actingUserId;
      const result = await listReviewRecords(
        context.projectId,
        context.datasetId,
        {
          limit: REVIEW_RECORDS_PAGE_SIZE,
          offset: get().reviewRecords.length,
        },
        dbInstance,
        actor,
      );
      if (!isCurrent(context, actor) || !result.ok) return;
      set({
        reviewRecords: [...get().reviewRecords, ...result.value],
        reviewRecordsHasMore:
          result.value.length === REVIEW_RECORDS_PAGE_SIZE,
      });
    },

    submitReviewAction: (comment) =>
      transition((context, actor) =>
        submitReview(
          context.projectId, context.datasetId, comment, dbInstance, actor,
        ),
      ),

    approveReviewAction: (comment) =>
      transition((context, actor) =>
        approveReview(
          context.projectId, context.datasetId, comment, dbInstance, actor,
        ),
      ),

    rejectReviewAction: (reason) =>
      transition((context, actor) =>
        rejectReview(
          context.projectId, context.datasetId, reason, dbInstance, actor,
        ),
      ),

    clearReview: () => {
      set(initialReviewData());
    },
  };
}
