/**
 * Structured read-only query + deterministic NL parser —
 * SURVEM-PS-21 (D-296). A question (Arabic/English) is translated
 * to a DECLARED structured query from a closed list, shown to the
 * user, and executed by deterministic code over in-memory record
 * collections the caller already read under the user's own
 * permissions. Results are real records + exact counts, never
 * generated prose. Anything outside the supported patterns is a
 * named refusal listing what is supported — no invented answer.
 * No writes anywhere (D-294).
 */
import {
  QA_CHECK_IDS,
  QA_ISSUE_STATUSES,
  QA_SEVERITIES,
  type QaCheckId,
  type QaIssue,
  type QaIssueStatus,
  type QaRun,
  type QaSeverity,
} from "./qa-types";
import {
  REPORT_TYPES,
  type ReportRecord,
  type ReportType,
} from "./report-types";
import { TASK_STATE_KINDS, type TaskStatus } from "./task-types";
import {
  HEIGHT_KINDS,
  POINT_STATUSES,
  type HeightKind,
  type PointStatus,
  type SurveyPoint,
} from "./types";
import {
  aiEnvelope,
  aiRefusal,
  sanitizeAiFreeText,
  type AiCitation,
  type AiDraftOutput,
  type AiLanguage,
  type AiRefusal,
  type AiText,
} from "./ai-types";

// ---------------------------------------------------------------------------
// Declared structured queries (closed list, D-296)
// ---------------------------------------------------------------------------

export interface AiPointFilter {
  status?: PointStatus;
  heightKind?: HeightKind;
  missingElevation?: boolean;
  missingDescription?: boolean;
}
export interface AiQaIssueFilter {
  checkId?: QaCheckId;
  severity?: QaSeverity;
  status?: QaIssueStatus;
}

export type AiStructuredQuery =
  | ({ kind: "count-points" } & AiPointFilter)
  | ({ kind: "list-points"; limit?: number } & AiPointFilter)
  | ({ kind: "count-qa-issues" } & AiQaIssueFilter)
  | ({ kind: "list-qa-issues"; limit?: number } & AiQaIssueFilter)
  | { kind: "count-tasks"; status?: TaskStatus }
  | { kind: "list-tasks"; status?: TaskStatus; limit?: number }
  | { kind: "latest-qa-verdict" }
  | { kind: "count-reports"; reportType?: ReportType };

export const AI_SUPPORTED_QUERIES: readonly AiText[] = [
  { ar: "عدّ/قائمة النقاط (نشطة/مؤرشفة، بلا منسوب، بلا وصف، حسب نوع الارتفاع)", en: "Count/list points (active/archived, missing elevation/description, by height kind)" },
  { ar: "عدّ/قائمة مشكلات QA (حسب الفحص/الخطورة/الحالة)", en: "Count/list QA issues (by check/severity/status)" },
  { ar: "عدّ/قائمة المهام حسب الحالة (جاهزة للتسليم…)", en: "Count/list tasks by status (ready for handoff…)" },
  { ar: "حكم أحدث تشغيل QA", en: "Latest QA run verdict" },
  { ar: "عدّ التقارير (حسب النوع)", en: "Count reports (by type)" },
];

/** In-memory collections, read by the caller under the user's
 * own read permissions — this layer never fetches. */
export interface AiQueryCollections {
  points: readonly SurveyPoint[];
  qaIssues: readonly QaIssue[];
  qaRuns: readonly QaRun[];
  tasks: readonly { id: string; title: string; status: TaskStatus }[];
  reports: readonly ReportRecord[];
}

export const AI_QUERY_ROW_CAP = 50;

export interface AiQueryRow {
  recordKind: string;
  recordId: string;
  /** Sanitized display label (untrusted text, D-303). */
  label: string;
  citations: AiCitation[];
}

export interface AiQueryResult extends AiDraftOutput {
  ok: true;
  query: AiStructuredQuery;
  /** Exact total matching the query (rows may be capped). */
  count: number;
  rows: AiQueryRow[];
  truncated: boolean;
  /** For latest-qa-verdict: stored verdict text, or null. */
  verdict: string | null;
}

function pointMatches(p: SurveyPoint, f: AiPointFilter): boolean {
  if (f.status !== undefined && p.status !== f.status) return false;
  if (f.heightKind !== undefined && p.heightKind !== f.heightKind) return false;
  if (f.missingElevation === true && p.elevation !== null) return false;
  if (
    f.missingDescription === true &&
    p.description !== undefined &&
    p.description.trim() !== ""
  )
    return false;
  return true;
}
function issueMatches(i: QaIssue, f: AiQaIssueFilter): boolean {
  if (f.checkId !== undefined && i.checkId !== f.checkId) return false;
  if (f.severity !== undefined && i.severity !== f.severity) return false;
  if (f.status !== undefined && i.status !== f.status) return false;
  return true;
}
function capLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return AI_QUERY_ROW_CAP;
  return Math.max(0, Math.min(AI_QUERY_ROW_CAP, Math.floor(limit)));
}

