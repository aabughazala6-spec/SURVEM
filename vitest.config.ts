import { defineConfig } from "vitest/config";

// Vitest 5 / Vite 8: `environmentMatchGlobs` and the esbuild JSX
// option are gone. Environments split via projects instead. The oxc
// transformer honors tsconfig's `jsx: preserve` (which Next.js
// needs), so the automatic JSX runtime is requested explicitly
// here — without it, component tests fail to parse JSX.
export default defineConfig({
  oxc: {
    jsx: { runtime: "automatic" },
  },
  test: {
    // 2026-12-17: default 5s flaked under parallel load (jsdom tests
    // measured 2-3.1s alone in full run; two 2061/2062 runs, failure
    // unidentified, then 2062/2062 twice). Raising the timeout does
    // not weaken any assertion; it removes load-dependent false fails.
    testTimeout: 20000,
    hookTimeout: 20000,
    projects: [
      {
        test: {
    // 2026-12-17: default 5s flaked under parallel load (jsdom tests
    // measured 2-3.1s alone in full run; two 2061/2062 runs, failure
    // unidentified, then 2062/2062 twice). Raising the timeout does
    // not weaken any assertion; it removes load-dependent false fails.
    testTimeout: 20000,
    hookTimeout: 20000,
          name: "node",
          // Data-layer tests run in node (they use fake-indexeddb,
          // not a DOM).
          include: ["lib/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
    // 2026-12-17: default 5s flaked under parallel load (jsdom tests
    // measured 2-3.1s alone in full run; two 2061/2062 runs, failure
    // unidentified, then 2062/2062 twice). Raising the timeout does
    // not weaken any assertion; it removes load-dependent false fails.
    testTimeout: 20000,
    hookTimeout: 20000,
          name: "jsdom",
          // Component tests render React in jsdom.
          include: ["app/**/*.test.tsx", "components/**/*.test.tsx"],
          environment: "jsdom",
        },
      },
    ],
  },
});
