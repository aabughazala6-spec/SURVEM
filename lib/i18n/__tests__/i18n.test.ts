/**
 * i18n guards — SURVEM-PS-11 P-02/P-03 (FR-03, FR-04, D-126, D-135).
 *
 * - Dictionary parity: Arabic has exactly the English keys (tsc
 *   already enforces this; the runtime check also pins placeholder
 *   sets and non-empty values).
 * - No hardcoded UI strings on any UI surface (P-06: all of app/
 *   and components/, no exclusions since P-07 m1 — MapCanvas takes
 *   required dictionary announcements): JSX text nodes (including
 *   brace/digit-adjacent text), placeholder/title/aria-label/
 *   aria-describedby/alt/label literals and template labels, and
 *   literal error/notice strings must go through the dictionary.
 * - No physical Tailwind direction classes anywhere in app/ or
 *   components/ (logical properties only, D-126).
 * - translate()/date formatting behaviour, Western digits (D-127).
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCALE,
  formatDate,
  formatDateTime,
  readStoredLocale,
  stripDecisionCodes,
  translate,
} from "../index";
import { ar } from "../ar";
import { arCore } from "../ar-core";
import { arErrors } from "../ar-errors";
import { arErrorsB } from "../ar-errors-b";
import { arPanelsA } from "../ar-panels-a";
import { arPanelsB } from "../ar-panels-b";
import { arReports } from "../ar-reports";
import { arReview } from "../ar-review";
import { arStakeout } from "../ar-stakeout";
import { arSurface } from "../ar-surface";
import { arVolume } from "../ar-volume";
import { arField } from "../ar-field";
import { arBasemap } from "../ar-basemap";
import { arCloud } from "../ar-cloud";
import { arAi } from "../ar-ai";
import { arMembers } from "../ar-members";
import { arBatch6 } from "../ar-batch6";
import { arBatch7 } from "../ar-batch7";
import { enCore } from "../en-core";
import { enErrors } from "../en-errors";
import { enErrorsB } from "../en-errors-b";
import { enPanelsA } from "../en-panels-a";
import { enPanelsB } from "../en-panels-b";
import { enReports } from "../en-reports";
import { enReview } from "../en-review";
import { enStakeout } from "../en-stakeout";
import { enSurface } from "../en-surface";
import { enVolume } from "../en-volume";
import { enField } from "../en-field";
import { enBasemap } from "../en-basemap";
import { enCloud } from "../en-cloud";
import { enAi } from "../en-ai";
import { enMembers } from "../en-members";
import { enBatch6 } from "../en-batch6";
import { enBatch7 } from "../en-batch7";
import { en, type MessageKey } from "../en";

const ROOT = join(__dirname, "..", "..", "..");

/**
 * Every UI surface file. Discovered, not listed, so a new panel is
 * guarded automatically (P-06 goal: zero hardcoded UI strings).
 */
function surfaceFiles(): string[] {
  const out: string[] = [];
  for (const dir of ["app", "components"]) {
    for (const file of tsxFiles(join(ROOT, dir))) {
      out.push(file.slice(ROOT.length + 1));
    }
  }
  return out.sort();
}

/**
 * Arabic values that legitimately contain no Arabic script: brand,
 * standard Latin terms (D-129), symbols, the engineering placeholder
 * example, and pure-separator templates whose words arrive as
 * already-translated params.
 */
