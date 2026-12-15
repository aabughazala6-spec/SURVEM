/**
 * AI assistant shared types — SURVEM-PS-21 (D-289–D-308, hybrid
 * approved). Deterministic core only: templates/rules over stored
 * records. The deterministic engines stay the numerical truth
 * (D-289); everything here explains, summarizes, suggests, or
 * translates a query — it never computes an engineering value,
 * never writes, and every output is a marked draft (D-295) whose
 * numbers are copied from a record and cited (FR-01).
 *
 * Record free-text (descriptions, codes, titles, notes) is
 * untrusted input (D-303): it is sanitized + length-capped before
 * it may appear in any generated text, and it can never select a
 * template, a severity, or a verdict — those come only from typed
 * record fields validated against their closed enums.
 */

export const AI_LANGUAGES = ["ar", "en"] as const;
export type AiLanguage = (typeof AI_LANGUAGES)[number];

/** Bilingual template string. Exportable so the UI i18n layer can
 * mirror these as `ai.*` keys without re-deriving wording. */
export interface AiText {
  ar: string;
  en: string;
}

export function aiText(text: AiText, language: AiLanguage): string {
  return text[language];
}

/** Draft marking carried by EVERY assistant output (D-295/FR-02). */
export const AI_DRAFT_LABEL: AiText = {
  ar: "مُولَّد — مسودة شرح، ليست سجلًا هندسيًا",
  en: "Generated — draft explanation, not an engineering record",
};

/** One cited fact: the record it came from and the exact stored
 * value. `value` is copied verbatim, never recomputed/rounded. */
export interface AiCitation {
  recordKind: string;
  recordId: string;
  field: string;
  value: string | number | boolean | null;
}

/** Envelope every deterministic-core output shares. */
export interface AiDraftOutput {
  /** Always true — generated text is a draft (D-295). */
  draft: true;
  draftLabel: string;
  /** This core is template/rule based; a cloud layer, if enabled,
   * must declare itself differently and never reuse this mark. */
  generatedBy: "deterministic";
  language: AiLanguage;
  citations: AiCitation[];
}

export function aiEnvelope(
  language: AiLanguage,
  citations: AiCitation[],
): AiDraftOutput {
  return {
    draft: true,
    draftLabel: aiText(AI_DRAFT_LABEL, language),
    generatedBy: "deterministic",
    language,
    citations,
  };
}

/** Named refusal (D-296/FR-05): unsupported input is refused by
 * name with what IS supported — never an invented answer. */
export interface AiRefusal extends AiDraftOutput {
  ok: false;
  code: string;
  message: string;
  supported: string[];
}

export function aiRefusal(
  language: AiLanguage,
  code: string,
  message: AiText,
  supported: readonly AiText[],
): AiRefusal {
  return {
    ...aiEnvelope(language, []),
    ok: false,
    code,
    message: aiText(message, language),
    supported: supported.map((s) => aiText(s, language)),
  };
}

/** Declared caps for untrusted free-text in generated output. */
export const AI_FREE_TEXT_MAX = 80;

/**
 * Sanitize untrusted record text for interpolation into a template
 * (D-303): strip control chars/newlines (no line-structure
 * injection), strip fence markers (no context-fence breakout),
 * collapse whitespace, cap length with a declared ellipsis.
 * The result is data inside a sentence — it cannot add lines,
 * headings, or instructions of its own.
 */
