# Commune on Cloudflare

The move of Commune's hosting from Vercel to Cloudflare, begun on 14 December
2026. This file says what runs where, how each piece is deployed, and what has
and has not been switched.

**Nothing live has been switched.** `ourcommune.io` and `app.ourcommune.io`
are still served by Vercel, the live database is still the Vercel-made Neon
project, and the live email sender is still the Neon Function. What exists on
Cloudflare is a set of preview copies. Changing DNS, pointing a domain at a
Worker, turning Vercel off or touching the live database each needs the
owner's explicit go-ahead.

## What goes where

| Piece | Today | On Cloudflare | Config |
| --- | --- | --- | --- |
| Website (`web/`) | Vercel `commune-website` | Worker `commune-website`, static assets only | `web/wrangler.jsonc`, `web/public/_headers`, `web/public/_redirects` |
| App (`apps/web`) | Vercel `commune-web` | Worker `commune-app`, static assets with a small fallback script | `apps/web/wrangler.jsonc`, `apps/web/public/_headers`, `apps/web/cloudflare/fallback.js` |
| Email sender (`apps/reminder-worker`) | Neon Function, swept every five minutes | Worker `commune-email` with a timer that leaves the database asleep | `apps/reminder-worker/wrangler.jsonc`, `src/cloudflare.ts`, `src/timer.ts` |
| Database, sign-in, Data API | Neon (Postgres, Neon Auth, Data API) | Stays on Neon, reached from the email Worker through Hyperdrive | none in this repository |
| Email delivery | Resend | Stays on Resend | none |

The database stays Postgres. The money rules live in 139 database functions,
25 row-level policies and 43 migrations; Cloudflare's own database (D1) is
SQLite and would mean rewriting and re-proving all of it.

Static requests to a Worker's assets are free and do not count towards the
Workers request allowance (100,000 a day on the free plan). Only requests that
run Worker code count: the email routes, and the app's fallback script.

The Vercel files (`vercel.json` in `apps/web` and `web`) stay until the
switch. `apps/web/tests/security-headers.test.ts` fails if the app's
`_headers` and `vercel.json` send different headers.

## The preview copies

All three are in Commune's own Cloudflare account, named "Commune", which
owns the `ourcommune` workers.dev subdomain. Nothing else lives in that
account, so its free allowances (100,000 Worker requests a day, five timers)
are Commune's alone. They were moved there on 21 December 2026 from an account
shared with other projects, and the copies in the shared account were removed.

- Website: `https://commune-website.ourcommune.workers.dev`
- App: `https://commune-app.ourcommune.workers.dev`, built against the test
  database below with `VITE_GOOGLE_OAUTH_ENABLED=true`
- Test database: Neon project `commune` in the Neon organisation named
  "Commune" (London, PostgreSQL 16), with Neon Auth and the Data API,
  migrations 0001 to 0043 applied. It holds test accounts only. It is not a
  copy of the live data. Google sign-in runs on Neon's shared test
  credentials, which are for testing only: the Google screen says "Neon Auth"
  until Commune has its own Google client. Apple sign-in has no shared
  credentials and needs a Services ID, a key, the key id and the team id.
- Email sender: not deployed yet (see "What the email sender still needs")
- KV namespace `commune-email-flags` exists in that account and is named in
  the email Worker's config.

Both workers.dev addresses send `X-Robots-Tag: noindex`.

## Deploying

Each Worker is deployed from its own folder with `npx wrangler deploy`, after
the build for that folder. That needs either a Cloudflare API token in
`CLOUDFLARE_API_TOKEN`, or the repository connected to each Worker in the
Cloudflare dashboard (Workers Builds), which then builds and deploys on every
push to `main` as Vercel does today. With Workers Builds, set each Worker's
root directory to the folder that holds its `wrangler.jsonc`:

| Worker | Root directory | Build command |
| --- | --- | --- |
| `commune-website` | `web` | `npm install --no-audit --no-fund --no-package-lock && npm run build:website && npm run check:website` |
| `commune-app` | `apps/web` | `pnpm install --frozen-lockfile --filter @commune/web && pnpm run build` |
| `commune-email` | `apps/reminder-worker` | `pnpm install --frozen-lockfile --filter @commune/reminder-worker` |

The app's build reads `VITE_NEON_AUTH_URL`, `VITE_NEON_DATA_API_URL` and
`VITE_REMINDER_FUNCTION_URL` as build variables, as on Vercel. Its release id
comes from `WORKERS_CI_COMMIT_SHA`, which Workers Builds sets.

## The email timer, and why it is built this way

