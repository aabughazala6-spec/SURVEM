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
 *
 * Batch6: colours are CSS variables (app/globals.css) so the
 * light theme re-skins every utility by flipping data-theme.
 * Dark variable values are exactly the hex palette above;
 * semantic hues (amber/red/emerald/green) keep their Tailwind
 * defaults in dark and get sunlight-readable mappings in light.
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
          50: "rgb(var(--c-neutral-50) / <alpha-value>)",
          100: "rgb(var(--c-neutral-100) / <alpha-value>)",
          200: "rgb(var(--c-neutral-200) / <alpha-value>)",
          300: "rgb(var(--c-neutral-300) / <alpha-value>)",
          400: "rgb(var(--c-neutral-400) / <alpha-value>)",
          500: "rgb(var(--c-neutral-500) / <alpha-value>)",
          600: "rgb(var(--c-neutral-600) / <alpha-value>)",
          700: "rgb(var(--c-neutral-700) / <alpha-value>)",
          800: "rgb(var(--c-neutral-800) / <alpha-value>)",
          900: "rgb(var(--c-neutral-900) / <alpha-value>)",
          950: "rgb(var(--c-neutral-950) / <alpha-value>)",
        },
        sky: {
          50: "rgb(var(--c-sky-50) / <alpha-value>)",
          100: "rgb(var(--c-sky-100) / <alpha-value>)",
          200: "rgb(var(--c-sky-200) / <alpha-value>)",
          300: "rgb(var(--c-sky-300) / <alpha-value>)",
          400: "rgb(var(--c-sky-400) / <alpha-value>)",
          500: "rgb(var(--c-sky-500) / <alpha-value>)",
          600: "rgb(var(--c-sky-600) / <alpha-value>)",
          700: "rgb(var(--c-sky-700) / <alpha-value>)",
          800: "rgb(var(--c-sky-800) / <alpha-value>)",
          900: "rgb(var(--c-sky-900) / <alpha-value>)",
          950: "rgb(var(--c-sky-950) / <alpha-value>)",
        },
        amber: {
          50: "rgb(var(--c-amber-50) / <alpha-value>)",
          100: "rgb(var(--c-amber-100) / <alpha-value>)",
          200: "rgb(var(--c-amber-200) / <alpha-value>)",
          300: "rgb(var(--c-amber-300) / <alpha-value>)",
          400: "rgb(var(--c-amber-400) / <alpha-value>)",
          500: "rgb(var(--c-amber-500) / <alpha-value>)",
          600: "rgb(var(--c-amber-600) / <alpha-value>)",
          700: "rgb(var(--c-amber-700) / <alpha-value>)",
          800: "rgb(var(--c-amber-800) / <alpha-value>)",
          900: "rgb(var(--c-amber-900) / <alpha-value>)",
          950: "rgb(var(--c-amber-950) / <alpha-value>)",
        },
        red: {
          50: "rgb(var(--c-red-50) / <alpha-value>)",
          100: "rgb(var(--c-red-100) / <alpha-value>)",
          200: "rgb(var(--c-red-200) / <alpha-value>)",
          300: "rgb(var(--c-red-300) / <alpha-value>)",
          400: "rgb(var(--c-red-400) / <alpha-value>)",
          500: "rgb(var(--c-red-500) / <alpha-value>)",
          600: "rgb(var(--c-red-600) / <alpha-value>)",
          700: "rgb(var(--c-red-700) / <alpha-value>)",
          800: "rgb(var(--c-red-800) / <alpha-value>)",
          900: "rgb(var(--c-red-900) / <alpha-value>)",
          950: "rgb(var(--c-red-950) / <alpha-value>)",
        },
        emerald: {
          50: "rgb(var(--c-emerald-50) / <alpha-value>)",
          100: "rgb(var(--c-emerald-100) / <alpha-value>)",
          200: "rgb(var(--c-emerald-200) / <alpha-value>)",
          300: "rgb(var(--c-emerald-300) / <alpha-value>)",
          400: "rgb(var(--c-emerald-400) / <alpha-value>)",
          500: "rgb(var(--c-emerald-500) / <alpha-value>)",
          600: "rgb(var(--c-emerald-600) / <alpha-value>)",
          700: "rgb(var(--c-emerald-700) / <alpha-value>)",
          800: "rgb(var(--c-emerald-800) / <alpha-value>)",
          900: "rgb(var(--c-emerald-900) / <alpha-value>)",
          950: "rgb(var(--c-emerald-950) / <alpha-value>)",
        },
        green: {
          50: "rgb(var(--c-green-50) / <alpha-value>)",
          100: "rgb(var(--c-green-100) / <alpha-value>)",
          200: "rgb(var(--c-green-200) / <alpha-value>)",
          300: "rgb(var(--c-green-300) / <alpha-value>)",
          400: "rgb(var(--c-green-400) / <alpha-value>)",
          500: "rgb(var(--c-green-500) / <alpha-value>)",
          600: "rgb(var(--c-green-600) / <alpha-value>)",
          700: "rgb(var(--c-green-700) / <alpha-value>)",
          800: "rgb(var(--c-green-800) / <alpha-value>)",
          900: "rgb(var(--c-green-900) / <alpha-value>)",
          950: "rgb(var(--c-green-950) / <alpha-value>)",
        },
      },
      borderRadius: {
        DEFAULT: "0.5rem",
        lg: "0.625rem",
        xl: "0.875rem",
      },
      boxShadow: {
        sm: "0 1px 2px rgb(var(--c-shadow) / var(--shadow-alpha))",
        card: "0 1px 3px rgb(var(--c-shadow) / var(--shadow-alpha)), 0 8px 24px -12px rgb(var(--c-shadow) / var(--shadow-alpha-card))",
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