export function sanitizeAiFreeText(
  raw: string,
  maxLength: number = AI_FREE_TEXT_MAX,
): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    // Fence markers AND the fence token itself: record text must
    // never be able to forge a context-fence boundary (D-303).
    .replace(/SURVEM_RECORD_DATA/gi, " ")
    .replace(/<{2,}|>{2,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength)}…`;
}

/**
 * Format a stored value for display: exact copy, Western digits
 * (D-127/D-298), no rounding — a rounded copy would no longer be
 * the cited value. Non-finite numbers are declared, not printed
 * as if they were measurements.
 */
export function formatAiValue(
  value: string | number | boolean | null,
  language: AiLanguage,
): string {
  if (value === null) return language === "ar" ? "غير مسجّل" : "not recorded";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "non-finite";
  }
  if (typeof value === "boolean") {
    return value
      ? language === "ar"
        ? "نعم"
        : "yes"
      : language === "ar"
        ? "لا"
        : "no";
  }
  return sanitizeAiFreeText(value);
}

/** Fill `{name}` placeholders in a template. Values must already
 * be formatted/sanitized by the caller; unknown placeholders are
 * left visible rather than silently dropped. */
export function fillAiTemplate(
  template: string,
  values: Readonly<Record<string, string>>,
): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (whole, key: string) =>
    key in values ? values[key] : whole,
  );
}

// ---------------------------------------------------------------------------
// Uncited numeric claims (FR-01 / M7)
// ---------------------------------------------------------------------------

export interface AiNumberToken {
  /** As written in the text (Western or Arabic-Indic digits). */
  raw: string;
  value: number;
}

/**
 * Deterministic number extraction from generated text. Handles
 * Western + Arabic-Indic digits, thousands separators, decimal
 * point/comma-Arabic, sign, and exponent. Digits embedded in an
 * identifier/code (P101, utm-36n, a hash) are NOT claims and are
 * skipped; bracketed citation ids and leading list numbering
 * ("1. …") are structural, not claims, and are stripped first.
 * Declared limits: spelled-out numbers ("three") and derived
 * values that coincidentally equal a cited value are not
 * detectable this way — the flag is a floor, not a proof.
 */
export function extractAiNumbers(text: string): AiNumberToken[] {
  const cleaned = text
    .replace(/\[[A-Za-z0-9._:-]{1,128}\]/g, " ")
    .replace(/^[ \t]*[0-9٠-٩۰-۹]+[.)][ \t]+/gm, " ");
  const pattern =
    /(?<![\p{L}\p{N}_])([+-]?)([0-9٠-٩۰-۹][0-9٠-٩۰-۹,٬]*(?:[.٫][0-9٠-٩۰-۹]+)?(?:[eE][+-]?[0-9]+)?)/gu;
  const tokens: AiNumberToken[] = [];
  for (const match of cleaned.matchAll(pattern)) {
    const [whole, sign, digits] = match;
    // A "-" glued to a preceding digit is a range (5-10), not a
    // sign: the lookbehind cannot see past the sign itself.
    const before = match.index > 0 ? cleaned[match.index - 1] : "";
    // Digits glued to an identifier by a hyphen (utm-36n,
    // qa-issue-12) are part of the identifier, not a claim.
    if (
      sign === "" &&
      before === "-" &&
      match.index > 1 &&
      /\p{L}/u.test(cleaned[match.index - 2])
    ) {
      continue;
    }
    const effectiveSign =
      sign === "-" && /[0-9٠-٩۰-۹]/.test(before) ? "" : sign;
    const normalized = digits
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/[,٬]/g, "")
      .replace(/٫/g, ".");
    const value = Number(`${effectiveSign}${normalized}`);
    if (Number.isFinite(value)) {
      tokens.push({ raw: whole, value });
    }
  }
  return tokens;
}

/**
 * Numbers in generated text that match NO cited value (FR-01:
 * a number without a source is a defect, flagged visibly).
 * Matching is exact up to float representation (0.090 = 0.09);
 * a rounded or unit-converted copy does NOT match and is
 * flagged, because it is no longer the cited value. Deduped by
 * value, first written form kept, order of appearance.
 */
export function findUncitedAiNumbers(
  text: string,
  citedValues: readonly number[],
): AiNumberToken[] {
  const uncited: AiNumberToken[] = [];
  for (const token of extractAiNumbers(text)) {
    const cited = citedValues.some(
      (value) =>
        Number.isFinite(value) &&
        Math.abs(value - token.value) <=
          1e-9 * Math.max(1, Math.abs(value), Math.abs(token.value)),
    );
    if (!cited && !uncited.some((u) => u.value === token.value)) {
      uncited.push(token);
    }
  }
  return uncited;
}
