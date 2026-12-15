/**
 * Batch6 theme core: declared key, pre-paint script, defaults.
 */
import { describe, expect, it } from "vitest";
import {
  THEME_COLORS,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  currentTheme,
  isTheme,
  readStoredTheme,
} from "../theme";

describe("batch6 theme", () => {
  it("defaults to dark without storage/document", () => {
    expect(readStoredTheme()).toBe("dark");
    expect(currentTheme()).toBe("dark");
    expect(isTheme("light")).toBe(true);
    expect(isTheme("sepia")).toBe(false);
  });

  it("pre-paint script reads the declared key and sets data-theme", () => {
    expect(THEME_STORAGE_KEY).toBe("survem.theme");
    expect(THEME_INIT_SCRIPT).toContain("survem.theme");
    expect(THEME_INIT_SCRIPT).toContain("dataset.theme");
    expect(THEME_INIT_SCRIPT).toContain(THEME_COLORS.light);
    expect(THEME_INIT_SCRIPT).toContain(THEME_COLORS.dark);
  });
});
