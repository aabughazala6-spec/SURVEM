/**
 * Assistant cloud section — SURVEM-PS-21 (D-290 hybrid,
 * D-292/D-301/D-302). Per-project opt-in, default OFF,
 * admin-only toggle, privacy disclosure before first enable
 * AND before first send from this device (D-255 pattern):
 * no invoke happens before enable + confirm, ever. Settings
 * live in Supabase `ai_project_settings` when signed in;
 * signed-out / unconfigured / migration-pending / offline
 * are declared unavailable states and the deterministic
 * assistant above keeps working. The opt-in toggle is the
 * only write in the whole assistant (D-294).
 */
"use client";

import { useEffect, useRef, useState } from "react";
import {
  assembleAiContext,
  type AiContextTask,
} from "../lib/ai-context";
import {
  AI_DRAFT_LABEL,
  aiText,
  extractAiNumbers,
  findUncitedAiNumbers,
  type AiLanguage,
} from "../lib/ai-types";
import { useT } from "../lib/i18n/provider";
import { LOCAL_USER_ID } from "../lib/local-user";
import type { ProjectRole } from "../lib/types";
import {
  cloudErrorKey,
  createSupabaseAiCloudClient,
  readDisclosureAck,
  writeDisclosureAck,
  type AiCloudClient,
  type AiCloudReply,
  type AiCloudSettings,
  type AiUsageToday,
} from "./assistant-cloud";
import type { AssistantData } from "./assistant-data";
import { Bidi, Ltr } from "./Iso";

const CLOUD_TASKS: readonly AiContextTask[] = [
  "explain-qa",
  "summarize-report",
  "next-steps",
  "query",
];

type Disclosure = "enable" | "send" | "view" | null;