On 19 November 2026 the live app went down because the database's monthly
compute allowance ran out. The cause was the email sender's schedule: a sweep
every five minutes, all day, nearly always with nothing to send. A Neon
compute sleeps after five minutes without a query, so a five-minute sweep
means it never sleeps.

On Cloudflare the sender is arranged so that this cannot happen again:

1. An email goes when the app asks for it (`/dispatch`, `/invite`). The timer
   is not part of the normal path.
2. The timer (`src/timer.ts`) reads two values from Workers KV on each tick
   and opens the database only when one of them gives a reason:
   - `retry-due` is written when a send fails, or when a sweep leaves an email
     for later. A sweep that finds nothing waiting clears it.
   - `last-sweep` is when the database was last swept. Once it is six hours
     old a sweep runs anyway, for a reminder whose `/dispatch` call never
     arrived.
3. So with nothing waiting, the database is opened four times a day, however
   often the timer ticks. `tests/cloudflare.mjs` runs a day of ticks at 15, 5
   and 1 minute intervals and fails if any of them opens it more than that.
4. If KV cannot be read, the tick does nothing. A `retry-due` flag that
   nothing clears stops counting after 24 hours (an email is only tried for
   23).
5. Nothing over HTTP starts a sweep on Cloudflare.

Four sweeps a day keep a 0.25 CU compute awake for about 20 minutes, which is
under 3 CU-hours a month. Neon's free plan allows 100 per project.

The Neon Function entry (`src/index.ts`) is unchanged in behaviour and still
runs the live sender. Both entries run the same code, `src/worker.ts`.

## What the email sender still needs

`commune-email` cannot be deployed from a session that has only the Cloudflare
connector: its bundle is too large to send that way, and Hyperdrive needs the
database password. With a Cloudflare API token:

1. `npx wrangler hyperdrive create commune-db --caching-disabled
   --connection-string=<the database's direct, unpooled URL>` and put the id
   it prints in `apps/reminder-worker/wrangler.jsonc` (the id there now is a
   placeholder). Query caching must stay off: the sender reads rows it has
   just written, and Hyperdrive would otherwise answer from a copy up to a
   minute old.
2. `npx wrangler secret put` for `RESEND_API_KEY`, `RESEND_FROM`,
   `UNSUBSCRIBE_SECRET` and `RESEND_WEBHOOK_SECRET`. Use a new Resend key and
   a new webhook for this Worker; do not move the live ones.
3. `npx wrangler deploy` in `apps/reminder-worker`, then rebuild the app with
   `VITE_REMINDER_FUNCTION_URL` set to the Worker's address.

Check these on the preview before any switch. None has been checked on
Cloudflare itself yet; the Worker has only run on wrangler's local runtime
against a local PostgreSQL.

- **The database still sleeps.** With the Worker deployed and idle, the Neon
  compute must show as suspended after five minutes. Hyperdrive keeps its own
  pool of connections to the database, and it has not been confirmed that the
  pool leaves a Neon compute free to sleep. If it does not, give the Worker
  the database URL as a secret and connect without Hyperdrive.
- **CPU time.** The free plan allows 10 ms of CPU per request. A sweep with
  many emails waiting may exceed it; the rows it had claimed are retried by
  the next sweep, and the flag stays set until they are sent.
- **A real email arrives**, its unsubscribe link works, and a bounce reaches
  `/webhooks/resend`.

## Differences from Vercel

- A browser that opens a missing `/assets/...` address directly gets the app
  page, where Vercel answers 404. A script, style or fetch for a missing built
  file gets 404 on both, which is the case that matters after a release.
- `/pricing.html` redirects to `/pricing` with 307, where Vercel uses 308.
- Vercel serves `_headers` and `_redirects` as plain files while it is still
  the host. They hold nothing private.
- The arcade rewrite in draft pull request #57 (`/arcade/bill-dodgers/` to
  another host) has no equivalent in `_redirects`, which cannot proxy to
  another site. It would need a few lines of Worker code.

## The switch

Not started, and each step needs the owner's go-ahead:

1. Move the live data and sign-in accounts to the owner's Neon project, with a
   check before switching.
2. Copy every DNS record for `ourcommune.io` from Spaceship to Cloudflare
   (Resend's DKIM, SPF and MX records for `notify.ourcommune.io`, and the root
   domain's mail forwarding), then change the nameservers.
3. Point `ourcommune.io` at `commune-website` and `app.ourcommune.io` at
   `commune-app`; add the app's address to Neon Auth's trusted origins.
4. Give `commune-email` its Resend key and webhook and stop the Neon
   Function's schedule.
5. Keep Vercel running for a week, then turn it off.
