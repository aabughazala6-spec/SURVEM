/**
 * Import mapping tests — SURVEM-PS-03 P-04 (§4.2, §4.3, §4.4).
 *
 * Pure functions (no Dexie): header auto-detection, mapping
 * validation, code generation, and the row→point conversion with
 * its row-error, duplicate and warning rules.
 */
import { describe, expect, it } from "vitest";
import {
  detectMapping,
  generateCode,
  suggestXyzMapping,
  validateMapping,
} from "../import-mapping";
import { mapRowsToPoints, type MapRowsInput } from "../import-rows";
import type { ImportMapping } from "../import-types";
import { TEST_CRS_ID } from "./db-helpers";

const SESSION_ID = "00000000-0000-4000-8000-000000000001";

function baseMapping(): ImportMapping {
  return {
    code: { kind: "column", column: { by: "header", name: "code" } },
    easting: { by: "header", name: "easting" },
    northing: { by: "header", name: "northing" },
    ignoredColumns: [],
  };
}

function mapInput(
  rows: readonly (readonly string[])[],
  overrides: Partial<MapRowsInput> = {},
): MapRowsInput {
  return {
    format: "csv",
    rows,
    headers: ["code", "easting", "northing"],
    mapping: baseMapping(),
    datasetId: "00000000-0000-4000-8000-000000000002",
    datasetCrsId: TEST_CRS_ID,
    crsFamily: "egypt-1907",
    existingCodes: new Set<string>(),
    sessionId: SESSION_ID,
    actor: "user-admin",
    ...overrides,
  };
}

describe("detectMapping (§4.2, D-20)", () => {
  it("detects the standard headers and reports no missing fields", () => {
    const { mapping, missing } = detectMapping([
      "code",
      "easting",
      "northing",
      "elevation",
      "description",
      "sigmaE",
      "fix",
    ]);
    expect(missing).toEqual([]);
    expect(mapping.code).toEqual({
      kind: "column",
      column: { by: "header", name: "code" },
    });
    expect(mapping.easting).toEqual({ by: "header", name: "easting" });
    expect(mapping.elevation).toEqual({ by: "header", name: "elevation" });
    expect(mapping.description).toEqual({
      by: "header",
      name: "description",
    });
    expect(mapping.accuracy?.sigmaE).toEqual({
      by: "header",
      name: "sigmaE",
    });
    expect(mapping.accuracy?.fix).toEqual({ by: "header", name: "fix" });
    expect(mapping.ignoredColumns).toEqual([]);
  });

  it("matches case- and space-insensitively, and sigma_e style", () => {
    const { mapping, missing } = detectMapping([
      "Point No",
      "X",
      "Y",
      "Elev",
      "Sigma_E",
      "Note",
    ]);
    expect(missing).toEqual([]);
    expect(mapping.code).toEqual({
      kind: "column",
      column: { by: "header", name: "Point No" },
    });
    expect(mapping.easting).toEqual({ by: "header", name: "X" });
    expect(mapping.northing).toEqual({ by: "header", name: "Y" });
    expect(mapping.elevation).toEqual({ by: "header", name: "Elev" });
    expect(mapping.accuracy?.sigmaE).toEqual({
      by: "header",
      name: "Sigma_E",
    });
    expect(mapping.description).toEqual({ by: "header", name: "Note" });
  });

  it("lists missing required fields and defaults code to reject", () => {
    const { mapping, missing } = detectMapping(["a", "b", "c"]);
    expect(missing).toEqual(["code", "easting", "northing"]);
    expect(mapping.code).toEqual({ kind: "reject" });
    expect(mapping.ignoredColumns).toHaveLength(3);
  });

  it("records unbound columns as ignored", () => {
    const { mapping } = detectMapping(["code", "easting", "northing", "junk"]);
    expect(mapping.ignoredColumns).toEqual([
      { by: "header", name: "junk" },
    ]);
  });
});

describe("suggestXyzMapping (§4.5)", () => {
  it("maps 4 fields as code + E + N + Z", () => {
    const mapping = suggestXyzMapping(4);
    expect(mapping.code).toEqual({
      kind: "column",
      column: { by: "index", index: 0 },
    });
    expect(mapping.easting).toEqual({ by: "index", index: 1 });
    expect(mapping.northing).toEqual({ by: "index", index: 2 });
    expect(mapping.elevation).toEqual({ by: "index", index: 3 });
  });

  it("maps 3 fields as E + N + Z with code rejected", () => {
    const mapping = suggestXyzMapping(3);
    expect(mapping.code).toEqual({ kind: "reject" });
    expect(mapping.easting).toEqual({ by: "index", index: 0 });
    expect(mapping.northing).toEqual({ by: "index", index: 1 });
    expect(mapping.elevation).toEqual({ by: "index", index: 2 });
  });
});

