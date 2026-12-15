/**
 * English message dictionary — SURVEM-PS-11 (D-124).
 *
 * Aggregates the per-surface dictionaries (core P-03, panels
 * P-05/P-06, lib error messages D-125) into the one reference key
 * set: `Messages = typeof en`, and the Arabic aggregate is typed
 * `Messages`, so a missing or extra Arabic key is a compile error
 * (FR-04). Split by surface only to keep every file under the
 * 500-line limit; key prefixes are unique per part, and the guard
 * test asserts no part shadows another part's key.
 */

import { enCore } from "./en-core";
import { enPanelsA } from "./en-panels-a";
import { enPanelsB } from "./en-panels-b";
import { enErrors } from "./en-errors";
import { enErrorsB } from "./en-errors-b";
import { enReports } from "./en-reports";
import { enReview } from "./en-review";
import { enStakeout } from "./en-stakeout";
import { enSurface } from "./en-surface";
import { enVolume } from "./en-volume";
import { enField } from "./en-field";
import { enBasemap } from "./en-basemap";
import { enCloud } from "./en-cloud";
import { enAi } from "./en-ai";
import { enMembers } from "./en-members";
import { enBatch6 } from "./en-batch6";
import { enBatch7 } from "./en-batch7";

export const en = {
  ...enCore,
  ...enPanelsA,
  ...enPanelsB,
  ...enErrors,
  ...enErrorsB,
  ...enReports,
  ...enReview,
  ...enStakeout,
  ...enSurface,
  ...enVolume,
  ...enField,
  ...enBasemap,
  ...enCloud,
  ...enAi,
  ...enMembers,
  ...enBatch6,
  ...enBatch7,
} as const;

/** Same keys as English, string values: a missing/extra Arabic key
 * is a compile error (FR-04). */
export type Messages = { [K in keyof typeof en]: string };
export type MessageKey = keyof typeof en;
