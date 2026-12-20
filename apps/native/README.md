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
  notifications, settings, help and sign out.
- **"I’ve paid"**: opens a sheet with the bill payer's pay links first (Monzo
  and PayPal with the amount filled in, Revolut, or bank details to copy), then
  records the payment. It stays a claim until the bill payer confirms it.
  Commune never moves money.
- **Confirm or "Not received"**, **Nudge**, **Mark done**, **Add an expense**
  (split equally), **How people pay you** (add, change, remove), notifications.

Adding and editing bills (split equally or by amount), invitations, new
communes, chores and notes all work on the phone too. A receipt photo shows
while you add the bill, but nothing reads it yet and it is not kept with the
bill.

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

The hosted app (Neon Auth and the Data API) is not connected yet. That needs
Neon Auth sign-in to work from a phone, which is the next piece of work.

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
