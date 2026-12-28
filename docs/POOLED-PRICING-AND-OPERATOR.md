# Commune pricing review for Claudette

This is a proposal on top of `main` at `0db89ec`. It has no dependency on Local, Pantry or Arcade (#77–79). No price, entitlement, signup, invitation, checkout or household permission changes in production. The new server code is a reference policy with no HTTP route. The pricing page is a local review entry only.

## What changes

UK monthly amounts are per subscription. Both current columns below describe the proposal visible on the website and the limits represented in code, not evidence of a charge or an enforced quota. The current maximum is the arithmetic product of the published caps.

| Product | Existing monthly / proposed annual | Current groups × members each | Current maximum | Proposed monthly | Proposed groups | Proposed total active places |
| --- | --- | --- | ---: | --- | --- | --- |
| Standard | £4.99 / £49.99 | 1 × 8 | 8 | £4.99 | 1 | 8 |
| Pro | £9.99 / £99.99 | 3 × 15 | 45 | £9.99 | up to 3 | 30 |
| Collective | £29.99 / £299.99 | 10 × 20 | 200 | £29.99 | up to 5 | 100 |
| Operator | No separate sponsor plan | Landlord examples currently point to Collective | n/a | Contact only | Contract to be defined | Separate sponsored households |

Pro gains the ability to put 30 in one group but loses 15 places at the old maximum. Collective can accommodate 100 in one group but loses five groups and 100 places at the old maximum. The preview makes no annual, tax, discount, trial, renewal or cancellation offer. Keep existing terms and rights intact pending review. The current store model has a seven-day trial once per host. Store-localised amounts remain authoritative for existing purchases.

## Evidence and integration points

- `web/src/green/TogetherMock.tsx` supplies homepage and pricing data. `GreenPages.tsx` also has its own comparison rows, FAQ and Life together property copy. The live pricing page was checked against this source. Update all four surfaces together only after approval.
- `apps/web/src/data/plans.ts` and `apps/native/src/lib/plans.ts` each describe 1/8, 3/15, 10/20. Native explicitly says “each”. Audit web and mobile paywalls, invite copy, plan badges, lapsed views and localisations together. Historical notes in `CLAUDE.md` describe unlimited Agency. They predate Collective and do not describe the current implementation.
- `infra/neon/migrations/0049_store_plans.sql` contains `plan_limits`, `plan_covers`, `record_store_event`, `my_plan` and `commune_plan`. Coverage uses creator, oldest group first, then creation ID. The reporting RPC counts active members in one group and returns `peopleLimit` there. The migration reports coverage and does not enforce a pooled cap. Do not reinterpret that response as a pooled remainder.
- `apps/reminder-worker/src/storeWebhook.ts` and `worker.ts` receive RevenueCat events. Preserve event deduplication, stale event protection, entitlement ranking, trial history, billing retry and grace behaviour. Verify actual store configuration separately. No provider configuration or customer records were accessed.
- The database remains authoritative. Neither the marketing page nor receipt data from a browser can authorise membership, permissions, or a plan change.

## Consumer pool contract

1. A subscription has explicit group allocations and a revision. Count a place for each distinct active `(group, user)` pair. Include active creators, admins and owners. The same person in two allocated groups uses two places. A payer outside a group takes no place there and gains no membership. Joining someone else’s group consumes that group’s capacity. Sponsored homes are outside the consumer pool.
2. Examples for Pro are 30, 25 + 5 or 18 + 8 + 4. Creating a group consumes a group and its first active admin place atomically. Invitations, codes and requests reserve nothing. Check acceptance, approval, reactivation, restoration, import and transfer at commit. A failed join leaves the invitation valid until its original expiry and discloses no other group’s usage. The host sees totals. A member sees only a generic no-room result for their group.
3. Leaving or deactivation releases the place at commit. A closed allocation releases its group and places without deleting history. Reopening requires fresh capacity. Keep a willing active admin before allowing the last leader to leave. Existing balance settlement, read, export and departure rights cannot depend on free capacity.
4. For over-limit or lapsed accounts retain access, members, history and existing operations. Block net growth, offer an explanation and allow voluntary reductions, equivalent transfers and plan changes. No automatic eviction, archive, forced upgrade or charge. A new billing status must not confer new household access. Separately approve the lapsed-access rules before rollout.
5. `packages/core/src/proposals/pooled.ts` evaluates one trusted snapshot. `grow` handles a single addition after actor, invite and group validation. The revision check models stale requests. It is not a lock. `changePlan` only projects impact. No background billing or write path consumes it.

### Transaction and migration gates

- Add versioned plan definitions, private allocation rows, unique active membership constraints and an idempotency record scoped by actor, operation and request ID. Enforce one active payer per group. Keep the v1 reporting contract for older clients. New RPCs expose a subscription summary only to the authorised payer.
- In one validated database function, authorise the actor, lock the allocation and affected subscription rows in stable ID order, then re-read membership, coverage, revision and invitation validity. Replay the previous outcome for the same request and payload. Reject conflicting payloads. Compute both limits, apply membership and invite consumption, advance the revision, store the result and commit together. A stale retry recomputes under lock. Webhooks, downgrades, role changes, transfers and restores must follow the same lock order. A move debits and credits together or changes neither.
- Inventory all entry points including `create_commune`, `accept_my_invite` (0051), legacy link acceptance, `request_to_join`, `decide_join_request` and `commune_private.add_member_by_code` (0044). Use the same check for staff tools and bulk jobs. No direct write grants. Pin function search paths, revoke public execution and test authenticated RLS against disposable databases. Add complete migrations and regenerate schema in a separate reviewed change.
- Shadow-count from creator coverage and actual active memberships. Flag duplicate or orphaned allocations, owner departures, multiple subscriptions and old groups outside ranked coverage for review. Do not silently adopt, delete or bill them. Preserve existing contracts under v1. Require explicit, informed migration or an approved renewal policy after advance notice. Never assume an old receipt authorised lower limits.
- Compare results in dry runs, test old and new clients and obtain approval for plan version mapping, transition communications and support paths. Roll back by disabling v2 decisions and returning to preserved v1 mappings. Retain audit records, data and receipts. Do not roll back ledger or membership writes.

## Collective is opt-in per group

`collectiveAllowed` requires current membership, a participating Collective group and a named grant for the operation on **every** selected group. Paying or being admin alone grants no reporting rights. A member cannot redelegate. Revocation takes effect for queued and downloaded exports too. Recheck each group at query, execution and download, with short-lived links and tenant-specific cache keys. Deny mixed unauthorised requests in full. Underlying row and field policies still apply. Do not expand the set of viewable private records.

- Overview uses explicitly selected summaries. No implicit discovery of other groups.
- Delegation requires a resident admin, scoped actions, a willing active member and an expiry/revoke path. Never delegate more than the grantor holds.
- Template reuse copies empty structure only. Strip people, notes, balances, files, credentials, history and identifiers. Require separate target-group authority.
- Reports and exports are separate capabilities. Limit columns and retention. Audit access without logging report content. Actual tools, grant editor and export jobs remain future work.

## Operator is a separate sponsor

`apps/local-api/src/proposals/operator.ts` is a server-only reference implementation. It has no client import, endpoint, writer or live privilege. Build operator identity separately from household membership. Derive the staff organisation, role, subscription, recipient and active status server-side. Never accept these as body fields. A dual-role person must switch to their independently authorised resident identity to act as a member.

| Actor | Permitted scope | Explicit exclusions |
| --- | --- | --- |
| Active sponsor staff | Their own billing, opaque property references, provisional slots, initial leader invite and revocation, status and active sponsorship count | Household IDs, rosters, leader identity, acceptance reasons, balances, expenses, notes, tasks, messages, interactions, private records, exports or impersonation |
| Invited resident | See verified sponsor name, who pays, what is visible, end terms and how to decline or leave | No household grant before explicit acceptance. Wrong recipient, expired, revoked and replayed tokens fail. |
| Resident leader | Run the household, propose an active successor, revoke the offer, detach funding or arrange a new payer | No access to another household or the sponsor’s billing account |
| Other residents | Existing household rights, visible sponsor disclosure, acceptance of a succession offer addressed to them | No sponsor-only billing permissions and no silent promotion |

Provision an opaque slot, never a household member for the operator. Use verified recipient-bound, single-use invitations with a proposed seven-day expiry. Store only token digests and minimal private delivery data. Show the sponsor and disclosures before acceptance and persist consent version privately. Decline or cancellation returns the slot to unassigned without exposing a reason. On acceptance create or bind the household under resident control. Binding an existing home requires its own authorised resident approval. Never reassign a former tenant’s home to the next occupant.

After activation the sponsor can stop funding but cannot nominate a replacement leader or close the group. The current leader nominates an existing active resident. They must accept before the old leader loses authority. Cancel or expire safely. If the leader becomes unavailable, require a separately verified resident recovery process. Never appoint the sponsor by default. Ending or detaching sponsorship preserves access and data, supports export and allows voluntary transfer to independent funding without automatic billing. Require fresh consent for a new sponsor. Restrict historical sponsor data to required billing records.

The test state models one privately held property lifecycle. Production needs separate sponsor inventory, private invitation binding and household authority tables. Do not expose internal versions, roster changes or leader transitions in sponsor events, ETags or timestamps. Use a strict response projection on every list, lookup, download, support and webhook route. Add tenant and role checks to each function, with RLS and no household joins from staff sessions.

## Verification and handoff

From `web/` use the documented website dependencies. Start one loopback UI server only.

```sh
VITE_COMMUNE_PRICING_PREVIEW=1 npm exec -- vite --config vite.website.config.ts --host 127.0.0.1 --port 3000 --strictPort
```

Open `http://127.0.0.1:3000/pricing-preview.html`. Without the switch it stays off. The canonical `pricing.html` and signup destinations remain unchanged. No preview plan action opens checkout. “Talk to us” opens an in-memory six-step walkthrough with no form endpoint. Use only fictional data and an email at example.com, example.net or example.org. Closing or finishing discards the answers. There is no delivery, persistence, account creation, payment, analytics or consent record.

The interaction follows [Vlume Contact](https://vlumeaudio.com/contact) and its [source](https://github.com/EmotiveImpact/Vlume/blob/master/web-next/src/components/site/contact-form.tsx). Check A–D choices, Enter, Back, Ctrl/Command+Enter for the optional note, Skip, per-field edits, explicit preview consent and Escape. Focus should move to the new question and return to the trigger on dismissal. Test a narrow viewport and reduced motion. The preview deliberately omits the Vlume API, mail delivery and storage.

- Run `npm run build:website` and `npm run check:website` from `web/`. Confirm the proposal is absent from production artifacts. From `apps/web/` run `TZ=UTC corepack pnpm test pooled-pricing` and full CI. The tests use synthetic IDs and an injected clock.
- Inspect 320, 390, 820 and 1440 px. Check exactly four stacked points on each consumer card, all monthly amounts and pool labels, the separate Operator card, disclosure, phone menu and keyboard focus. Change the Pro example from 30 to 18/8/4 and move the slider. The sum must stay 30. Check each Collective disclosure.
- Before enforcement, run two real SQL sessions competing across groups for the last place. Exactly one commits. Replay the winner. Race acceptance with a downgrade, revocation, transfer and expiry. Verify rollback leaves no ghost group, charge, consumed invitation or partial membership.
- Exercise cross-tenant denial through direct RPC, table reads, notifications, search, exports and guessed property references on disposable fixtures. Revoke staff access mid-session. Prove leaders and household data survive termination and that a new occupant cannot see the preceding group.
- Analytics proposal only. Count plan views by tier, aggregate allocation-size bands, capacity denials by cap, migration cohorts and voluntary resolutions. Measure sponsor provisioning and activation in coarse cohorts only. No addresses, resident identities, household IDs, invite tokens, free text, transaction amounts or activity signals. Suppress small cohorts, define consent and retention before enabling collection, and never expose household analytics to sponsors. No events fire from this preview.
