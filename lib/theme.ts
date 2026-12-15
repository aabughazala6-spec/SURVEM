/**
 * Light/dark theme — batch6 (field sunlight readability).
 *
 * One declared localStorage key, display preference only (the
 * locale D-132 pattern): never synced, never written to a record
 * or the audit log. Dark is the default — it is the look every
 * existing user already has; light is an explicit toggle choice
 * for bright-field work. The palette itself lives in CSS
 * variables (app/globals.css) behind the Tailwind tokens
 * (tailwind.config.ts), so flipping `data-theme` on <html>
 * re-skins every utility without markup churn.
 *
 * Pre-paint: THEME_INIT_SCRIPT runs inline in app/layout.tsx
 * before the body is parsed, so a stored-light user never sees
 * a dark flash (and vice versa). Canvas surfaces (map, cloud
 * profile) cannot read CSS variables per draw cheaply, so
 * applyTheme broadcasts THEME_EVENT and they redraw with their
 * declared per-theme palettes.
 */

export type Theme = "dark" | "light";

export const THEMES: readonly Theme[] = ["dark", "light"];

/** The one declared localStorage key for the theme choice. */
export const THEME_STORAGE_KEY = "survem.theme";

/** Window event broadcast after every theme change (canvas redraw). */
export const THEME_EVENT = "survem:theme";

/** Browser chrome colour per theme (meta theme-color). */
export const THEME_COLORS: Record<Theme, string> = {
  dark: "#0a0f16",
  light: "#f4f6f9",
};

export function isTheme(value: unknown): value is Theme {
  return value === "dark" || value === "light";
}

/**
 * Read the persisted choice, falling back to dark. Safe on the
 * server and when storage is unavailable: any failure means
 * "no stored choice", never a crash before first paint.
 */
export function readStoredTheme(): Theme {
  try {
    if (typeof window === "undefined") {
      return "dark";
    }
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isTheme(stored) ? stored : "dark";
  } catch {
    return "dark";
  }
}

/** The theme currently applied to the document (dark pre-hydration). */
export function currentTheme(): Theme {
  if (typeof document === "undefined") {
    return "dark";
  }
  return isTheme(document.documentElement.dataset.theme)
    ? document.documentElement.dataset.theme
    : "dark";
}

/**
 * Apply + persist a theme: data-theme drives the CSS variables,
 * color-scheme keeps native controls/scrollbars in step, the
 * meta theme-color follows, and THEME_EVENT tells canvas
 * surfaces to redraw. Storage failure still applies the choice
 * for this session.
 */
export function applyTheme(theme: Theme): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Storage unavailable: the choice still applies for this session.
  }
  if (typeof document === "undefined") {
    return;
  }
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta !== null) {
    meta.setAttribute("content", THEME_COLORS[theme]);
  }
  window.dispatchEvent(
    new CustomEvent<Theme>(THEME_EVENT, { detail: theme }),
  );
}

/**
 * Inline pre-paint script for app/layout.tsx. Static string
 * built from the declared storage key; no user input. Runs
 * before first paint so the stored theme is the first thing
 * painted — no flash in either direction.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var t=window.localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});if(t==="light"||t==="dark"){var d=document.documentElement;d.dataset.theme=t;d.style.colorScheme=t;var m=document.querySelector('meta[name="theme-color"]');if(m){m.content=t==="light"?${JSON.stringify(
  THEME_COLORS.light,
)}:${JSON.stringify(THEME_COLORS.dark)};}}}catch(e){}})();`;
