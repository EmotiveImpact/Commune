# Commune on Cloudflare

Commune's hosting moved from Vercel to Cloudflare in December 2026. This file
says what runs where, how each piece is deployed, and what is still to do.

**The website and the app are live on Cloudflare** since 21 December 2026:
`ourcommune.io` and `app.ourcommune.io` are served by Workers in Commune's own
Cloudflare account, and the app uses a Neon project in Commune's own Neon
organisation. The owner chose to start with a clean database: nothing was
copied from the old Vercel-made Neon project. Vercel no longer serves either
address. The email sender `commune-email` runs on Cloudflare too and sends
through Commune's own Resend account (see "The email sender").

## What goes where

| Piece | Until 21 December 2026 | On Cloudflare | Config |
| --- | --- | --- | --- |
| Website (`web/`) | Vercel `commune-website` | Worker `commune-website`, static assets and the operator form | `web/wrangler.jsonc`, `web/public/_headers`, `web/public/_redirects` |
| App (`apps/web`) | Vercel `commune-web` | Worker `commune-app`, static assets with a small fallback script | `apps/web/wrangler.jsonc`, `apps/web/public/_headers`, `apps/web/cloudflare/fallback.js` |
| Email sender (`apps/reminder-worker`) | Neon Function, swept every five minutes | Worker `commune-email` with a timer that leaves the database asleep | `apps/reminder-worker/wrangler.jsonc`, `src/cloudflare.ts`, `src/timer.ts` |
| Database, sign-in, Data API | Neon (Postgres, Neon Auth, Data API) | Stays on Neon, reached from the email Worker through Hyperdrive | none in this repository |
| Email delivery | Resend | Stays on Resend | none |

The database stays Postgres. The money rules live in 171 database functions,
25 row-level policies and 51 migrations; Cloudflare's own database (D1) is
SQLite and would mean rewriting and re-proving all of it.

Static requests to a Worker's assets are free and do not count towards the
Workers request allowance (100,000 a day on the free plan). Only requests that
run Worker code count: the email routes, and the app's fallback script.

Vercel is no longer used. Its files (`vercel.json` in `apps/web` and `web`)
were removed on 21 December 2026, and the old Vercel projects no longer build
from this repository. `apps/web/tests/security-headers.test.ts` checks the
app's `_headers`.

## What is live

Everything is in Commune's own Cloudflare account, named "Commune". Nothing
from another project lives there, so its free allowances (100,000 Worker
requests a day, five timers) are Commune's alone.

- Website: Worker `commune-website` at `https://ourcommune.io`.
  `www.ourcommune.io` is a proxied placeholder record with a redirect rule on
  the zone that sends it to `ourcommune.io` (308), as Vercel did.
- App: Worker `commune-app` at `https://app.ourcommune.io`, built with
  `VITE_GOOGLE_OAUTH_ENABLED=true`.
- Both keep their workers.dev addresses
  (`commune-website.ourcommune.workers.dev`,
  `commune-app.ourcommune.workers.dev`) as check copies; those send
  `X-Robots-Tag: noindex`.
- Database: Neon project `commune` in the Neon organisation named "Commune"
  (London, PostgreSQL 16), with Neon Auth and the Data API, migrations 0001 to
  0051 and 0056 applied. Neon Auth trusts `https://app.ourcommune.io` and the app's
  workers.dev address. Sign-in codes and
  new password links go out through `commune-email`.
  Google sign-in runs on Neon's shared test credentials, which are meant for
  testing: the Google screen says "Neon Auth" until Commune has its own Google
  client. Apple sign-in has no shared credentials and needs a Services ID, a
  key, the key id and the team id.
- DNS: the `ourcommune.io` zone is on Cloudflare (nameservers changed at
  Spaceship, where the domain is still registered). The mail records were
  copied as they were: the root domain's forwarding MX and SPF, and Resend's
  DKIM, SPF and MX records for `notify.ourcommune.io` and the root. DNSSEC is
  off. "Always use HTTPS" is on, and Cloudflare's automatic analytics script
  is off because the app's content security policy refuses it.
