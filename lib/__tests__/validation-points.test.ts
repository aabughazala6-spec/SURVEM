import { describe, expect, it } from "vitest";
import { validateCrsDescriptor, validateDataset } from "../validation";
import { validateObservation, validatePoint } from "../validation-points";

const POINT_ID = "33333333-3333-4333-8333-333333333333";
const DATASET_ID = "22222222-2222-4222-8222-222222222222";
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const OBSERVATION_ID = "44444444-4444-4444-8444-444444444444";
const NOW = 1764800000000;

function validPoint() {
  return {
    id: POINT_ID,
    datasetId: DATASET_ID,
    code: "P-001",
    easting: 500_000,
    northing: 1_500_000,
    elevation: 120,
    heightKind: "unknown",
    crs: "EPSG:22992",
    description: "Control point at the site gate",
    accuracy: { sigmaE: 0.02, sigmaN: 0.02, sigmaH: 0.03, fix: "fixed" },
    origin: "manual",
    status: "active",
    createdBy: "user-1",
    createdAt: NOW,
    updatedAt: NOW,
  };
}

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

function validCrs() {
  return {
    id: "EPSG:22992",
    name: "Egypt 1907 / Red Belt",
    family: "egypt-1907",
    towgs84: "-130.5,-105.3,145.6,0,0,0,0",
  };
}

function validDataset() {
  return {
    id: DATASET_ID,
    projectId: PROJECT_ID,
    name: "Field Traverse A",
    type: "field",
    status: "active",
    version: 1,
    ownerId: "user-1",
    source: { kind: "total-station", reference: "TS-014" },
    createdAt: NOW,
    updatedAt: NOW,
  };
}

describe("validateCrsDescriptor", () => {
  it("accepts a valid descriptor, with and without towgs84", () => {
    expect(validateCrsDescriptor(validCrs()).ok).toBe(true);
    const { towgs84: _towgs84, ...withoutTowgs84 } = validCrs();
    expect(validateCrsDescriptor(withoutTowgs84).ok).toBe(true);
  });

  it("rejects a missing id or name", () => {
    expect(validateCrsDescriptor({ ...validCrs(), id: "  " }).ok).toBe(false);
    expect(validateCrsDescriptor({ ...validCrs(), name: "" }).ok).toBe(false);
  });

  it("rejects a family outside the closed enum", () => {
    const result = validateCrsDescriptor({ ...validCrs(), family: "nad83" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/crs.family must be one of/);
    }
  });

  it("rejects a non-string towgs84", () => {
    expect(validateCrsDescriptor({ ...validCrs(), towgs84: 42 }).ok).toBe(false);
  });
});

