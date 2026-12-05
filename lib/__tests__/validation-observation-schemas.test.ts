/**
 * Observation `values` schemas tests — SURVEM-PS-03 P-02 (§4.6, closes
 * PS-02 D-10).
 *
 * Split out of ./validation-points.test.ts so neither file exceeds the
 * 500-line Baseline rule. Pure validation — no Dexie, so no
 * fake-indexeddb import is needed here.
 */
import { describe, expect, it } from "vitest";
import {
  OBSERVATION_VALUE_SCHEMAS,
  validateObservation,
} from "../validation-points";

const OBSERVATION_ID = "44444444-4444-4444-8444-444444444444";
const DATASET_ID = "22222222-2222-4222-8222-222222222222";
const POINT_ID = "33333333-3333-4333-8333-333333333333";
const NOW = 1764800000000;

function validObservation() {
  return {
    id: OBSERVATION_ID,
    datasetId: DATASET_ID,
    pointId: POINT_ID,
    targetCode: "P-001",
    instrument: "total-station",
    method: "total-station",
    values: { hzAngle: 123.456, vAngle: 89.1, slopeDist: 45.678 },
    measuredAt: NOW,
    notes: "Morning session",
    status: "active",
    createdBy: "user-1",
    createdAt: NOW,
    updatedAt: NOW,
  };
}

describe("validateObservation values schemas (§4.6, closes D-10)", () => {
  function withValues(
    method: string,
    values: Record<string, number>,
  ) {
    return validateObservation({
      ...validObservation(),
      method,
      values,
    });
  }

  it("publishes the §4.6 schema table, one entry per method", () => {
    expect(Object.keys(OBSERVATION_VALUE_SCHEMAS).sort()).toEqual([
      "gnss",
      "level",
      "manual",
      "other",
      "total-station",
    ]);
    expect(OBSERVATION_VALUE_SCHEMAS["total-station"]).toEqual({
      allowed: [
        "hzAngle",
        "vAngle",
        "slopeDist",
        "instrumentHeight",
        "targetHeight",
      ],
      required: ["hzAngle", "vAngle", "slopeDist"],
    });
    expect(OBSERVATION_VALUE_SCHEMAS.gnss).toEqual({
      allowed: ["satellites", "hdop", "vdop", "pdop", "rms"],
      required: [],
    });
    expect(OBSERVATION_VALUE_SCHEMAS.level).toEqual({
      allowed: ["backsight", "foresight", "instrumentHeight"],
      required: ["backsight", "foresight"],
    });
    expect(OBSERVATION_VALUE_SCHEMAS.manual).toEqual({
      allowed: [],
      required: [],
    });
    expect(OBSERVATION_VALUE_SCHEMAS.other).toEqual({
      allowed: [],
      required: [],
    });
  });

  it("total-station: accepts the full set plus the optional heights", () => {
    expect(
      withValues("total-station", {
        hzAngle: 123.456,
        vAngle: 89.1,
        slopeDist: 45.678,
        instrumentHeight: 1.5,
        targetHeight: 2.0,
      }).ok,
    ).toBe(true);
  });

  it("total-station: rejects a missing required key and an unknown key", () => {
    const missing = withValues("total-station", {
      hzAngle: 123.456,
      vAngle: 89.1,
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.errors.join(" ")).toMatch(/values\.slopeDist is required/);
    }
    const unknown = withValues("total-station", {
      hzAngle: 123.456,
      vAngle: 89.1,
      slopeDist: 45.678,
      lat: 30.05,
    });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.errors.join(" ")).toMatch(
        /values\.lat is not allowed for method "total-station"/,
      );
    }
  });

  it("gnss: accepts any subset, and rejects keys outside the five", () => {
    expect(withValues("gnss", { satellites: 8, hdop: 1.2 }).ok).toBe(true);
    expect(withValues("gnss", { rms: 0.02 }).ok).toBe(true);
    const bad = withValues("gnss", { lat: 30.05, lon: 31.25 });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.join(" ")).toMatch(
        /values\.lat is not allowed for method "gnss"/,
      );
    }
  });

  it("level: requires backsight and foresight, allows instrumentHeight", () => {
    expect(
      withValues("level", {
        backsight: 1.234,
        foresight: 0.987,
        instrumentHeight: 1.5,
      }).ok,
    ).toBe(true);
    const missing = withValues("level", { backsight: 1.234 });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.errors.join(" ")).toMatch(
        /values\.foresight is required/,
      );
    }
    expect(
      withValues("level", {
        backsight: 1.234,
        foresight: 0.987,
        slopeDist: 10,
      }).ok,
    ).toBe(false);
  });

  it("manual and other: free-form keys by pattern, nothing required", () => {
    expect(withValues("manual", { temp_C: 21.5, note1: 1 }).ok).toBe(true);
    expect(withValues("other", { customValue: 3 }).ok).toBe(true);
    expect(withValues("manual", {}).ok).toBe(true);
    const digitFirst = withValues("manual", { "1stReading": 1 });
    expect(digitFirst.ok).toBe(false);
    if (!digitFirst.ok) {
      expect(digitFirst.errors.join(" ")).toMatch(
        /values key "1stReading" is not a valid free-form key/,
      );
    }
    expect(withValues("manual", { "bad-key": 1 }).ok).toBe(false);
  });

  it("empty values stay allowed for every method (PS-02 rule)", () => {
    for (const method of [
      "total-station",
      "gnss",
      "level",
      "manual",
      "other",
    ] as const) {
      expect(withValues(method, {}).ok).toBe(true);
    }
  });

  it("an unknown method reports only the method error, no schema errors", () => {
    const result = withValues("laser-scan", { hzAngle: 1 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/method must be one of/);
      expect(result.errors.join(" ")).not.toMatch(/values\./);
    }
  });
});