/** Deterministic executor. Input order preserved (caller sorts). */
export function executeAiQuery(
  query: AiStructuredQuery,
  collections: AiQueryCollections,
  language: AiLanguage,
): AiQueryResult {
  let rows: AiQueryRow[] = [];
  let count = 0;
  let verdict: string | null = null;
  switch (query.kind) {
    case "count-points":
    case "list-points": {
      const matched = collections.points.filter((p) => pointMatches(p, query));
      count = matched.length;
      if (query.kind === "list-points") {
        rows = matched.slice(0, capLimit(query.limit)).map((p) => ({
          recordKind: "point",
          recordId: p.id,
          label: sanitizeAiFreeText(p.code),
          citations: [
            { recordKind: "point", recordId: p.id, field: "code", value: p.code },
            { recordKind: "point", recordId: p.id, field: "status", value: p.status },
          ],
        }));
      }
      break;
    }
    case "count-qa-issues":
    case "list-qa-issues": {
      const matched = collections.qaIssues.filter((i) => issueMatches(i, query));
      count = matched.length;
      if (query.kind === "list-qa-issues") {
        rows = matched.slice(0, capLimit(query.limit)).map((i) => ({
          recordKind: "qaIssue",
          recordId: i.id,
          label: `${i.checkId} (${i.severity})`,
          citations: [
            { recordKind: "qaIssue", recordId: i.id, field: "checkId", value: i.checkId },
            { recordKind: "qaIssue", recordId: i.id, field: "severity", value: i.severity },
            { recordKind: "qaIssue", recordId: i.id, field: "status", value: i.status },
          ],
        }));
      }
      break;
    }
    case "count-tasks":
    case "list-tasks": {
      const matched = collections.tasks.filter(
        (t) => query.status === undefined || t.status === query.status,
      );
      count = matched.length;
      if (query.kind === "list-tasks") {
        rows = matched.slice(0, capLimit(query.limit)).map((t) => ({
          recordKind: "task",
          recordId: t.id,
          label: sanitizeAiFreeText(t.title),
          citations: [
            { recordKind: "task", recordId: t.id, field: "title", value: t.title },
            { recordKind: "task", recordId: t.id, field: "status", value: t.status },
          ],
        }));
      }
      break;
    }
    case "latest-qa-verdict": {
      const latest = [...collections.qaRuns].sort(
        (a, b) => b.computedAt - a.computedAt || b.createdAt - a.createdAt,
      )[0];
      count = latest === undefined ? 0 : 1;
      verdict = latest?.verdict ?? null;
      if (latest !== undefined) {
        rows = [
          {
            recordKind: "qaRun",
            recordId: latest.id,
            label: sanitizeAiFreeText(latest.name),
            citations: [
              { recordKind: "qaRun", recordId: latest.id, field: "verdict", value: latest.verdict },
              { recordKind: "qaRun", recordId: latest.id, field: "datasetVersion", value: latest.datasetVersion },
            ],
          },
        ];
      }
      break;
    }
    case "count-reports": {
      count = collections.reports.filter(
        (r) => query.reportType === undefined || r.reportType === query.reportType,
      ).length;
      break;
    }
  }
  return {
    ...aiEnvelope(language, rows.flatMap((r) => r.citations)),
    ok: true,
    query,
    count,
    rows,
    truncated: count > rows.length && query.kind.startsWith("list-"),
    verdict,
  };
}

// ---------------------------------------------------------------------------
// Deterministic NL parser (declared patterns only)
// ---------------------------------------------------------------------------

export interface AiParsedQuery extends AiDraftOutput {
  ok: true;
  query: AiStructuredQuery;
  /** Human-readable restatement shown before execution (D-296). */
  understoodAs: string;
}