describe("validatePoint", () => {
  it("accepts a valid point with its CRS family guards", () => {
    expect(validatePoint(validPoint(), { crsFamily: "egypt-1907" }).ok).toBe(
      true,
    );
  });

  it("accepts a valid point without a family (finiteness only)", () => {
    expect(validatePoint(validPoint()).ok).toBe(true);
  });

  it("accepts a 2D point (null elevation) and optional fields omitted", () => {
    const { accuracy: _accuracy, description: _description, ...minimal } =
      validPoint();
    const result = validatePoint(
      { ...minimal, elevation: null },
      { crsFamily: "egypt-1907" },
    );
    expect(result.ok).toBe(true);
  });

  it("rejects a missing datasetId and a non-UUID id", () => {
    expect(validatePoint({ ...validPoint(), datasetId: "" }).ok).toBe(false);
    expect(validatePoint({ ...validPoint(), id: "not-a-uuid" }).ok).toBe(false);
  });

  it("rejects a bad code: empty, spaces-only, and over 64 chars", () => {
    expect(validatePoint({ ...validPoint(), code: "" }).ok).toBe(false);
    expect(validatePoint({ ...validPoint(), code: "   " }).ok).toBe(false);
    expect(validatePoint({ ...validPoint(), code: "P".repeat(65) }).ok).toBe(
      false,
    );
  });

  it("accepts a 64-char code", () => {
    expect(validatePoint({ ...validPoint(), code: "P".repeat(64) }).ok).toBe(
      true,
    );
  });

  it("rejects a duplicate code against sibling codes (case-insensitive, trimmed)", () => {
    const result = validatePoint(
      { ...validPoint(), code: "  p-001 " },
      { siblingCodes: ["P-002", "P-001"] },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/already exists in this Dataset/);
    }
  });

  it("accepts a code that does not clash, and any code when no siblings are given", () => {
    expect(
      validatePoint({ ...validPoint() }, { siblingCodes: ["P-002"] }).ok,
    ).toBe(true);
    expect(validatePoint({ ...validPoint() }).ok).toBe(true);
  });

  it("rejects NaN and Infinity coordinates", () => {
    expect(validatePoint({ ...validPoint(), easting: Number.NaN }).ok).toBe(
      false,
    );
    expect(
      validatePoint({ ...validPoint(), northing: Number.POSITIVE_INFINITY })
        .ok,
    ).toBe(false);
  });

  it("rejects coordinates outside the UTM guards", () => {
    const opts = { crsFamily: "utm" as const };
    expect(validatePoint({ ...validPoint(), easting: 99_999 }, opts).ok).toBe(
      false,
    );
    expect(validatePoint({ ...validPoint(), easting: 900_001 }, opts).ok).toBe(
      false,
    );
    expect(validatePoint({ ...validPoint(), northing: -1 }, opts).ok).toBe(
      false,
    );
    expect(
      validatePoint({ ...validPoint(), northing: 10_000_001 }, opts).ok,
    ).toBe(false);
  });

  it("accepts UTM boundary values", () => {
    const opts = { crsFamily: "utm" as const };
    expect(
      validatePoint(
        { ...validPoint(), easting: 100_000, northing: 0 },
        opts,
      ).ok,
    ).toBe(true);
    expect(
      validatePoint(
        { ...validPoint(), easting: 900_000, northing: 10_000_000 },
        opts,
      ).ok,
    ).toBe(true);
  });

  it("rejects coordinates outside the Egypt 1907 guards", () => {
    const opts = { crsFamily: "egypt-1907" as const };
    expect(validatePoint({ ...validPoint(), easting: -1 }, opts).ok).toBe(
      false,
    );
    expect(
      validatePoint({ ...validPoint(), easting: 1_000_001 }, opts).ok,
    ).toBe(false);
    expect(
      validatePoint({ ...validPoint(), northing: 2_000_001 }, opts).ok,
    ).toBe(false);
  });

  it("accepts Egypt 1907 boundary values", () => {
    const opts = { crsFamily: "egypt-1907" as const };
    expect(
      validatePoint({ ...validPoint(), easting: 0, northing: 0 }, opts).ok,
    ).toBe(true);
    expect(
      validatePoint(
        { ...validPoint(), easting: 1_000_000, northing: 2_000_000 },
        opts,
      ).ok,
    ).toBe(true);
  });

  it("rejects coordinates outside the WGS84 geographic guards", () => {
    const opts = { crsFamily: "wgs84-geographic" as const };
    // easting is longitude (-180..180), northing is latitude (-90..90).
    expect(
      validatePoint({ ...validPoint(), easting: 181, northing: 30 }, opts).ok,
    ).toBe(false);
    expect(
      validatePoint({ ...validPoint(), easting: -181, northing: 30 }, opts).ok,
    ).toBe(false);
    expect(
      validatePoint({ ...validPoint(), easting: 30, northing: 91 }, opts).ok,
    ).toBe(false);
    expect(
      validatePoint({ ...validPoint(), easting: 30, northing: -91 }, opts).ok,
    ).toBe(false);
  });

  it("accepts WGS84 geographic boundary values", () => {
    const opts = { crsFamily: "wgs84-geographic" as const };
    expect(
      validatePoint({ ...validPoint(), easting: -180, northing: -90 }, opts)
        .ok,
    ).toBe(true);
    expect(
      validatePoint({ ...validPoint(), easting: 180, northing: 90 }, opts).ok,
    ).toBe(true);
  });

  it("rejects an elevation outside -500..9000 m, and a missing elevation", () => {
    expect(validatePoint({ ...validPoint(), elevation: 9001 }).ok).toBe(false);
    expect(validatePoint({ ...validPoint(), elevation: -501 }).ok).toBe(false);
    expect(validatePoint({ ...validPoint(), elevation: Number.NaN }).ok).toBe(
      false,
    );
    const { elevation: _elevation, ...noElevation } = validPoint();
    expect(validatePoint(noElevation).ok).toBe(false);
  });

  it("accepts elevation boundaries -500 and 9000", () => {
    expect(validatePoint({ ...validPoint(), elevation: -500 }).ok).toBe(true);
    expect(validatePoint({ ...validPoint(), elevation: 9000 }).ok).toBe(true);
  });

  it("rejects a bad heightKind, origin, or status", () => {
    expect(validatePoint({ ...validPoint(), heightKind: "msl" }).ok).toBe(
      false,
    );
    expect(validatePoint({ ...validPoint(), origin: "gps" }).ok).toBe(false);
    expect(validatePoint({ ...validPoint(), status: "draft" }).ok).toBe(false);
  });

  it("rejects a bad accuracy: negative sigma, sigma over 100 m, NaN sigma, non-string fix", () => {
    expect(
      validatePoint({
        ...validPoint(),
        accuracy: { sigmaE: -0.01 },
      }).ok,
    ).toBe(false);
    expect(
      validatePoint({
        ...validPoint(),
        accuracy: { sigmaN: 100.01 },
      }).ok,
    ).toBe(false);
    expect(
      validatePoint({
        ...validPoint(),
        accuracy: { sigmaH: Number.NaN },
      }).ok,
    ).toBe(false);
    expect(
      validatePoint({
        ...validPoint(),
        accuracy: { fix: 42 },
      }).ok,
    ).toBe(false);
  });

  it("accepts sigma 0 and sigma 100, and accuracy omitted entirely", () => {
    expect(
      validatePoint({
        ...validPoint(),
        accuracy: { sigmaE: 0, sigmaN: 100, sigmaH: 0 },
      }).ok,
    ).toBe(true);
    const { accuracy: _accuracy, ...noAccuracy } = validPoint();
    expect(validatePoint(noAccuracy).ok).toBe(true);
  });

  it("rejects an empty crs string", () => {
    expect(validatePoint({ ...validPoint(), crs: "  " }).ok).toBe(false);
  });
});

