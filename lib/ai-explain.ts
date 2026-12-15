/**
 * Deterministic QA explanation — SURVEM-PS-21 (D-289/D-293/D-295).
 * Templates per check id (all 14, PS-06 catalogue) + severity
 * framing, filled ONLY with values copied from the stored
 * QaIssue/QaRun records and cited field-by-field. No verdict is
 * derived or changed here: severity/verdict text comes from the
 * stored typed fields, validated against their closed enums, so
 * malicious free-text in a code/description cannot alter the
 * structure or the judgement (D-303).
 */
import {
  QA_CHECK_IDS,
  QA_CHECK_STATUSES,
  QA_SEVERITIES,
  QA_VERDICTS,
  type QaCheckId,
  type QaIssue,
  type QaRun,
  type QaSeverity,
} from "./qa-types";
import {
  aiEnvelope,
  aiRefusal,
  aiText,
  formatAiValue,
  sanitizeAiFreeText,
  type AiCitation,
  type AiDraftOutput,
  type AiLanguage,
  type AiRefusal,
  type AiText,
} from "./ai-types";

export interface AiCheckTemplate {
  title: AiText;
  meaning: AiText;
  suggestedFix: AiText;
}

/** Exportable template catalogue (UI mirrors as `ai.check.*`). */
export const AI_QA_CHECK_TEMPLATES: Record<QaCheckId, AiCheckTemplate> = {
  "coordinate-range": {
    title: { ar: "إحداثيات خارج النطاق", en: "Coordinates out of range" },
    meaning: {
      ar: "قيمة إحداثي أو منسوب خارج النطاق المعقول لعائلة نظام الإحداثيات، أو غير منتهية — غالبًا خطأ إدخال أو وحدات أو تبديل محاور.",
      en: "A coordinate or elevation is outside the plausible range for the CRS family, or non-finite — usually a typing, unit, or axis-swap error.",
    },
    suggestedFix: {
      ar: "راجع القيم المسجّلة مقابل مصدرها الأصلي قبل أي تعديل؛ لا تصحّح بالتخمين.",
      en: "Check the recorded values against their original source before editing; never correct by guessing.",
    },
  },
  "attribute-completeness": {
    title: { ar: "بيانات وصفية ناقصة", en: "Incomplete attributes" },
    meaning: {
      ar: "نقطة ينقصها وصف أو دقة مسجّلة أو منسوب بينما أغلب النقاط عندها منسوب — ملاحظة توثيق لا حكم هندسي.",
      en: "A point lacks a description, recorded accuracy, or an elevation while most points have one — a documentation note, not an engineering judgement.",
    },
    suggestedFix: {
      ar: "أكمل الوصف/الدقة من سجل الرصد الأصلي إن وُجد، أو اتركها موثّقة كنقص معلوم.",
      en: "Complete description/accuracy from the original observation record if it exists, or leave it documented as a known gap.",
    },
  },
  "duplicate-proximity": {
    title: { ar: "نقاط متقاربة جدًا", en: "Points very close together" },
    meaning: {
      ar: "مجموعة نقاط داخل نصف قطر التقارب المعلَن من بعضها — قد تكون تكرارًا لنفس النقطة أو نقاطًا حقيقية متقاربة.",
      en: "A cluster of points lies within the declared proximity radius of each other — possibly duplicates of one point, or genuinely close points.",
    },
    suggestedFix: {
      ar: "قارن الأكواد والأوصاف ومصدر كل نقطة؛ الأرشفة قرار بشري، لا تحذف تلقائيًا.",
      en: "Compare codes, descriptions, and each point's source; archiving is a human decision, never automatic.",
    },
  },
  "z-outlier": {
    title: { ar: "منسوب شاذ", en: "Elevation outlier" },
    meaning: {
      ar: "منسوب بعيد إحصائيًا عن وسيط مجموعته (درجة z معدّلة فوق الحد) — قد يكون خطأ رصد/إدخال أو تضاريس حقيقية.",
      en: "An elevation is statistically far from its group's median (modified z-score above the threshold) — possibly a survey/entry error or real terrain.",
    },
    suggestedFix: {
      ar: "تحقق من الرصد الأصلي ومن نوع الارتفاع؛ إن كان حقيقيًا وثّقه واعترف بالمشكلة بدل تعديل الرقم.",
      en: "Verify against the original observation and height kind; if real, document and acknowledge instead of editing the number.",
    },
  },
  "height-kind-mix": {
    title: { ar: "خلط أنواع الارتفاع", en: "Mixed height kinds" },
    meaning: {
      ar: "المجموعة فيها مناسيب من أكثر من نوع ارتفاع (أورثومتري/إليبسويدي/غير معروف) — مقارنتها أو طرحها من بعضها غير آمن.",
      en: "The dataset mixes height kinds (orthometric/ellipsoidal/unknown) — comparing or subtracting them is unsafe.",
    },
    suggestedFix: {
      ar: "حدّد نوع كل منسوب من مصدره؛ لا توحّد الأنواع بافتراض.",
      en: "Determine each elevation's kind from its source; never unify kinds by assumption.",
    },
  },
  "traverse-closure": {
    title: { ar: "إغلاق ترافيرس", en: "Traverse closure" },
    meaning: {
      ar: "خطأ إغلاق زاوي أو خطي لتشغيل ترافيرس محفوظ تجاوز حد السماحية المعلَن، أو لم يُفحص الإغلاق الزاوي.",
      en: "A stored traverse run's angular or linear misclosure exceeded the declared tolerance, or angular closure was not checked.",
    },
    suggestedFix: {
      ar: "راجع أرصاد المحطات وإعدادات التشغيل؛ إعادة الحساب بتشغيل جديد، لا تعديل للحكم المحفوظ.",
      en: "Review station observations and run settings; recompute as a new run, never edit the stored verdict.",
    },
  },
  "accuracy-verdict": {
    title: { ar: "دقة مسجّلة", en: "Recorded accuracy" },
    meaning: {
      ar: "سيجما مسجّلة تجاوزت الحد المعلَن، أو ناقصة/غير صالحة فلم تُحكم الدقة كاملة — النقص معلَن لا يمر كنجاح.",
      en: "A recorded sigma exceeded the declared limit, or is missing/invalid so accuracy was not fully judged — the gap is declared, never passed silently.",
    },
    suggestedFix: {
      ar: "ارجع لتقرير الرصد الأصلي لقيم السيجما؛ نقطة بلا دقة موثّقة لا تُقدَّم كدقيقة.",
      en: "Go back to the original survey report for sigma values; a point without documented accuracy must not be presented as accurate.",
    },
  },
  "unit-crs": {
    title: { ar: "نظام إحداثيات/وحدات", en: "CRS / units consistency" },
    meaning: {
      ar: "نظام إحداثيات المجموعة غير معلَن أو غير معروف، أو نظام نقطة يختلف عن نظام مجموعتها — فحص اتساق لا تحويل.",
      en: "The dataset CRS is undeclared or unknown, or a point's CRS differs from its dataset's — a consistency check, never a conversion.",
    },
    suggestedFix: {
      ar: "أعلن نظام الإحداثيات الصحيح من مصدر البيانات قبل أي تصدير أو تحويل.",
      en: "Declare the correct CRS from the data source before any export or conversion.",
    },
  },
  "observation-consistency": {
    title: { ar: "اتساق الأرصاد", en: "Observation consistency" },
    meaning: {
      ar: "رصد يشير لنقطة غير موجودة/مؤرشفة، أو قيمه ينقصها مفاتيح مطلوبة لطريقته أو فيها قيم غير منتهية.",
      en: "An observation points at a missing/archived point, or its values lack keys required for its method or contain non-finite values.",
    },
    suggestedFix: {
      ar: "طابق كود الهدف مع النقاط النشطة وراجع قيم الرصد من مصدرها؛ لا تخترع قيمًا ناقصة.",
      en: "Match the target code against active points and check values at their source; never invent missing values.",
    },
  },
  "leveling-closure": {
    title: { ar: "إغلاق ميزانية", en: "Leveling closure" },
    meaning: {
      ar: "خطأ إغلاق تشغيل ميزانية محفوظ تجاوز حد السماحية المعلَن، أو بيانات التشغيل غير صالحة للحكم.",
      en: "A stored leveling run's misclosure exceeded the declared tolerance limit, or the run data is invalid for judging.",
    },
    suggestedFix: {
      ar: "راجع قراءات الرواجع والأماميات والمسافات؛ تشغيل جديد بعد التصحيح الموثّق.",
      en: "Review backsight/foresight readings and distances; a new run after a documented correction.",
    },
  },
  "asbuilt-deviation": {
    title: { ar: "انحراف تنفيذي (As-Built)", en: "As-built deviation" },
    meaning: {
      ar: "نقطة منفّذة انحرفت عن التصميم فوق السماحية، أو تشغيل التوقيع بلا مطابقات/بياناته غير صالحة.",
      en: "An as-built point deviates from design beyond tolerance, or the stakeout run has no matches / invalid data.",
    },
    suggestedFix: {
      ar: "تحقق ميدانيًا من النقطة ومن ربط التصميم قبل قرار قبول/إعادة تنفيذ — القرار هندسي بشري.",
      en: "Verify the point and the design link in the field before any accept/rework decision — that decision is human and engineering.",
    },
  },
  "surface-coverage": {
    title: { ar: "تغطية سطح", en: "Surface coverage" },
    meaning: {
      ar: "أحدث سطح استبعد نسبة عالية من نقاط إدخاله، أو بُني على نسخة مجموعة أقدم من الحالية، أو بياناته غير صالحة.",
      en: "The latest surface excluded a high share of its input points, was built on an older dataset version, or its data is invalid.",
    },
    suggestedFix: {
      ar: "راجع أسباب الاستبعاد ونسخة المجموعة؛ أعد بناء السطح على النسخة الحالية إن تغيّرت البيانات.",
      en: "Review exclusion reasons and the dataset version; rebuild the surface on the current version if data changed.",
    },
  },
  "volume-consistency": {
    title: { ar: "اتساق كميات", en: "Volume consistency" },
    meaning: {
      ar: "أحدث حساب كميات مبني على نسخ مجموعات تغيّرت، أو طرف غير معتمد، أو أساس ارتفاع غير معروف.",
      en: "The latest volume rests on dataset versions that moved, an unapproved side, or an unknown height basis.",
    },
    suggestedFix: {
      ar: "لا تعتمد كمية على نسخ قديمة؛ أعد الحساب بعد استقرار واعتماد الطرفين.",
      en: "Do not rely on a quantity from stale versions; recompute after both sides settle and are approved.",
    },
  },
  "field-handoff": {
    title: { ar: "تسليم ميداني", en: "Field handoff" },
    meaning: {
      ar: "مهمة جاهزة للتسليم بلا أدلة فحص/نقاط، أو فحص خارج السماحية بلا تعليق، أو ملاحظة يتيمة بلا ربط.",
      en: "A task is ready for handoff without check/point evidence, a check is outside tolerance without a comment, or a note is orphaned.",
    },
    suggestedFix: {
      ar: "أكمل الأدلة أو التعليق التفسيري قبل التسليم؛ التسليم بلا دليل لا يُعتمد.",
      en: "Complete the evidence or explanatory comment before handoff; handoff without evidence must not be approved.",
    },
  },
};

