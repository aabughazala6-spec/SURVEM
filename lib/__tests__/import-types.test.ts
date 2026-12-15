/**
 * Import types tests — SURVEM-PS-03 P-02 (§4.1, §4.2).
 *
 * Types only — no parsing, no Dexie. These tests lock the contract
 * the P-03/P-04 steps build on: the closed enums, the row-error cap,
 * and the shape of a well-formed session and mapping.
 */
import { describe, expect, it } from "vitest";
import {
  IMPORT_FORMATS,
  IMPORT_STATUSES,
  MAX_STORED_ROW_ERRORS,
  type ImportMapping,
  type ImportSession,
} from "../import-types";

describe("import enums and constants (§4.1)", () => {
  it("has the tabular formats plus batch5 interchange (D-13 widened)", () => {
    expect(IMPORT_FORMATS).toEqual(["csv", "txt", "xyz", "landxml", "geojson", "dxf"]);
  });

  it("has exactly the four session statuses (§4.8)", () => {
    expect(IMPORT_STATUSES).toEqual([
      "preview",
      "committed",
      "failed",
      "cancelled",
    ]);
  });

  it("caps the stored row errors at 500 (§4.1)", () => {
    expect(MAX_STORED_ROW_ERRORS).toBe(500);
  });
});

describe("ImportSession / ImportMapping shape (§4.1, §4.2)", () => {
  function validMapping(): ImportMapping {
    return {
      code: { kind: "column", column: { by: "header", name: "code" } },
      easting: { by: "header", name: "easting" },
      northing: { by: "header", name: "northing" },
      elevation: { by: "header", name: "elevation" },
      heightKind: { kind: "constant", value: "unknown" },
      description: { by: "header", name: "description" },
      accuracy: {
        sigmaE: { by: "header", name: "sigmaE" },
        fix: { by: "header", name: "fix" },
      },
      ignoredColumns: [{ by: "header", name: "comment" }],
    };
  }

  function validSession(): ImportSession {
    return {
      id: "55555555-5555-4555-8555-555555555555",
      datasetId: "22222222-2222-4222-8222-222222222222",
      fileName: "site-points.csv",
      fileHash: "a".repeat(64),
      fileSizeBytes: 123_456,
      format: "csv",
      fileCrs: "EPSG:22992",
      mapping: validMapping(),
      status: "preview",
      totalRows: 100,
      acceptedRows: 98,
      rejectedRows: 2,
      warningRows: 1,
      rowErrors: [
        { rowNumber: 12, code: "duplicate-code", reason: 'code "P-001" already exists' },
        { rowNumber: 57, reason: "easting is empty" },
      ],
      createdBy: "user-1",
      createdAt: 1764800000000,
      updatedAt: 1764800000000,
    };
  }

  it("a well-formed session and mapping type-check as written", () => {
    const session = validSession();
    expect(session.format).toBe("csv");
    expect(session.status).toBe("preview");
    expect(session.fileHash).toHaveLength(64);
    expect(session.rowErrors).toHaveLength(2);
    expect(session.mapping.ignoredColumns).toHaveLength(1);
  });

  it("code source covers column, generated, and reject (§4.4)", () => {
    const column = validMapping();
    expect(column.code.kind).toBe("column");
    const generated: ImportMapping = {
      ...validMapping(),
      code: { kind: "generated", prefix: "IMP-" },
    };
    expect(generated.code).toEqual({ kind: "generated", prefix: "IMP-" });
    const reject: ImportMapping = {
      ...validMapping(),
      code: { kind: "reject" },
    };
    expect(reject.code).toEqual({ kind: "reject" });
  });

  it("a positional (headerless) mapping binds by index, and heightKind may be omitted", () => {
    const positional: ImportMapping = {
      code: { kind: "generated", prefix: "IMP-" },
      easting: { by: "index", index: 0 },
      northing: { by: "index", index: 1 },
      ignoredColumns: [],
    };
    expect(positional.easting).toEqual({ by: "index", index: 0 });
    expect(positional.heightKind).toBeUndefined();
    expect(positional.ignoredColumns).toEqual([]);
  });
});
