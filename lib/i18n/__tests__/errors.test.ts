/**
 * Data-layer error localization — SURVEM-PS-11 P-05 (D-125, FR-06).
 *
 * English rendering of every matched message is identical to
 * the data layer's original string except internal decision
 * codes (D-xxx), which are never shown to users; Arabic
 * rendering translates the message while keeping identifiers
 * and named refusals visible; unmatched messages pass through
 * verbatim, again minus decision codes.
 */

import { describe, expect, it } from "vitest";
import { stripDecisionCodes, translatorFor } from "../index";
import { localizeMessage, localizeMessages, localizeNamed } from "../errors";

const en = translatorFor("en");
const ar = translatorFor("ar");

const SAMPLES = [
  "COGO requires a projected CRS",
  "coincident points — azimuth undefined",
  "bearings are parallel — no intersection",
  "easting must be a finite number",
  "row 3: northing \"abc\" is not a number",
  'code "P1" already exists in this Dataset (codes must be unique within a Dataset, D-07)',
  "dataset abc has no declared CRS — declare it before adding points (FR-09)",
  "permission denied: createPoint requires admin, engineer",
  "KML export requires WGS84 geographic coordinates (EPSG:4326); this dataset is EPSG:32636 — choose target CRS EPSG:4326 for an explicit converted export",
  "Egypt 1907 parameters are not ground-truth validated — converted export touching EPSG:22992 is blocked for every role until owner ground-truth validation is approved (D-99)",
  'file "pts.csv" has 60000 data rows — over the 50,000-row import limit (D-21)',
  "traverse needs at least 3 stations",
  "unknown station S9",
  "no active points to examine",
  "invalid QA parameter: proximityRadiusM must be > 0",
  "both sides changed since last sync (local v3, cloud v4, last synced v2) — push refused before any write (FR-05)",
  "sync push points record p1: refused by cloud row-level security (membership, role, or archived freeze — FR-10/FR-11) [42501]",
  "sign-in failed: Invalid login credentials",
  "could not complete createProject — local storage failed (QuotaExceededError); nothing was changed, try again",
  "pending: 2 record(s) (points: 2)",
];

describe("localizeMessage", () => {
  it("English output matches, minus decision codes", () => {
    for (const sample of SAMPLES) {
      expect(localizeMessage(en, sample), sample).toBe(
        stripDecisionCodes(sample),
      );
      expect(localizeMessage(en, sample), sample).not.toMatch(/D-\d/);
    }
  });

  it("Arabic output translates matched messages, keeping identifiers", () => {
    for (const sample of SAMPLES) {
      const localized = localizeMessage(ar, sample);
      expect(/[\u0600-\u06FF]/.test(localized), sample).toBe(true);
      expect(localized, sample).not.toBe(sample);
    }
    expect(localizeMessage(ar, SAMPLES[5])).toContain("P1");
    expect(localizeMessage(ar, SAMPLES[8])).toContain("EPSG:32636");
    expect(localizeMessage(ar, SAMPLES[16])).toContain("42501");
  });

  it("unmatched messages pass through verbatim in both locales", () => {
    const raw = "some future refusal nobody mapped yet";
    expect(localizeMessage(en, raw)).toBe(raw);
    expect(localizeMessage(ar, raw)).toBe(raw);
    // Decision codes are stripped even without a mapping.
    expect(localizeMessage(en, "future refusal (D-999) by name")).toBe(
      "future refusal by name",
    );
    expect(localizeMessage(ar, "future refusal (D-999) by name")).toBe(
      "future refusal by name",
    );
  });

  it("'; '-joined lists localize part by part", () => {
    const joined = "COGO requires a projected CRS; unknown station S9";
    expect(localizeMessage(en, joined)).toBe(joined);
    const arabic = localizeMessage(ar, joined);
    expect(arabic).toContain("; ");
    expect(arabic).toContain("S9");
    expect(/[\u0600-\u06FF]/.test(arabic)).toBe(true);
    expect(localizeMessages(en, ["COGO requires a projected CRS"])).toBe(
      "COGO requires a projected CRS",
    );
  });

  it("named refusals keep the fixed code visible (FR-06)", () => {
    const message = "points with non-finite values cannot be exported";
    expect(localizeNamed(en, "non-finite-points", message)).toBe(
      `${message} (non-finite-points)`,
    );
    expect(localizeNamed(ar, "non-finite-points", message)).toContain(
      "(non-finite-points)",
    );
    // Already present: not duplicated.
    expect(localizeNamed(en, "x", "already (x) here")).toBe("already (x) here");
  });
});

