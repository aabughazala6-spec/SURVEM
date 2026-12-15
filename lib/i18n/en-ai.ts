/**
 * English AI assistant messages — SURVEM-PS-21 (D-305).
 * Glossary: AI Assistant, Explain, Summary, Suggestion,
 * Draft. Western digits everywhere (D-127). The deterministic
 * core's own template wording lives in lib/ai-*.ts (exported
 * AiText); these keys are the panel chrome around it.
 */
export const enAi = {
  "ai.title": "AI Assistant",
  "ai.note":
    "Explanation assistant only: the deterministic engine is the numerical truth. Every output is a generated draft, its numbers copied from stored records and cited. The assistant never calculates, writes, or approves (D-289/D-294).",
  "ai.loading": "Loading assistant records…",
  "ai.notMember": "You are not a member of this project.",
  "ai.roleDenied":
    "The assistant is available to Admin and Engineer members in v1; Field explanation is deferred (D-302).",
  "ai.loadError": "Assistant records could not be loaded: {error}",
  "ai.scopeNote":
    "Scope: this dataset's points, the latest stored QA run and its issues, stored reports, and this project's tasks — read under your own permissions, offline-capable.",
  "ai.explainQa": "Explain QA issues",
  "ai.explainQaNone":
    "No stored QA run on this dataset yet — nothing to explain. Run and save QA first.",
  "ai.issueExplanations": "Issue explanations (latest stored run)",
  "ai.suggestedFix": "Suggested fix",
  "ai.moreIssues": "Showing {shown} of {total} issue explanations.",
  "ai.summarizeReport": "Summarize latest report",
  "ai.summarizeNone":
    "No stored report on this dataset yet — nothing to summarize.",
  "ai.nextSteps": "Suggest next steps",
  "ai.nextStepsTitle": "Next-step suggestions",
  "ai.queryTitle": "Ask about the records (read-only)",
  "ai.queryPlaceholder":
    "e.g. how many points are missing elevation? / list open QA errors",
  "ai.queryAsk": "Ask",
  "ai.queryStructured": "Structured query",
  "ai.queryRun": "Run query",
  "ai.preset.countPoints": "Count points",
  "ai.preset.listMissingElevation": "List points missing elevation",
  "ai.preset.countOpenQaErrors": "Count open QA errors (latest run)",
  "ai.preset.listReadyTasks": "List tasks ready for handoff",
  "ai.preset.latestQaVerdict": "Latest QA verdict",
  "ai.preset.countReports": "Count stored reports",
  "ai.queryUnderstood": "Understood as: {text}",
  "ai.queryCount": "{count} matching record(s).",
  "ai.queryVerdict": "Stored verdict: {verdict}",
  "ai.queryNoVerdict": "No stored QA run, so no verdict.",
  "ai.queryTruncated": "Row list capped; the count above is exact.",
  "ai.refusalSupported": "Supported instead:",
  "ai.citations": "Citations (stored values, copied exactly)",
  "ai.citation": "{kind} {id} · field {field} = {value}",
  "ai.cloudTitle": "Cloud assistant (optional)",
  "ai.cloudNote":
    "Off by default, per project. When an admin enables it, a minimized, capped summary of records (never raw point clouds, photos, or full point dumps) is sent to the owner's configured provider through the ai-assistant Edge Function. The deterministic assistant above always works without it.",
  "ai.cloudUnavailableSignedOut":
    "Cloud assistant unavailable: sign in first. Per-project opt-in is stored in Supabase, never locally.",
  "ai.cloudUnavailableUnconfigured":
    "Cloud assistant unavailable: Supabase is not configured in this build.",
  "ai.cloudNotReady":
    "Cloud assistant not ready: the ai_project_settings table is not available yet (migration 0013 not applied, or the project is not in the cloud). Nothing was sent.",
  "ai.cloudOffline":
    "Cloud assistant unavailable offline. The deterministic assistant above keeps working.",
  "ai.cloudSettingsLoading": "Loading cloud opt-in state…",
  "ai.cloudNotEnabled":
    "Cloud assistant is off for this project (default). No record data leaves this device.",
  "ai.cloudEnabled":
    "Cloud assistant is on for this project. Sends happen only when you press the send button.",
  "ai.cloudToggle": "Enable cloud assistant for this project",
  "ai.cloudAdminOnly": "Only a project admin can change the cloud opt-in.",
  "ai.cloudDisclosureTitle": "Before anything is sent to a provider",
  "ai.cloudDisclosureBody":
    "Enabling sends a minimized summary of only the records relevant to the task you pick (QA issues for Explain QA, the stored report for Summarize, workflow state for Next steps, summary counts for a question) to an external AI provider chosen and paid for by the owner, outside Egypt, under that provider's retention terms. Never sent: raw point clouds, photos, full point dumps, or full free-text notes. The reply is a generated draft that can be wrong; numbers must be checked against the cited records. This minimization is done by the app on this device; the server checks membership, opt-in, and caps but cannot verify that the sent summary came from real records. You can turn this off at any time; turning it off stops future sends immediately.",
  "ai.cloudDisclosureConfirm": "I understand — enable",
  "ai.cloudDisclosureConfirmSend": "I understand — allow sending",
  "ai.cloudDisclosureCancel": "Keep it off",
  "ai.cloudPrivacyShow": "Privacy disclosure",
  "ai.cloudTask": "Cloud task",
  "ai.task.explain-qa": "Explain QA",
  "ai.task.summarize-report": "Summarize report",
  "ai.task.next-steps": "Next steps",
  "ai.task.query": "Answer a question",
  "ai.cloudQuestion": "Question (for the query task)",
  "ai.cloudQuestionPlaceholder": "Ask about the records in the sent summary…",
  "ai.cloudSend": "Send to cloud assistant",
  "ai.cloudSending": "Waiting for the provider…",
  "ai.cloudResultTitle": "Cloud reply",
  "ai.cloudUnknownCitations":
    "Warning: the reply cited ids that were not in the sent context ({ids}) — treat those claims as unverified.",
  "ai.cloudUncitedNumbers":
    "Warning: these numbers in the reply match no value in the records it cited ({numbers}) — treat them as unverified and check the cited records before relying on them.",
  "ai.cloudTruncated": "The provider reply was truncated at its token cap.",
  "ai.usageToday":
    "Today (UTC): project {requests} request(s), {tokens} reserved tokens; you {userRequests} request(s), {userTokens} tokens.",
  "ai.usageUnavailable": "Today's cloud usage could not be read.",
  "ai.cloudToggleFailed": "The opt-in change failed: {error}",
  "ai.error.offline":
    "Could not reach the cloud assistant — you appear to be offline or the connection failed. Check the connection and retry manually; the deterministic assistant above still works.",
  "ai.error.notReady":
    "Cloud assistant not ready on the server yet (the ai-assistant function or its migration is not deployed/applied). The provider was not called; the deterministic assistant above still works.",
  "ai.error.providerUnavailable":
    "No AI provider is configured on the server yet (owner account/key missing), so the provider was not called and nothing was charged. The deterministic assistant still works.",
  "ai.error.providerError":
    "The AI provider call failed. The request may still count against today's cap; retry manually if needed. The deterministic assistant above still works.",
  "ai.error.usageReserveFailed":
    "Usage accounting failed on the server, so the provider was not called. Try again later; the deterministic assistant above still works.",
  "ai.error.auditFailed":
    "The provider answered but the reply was withheld because its audit row could not be written. The request may count against today's cap.",
  "ai.error.malformedReply":
    "The cloud reply could not be read, so it was discarded. The request may count against today's cap; retry manually if needed.",
  "ai.error.notEnabled":
    "Not enabled: this project has not opted in to the cloud assistant (or was just turned off). Nothing was sent to a provider.",
  "ai.error.capExceeded":
    "Daily cap exceeded for this project or user. Try again tomorrow (UTC) or ask an admin to review the caps.",
  "ai.error.unauthorized":
    "Not authorized: sign in again, then retry. Nothing was sent to a provider.",
  "ai.error.roleDenied":
    "Role denied: the cloud assistant is Admin/Engineer only (D-302).",
  "ai.error.invalid":
    "The request was refused as invalid. Nothing was sent to a provider.",
  "ai.error.tooLarge":
    "The assembled context was too large for one request. Nothing was sent to a provider.",
  "ai.error.timeout":
    "The provider did not answer in time. The request may still count against today's cap; retry manually if needed.",
  "ai.error.providerMisconfigured":
    "The AI provider is misconfigured on the server (or rejected the server credentials), so no reply was produced. This is an owner/server fix, not something retrying will solve.",
  "ai.error.providerRateLimited":
    "The AI provider rate-limited the request. The request may still count against today's cap; retry manually later.",
  "ai.error.cloudUnavailable":
    "The cloud service behind the assistant could not be reached or verified right now, so nothing was sent to a provider. Try again later; the deterministic assistant above still works.",
  "ai.error.generic":
    "Cloud assistant failed ({code}). The deterministic assistant above still works.",
} as const;