describe("validateObservation", () => {
  it("accepts a valid observation, with and without pointId", () => {
    expect(validateObservation(validObservation()).ok).toBe(true);
    const { pointId: _pointId, ...noPointId } = validObservation();
    expect(validateObservation(noPointId).ok).toBe(true);
  });

  it("rejects a missing datasetId and a non-UUID id or pointId", () => {
    expect(
      validateObservation({ ...validObservation(), datasetId: "" }).ok,
    ).toBe(false);
    expect(validateObservation({ ...validObservation(), id: "x" }).ok).toBe(
      false,
    );
    expect(
      validateObservation({ ...validObservation(), pointId: "x" }).ok,
    ).toBe(false);
  });

  it("rejects a bad targetCode: empty, spaces-only, over 64 chars", () => {
    expect(
      validateObservation({ ...validObservation(), targetCode: "" }).ok,
    ).toBe(false);
    expect(
      validateObservation({ ...validObservation(), targetCode: "   " }).ok,
    ).toBe(false);
    expect(
      validateObservation({ ...validObservation(), targetCode: "T".repeat(65) })
        .ok,
    ).toBe(false);
  });

  it("rejects an empty instrument and a method outside the closed enum", () => {
    expect(
      validateObservation({ ...validObservation(), instrument: " " }).ok,
    ).toBe(false);
    const result = validateObservation({
      ...validObservation(),
      method: "photogrammetry",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/method must be one of/);
    }
  });

  it("rejects values that are missing, not an object, or hold non-finite entries", () => {
    const { values: _values, ...noValues } = validObservation();
    expect(validateObservation(noValues).ok).toBe(false);
    expect(
      validateObservation({ ...validObservation(), values: "not-a-map" }).ok,
    ).toBe(false);
    expect(
      validateObservation({
        ...validObservation(),
        values: { slopeDist: Number.NaN },
      }).ok,
    ).toBe(false);
    expect(
      validateObservation({
        ...validObservation(),
        values: { slopeDist: Number.POSITIVE_INFINITY },
      }).ok,
    ).toBe(false);
    expect(
      validateObservation({
        ...validObservation(),
        values: { slopeDist: "45.6" },
      }).ok,
    ).toBe(false);
  });

  it("accepts an empty values map (presence is required, not non-emptiness)", () => {
    expect(validateObservation({ ...validObservation(), values: {} }).ok).toBe(
      true,
    );
  });

  it("rejects a bad measuredAt and a bad status", () => {
    expect(
      validateObservation({ ...validObservation(), measuredAt: -1 }).ok,
    ).toBe(false);
    expect(
      validateObservation({ ...validObservation(), measuredAt: Number.NaN })
        .ok,
    ).toBe(false);
    expect(validateObservation({ ...validObservation(), status: "draft" }).ok).toBe(
      false,
    );
  });
});

describe("validateDataset with PS-02 crs field (§4.3)", () => {
  it("accepts a dataset without crs (pre-PS-02 datasets stay valid)", () => {
    expect(validateDataset(validDataset(), { siblingNames: [] }).ok).toBe(
      true,
    );
  });

  it("accepts a dataset with a valid crs descriptor", () => {
    expect(
      validateDataset({ ...validDataset(), crs: validCrs() }, { siblingNames: [] })
        .ok,
    ).toBe(true);
  });

  it("rejects a dataset with an invalid crs descriptor", () => {
    const result = validateDataset(
      { ...validDataset(), crs: { ...validCrs(), family: "nad83" } },
      { siblingNames: [] },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/crs: crs.family must be one of/);
    }
  });
});
