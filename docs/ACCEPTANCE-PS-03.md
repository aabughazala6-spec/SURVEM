# Acceptance evidence — SURVEM-PS-03 (P-07)

Date: **2026-12-05**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 2.1.9, Playwright 1.65.2, headless Chromium (cache
`chromium-1255`). Everything below is a result that was actually
run; nothing is claimed from a run that did not happen.

## AC-01 to AC-10 — proving tests

| AC | Criterion (spec §8) | Proving test(s) | Result |
|---|---|---|---|
| AC-01 | A valid CSV import creates points visible in the dataset table for the authorized user only, with `origin: "imported"` and `sourceRecordId` = the import session | `lib/__tests__/import-commit.test.ts` ("writes the points with lineage, bumps the version by exactly 1, commits the session"), `components/__tests__/import-wizard.test.tsx` ("runs the full flow on the page: confirm writes points, bumps the version by 1, and the points show in the table"), `e2e/import-smoke.spec.ts` ("import wizard works end to end in the browser (AC-01/AC-02)") | Pass |
| AC-02 | The preview shows exact counters before any write, and no point is written before the explicit confirmation | `lib/__tests__/import.test.ts` ("returns exact counters, records a preview session, writes no points"), `lib/__tests__/import-store.test.ts` ("preview shows exact counters and writes nothing; commit writes points and bumps the version by 1"), `e2e/import-smoke.spec.ts` (same test as AC-01: counters 3/2/1 asserted, table still empty before confirm) | Pass |
| AC-03 | **Dataset isolation:** an import into dataset A must not modify or silently include dataset B's data | `lib/__tests__/import-acceptance.test.ts` — "AC-03: an import into dataset A leaves dataset B untouched — no points, no bump, no report" (new in P-07), `lib/__tests__/import-permissions-scope.test.ts` ("a session from dataset A passed to dataset B is rejected; B's list stays empty (AC-03)"), `lib/__tests__/import-store.test.ts` ("switching datasets clears the import state (AC-03)") | Pass |
| AC-04 | Partial import: valid rows are written, rejected rows are logged with row number and reason; a file with 0 valid rows writes nothing and bumps nothing | `lib/__tests__/import-acceptance.test.ts` — "AC-04: a partial commit writes only the valid rows and logs the rejected row with its number and reason" (new in P-07), `lib/__tests__/import.test.ts` ("allows a preview with zero valid rows (commit is what rejects it)"), `lib/__tests__/import-commit.test.ts` ("rejects a commit with zero valid rows — nothing written, nothing bumped") | Pass |
| AC-05 | A row whose code exists (or is duplicated inside the file) is rejected without overwrite or rename; a second import of the same file does not duplicate data | `lib/__tests__/import-acceptance.test.ts` — "AC-05: re-importing the same file warns, then its commit is rejected — zero new points, zero extra bump" (new in P-07), `lib/__tests__/import-mapping.test.ts` ("rejects duplicates: existing codes and in-file codes, case-insensitively"), `lib/__tests__/import-commit.test.ts` ("is atomic: a code created concurrently fails the whole commit"), `lib/__tests__/import-store.test.ts` ("re-importing the same file warns but does not block (D-22)") | Pass |
| AC-06 | Import into an archived dataset or archived project is rejected with a clear error; reads and reports are unaffected | `lib/__tests__/import.test.ts` ("rejects preview into an archived dataset or archived project"), `lib/__tests__/import-permissions-scope.test.ts` (freeze errors F-08/FR-03 exact; reads unaffected for Field too; cancel still works after archiving), `lib/__tests__/import-commit.test.ts` ("rejects a commit after the dataset was archived since preview") | Pass |
| AC-07 | Field cannot import (explicit refusal); a non-member can neither read a report nor learn details from error messages | `lib/__tests__/import-permissions.test.ts` (function × role matrix: preview/commit/list/get/cancel), `lib/__tests__/import-permissions-scope.test.ts` (cross-project, exact safe-error strings), `components/__tests__/import-wizard.test.tsx` ("Field sees reports read-only and no Start button (§6.5)", "a non-member gets the dataset not-found error (AC-07)") | Pass |
| AC-08 | Every successful import bumps the dataset version by exactly 1 with a generated note, write and bump in one transaction; a failed import = zero points and zero bump | `lib/__tests__/import-commit.test.ts` ("writes the points with lineage, bumps the version by exactly 1, commits the session", "rejects a second commit of the same session", atomicity: tampered point and concurrent duplicate fail the whole commit), `lib/__tests__/import-acceptance.test.ts` (connection-loss test: zero points, zero bump, session stays preview) | Pass |
| AC-09 | **Literal performance:** importing 1k / 5k / 10k / 50k points (parse + preview + commit) stays responsive without a UI freeze — documented data-layer numbers + real-browser check | `scripts/benchmark.ts` + `scripts/benchmark-import.ts` via `npm run bench` (numbers in docs/PS-03-IMPORT-BENCHMARK.md) + `e2e/import-smoke.spec.ts` ("1,000-row import stays responsive in the browser (AC-09)": pick+mapping+preview 315 ms, commit 198 ms, steady run; full-suite run 301 ms / 303 ms) | Pass |
| AC-10 | Release bar: `tsc --noEmit` zero errors, `npm run build` succeeds, all relevant tests 100% green | This run: `npx tsc --noEmit` clean; `npm run build` succeeds; `npx vitest run` 467/467 (55 files); `npx playwright test` all specs green (see below) | Pass |

