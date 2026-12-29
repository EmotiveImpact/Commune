# Commune phone app (Expo)

The native iPhone and Android app, built from the approved phone design
(Home Direction B, the five-tab bar ending in Profile, the push menu behind
the burger, the Hub with its tabs under the photo, and the pay sheet with pay
links; prototype versions 5, 6 and 7). It is separate from `apps/mobile` and `apps/mobile-v2`, which are older
experiments.

## What it does

- **Home**: your standing on the dark band, the next step raised over it, your
  communes, what needs you (grouped by when it is due), what you are waiting on,
  and what other people did.
- **Hub**: the commune's photo with this week's pulse, then Overview, Money,
  Chores and Notes. The tabs sit under the photo (sticky) or at the bottom, as
  chosen in Settings under Layout; swiping sideways moves between them.
- **Expenses, Settle, Profile**: the commune's expenses, who you pay and who
  pays you, and you: where you stand in each currency (never added together)
  and how people pay you, with a favourite.
- **Menu** (the burger, top right): your communes, the rest of the commune in
  view (chores and tasks, notes, members, recurring bills, funds, templates),
  notifications, settings (with Delete account at the end), help and sign out.
- **"I’ve paid"**: opens a sheet with the bill payer's pay links first (Monzo
  and PayPal with the amount filled in, Revolut, or bank details to copy), then
  records the payment. It stays a claim until the bill payer confirms it.
  Commune never moves money.
- **Confirm or "Not received"**, **Nudge**, **Mark done**, **Add an expense**
  (split equally), **How people pay you** (add, change, remove), notifications.
- **The free week**: two days before it ends the phone shows its own
  notification, set on the phone when the week starts (`src/lib/planReminder.ts`).

Adding and editing bills (split equally or by amount), invitations, new
communes, chores and notes all work on the phone too. A receipt can be scanned
to fill in the bill, and its photo is kept with the bill (see Receipts below).

## Motion

`src/ui/motion.tsx` holds the three springs every screen uses (smooth, snappy
and bouncy), the press scale and the rise-in with its stagger. It uses
Reanimated and Gesture Handler at the versions Expo SDK 54 expects. With
Reduce Motion on, moves become fades. Form sheets keep the native iOS drag.

## Sheets and amounts

Every sheet opens with the same top, `SheetHead` in `src/ui/form.tsx`: a title,
a line on what it is about, and a close button. A sheet whose subject has gone
(paid, removed, another commune) uses `SheetGone`, the same top with one line
on why. Sheets are only as tall as what is on them; `Steps` takes `fit` for
steps that are short.

Amounts are typed on the phone's own number keyboard, never a drawn keypad.
`AmountField` shows the amount as a big figure with an unseen decimal-pad box
over it; tap the figure to type. Every amount box reads what was typed with
`typedAmount` (`src/lib/keypad.ts`): two decimals at most, and a comma works as
the point. Add a bill and Edit bill share one slip, `src/ui/billslip.tsx`.

## Where its data comes from

Screens never do arithmetic. `src/lib/derive.ts` works everything out from the
same commune snapshots the web app reads, and every command goes to the same
validated database functions with a request id.

| `EXPO_PUBLIC_COMMUNE_API` | Data |
| --- | --- |
| not set | Maya's demo communes, kept on the phone. Nothing leaves the device. |
| `http://127.0.0.1:3005` | A local API (`apps/local-api`). Use a disposable database and port, never 3002 for tests. |
| `same-origin` | A web build served next to the local API (used for browser checks). |

The sample data has no landlord in it. Build with
`EXPO_PUBLIC_SAMPLE_LANDLORD=true` to start it with an invitation from one, and
see "Your home" (`app/your-home.tsx`), or with `EXPO_PUBLIC_SAMPLE_LANDLORD=owner`
to be the landlord: `app/landlord*`, `src/landlord` and, for the sample itself,
`src/lib/demoOperators.ts`. The landlord's side has the same homes, repairs,
visits, notices, certificates, home packs, billing and team as `/operators` in
the web app. On an iPhone its billing page shows bills and has no button to pay.

