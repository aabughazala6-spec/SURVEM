# Known flakes

## Unidentified full-suite failure (2026-12-17) — cause UNPROVEN
- Two full runs reported 2061/2062 with the failing test name cut from
  output (not evidenced). Subsequent full runs: 2062/2062 repeatedly,
  including verbose captured run 2026-12-17 (224 files, exit 0).
- No test reads supabase/migrations/0017 or docs/ (grep readFileSync),
  so Task 2/3 changes do not explain it.
- Slowest tests in verbose run already carry scoped timeouts
  (map-data 11662ms/60s, points-list-scoped 8413ms/30s describe,
  points-list-v4 8213ms scoped). Slowest unscoped: traverse-panel
  "evaluates the closed square and shows the rounded result with
  context" 3114ms vs 5s default — scoped to 10s per owner decision.
  This is a precaution, NOT a proven root cause.
- Global testTimeout raise was reverted per owner instruction.
- If it recurs: capture full output to file, name the test, rerun 3x.
  Do not skip/weaken. No PR mergeable with unexplained failure.
