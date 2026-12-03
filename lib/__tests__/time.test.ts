/**
 * Monotonic clock tests — regression test for the intermittent AC-02
 * creation-order failure (two records created in the same millisecond
 * got equal `createdAt` stamps and Dexie ordered them by random UUID,
 * so the suite failed about 1 run in 6).
 */
import { describe, expect, it } from "vitest";
import { now } from "../time";

describe("now()", () => {
  it("is strictly increasing across a burst of calls", () => {
    const stamps: number[] = [];
    for (let i = 0; i < 1000; i++) {
      stamps.push(now());
    }
    for (let i = 1; i < stamps.length; i++) {
      expect(stamps[i]).toBeGreaterThan(stamps[i - 1]);
    }
  });

  it("returns plausible epoch-millisecond timestamps", () => {
    const stamp = now();
    expect(stamp).toBeGreaterThan(1_700_000_000_000);
    expect(stamp).toBeLessThanOrEqual(Date.now() + 60_000);
  });
});
