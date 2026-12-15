import type { Config } from "tailwindcss";

/**
 * SURVEM design tokens (UX polish pass, post PS-21).
 *
 * Understated, trustworthy engineering-tool palette (owner
 * preference: no flashy branding): a slate-tinted neutral scale
 * on a deep ink canvas, one confident blue accent (IBM Carbon /
 * Linear style references), semantic amber/red/green left to
 * Tailwind defaults. Existing utility class names are kept —
 * only the values behind them are refined — so every panel
 * inherits the system without markup churn. Contrast: neutral-400
 * (#a3b0c2) and neutral-500 (#8b98a9) on neutral-950 pass WCAG
 * AA for body text; white on sky-700 (primary buttons) passes AA.
 */
const config: Config = {
  // PS-11 P-02 declared fix: components/ was missing, so classes
  // used only in components were generated only if they also
  // appeared under app/ or lib/. Logical-property classes for RTL
  // (ms/me/ps/pe/text-start) live in components, so the scan must
  // cover them.
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx}",
    "./lib/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        neutral: {
          50: "#f6f8fa",
          100: "#eef2f6",
          200: "#dbe3ec",
          300: "#c3cedb",
          400: "#a3b0c2",
          500: "#8b98a9",
          600: "#5b6a7d",
          700: "#3d4a5c",
          800: "#26313f",
          900: "#141d29",
          950: "#0a0f16",
        },
        sky: {
          300: "#7dd3fc",
          400: "#38bdf8",
          500: "#0ea5e9",
          600: "#0284c7",
          700: "#0369a1",
          800: "#075985",
          950: "#082f49",
        },
      },
      borderRadius: {
        DEFAULT: "0.5rem",
        lg: "0.625rem",
        xl: "0.875rem",
      },
      boxShadow: {
        sm: "0 1px 2px rgb(0 0 0 / 0.35)",
        card: "0 1px 3px rgb(0 0 0 / 0.4), 0 8px 24px -12px rgb(0 0 0 / 0.5)",
      },
      fontFamily: {
        sans: [
          "system-ui",
          "-apple-system",
          '"Segoe UI"',
          "Tahoma",
          '"Noto Sans Arabic"',
          '"Helvetica Neue"',
          "Arial",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};

export default config;