- Email sender: deployed (see "The email sender"). KV
  namespace `commune-email-flags` exists and is named in its config.

## Deploying

**A merge to `main` does not reach the live site by itself yet.** Until one of
the two routes below is set up, each release is put live by hand.

Each Worker is deployed from its own folder with `npx wrangler deploy`, after
the build for that folder. That needs either a Cloudflare API token in
`CLOUDFLARE_API_TOKEN`, or the repository connected to each Worker in the
Cloudflare dashboard (Workers Builds), which then builds and deploys on every
push to `main` as Vercel used to. With Workers Builds, set each Worker's
root directory to the folder that holds its `wrangler.jsonc`:

| Worker | Root directory | Build command |
| --- | --- | --- |
| `commune-website` | `web` | `npm install --no-audit --no-fund --no-package-lock && npm run build:website && npm run check:website` |
| `commune-app` | `apps/web` | `pnpm install --frozen-lockfile --filter @commune/web && pnpm run build:reader && pnpm run build` |
| `commune-email` | `apps/reminder-worker` | `pnpm install --frozen-lockfile --filter @commune/reminder-worker` |

The app's build reads `VITE_NEON_AUTH_URL`, `VITE_NEON_DATA_API_URL` and
`VITE_REMINDER_FUNCTION_URL` as build variables, as on Vercel, and
`VITE_GOOGLE_OAUTH_ENABLED=true` to show the Google button. Its release id
comes from `WORKERS_CI_COMMIT_SHA`, which Workers Builds sets.