Set `EXPO_PUBLIC_NEON_AUTH_URL` (the Neon Auth address, ending `/neondb/auth`)
and the app talks to hosted Neon instead (`src/lib/neon.ts`): Neon Auth over
HTTP for sign-in, the Data API with the short-lived token for everything else,
the session kept in the phone's keychain (`src/lib/sessionStore.ts`). The
other values it reads: `EXPO_PUBLIC_NEON_DATA_API_URL` (worked out from the
auth address when not set), `EXPO_PUBLIC_COMMUNE_SITE` (the trusted site sent
as `Origin` and used in invite and join links, default
`https://app.ourcommune.io`), `EXPO_PUBLIC_COMMUNE_EMAIL_URL` (the email
sender; without it invitation emails say to share the link), and
`EXPO_PUBLIC_APPLE_SIGN_IN` / `EXPO_PUBLIC_GOOGLE_SIGN_IN` (`true` to show
those buttons; both need the bounce page that is not built yet). Tested
against a stand-in (`tests/neon.test.ts`) and, on 21 December 2026, once
against the live service from the container (sign-in by emailed code, name,
new commune, invite, sign out; everything it made was then deleted). Not yet
tried from a real iPhone.

Sign-up on a server is by emailed six-digit code (`/auth/email-code` then
`/auth/email-code/verify`), then a name, then "Start a commune or join one"
(`src/opening/screensJoin.tsx`). The local API sends no email; it returns the
code as `devCode`, which the app shows as "Local test code".

## The table (picking items from your own phone)

When a receipt's lines are read, "Who had what" can offer "Let the table
pick": a QR code everyone at the meal scans to tick what they had on their own
phone, friends on a web page and housemates in the app (`commune://table/<id>`,
`app/table/[id].tsx`). The ticks arrive on the payer's list as they are made.
It is off unless `EXPO_PUBLIC_TABLE_URL` names the table service
(`apps/table`, a Cloudflare Worker), for example `http://127.0.0.1:8787` with
`npx wrangler dev` running there. TestFlight builds use the deployed one,
`https://commune-table.ourcommune.workers.dev`, set in `eas.json`.

## Faces and photos

`src/ui/faces.ts` decides whose face an avatar shows: your own photo if you
chose one, the opening cast's portraits on the demo account, and initials
otherwise. Commune covers are pictures bundled with the app (`assets/opening`),
so nothing loads from the network. A photo you choose in Edit profile and a
cover you choose in Commune settings are kept on the phone only; storing them
with the account comes with real sign-in.

A bundled image carries its own width and height. Give it both in its style
(`width: "100%", height: "100%"` to fill a frame), or it spills out of the
frame.

## Address search

The commune address box (New commune and Commune settings) suggests addresses as you type.

- iPhone: Apple's own search, the one Apple Maps uses, through the local module in
  `modules/address-search` (MapKit). Free, with no key. It needs a development or
  TestFlight build; Expo Go and the web build fall back to a plain box.
- Android and the web build: Google Places, only when `EXPO_PUBLIC_GOOGLE_PLACES_KEY`
  is set. Until then the box is plain text. Set `EXPO_PUBLIC_ADDRESS_SEARCH=google`
  to use Google on iPhone too. The TestFlight workflow passes the
  `GOOGLE_PLACES_KEY` repository secret through, so adding that secret switches it on.
  Restrict the key in Google Cloud to the Places API (New) and the app's bundle id.

## Receipts

Add a bill can be filled in from a receipt. Everything happens on the device and is free; no photo or text is sent anywhere.
Each kind of device has its own reader, and every one hands over the same thing: each piece of text with where it sits.
`src/lib/receiptText.ts` then finds the total, the shop, the date, a likely category and each line bought, the same way
for all three.

| | Scanner | Reader |
| --- | --- | --- |
| iPhone | Apple's document scanner (VisionKit) | Apple's text reader (Vision), `modules/receipt-text/ios` |
| Android | Google's document scanner (ML Kit, through Google Play services) | Google's text reader (ML Kit, Latin model inside the app), `modules/receipt-text/android` |
| Web | none: the camera or a photo | PP-OCRv6 tiny (PaddleOCR.js, Apache 2.0) in a worker, `web-reader/` |

- **Scan a receipt** opens the phone's document scanner, which squares the receipt up and crops the table away; a long
  receipt can be scanned in up to six parts, each its own photo. **Choose a photo** takes one from the library, or up to
  six parts of a long one in the order they're tapped. Where there is no scanner (the simulator, an Android phone without
  Google Play services, a browser), the ordinary camera opens.
- A long receipt's parts are read one by one and joined where their lines repeat (`readReceiptParts`), so a line caught
  in two photos counts once and the order they were taken in doesn't matter. When the lines come to less than the total,
  the slip says how much is missing and offers **Add a photo**. `tests/fixtures/receipt-seen-long.json` holds the browser
  reader's reads of a made-up 46-item receipt, whole and in parts.
- `tests/receipt.test.ts` covers the reading with whole receipts, and with what Apple's reader and the browser reader
  really gave for six sample photos (`tests/fixtures/receipt-seen.json`, `receipt-seen-web.json`): both give the same
  total, shop, date and lines. The person checks the slip before adding.