const CHECK_KEYWORDS: readonly { checkId: QaCheckId; words: readonly string[] }[] = [
  { checkId: "duplicate-proximity", words: ["duplicate", "مكررة", "متقاربة", "تكرار"] },
  { checkId: "z-outlier", words: ["outlier", "شاذ", "شاذة"] },
  { checkId: "asbuilt-deviation", words: ["as-built", "asbuilt", "انحراف", "بره السماحية", "برّه السماحية", "خارج السماحية"] },
  { checkId: "traverse-closure", words: ["traverse", "ترافيرس"] },
  { checkId: "leveling-closure", words: ["leveling", "ميزانية"] },
  { checkId: "accuracy-verdict", words: ["accuracy", "sigma", "دقة", "سيجما"] },
  { checkId: "height-kind-mix", words: ["height kind", "نوع الارتفاع", "أنواع الارتفاع"] },
  { checkId: "coordinate-range", words: ["out of range", "خارج النطاق"] },
  { checkId: "attribute-completeness", words: ["incomplete", "ناقصة البيانات"] },
  { checkId: "unit-crs", words: ["crs", "نظام الإحداثيات"] },
  { checkId: "observation-consistency", words: ["observation", "أرصاد", "رصد"] },
  { checkId: "surface-coverage", words: ["surface", "سطح"] },
  { checkId: "volume-consistency", words: ["volume", "كميات"] },
  { checkId: "field-handoff", words: ["handoff", "تسليم ميداني"] },
];

function normalizeQuestion(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[ً-ٰٟ]/g, "")
    .toLowerCase()
    .trim();
}
const has = (q: string, ...words: string[]): boolean =>
  words.some((w) => q.includes(w));

/**
 * Parse a supported Arabic/English question. Pattern order is
 * declared: verdict → QA issues → tasks → reports → points.
 * Write/approval/computation requests are refused by name
 * (D-294/D-289) even if they also match a read pattern.
 */
export function parseAiQuery(
  question: string,
  language: AiLanguage,
): AiParsedQuery | AiRefusal {
  const q = normalizeQuestion(question);
  const refuse = (code: string, message: AiText): AiRefusal =>
    aiRefusal(language, code, message, AI_SUPPORTED_QUERIES);
  if (q.length === 0) {
    return refuse("unsupported-query", {
      ar: "سؤال فارغ — اسأل عن عدّ/قائمة سجلات مدعومة.",
      en: "Empty question — ask about a supported record count/list.",
    });
  }
  if (
    has(q, "approve", "delete", "edit", "create", "اعتمد", "احذف", "عدّل", "عدل ", "أنشئ", "انشئ", "احسب", "calculate", "compute")
  ) {
    return refuse("read-only-assistant", {
      ar: "المساعد قراءة وشرح فقط: لا اعتماد ولا تعديل ولا حساب هندسي (D-289/D-294).",
      en: "The assistant is read/explain only: no approval, editing, or engineering computation (D-289/D-294).",
    });
  }
  const list = has(q, "list", "show", "which", "اعرض", "قائمة", "إيه", "ايه", "ما هي", "مين");
  const done = (query: AiStructuredQuery, understood: AiText): AiParsedQuery => ({
    ...aiEnvelope(language, []),
    ok: true,
    query,
    understoodAs: understood[language],
  });

  if (has(q, "verdict", "حكم") && has(q, "qa", "جودة", "فحص")) {
    return done(
      { kind: "latest-qa-verdict" },
      { ar: "حكم أحدث تشغيل QA محفوظ", en: "Verdict of the latest stored QA run" },
    );
  }
  if (
    has(q, "qa", "issue", "مشكلة", "مشكلات", "فحص الجودة") ||
    // Spec example phrasing: «كام نقطة برّه السماحية؟» asks about
    // as-built deviation issues, not a point count.
    has(q, "بره السماحية", "برّه السماحية", "خارج السماحية", "outside tolerance", "out of tolerance")
  ) {
    const filter: AiQaIssueFilter = {};
    if (has(q, "error", "خطأ", "أخطاء")) filter.severity = "error";
    else if (has(q, "warning", "تحذير")) filter.severity = "warning";
    else if (has(q, "info", "معلومة", "معلومات")) filter.severity = "info";
    if (has(q, "open", "مفتوحة", "مفتوح")) filter.status = "open";
    else if (has(q, "resolved", "محلولة")) filter.status = "resolved";
    else if (has(q, "acknowledged", "معترف")) filter.status = "acknowledged";
    for (const entry of CHECK_KEYWORDS) {
      if (entry.words.some((w) => q.includes(w))) {
        filter.checkId = entry.checkId;
        break;
      }
    }
    return done(
      list ? { kind: "list-qa-issues", ...filter } : { kind: "count-qa-issues", ...filter },
      {
        ar: `${list ? "قائمة" : "عدّ"} مشكلات QA ${JSON.stringify(filter)}`,
        en: `${list ? "List" : "Count"} QA issues ${JSON.stringify(filter)}`,
      },
    );
  }
  if (has(q, "task", "مهمة", "مهام")) {
    let status: TaskStatus | undefined;
    if (has(q, "ready", "جاهزة", "جاهز")) status = "ready";
    else if (has(q, "done", "منجزة", "خلصت")) status = "done";
    else if (has(q, "started", "بدأت", "جارية")) status = "started";
    else if (has(q, "assigned", "مسندة")) status = "assigned";
    else if (has(q, "returned", "مرجعة", "رجعت")) status = "returned";
    else if (has(q, "cancelled", "canceled", "ملغاة")) status = "cancelled";
    return done(
      list ? { kind: "list-tasks", status } : { kind: "count-tasks", status },
      {
        ar: `${list ? "قائمة" : "عدّ"} المهام${status ? ` بحالة ${status}` : ""}`,
        en: `${list ? "List" : "Count"} tasks${status ? ` with status ${status}` : ""}`,
      },
    );
  }
  if (has(q, "report", "تقرير", "تقارير")) {
    return done(
      { kind: "count-reports" },
      { ar: "عدّ التقارير المحفوظة", en: "Count stored reports" },
    );
  }
  if (has(q, "point", "نقطة", "نقاط", "نقط")) {
    const filter: AiPointFilter = {};
    if (has(q, "archived", "مؤرشفة", "مؤرشف")) filter.status = "archived";
    else if (has(q, "active", "نشطة", "نشط")) filter.status = "active";
    if (has(q, "no elevation", "missing elevation", "without elevation", "بلا منسوب", "بدون منسوب", "من غير منسوب"))
      filter.missingElevation = true;
    if (has(q, "no description", "missing description", "بلا وصف", "بدون وصف"))
      filter.missingDescription = true;
    if (has(q, "orthometric", "أورثومتري")) filter.heightKind = "orthometric";
    else if (has(q, "ellipsoidal", "إليبسويدي")) filter.heightKind = "ellipsoidal";
    return done(
      list ? { kind: "list-points", ...filter } : { kind: "count-points", ...filter },
      {
        ar: `${list ? "قائمة" : "عدّ"} النقاط ${JSON.stringify(filter)}`,
        en: `${list ? "List" : "Count"} points ${JSON.stringify(filter)}`,
      },
    );
  }
  return refuse("unsupported-query", {
    ar: "سؤال برّه الاستعلامات المدعومة — لا إجابة مخترعة. المدعوم:",
    en: "Question outside the supported queries — no invented answer. Supported:",
  });
}

