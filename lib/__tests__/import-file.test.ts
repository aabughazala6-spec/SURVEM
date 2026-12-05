/**
 * Import file-intake tests — SURVEM-PS-03 P-08 fixes (M3, m3).
 *
 * `readPickedFile` / `reparseWithDelimiter`: the detected
 * delimiter and the first-rows sample the wizard shows, and the
 * delimiter override that re-parses the stored bytes.
 */
import { describe, expect, it } from "vitest";
import {
  readPickedFile,
  reparseWithDelimiter,
  type PickedImportFile,
} from "../import-file";
import { TEST_CRS_ID } from "./db-helpers";

function csvFile(text: string, name = "points.csv"): File {
  return new File([text], name, { type: "text/csv" });
}

/** The M3 misdetection case: `;` file whose text fields hold commas. */
const MISDETECTED =
  "500000;1000000;hello, world, again\n500100;1000100;foo, bar, baz\n";

describe("readPickedFile", () => {
  it("reports the detected delimiter and the first data rows (m3)", async () => {
    const picked = await readPickedFile(
      csvFile(
        "code,easting,northing\nP-001,500000,1000000\nP-002,500100,1000100\nP-003,500200,1000200\n",
      ),
    );
    expect(picked.ok).toBe(true);
    if (!picked.ok) return;
    expect(picked.value.delimiter).toBe(",");
    expect(picked.value.headers).toEqual(["code", "easting", "northing"]);
    expect(picked.value.sampleRows).toEqual([
      ["P-001", "500000", "1000000"],
      ["P-002", "500100", "1000100"],
      ["P-003", "500200", "1000200"],
    ]);
  });

  it("caps the sample at five rows", async () => {
    const rows = Array.from(
      { length: 8 },
      (_, i) => `P-00${i + 1},50000${i},100000${i}`,
    ).join("\n");
    const picked = await readPickedFile(
      csvFile(`code,easting,northing\n${rows}\n`),
    );
    expect(picked.ok).toBe(true);
    if (!picked.ok) return;
    expect(picked.value.rowCount).toBe(8);
    expect(picked.value.sampleRows).toHaveLength(5);
  });

  it("reads a semicolon file correctly with the delimiter override (M3)", async () => {
    const picked = await readPickedFile(csvFile(MISDETECTED), ";");
    expect(picked.ok).toBe(true);
    if (!picked.ok) return;
    expect(picked.value.delimiter).toBe(";");
    expect(picked.value.headers).toEqual([
      "500000",
      "1000000",
      "hello, world, again",
    ]);
    expect(picked.value.rowCount).toBe(1);
    expect(picked.value.sampleRows).toEqual([
      ["500100", "1000100", "foo, bar, baz"],
    ]);
  });
});

describe("reparseWithDelimiter", () => {
  async function misdetected(): Promise<PickedImportFile> {
    const picked = await readPickedFile(csvFile(MISDETECTED));
    expect(picked.ok).toBe(true);
    if (!picked.ok) throw new Error("setup failed");
    return picked.value;
  }

  it("misdetects by default and fixes the parse with the override (M3)", async () => {
    const picked = await misdetected();
    expect(picked.delimiter).toBe(",");
    expect(picked.headers).toEqual([
      "500000;1000000;hello",
      " world",
      " again",
    ]);
    const fixed = reparseWithDelimiter(picked, ";");
    expect(fixed.ok).toBe(true);
    if (!fixed.ok) return;
    expect(fixed.value.delimiter).toBe(";");
    expect(fixed.value.headers).toEqual([
      "500000",
      "1000000",
      "hello, world, again",
    ]);
    expect(fixed.value.sampleRows).toEqual([
      ["500100", "1000100", "foo, bar, baz"],
    ]);
  });

  it("auto-detect (null) re-parses with detection, and keeps the declared CRS", async () => {
    const picked = await misdetected();
    const withCrs: PickedImportFile = {
      ...picked,
      file: { ...picked.file, fileCrs: TEST_CRS_ID },
    };
    const reparsed = reparseWithDelimiter(withCrs, null);
    expect(reparsed.ok).toBe(true);
    if (!reparsed.ok) return;
    expect(reparsed.value.delimiter).toBe(",");
    expect(reparsed.value.file.fileCrs).toBe(TEST_CRS_ID);
    expect(reparsed.value.file.fileName).toBe(picked.file.fileName);
  });
});
