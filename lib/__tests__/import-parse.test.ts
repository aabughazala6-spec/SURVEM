/**
 * Import parser tests — SURVEM-PS-03 P-04 (§4.5).
 *
 * Pure functions (no Dexie): delimiter / header detection, quoted
 * fields, XYZ shapes, BOM, non-UTF-8 rejection, the 10 MB / 50k
 * limits, and unreadable-file errors.
 */
import { describe, expect, it } from "vitest";
import {
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  parseImportFile,
  parseImportNumber,
  sha256Hex,
  type ImportDelimiter,
  type ImportFileInput,
} from "../import-parse";
import type { ImportFormat } from "../import-types";

function buf(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text);
  return encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength,
  );
}

function file(
  text: string,
  name = "points.csv",
  sizeOverride?: number,
): ImportFileInput {
  const bytes = buf(text);
  return { fileName: name, fileSizeBytes: sizeOverride ?? bytes.byteLength, bytes };
}

function parse(text: string, format: ImportFormat, name = "points.csv") {
  return parseImportFile(file(text, name), format);
}

describe("parseImportNumber (strict)", () => {
  it("accepts plain, signed, fractional and exponent decimals", () => {
    expect(parseImportNumber("500000")).toBe(500_000);
    expect(parseImportNumber(" -12.5 ")).toBe(-12.5);
    expect(parseImportNumber(".5")).toBe(0.5);
    expect(parseImportNumber("1e3")).toBe(1000);
  });

  it("rejects trailing garbage, comma decimals, NaN and Infinity", () => {
    expect(parseImportNumber("12abc")).toBeNull();
    expect(parseImportNumber("1,5")).toBeNull();
    expect(parseImportNumber("NaN")).toBeNull();
    expect(parseImportNumber("Infinity")).toBeNull();
    expect(parseImportNumber("")).toBeNull();
    expect(parseImportNumber("  ")).toBeNull();
  });
});

describe("sha256Hex", () => {
  it("matches the known SHA-256 vector for 'abc'", async () => {
    expect(await sha256Hex(buf("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("CSV parsing", () => {
  it("parses a comma file with a header", () => {
    const result = parse(
      "code,easting,northing\nP-001,500000,1000000\nP-002,500100,1000100\n",
      "csv",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.hasHeader).toBe(true);
    expect(result.value.headers).toEqual(["code", "easting", "northing"]);
    expect(result.value.rows).toEqual([
      ["P-001", "500000", "1000000"],
      ["P-002", "500100", "1000100"],
    ]);
  });

  it("detects a semicolon delimiter", () => {
    const result = parse("code;easting;northing\nP-001;500000;1000000\n", "csv");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.headers).toEqual(["code", "easting", "northing"]);
    expect(result.value.rows).toEqual([["P-001", "500000", "1000000"]]);
  });

  it("detects a Tab delimiter", () => {
    const result = parse("code\teasting\tnorthing\nP-001\t500000\t1000000\n", "csv");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rows).toEqual([["P-001", "500000", "1000000"]]);
  });

  it("uses the delimiter override when auto-detection misdetects (P-08 M3)", () => {
    // Semicolon-delimited rows whose text fields contain commas:
    // the comma wins the tie (3 vs 3) and is detected first.
    const text =
      "500000;1000000;hello, world, again\n500100;1000100;foo, bar, baz\n";
    const detected = parse(text, "csv");
    expect(detected.ok).toBe(true);
    if (!detected.ok) return;
    expect(detected.value.delimiter).toBe(",");
    expect(detected.value.headers).toEqual([
      "500000;1000000;hello",
      " world",
      " again",
    ]);
    const overridden = parseImportFile(file(text), "csv", ";");
    expect(overridden.ok).toBe(true);
    if (!overridden.ok) return;
    expect(overridden.value.delimiter).toBe(";");
    expect(overridden.value.headers).toEqual([
      "500000",
      "1000000",
      "hello, world, again",
    ]);
    expect(overridden.value.rows).toEqual([
      ["500100", "1000100", "foo, bar, baz"],
    ]);
  });

  it("rejects an unsupported delimiter override", () => {
    const result = parseImportFile(
      file("a;b\nc;d\n"),
      "csv",
      "x" as unknown as ImportDelimiter,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/unsupported delimiter/);
  });

  it("accepts CRLF endings", () => {
    const result = parse(
      "code,easting,northing\r\nP-001,500000,1000000\r\n",
      "csv",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rows).toEqual([["P-001", "500000", "1000000"]]);
  });

  it("skips blank lines without counting them", () => {
    const result = parse(
      "code,easting,northing\n\nP-001,500000,1000000\n   \nP-002,500100,1000100\n",
      "csv",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rows).toHaveLength(2);
  });

  it("treats a pure-number first line as a data row (positional)", () => {
    const result = parse("500000,1000000,100\n500100,1000100,101\n", "csv");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.hasHeader).toBe(false);
    expect(result.value.headers).toBeNull();
    expect(result.value.rows).toHaveLength(2);
  });

  it("handles RFC 4180 quoted fields: embedded delimiter and doubled quotes", () => {
    const result = parse(
      'code,description,easting\nP-001,"near the, gate",500000\nP-002,"says ""hi""",500100\n',
      "csv",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rows).toEqual([
      ["P-001", "near the, gate", "500000"],
      ["P-002", 'says "hi"', "500100"],
    ]);
  });

  it("handles a quoted field spanning lines", () => {
    const result = parse(
      'code,description\nP-001,"line one\nline two"\n',
      "csv",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rows).toEqual([["P-001", "line one\nline two"]]);
  });

  it("rejects an unterminated quoted field as unreadable", () => {
    const result = parse('code,description\nP-001,"never closed\n', "csv");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/unterminated quoted field/);
  });

  it("rejects a row with MORE columns than the header as a file-level error", () => {
    const result = parse(
      "code,easting,northing\nP-001,500000,1000000,extra\nP-002,500100,1000100\n",
      "csv",
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/inconsistent column counts/);
  });

  it("pads a data row that omits trailing empty cells (P-08 m5)", () => {
    const result = parse(
      "code,easting,northing,description\nP-001,500000,1000000\nP-002,500100,1000100,gate\n",
      "csv",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The short row's missing description is an empty cell (§4.3).
    expect(result.value.rows).toEqual([
      ["P-001", "500000", "1000000", ""],
      ["P-002", "500100", "1000100", "gate"],
    ]);
  });

  it("rejects an unknown delimiter as a file-level error", () => {
    const result = parse("abc\ndef\n", "csv");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/could not detect a delimiter/);
  });

  it("rejects zero data rows and header-only files", () => {
    expect(parse("", "csv").ok).toBe(false);
    expect(parse("code,easting,northing\n", "csv").ok).toBe(false);
    expect(parse("\n\n   \n", "csv").ok).toBe(false);
  });
});

describe("TXT parsing", () => {
  it("parses pipe-delimited text with a header", () => {
    const result = parse(
      "code|easting|northing\nP-001|500000|1000000\n",
      "txt",
      "points.txt",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rows).toEqual([["P-001", "500000", "1000000"]]);
  });

  it("parses whitespace-delimited text with a header", () => {
    const result = parse(
      "code easting northing\nP-001 500000 1000000\n",
      "txt",
      "points.txt",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rows).toEqual([["P-001", "500000", "1000000"]]);
  });

  it("prefers the comma over a stray pipe when the comma splits more columns (P-08 m6)", () => {
    // A comma file whose header and first data rows each contain
    // one `|` in a text cell: the old pipe-first heuristic read
    // it as a 2-column pipe file.
    const result = parse(
      "code,easting,northing,note|id\nP-001,500000,1000000,hello | world\nP-002,500100,1000100,foo | bar\n",
      "txt",
      "points.txt",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.delimiter).toBe(",");
    expect(result.value.headers).toEqual([
      "code",
      "easting",
      "northing",
      "note|id",
    ]);
  });
});

describe("XYZ parsing", () => {
  it("parses 3-field and 4-field rows as cells, with no header", () => {
    const result = parse(
      "500000 1000000 100\nP-001 500100 1000100 101\n",
      "xyz",
      "points.xyz",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.hasHeader).toBe(false);
    expect(result.value.headers).toBeNull();
    expect(result.value.rows).toEqual([
      ["500000", "1000000", "100"],
      ["P-001", "500100", "1000100", "101"],
    ]);
  });

  it("ignores the delimiter override for XYZ (whitespace only)", () => {
    const result = parseImportFile(
      file("500000 1000000 12.5\n500100 1000100 13.0\n", "points.xyz"),
      "xyz",
      ",",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.delimiter).toBeNull();
    expect(result.value.rows).toHaveLength(2);
  });

  it("keeps a bad field count as a row (the mapping step rejects it)", () => {
    const result = parse("500000 1000000\n", "xyz", "points.xyz");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rows).toEqual([["500000", "1000000"]]);
  });
});

