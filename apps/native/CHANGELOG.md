# Commune phone app: change log

What changed in the phone app (`apps/native`), newest first, by TestFlight build. This log starts with the receipt work
of 20 and 21 December 2026; earlier changes are in the git history and pull request #61. Bugs found and how they were
fixed are in the register, [infra/neon/BUGS-AND-FIXES.md](../../infra/neon/BUGS-AND-FIXES.md). Times are UTC.

TestFlight builds come from `.github/workflows/ios-testflight.yml`: a push that changes `apps/native` with
`[testflight]` in the commit message. Each build needs the owner's yes.

## Next build, not sent yet

Deleting an account needs migration 0056, on the live database since 29 December 2026 (see
[infra/neon/README.md](../../infra/neon/README.md)).

- **Delete account**, at the end of Settings, which the App Store requires. It says what happens to each commune, what is
  deleted, what stays for the people you shared with and what Commune keeps, then asks once. Communes only you are in go
  too; the others carry on, with a new admin if you were the only one. Money still owed, and a plan the store is still
  charging for, are pointed out and never stop it. Everything this phone kept is cleared, and the app opens as new.
- **Paying someone who has left** is recorded straight away. Nobody is there to confirm it, so before it would have
  waited for good.
- The Delete, Void and other red buttons on questions are readable in dark mode.
- **Your home**, only for a commune whose landlord pays for it: the invitation and what the landlord can and can't see,
  repairs with a photo, visits, notices, certificates, the home pack, who lives there, and stopping it. Every other
  commune's app stays as it was. It needs migrations 0057 and 0058, and the email sender's file store for photos.
- "Use a password instead" no longer makes an unwanted commune for someone the phone still has signed in.
- Adds `expo-image-manipulator` and `expo-sharing`, so it needs a new TestFlight build.
- **The landlord's side of the app**: homes, repairs, visits, notices, certificates, home packs, billing and the team, for
  a landlord or letting agent. Reached from sign-in, Home or the menu. A repair can be passed to somebody outside Commune
  with a link. It needs migrations 0057 to 0061.
- **Alerts on the phone** for an urgent repair, a visit answer, a notice or a repair's answer. Left out of builds until
  Push Notifications is on for the app at Apple (README, "Alerts on the phone").
- **A record that couldn't be sent tries again by itself**, after 5 seconds, then 15, a minute and every five minutes,
  and when the app comes back into view. In build 56 it could sit on "Sending…" after Commune's server had trouble.
- **A record Commune turned down is kept until its owner has seen why.** With the app lock on, the note could come and go
  behind the lock.
- **Two people sharing a phone** no longer see each other's receipt photos on a bill they share. Each gets their own back
  when they sign in again, and so does a request to join a commune.
- **Going to a sample build and back** keeps a bill that was still waiting to send. It is put aside, and used to be cleared.
- Deleting an account also says what happens to a landlord's account, and clears that side out.
- Tests 329.

## Build 56, 28 December

The first build on real accounts, sent on the owner's yes of 28 December. Before it went, the app's own client ran a
whole commune on the live service with three throwaway accounts: sign-up by emailed code, joining by code, bills,
"I've paid" and its answers, chores, notes, a nudge and an invitation by email. All 38 steps passed and the accounts were
deleted. The screens themselves were checked on a private copy of the live set-up, not on an iPhone.

- **Real accounts and the live database.** Signing up emails a six-digit code, and what you record is saved for everyone
  in the commune. Your own name is saved to your account, so everyone sees a change to it.
- **A phone that had the sample build starts clean.** The sample's bills, photo and covers are cleared the first time;
  light or dark, the lock and the Hub's layout are kept. A second person signing in on the same phone doesn't get the
  first one's photo or covers.
- **Coming back to the app shows what changed** while you were away, without pulling down.
- **Records saved with no signal** are only sent by the account that made them, are kept if the sign-in has ended or the
  server is having trouble, and say so if the server turns one down. Before, that went unmentioned.
- **Plans are closed** until the App Store products exist: no plan steps when setting up, and nothing to buy.
- **Opening Commune again** after putting it back on the phone, or after stopping halfway through signing up, goes
  straight in. A sign-in that has ended opens on "Welcome back".
- You name your own commune; the sample's "14 Park Street" is no longer filled in for you.
- Terms and Privacy Policy under the sign-up button open, and Privacy in Settings no longer opens a missing page.
- With Reduce Motion on, the story when Commune first opens raced through its slides without stopping. Fixed.
- Tests 279.

## Build 55, 22 December

From main at `efe59f3`, the first build with every finished phone pull request in it: #44, #61, #62, #63, #56, #64, #65
and the phone part of #53, joined with the web app in pull request #69. Three tries between 16:15 and 17:46 never
started, because GitHub had no free Apple silicon Mac; the build then moved to GitHub's Intel Macs, with the same Xcode. Sample data only. Everything in build 54, and:

- **Your time back**, a new step when setting up a commune. It estimates the hours you spend keeping shared money and
  chores straight, over one, three or five years, and says how it worked that out.
- **Plans.** Standard, Pro and Collective with one free week per host, a Your plan page, and a card on Home when the free
  week is running or a plan has ended. This build has no store keys, so a pretend store stands in and nothing is charged.
