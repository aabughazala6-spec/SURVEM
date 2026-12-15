/**
 * Theme toggle — batch6. One header button flipping dark/light
 * (light = field sunlight). First render matches the server
 * (dark label); post-mount it reads the applied theme, which
 * the pre-paint script already set from localStorage, so the
 * label catches up without a colour flash. The choice persists
 * via lib/theme.ts and broadcasts for canvas redraws.
 */

"use client";

import { useEffect, useState } from "react";
import { useT } from "../lib/i18n/provider";
import { applyTheme, currentTheme, type Theme } from "../lib/theme";

export default function ThemeToggle() {
  const { t } = useT();
  const [theme, setTheme] = useState<Theme>("dark");

  useEffect(() => {
    setTheme(currentTheme());
  }, []);

  const next: Theme = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      aria-label={next === "light" ? t("theme.toLight") : t("theme.toDark")}
      aria-pressed={theme === "light"}
      title={next === "light" ? t("theme.toLight") : t("theme.toDark")}
      onClick={() => {
        applyTheme(next);
        setTheme(next);
      }}
      className="rounded border border-neutral-700 px-2.5 py-1.5 text-sm text-neutral-300"
    >
      <span aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>{" "}
      {next === "light" ? t("theme.light") : t("theme.dark")}
    </button>
  );
}
