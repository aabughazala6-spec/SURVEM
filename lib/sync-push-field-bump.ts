/**
 * Deferred Field version-bump flush — PS-18 review M4.
 * Split from lib/sync-push.ts by the 500-line rule.
 *
 * A Field version-only dataset bump lands only after the
 * captures that caused it confirmed cloud-side; if every
 * capture for the dataset held (e.g. duplicate code), the
 * bump holds by name too and its intent stays pending.
 */
import { describeCloudError, type SyncCloudClient } from "./sync-client";
import { toCloudRecord } from "./sync-convert";
import { clearIntents } from "./sync-local";
import type { PushPlanItem, SyncPlan } from "./sync-planner";
import type { DeferredFieldBump } from "./sync-push-batch";
import type { SyncReport } from "./sync-report";
import { SYNC_CLOUD_TABLES, type LocalSyncRecord } from "./sync-types";
import type { SurvemDb } from "./db";

export async function flushDeferredFieldBumps(input: {
  bumps: DeferredFieldBump[];
  plan: SyncPlan;
  confirmed: ReadonlySet<string>;
  localDatasets: Map<string, LocalSyncRecord> | undefined;
  client: SyncCloudClient;
  dbInstance: SurvemDb;
  report: SyncReport;
  hold: (item: PushPlanItem, reason: string) => void;
  confirm: (recordId: string) => void;
  advance: () => void;
  failBatch: (
    items: PushPlanItem[],
    message: string,
  ) => Promise<{ stopped: boolean }>;
}): Promise<{ stopped: boolean }> {
  while (input.bumps.length > 0) {
    const entry = input.bumps.shift() as DeferredFieldBump;
    const datasetId = entry.item.recordId;
    const captureItems = input.plan.push.batches
      .filter(
        (batch) =>
          batch.entity === "points" || batch.entity === "observations",
      )
      .flatMap((batch) =>
        batch.items
          .filter((item) => item.datasetId === datasetId)
          .map((item) => `${batch.entity}:${item.recordId}`),
      );
    const anyConfirmed = captureItems.some((key) =>
      input.confirmed.has(key),
    );
    if (captureItems.length > 0 && !anyConfirmed) {
      input.hold(
        entry.item,
        `field version bump for dataset ${datasetId} held: none of its captures landed this run — the bump lands after a capture confirms (D-230)`,
      );
      continue;
    }
    const record = input.localDatasets?.get(datasetId);
    if (record === undefined) continue;
    const row = toCloudRecord("datasets", record);
    const result = await input.client.updateRow(
      SYNC_CLOUD_TABLES.datasets,
      datasetId,
      row,
      { expected: { version: entry.expectedVersion } },
    );
    if (!result.ok || result.value === 0) {
      const message = result.ok
        ? `sync push datasets record ${datasetId}: field version-bump update matched 0 rows — the cloud dataset moved since the snapshot, or row-level security refused it; re-preview (D-230)`
        : describeCloudError("push", "datasets", datasetId, result.error);
      return input.failBatch([entry.item], message);
    }
    await clearIntents(input.dbInstance, entry.item.outboxIds);
    input.confirm(datasetId);
    input.report.pushed.datasets += 1;
    input.advance();
  }
  return { stopped: false };
}