export default function AssistantCloudSection({
  projectId,
  role,
  actingUserId,
  data,
  cloudClient,
}: {
  projectId: string;
  role: ProjectRole;
  actingUserId: string;
  data: AssistantData;
  /** Injectable for tests; production builds the Supabase one. */
  cloudClient?: AiCloudClient | null;
}) {
  const { t, locale } = useT();
  const language: AiLanguage = locale;
  const signedIn = actingUserId !== LOCAL_USER_ID;
  const [client] = useState<AiCloudClient | null>(() =>
    cloudClient !== undefined ? cloudClient : createSupabaseAiCloudClient(),
  );
  const [settings, setSettings] = useState<AiCloudSettings | null>(null);
  const [usage, setUsage] = useState<AiUsageToday | null>(null);
  const [usageLoaded, setUsageLoaded] = useState(false);
  const [acked, setAcked] = useState(() => readDisclosureAck(projectId));
  const [disclosure, setDisclosure] = useState<Disclosure>(null);
  const [task, setTask] = useState<AiContextTask>("explain-qa");
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [reply, setReply] = useState<AiCloudReply | null>(null);
  const [uncitedNumbers, setUncitedNumbers] = useState<string[]>([]);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setAcked(readDisclosureAck(projectId));
    setReply(null);
    setUncitedNumbers([]);
    setErrorCode(null);
    setDisclosure(null);
  }, [projectId]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    if (disclosure !== null) dialogRef.current?.focus();
  }, [disclosure]);

  const refreshUsage = async (active: AiCloudClient) => {
    setUsage(await active.usageToday(projectId));
    setUsageLoaded(true);
  };

  useEffect(() => {
    if (!signedIn || client === null) return;
    let cancelled = false;
    void (async () => {
      const loaded = await client.getSettings(projectId);
      if (cancelled) return;
      setSettings(loaded);
      if (loaded.kind === "ready") {
        const today = await client.usageToday(projectId);
        if (cancelled) return;
        setUsage(today);
        setUsageLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedIn, client, projectId]);

  const enabled = settings?.kind === "ready" && settings.enabled;
  const isAdmin = role === "admin";

  const applyEnabled = async (next: boolean) => {
    if (client === null) return;
    setToggleError(null);
    const result = await client.setEnabled(projectId, actingUserId, next);
    if (!result.ok) {
      setToggleError(result.message);
      return;
    }
    setSettings({ kind: "ready", enabled: next });
    if (!next) {
      setReply(null);
      setUncitedNumbers([]);
      setErrorCode(null);
    }
  };

  const onToggle = (next: boolean) => {
    if (!next) {
      void applyEnabled(false);
    } else if (!acked) {
      // Disclosure BEFORE first enable (D-292): the write
      // happens only on confirm.
      setDisclosure("enable");
    } else {
      void applyEnabled(true);
    }
  };

  const confirmDisclosure = () => {
    writeDisclosureAck(projectId);
    setAcked(true);
    const pending = disclosure;
    setDisclosure(null);
    if (pending === "enable") void applyEnabled(true);
    // "send": acknowledgement only — the user presses send
    // again, so a confirm can never itself transmit data.
  };

  const send = async () => {
    if (client === null || !enabled || sending) return;
    if (!acked) {
      setDisclosure("send");
      return;
    }
    setSending(true);
    setErrorCode(null);
    setReply(null);
    setUncitedNumbers([]);
    try {
      // Per-task scope (FR-04/M2): only the sections this task
      // declares are even handed to the assembler, which drops
      // anything out of scope again and scopes citations to match.
      const context = await assembleAiContext({
        task,
        language,
        ...(task === "explain-qa" || task === "query"
          ? { qaRun: data.latestQaRun }
          : {}),
        ...(task === "explain-qa" ? { qaIssues: data.qaIssues } : {}),
        ...(task === "summarize-report" || task === "query"
          ? { report: data.latestReport }
          : {}),
        ...(task === "next-steps" || task === "query"
          ? { workflow: data.workflow }
          : {}),
        ...(task === "query"
          ? { pointAggregates: data.pointAggregates }
          : {}),
      });
      const result = await client.invoke({
        projectId,
        task,
        language,
        ...(task === "query" ? { question: question.trim() } : {}),
        contextText: context.text,
        // id/label only on the wire; numericValues stays local
        // for the uncited-number check below.
        citations: context.citations.map(({ id, label }) => ({ id, label })),
      });
      if (result.ok) {
        setReply(result.reply);
        // FR-01/M7: flag every reply number matching no value in
        // a record the reply actually cited. Numbers the user
        // put in their own question are theirs, not a claim.
        const citedValues = context.citations
          .filter((c) => result.reply.citedIds.includes(c.id))
          .flatMap((c) => c.numericValues);
        if (task === "query") {
          citedValues.push(
            ...extractAiNumbers(question).map((n) => n.value),
          );
        }
        setUncitedNumbers(
          findUncitedAiNumbers(result.reply.text, citedValues).map(
            (n) => n.raw,
          ),
        );
      } else {
        setErrorCode(result.code);
        if (result.code === "ai-not-enabled") {
          setSettings({ kind: "ready", enabled: false });
        }
      }
      await refreshUsage(client);
    } finally {
      setSending(false);
    }
  };

  const canSend =
    signedIn &&
    client !== null &&
    enabled &&
    online &&
    !sending &&
    (task !== "query" || question.trim().length !== 0);

  return (
    <div className="mt-6 border-t border-neutral-800 pt-4">
      <h3 className="text-base font-semibold">{t("ai.cloudTitle")}</h3>
      <p className="mt-1 text-sm text-neutral-400">{t("ai.cloudNote")}</p>

      {!signedIn && (
        <p role="status" className="mt-2 text-sm text-amber-300">
          {t("ai.cloudUnavailableSignedOut")}
        </p>
      )}
      {signedIn && client === null && (
        <p role="status" className="mt-2 text-sm text-amber-300">
          {t("ai.cloudUnavailableUnconfigured")}
        </p>
      )}
      {signedIn && client !== null && settings === null && (
        <p role="status" className="mt-2 text-sm text-neutral-400">
          {t("ai.cloudSettingsLoading")}
        </p>
      )}
      {settings?.kind === "not-ready" && (
        <p role="status" className="mt-2 text-sm text-amber-300">
          {t("ai.cloudNotReady")}
        </p>
      )}
      {settings?.kind === "error" && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {t("ai.cloudToggleFailed", { error: settings.message })}
        </p>
      )}
      {settings?.kind === "ready" && (
        <>
          <p role="status" className="mt-2 text-sm text-neutral-300">
            {enabled ? t("ai.cloudEnabled") : t("ai.cloudNotEnabled")}
          </p>
          {!online && (
            <p role="status" className="mt-1 text-sm text-amber-300">
              {t("ai.cloudOffline")}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-1 text-sm">
              <input
                type="checkbox"
                checked={enabled}
                disabled={!isAdmin}
                onChange={(event) => onToggle(event.target.checked)}
              />
              {t("ai.cloudToggle")}
            </label>
            <button
              type="button"
              className="rounded bg-neutral-800 px-2 py-0.5 text-xs"
              aria-expanded={disclosure !== null}
              onClick={() =>
                setDisclosure((open) => (open === null ? "view" : null))
              }
            >
              {t("ai.cloudPrivacyShow")}
            </button>
          </div>
          {!isAdmin && (
            <p className="mt-1 text-xs text-neutral-500">
              {t("ai.cloudAdminOnly")}
            </p>
          )}
          {toggleError !== null && (
            <p role="alert" className="mt-1 text-sm text-red-400">
              {t("ai.cloudToggleFailed", { error: toggleError })}
            </p>
          )}
          {usageLoaded && (
            <p className="mt-2 text-xs text-neutral-400">
              {usage === null
                ? t("ai.usageUnavailable")
                : t("ai.usageToday", {
                    requests: usage.projectRequests,
                    tokens: usage.projectTokens,
                    userRequests: usage.userRequests,
                    userTokens: usage.userTokens,
                  })}
            </p>
          )}
        </>
      )}

      {disclosure !== null && (
        <div
          ref={dialogRef}
          tabIndex={-1}
          role="alertdialog"
          aria-label={t("ai.cloudDisclosureTitle")}
          className="mt-3 rounded border border-amber-700 bg-neutral-900 p-3 focus:outline-none focus:ring-2 focus:ring-sky-600"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              setDisclosure(null);
            }
          }}
        >
          <p className="font-semibold">{t("ai.cloudDisclosureTitle")}</p>
          <p className="mt-1 text-sm text-neutral-300">
            {t("ai.cloudDisclosureBody")}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {disclosure !== "view" && (
              <button
                type="button"
                className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white"
                onClick={confirmDisclosure}
              >
                {disclosure === "enable"
                  ? t("ai.cloudDisclosureConfirm")
                  : t("ai.cloudDisclosureConfirmSend")}
              </button>
            )}
            <button
              type="button"
              className="rounded bg-neutral-800 px-3 py-1 text-sm"
              onClick={() => setDisclosure(null)}
            >
              {t("ai.cloudDisclosureCancel")}
            </button>
          </div>
        </div>
      )}

      {enabled && (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="mb-1 block text-neutral-400">
              {t("ai.cloudTask")}
            </span>
            <select
              className="rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
              value={task}
              onChange={(event) => {
                setTask(event.target.value as AiContextTask);
                // A reply belongs to the task that produced it.
                setReply(null);
                setUncitedNumbers([]);
                setErrorCode(null);
              }}
            >
              {CLOUD_TASKS.map((id) => (
                <option key={id} value={id}>
                  {t(`ai.task.${id}`)}
                </option>
              ))}
            </select>
          </label>
          {task === "query" && (
            <label className="min-w-56 flex-1 text-sm">
              <span className="mb-1 block text-neutral-400">
                {t("ai.cloudQuestion")}
              </span>
              <input
                type="text"
                className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
                placeholder={t("ai.cloudQuestionPlaceholder")}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
              />
            </label>
          )}
          <button
            type="button"
            className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
            disabled={!canSend}
            onClick={() => void send()}
          >
            {sending ? t("ai.cloudSending") : t("ai.cloudSend")}
          </button>
        </div>
      )}

      {errorCode !== null && (
        <p role="alert" className="mt-3 text-sm text-amber-300">
          {t(cloudErrorKey(errorCode), { code: errorCode })}
        </p>
      )}

      {reply !== null && (
        <div className="mt-3 rounded border border-neutral-800 bg-neutral-900 p-3">
          <p className="text-sm font-semibold">{t("ai.cloudResultTitle")}</p>
          <p className="mt-1 text-xs text-amber-300">
            {aiText(AI_DRAFT_LABEL, language)}
          </p>
          <p className="mt-2 whitespace-pre-wrap text-sm text-neutral-200">
            <Bidi>{reply.text}</Bidi>
          </p>
          {reply.truncated && (
            <p className="mt-2 text-xs text-neutral-400">
              {t("ai.cloudTruncated")}
            </p>
          )}
          {uncitedNumbers.length > 0 && (
            <p role="alert" className="mt-2 text-sm text-red-400">
              {t("ai.cloudUncitedNumbers", {
                numbers: uncitedNumbers.join(", "),
              })}
            </p>
          )}
          {reply.unknownCitationIds.length > 0 && (
            <p role="alert" className="mt-2 text-sm text-red-400">
              {t("ai.cloudUnknownCitations", {
                ids: reply.unknownCitationIds.join(", "),
              })}
            </p>
          )}
          {reply.citations.length > 0 && (
            <div className="mt-2 text-xs text-neutral-400">
              <p>{t("ai.citations")}</p>
              <ul className="mt-1 list-inside list-disc">
                {reply.citations.map((citation) => (
                  <li key={citation.id}>
                    <Ltr>{citation.id}</Ltr>
                    {" — "}
                    <Bidi>{citation.label}</Bidi>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
