/**
 * Deterministic report summary — SURVEM-PS-21 (D-293/D-295,
 * D-153 zero-recompute). Every number/word below is copied from
 * the stored ReportRecord and cited. The report content model
 * itself is never stored (PS-13 D-71 pattern — only its hash
 * is), so its summary entries reach here only as
 * hash-verified regeneration: the caller rebuilds the model
 * deterministically and passes the entries ONLY on an exact
 * content-hash match against the stored record, which proves
 * them identical to the generated report's. On mismatch (or
 * when no entries are supplied) they are withheld and the
 * narrower register-record-only scope is declared in the
 * output — never silently presented as a full report summary.
 * No number is recomputed into a new value, re-derived, or
 * rounded; the summary is a draft outside the report (D-307)
 * and is never written back.
 */
import {
  REPORT_TYPES,
  type ReportRecord,
  type ReportSummaryEntry,
  type ReportType,
} from "./report-types";
import { translatorFor } from "./i18n";
import { reportCellText, reportSummaryLabel } from "./i18n/report-labels";
import {
  aiEnvelope,
  aiRefusal,
  formatAiValue,
  sanitizeAiFreeText,
  type AiCitation,
  type AiDraftOutput,
  type AiLanguage,
  type AiRefusal,
  type AiText,
} from "./ai-types";

export const AI_REPORT_TYPE_LABELS: Record<ReportType, AiText> = {
  "coordinate-table": { ar: "جدول إحداثيات", en: "Coordinate table" },
  qa: { ar: "تقرير QA/QC", en: "QA/QC report" },
  traverse: { ar: "تقرير ترافيرس", en: "Traverse report" },
  leveling: { ar: "تقرير ميزانية", en: "Leveling report" },
  stakeout: { ar: "تقرير انحرافات تنفيذية", en: "As-built deviation report" },
  surface: { ar: "تقرير سطح", en: "Surface report" },
  volume: { ar: "تقرير كميات", en: "Quantities (volume) report" },
  "field-day": { ar: "تقرير يوم ميداني/تسليم", en: "Field day / handoff report" },
  "point-cloud": { ar: "تقرير سحابة نقاط", en: "Point-cloud report" },
};

/**
 * The generated report's summary entries as the caller could
 * (or could not) prove them. `verified` means deterministic
 * regeneration reproduced the stored content hash exactly, so
 * the entries are the generated report's own (final formatted
 * text, D-152). `unavailable` means they could not be proven
 * and must be withheld: `content-changed` = current data no
 * longer regenerates the stored hash; `regeneration-failed` =
 * the rebuild itself failed. There is deliberately no
 * unverified-entries variant.
 */
export type AiStoredReportSummary =
  | { kind: "verified"; entries: readonly ReportSummaryEntry[] }
  | { kind: "unavailable"; reason: "content-changed" | "regeneration-failed" };

export interface AiReportSummary extends AiDraftOutput {
  ok: true;
  reportId: string;
  reportType: ReportType;
  /** Whether generated summary entries are included, withheld,
   * or were never supplied — mirrored in `lines` for the user. */
  storedSummaryStatus: "verified" | "unavailable" | "not-supplied";
  lines: string[];
}

/** Declared cap on quoted summary entries (builders emit ~20). */
export const AI_SUMMARY_ENTRY_CAP = 50;

/**
 * Summarize a stored report record. Verified entries are quoted
 * verbatim (label/enum tokens resolved for display in the
 * assistant language, citations carry the stored raw text),
 * never recomputed from source records into new values.
 */