- A receipt printed in other money (euros in a pounds commune) keeps its figure and says so; nothing is converted.
- The photo is kept with the bill, every part of a long one: copied into the app's own folder when the bill is added
  (`src/receipts.tsx`), shown on the bill page and opened full screen from there, parts top to bottom. Like your own
  photo and commune covers, they stay on this phone until Commune's server stores photos, so the people you share the
  bill with don't see them yet.
- The phones need a development, TestFlight or Play build (a native module, so not an over-the-air update). Expo Go
  attaches the photo and leaves the details to be typed.
- The web build reads with `web-reader/`: `pnpm run build:web-reader` (run by `export:web`) builds the worker, ONNX
  Runtime's WebAssembly and the two model files (checked against pinned sums) into `public/receipt-reader`, which is not
  committed. The first reading fetches about 13 MB, which the browser then keeps. A page served cross-origin isolated
  (COOP and COEP headers) reads on several threads, about twice as fast. Without the files the bill is typed in as before.
- The web app (`apps/web/src/receipts`) reads receipts with this same reader, built into its own `public` folder by
  `pnpm run build:reader`, and uses `receiptText.ts`, `itemSplit.ts` and `billItems.ts` from here as they are (imported as
  `@commune/receipt/…`), so a change to them changes both apps: run both sets of tests.
- A small picture (a receipt saved from a web page, or a screenshot) is drawn 2000 pixels long before it is read, on all
  three readers: at a few pixels a line, the readers run the lines together and only one item is left.
- Tills print prices in different ways, and the reading allows for the common ones: one figure after the point ("39.0")
  when the whole receipt prints its prices that way, a tax code after a price ("8.99 T", "£1.35 A"), sales tax added
  before the total (kept as an extra only when it makes the bill add up, so British VAT lines stay out), a time with a
  dot ("07.22 PM"), and a "Subtotal" the reader misspelt. `tests/fixtures/receipt-seen-small.json` and
  `receipt-seen-small-apple.json` hold two such receipts as the browser reader and Apple's reader gave them.
- A reader can still misread a figure (96.0 as 98.0, or 85.0 as 850). The adding-up check says by how much the lines
  miss the total, and splitting by item stays off until they agree.
- Apple's scanner squares up what it takes to be the page, which can twist a receipt photographed at an angle or on a
  screen. Tapping the page thumbnail before Save lets the person drag its corners onto the receipt's corners.
- `modules/receipt-text/tests/run.sh photo.jpg` reads photos on a Mac with the same Swift file, to see what the reader
  makes of them without building the app.

The `testflight` profile in `eas.json` names the live service (Neon Auth, the
Data API and the email sender), so a TestFlight build signs in to real
accounts: codes are emailed and what people record is saved for everyone.
Builds up to 55 ran on the demo communes, where the code to type, 482913,
shows on the code screen. For a sample build again, take the
`EXPO_PUBLIC_NEON_*` and `EXPO_PUBLIC_COMMUNE_EMAIL_URL` lines out.

What only makes sense beside one set of communes (the opening's picks, records
waiting for a signal, receipts) is put aside when a phone moves between the
demo and a server, and comes back with it; covers and your own photo are
cleared, and light or dark, the lock and the Hub's layout stay
(`src/lib/thisPhone.ts`). A second account signing in on the same phone starts
without the first one's photo and covers, and with its own receipts. A record
saved offline is only ever sent by the account that made it, tries again when
the server had trouble, and stays until its owner has seen why if the server
says no (`src/lib/outbox.ts`). Coming back to the app reads everything again.

