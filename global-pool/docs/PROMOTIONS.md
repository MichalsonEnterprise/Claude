# GLOBAL POOL — Promotions (PROMO-01…05)

> **DEMO credits only — no cash value.** Every promotion (daily reward, missions, rakeback, cashback, weekly tournament,
> welcome offer) is paid in DEMO credits: a play balance that is never bought, withdrawn or converted and never touches the
> USDT ledger, wallet balances, pool or fee ledgers. `REAL_MONEY_ENABLED=false` stays false. **The numbers are DEMO
> placeholders** taken from the Figma frames (`@gp/shared/promotions`); the economics (percentages, wagering multiples,
> prize amounts) are the owner's decision. Rates are published, fixed and identical for every player.

Code: `packages/shared/src/promotions/**` (`@gp/shared/promotions`: published terms, pure calculations, request schemas, API
view types) · `apps/api/src/modules/promotions/**` · `apps/api/prisma/migrations/20261201100000_promotions` ·
`apps/api/prisma/seed-promotions.ts` · `apps/web/src/components/promotions/**` · `apps/web/src/lib/api/promotions.ts` ·
routes `/promotions`, `/promotions/{daily,rakeback,tournament,welcome,terms}`.

## 1. How a promotion pays

One path only: `PromoPayoutService.pay()` inserts a `promo_claims` row (append-only, **unique natural `claim_key`** per
period / window) and books a DEMO credit grant with `CreditsService.grantCredits(tx, userId, amount, reason, idempotencyKey)`
(additive method on the games credits service): a `demo_credit_entries` row of kind `grant` (unique `grant_key`) plus a
hash-chained `audit_logs` row `user.promotions.credits_granted`, in the caller's DB transaction. A `grant` is never counted
as a payout of play (loss limits / session stats ignore it). Claims also take a per-player advisory lock, and every claim
route is idempotent (`idempotencyKey` in the body; replay → same response + `"replayed": true`).

Server-side enforcement on **every** claim: route policy `GAMING_POLICY` (onboarded, permitted region incl. the declared
country, not on a break / self-excluded, no `gaming_blocked` / `account_suspended`) **and** `assertNotSelfExcluded` again
inside the claim transaction. Reading the pages stays open; each view carries `eligibility { canClaim, blocked }` so the UI
explains a locked state (`cooling_off`, `self_excluded`, `region`, `suspended`, `gaming_blocked`, `onboarding`).

## 2. Published terms (DEMO placeholders — `@gp/shared/promotions`)