**Coverage history (audit first, then fill):** AC-01–AC-08 and
every §8 failure case were already covered by the P-02–P-06
suites (463 tests), except four gaps. P-07 added 4 tests (467
total, 55 files): `lib/__tests__/import-acceptance.test.ts`
(AC-03 negative, AC-04 partial commit, AC-05 re-import end to
end, connection loss during commit) and 2 E2E tests in
`e2e/import-smoke.spec.ts` (full wizard flow AC-01/AC-02, 1k
responsiveness AC-09). The benchmark split out of
`scripts/benchmark.ts` in P-07 (it crossed 500 lines): the
PS-03 section now lives in `scripts/benchmark-import.ts` with
the shared harness in `scripts/bench-common.ts`, and
`npm run bench` runs both scripts; a re-run after the split
reproduced the same numbers (see the benchmark doc).

## §8 failure cases — outcomes

| Failure case | Proving test(s) | Outcome |
|---|---|---|
| Unreadable file (unknown delimiter, 0 rows) | `lib/__tests__/import-parse.test.ts` — "rejects an unknown delimiter as a file-level error", "rejects zero data rows and header-only files", "rejects inconsistent column counts as a file-level error" | Failed session recorded; no preview, no writes. Pass |
| File over 10 MB or 50,000 rows | `lib/__tests__/import-parse.test.ts` — "rejects a file over 10 MB from the declared size, before reading", "... from the actual byte length", "rejects a file over 50,000 data rows" | Rejected before reading/validation. Pass |
| File CRS does not match the dataset CRS | `lib/__tests__/import.test.ts` — "rejects a CRS mismatch with no session recorded" | Whole import rejected, no conversion. Pass |
| Dataset with no declared CRS | `lib/__tests__/import.test.ts` — "rejects a dataset with no declared CRS, naming the adoption step"; `lib/__tests__/import-store.test.ts` + `components/__tests__/import-wizard.test.tsx` (adoption offer, adopt keeps the version, decline rejects with FR-09) | Rejected with the adoption step named; wizard adoption is a metadata edit, no version bump. Pass |
| Required column unmapped | `lib/__tests__/import-mapping.test.ts` — "rejects an unmapped required field"; `lib/__tests__/import.test.ts` — "rejects an incomplete mapping with no session recorded" | Rejected at the mapping step; no session. Pass |
| Non-number in a numeric column | `lib/__tests__/import-mapping.test.ts` — "rejects a non-number in a numeric column with row number and reason" | Row rejected with number and reason. Pass |
| Coordinate outside the CRS family range | `lib/__tests__/import-mapping.test.ts` — "rejects a coordinate outside the CRS family range" | Row rejected. Pass |
| Duplicate code (same code, case variants, two concurrent imports) | `lib/__tests__/import-mapping.test.ts` — "rejects duplicates: existing codes and in-file codes, case-insensitively"; `lib/__tests__/import-commit.test.ts` — "is atomic: a code created concurrently fails the whole commit" | Rejected; no overwrite, no rename. Pass |
| Non-UTF-8 encoding | `lib/__tests__/import-parse.test.ts` — "rejects non-UTF-8 bytes with a clear error" | Rejected with a clear error, no silent guessing. Pass |
| Lost connection during commit | `lib/__tests__/import-acceptance.test.ts` — "connection loss during commit: a Result error, zero partial points, zero bump, session stays preview" (new in P-07; forced with `vi.spyOn` on the Dexie table method, the PS-02 P-07 technique, so the throw lands inside the commit transaction after the pre-checks) | A `Result` error, not a throw; zero points, zero bump, session stays preview. Pass |
| Cancellation during preview | `lib/__tests__/import.test.ts` — "cancels a preview session; a second cancel fails"; `lib/__tests__/import-store.test.ts` + `components/__tests__/import-wizard.test.tsx` — "cancel leaves zero points, zero bump, and a cancelled session" | Zero writes, session cancelled. Pass |

## Defects found and fixed in P-07

**No product defect was found.** The two failures during P-07
were test-authoring bugs (mine, not the product), both in the
new E2E spec:

1. **Dataset name colliding with the project name.** The
   second E2E test named its dataset like its project
   ("E2E import 1k"); the datasets page breadcrumb also links
   the project name, so Playwright's substring link match
   resolved to the breadcrumb and navigated to the project
   page. Fixed by renaming the dataset and matching the link
   exactly (`exact: true`).
2. **Last row asserted on page 1.** The 1k test asserted the
   row `K-001000` while the table pages 100/page (§6.4), so
   the row lives on page 10. Fixed by paging through with
   Next ×9 before asserting it.

## AC-09 — benchmark numbers (`npm run bench`)

Full table, method and limits in
docs/PS-03-IMPORT-BENCHMARK.md. Summary (median of 3 runs,
fake-indexeddb under Node):

| Rows | Parse | Preview | Commit | Total |
|---|---|---|---|---|
| 1,000 | 3.0 ms | 8.8 ms | 32.5 ms | 44.3 ms |
| 5,000 | 10.7 ms | 45.7 ms | 183.8 ms | 240.2 ms |
| 10,000 | 21.0 ms | 84.4 ms | 409.0 ms | 514.4 ms |
| 50,000 | 221.6 ms | 544.9 ms | 3,985.9 ms | 4,752.3 ms |

Real-browser check (1k only): pick+mapping+preview 315 ms,
commit 198 ms, steady run. No 50k browser run — stated as a
limit in the benchmark doc. Honest scope (§10.3): the
1k/5k/10k/50k sizes in Engineering Truth §11 are about
proximity duplicate detection, not import; AC-09 is a PS-03-
level choice, not a Baseline requirement.

## §9 gates

Not marked here — marking gates is P-08 (independent review +
Red Team + owner decision), like PS-01 and PS-02. The Security
Gate stays conditional as the spec records it (§9): the local
Authorization/isolation half is reviewed in P-08; cloud RLS
for the import tables is deferred to the sync step, before any
cloud sync of import data.