Every new account confirms a number at sign-up, by sending Commune one
WhatsApp message (`src/opening/screensNumber.tsx`) or, without WhatsApp, a
texted code. People who start with email, Apple or Google confirm a number
after their code. People who start with WhatsApp or a texted code type an
email, carry on, and confirm it later from a button in the email
(`src/lib/account.ts`): Home reminds them until they do, and
`useEmailBeforePaying` (`src/ui/confirmEmail.tsx`) asks before a plan is paid
for. The free week does not ask, as one number already gets one week. Until
then the address is `pendingEmail`, never `email`, so it cannot sign them in,
get reminders, be shown to others or be refused to its real owner. A live
server has to keep those same rules (`addEmail` in `src/lib/backend.ts`), and
`https://app.ourcommune.io/confirm-email/<token>` needs a web page for people
who open the email on a computer. Neither is built. Mail scanners follow
links, so that web page should confirm on a tap, not on load.
`nextAccountStep` in `src/opening/engine.ts` holds that order. The demo sends
nothing and treats the message as arrived after two seconds. A live server
offers WhatsApp only once `ways.whatsapp` is on (`FEATURES.whatsappSignIn`
and a server that reads Commune's WhatsApp business number, not built), and
keeps confirmed numbers as migration 0050 describes.

A join link opened while signed out (`/j/<code>`, `/join-code/<code>` or
`/join/<token>`) goes through the same sign-up or sign-in with the link carried
along (`src/opening/joinLink.ts`), and ends at that commune. `/sign-in` keeps
the password form for accounts made with one, and offers a code instead.

A TestFlight build starts from a push whose commit message contains
`[testflight]` and that changes something under `apps/native`. GitHub's Mac
runners are sometimes all busy: the run is then cancelled before it starts
("The job was not acquired by Runner"), and nothing is wrong with the code.
Push again, or press "Re-run all jobs" on GitHub.

### Alerts on the phone

An urgent repair, a visit answer, a new notice or a repair's answer can reach
the phone while the app is closed (migration 0060, `src/phoneAlerts.ts`). Builds
leave this out until Apple allows it for `io.ourcommune.app`:

1. Turn on Push Notifications for the app's identifier in the Apple developer
   account, and give Expo a push key (`eas credentials`).
2. Add `EXPO_PUBLIC_PUSH=1` to `build.testflight.env` in `eas.json`, and build.

Without the second step `plugins/no-push.js` takes the permission out, so the
build still signs, and the app never offers alerts.

## Inviting from contacts

Invite > From your contacts opens the phone's own contact picker
(`expo-contacts`) for one person. On an iPhone this needs no permission; on
Android the app asks once to read contacts, and if the person says no they
type the name instead. The app reads only the person picked, and only to
write the message and open WhatsApp or Messages on that chat. The server gets
the name and how it was sent (migration 0046), and the number as below. The
number-reading rules are in `src/lib/contactInvite.ts`, a copy of
`packages/core/src/contactInvite.ts` kept identical by a web test. Adding
`expo-contacts` needs a new build: an over-the-air update is not enough.

The same step opens from "From your contacts" on the onboarding's "Bring your
people in" screen (both use `src/ui/personInvite.tsx`).

Sending passes the one chosen number with the invitation (migration 0051). If
an account has confirmed that number, the invitation also shows on that
person's Home (`MyInviteCards`), with Join and ✕. A no can be undone from the
toast, and stays in Notifications under "You said no" for 30 days, where they
can still join (even once the link has run out). The number is not kept, and
the sender gets the same answer either way. The App Store privacy answers must
list phone numbers for this.

## Running it

It keeps its own lockfile so the web CI install is unchanged.

```sh
cd apps/native
pnpm install --ignore-workspace
pnpm start            # Expo Go or a simulator; press i or a
pnpm typecheck && pnpm test
pnpm export:web       # a static web build in dist/
```

`EXPO_PUBLIC_*` values are built into the bundle. After changing one, run
`npx expo start --clear` (or `expo export --clear`) so the old value is not reused.

The local API only listens on 127.0.0.1, so a real phone cannot reach it; the
iOS simulator can, and the Android emulator reaches it as `10.0.2.2`.

## Paid plans (RevenueCat)

Standard, Pro and Collective are monthly subscriptions sold through the App
Store and Google Play, with a one-week free introductory offer, managed by
RevenueCat (`react-native-purchases` 11.1.1, the line that supports React
Native 0.81). `src/billing.tsx` uses the store when the build has a key, and
a pretend store (nothing charged) on the demo when it has none. On real
accounts without a key plans are "closed": the opening leaves out the plan
steps, Your plan says plans aren't open yet, and nobody sees a pretend
purchase. The keys:

| Variable | What it is |
| --- | --- |
| `EXPO_PUBLIC_REVENUECAT_IOS_KEY` | RevenueCat's public Apple key (`appl_…`) |
| `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY` | RevenueCat's public Google key (`goog_…`) |
| `EXPO_PUBLIC_REVENUECAT_TEST_KEY` | RevenueCat Test Store key (`test_…`), for trying purchases without a store |

Names the store set-up must match: entitlements `standard`, `pro`,
`collective`; products `commune_standard_monthly`, `commune_pro_monthly`,
`commune_collective_monthly` in one subscription group; offering `default`
(and optionally `returning`, the same plans with no free week, shown to a host
whose week is used). Signed in to a real account, the store customer id is the
Neon Auth user id. RevenueCat's webhook goes to the email worker at
`/webhooks/revenuecat` with `REVENUECAT_WEBHOOK_AUTH` as its Authorization
header, and migration 0049 records the plan. What each plan holds is in
`src/lib/plans.ts` and migration 0052, which must agree. Adding the package needs a new
native build.
