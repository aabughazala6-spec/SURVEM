import { defineConfig } from "vitest/config";

export default defineConfig({
  // The app code uses the automatic JSX runtime (like Next.js); without
  // this, esbuild would transform JSX to React.createElement calls and
  // every component test would fail with "React is not defined".
  esbuild: {
    jsx: "automatic",
  },
  test: {
    include: [
      "lib/**/*.test.ts",
      "app/**/*.test.tsx",
      "components/**/*.test.tsx",
    ],
    environment: "node",
    // Component tests render React in jsdom; the data-layer tests keep
    // running in node (they use fake-indexeddb, not a DOM).
    environmentMatchGlobs: [
      ["app/**/*.test.tsx", "jsdom"],
      ["components/**/*.test.tsx", "jsdom"],
    ],
  },
});
