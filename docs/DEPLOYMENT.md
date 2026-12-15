# SURVEM — Deployment Guide

State as of 2026-12-15: roadmap PS-01–PS-21 closed (HEAD `0d2e773`).
The app is a Next.js 15.5 / React 19 web app with **no server code of its
own** except one optional Supabase Edge Function (PS-21, not deployed).
Data lives locally in Dexie/IndexedDB (schema v17) and syncs explicitly
to Supabase (cloud authoritative, local working replica).

## Hosting options

The app builds with `npm run build` and runs with `npm run start`
(Node 24). It needs HTTPS in production (PWA service worker, GPS,
persistent storage).

1. **Vercel / Netlify / Cloudflare Pages** — simplest: connect the
   GitHub repo `aabughazala6-spec/SURVEM`, set the env vars below,
   deploy. No server configuration needed; all pages are client-side
   against Supabase.
2. **Any Node host / VPS** — `npm ci && npm run build && npm run start`
   behind a reverse proxy with TLS.
3. **Static export** — not currently configured; the App Router build
   assumes a Node server. Adding `output: 'export'` is a code change,
   not a deployment setting, and is untested.

After choosing the production domain, two external registrations must
name it: the Supabase Auth redirect/site URL, and the Esri API key
referrer restriction (below).

## Environment variables (client)

Set in `.env.local` locally, or the host's env settings in production.
`.env.example` in the repo root is the template; values there are empty.

| Variable | Required | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Yes, for cloud | Project URL, e.g. `https://hyhlvhcowzonahzpvatb.supabase.co`. Without it the app runs local-only and sync is declared unavailable (D-118). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes, for cloud | Supabase anon (publishable) key. It ships in the browser bundle by design; Row Level Security is the guard. **Never** put the `service_role` key anywhere in this app (D-122). |
| `NEXT_PUBLIC_ESRI_API_KEY` | No | PS-19 basemap. ArcGIS Location Platform API key with **only** the Static basemap tiles privilege, referrer-restricted to the app domain, expiry ≤ 1 year (renewal is an owner task). Declared non-secret client configuration (D-254). Leave empty and the basemap shows a named unavailable state — there is no keyless fallback. Free tier: 2M tiles/month, then $0.15/1,000; attribution is mandatory and always rendered. |

No other client env vars exist. In particular there is **no AI provider
key in the client** (zero client-side AI secrets); see Edge Function.

## Supabase project

Project ref `hyhlvhcowzonahzpvatb`. Auth: email/password with
**Confirm email ON** (the production setting; it was toggled off only
inside approved live-test windows and re-enabled + verified each time).

### Migrations (`supabase/migrations/`)

Applied live, in order, each with an RLS matrix + app-engine sync proof
recorded in `docs/CLOUD-RLS-TEST-RESULTS.md` (runs 3–12):

| Migration | Spec | State |
|---|---|---|
| 0001 cloud tables + RLS | PS-01/02/10 | applied |
| 0002 grants | PS-10 | applied |
| 0003 create_project RPC | PS-10 | applied |
| 0004 sync tables + adoption | PS-10 | applied |
| 0005 leveling | PS-12 | applied |
| 0006 reports | PS-13 | applied |
| 0007 review records | PS-14 | applied |
| 0008 stakeout | PS-15 | applied |
| 0009 surfaces | PS-16 | applied |
| 0010 volumes | PS-17 | applied |
| 0011 tasks / field | PS-18 | applied |
| 0012 point cloud | PS-20 | applied |
| 0013 AI assistant | PS-21 | **prepared, NOT applied** |

PS-19 (basemap) has no migration — transient display state (D-265).

For a **fresh** Supabase project, apply 0001→0012 in order (SQL editor
or Supabase CLI), then run the matrix in `docs/CLOUD-RLS-TEST-PLAN.md`
before trusting it. Migrations are written idempotently where practical
(`IF NOT EXISTS` / `DROP … IF EXISTS` / `CREATE OR REPLACE`), but they
were applied and verified in sequence — do not skip or reorder.

Live test data from runs 3–12 remains in the production project
(documented in the results file). Cleanup is an owner dashboard
decision; nothing has been deleted.

### Edge Function: AI assistant (PS-21, optional, not deployed)

`supabase/functions/ai-assistant/` is code-complete but **not deployed**,
and migration 0013 is **not applied**. The deterministic assistant core
works offline without any of this. To enable the cloud path, the owner
must first complete P-02: choose a provider, check its live terms
(retention / training / deletion / region / pricing), create the
account, and set a monthly cost cap (D-291/D-304). Then:

1. Apply `supabase/migrations/0013_ai_assistant.sql` and run the live
   matrix probes listed in its footer.
2. Deploy the function: `supabase functions deploy ai-assistant`.
3. Set function secrets (server-side only, never in the client):
   `AI_PROVIDER_URL`, `AI_PROVIDER_KEY`, `AI_PROVIDER_MODEL`
   (see `supabase/functions/ai-assistant/README.md`).
4. Per-project opt-in stays **default OFF** in the app (D-292); an
   admin enables it per project after the in-app disclosure.

Without secrets the function answers a named `ai-provider-unavailable`
state; the app never falls back to a client-side key.

## PWA notes

- `public/manifest.webmanifest` + hand-written `public/sw.js`
  (shell-only caching, no data cache outside Dexie, D-232).
- **Icons:** `public/icons/icon-192.png`, `icon-512.png`, `icon.svg`
  exist locally but the PNGs could not be pushed through the GitHub
  tooling used so far (binary rejected), so a fresh clone may lack
  them and installability from the repo is **not claimed** until they
  land. Add them with a normal `git push` from a workstation.
- Offline shell-open and capture-save timings are owner-device
  measurements still outstanding (PS-18 declared limits).

## Verify a deployment

```bash
npm ci
npm run typecheck   # tsc --noEmit, zero errors expected
npm test -- --maxWorkers=2
npm run build
```

Then in the deployed app: sign in, create a project, sync once, and
confirm the audit log shows the push. Basemap and cloud AI should show
their named unavailable states until their keys above are configured.