| Promotion | Rule |
| --- | --- |
| Daily reward | One claim per **UTC day**, streak day 1…7 = 0.50 · 0.75 · 1.00 · 1.50 · 2.00 · 3.00 · 5.00 (13.75 per cycle), a missed day restarts at day 1, day 8 starts a new cycle. Resets 00:00 UTC (the server's time, shown with a countdown from the server clock). No wagering, no expiry. |
| Missions (weekly, Mon 00:00 – Sun 23:59 UTC) | Play 20 hands of Twenty-One → 1.00 · Play 50 rounds of Orbit Rush → 2.00 · Wager 100.00 on Pool Dice → 1.50. Progress is **computed from the real settled bets** (never stored); one claim per mission per week. |
| Rakeback | 5 % of the **published house edge** of each game on the player's own settled DEMO wagers since the last claim (`Σ wagered × edge % × 5 %`, rounded down to 0.01). Claim any time, no expiry. |
| Weekly cashback | 10 % of the net DEMO losses of a UTC week (Mon–Sun), claimable from Monday 10:00 UTC after it, never expires, nothing for a winning week. |
| Weekly tournament | Orbit Rush Sprint, Mon 00:00 – Sun 23:59:59 UTC, 1 point per 1.00 wagered on Orbit Rush (settled rounds, rounded down; ties → whoever reached the score first), pool 2,500.00 (1st 1,000 · 2nd 500 · 3rd 250 · 4th–10th 75 · 11th–20th 22.50). |
| Welcome offer | Opt-in (explicit, **never pre-ticked**, terms version `2026-12-01.1` stored with the consent text): 50.00 DEMO bonus credits as a **locked bonus balance shown apart from the play balance**, 30× wagering (1,500.00) counted from real settled bets placed while active (Originals 100 %, table games 10 %, Global Pool 0 %), 14 days (until 23:59:59 UTC of that day), **max bet 5.00 while active — enforced before a bet is placed** (`400 BONUS_MAX_BET` in `GamesPolicyService`). Completing the wagering releases the bonus (only) to the play balance; forfeiting or expiry removes only the bonus. One welcome offer per player. |

## 3. API (all under `/promotions`, see also API.md)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/summary` | player | PROMO-01 hub: ready-to-claim total + items, daily, missions, rakeback, cashback, tournament rank, welcome status, preferences |
| GET | `/claims` | player | The player's promotion payouts (newest first) |
| GET · POST | `/daily` · `/daily/claim` | player · claim | PROMO-02: streak calendar, missions, recent payouts · claim today (once per UTC day) |
| POST | `/missions/claim` | claim | `{ missionKey }` — a completed mission of this week, once |
| GET · POST | `/rakeback` · `/rakeback/claim` | player · claim | PROMO-03: claimable rakeback with the per-game calculation, 4 weeks of cashback · claim everything accrued since the last claim |
| POST | `/cashback/claim` | claim | `{ week }` — a finished week (Monday), from Monday 10:00 UTC |
| GET | `/tournament[?week=YYYY-MM-DD]` | **public** | PROMO-04: window, prize tiers, top 20 — handles only for players who opted in |
| GET | `/tournament/me` | player | own rank / points / prize now / next tier / held prizes |
| POST | `/tournament/claim` | claim | credits prizes that were held while a break / self-exclusion was active |
| GET · PUT | `/preferences` | player | public leaderboard display (**off by default**, audited) |
| GET | `/welcome` | player | PROMO-05: terms, status, bonus balance, wagering progress, activity, timeline |
| POST | `/welcome/opt-in` | claim | `{ accepted: true, termsVersion, idempotencyKey }` |
| POST | `/welcome/forfeit` | player | `{ confirmed: true }` — removes only the bonus |

**There is no endpoint — admin or otherwise — that edits a ranking, a tournament result, a prize, a balance or a claim.**
(e2e asserts such paths are 401/404; the DB rejects UPDATE on `promo_claims`, any change of rank / points / prize / window
of a result or tournament, and any DELETE of a result.)

## 4. Tournament settlement

`TournamentService.settleDue()` (BullMQ queue `promotions`, every minute when `JOBS_ENABLED=true`; callable any time) settles
every ended window ≥ 1 minute after its end: one transaction — compare-and-set `scheduled → settled`, freeze the ranking from
the settled Orbit Rush bets into `promo_tournament_results`, credit each prize through `pay()` (claim key
`tournament:<id>:<user>`). A second run is a no-op. A player on a break / self-excluded at that moment is **not paid
automatically**: the prize is held (`paid_at` null) and credited by `POST /tournament/claim` once the break is over.

## 5. Data model (additive migration `20261201100000_promotions`)

`promo_claims`, `promo_bonus_grants`, `promo_preferences`, `promo_tournaments`, `promo_tournament_results`;
`demo_credit_entries.grant_key` (unique) and the enum value `DemoCreditEntryKind.grant`. DEMO seed:
`prisma/seed-promotions.ts` (idempotent, appended to the Docker seed chain) writes the current tournament window and the 19
fictional DEMO personas' Orbit Rush bets in a separate, inactive, **verifiable** hash chain.

## 6. Tests

`packages/shared/test/promotions.test.ts` (terms, streak, progress, rakeback, cashback, wagering, ranking, schemas) ·
`apps/api/src/modules/promotions/promotions-common.spec.ts` · `apps/api/test/promotions.e2e-spec.ts` (idempotent grant,
audit, daily UTC-day rules + parallel claims, break / region / hold refusals, missions from real engine bets, rakeback,
cashback weeks, tournament ranking + settlement once + immutability + held prize, welcome consent / max bet / wagering /
release / forfeit / expiry, USDT footprint unchanged) · `apps/web/test/promotions.test.tsx` (every rendered state) ·
`apps/web/e2e/promotions.spec.ts` (happy path, blocked path, error state, 390 px).

## 7. Deviations from the Figma frames and decisions for the owner

1. **USDT → DEMO credits** everywhere (owner instruction). Daily / mission / rakeback / cashback / tournament rewards are
   credited straight to the DEMO play balance with **no wagering and no expiry** (the frames say "bonus funds, 1× wagering,
   expires in 7 days / real balance"); DEMO credits cannot be withdrawn, so those terms were meaningless. Owner: decide
   whether DEMO daily rewards should carry wagering / expiry.
2. **Welcome offer** has no deposit in a DEMO build: it is a fixed 50.00 bonus (the Active frame's value) the player opts in
   to, instead of "100 % up to 500 USDT on the first deposit". Wagering is counted from bets placed while the bonus is
   active; the bonus is locked (not spendable) and released on completion.
3. **Third mission** is "Wager 100.00 DEMO credits on Pool Dice" (frame: GP Studios slots, not playable yet).
4. **VIP** tile / numbers of the hub frame are not shown (no VIP data yet): the VIP card links to `/vip` without figures.
   The "Promotion preferences" card has the public-leaderboard toggle and a link to notification settings (opt-in).
5. **Cashback** is claimed (from Monday 10:00 UTC, no expiry) instead of auto-credited.
6. **Break / self-exclusion:** claims are paused, nothing accrues, a completed bonus is released after the break and a
   tournament prize earned before it is held until then; the welcome bonus **expiry keeps running** during a break (the frame
   says "bonuses pause" — pausing the clock is an owner decision).
7. **Max bet while a bonus is active** applies to the stake that starts a bet / round (Twenty-One double / split add stake
   inside the round).
8. The hub's "Ready to claim" opens Rewards (it does not claim everything at once); there is no "claim all".
9. Leaderboard identity: players show by handle only if they opted in; others appear as "Private player" with their rank,
   points and prize (rank order stays intact).
10. Home page promo cards now link to the new routes and show DEMO-credit wording (the rakeback card no longer says "Not live
    in this build yet").