describe("encoding and limits", () => {
  it("strips a leading BOM", () => {
    const result = parse(
      "﻿code,easting,northing\nP-001,500000,1000000\n",
      "csv",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.headers).toEqual(["code", "easting", "northing"]);
  });

  it("rejects non-UTF-8 bytes with a clear error", () => {
    const bytes = new Uint8Array([0x50, 0x2d, 0xff, 0xfe]).buffer;
    const result = parseImportFile(
      { fileName: "bad.csv", fileSizeBytes: bytes.byteLength, bytes },
      "csv",
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/not valid UTF-8/);
  });

  it("reports UTF-16 without a BOM as not valid UTF-8 (P-08 m7)", () => {
    // UTF-16LE without a BOM decodes as UTF-8 "successfully"
    // (ASCII bytes interleaved with NULs) — the NUL check catches
    // it, instead of a misleading delimiter/column-count error.
    const text = "code,easting,northing\nP-001,500000,1000000\n";
    const bytes = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i += 1) {
      bytes[i * 2] = text.charCodeAt(i) & 0xff;
      bytes[i * 2 + 1] = (text.charCodeAt(i) >> 8) & 0xff;
    }
    const result = parseImportFile(
      { fileName: "points.csv", fileSizeBytes: bytes.byteLength, bytes: bytes.buffer },
      "csv",
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/not valid UTF-8/);
  });

  it("rejects a file over 10 MB from the declared size, before reading", () => {
    const result = parseImportFile(
      file("code,easting\n", "big.csv", MAX_IMPORT_FILE_BYTES + 1),
      "csv",
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/over the 10 MB/);
  });

  it("rejects a file over 10 MB from the actual byte length", () => {
    const bytes = new ArrayBuffer(MAX_IMPORT_FILE_BYTES + 1);
    const result = parseImportFile(
      { fileName: "big.csv", fileSizeBytes: bytes.byteLength, bytes },
      "csv",
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/over the 10 MB/);
  });

  it("rejects a file over 50,000 data rows", () => {
    const lines = ["code,easting,northing"];
    for (let i = 0; i < MAX_IMPORT_ROWS + 1; i += 1) {
      lines.push(`P-${i},500000,1000000`);
    }
    const result = parse(lines.join("\n"), "csv");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/over the 50,000-row/);
  });
});
