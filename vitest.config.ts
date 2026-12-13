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
    projects: [
      {
        test: {
          name: "node",
          // Data-layer tests run in node (they use fake-indexeddb,
          // not a DOM).
          include: ["lib/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "jsdom",
          // Component tests render React in jsdom.
          include: ["app/**/*.test.tsx", "components/**/*.test.tsx"],
          environment: "jsdom",
        },
      },
    ],
  },
});
