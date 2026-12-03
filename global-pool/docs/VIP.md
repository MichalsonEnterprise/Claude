# GLOBAL POOL — VIP Club (PUB-10 · USR-V1…V4)

> **DEMO credits only — no cash value.** Status points come from the player's own settled DEMO game bets, every reward is a
> DEMO credit grant: a play balance that is never bought, withdrawn or converted and never touches the USDT ledger, wallet
> balances, pool or fee ledgers. `REAL_MONEY_ENABLED=false` stays false. **The numbers are DEMO placeholders** (levels,
> thresholds and level-up rewards from the Figma frames / `demo-data.md`; the weekly / monthly reward rates were chosen for
> this build): the economics are the owner's decision. The tier table is public and identical for everyone at a level — no
> per-user rate, no invite-only or hidden tier, no personalised odds, no admin override. VIP status never changes odds,
> outcomes, limits or security checks.

Code: `packages/shared/src/vip/**` (`@gp/shared/vip`: published terms, pure calculations, request schemas, API view types) ·
`apps/api/src/modules/vip/**` · `apps/api/prisma/migrations/20261201110000_vip` · `apps/api/prisma/seed-vip.ts` ·
`apps/web/src/components/vip/**` · `apps/web/src/lib/api/vip.ts` · routes `/vip` (public) and `/account/vip`,
`/account/vip/{points,rewards,benefits}` (members).

## 1. The model