export const AI_SEVERITY_LABELS: Record<QaSeverity, AiText> = {
  error: { ar: "خطأ — تجاوز/حكم سلبي", en: "Error — exceedance / negative verdict" },
  warning: { ar: "تحذير — اشتباه يستحق المراجعة", en: "Warning — suspicion worth review" },
  info: { ar: "معلومة — نقص توثيق", en: "Info — documentation gap" },
};

export interface AiQaIssueExplanation extends AiDraftOutput {
  ok: true;
  issueId: string;
  checkId: QaCheckId;
  severity: QaSeverity;
  title: string;
  lines: string[];
  suggestedFix: string;
}

function isCheckId(value: string): value is QaCheckId {
  return (QA_CHECK_IDS as readonly string[]).includes(value);
}
function isSeverity(value: string): value is QaSeverity {
  return (QA_SEVERITIES as readonly string[]).includes(value);
}

/** Explain one stored issue. Runtime-invalid check/severity
 * (corrupt/forged record) is a named refusal, never a guess. */
export function explainQaIssue(
  issue: QaIssue,
  language: AiLanguage,
): AiQaIssueExplanation | AiRefusal {
  if (!isCheckId(issue.checkId) || !isSeverity(issue.severity)) {
    return aiRefusal(
      language,
      "unknown-qa-check",
      {
        ar: "فحص أو خطورة غير معروفة في السجل — لا شرح مخترع.",
        en: "Unknown check or severity on the record — no invented explanation.",
      },
      QA_CHECK_IDS.map((id) => ({ ar: id, en: id })),
    );
  }
  const template = AI_QA_CHECK_TEMPLATES[issue.checkId];
  const citations: AiCitation[] = [
    { recordKind: "qaIssue", recordId: issue.id, field: "checkId", value: issue.checkId },
    { recordKind: "qaIssue", recordId: issue.id, field: "severity", value: issue.severity },
    { recordKind: "qaIssue", recordId: issue.id, field: "status", value: issue.status },
  ];
  const lines: string[] = [
    `${aiText(AI_SEVERITY_LABELS[issue.severity], language)} — ${aiText(template.meaning, language)}`,
  ];
  // Affected records: codes are untrusted free-text (D-303) —
  // sanitized in prose, cited verbatim as data.
  const affectedText = issue.affected
    .slice(0, 10)
    .map((a) => {
      if (a.id !== undefined) {
        citations.push({
          recordKind: a.kind,
          recordId: a.id,
          field: "code",
          value: a.code ?? null,
        });
      }
      return a.code !== undefined
        ? `${a.kind} «${sanitizeAiFreeText(a.code)}»`
        : a.kind;
    })
    .join(language === "ar" ? "، " : ", ");
  if (affectedText.length > 0) {
    lines.push(
      `${language === "ar" ? "السجلات المتأثرة" : "Affected records"}: ${affectedText}`,
    );
  }
  // Every measured value is quoted exactly and cited (FR-01).
  // Keys are untrusted too (M3): sanitized before they reach
  // prose or a citation field, and entries are capped with the
  // omission declared — a forged map cannot flood the draft.
  const measuredKeys = Object.keys(issue.measured).sort();
  for (const key of measuredKeys.slice(0, 20)) {
    const value = issue.measured[key];
    const scalar: string | number | boolean | null =
      typeof value === "object" && value !== null ? value.join(",") : value;
    const safeKey = sanitizeAiFreeText(key, 40).replace(/\s+/g, "_");
    citations.push({
      recordKind: "qaIssue",
      recordId: issue.id,
      field: `measured.${safeKey}`,
      value: scalar,
    });
    lines.push(`${safeKey} = ${formatAiValue(scalar, language)}`);
  }
  if (measuredKeys.length > 20) {
    lines.push(
      language === "ar"
        ? `قيم مقاسة إضافية محذوفة من العرض بسقف معلَن: ${measuredKeys.length - 20}`
        : `Further measured values omitted from display at a declared cap: ${measuredKeys.length - 20}`,
    );
  }
  return {
    ...aiEnvelope(language, citations),
    ok: true,
    issueId: issue.id,
    checkId: issue.checkId,
    severity: issue.severity,
    title: aiText(template.title, language),
    lines,
    suggestedFix: aiText(template.suggestedFix, language),
  };
}

