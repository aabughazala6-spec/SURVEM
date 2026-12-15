/**
 * AI Assistant panel — SURVEM-PS-21 (D-289–D-308, hybrid).
 * Deterministic core first and always: explain the latest
 * stored QA run's issues, summarize the latest stored
 * report, suggest next steps from workflow state, and answer
 * structured / natural-language read-only queries over local
 * records — all offline, all draft-marked with visible
 * citations (D-295/FR-01/FR-02). The optional cloud section
 * (AssistantCloudSection) sits below, default off.
 *
 * Role gate is the D-302 useAssistant row (admin/engineer);
 * data loads through the existing gated query functions
 * under the acting user's own permissions. No writes to any
 * engineering record anywhere in this panel (D-294) — the
 * cloud opt-in toggle is the sole write.
 */
"use client";

import { useEffect, useState } from "react";
import { explainQaIssue, explainQaRun } from "../lib/ai-explain";
import { suggestNextSteps } from "../lib/ai-next-steps";
import {
  executeAiQuery,
  parseAiQuery,
  type AiQueryResult,
  type AiStructuredQuery,
} from "../lib/ai-query";
import { summarizeReportRecord } from "../lib/ai-summarize";
import {
  formatAiValue,
  type AiCitation,
  type AiDraftOutput,
  type AiLanguage,
  type AiRefusal,
} from "../lib/ai-types";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import type { MessageKey } from "../lib/i18n";
import { selectActiveDataset, useSurvemStore } from "../lib/store";
import AssistantCloudSection from "./AssistantCloudSection";
import type { AiCloudClient } from "./assistant-cloud";
import { loadAssistantData, type AssistantLoad } from "./assistant-data";
import { Bidi, Ltr } from "./Iso";

/** Issue explanations rendered at once (declared in UI). */
const ISSUE_EXPLANATION_CAP = 20;

const QUERY_PRESETS: readonly {
  id: string;
  labelKey: MessageKey;
  query: AiStructuredQuery;
}[] = [
  { id: "count-points", labelKey: "ai.preset.countPoints", query: { kind: "count-points" } },
  { id: "list-missing-elevation", labelKey: "ai.preset.listMissingElevation", query: { kind: "list-points", missingElevation: true } },
  { id: "count-open-qa-errors", labelKey: "ai.preset.countOpenQaErrors", query: { kind: "count-qa-issues", severity: "error", status: "open" } },
  { id: "list-ready-tasks", labelKey: "ai.preset.listReadyTasks", query: { kind: "list-tasks", status: "ready" } },
  { id: "latest-qa-verdict", labelKey: "ai.preset.latestQaVerdict", query: { kind: "latest-qa-verdict" } },
  { id: "count-reports", labelKey: "ai.preset.countReports", query: { kind: "count-reports" } },
];

type DeterministicOutput =
  | { kind: "explain" }
  | { kind: "summarize" }
  | { kind: "next-steps" }
  | { kind: "query"; understoodAs: string | null; result: AiQueryResult }
  | { kind: "refusal"; refusal: AiRefusal };