const LATIN_ONLY_ARABIC_KEYS: ReadonlySet<MessageKey> = new Set([
  "app.title",
  "common.crs",
  "common.sigmaE",
  "common.sigmaN",
  "common.sigmaH",
  "common.method.gnss",
  "obs.valuesPlaceholder",
  "overview.datasetMeta",
  "datasets.rowMeta",
  "switcher.option",
  "switcher.optionArchived",
  "overview.noDatasetsSuffix",
  "datasets.crsLine",
  "import.sessionStatus",
  "cogo.title",
  "trav.dE",
  "trav.dN",
  "trav.runNamePlaceholder",
  "level.runNamePlaceholder",
  "error.param.levelingToleranceMmPerSqrtKm",
  "error.param.levelingToleranceMmPerSqrtSetup",
  "qa.title",
  "qa.runNamePlaceholder",
  "qa.issueTitle",
  "qa.issueTitleStatus",
  "export.format.csv",
  "export.format.txt",
  "export.format.xyz",
  "export.format.dxf",
  "export.format.kml",
  "export.format.landxml",
  "export.format.geojson",
  "export.format.xlsx",
  "map.elevationValue",
  "sync.progress",
  "error.field.crs",
  "error.format.csv",
  "error.format.txt",
  "error.format.xyz",
  "error.format.dxf",
  "error.format.kml",
  "error.format.landxml",
  "error.format.geojson",
  "error.format.xlsx",
  "error.enumValue.gnss",
  "error.enumValue.utm",
  "error.enumValue.egypt-1907",
]);

function placeholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry !== "__tests__") {
        out.push(...tsxFiles(path));
      }
    } else if (entry.endsWith(".tsx")) {
      out.push(path);
    }
  }
  return out;
}

describe("dictionary parity (FR-04)", () => {
  it("Arabic has exactly the English keys, all non-empty", () => {
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
    for (const key of Object.keys(en) as MessageKey[]) {
      expect(en[key].trim().length, `en ${key}`).toBeGreaterThan(0);
      expect(ar[key].trim().length, `ar ${key}`).toBeGreaterThan(0);
    }
  });

  it("no key is defined in two dictionary parts (no shadowing)", () => {
    for (const parts of [
      [enCore, enPanelsA, enPanelsB, enErrors, enErrorsB, enReports, enReview, enStakeout, enSurface, enVolume, enField, enBasemap, enCloud, enAi, enMembers, enBatch6, enBatch7],
      [arCore, arPanelsA, arPanelsB, arErrors, arErrorsB, arReports, arReview, arStakeout, arSurface, arVolume, arField, arBasemap, arCloud, arAi, arMembers, arBatch6, arBatch7],
    ]) {
      const seen = new Set<string>();
      for (const part of parts) {
        for (const key of Object.keys(part)) {
          expect(seen.has(key), `duplicate key ${key}`).toBe(false);
          seen.add(key);
        }
      }
      expect(seen.size).toBe(Object.keys(en).length);
    }
  });

  it("placeholder sets match between dictionaries", () => {
    for (const key of Object.keys(en) as MessageKey[]) {
      expect(placeholders(ar[key]), key).toEqual(placeholders(en[key]));
    }
  });

  it("Arabic values are Arabic except declared Latin terms (D-129)", () => {
    for (const key of Object.keys(ar) as MessageKey[]) {
      if (LATIN_ONLY_ARABIC_KEYS.has(key)) {
        continue;
      }
      expect(/[\u0600-\u06FF]/.test(ar[key]), `ar ${key}`).toBe(true);
    }
  });

  it("no Eastern Arabic numerals anywhere (D-127)", () => {
    for (const key of Object.keys(ar) as MessageKey[]) {
      expect(/[\u0660-\u0669\u06F0-\u06F9]/.test(ar[key]), key).toBe(false);
    }
  });
});