export interface AiQaRunExplanation extends AiDraftOutput {
  ok: true;
  runId: string;
  verdict: QaRun["verdict"];
  lines: string[];
  /** Per-check stored counts (exact totals from the run record). */
  groups: { checkId: QaCheckId; issueCount: number; status: string }[];
}

/** Explain a stored run from its own summary fields — counts and
 * verdict copied from the record, never recounted from issues. */
export function explainQaRun(
  run: QaRun,
  language: AiLanguage,
): AiQaRunExplanation | AiRefusal {
  if (!(QA_VERDICTS as readonly string[]).includes(run.verdict)) {
    return aiRefusal(
      language,
      "unknown-qa-verdict",
      { ar: "حكم تشغيل غير معروف — لا شرح مخترع.", en: "Unknown run verdict — no invented explanation." },
      QA_VERDICTS.map((v) => ({ ar: v, en: v })),
    );
  }
  const ar = language === "ar";
  const citations: AiCitation[] = [
    { recordKind: "qaRun", recordId: run.id, field: "verdict", value: run.verdict },
    { recordKind: "qaRun", recordId: run.id, field: "datasetVersion", value: run.datasetVersion },
    { recordKind: "qaRun", recordId: run.id, field: "issueCounts.error", value: run.issueCounts.error },
    { recordKind: "qaRun", recordId: run.id, field: "issueCounts.warning", value: run.issueCounts.warning },
    { recordKind: "qaRun", recordId: run.id, field: "issueCounts.info", value: run.issueCounts.info },
  ];
  const lines = [
    ar
      ? `حكم المحرك المحفوظ: ${run.verdict} على نسخة مجموعة ${run.datasetVersion} — المساعد يشرحه ولا يغيّره.`
      : `Stored engine verdict: ${run.verdict} on dataset version ${run.datasetVersion} — the assistant explains it, never changes it.`,
    ar
      ? `المشكلات: أخطاء ${run.issueCounts.error}، تحذيرات ${run.issueCounts.warning}، معلومات ${run.issueCounts.info}.`
      : `Issues: ${run.issueCounts.error} errors, ${run.issueCounts.warning} warnings, ${run.issueCounts.info} info.`,
  ];
  const groups: AiQaRunExplanation["groups"] = [];
  for (const result of run.checkResults) {
    if (!isCheckId(result.checkId) || result.issueCount === 0) continue;
    // Status is prose here: only a closed-enum value may appear.
    const status = (QA_CHECK_STATUSES as readonly string[]).includes(
      result.status,
    )
      ? result.status
      : "unknown";
    groups.push({ checkId: result.checkId, issueCount: result.issueCount, status });
    citations.push({
      recordKind: "qaRun",
      recordId: run.id,
      field: `checkResults.${result.checkId}.issueCount`,
      value: result.issueCount,
    });
    lines.push(
      `${aiText(AI_QA_CHECK_TEMPLATES[result.checkId].title, language)}: ${result.issueCount} (${status})`,
    );
  }
  const skipped = run.checkResults.filter(
    (r) => r.status === "skipped" && isCheckId(r.checkId),
  );
  if (skipped.length > 0) {
    lines.push(
      ar
        ? `فحوص لم تُشغَّل (معلَنة، لا تُحسب ناجحة): ${skipped.map((r) => r.checkId).join("، ")}`
        : `Checks not run (declared, never counted as passed): ${skipped.map((r) => r.checkId).join(", ")}`,
    );
  }
  return { ...aiEnvelope(language, citations), ok: true, runId: run.id, verdict: run.verdict, lines, groups };
}