export default function AssistantPanel({
  cloudClient,
}: {
  /** Injectable for tests; production builds the Supabase one. */
  cloudClient?: AiCloudClient | null;
} = {}) {
  const { t, locale } = useT();
  const language: AiLanguage = locale;
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const dataset = useSurvemStore((s) => selectActiveDataset(s));
  const [load, setLoad] = useState<AssistantLoad | null>(null);
  const [output, setOutput] = useState<DeterministicOutput | null>(null);
  const [question, setQuestion] = useState("");
  const [presetId, setPresetId] = useState(QUERY_PRESETS[0].id);

  useEffect(() => {
    setOutput(null);
    setLoad(null);
    if (activeProjectId === null || dataset === null) return;
    let cancelled = false;
    void loadAssistantData(activeProjectId, dataset, actingUserId).then(
      (result) => {
        if (!cancelled) setLoad(result);
      },
    );
    return () => {
      cancelled = true;
    };
    // Dataset identity/version/status drive the snapshot;
    // reload when any of them (or the actor) changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeProjectId,
    activeDatasetId,
    actingUserId,
    dataset?.version,
    dataset?.status,
  ]);

  if (activeProjectId === null || dataset === null) return null;

  const data = load?.kind === "ready" ? load.data : null;

  const askQuestion = () => {
    if (data === null) return;
    const parsed = parseAiQuery(question, language);
    if (!parsed.ok) {
      setOutput({ kind: "refusal", refusal: parsed });
      return;
    }
    setOutput({
      kind: "query",
      understoodAs: parsed.understoodAs,
      result: executeAiQuery(parsed.query, data.collections, language),
    });
  };

  const runPreset = () => {
    if (data === null) return;
    const preset =
      QUERY_PRESETS.find((p) => p.id === presetId) ?? QUERY_PRESETS[0];
    setOutput({
      kind: "query",
      understoodAs: t(preset.labelKey),
      result: executeAiQuery(preset.query, data.collections, language),
    });
  };

  return (
    <section
      aria-label={t("ai.title")}
      className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
    >
      <h2 className="text-lg font-semibold">{t("ai.title")}</h2>
      <p className="mt-1 text-sm text-neutral-400">{t("ai.note")}</p>

      {load === null && (
        <p role="status" className="mt-3 text-sm text-neutral-400">
          {t("ai.loading")}
        </p>
      )}
      {load?.kind === "not-member" && (
        <p className="mt-3 text-sm text-neutral-400">{t("ai.notMember")}</p>
      )}
      {load?.kind === "role-denied" && (
        <p className="mt-3 text-sm text-neutral-400">{t("ai.roleDenied")}</p>
      )}
      {load?.kind === "error" && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {t("ai.loadError", { error: localizeMessage(t, load.message) })}
        </p>
      )}

      {load?.kind === "ready" && data !== null && (
        <>
          <p className="mt-2 text-xs text-neutral-500">{t("ai.scopeNote")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white"
              onClick={() => setOutput({ kind: "explain" })}
            >
              {t("ai.explainQa")}
            </button>
            <button
              type="button"
              className="rounded bg-neutral-800 px-3 py-1 text-sm"
              onClick={() => setOutput({ kind: "summarize" })}
            >
              {t("ai.summarizeReport")}
            </button>
            <button
              type="button"
              className="rounded bg-neutral-800 px-3 py-1 text-sm"
              onClick={() => setOutput({ kind: "next-steps" })}
            >
              {t("ai.nextSteps")}
            </button>
          </div>

          <div className="mt-4">
            <h3 className="text-base font-semibold">{t("ai.queryTitle")}</h3>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="min-w-56 flex-1 text-sm">
                <span className="sr-only">{t("ai.queryTitle")}</span>
                <input
                  type="text"
                  className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
                  placeholder={t("ai.queryPlaceholder")}
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") askQuestion();
                  }}
                />
              </label>
              <button
                type="button"
                className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white"
                onClick={askQuestion}
              >
                {t("ai.queryAsk")}
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="text-sm">
                <span className="mb-1 block text-neutral-400">
                  {t("ai.queryStructured")}
                </span>
                <select
                  className="rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
                  value={presetId}
                  onChange={(event) => setPresetId(event.target.value)}
                >
                  {QUERY_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {t(preset.labelKey)}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="rounded bg-neutral-800 px-3 py-1 text-sm"
                onClick={runPreset}
              >
                {t("ai.queryRun")}
              </button>
            </div>
          </div>

          {output !== null && (
            <DeterministicResult
              output={output}
              data={data}
              language={language}
            />
          )}

          <AssistantCloudSection
            projectId={activeProjectId}
            role={load.role}
            actingUserId={actingUserId}
            data={data}
            cloudClient={cloudClient}
          />
        </>
      )}
    </section>
  );
}