describe("validateMapping (§4.2)", () => {
  it("accepts a complete mapping and recomputes ignored columns", () => {
    const mapping = baseMapping();
    mapping.ignoredColumns = [{ by: "header", name: "easting" }];
    const result = validateMapping(mapping, [
      "code",
      "easting",
      "northing",
      "extra",
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.ignoredColumns).toEqual([
      { by: "header", name: "extra" },
    ]);
  });

  it("rejects an unmapped required field", () => {
    const { mapping } = detectMapping(["code", "easting", "northing"]);
    const result = validateMapping(
      { ...mapping, northing: { by: "index", index: -1 } },
      ["code", "easting", "northing"],
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/northing is not mapped/);
  });

  it("rejects a column bound twice", () => {
    const mapping = baseMapping();
    mapping.northing = { by: "header", name: "easting" };
    const result = validateMapping(mapping, ["code", "easting", "northing"]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/bound twice/);
  });

  it("rejects a bound header that appears twice in the file", () => {
    const result = validateMapping(baseMapping(), [
      "code",
      "easting",
      "easting",
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/appears 2 times/);
  });

  it("rejects an empty generation prefix", () => {
    const mapping = baseMapping();
    mapping.code = { kind: "generated", prefix: "  " };
    const result = validateMapping(mapping, ["code", "easting", "northing"]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/non-empty prefix/);
  });

  it("accepts an index-bound column and does not list it as ignored", () => {
    const mapping: ImportMapping = {
      code: { kind: "column", column: { by: "index", index: 0 } },
      easting: { by: "index", index: 1 },
      northing: { by: "index", index: 2 },
      ignoredColumns: [],
    };
    const result = validateMapping(mapping, ["code", "easting", "northing"]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.ignoredColumns).toEqual([]);
  });
});

describe("generateCode (§4.4)", () => {
  it("zero-pads to four digits", () => {
    expect(generateCode("IMP-", 1)).toBe("IMP-0001");
    expect(generateCode("IMP-", 42)).toBe("IMP-0042");
    expect(generateCode("IMP-", 10000)).toBe("IMP-10000");
  });
});

describe("mapRowsToPoints (§4.3)", () => {
  it("converts valid rows to imported points with lineage", async () => {
    const result = await mapRowsToPoints(
      mapInput([
        ["P-001", "500000", "1000000"],
        ["P-002", "500100", "1000100"],
      ]),
    );
    expect(result.rowErrors).toEqual([]);
    expect(result.points).toHaveLength(2);
    expect(result.points[0]).toMatchObject({
      datasetId: "00000000-0000-4000-8000-000000000002",
      code: "P-001",
      easting: 500_000,
      northing: 1_000_000,
      elevation: null,
      heightKind: "unknown",
      crs: TEST_CRS_ID,
      origin: "imported",
      status: "active",
      sourceRecordId: SESSION_ID,
      createdBy: "user-admin",
    });
  });

  it("maps elevation, description, accuracy and heightKind columns", async () => {
    const mapping = baseMapping();
    mapping.elevation = { by: "header", name: "elev" };
    mapping.description = { by: "header", name: "desc" };
    mapping.heightKind = { kind: "constant", value: "orthometric" };
    mapping.accuracy = {
      sigmaE: { by: "header", name: "se" },
      fix: { by: "header", name: "fix" },
    };
    const result = await mapRowsToPoints(
      mapInput([["P-001", "500000", "1000000", "120.5", "gate", "0.02", "fixed"]], {
        headers: ["code", "easting", "northing", "elev", "desc", "se", "fix"],
        mapping,
      }),
    );
    expect(result.rowErrors).toEqual([]);
    expect(result.points[0]).toMatchObject({
      elevation: 120.5,
      description: "gate",
      heightKind: "orthometric",
      accuracy: { sigmaE: 0.02, fix: "fixed" },
    });
  });

  it("rejects a non-number in a numeric column with row number and reason", async () => {
    const result = await mapRowsToPoints(
      mapInput([
        ["P-001", "500000", "1000000"],
        ["P-002", "abc", "1000000"],
        ["P-003", "500000", "1,5"],
      ]),
    );
    expect(result.points).toHaveLength(1);
    expect(result.rowErrors).toEqual([
      { rowNumber: 2, reason: 'row 2: easting "abc" is not a number' },
      { rowNumber: 3, reason: 'row 3: northing "1,5" is not a number' },
    ]);
  });

  it("rejects an empty required cell", async () => {
    const result = await mapRowsToPoints(
      mapInput([["P-001", "", "1000000"]]),
    );
    expect(result.points).toHaveLength(0);
    expect(result.rowErrors[0].reason).toMatch(/easting is empty/);
  });

  it("rejects a coordinate outside the CRS family range", async () => {
    const result = await mapRowsToPoints(
      mapInput([["P-001", "99999999", "1000000"]]),
    );
    expect(result.points).toHaveLength(0);
    expect(result.rowErrors[0].reason).toMatch(/outside the egypt-1907 range/);
  });

  it("rejects an elevation outside -500..9000 m and a sigma over 100 m", async () => {
    const mapping = baseMapping();
    mapping.elevation = { by: "header", name: "elev" };
    mapping.accuracy = { sigmaE: { by: "header", name: "se" } };
    const result = await mapRowsToPoints(
      mapInput(
        [
          ["P-001", "500000", "1000000", "99999", ""],
          ["P-002", "500000", "1000000", "100", "150"],
        ],
        {
          headers: ["code", "easting", "northing", "elev", "se"],
          mapping,
        },
      ),
    );
    expect(result.points).toHaveLength(0);
    expect(result.rowErrors).toHaveLength(2);
    expect(result.rowErrors[0].reason).toMatch(/outside the -500..9000 m range/);
    expect(result.rowErrors[1].reason).toMatch(/between 0 and 100 m/);
  });

  it("rejects an invalid heightKind column value", async () => {
    const mapping = baseMapping();
    mapping.heightKind = {
      kind: "column",
      column: { by: "header", name: "hk" },
    };
    const result = await mapRowsToPoints(
      mapInput([["P-001", "500000", "1000000", "fathoms"]], {
        headers: ["code", "easting", "northing", "hk"],
        mapping,
      }),
    );
    expect(result.points).toHaveLength(0);
    expect(result.rowErrors[0].reason).toMatch(/heightKind must be one of/);
  });

  it("rejects duplicates: existing codes and in-file codes, case-insensitively", async () => {
    const result = await mapRowsToPoints(
      mapInput(
        [
          ["P-001", "500000", "1000000"],
          ["p-001", "500100", "1000100"],
          ["P-002", "500200", "1000200"],
          ["P-002", "500300", "1000300"],
        ],
        { existingCodes: new Set(["p-001"]) },
      ),
    );
    expect(result.points).toHaveLength(1);
    expect(result.points[0].code).toBe("P-002");
    expect(result.rowErrors.map((error) => error.rowNumber)).toEqual([1, 2, 4]);
  });

  it("generates codes with a prefix and rejects generated collisions", async () => {
    const mapping = baseMapping();
    mapping.code = { kind: "generated", prefix: "IMP-" };
    const result = await mapRowsToPoints(
      mapInput(
        [
          ["500000", "1000000"],
          ["500100", "1000100"],
        ],
        {
          headers: ["easting", "northing"],
          mapping,
          existingCodes: new Set(["imp-0002"]),
        },
      ),
    );
    expect(result.points).toHaveLength(1);
    expect(result.points[0].code).toBe("IMP-0001");
    expect(result.rowErrors).toHaveLength(1);
    expect(result.rowErrors[0].rowNumber).toBe(2);
  });

  it("rejects every row when the code source is reject", async () => {
    const mapping = baseMapping();
    mapping.code = { kind: "reject" };
    const result = await mapRowsToPoints(
      mapInput([["500000", "1000000"]], {
        headers: ["easting", "northing"],
        mapping,
      }),
    );
    expect(result.points).toHaveLength(0);
    expect(result.rowErrors[0].reason).toMatch(/no code column/);
  });

  it("rejects XYZ rows with the wrong field count", async () => {
    const mapping = suggestXyzMapping(4);
    const result = await mapRowsToPoints(
      mapInput(
        [
          ["P-001", "500000", "1000000", "100"],
          ["500100", "1000100", "101"],
        ],
        { format: "xyz", headers: null, mapping },
      ),
    );
    expect(result.points).toHaveLength(1);
    expect(result.rowErrors).toEqual([
      {
        rowNumber: 2,
        reason: "row 2 has 3 fields — XYZ rows need 4 fields (§4.5)",
      },
    ]);
  });

  it("counts warning rows for empty descriptions only — ignored columns are session-level warnings (P-08 m4)", async () => {
    const mapping = baseMapping();
    mapping.description = { by: "header", name: "desc" };
    mapping.ignoredColumns = [{ by: "header", name: "junk" }];
    const result = await mapRowsToPoints(
      mapInput(
        [
          ["P-001", "500000", "1000000", ""],
          ["P-002", "500100", "1000100", "gate"],
        ],
        {
          headers: ["code", "easting", "northing", "desc", "junk"],
          mapping,
        },
      ),
    );
    expect(result.points).toHaveLength(2);
    // Only the first row warns (empty description). The ignored
    // column is a session-level warning, not a per-row one.
    expect(result.warningRows).toBe(1);
    expect(result.warnings).toEqual(['column "junk" was ignored (§4.2)']);
  });
});
