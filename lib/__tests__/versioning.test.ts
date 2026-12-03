import { describe, expect, it } from "vitest";
import {
  isMaterialChange,
  nextVersion,
  validateDatasetEdit,
} from "../versioning";

// Decision D-03 (approved 2026-12-03): version increments ONLY on a
// documented material change to the engineering data. Metadata-only edits
// (name, description, owner) must NOT bump it (AC-08).

describe("D-03 version rule", () => {
  it("does NOT bump the version on a metadata-only edit", () => {
    expect(nextVersion(3, {})).toBe(3);
    expect(nextVersion(3, { dataChanged: false })).toBe(3);
    expect(isMaterialChange({})).toBe(false);
  });

  it("bumps the version by exactly 1 on a documented material change", () => {
    const edit = {
      dataChanged: true,
      changeNote: "imported 1,240 points from total-station file TS-014",
    };
    expect(isMaterialChange(edit)).toBe(true);
    expect(nextVersion(3, edit)).toBe(4);
  });

  it("rejects a material change with no documenting note", () => {
    const result = validateDatasetEdit({ dataChanged: true });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/must be documented/);
    }
  });

  it("rejects a material change with a blank note", () => {
    expect(
      validateDatasetEdit({ dataChanged: true, changeNote: "   " }).ok,
    ).toBe(false);
  });

  it("accepts a metadata-only edit with no note", () => {
    expect(validateDatasetEdit({}).ok).toBe(true);
  });
});