/** Guard for structured queries arriving from elsewhere (e.g. a
 * cloud translator): validate against the closed list, every
 * enum field, and the exact key set per kind — a smuggled extra
 * field or an out-of-enum filter is refused, never executed. */
export function isAiStructuredQuery(value: unknown): value is AiStructuredQuery {
  if (typeof value !== "object" || value === null) return false;
  const q = value as Record<string, unknown>;
  const allowedKeys: Record<string, readonly string[]> = {
    "count-points": ["kind", "status", "heightKind", "missingElevation", "missingDescription"],
    "list-points": ["kind", "status", "heightKind", "missingElevation", "missingDescription", "limit"],
    "count-qa-issues": ["kind", "checkId", "severity", "status"],
    "list-qa-issues": ["kind", "checkId", "severity", "status", "limit"],
    "count-tasks": ["kind", "status"],
    "list-tasks": ["kind", "status", "limit"],
    "latest-qa-verdict": ["kind"],
    "count-reports": ["kind", "reportType"],
  };
  if (typeof q.kind !== "string" || !(q.kind in allowedKeys)) return false;
  if (!Object.keys(q).every((k) => allowedKeys[q.kind as string].includes(k))) {
    return false;
  }
  const inEnum = (v: unknown, allowed: readonly string[]): boolean =>
    v === undefined || (typeof v === "string" && allowed.includes(v));
  const isBool = (v: unknown): boolean => v === undefined || typeof v === "boolean";
  if (
    !inEnum(q.checkId, QA_CHECK_IDS) ||
    !inEnum(q.severity, QA_SEVERITIES) ||
    !inEnum(q.heightKind, HEIGHT_KINDS) ||
    !inEnum(q.reportType, REPORT_TYPES) ||
    !isBool(q.missingElevation) ||
    !isBool(q.missingDescription)
  )
    return false;
  // `status` means a different closed enum per query family.
  const statusEnum =
    q.kind === "count-points" || q.kind === "list-points"
      ? POINT_STATUSES
      : q.kind === "count-tasks" || q.kind === "list-tasks"
        ? TASK_STATE_KINDS
        : QA_ISSUE_STATUSES;
  if (!inEnum(q.status, statusEnum)) return false;
  if (
    q.limit !== undefined &&
    (typeof q.limit !== "number" || !Number.isFinite(q.limit) || q.limit < 0)
  )
    return false;
  return true;
}
