# ADR: postcss advisory nested in Next.js 15.5.x — DRAFT for owner decision

Status: Owner decided 2026-12-17 — option A now (npm overrides postcss ^8.5.34; version existence verified `npm view postcss@8.5.34` -> 8.5.34) + option B (Next 16) scheduled before 2027-01-31. CI audit step made blocking in same change. Not merged/accepted until owner merges PR.

## Facts (evidenced 2026-12-17)
- `next@15.5.29` → upgraded to `next@15.5.31` (+ `eslint-config-next@15.5.31`) in this change.
  15.5.31 is the Maintenance-LTS security release of 2026-12-15
  (https://nextjs.org/blog/december-2026-security-release); support policy:
  15.x Maintenance LTS extended, security releases through 2027-01-31
  (https://nextjs.org/support-policy).
- BUT every 15.5.x including 15.5.31 pins nested `postcss@8.4.31`
  (`npm view next@15.5.31 dependencies.postcss` → `8.4.31`; `npm ls` confirms).
  The postcss advisories (CSS-stringify XSS, source-map path traversal;
  fixed in postcss ≥8.5.10/8.5.12 per Snyk) are therefore NOT fixed on 15.x.
- `next@16.5.2` (Active LTS) depends on `postcss@8.5.23` — fixed.
- Top-level postcss in this repo is already 8.5.34 (tailwind/autoprefixer);
  only Next's nested copy is old. It runs at build time on our own CSS;
  no user-supplied CSS is processed. Exploitability in SURVEM: low, not zero.
- Local `npm audit` cannot run here: registry audit endpoint returns
  403 policy_denied in this environment (evidenced). GitHub CI audit will run.

## Options
A. npm `overrides`: force `next>postcss` to ^8.5.34. Fixes audit on 15.x;
   risk: Next tested against 8.4.31; CSS pipeline regression possible,
   mitigated by build+tests. Previously offered, not taken.
B. Upgrade to Next 16.5.2. Major upgrade: breaking changes, full regression
   + E2E needed; also the only path after 2027-01-31 (15.x security EOL).
C. Accept risk on 15.5.31 until a planned 16.x upgrade before 2027-01-31.
   Audit stays red at HIGH for postcss.

## CI
`npm audit --audit-level=high` is BLOCKING (owner decision A,
2026-12-17). Earlier non-blocking deviation removed.

## Recommendation (not a decision)
A now (small, reversible), B scheduled before 2027-01-31.