`build:reader` makes the receipt reader (`apps/native/web-reader`, the phone
app's own) in `public/receipt-reader`, about 31 MB that is not committed. It
downloads two free model files and checks them against pinned sums. It is
needed once in a checkout, then again when the reader changes; a release
refuses a build without it. In `public/_headers` its files have a policy of
their own, because the reader's worker builds code as it starts; the page's
policy is unchanged.

### Releasing the app without breaking pages

A plain `wrangler deploy` of `commune-app` breaks pages for a minute or two.
The new version does not reach all of Cloudflare at once, so a page from one
version can ask for a file only the other one has (seen live on 22 December
2026; Cloudflare calls it version skew). Release the app with:

    pnpm run build:reader && pnpm run build && pnpm run release

in `apps/web`, with the build variables above. `scripts/release.ts` deploys
twice, about three minutes apart: first the new files behind today's page, then
the new page. Every version carries the files of the ones beside it, and files
from earlier releases stay for a week for tabs left open. `/releases.json` on
the live site lists them. `pnpm run release --prepare` builds both steps and
sends nothing.

- **The first time**, the live site has no `releases.json`. Build the commit
  that is live, then pass that folder: `pnpm run release --previous <its dist>`.
- **To go back**, roll back to the version step 1 made: the old page, with
  every file.
- With Workers Builds, use `pnpm run release` as the deploy command.

First used live on 22 December 2026 (17:23 to 17:33 UTC), with `/login` and
every file it names loaded about every two seconds: 367 loads, no missing
file, although old and new pages alternated for about 20 seconds during step
2. Cloudflare rate-limited the second upload and wrangler waited 3 minutes and
carried on by itself; the step 1 version was live meanwhile. `releases.json`
is there now, so `--previous` is no longer needed.

Simulated on 22 December 2026 with two real builds on local Workers, each
request going to either version at random: a plain deploy missed files on 23 of
24 page loads and 5 never opened; both steps of this one missed none in 24
each. `commune-website` still deploys the plain way.

## The operator form on the website

The Operators card under the plans (homepage and pricing page, short address
`ourcommune.io/operators`) opens a form that posts to
`/api/operator-enquiry`. `web/cloudflare/enquiry.ts` checks the answers and
emails them to `ENQUIRY_TO` (`support@ourcommune.io`) from
`notify@ourcommune.io`, with the sender's own address as the reply address.
Nothing is stored: if the email cannot be sent, the form says so and keeps the
answers. The person who enquired is not emailed, so the form cannot be used to
send mail to strangers.

- Secret `RESEND_API_KEY`: a send-only key for `ourcommune.io`, made for this
  Worker. Set it with `wrangler secret put`, or `wrangler deploy
  --secrets-file` as the first release did.
- At most 25 enquiries a day (counted in KV `commune-website-enquiries`),
  because Resend's 100 a day also carry the sign-in codes, and 3 a minute from
  one connection.
- `support@ourcommune.io` is forwarded by Spaceship. Resend's "delivered" only
  means Spaceship took the email; check the inbox it forwards to.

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

The Neon Function entry (`src/index.ts`) is unchanged in behaviour. It was the
sender for the old database and is not connected to the new one. Both entries
run the same code, `src/worker.ts`.

## The email sender

Deployed on 21 December 2026 with a Cloudflare API token for the Commune
account ("Edit Cloudflare Workers" plus Hyperdrive edit), at
`https://commune-email.ourcommune.workers.dev`:

- Hyperdrive `commune-db` (`5e63d48f75ee40b8bc36b46f401b1f2a`), made with
  `npx wrangler hyperdrive create commune-db --caching-disabled
  --connection-string=<the database's direct, unpooled URL>`. Query caching
  must stay off: the sender reads rows it has just written, and Hyperdrive
  would otherwise answer from a copy up to a minute old. The password passes
  only through wrangler, never through a chat, a connector or another Worker.
- Secret `UNSUBSCRIBE_SECRET`, random, set with `wrangler secret put` from a
  generator so nobody has seen it.
- The timer, every 15 minutes, gated as `src/timer.ts` describes.

Resend (Commune's own Resend account). Since 22 December 2026 email comes from
`ourcommune.io`, which is verified there; `notify.ourcommune.io` was the
sender before that:

- `RESEND_API_KEY` is a send-only key for `ourcommune.io`, made for this
  Worker and passed straight into `wrangler secret`.
- `EXPO_ACCESS_TOKEN` is optional: phone alerts (migration 0060) go through
  Expo without one, unless the Expo project is set to require it.
- `RESEND_FROM` is `Commune <notify@ourcommune.io>`, for reminders, nudges,
  sign-in codes and new password links.
- `RESEND_INVITES_FROM` is `Commune <invites@ourcommune.io>`, for invitations.
  The code that reads it is in pull request 66, which is what the live Worker
  and app were deployed from. Deploy from there or later, not from this branch
  alone.
- DNS: Resend's DKIM (`resend._domainkey`), the `send` MX and SPF, the `rsend`
  CNAME, and `_dmarc` with `p=none`, which blocks nothing. The root MX and SPF
  belong to Spaceship's email forwarding and must stay.
- `RESEND_WEBHOOK_SECRET` belongs to a Resend webhook for `email.bounced` and
  `email.complained` at `https://commune-email.ourcommune.workers.dev/webhooks/resend`.

### Sign-in codes and new password links

Neon Auth makes the codes and links; this Worker emails them, in Commune's
design (`src/authWebhook.ts`, `src/authEmails.ts`). Neon Auth's webhook on the
live branch must be set to:

| Field | Value |
| --- | --- |
| `webhook_url` | `https://commune-email.ourcommune.workers.dev/webhooks/neon-auth` |
| `enabled_events` | `send.otp`, `send.magic_link` |
| `timeout_seconds` | 5 (the Worker answers within 4) |

- Each message is checked against Neon Auth's own signing keys
  (`NEON_AUTH_JWKS_URL`), so there is no shared secret to keep.
- While the webhook is on, Neon Auth sends none of these emails itself. It
  tells the person a code is on its way whether or not one could be sent, so
  a failure shows only in the Worker's log ("Sign-in email not sent"). The
  Worker retries for four seconds and Neon Auth then delivers again, up to
  three times, always as the same one email.
- **Deploy the Worker first, then turn the webhook on.** Never roll the Worker
  back past this route with the webhook still on: nobody would get a code.
- To go back to Neon's own sender at once, turn the webhook off
  (`enabled: false`). Nothing needs deploying.
- Every code counts towards the Resend plan's daily and monthly limits, along
  with invitations and reminders.

On since 22 December 2026 (Worker version `018b468d`). Checked that day on the
live service with a throwaway account: a sign-in code, a sign-up code and a new
password link each arrived once from `notify@ourcommune.io`, and the code, the
link and the new password all worked.

The app is built with `VITE_REMINDER_FUNCTION_URL` set to the Worker's
address, so Nudge and invitations call it directly.

Checks:

- **The database still sleeps.** Checked on 21 December 2026: with the Worker
  and Hyperdrive deployed, the Neon compute suspended five minutes after its
  last use (16:26:45 UTC) and the 16:30 timer tick did not wake it. Check again
  once Resend is set and real sweeps run. If Hyperdrive's pool ever stops the
  compute sleeping, give the Worker the database URL as a secret and connect
  without Hyperdrive.
- **CPU time.** The free plan allows 10 ms of CPU per request. A sweep with
  many emails waiting may exceed it; the rows it had claimed are retried by
  the next sweep, and the flag stays set until they are sent.
- **A real email arrives.** Checked on 21 December 2026: invitations sent
  from the live app reached Resend's test inbox and a real inbox, and one to
  Resend's bounce address was recorded in `public.email_suppressions` through
  the webhook. Not yet checked: a reminder (Nudge) email and its unsubscribe
  link, which need a commune with two members.

## Differences from Vercel

- A browser that opens a missing `/assets/...` address directly gets the app
  page, where Vercel answers 404. A script, style or fetch for a missing built
  file gets 404 on both, which is the case that matters after a release.
- `/pricing.html` redirects to `/pricing` with 307, where Vercel uses 308.
- The arcade rewrite in draft pull request #57 (`/arcade/bill-dodgers/` to
  Bill Dodgers, which is still hosted on Vercel in its own repository) has no equivalent in `_redirects`, which cannot proxy to
  another site. It would need a few lines of Worker code.

## The switch, as it happened on 21 December 2026

1. The `ourcommune.io` zone was created on Cloudflare and every record was
   copied from Spaceship and compared, still pointing at Vercel, so that the
   nameserver change would alter nothing by itself.
2. The nameservers were changed at Spaceship. **This broke the domain for
   about forty minutes on most networks, longer on a few.** The domain had DNSSEC on. Spaceship stopped signing
   the zone the moment the nameservers changed, while the `.io` registry went
   on publishing the old DS record for several minutes and resolvers kept it
   for up to an hour (its TTL), so validating resolvers refused every answer.
   Before changing the nameservers of a signed domain, turn DNSSEC off at the
   registrar and wait out the DS record's TTL first. The registry's own view
   is at `https://rdap.identitydigital.services/rdap/domain/<name>`.
3. Once the zone was active, `ourcommune.io` was attached to
   `commune-website` and `app.ourcommune.io` to `commune-app` as Worker custom
   domains (the copied A and CNAME records have to be deleted first), and
   `https://app.ourcommune.io` was added to Neon Auth's trusted origins.

Still to do:

- Check a Nudge email and its unsubscribe link with two real accounts.
- Connect the repository to the Workers, or add a deploy token, so merges go
  live.
- Give Neon Auth Commune's own Google client and, if
  wanted, Apple sign-in.
- Remove the test account and test commune from the database.
- Turn on DNSSEC again, this time from Cloudflare, with its DS record added at
  Spaceship.
- Delete the old Vercel projects (they no longer build) and the old Neon
  project once the owner is ready. Bill Dodgers, in its own repository, is
  still on Vercel.