describe("no hardcoded UI strings on any UI surface (FR-03)", () => {
  for (const file of surfaceFiles()) {
    it(file, () => {
      const source = stripComments(readFileSync(join(ROOT, file), "utf8"));
      const offenders: string[] = [];

      // JSX text nodes containing letters, in the two shapes they
      // take in this codebase: own-line text between tags, and
      // same-line text before a closing tag. Code between > and <
      // (generics, arrows, comparisons) contains = ; " or braces
      // and is excluded by the character class.
      for (const match of source.matchAll(
        />\n\s*([A-Za-z][^<>{}=;"]*?)\s*\n\s*</g,
      )) {
        offenders.push(`JSX text: ${match[1].trim()}`);
      }
      for (const match of source.matchAll(
        />([A-Za-z][^<>{}=;"]*?)<\//g,
      )) {
        offenders.push(`JSX text: ${match[1].trim()}`);
      }
      // JSX text adjacent to expressions or led by digits (m1):
      // `{count} points`, `Version {v}`, `2 records`.
      for (const match of source.matchAll(
        />\s*\{[^{}]*\}\s*([A-Za-z][^<>{}]*?)\s*(?:<|\{)/g,
      )) {
        offenders.push(`JSX text: ${match[1].trim()}`);
      }
      for (const match of source.matchAll(
        />\s*([A-Za-z][^<>{}]*?)\s*\{[^{}]*\}\s*</g,
      )) {
        offenders.push(`JSX text: ${match[1].trim()}`);
      }
      for (const match of source.matchAll(
        />\s*(\d[^<>{}]*[A-Za-z][^<>{}]*?)\s*</g,
      )) {
        offenders.push(`JSX text: ${match[1].trim()}`);
      }
      // Literal user-facing attributes, plain or braced (m1):
      // title="…", title={"…"}, alt, aria-describedby, label.
      for (const match of source.matchAll(
        /(?:placeholder|title|aria-label|aria-describedby|aria-placeholder|alt|label)\s*=\s*\{?\s*"([^"]*[A-Za-z][^"]*)"/g,
      )) {
        offenders.push(`attribute: ${match[1]}`);
      }
      // Template-literal labels: title={`… ${x}`} (m1).
      for (const match of source.matchAll(
        /(?:placeholder|title|aria-label|aria-describedby|alt|label)\s*=\s*\{\s*`([^`]*)`\s*\}/g,
      )) {
        const text = match[1].replace(/\$\{[^}]*\}/g, "");
        if (/[A-Za-z]{2,}/.test(text)) {
          offenders.push(`attribute template: ${match[1]}`);
        }
      }
      // Literal error/notice strings.
      for (const match of source.matchAll(
        /(?:set\w*(?:Error|Notice|Message|Announcement)|errors\.push|parseErrors\.push)\(\s*["'`]([^"'`]*[A-Za-z][^"'`]*)/g,
      )) {
        offenders.push(`message literal: ${match[1]}`);
      }

      expect(offenders).toEqual([]);
    });
  }
});

describe("logical Tailwind properties only (D-126)", () => {
  it("no physical direction classes in app/ or components/", () => {
    const offenders: string[] = [];
    for (const dir of ["app", "components"]) {
      for (const file of tsxFiles(join(ROOT, dir))) {
        const source = readFileSync(file, "utf8");
        for (const match of source.matchAll(
          /\b(?:ml|mr|pl|pr)-[\w[\]./-]+|\btext-(?:left|right)\b/g,
        )) {
          offenders.push(`${file}: ${match[0]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("translate and dates", () => {
  it("fills params and leaves missing params visible", () => {
    expect(translate("en", "points.page", { page: 2, size: 100 })).toBe(
      "Page 2 — 100 per page",
    );
    expect(translate("ar", "points.page", { page: 2 })).toContain("{size}");
  });

  it("Arabic is the first-open default (D-123)", () => {
    expect(DEFAULT_LOCALE).toBe("ar");
    // Node environment has no window/storage: stored choice absent.
    expect(readStoredLocale()).toBe("ar");
  });

  it("dates follow UI language with Western digits (D-127/D-128)", () => {
    const epoch = Date.UTC(2026, 11, 14, 12, 0, 0);
    const arabic = formatDate("ar", epoch);
    expect(arabic).toMatch(/[0-9]/);
    expect(arabic).not.toMatch(/[\u0660-\u0669]/);
    expect(formatDate("en", epoch)).toMatch(/12\/14\/2026|14\/12\/2026/);
    expect(formatDateTime("ar", epoch)).not.toMatch(/[\u0660-\u0669]/);
  });
});

describe("param isolation (P-07 M3/M4)", () => {
  it("Arabic params with Latin/digits are FSI/PDI-sealed", () => {
    // Negative value, degree suffix, coordinate pair, range.
    expect(translate("ar", "cogo.eastingValue", { value: "-12.500" })).toContain(
      "\u2068-12.500\u2069",
    );
    expect(translate("ar", "cogo.azimuthValue", { value: "45.0000" })).toContain(
      "\u206845.0000°\u2069",
    );
    expect(
      translate("ar", "error.crsFiniteValues", {
        first: "-1",
        second: "2",
      }),
    ).toContain("\u2068-1\u2069");
    expect(
      translate("ar", "error.coordinateOutsideRange", {
        field: "easting",
        value: "999",
        family: "utm",
        min: "100000",
        max: "900000",
      }),
    ).toContain("\u2068100000\u2069");
    // User content with a bidi override is sealed.
    expect(
      translate("ar", "adopt.adopt", { name: "Metro \u202Eevil" }),
    ).toContain("\u2068Metro \u202Eevil\u2069");
  });

  it("English params are never wrapped; pure-Arabic params stay bare", () => {
    expect(translate("en", "cogo.eastingValue", { value: "-12.500" })).not.toContain(
      "\u2068",
    );
    const arabic = translate("ar", "datasets.rowMeta", {
      type: "رفع ميداني",
      status: "نشطة",
      version: 3,
    });
    expect(arabic).toContain("رفع ميداني");
    expect(arabic).not.toContain("\u2068رفع");
    expect(arabic).toContain("\u20683\u2069");
  });

  it("no rightward conversion arrows remain in Arabic (M6)", () => {
    for (const key of Object.keys(ar) as MessageKey[]) {
      expect(ar[key], key).not.toContain("→");
      expect(ar[key], key).not.toContain("->");
    }
  });
});

describe("no decision codes in user-facing strings", () => {
  it("no dictionary value carries a D-xxx code", () => {
    for (const dict of [en, ar]) {
      for (const [key, value] of Object.entries(dict)) {
        expect(value, key).not.toMatch(/D-\d/);
      }
    }
  });

  it("stripDecisionCodes cleans verbatim fallbacks", () => {
    expect(stripDecisionCodes("blocked (D-99) until approved")).toBe(
      "blocked until approved",
    );
    expect(stripDecisionCodes("Limitation (D-269): not a replacement")).toBe(
      "Limitation: not a replacement",
    );
    expect(stripDecisionCodes("Declaration (required, D-281)")).toBe(
      "Declaration (required)",
    );
    expect(stripDecisionCodes("no code here")).toBe("no code here");
    // A bare user code is not a decision code.
    expect(stripDecisionCodes('point "D-123" not found')).toBe(
      'point "D-123" not found',
    );
    expect(stripDecisionCodes("over the cap (D-272 cap) — refused")).toBe(
      "over the cap — refused",
    );
  });

  it("every literal t() call supplies its placeholders", () => {
    const placeholders = (key: string): string[] => {
      const template = (en as Record<string, string>)[key];
      return template === undefined
        ? []
        : [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    };
    const offenders: string[] = [];
    for (const file of surfaceFiles()) {
      const source = readFileSync(join(ROOT, file), "utf8");
      for (const match of source.matchAll(/\bt\(\s*"([\w.\-]+)"\s*(,|\))/g)) {
        const needed = placeholders(match[1]);
        if (needed.length === 0) continue;
        if (match[2] === ")") {
          offenders.push(`${file}: ${match[1]} needs ${needed.join(",")}`);
          continue;
        }
        const rest = source.slice((match.index ?? 0) + match[0].length);
        const open = rest.indexOf("{");
        if (open === -1 || rest.slice(0, open).trim() !== "") {
          continue; // variable params, not a literal object
        }
        let depth = 0;
        let end = open;
        for (; end < rest.length; end += 1) {
          if (rest[end] === "{") depth += 1;
          if (rest[end] === "}") {
            depth -= 1;
            if (depth === 0) break;
          }
        }
        const object = rest.slice(open, end + 1);
        const provided = new Set(
          [...object.matchAll(/(?:^|[,{\s])(\w+)\s*(?::|,|\})/g)].map(
            (m) => m[1],
          ),
        );
        const missing = needed.filter((name) => !provided.has(name));
        if (missing.length > 0) {
          offenders.push(`${file}: ${match[1]} missing ${missing.join(",")}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