function DeterministicResult({
  output,
  data,
  language,
}: {
  output: DeterministicOutput;
  data: NonNullable<Extract<AssistantLoad, { kind: "ready" }>["data"]>;
  language: AiLanguage;
}) {
  const { t } = useT();
  if (output.kind === "refusal") {
    return (
      <DraftBlock envelope={output.refusal}>
        <p className="text-sm text-amber-300">
          <Bidi>{output.refusal.message}</Bidi>
        </p>
        <p className="mt-2 text-sm text-neutral-300">
          {t("ai.refusalSupported")}
        </p>
        <ul className="mt-1 list-inside list-disc text-sm text-neutral-400">
          {output.refusal.supported.map((line) => (
            <li key={line}>
              <Bidi>{line}</Bidi>
            </li>
          ))}
        </ul>
      </DraftBlock>
    );
  }
  if (output.kind === "explain") {
    if (data.latestQaRun === null) {
      return (
        <p role="status" className="mt-4 text-sm text-neutral-400">
          {t("ai.explainQaNone")}
        </p>
      );
    }
    const runExplanation = explainQaRun(data.latestQaRun, language);
    const shown = data.qaIssues.slice(0, ISSUE_EXPLANATION_CAP);
    return (
      <div className="mt-4">
        {runExplanation.ok ? (
          <DraftBlock envelope={runExplanation}>
            <Lines lines={runExplanation.lines} />
            <Citations citations={runExplanation.citations} language={language} />
          </DraftBlock>
        ) : (
          <p role="alert" className="text-sm text-amber-300">
            <Bidi>{runExplanation.message}</Bidi>
          </p>
        )}
        {shown.length > 0 && (
          <>
            <h4 className="mt-4 text-sm font-semibold">
              {t("ai.issueExplanations")}
            </h4>
            {shown.map((issue) => {
              const explanation = explainQaIssue(issue, language);
              if (!explanation.ok) {
                return (
                  <p key={issue.id} className="mt-2 text-sm text-amber-300">
                    <Bidi>{explanation.message}</Bidi>
                  </p>
                );
              }
              return (
                <DraftBlock key={issue.id} envelope={explanation}>
                  <p className="text-sm font-semibold">
                    <Bidi>{explanation.title}</Bidi>
                  </p>
                  <Lines lines={explanation.lines} />
                  <p className="mt-1 text-sm text-neutral-300">
                    {t("ai.suggestedFix")}
                    {" — "}
                    <Bidi>{explanation.suggestedFix}</Bidi>
                  </p>
                  <Citations
                    citations={explanation.citations}
                    language={language}
                  />
                </DraftBlock>
              );
            })}
            {data.qaIssues.length > shown.length && (
              <p className="mt-2 text-xs text-neutral-500">
                {t("ai.moreIssues", {
                  shown: shown.length,
                  total: data.qaIssues.length,
                })}
              </p>
            )}
          </>
        )}
      </div>
    );
  }
  if (output.kind === "summarize") {
    if (data.latestReport === null) {
      return (
        <p role="status" className="mt-4 text-sm text-neutral-400">
          {t("ai.summarizeNone")}
        </p>
      );
    }
    const summary = summarizeReportRecord(data.latestReport, language,
      data.latestReportSummary ?? undefined);
    if (!summary.ok) {
      return (
        <p role="alert" className="mt-4 text-sm text-amber-300">
          <Bidi>{summary.message}</Bidi>
        </p>
      );
    }
    return (
      <DraftBlock envelope={summary}>
        <Lines lines={summary.lines} />
        <Citations citations={summary.citations} language={language} />
      </DraftBlock>
    );
  }
  if (output.kind === "next-steps") {
    const next = suggestNextSteps(data.workflow, language);
    return (
      <DraftBlock envelope={next}>
        <p className="text-sm font-semibold">{t("ai.nextStepsTitle")}</p>
        <ol className="mt-1 list-inside list-decimal text-sm text-neutral-200">
          {next.suggestions.map((suggestion) => (
            <li key={suggestion.code} className="mt-1">
              <Bidi>{suggestion.text}</Bidi>
            </li>
          ))}
        </ol>
        <Citations citations={next.citations} language={language} />
      </DraftBlock>
    );
  }
  const { result, understoodAs } = output;
  return (
    <DraftBlock envelope={result}>
      {understoodAs !== null && (
        <p className="text-sm text-neutral-300">
          {t("ai.queryUnderstood", { text: understoodAs })}
        </p>
      )}
      {result.query.kind === "latest-qa-verdict" ? (
        <p className="mt-1 text-sm text-neutral-200">
          {result.verdict === null
            ? t("ai.queryNoVerdict")
            : t("ai.queryVerdict", { verdict: result.verdict })}
        </p>
      ) : (
        <p className="mt-1 text-sm text-neutral-200">
          {t("ai.queryCount", { count: result.count })}
        </p>
      )}
      {result.rows.length > 0 && (
        <ul className="mt-1 list-inside list-disc text-sm text-neutral-300">
          {result.rows.map((row) => (
            <li key={`${row.recordKind}:${row.recordId}`}>
              <Bidi>{row.label}</Bidi> <Ltr>{row.recordId}</Ltr>
            </li>
          ))}
        </ul>
      )}
      {result.truncated && (
        <p className="mt-1 text-xs text-neutral-500">
          {t("ai.queryTruncated")}
        </p>
      )}
      <Citations citations={result.citations} language={language} />
    </DraftBlock>
  );
}

/** Draft marking wrapper (D-295): every deterministic output
 * renders inside one, label first. */
function DraftBlock({
  envelope,
  children,
}: {
  envelope: AiDraftOutput;
  children: React.ReactNode;
}) {
  return (
    <div className="mt-3 rounded border border-neutral-800 bg-neutral-950 p-3">
      <p className="text-xs font-semibold text-amber-300">
        <Bidi>{envelope.draftLabel}</Bidi>
      </p>
      <div className="mt-2">{children}</div>
    </div>
  );
}

function Lines({ lines }: { lines: string[] }) {
  return (
    <ul className="list-inside list-disc text-sm text-neutral-200">
      {lines.map((line, index) => (
        <li key={`${index}:${line}`}>
          <Bidi>{line}</Bidi>
        </li>
      ))}
    </ul>
  );
}

function Citations({
  citations,
  language,
}: {
  citations: AiCitation[];
  language: AiLanguage;
}) {
  const { t } = useT();
  if (citations.length === 0) return null;
  return (
    <details className="mt-2 text-xs text-neutral-400">
      <summary className="cursor-pointer">{t("ai.citations")}</summary>
      <ul className="mt-1 list-inside list-disc">
        {citations.map((citation, index) => (
          <li
            key={`${index}:${citation.recordKind}:${citation.recordId}:${citation.field}`}
          >
            <Ltr>
              {t("ai.citation", {
                kind: citation.recordKind,
                id: citation.recordId,
                field: citation.field,
                value: formatAiValue(citation.value, language),
              })}
            </Ltr>
          </li>
        ))}
      </ul>
    </details>
  );
}
