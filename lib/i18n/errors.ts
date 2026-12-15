/**
 * Data-layer error localization — SURVEM-PS-11 P-05 (D-125), P-07 fix round (M1/M2).
 *
 * The data layer (`lib/`) keeps returning its English refusal
 * strings exactly as before: refusal semantics, named errors, and
 * every test asserting those strings are untouched, and
 * `lib/cogo.ts` (491/500 lines) is not modified at all. This module
 * is the external mapping the spec allows: at display time a known
 * message is matched — exactly, or by a pattern family with
 * captured params — to a message key + params and rendered through
 * the dictionary. English rendering of a matched message is
 * byte-identical to the original (the English templates are the
 * original wording), so the pinned-English suite (D-135) sees no
 * change. An unmatched message (e.g. a Supabase/network detail) is
 * shown verbatim rather than swallowed — fail visible, searchable.
 *
 * Named refusals: where the caller has the error code
 * (`ExportProblem.code`, a thrown named error's `code`),
 * `localizeNamed` appends it in parentheses so the fixed name stays
 * visible and searchable in both languages (FR-06).
 */

import type { MessageKey } from "./en";
import { MORE_PATTERNS, type Pattern } from "./error-patterns";
import { EXACT_MESSAGES as EXACT } from "./error-exact";
import {
  stripDecisionCodes,
  type TranslateFn,
  type TranslateParams,
} from "./index";

import {
  AUTH_DETAIL_KEYS,
  PARAM_VALUE_KEYS,
  fieldLabel,
  translateEnumList,
} from "./error-labels";

const field =
  (key: MessageKey): Pattern => ({
    re: new RegExp(`^([^;]+?) ${escapeRe(suffixOf(key))}$`),
    key,
    params: (t, m) => ({ field: fieldLabel(t, m[1]) }),
  });

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The fixed English suffix of a `{field} …` template, from en. */
import { en } from "./en";
function suffixOf(key: MessageKey): string {
  return en[key].replace("{field} ", "");
}

/** Known Supabase detail translated; unknown detail verbatim (M2). */
function authDetail(t: TranslateFn, detail: string): string {
  const key = AUTH_DETAIL_KEYS[detail];
  return key === undefined ? localizeMessage(t, detail) : t(key);
}

