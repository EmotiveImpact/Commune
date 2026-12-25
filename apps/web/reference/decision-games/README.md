# Who's picking it up? — private design review

The founder previously discussed “who pays?” games as a separate social feature from Commune Arcade and Pantry. The prior product discussion proposed agreeing in advance what an outcome means, making outcomes honest, and keeping an explicit split alternative.

## Recovery evidence and limitation

This is a new proposed version of that idea, **not a recovered implementation**. On 25 December the complete current main tree (2,374 entries, no truncation) and all 68 branch-tip trees were inspected for relevant feature/artifact paths, with targeted code, commit, PR and conversation searches. The reference/house-game prototype is a connection/404 groceries game; Bill Dodgers is a separate arcade adventure. The two older wheel-picker files are general mobile picker UI. Indigo's Decision Game branches a hosted scenario, not this feature. No exact original “who pays?” game source or original game names were located in those sources. If Augustus supplies the original, compare the design and mechanics before any product implementation.

## Review

This is deliberately in apps/web/reference, excluded from the published app and default navigation. No new API, route or production flags are introduced. In the established local Vite dev server, open http://localhost:3000/reference/decision-games/index.html. The review uses Commune's existing Inter and wordmark fonts, approved navy rail, cream canvas, sage actions, and card/button geometry. The copy and illustrations are new.

Three illustrative decision activities:
- Draw a name: uniform random *suggestion* from explicitly opted-in volunteers, without hidden rerolls or fallback random bias. There is no financial stake, prize, loser, wager, charge or payment.
- Table vote: pass-and-play nominations among volunteers, with abstention, and ties or no votes yield no single suggestion.
- Take a turn: transparent fixed example rotation skips anyone not opted in; there is no read/write of actual historical payment records.

A non-game manual choice and a no-change existing split option are always available. Every result requires separate simulated agreement from all four fictional members. A decline blocks the suggestion; editing the method or switching to the manual choice clears previous consent. The demonstration is local-only and no financial records change. The example reflects an already agreed £48 shared dinner (£12 each). The suggested person could offer to pay **upfront** only; it does not reallocate the four shares. Nobody authorizes payment through this UI. Real participation would require an authenticated individual consent flow, immutable versioned terms, explicit cancellation, accessibility/user research, legal/risk review (no gambling mechanics), and independent financial/security review.

## Test scope

The standalone reference has no account, database, network, storage, payment, backend, or third-party provider calls. Browser QA in Chromium exercised 320, 390, 760, 1024 and 1440 CSS pixel width, no overflow, exact font assets, opt-in/out, draw eligibility, decline, manual fallback, independent demo acceptance, reset, no new agreement, vote tie/abstention, unique vote, rotation skip, network request exclusion and no JavaScript exceptions. Local screenshots and a standalone preview with embedded original fonts were generated outside the repository.

apps/web/tests/decision-games-reference.test.ts adds seven source-level JSDOM regression checks; all seven passed using isolated Vitest 5.0.2 and JSDOM 30.1.1. Full hosted CI remains separate. The existing published-file allowlist remains unchanged. No merge, deployment or test with live accounts took place.
