# Commune Personal, Share and operator sponsorship

Design hypothesis for review, dated 26 December 2026. Not approved pricing, an entitlement change or a launch. Existing [draft PR #80](https://github.com/EmotiveImpact/Commune/pull/80) deliberately makes hosts responsible for their covered household, rather than every member subscribing. That is not a new strategy. The new question is how an individual without a permanent household gains meaningful standalone value while being able to connect and share with residents or friends.

## Three paths

| Model | Incentive | Main risk |
|---|---|---|
| Existing household-only host plan | Clear payer, proven conceptual fit for recurring shared obligations | Studio residents/occasional outings have no reason to form a household; network starts slowly |
| £1.99 personal subscription required to initiate a Share; recipients free | Simple pricing and cost discipline | A paywall before first useful action and free competing expense tools suppress referrals; a one-off pass might suit occasional events better |
| Personal-first with bounded basic Share, Personal Plus, persistent households, operator-funded access | Standalone private value; low-friction first share; several legitimate payors | Free organiser features can replace paid households unless scope is distinct; entitlement and moderation complexity |

Recommend **test the third**, not assume universal free participation or a subscription is the user's preferred answer. Do not change current plans before validation. Compare it with a paid-to-initiate test and the current model.

## Product shape

- A portable personal account, private Me screen, own payments/links, personal activity, obligations across groups where the user has permission, basic settlement and export. A studio resident can use this without joining any building or household.
- **Share** is a one-expense payment request or bounded temporary event with invited participants only. Example: £48 dinner split four ways; each participant owes £12. Share an expiring QR/link, verify recipient and show their own obligation only. Settle via preferred external payment provider; record paid, recipient confirms; no Commune custody. A link preview never exposes addresses, rosters, bank or financial details.
- Persistent household groups retain recurring obligations, saved splits, tasks, funds, history and admin roles. A temporary event expires to settlement/read/export; unresolved obligations survive. Expiry/reopening cannot circumvent creation limits.
- A voluntary building Local hub is discovery and connection, not a 350-person financial household. Verified eligibility plus opt-in exposes appropriate activity cards, not all members' identities, contact details, financial activity, pay links or households.
- One participant may be both part of a household and a sponsored building. Relationships and financial groups stay independent, and the personal account remains portable on moving out.

## Pricing hypotheses for testing

Keep the proposed household plans untouched: Standard £4.99 (1 group/8), Pro £9.99 (up to 3 groups/30 pooled), Collective £29.99 (up to 5 groups/100 pooled). PR #80 is a draft; these are proposals, not proof of live billing.

- Basic: private account, receive/settle/read/export, one or two new single-expense Share actions per month, up to 8 participants, capped invitation creation. Not unlimited temporary organisations, funds, recurring expenses or advanced administration. Do not block recipients or existing balances behind a paywall.
- Personal Plus, indicative £1.99/mo: richer personal activity search/analytics, reusable templates/splits and reminders, saved payment methods/links, and e.g. up to three concurrent time-limited events with eight participants each. Cap creation cadence and event size. Require real repeat value, not simply access to other people. Existing household payer's plan includes Personal Plus without separate charge.
- Alternative: one-off event pass if people are occasional organisers. Test transparent pricing before launch rather than force an auto-renewing subscription.
- Operator sponsorship: contract by property/capacity band, rather than every active resident or every transaction. Example £100–£250/property/month for a 90-day pilot across three sites = £900–£2,250 gross before costs. Unite's reported 72k students and 207 properties imply an average ~348 residents/property, so this illustrative quote is ~£0.29–£0.72 per bed/month at that hypothetical usage. Not proven willingness to pay or actual distribution of occupied beds. Sponsor grants equivalent Personal Plus to eligible, consenting residents and any independent household allocation only with its leader's consent. No duplicate payer or surprise conversion. Leaving or losing sponsorship stops premium growth actions, not account, history or settlement.

## System and boundaries

Use server-resolved entitlements and immutable plan versions; one funding source for any scoped paid benefit. Model identity, site eligibility/grant and expiry, personal entitlement, event container/participants, and persistent group allocation/funder separately. Avoid an account-wide highest-plan rule and never overload current host people limits with room or building populations. Preserve receipts, trials, idempotent commands, RLS and role-authorised membership-gated RPCs; use transactional locks/revisions for reservations and limits across entry points. The existing ledger is immutable; entitlements may expire without deleting owed balances. Implement behind feature flag in an isolated environment after approval; do not modify current entitlements now. Reconcile overlap, transfers, refunds, cancellation, expiry and moving out, never auto-renew a different funding source.

Existing payment links migration 0042 exposes opted-in pay links to active financial group members; don't reuse that group policy for building communities or temporary shares. Restrict disclosure to authorised parties with an active obligation. Existing join codes (0044) and personal/in-app invites provide a starting pattern, not proof of a ready permission model for events. Include blocked-user controls, expiry, spam limits, opt-in discovery and abuse report tools. An operator only sees site reference, contracted capacity and coarse, authorised aggregate activation; never the roster, identity, social graph, contact details, private group or any individual's payments.

## Why this could work, and why it might fail

Commune benefits when an organiser invites another person who settles successfully and may later organise something. Charging to accept a request destroys the referral loop; free unlimited initiating can undermine the household proposition and enable spam, so test bounded initiation instead. Users who live alone need an independent job to be done; simply replicating free expense tracking is weak differentiation. Sponsor funding solves distribution and payment coordination, but procurement, seasonality, support and existing apps create friction. Use portable identity and resident-led action as the distinction, not a parallel property management app. At 1,000 eligible residents, 30% activation and 5% paid conversion, £1.99 generates only £29.85/month gross: a sensitivity illustration, not forecast. Early sponsorship may fund growth better if it is genuinely renewed.

## Pilot and evidence

Unite already includes bills and operates an app for residents; this is not a replacement proposition. Pick three properties, mixed studios/shared flats, 90 days. Interview residents and operator first; compare matched property/network clusters rather than individual A/B alone (friends influence one another). Test current household-only, bounded basic share vs paid initiation and demonstrated standalone paid/sponsored value. No charging or outreach without approval. Measure invite-to-claim, verified split, settlement completion/time, organic groups per active resident, D30 repeat, users without households, conversion/churn, moderation/support minutes, cost per active resident, gross/net margin, and written sponsor renewal intent. Advance only if residents act without staff chase, sponsor wants to renew, privacy is preserved and actual support/compute costs fit the quote.

Primary evidence: [Unite Group portfolio update](https://www.unitegroup.com/articles/reservations-update), [Unite student accommodation and app](https://www.unitestudents.com/student-accommodation), [Tricount features](https://www.tricount.com/features), [Splitwise Pro](https://kb.splitwise.com/pro/what-is-splitwise-pro), [Commune draft PR #80](https://github.com/EmotiveImpact/Commune/pull/80). No implementation, live prices, outreach, billing or deployment modified.
