/**
 * Report model label resolution — SURVEM-PS-13 P-04 (D-154/D-164).
 *
 * The pure model carries stable keys and `enum:<group>:<value>`
 * tokens; the print view resolves them in the REPORT language
 * (not the UI language) through these maps. Unknown keys fall
 * back to the raw key — visible, never blank (the translate()
 * placeholder discipline).
 */
import type { MessageKey } from "./en";
import {
  DATASET_STATUS_KEYS,
  DATASET_TYPE_KEYS,
  HEIGHT_KIND_KEYS,
  LEVELING_DISTRIBUTION_KEYS,
  LEVELING_STATUS_KEYS,
  LEVELING_TYPE_KEYS,
  POINT_ORIGIN_KEYS,
  POINT_STATUS_KEYS,
  QA_CHECK_KEYS,
  QA_CHECK_STATUS_KEYS,
  QA_ISSUE_STATUS_KEYS,
  QA_SEVERITY_KEYS,
  QA_VERDICT_KEYS,
  TRAVERSE_STATUS_KEYS,
  TRAVERSE_TYPE_KEYS,
  DELTA_H_UNAVAILABLE_KEYS,
  STAKEOUT_POINT_VERDICT_KEYS,
  STAKEOUT_VERDICT_KEYS,
  SURFACE_EXCLUSION_REASON_KEYS,
  VOLUME_METHOD_KEYS,
  VOLUME_PURPOSE_KEYS,
  VOLUME_QUANTITY_KEYS,
  VOLUME_AREA_KEYS,
  APPROVAL_STATUS_KEYS,
  TASK_STATUS_KEYS,
  FIELD_VERDICT_KEYS,
  CLOUD_SOURCE_KEYS,
  CLOUD_GROUND_KEYS,
  CLOUD_PRODUCT_KEYS,
  CLOUD_DECIMATION_KEYS,
} from "./enum-keys";
import {
  stripDecisionCodes,
  translatorFor,
  type Locale,
  type TranslateFn,
} from "./index";

const ENUM_GROUPS: Record<string, Record<string, MessageKey>> = {
  heightKind: HEIGHT_KIND_KEYS,
  pointOrigin: POINT_ORIGIN_KEYS,
  pointStatus: POINT_STATUS_KEYS,
  qaCheck: QA_CHECK_KEYS,
  qaSeverity: QA_SEVERITY_KEYS,
  qaIssueStatus: QA_ISSUE_STATUS_KEYS,
  qaVerdict: QA_VERDICT_KEYS,
  qaCheckStatus: QA_CHECK_STATUS_KEYS,
  traverseType: TRAVERSE_TYPE_KEYS,
  levelingType: LEVELING_TYPE_KEYS,
  distribution: LEVELING_DISTRIBUTION_KEYS,
  yesNo: { yes: "report.yes", no: "report.no" },
  stakeoutVerdict: STAKEOUT_VERDICT_KEYS,
  stakeoutPointVerdict: STAKEOUT_POINT_VERDICT_KEYS,
  deltaHUnavailable: DELTA_H_UNAVAILABLE_KEYS,
  surfaceExclusionReason: SURFACE_EXCLUSION_REASON_KEYS,
  volumeMethod: VOLUME_METHOD_KEYS,
  volumePurpose: VOLUME_PURPOSE_KEYS,
  volumeQuantity: VOLUME_QUANTITY_KEYS,
  volumeArea: VOLUME_AREA_KEYS,
  approvalStatus: APPROVAL_STATUS_KEYS,
  taskStatus: TASK_STATUS_KEYS,
  fieldVerdict: FIELD_VERDICT_KEYS,
  cloudSource: CLOUD_SOURCE_KEYS,
  cloudGround: CLOUD_GROUND_KEYS,
  cloudProduct: CLOUD_PRODUCT_KEYS,
  cloudDecimation: CLOUD_DECIMATION_KEYS,
};

/** runStatus is shared by traverse/leveling with the same values. */
function enumKey(group: string, value: string): MessageKey | null {
  if (group === "runStatus") {
    return (
      (TRAVERSE_STATUS_KEYS as Record<string, MessageKey>)[value] ??
      (LEVELING_STATUS_KEYS as Record<string, MessageKey>)[value] ??
      null
    );
  }
  return ENUM_GROUPS[group]?.[value] ?? null;
}

/** Resolve one model cell value in the report language. */
export function reportCellText(t: TranslateFn, value: string): string {
  // Escaped free text (enum-token injection guard): print as typed.
  if (value.startsWith("enum\\:")) return `enum:${value.slice(6)}`;
  if (!value.startsWith("enum:")) return value;
  const [, group, ...rest] = value.split(":");
  const raw = rest.join(":");
  if (group === undefined) return value;
  const key = enumKey(group, raw);
  return key === null ? raw : t(key);
}

export function reportSummaryLabel(t: TranslateFn, label: string): string {
  return t(`report.summary.${label}` as MessageKey);
}

export function reportSectionTitle(t: TranslateFn, title: string): string {
  return t(`report.section.${title}` as MessageKey);
}

export function reportColumnLabel(t: TranslateFn, column: string): string {
  return t(`report.col.${column}` as MessageKey);
}

/** Warning code -> localized text; `stored:` warnings are the
 * stored run's own declared text, shown verbatim (D-153). */
export function reportWarningText(t: TranslateFn, warning: string): string {
  if (warning.startsWith("stored:")) {
    // Stored text renders as stored, minus decision codes.
    return stripDecisionCodes(warning.slice("stored:".length));
  }
  return t(`report.warning.${warning}` as MessageKey);
}

export function reportTypeLabel(t: TranslateFn, reportType: string): string {
  return t(`report.type.${reportType}` as MessageKey);
}

export function datasetTypeLabel(t: TranslateFn, type: string): string {
  const key = (DATASET_TYPE_KEYS as Record<string, MessageKey>)[type];
  return key === undefined ? type : t(key);
}

export function datasetStatusLabel(t: TranslateFn, status: string): string {
  const key = (DATASET_STATUS_KEYS as Record<string, MessageKey>)[status];
  return key === undefined ? status : t(key);
}

/** Translator bound to the report language (D-154). */
export function reportTranslator(language: Locale): TranslateFn {
  return translatorFor(language);
}
