/**
 * Arabic message dictionary — SURVEM-PS-11 (D-124, D-129, D-134).
 *
 * Aggregates the per-surface Arabic dictionaries; typed as
 * `Messages` (the English reference key set), so a missing or
 * extra key fails `tsc` (FR-04). Glossary and digit rules live in
 * ./ar-core.ts.
 */

import { arCore } from "./ar-core";
import { arPanelsA } from "./ar-panels-a";
import { arPanelsB } from "./ar-panels-b";
import { arErrors } from "./ar-errors";
import { arErrorsB } from "./ar-errors-b";
import { arReports } from "./ar-reports";
import { arReview } from "./ar-review";
import { arStakeout } from "./ar-stakeout";
import { arSurface } from "./ar-surface";
import { arVolume } from "./ar-volume";
import { arField } from "./ar-field";
import { arBasemap } from "./ar-basemap";
import { arCloud } from "./ar-cloud";
import { arAi } from "./ar-ai";
import type { Messages } from "./en";
import { arMembers } from "./ar-members";
import { arBatch6 } from "./ar-batch6";
import { arBatch7 } from "./ar-batch7";

export const ar: Messages = {
  ...arCore,
  ...arPanelsA,
  ...arPanelsB,
  ...arErrors,
  ...arErrorsB,
  ...arReports,
  ...arReview,
  ...arStakeout,
  ...arSurface,
  ...arVolume,
  ...arField,
  ...arBasemap,
  ...arCloud,
  ...arAi,
  ...arMembers,
  ...arBatch6,
  ...arBatch7,
};