const PATTERNS: Pattern[] = [
  // Specific families first (M1): the generic field patterns below
  // must never shadow these or capture across a "; " join.
  {
    re: /^QA parameter (.+) must be a number$/,
    key: "error.qaParameterNumber",
    params: (t, m) => ({ field: fieldLabel(t, m[1]) }),
  },
  {
    re: /^invalid QA parameter: (.+)$/,
    key: "error.qaInvalidParameter",
    params: (t, m) => ({ detail: localizeMessage(t, m[1]) }),
  },
  {
    re: /^(sign-in|sign-up|sign-out|password-reset|password-update) failed — unknown Auth error$/,
    key: "error.authFailedUnknown",
    params: (_t, m) => ({ operation: m[1] }),
  },
  {
    re: /^(sign-in|sign-up|sign-out|password-reset|password-update) failed: enter a valid email address$/,
    key: "error.authValidEmail",
    params: (_t, m) => ({ operation: m[1] }),
  },
  {
    re: /^(sign-in|sign-up|sign-out|password-reset|password-update) failed: password must be at least 6 characters$/,
    key: "error.authPasswordLength",
    params: (_t, m) => ({ operation: m[1] }),
  },
  {
    re: /^(sign-in|sign-up|sign-out|password-reset|password-update) failed — Auth request failed \((.*)\)$/,
    key: "error.authRequestFailed",
    params: (t, m) => ({
      operation: m[1],
      detail: authDetail(t, m[2]),
    }),
  },
  {
    re: /^(sign-in|sign-up|sign-out|password-reset|password-update) failed: (.+)$/,
    key: "error.authFailedDetail",
    params: (t, m) => ({
      operation: m[1],
      detail: authDetail(t, m[2]),
    }),
  },
  {
    re: /^could not read the session — Auth request failed \((.*)\)$/,
    key: "error.authSessionFailed",
    params: (t, m) => ({ detail: authDetail(t, m[1]) }),
  },
  {
    re: /^permission denied: (.+) requires (.+)$/,
    key: "error.permissionDenied",
    params: (t, m) => ({
      operation: m[1],
      allowed: translateEnumList(t, m[2]),
    }),
  },
  {
    re: /^sync (\S+) (.+): (.+) \[([^\]]+)\]$/,
    key: "error.syncWrapperCode",
    params: (t, m) => ({
      action: m[1],
      where: m[2],
      reason: localizeMessage(t, m[3]),
      code: m[4],
    }),
  },
  {
    re: /^sync (\S+) (.+): (.+)$/,
    key: "error.syncWrapper",
    params: (t, m) => ({
      action: m[1],
      where: m[2],
      reason: localizeMessage(t, m[3]),
    }),
  },
  {
    re: /^(\w+) record (\S+) cannot sync: (.+)$/,
    key: "error.syncCannotSync",
    params: (t, m) => ({
      entity: m[1],
      id: m[2],
      problem: localizeMessage(t, m[3]),
    }),
  },
  {
    re: /^(.+): (\d+) record\(s\), first: (.+)$/,
    key: "error.exportOffenders",
    params: (t, m) => ({
      message: localizeMessage(t, m[1]),
      count: m[2],
      first: m[3],
    }),
  },
  {
    re: /^points that cannot be converted from (\S+) to (\S+): (\d+) record\(s\), first: (.+) — (.+)$/,
    key: "error.exportCannotConvertPoints",
    params: (t, m) => ({
      source: m[1],
      target: m[2],
      count: m[3],
      first: m[4],
      detail: localizeMessage(t, m[5]),
    }),
  },
  {
    re: /^could not read file "([^"]+)": (.+)$/,
    key: "error.importCouldNotReadFile",
    params: (t, m) => ({ file: m[1], detail: localizeMessage(t, m[2]) }),
  },
  {
    re: /^column "([^"]+)" is bound twice — to "([^"]+)" and "([^"]+)" \(§4\.2\)$/,
    key: "error.importColumnBoundTwiceName",
    params: (t, m) => ({
      name: m[1],
      first: fieldLabel(t, m[2]),
      second: fieldLabel(t, m[3]),
    }),
  },
  {
    re: /^column #(\d+) is bound twice — to "([^"]+)" and "([^"]+)" \(§4\.2\)$/,
    key: "error.importColumnBoundTwiceIndex",
    params: (t, m) => ({
      index: m[1],
      first: fieldLabel(t, m[2]),
      second: fieldLabel(t, m[3]),
    }),
  },
  {
    re: /^target CRS (\S+) is the dataset CRS — same system, no conversion and no parameters applied; the file carries stored coordinates; identity is not a converted export, so the Egypt 1907 ground-truth block \(D-99\) does not apply$/,
    key: "error.exportIdentityWarningEgypt",
    params: (_t, m) => ({ crs: m[1] }),
  },
  {
    re: /^target CRS (\S+) is the dataset CRS — same system, no conversion and no parameters applied; the file carries stored coordinates$/,
    key: "error.exportIdentityWarning",
    params: (_t, m) => ({ crs: m[1] }),
  },
  field("error.fieldFinite"),
  field("error.fieldRequiredNonEmpty"),
  field("error.fieldNonEmptyWhenPresent"),
  field("error.fieldStringWhenPresent"),
  field("error.fieldRequiredUuid"),
  field("error.fieldValidUuidWhenPresent"),
  field("error.fieldValidUuid"),
  field("error.fieldNonNegativeInt"),
  field("error.fieldNonNegativeFinite"),
  field("error.fieldNumber"),
  field("error.fieldPositive"),
  field("error.fieldRequired"),
  {
    re: /^row (\d+): code is empty$/,
    key: "error.rowCodeEmpty",
    params: (_t, m) => ({ row: m[1] }),
  },
  {
    re: /^row (\d+): (\w+) column is missing$/,
    key: "error.rowFieldColumnMissing",
    params: (t, m) => ({ row: m[1], field: fieldLabel(t, m[2]) }),
  },
  {
    re: /^row (\d+): (\w+) "(.*)" is not a number$/,
    key: "error.rowFieldNotNumber",
    params: (t, m) => ({ row: m[1], field: fieldLabel(t, m[2]), value: m[3] }),
  },
  {
    re: /^row (\d+): (\w+) is empty$/,
    key: "error.rowFieldEmpty",
    params: (t, m) => ({ row: m[1], field: fieldLabel(t, m[2]) }),
  },
  {
    re: /^row (\d+) has (\d+) fields — XYZ rows need (\d+) fields \(§4\.5\)$/,
    key: "error.rowXyzFields",
    params: (_t, m) => ({ row: m[1], count: m[2], expected: m[3] }),
  },
  {
    re: /^row (\d+): no code column — the row is rejected; choose prefix generation to import codeless rows \(§4\.4\)$/,
    key: "error.rowNoCode",
    params: (_t, m) => ({ row: m[1] }),
  },
  {
    re: /^code "(.*)" already exists in this Dataset \(codes must be unique within a Dataset, D-07\)$/,
    key: "error.codeExistsDataset",
    params: (_t, m) => ({ code: m[1] }),
  },
  {
    re: /^column "(.*)" was ignored \(§4\.2\)$/,
    key: "error.columnIgnoredName",
    params: (_t, m) => ({ name: m[1] }),
  },
  {
    re: /^column #(\d+) was ignored \(§4\.2\)$/,
    key: "error.columnIgnoredIndex",
    params: (_t, m) => ({ index: m[1] }),
  },
  {
    re: /^(\w+) is not mapped to any column — bind it before preview \(§4\.2\)$/,
    key: "error.fieldNotMapped",
    params: (t, m) => ({ field: fieldLabel(t, m[1]) }),
  },
  {
    re: /^(\w+) maps to header "(.*)", but the file has no header row$/,
    key: "error.fieldMapsNoHeader",
    params: (t, m) => ({ field: fieldLabel(t, m[1]), name: m[2] }),
  },
  {
    re: /^(\w+) maps to header "(.*)", which the file does not have$/,
    key: "error.fieldMapsMissingHeader",
    params: (t, m) => ({ field: fieldLabel(t, m[1]), name: m[2] }),
  },
  {
    re: /^Validating (\d+) rows…$/,
    key: "error.validatingRows",
    params: (_t, m) => ({ count: m[1] }),
  },
  {
    re: /^Committing (\d+) points…$/,
    key: "error.committingPoints",
    params: (_t, m) => ({ count: m[1] }),
  },
  {
    re: /^point code "(.*)" not found in dataset (\S+)$/,
    key: "error.pointCodeNotFound",
    params: (_t, m) => ({ code: m[1], dataset: m[2] }),
  },
  {
    re: /^failed to load projects: ([\s\S]+)$/,
    key: "error.failedToLoadProjects",
    params: (t, m) => ({ detail: localizeMessage(t, m[1]) }),
  },
  {
    re: /^saved project (\S+) is no longer available to you$/,
    key: "error.savedProjectUnavailable",
    params: (_t, m) => ({ id: m[1] }),
  },
];