| Rule | Value (`@gp/shared/vip`) |
| --- | --- |
| Status points | **1 point per 1.00 DEMO credit wagered on a settled bet**, rounded down per bet, the same rate for everyone. Sources: `game_results` (instant / stateful games) and `crash_bets` (Orbit Rush), currency `DEMO`, once the bet has settled. Global Pool entries are paid from the USDT balance, so they earn **no** points in this build. |
| Status total | **Rolling 365 days** (`earned_at > now − 365 d`). Older points roll off day by day; the points page shows the roll-off schedule and how long the tier holds with no further play. |
| Levels | 29 levels in 5 tiers: Bronze 1–5 (0 pts) · Silver 6–11 (2,500) · Gold 12–17 (8,000; 2,000 per level) · Platinum 18–23 (20,000) · Diamond 24–29 (50,000). Level = the highest level whose threshold ≤ status points. |
| Level-up reward | One-off, **the first time** a level is reached (unique `(user, level)`; dropping a level when points roll off and climbing back pays nothing again). Bronze 0.50–1.50 · Silver 1.00–1.80 · Gold 2.00–15.00 · Platinum 25.00–60.00 · Diamond 100.00–500.00 DEMO credits; level 1 has none. |
| Weekly reward | Silver and up. The Mon 00:00 – Sun 23:59:59 UTC week is calculated **Monday 10:00 UTC after it**: `week points × rate ÷ 1,000`, rounded down to 0.01, with the **tier at the end of the week** (rolling total). Rates per 1,000 points: Silver 2.00 · Gold 4.00 · Platinum 6.00 · Diamond 8.00. |
| Monthly reward | Platinum and Diamond. The UTC month is calculated on the **1st at 10:00 UTC**: 2.00 / 4.00 per 1,000 points of the month. |
| Claiming | Optional, idempotent, no wagering. By the published terms a calculated reward **never expires** (`VIP_REWARDS.claimWindowDays = null`; the claim states and the server support a real expiry — `expiresAt` — if the owner sets one). |
| Break / self-exclusion | **Nothing accrues and nothing can be claimed** while it lasts. Bets that settled inside a recorded break / self-exclusion window are written with 0 points (`note = 'excluded'`) once the player is back (§8). **Unclaimed rewards are kept. The tier and level are NOT frozen:** status points are a rolling 365-day total, so older points still roll off during a break or a long self-exclusion and the tier can drop once they do (the roll-off schedule on the points page shows when). The web copy (`blockedCopy`, VIP_FAQ #5) says exactly this — verify2 truth#4. |
| Suspension / gaming hold | **The point sync is paused and nothing can be claimed** while it lasts. Bets that *settled* during it are **not zeroed**: only `rg_self_exclusions` windows zero a bet (§8), so such a bet earns its **full points at the first sync after the restriction is lifted**. In practice that is a round opened before the restriction (new bets cannot be placed in these states). Unclaimed rewards are kept. **Owner question (VIP-1, open):** should bets settled during a suspension / gaming hold be zeroed like self-exclusion windows? (Two ways: use the `user_restrictions` applied / lifted times as windows, or keep the current behaviour.) Until you decide, this page and §8 describe what the code does. |
| Restricted region | Claims are refused (`451 GEO_RESTRICTED`). The sync does not check the region (a player in a restricted region cannot place new bets, so nothing new settles). |

Claim states (derived by `rewardState()`): `locked` (not yet available — the "Coming up" list) · `available` · `claimed` ·
`expired` (only with a real `expiresAt` that has passed).

## 2. How it is computed (ledger, never a stored truth)

- **`vip_point_entries`** — append-only (UPDATE rejected by trigger): one row per settled bet, unique `(source_kind,
  source_id)`. `VipPointsService.sync(userId)` turns settled DEMO bets that have no entry yet into entries under a per-player
  advisory lock, records first-time levels (`vip_level_ups`, unique `(user, level)`) with their level-up reward
  (`vip_rewards`), creates the weekly / monthly rewards that are due, and refreshes the `user_profiles.vip_*` projection so
  `/me` and the dashboard strip show the same level. It runs on the VIP page reads (`/vip/me`, `/vip/points`, `/vip/rewards`) and
  every minute for players with fresh bets (BullMQ `vip` queue, `JOBS_ENABLED=true`) — **not** on a claim, which only pays a
  reward row that already exists; it is idempotent and skipped while the player cannot accrue.
- **A backlog is drained in batches** (`VipPointsService.batchSize` = `VIP_SYNC_BATCH` = 5,000 bets per sync, oldest first). The
  weekly / monthly rewards are created **only by a sync that drained the backlog** (batch not full): a reward row is unique per
  period and never recalculated, so creating it from a partial batch would under-pay the period it ends in for good (verify3
  money#1). With more than 5,000 unsynced settled bets the next reads / job runs continue where the last one stopped and the
  reward appears after the last batch (an exact multiple of 5,000 needs one more, empty, read).
- **`vip_rewards`** — insert-only, unique `(user, kind, period_key)` (`level:14` · `2026-11-16` · `2026-11`). Weekly / monthly
  rows come from `materializePeriodRewards()`, a pure function of the point ledger and the published rates.
- **`vip_reward_claims`** — insert-only, unique per reward and per `(user, idempotency_key)`. A claim books one
  `CreditsService.grantCredits()` grant (`grant_key = vip:<rewardId>`, audited `user.promotions.credits_granted` with
  `reason = vip_level_up | vip_weekly | vip_monthly`, `cashValue: false`) in the same DB transaction; claims take a per-player
  advisory lock, re-check self-exclusion inside the transaction and run under `GAMING_POLICY`.
- **No admin path.** There is no route that edits points, a level, a reward, a claim or a balance (e2e asserts such paths are
  401/404 and the DB rejects UPDATE on every VIP table).

## 3. API (all under `/vip`, see also API.md)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/programme` | **public** | The published tier table: tiers, 29 levels, points rule, reward terms, "same for every tier" |
| GET | `/me` | player | USR-V1: tier, level, status points, progress, levels reached (with reward states), newest weekly reward, weekly estimate, roll-off, `eligibility`, `accruing` |
| GET | `/points?filter=&page=&pageSize=` | player | USR-V2: KPIs, 8 weekly bars, roll-off, history (bets + level-ups, running status total; filters `all|originals|table|vip`) |
| GET | `/rewards?limit=` | player | USR-V3: claimable rewards, coming up (locked), claimed / expired history |
| POST | `/rewards/:id/claim` | claim | `{ idempotencyKey }` — one reward, once |
| POST | `/rewards/claim-all` | claim | `{ idempotencyKey }` — every reward claimable now, in one transaction |

Errors: `409 CONFLICT` with `details.reason` `ALREADY_CLAIMED` · `NOT_CLAIMABLE_YET` · `EXPIRED` · `NOTHING_TO_CLAIM`;
`404 NOT_FOUND`; `403 SELF_EXCLUDED` / `ONBOARDING_REQUIRED`; `451 GEO_RESTRICTED`; `409 IDEMPOTENCY_CONFLICT`.

## 4. Web

| Route | Screen |
| --- | --- |
| `/vip` | **PUB-10** public programme (guests and members): hero + example tier (own tier and progress for a member), facts, five tier cards, points ladder, weekly-reward worked example (from the published rate), four steps + example week, comparison table with "Same for every tier", all 29 levels, level-up promo + responsible-play card, FAQ, published terms (version-stamped) |
| `/account/vip` | **USR-V1** level & progress: status hero + tier track, this week's reward (claim) or the estimate, the ladder around the current level, tier benefits, how points are earned, play-within-your-limits |
| `/account/vip/points` | **USR-V2** KPIs, points history (filters, pagination, CSV export of up to 2,000 rows), points by week, roll-off, what does not earn points |
| `/account/vip/rewards` | **USR-V3** ready to claim (claim / claim all), coming up, reward history, terms strip |
| `/account/vip/benefits` | **USR-V4** tier carousel, comparison table, what the next tier adds, what VIP never changes |

Navigation: the sidebar's "VIP Club" item (`/vip`) is also active on `/account/vip/*` (`NavItem.match`), and the dashboard's
VIP tab opens `/account/vip`. Every state is covered: skeleton, empty, error with Try again, guest sign-in gate, break /
region / hold notice with disabled claim buttons, claim errors ("it may have been applied — repeating is safe"). Mobile:
sub-nav pills, stacked ladder / lists instead of tables, one tier at a time in the comparison.

## 5. Seed

`prisma/seed-vip.ts` (idempotent, appended to the Docker seed chain): @nova.k gets a 12,840-point history (the frames' weekly
totals shifted to the seed time) as `demo_seed` point entries — Gold III, level 14 — plus the level records and rewards it
crosses; older rewards are marked claimed with `grant_key = null` (history of the persona, **nothing credited**), the newest
weekly reward and the level-up of the current level stay claimable. Seeded rows are labelled "Demo history" in the UI. Real
players are never added: their points come only from their own settled bets.

## 6. Tests

`packages/shared/test/vip.test.ts` (terms, points, levels, crossings, periods, rewards, claim states, roll-off, schemas) ·
`apps/api/src/modules/vip/vip-common.spec.ts` · `apps/api/test/vip.e2e-spec.ts` (public table, accrual from engine bets
exactly once, same rate for everyone, rolling window, levels rewarded once, idempotent / parallel claims, claim-all, weekly
and monthly rewards at the published time, break / hold / onboarding, append-only rows, no admin path, USDT footprint
unchanged) · `apps/web/test/vip.test.tsx` (every rendered state) · `apps/web/e2e/vip.spec.ts` (happy path, blocked path,
guest, error state, 390 px).

## 7. Deviations from the Figma frames and decisions for the owner

1. **USDT → DEMO credits** everywhere. Rewards are credited to the DEMO play balance — there is no "Owed" balance, no
   "Paid to Available" and nothing is withdrawable. Owner: decide whether DEMO VIP rewards should carry wagering / expiry.
2. **Points rule**: 1 point per 1.00 **DEMO credit wagered** (frames: 1 per 1.00 USDT entered in Global Pool or staked).
   Global Pool entries do not earn points (they are USDT-ledger entries). Owner: decide whether they should.
3. **Weekly / monthly reward rates** are per 1,000 points (Silver 2.00 … Diamond 8.00; monthly 2.00 / 4.00). The frames' 115.20
   weekly reward cannot come from a published rate on 1,326 points, so the public worked example uses the published Gold rate
   (1,326 pts → 5.30). The economics are placeholders.
4. **No auto-settle**: a calculated reward waits to be claimed and never expires (frames: it settles by itself a week later).
   Nothing is credited while a break / self-exclusion is active, so an automatic credit would have broken that rule.
5. **Support queue / dedicated VIP host / invitational tournaments** (benefit rows of the frames) are **not shown**: none
   exists in this build and an invitational event is an invite-only perk. Likewise "talk to a VIP host" became a plain
   "contact support" card and the "leave VIP Club in Settings" claim was dropped (there is no such setting).
6. **Rakeback and cashback** (shown as claimable lines on the V3 frame) are claimed in Promotions; the Rewards page links
   there instead of duplicating the claim.
7. **"Daily limit used 351.75 / 500.00 USDT"** (V1 RG card) shows how many limits the player has set instead of a USDT usage
   bar; the limits and break tools are one click away.
8. **Month KPI** has no "+18.6 % vs October" delta (a month-to-date vs full-month comparison would mislead).
9. The Figma tier cards' "Weekly reward 0.1–1.0 %" / "Higher withdrawal limits" benefit copy is not used: the cards list the
   published rates and "same limits at every tier".
10. Homepage section H9 (`components/home/programs.tsx`, not part of this slice) still says "Weekly reward up to 0.5 % of
    entries… paid weekly in USDT" and shows mock tier data — it should be aligned with this programme.
11. **Open (VIP-1)** — bets that settle during a *suspension* or *gaming hold* keep their full points once the restriction is lifted
    (§1, §8); only self-exclusion windows zero a bet. Owner: zero them too, or keep it as is?

## 8. Exactly which states stop points, zero points or block claims (additive; documents the code, invents nothing)

| State | Points accrue (sync) | Settled play of that period | Claims |
| --- | --- | --- | --- |
| Break (cooling-off) / self-exclusion (incl. a long exclusion that still awaits its reopening) | **No** — the sync is skipped (`accruing: false`) | Bets whose `settled_at` lies inside a recorded `rg_self_exclusions` window are written **once the player is back with `points = 0`, `note = 'excluded'`** (they never earn points later) | Refused (`403 SELF_EXCLUDED`) |
| Suspension (`account_suspended`) or gaming hold (`gaming_blocked`) | **No** — the sync is skipped (`VipEligibilityService.canAccrue`) | **Not zeroed**: only `rg_self_exclusions` windows mark a bet `excluded`. New bets cannot be placed in these states (games policy), so this only concerns a round that was opened before the restriction and settles during it; after the restriction is lifted the next sync records it with its full points | Refused by the route policy (`GAMING_POLICY`) |
| Restricted region (request location or declared country) | Not checked by the sync (a player in a restricted region cannot place new bets, so nothing new settles) | n/a | Refused (`451 GEO_RESTRICTED`) |
| Onboarding not finished | n/a (no VIP data readable) | n/a | `403 ONBOARDING_REQUIRED` |

Unclaimed rewards are kept in every state (the tier is not: it follows the rolling 365-day window, see §1); the weekly / monthly *calculation* (creating the reward row) is a pure function of the point ledger and is not paused.

**`credited` (VipRewardView).** A reward row says whether a DEMO credit grant was actually booked: `credited = claim exists AND claim.grant_key is not null` — derived from the
claim / grant, never from `source`. A seeded persona reward that is left claimable and then really claimed by the tester has `source: 'demo_seed'` **and** `credited: true`;
seeded history rows that were marked claimed without a grant stay `credited: false`. Labels such as "demo history, nothing credited" must follow `credited`, not `source`.

**VIP rewards are DEMO credits only.** The seeded wallet's former "VIP Gold weekly reward 115.20 USDT" Owed line (a Figma artefact) is now an honestly labelled "Owed opening balance
(DEMO seed, test USDT)" of the same amount, so the Owed bucket (415.20) and the 12,480.50 total still reconcile; nothing in the VIP module ever writes the USDT ledger.

## 9. Copy rules of the web pages (verify2 fx4 — what the pages may and may not say)

- **"Nothing credited" follows `credited`, never `source`.** The reward history labels a row "demo history, nothing credited" and "Paid to: Nothing credited" only when `VipRewardView.credited === false`
  (no grant booked). A seeded persona reward that the tester really claims is `source: 'demo_seed'` **and** `credited: true`: it reads "Play balance" and carries no such label.
- **Claim window wording is derived.** Every "never expires / nothing expires / no expiry" sentence comes from `rewardExpiry()` (`components/vip/format.ts`, input `VIP_REWARDS.claimWindowDays`); setting a window
  rewrites the hero, the FAQ (`VIP_FAQ` #4), the weekly card and the notes at once. Nothing types it by hand.
- **Level counts are derived.** "Level n of 29" is `levelOf(n)` (`VIP_LEVEL_COUNT`); level 1 (Bronze I) pays **no** level-up reward, so pages say "a reward for every level you reach after the first" and count
  rewarded levels with `REWARDED_LEVELS` (28), never "a reward at every one of 29 levels".
- **Points KPI.** "To Platinum 7,160 pts" is captioned "40% of the way from Gold to Platinum (20,000 pts)" — progress from the current tier's threshold to the next one, not 40% of 20,000.
- **Pause notices have no dead end.** Suspended / gaming-hold notices link to the account status page (`/restricted`, where the case reference is) and say that nobody answers support messages in this DEMO build; the
  programme FAQ box points at the FAQ and the published terms.
- **Accessibility.** The tier carousel is a labelled, focusable `role="region"` (keyboard scrolling); its arrows jump instead of gliding when the visitor asked for reduced motion (`prefersReducedMotion()`); the
  rewards-ready count is visually hidden text, not an `aria-label` on a role-less span.
- **No operator process without a mechanism (verify3 truth#12).** The public terms and the benefits page do not promise "30 days' notice" for benefit changes (there is no notice mechanism in the build): they say *"Terms are versioned; the version in force is printed with the terms"* (`VIP_TERMS_VERSION`, shown on `/vip` and on the benefits page).
- **Member pages before onboarding (verify3 runner#0).** `/vip` is open to a member who has not finished onboarding; their level query stays off, so the hero says *"Finish setting up your account to see your own level, points and rewards — …"* with a "Finish setup" CTA instead of "Loading your level…". `/account/vip/*` show the same prompt (they normally redirect to `/onboarding`).

