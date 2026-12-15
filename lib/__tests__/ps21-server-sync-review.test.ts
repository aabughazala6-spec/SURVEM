/**
 * PS-21 review fixes, server/sync area (B1/M5/M6/M8).
 * B1: pulled server-written ai.* audit rows (table_name
 * ai_usage / ai_project_settings) must convert instead of
 * poisoning the audit pull with "unknown table_name", and
 * must never be re-pushed by a client. M5/M6/M8 guards are
 * migration/edge-function text assertions (same pattern as
 * ps18-review-fixes): the live matrix stays owner-present.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fromCloudRecord, toCloudRecord } from "../sync-convert";
import { SyncError, type AuditEntry } from "../sync-types";

const PROJECT = "00000000-0000-4000-8000-0000000000b1";
const ACTOR = "00000000-0000-4000-8000-0000000000b2";
const USAGE = "00000000-0000-4000-8000-0000000000b3";
const STAMP = 1_700_000_000_123;

function cloudAudit(over: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "00000000-0000-4000-8000-0000000000b4",
    actor: ACTOR,
    action: "ai.explain",
    table_name: "ai_usage",
    record_id: USAGE,
    project_id: PROJECT,
    at: new Date(STAMP).toISOString(),
    details: {
      task: "explain-qa", provider: "provider.example", model: "m1",
      tokensReserved: 4000, tokensReported: 3900,
      contextHash: "a".repeat(64), contextChars: 5000,
      language: "ar", outcome: "ok",
    },
    ...over,
  };
}

describe("B1: ai.* audit rows convert on pull", () => {
  it("ai.explain/ai.query naming ai_usage -> entity aiUsage", () => {
    const entry = fromCloudRecord("auditLog", cloudAudit({})) as AuditEntry;
    expect(entry.entity).toBe("aiUsage");
    expect(entry.action).toBe("ai.explain");
    expect(entry.recordId).toBe(USAGE);
    const query = fromCloudRecord("auditLog", cloudAudit({
      action: "ai.query",
      details: { task: "query" },
    })) as AuditEntry;
    expect(query.entity).toBe("aiUsage");
  });

  it("ai.settings naming ai_project_settings -> aiProjectSettings", () => {
    const entry = fromCloudRecord("auditLog", cloudAudit({
      action: "ai.settings",
      table_name: "ai_project_settings",
      record_id: PROJECT,
      details: { enabled: true, dailyRequestCap: 100 },
    })) as AuditEntry;
    expect(entry.entity).toBe("aiProjectSettings");
    expect(entry.action).toBe("ai.settings");
  });

  it("refuses action/table mispairing by name", () => {
    expect(() => fromCloudRecord("auditLog", cloudAudit({
      table_name: "points",
    }))).toThrow(/does not pair/);
    expect(() => fromCloudRecord("auditLog", cloudAudit({
      action: "point.create",
    }))).toThrow(/does not pair/);
    expect(() => fromCloudRecord("auditLog", cloudAudit({
      action: "ai.settings",
    }))).toThrow(/does not pair/);
    expect(() => fromCloudRecord("auditLog", cloudAudit({
      table_name: "ai_nope",
    }))).toThrow(/unknown table_name/);
  });

  it("refuses to push a server-written ai.* row from a client", () => {
    const pulled = fromCloudRecord("auditLog", cloudAudit({})) as AuditEntry;
    expect(() => toCloudRecord("auditLog", pulled)).toThrow(SyncError);
    expect(() => toCloudRecord("auditLog", pulled))
      .toThrow(/server-written/);
    const settings: AuditEntry = {
      id: pulled.id, projectId: PROJECT, actorId: ACTOR,
      action: "ai.settings", entity: "aiProjectSettings",
      recordId: PROJECT, at: STAMP,
    };
    expect(() => toCloudRecord("auditLog", settings))
      .toThrow(/server-written/);
  });
});

describe("M5/M6 migration 0013 text guards", () => {
  const sql = readFileSync(
    join(process.cwd(), "supabase/migrations/0013_ai_assistant.sql"),
    "utf8",
  );

  it("hard cap ceilings are 10x defaults, not 100M tokens", () => {
    expect(sql).toContain("daily_request_cap BETWEEN 1 AND 1000");
    expect(sql).toContain("daily_token_cap BETWEEN 1000 AND 5000000");
    expect(sql).toContain(
      "per_user_daily_token_cap BETWEEN 1000 AND 5000000");
    expect(sql).not.toContain("100000000");
  });

  it("cap raise above default requires the project creator", () => {
    expect(sql).toContain("ai-cap-raise-owner-only");
    expect(sql).toContain("NEW.updated_by <> v_creator");
    expect(sql).toContain("ADMIN/OWNER CONFLATION, declared");
  });

  it("settings toggle/cap change is trigger-audited, unforgable", () => {
    expect(sql).toContain("audit_ai_settings_change");
    expect(sql).toContain("'ai.settings', 'ai_project_settings'");
    expect(sql).toContain("survem.ai_settings_audit");
    expect(sql).toContain("trigger-written only");
    expect(sql).toContain("previousDailyTokenCap");
  });

  it("reconcile fills tokens_reported once; caps count greater", () => {
    expect(sql).toContain("tokens_reported integer");
    expect(sql).toContain("ai_usage_reconcile");
    expect(sql).toContain("u.tokens_reported IS NULL");
    expect(sql).toContain("u.actor = auth.uid()");
    expect(sql).toContain("greatest(u.tokens_reserved,");
    expect(sql).not.toContain("sum(u.tokens_reserved)");
    expect(sql).toContain("'tokensReported'");
  });
});

describe("M6/M8 edge function text guards", () => {
  const index = readFileSync(
    join(process.cwd(), "supabase/functions/ai-assistant/index.ts"),
    "utf8",
  );
  const provider = readFileSync(
    join(process.cwd(), "supabase/functions/ai-assistant/provider.ts"),
    "utf8",
  );
  const request = readFileSync(
    join(process.cwd(), "supabase/functions/ai-assistant/request.ts"),
    "utf8",
  );

  it("estimate is exact-prompt, dense, plus full output cap", () => {
    expect(provider).toContain("buildUserMessage(req).length");
    expect(provider).toContain("Math.ceil((chars * 2) / 3) + maxOutput");
  });

  it("reconciles reported tokens and names failure honestly", () => {
    expect(index).toContain("rpc/ai_usage_reconcile");
    expect(index).toContain("tokensReconciled");
    expect(index).toContain("tokensOverReserved");
  });

  it("distinct named errors per cause (no false not-configured)", () => {
    for (const code of [
      "ai-provider-unavailable", "ai-provider-misconfigured",
      "ai-provider-auth-failed", "ai-provider-rate-limited",
      "ai-provider-unreachable", "ai-cloud-unavailable",
      "ai-auth-unavailable", "ai-usage-unavailable",
      "ai-settings-invalid", "ai-internal-error", "auditWritten",
    ]) {
      expect(index + request).toContain(code);
    }
    // Cloud network failure is a sentinel, never empty rows.
    expect(request).toContain("status: 0");
    expect(index).not.toContain("SERVICE_ROLE");
    expect(provider).not.toContain("SERVICE_ROLE");
  });
});