/**
 * Translate raw enum/field params captured by a pattern (m1):
 * role/entity/status/kind/format/fn/validationStatus/… by param
 * name, field labels, enum lists, and nested detail messages
 * recursively. Values outside every map (user content, unknown
 * enums) pass through raw; translate() bidi-isolates them in
 * Arabic. English values equal the raw text, so English output
 * stays byte-identical.
 */
function translateParams(
  t: TranslateFn,
  params: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(params)) {
    const key = PARAM_VALUE_KEYS[name]?.[value];
    if (key !== undefined) {
      out[name] = t(key);
    } else if (name === "field") {
      out[name] = fieldLabel(t, value);
    } else if (name === "values" || name === "allowed") {
      out[name] = translateEnumList(t, value);
    } else if (
      name === "detail" ||
      name === "reason" ||
      name === "problem" ||
      name === "errors"
    ) {
      out[name] = localizeMessage(t, value);
    } else {
      out[name] = value;
    }
  }
  return out;
}

/** Localized rendering, or null when no key matches the message. */
function localizeOne(t: TranslateFn, message: string): string | null {
  const exact = EXACT[message];
  if (exact !== undefined) {
    return stripDecisionCodes(t(exact));
  }
  for (const pattern of [...PATTERNS, ...MORE_PATTERNS]) {
    const match = message.match(pattern.re);
    if (match !== null) {
      // Wrapper patterns embed the raw message as a param, so
      // strip decision codes from the rendered result too.
      return stripDecisionCodes(
        t(pattern.key, translateParams(t, pattern.params(t, match))),
      );
    }
  }
  return null;
}

