import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  {
    // Generated / build output — never hand-edited, so never linted.
    ignores: [
      ".next/**",
      "out/**",
      "node_modules/**",
      "test-results/**",
      "playwright-report/**",
      "next-env.d.ts",
    ],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      // The codebase deliberately omits fields by destructuring them
      // into `_`-prefixed names (e.g. fingerprint/hash inputs that
      // must be excluded, rest-sibling omission in tests). Those are
      // intentional, not dead code, so `_` means "unused on purpose".
      // Severity stays at eslint-config-next's "warn".
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    // lib/i18n/provider.tsx: the stored-locale adoption effect is
    // mount-only by design (see the in-file comment: `locale` there
    // is the first-render default, and re-running on every locale
    // switch would re-adopt the stored choice). Adding `locale` to
    // the deps would change that behaviour, so the rule is off for
    // this file only.
    files: ["lib/i18n/provider.tsx"],
    rules: {
      "react-hooks/exhaustive-deps": "off",
    },
  },
  {
    // lib/i18n/errors.ts: one unused type import (`TranslateParams`).
    // The i18n tree was out of scope for the change that introduced
    // ESLint; remove the import (and this override) the next time
    // that file is touched. Scoped to this file so the rest of
    // lib/i18n stays fully linted.
    files: ["lib/i18n/errors.ts"],
    rules: {
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
];

export default eslintConfig;