- **WhatsApp.** An admin can save the commune's WhatsApp group link, and a small round WhatsApp button on the Hub opens
  it. The same button shares a bill, a chore or what someone owes.
- **The app has its own icon**, the wordmark's "c." in white on sage (pull request #71). Before this it had none.
- The first build with `react-native-purchases`.
- Tests 268.

## Build 54, 22 December, 09:20

From branch `claude/project-thread-iujhue` (pull request #56) at `72833d0`, which brings in pull request #63 at `36ca003`,
#62 at `9360906` and #61 at `14b283b`. Sample data only. Everything in build 53, and:

- **Invite someone from your contacts**, on the Invite sheet and on "Bring your people in" when setting up. You pick one
  person, check the message and send it by WhatsApp or text, or copy the link. The first build with `expo-contacts`.
- **An invitation from someone who has your number** shows on Home and in Notifications, with Join and a cross. A no can
  be undone, and stays in Notifications for 30 days.
- **Signing up** starts by WhatsApp or email and everyone confirms a number. An email can be confirmed later.
- **A scanned join code opened while signed out** carries on to that commune instead of going back to the start.
- **Home's logo and icons stay put when you scroll.** On the first-time Home the top bar used to scroll up under the
  clock.
- **Setting up keeps every answer.** The chores you pick are started, the cover and photo are kept, and bills that need
  an amount wait on Home. The choices fit the kind of commune, so a trip is not asked about council tax.
- **The opening** follows the phone's light or dark setting and fits small phones, with no text under the buttons.
- **Every tab makes sense before you are in a commune.** Someone waiting for an admin sees who they are waiting for, with
  Check; with nothing waiting, the tabs offer to start or join one.
- **A bill you have said you paid** reads "Sent £12.00, unconfirmed" in Expenses, where it still said you owed it.
- Your communes keeps each commune to one line, and reads "Your commune" when there is only one.
- Tests 252.

## Build 53, 22 December, 01:54

From branch `claude/project-thread-jcinkg` (pull request #63) at `cde5d8d`, which brings in the receipt reading fix from
`claude/project-thread-41qa6n` (pull request #62) at `da283fc`. Everything in build 52, and:

- **Small pictures read every line.** A picture whose longest side is under 2000 pixels is drawn 2000 long before it
  is read, on the iPhone, Android and in the browser. The owner's two test receipts, saved from the web at 270 and 183
  pixels wide, had come out as one item or none.
- **Prices with one figure after the point** ("39.0", "334.0") are read when the receipt prints its prices that way.
  A point read as a colon ("39:0") counts too.
- **Tax.** The code a till prints after a price ("8.99 T", "£1.35 A") is no longer part of the item's name. Sales tax
  printed before the total becomes an extra, shared like service, when it makes the bill add up.
- **Times and totals.** "07.22 PM" and "Time: 19.05" are never prices. A "Subtotal" the reader misspelt ("Subtotw")
  still ends the list of items. A leading "1 " is a count. A receipt in dollars reads its dates month first.
- **Rows.** A piece of text the reader boxed across several lines no longer pulls those lines into one row.
- Checked with Apple's own reader on a Mac, before and after: the Trader Joe's receipt went from 4 items to all 14 plus
  its state tax; the Black Hide receipt from 4 garbled lines to 5 of its 6 items (the reader dropped the point in 85.0,
  and the adding-up check reports the £83). Tests 200.

## Build 52, 21 December, 15:56

From branch `claude/project-thread-jcinkg` (pull request #63) at `f2cdd9f`.

- Review and Pay on a person's page open their sheet in place, with no flash to Home.
- Everything in build 51.

## Build 51, 21 December, 15:41

From `a365b88` on the same branch.

- Sign-up with an emailed code, "Start a commune or join one" and short join codes, on demo data.
- The latest screens work: the Hub's money and join request cards, Notes with the web's seven kinds, chores, and a
  consistency pass. Funds and Templates are switched off for now (hidden, not deleted).
- Everything in build 50.

## Build 50, 21 December, 10:46

From `71bb312` on `claude/project-thread-41qa6n`.

- **Long receipts.** Up to six photos of one receipt, scanned or chosen, read one by one and joined where their lines
  repeat, so a line in two photos counts once and the order doesn't matter. When the lines come to less than the total,
  Add a bill says how much is missing and offers **Add a photo**.
- Every photo of a long receipt is kept with its bill and shown top to bottom on the receipt screen.
- From the screens work: the Profile top card, and the Face ID lock (passcode as the fallback, lock after 0, 1 or 5
  minutes, offered once on Home).
- Everything in build 49.

## Build 49, 21 December, 08:34

From `c203e72` on `claude/project-thread-41qa6n`.

- **Receipt scanning on the iPhone.** Apple's document scanner and text reader, on the phone, free; the photo stays
  with the bill on that phone.
- **Split by item.** The lines read off a receipt can be shared out by who had what, with service and fees shared in
  proportion and every penny accounted for.
- **Let the table pick.** A QR code and link open a table where everyone ticks what they had from their own phone,
  including people without the app (service at `commune-table.ourcommune.workers.dev`, wiped after 24 hours).
- The receipt reader's own code is in the build: `.easignore` had dropped `modules/receipt-text/ios` before.

Built the same day but not on TestFlight: receipt reading on Android (Google's ML Kit, never run on a phone yet) and in
the browser (PP-OCRv6 tiny).