describe("P-07 M1: joined errors localize part by part", () => {
  const JOINED = [
    // Field pattern must not capture across the join.
    "easting must be a finite number; northing must be a finite number",
    "code is required and must be a non-empty string; easting must be a finite number",
    // QA parameter label not shadowed by the field pattern.
    "QA parameter proximity radius must be a number",
    "invalid QA parameter: proximityRadiusM must be > 0",
    "invalid QA parameter: proximityRadiusM must be > 0; unknown station S9",
    // File name containing "; " inside a joined list.
    'file "a; b.csv" has an unknown extension — import .csv, .txt or .xyz files (D-13); unknown station S9',
    'file "a; b.csv" has an unknown extension — import .csv, .txt or .xyz files (D-13)',
    // Single message containing "; " still matches whole.
    "could not complete createProject — local storage failed (QuotaExceededError); nothing was changed, try again",
    "target CRS EPSG:32636 is the dataset CRS — same system, no conversion and no parameters applied; the file carries stored coordinates; identity is not a converted export, so the Egypt 1907 ground-truth block (D-99) does not apply",
  ];

  it("English output matches, minus decision codes", () => {
    for (const message of JOINED) {
      expect(localizeMessage(en, message), message).toBe(
        stripDecisionCodes(message),
      );
    }
  });

  it("Arabic output is part-by-part, never garbled across the join", () => {
    const joined = localizeMessage(ar, JOINED[0]);
    expect(joined).toContain("الإحداثي الشرقي");
    expect(joined).toContain("الإحداثي الشمالي");
    expect(joined).not.toContain("must be a finite number");
    expect(joined.split("; ")).toHaveLength(2);

    const qa = localizeMessage(ar, JOINED[2]);
    expect(qa).toContain("نصف قطر التقارب");
    expect(qa).not.toContain("proximity radius");

    const detail = localizeMessage(ar, JOINED[3]);
    expect(detail).toContain("نصف قطر التقارب");
    expect(detail).not.toContain("proximityRadiusM must be");

    const withFile = localizeMessage(ar, JOINED[5]);
    expect(withFile).toContain("a; b.csv");
    expect(withFile).toContain("S9");
    expect(withFile).not.toContain("unknown extension");
    expect(withFile).not.toContain("unknown station");
  });
});

describe("P-07 M2: common lib messages are mapped", () => {
  const MAPPED = [
    "this dataset has no declared CRS, so its coordinates cannot be converted — declare the dataset CRS first; no CRS is guessed from coordinate magnitude",
    "local record is missing — intent kept, nothing sent",
    "membership changes require an admin to push (cloud memberships policy)",
    "project is archived in the cloud — child writes are frozen and refused by name (FR-11); unarchive locally and sync as admin to lift it",
    'values.hzAngle is not allowed for method "level" (allowed: vAngle, §4.6)',
    "type must be one of the closed enum values: field, design, as-built, imported (D-02)",
    "projectId and datasetId must be valid UUIDs",
    'column "Easting" is bound twice — to "easting" and "northing" (§4.2)',
    'column #2 is bound twice — to "easting" and "northing" (§4.2)',
    'could not read file "pts.csv": permission denied',
    "polygon exceeds 1000 vertices",
    "points that cannot be converted from EPSG:32636 to EPSG:4326: 2 record(s), first: P1, P2 — coordinate values must be finite numbers, got (NaN, 3)",
    "sign-in failed: Invalid login credentials",
    "sign-out failed: Email not confirmed",
    "permission denied: createPoint requires admin or engineer",
    "sync push points record p1: local record is missing — intent kept, nothing sent",
  ];

  it("English matches minus decision codes, Arabic translated", () => {
    for (const message of MAPPED) {
      expect(localizeMessage(en, message), message).toBe(
        stripDecisionCodes(message),
      );
      const arabic = localizeMessage(ar, message);
      expect(/[\u0600-\u06FF]/.test(arabic), message).toBe(true);
      expect(arabic, message).not.toBe(message);
    }
    // Auth operation + detail both translated, not raw English.
    const auth = localizeMessage(ar, "sign-in failed: Invalid login credentials");
    expect(auth).toContain("تسجيل الدخول");
    expect(auth).toContain("بيانات تسجيل الدخول غير صالحة");
    expect(auth).not.toContain("sign-in");
    // Roles in permission denial translated.
    const denied = localizeMessage(
      ar,
      "permission denied: createPoint requires admin or engineer",
    );
    expect(denied).toContain("مسؤول");
    expect(denied).toContain("مهندس");
  });
});

describe("P-07 M3/M4/M6: isolation and arrows", () => {
  it("engineering values are FSI/PDI-isolated in Arabic only", () => {
    const arabic = localizeMessage(
      ar,
      'row 3: easting "-12.5" is not a number',
    );
    expect(arabic).toContain("\u2068-12.5\u2069");
    const english = localizeMessage(
      en,
      'row 3: easting "-12.5" is not a number',
    );
    expect(english).toBe('row 3: easting "-12.5" is not a number');
    expect(english).not.toContain("\u2068");
  });

  it("user content with bidi controls is sealed in its isolate", () => {
    const evil = "Metro \u202Eevil";
    const arabic = localizeMessage(
      ar,
      `QA run name "${evil}" already exists in this Dataset`,
    );
    expect(arabic).toContain(`\u2068${evil}\u2069`);
  });

  it("conversion arrows mirror in Arabic (M6)", () => {
    const converge = localizeMessage(
      ar,
      "conversion EPSG:32636 -> EPSG:4326 did not converge for (1, 2)",
    );
    expect(converge).toContain("←");
    expect(converge).not.toContain("->");
    const advanced = localizeMessage(
      ar,
      "local dataset version advanced 3 -> 4 (transactional, audited) so the cloud never goes backwards",
    );
    expect(advanced).toContain("←");
    expect(advanced).not.toContain("->");
  });
});