export function summarizeReportRecord(
  record: ReportRecord,
  language: AiLanguage,
  storedSummary?: AiStoredReportSummary,
): AiReportSummary | AiRefusal {
  if (!(REPORT_TYPES as readonly string[]).includes(record.reportType)) {
    return aiRefusal(
      language,
      "unknown-report-type",
      { ar: "نوع تقرير غير معروف — لا تلخيص مخترع.", en: "Unknown report type — no invented summary." },
      REPORT_TYPES.map((t) => ({ ar: t, en: t })),
    );
  }
  const ar = language === "ar";
  const citations: AiCitation[] = [];
  const cite = (field: string, value: AiCitation["value"]): void => {
    citations.push({ recordKind: "report", recordId: record.id, field, value });
  };
  const typeLabel = AI_REPORT_TYPE_LABELS[record.reportType][language];
  cite("reportType", record.reportType);
  cite("datasetVersion", record.datasetVersion);
  cite("recordCount", record.recordCount);
  cite("crs", record.crs);
  cite("language", record.language);
  cite("contentHash", record.contentHash);
  cite("archivedDataset", record.archivedDataset);
  const lines: string[] = [
    ar
      ? `${typeLabel} على نسخة مجموعة ${record.datasetVersion}، يحمل ${record.recordCount} سجلًا، بلغة ${record.language === "ar" ? "العربية" : "الإنجليزية"}.`
      : `${typeLabel} on dataset version ${record.datasetVersion}, carrying ${record.recordCount} records, in ${record.language === "ar" ? "Arabic" : "English"}.`,
    ar
      ? `نظام الإحداثيات المحفوظ: ${formatAiValue(record.crs, language)}. بصمة المحتوى (SHA-256): ${sanitizeAiFreeText(record.contentHash, 64)}`
      : `Stored CRS: ${formatAiValue(record.crs, language)}. Content hash (SHA-256): ${sanitizeAiFreeText(record.contentHash, 64)}`,
  ];
  if (record.sourceRecordId !== null) {
    cite("sourceRecordId", record.sourceRecordId);
    lines.push(
      ar
        ? `مصدره تشغيل محفوظ: ${sanitizeAiFreeText(record.sourceRecordId)} — الأرقام من ذلك التشغيل كما حُفظت.`
        : `Source is a stored run: ${sanitizeAiFreeText(record.sourceRecordId)} — numbers are that run's, as stored.`,
    );
  }
  if (record.archivedDataset) {
    lines.push(
      ar
        ? "وُلّد من مجموعة مؤرشفة (معلَن على السجل) — قراءة تاريخية، لا بيانات حية."
        : "Generated from an archived dataset (declared on the record) — historical reading, not live data.",
    );
  }
  const approval = record.approval;
  if (approval === undefined) {
    lines.push(
      ar
        ? "لا علامة اعتماد على السجل (سابق لميزة الاعتماد) — لا يُقدَّم كمعتمد."
        : "No approval mark on the record (pre-dates approval) — never presented as approved.",
    );
  } else {
    cite("approval.status", approval.status);
    cite("approval.datasetVersion", approval.datasetVersion);
    cite("approval.qaVerdict", approval.qaVerdict);
    lines.push(
      approval.status === "approved"
        ? ar
          ? `علامة الاعتماد عند التوليد: معتمد على نسخة ${formatAiValue(approval.datasetVersion, language)} بحكم QA ${formatAiValue(approval.qaVerdict, language)}.`
          : `Approval mark at generation: approved on version ${formatAiValue(approval.datasetVersion, language)} with QA verdict ${formatAiValue(approval.qaVerdict, language)}.`
        : ar
          ? "علامة الاعتماد عند التوليد: غير معتمد."
          : "Approval mark at generation: unapproved.",
    );
  }
  if (storedSummary?.kind === "verified") {
    const shown = storedSummary.entries.slice(0, AI_SUMMARY_ENTRY_CAP);
    lines.push(
      shown.length === 0
        ? ar
          ? "بنود ملخص التقرير المولَّد: أُعيد توليد النموذج حتميًا وطابق بصمة المحتوى المحفوظة تمامًا، ولم يحمل النموذج بنود ملخص."
          : "Generated report summary entries: deterministic regeneration matched the stored content hash exactly, and the model carried no summary entries."
        : ar
          ? "بنود ملخص التقرير المولَّد (النموذج نفسه غير محفوظ؛ أُعيد توليده حتميًا وثبتت مطابقته لبصمة المحتوى المحفوظة تمامًا):"
          : "Generated report summary entries (the model itself is not stored; deterministic regeneration reproduced the stored content hash exactly, proving these are the generated report's own):",
    );
    const t = translatorFor(language);
    for (const entry of shown) {
      cite(`summary.${entry.label}`, entry.value);
      // Stable label keys resolve via report.summary.*; an
      // unknown key falls back to the raw key, visible.
      const localized = reportSummaryLabel(t, entry.label) as
        | string
        | undefined;
      const label =
        localized === undefined || localized === ""
          ? sanitizeAiFreeText(entry.label)
          : sanitizeAiFreeText(localized);
      lines.push(
        `${label}: ${sanitizeAiFreeText(reportCellText(t, entry.value), 200)}`,
      );
    }
    if (storedSummary.entries.length > shown.length) {
      lines.push(
        ar
          ? `عُرض ${shown.length} من ${storedSummary.entries.length} بند ملخص (سقف معلَن).`
          : `Showing ${shown.length} of ${storedSummary.entries.length} summary entries (declared cap).`,
      );
    }
  } else {
    lines.push(
      storedSummary?.reason === "content-changed"
        ? ar
          ? "بنود ملخص التقرير المولَّد غير متاحة: البيانات الحالية لم تعد تُعيد توليد بصمة المحتوى المحفوظة، فلا يمكن إثبات البنود وتُحجب. هذا تلخيص سجل التسليم فقط — أضيق من تلخيص التقرير الكامل."
          : "Generated report summary entries unavailable: current data no longer regenerates the stored content hash, so the entries cannot be proven and are withheld. This is a register-record summary only — narrower than a full report summary."
        : ar
          ? "بنود ملخص التقرير المولَّد غير متاحة (تعذّر إثباتها بإعادة توليد مطابقة للبصمة المحفوظة). هذا تلخيص سجل التسليم فقط — أضيق من تلخيص التقرير الكامل."
          : "Generated report summary entries unavailable (they could not be proven by hash-matching regeneration). This is a register-record summary only — narrower than a full report summary.",
    );
  }
  lines.push(
    ar
      ? "كل رقم أعلاه منقول من سجل التقرير المحفوظ (وبنود ملخصه المثبتة بالبصمة إن عُرضت) ومستشهَد به — لا قيمة أُعيد حسابها إلى قيمة جديدة."
      : "Every number above is copied from the stored report record (and its hash-verified summary entries, when shown) and cited — no value was recomputed into a new one.",
  );
  return {
    ...aiEnvelope(language, citations),
    ok: true,
    reportId: record.id,
    reportType: record.reportType,
    storedSummaryStatus:
      storedSummary === undefined ? "not-supplied" : storedSummary.kind,
    lines,
  };
}
