# The table

One shared list of a receipt's lines that everyone at a meal ticks from their
own phone. Whoever paid scans the receipt in the Commune app and taps "Let the
table pick"; friends scan the QR code or open the link. Friends without
Commune use the web page here (first name, tap what you had, see what you owe,
pay link). Housemates with Commune open the same table in the app.

A Cloudflare Worker with one Durable Object per table (SQLite-backed, live
WebSockets with hibernation). Deployed on 21 December 2026, with Edem's yes, to Commune's own Cloudflare
account as the Worker `commune-table` at
https://commune-table.ourcommune.workers.dev (a private test address; a
`ourcommune.io` address is a separate decision). The phone app finds it
through `EXPO_PUBLIC_TABLE_URL`.

## What it keeps, and for how long

- A table holds the receipt's lines and prices, the first names of whoever
  joined, who ticked what, and a Monzo, PayPal or Revolut handle if the host
  gave one. Never bank details, photos or surnames.
- A guest's email only if they ask for their share by email. It is never
  shown to anyone, and goes with the table.
- Ids at a table are random. A housemate's Commune id is kept so the host's
  phone can turn ticks into shares, and is sent to the host's phone only.
- Each table wipes itself 24 hours after it was made (`TABLE_HOURS`).

## Email (off until switched on)

On the owe screen a guest can type their email for "Email me my share". The
share goes once everything is picked, with the pay link; one reminder goes
at hour 22 if they haven't said they've paid; then the table and the address
are wiped at hour 24. A phone can set at most 3 addresses, and a table sends
to at most 40. Only guests: whoever paid and housemates have the app. The
emails are about that bill; the one line about Commune is the small footer.
`src/email.ts` writes them.

- Real sending needs both `RESEND_API_KEY` (a Worker secret) and
  `MAIL_FROM` (such as `Commune <tables@notify.ourcommune.io>`). With
  neither, the page doesn't offer email.
- `MAIL_TEST=1` keeps emails on the table instead of sending them, readable
  at `GET /api/tables/<id>/mail`. For the tests only.
- The table's address is 22 random characters (128 bits), so it can't be
  guessed. Anyone with the link can join, which is the point.

## How it fits together

- `src/table.ts`: the rules (making a table, joining, ticking, what only the
  host can change, what everyone sees). No Worker needed; tested on its own.
  The split itself is the phone app's own `apps/native/src/lib/itemSplit.ts`,
  so the app and the page always agree to the penny.
- `src/index.ts`: the Worker and the `Table` Durable Object.
  - `POST /api/tables` makes a table: `{ id, seat, url }`. `seat` is the host
    phone's secret for rejoining as the host.
  - `GET /api/tables/<id>`: what everyone sees, as JSON.
  - `GET /t/<id>`: the page for friends. `GET /t/<id>/live`: the WebSocket.
  - Messages in: `join {name, member?, seat?}`, `tick {line, on}`,
    `paid {paid}`, `email {email}` (a guest; empty to remove), and from the host only `sync {items?, claims?,
    totalMinor?, extrasBy?}`, `set {line, who}`, `guest {name, ref}`, `close`.
  - Messages out: `state` (plus `members` for the host), `you {id, seat,
    email, emailSent}`, `email {to, sent}` (masked), `emailError {text}`,
    `guest {id, ref}`, `error {text}`, `gone`.
- `src/page.ts`: the friend's page, one self-contained HTML file in the app's
  colours. Strict content policy: it can talk only to this Worker.

## Running it here

It keeps its own lockfile, outside the pnpm workspace, like `apps/native`.

```sh
cd apps/table
pnpm install --ignore-workspace
pnpm test                    # the rules, no Worker
pnpm run typecheck
npx wrangler dev --port 8787 --var TABLE_SECONDS:20
node tests/live.mjs          # in another terminal: a table from start to wipe
# with emails: start wrangler with --var MAIL_TEST:1 too, then MAIL=1 node tests/live.mjs
```

`TABLE_SECONDS` shortens the 24 hours for the wipe check.