/**
 * Segment a `"; "`-joined message list (M1). A joined list must
 * localize part by part — a whole-string pattern must never
 * capture across the join — yet a single message may itself
 * contain `"; "` (a file name like `a; b.csv`, the identity
 * warning). So: find a partition of the `"; "`-separated parts
 * into two or more segments that each localize on their own,
 * preferring the most segments (the finest true split); a file
 * name containing `"; "` rejoins into its one segment because its
 * fragments do not localize alone. Returns null when no such
 * partition exists (a single message, or unmatched parts).
 */
function segmentJoined(t: TranslateFn, message: string): string | null {
  const parts = message.split("; ");
  // best[i] = localized rendering of parts[i..] with the most
  // segments, or null. Segments are contiguous part ranges.
  const best: (string | null)[] = new Array(parts.length + 1).fill(null);
  const bestCount: number[] = new Array(parts.length + 1).fill(-1);
  best[parts.length] = "";
  bestCount[parts.length] = 0;
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    for (let j = i + 1; j <= parts.length; j += 1) {
      if (best[j] === null) continue;
      const segment = parts.slice(i, j).join("; ");
      const localized = localizeOne(t, segment);
      if (localized === null) continue;
      const count = 1 + bestCount[j];
      if (count > bestCount[i]) {
        bestCount[i] = count;
        best[i] =
          j === parts.length ? localized : `${localized}; ${best[j]}`;
      }
    }
  }
  return bestCount[0] >= 2 ? best[0] : null;
}

/**
 * Localize one data-layer message for display. Exact messages win
 * first; then a `"; "`-joined list is segmented part by part
 * (M1); then a single message containing `"; "` matches whole;
 * unmatched parts pass through verbatim, so the English output is
 * always identical to the input.
 */
export function localizeMessage(t: TranslateFn, message: string): string {
  const exact = EXACT[message];
  if (exact !== undefined) {
    return stripDecisionCodes(t(exact));
  }
  if (message.includes("; ")) {
    const segmented = segmentJoined(t, message);
    if (segmented !== null) {
      return segmented;
    }
  }
  const whole = localizeOne(t, message);
  if (whole !== null) {
    return whole;
  }
  if (!message.includes("; ")) {
    // Unmatched: shown verbatim, minus internal decision codes.
    return stripDecisionCodes(message);
  }
  return message
    .split("; ")
    .map((part) => localizeOne(t, part) ?? stripDecisionCodes(part))
    .join("; ");
}

/** Localize a Result error list and join for display. */
export function localizeMessages(
  t: TranslateFn,
  messages: readonly string[],
): string {
  return messages.map((message) => localizeMessage(t, message)).join("; ");
}

/**
 * Localize a named refusal: translated message plus the fixed
 * error code in parentheses (FR-06), unless already present.
 */
export function localizeNamed(
  t: TranslateFn,
  code: string,
  message: string,
): string {
  const localized = localizeMessage(t, message);
  return localized.includes(code) ? localized : `${localized} (${code})`;
}
