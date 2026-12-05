/**
 * Shared import helpers — SURVEM-PS-03 P-08 (m8 split).
 *
 * Split out of lib/import.ts (Baseline rule: split a module before
 * it crosses 500 lines): the dataset-code listing the preview and
 * the commit both need (F-01) — the preview for the first
 * collision check, the commit for the in-transaction re-check.
 * Keeping it in one place means the two checks cannot drift.
 */

import Dexie from "dexie";
import type { SurvemDb } from "./db";

/**
 * The dataset's existing codes, normalized (trim + lowercase),
 * in ONE bounded range on the `[datasetId+code]` compound index —
 * not a per-code query and not a full-table scan. Used by the
 * preview and again inside the commit transaction (F-01).
 */
export async function listDatasetCodes(
  dbInstance: SurvemDb,
  datasetId: string,
): Promise<Set<string>> {
  const keys = await dbInstance.points
    .where("[datasetId+code]")
    .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
    .keys();
  const codes = new Set<string>();
  for (const key of keys) {
    const code = (key as unknown as [string, string])[1];
    if (typeof code === "string") codes.add(code.trim().toLowerCase());
  }
  return codes;
}
