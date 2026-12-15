/**
 * Assistant cloud client units — SURVEM-PS-21 M8: honest error
 * causes (offline vs not-configured vs cap vs provider), reply
 * parsing caps. No network: pure mapping/parsing only.
 */
import { describe, expect, it } from "vitest";
import {
  cloudErrorKey,
  namedInvokeErrorCode,
  parseCloudReply,
} from "../assistant-cloud";
import { enAi } from "../../lib/i18n/en-ai";
import { arAi } from "../../lib/i18n/ar-ai";

describe("cloudErrorKey (M8 honest causes)", () => {
  it("each cause maps to its own text, never one generic blame", () => {
    expect(cloudErrorKey("network")).toBe("ai.error.offline");
    expect(cloudErrorKey("ai-cloud-not-ready")).toBe("ai.error.notReady");
    expect(cloudErrorKey("ai-provider-unavailable")).toBe(
      "ai.error.providerUnavailable",
    );
    expect(cloudErrorKey("ai-provider-error")).toBe("ai.error.providerError");
    expect(cloudErrorKey("ai-cap-exceeded")).toBe("ai.error.capExceeded");
    // Server review codes keep their own honest causes.
    expect(cloudErrorKey("ai-provider-misconfigured")).toBe(
      "ai.error.providerMisconfigured",
    );
    expect(cloudErrorKey("ai-provider-auth-failed")).toBe(
      "ai.error.providerMisconfigured",
    );
    expect(cloudErrorKey("ai-provider-rate-limited")).toBe(
      "ai.error.providerRateLimited",
    );
    expect(cloudErrorKey("ai-cloud-unavailable")).toBe(
      "ai.error.cloudUnavailable",
    );
    expect(cloudErrorKey("ai-auth-unavailable")).toBe(
      "ai.error.cloudUnavailable",
    );
    expect(cloudErrorKey("ai-settings-invalid")).toBe("ai.error.generic");
    expect(cloudErrorKey("ai-not-enabled")).toBe("ai.error.notEnabled");
    expect(cloudErrorKey("ai-usage-reserve-failed")).toBe(
      "ai.error.usageReserveFailed",
    );
    expect(cloudErrorKey("ai-audit-failed")).toBe("ai.error.auditFailed");
    expect(cloudErrorKey("ai-malformed-reply")).toBe("ai.error.malformedReply");
    expect(cloudErrorKey("something-new")).toBe("ai.error.generic");
  });

  it("offline/provider texts do not claim a cause they cannot know", () => {
    expect(enAi["ai.error.offline"]).toMatch(/offline|connection/i);
    expect(enAi["ai.error.offline"]).not.toMatch(/provider.*configured/i);
    // A failed provider call may have consumed usage: no
    // "nothing was charged" claim there.
    expect(enAi["ai.error.providerError"]).not.toMatch(/nothing was charged/i);
    expect(enAi["ai.error.providerError"]).toMatch(/may still count/i);
    expect(enAi["ai.error.notReady"]).toMatch(/not.*deployed|migration/i);
  });

  it("ar/en ai keys are in parity", () => {
    expect(Object.keys(arAi).sort()).toEqual(Object.keys(enAi).sort());
  });
});

describe("namedInvokeErrorCode", () => {
  it("prefers the server's named code", async () => {
    await expect(
      namedInvokeErrorCode(null, { error: "ai-cap-exceeded" }),
    ).resolves.toBe("ai-cap-exceeded");
    const error = {
      message: "Edge Function returned a non-2xx status code",
      context: {
        status: 503,
        json: async () => ({ error: "ai-provider-unavailable" }),
      },
    };
    await expect(namedInvokeErrorCode(error, null)).resolves.toBe(
      "ai-provider-unavailable",
    );
  });

  it("falls back to honest status/message causes, else unknown", async () => {
    const notDeployed = {
      message: "non-2xx",
      context: {
        status: 404,
        json: async () => {
          throw new Error("not json");
        },
      },
    };
    await expect(namedInvokeErrorCode(notDeployed, null)).resolves.toBe(
      "ai-cloud-not-ready",
    );
    await expect(
      namedInvokeErrorCode(new Error("Failed to fetch"), null),
    ).resolves.toBe("network");
    // Unknown cause is declared unknown, not blamed on provider.
    await expect(namedInvokeErrorCode(new Error("boom"), null)).resolves.toBe(
      "ai-unknown-error",
    );
    expect(cloudErrorKey("ai-unknown-error")).toBe("ai.error.generic");
  });
});

describe("parseCloudReply", () => {
  it("rejects malformed replies and caps oversized fields", () => {
    expect(parseCloudReply(null)).toBeNull();
    expect(parseCloudReply({ text: 42 })).toBeNull();
    const reply = parseCloudReply({
      text: "x".repeat(25_000),
      truncated: false,
      citations: [{ id: "a".repeat(200), label: "b".repeat(300) }],
      citedIds: ["qaRun:run-1"],
      unknownCitationIds: "nope",
    });
    expect(reply?.text).toHaveLength(20_000);
    expect(reply?.truncated).toBe(true);
    expect(reply?.citations[0].id).toHaveLength(128);
    expect(reply?.citations[0].label).toHaveLength(256);
    expect(reply?.unknownCitationIds).toEqual([]);
  });
});
