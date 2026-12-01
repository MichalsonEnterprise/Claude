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
| Break / self-exclusion / suspension / gaming hold / restricted region | **Nothing accrues and nothing can be claimed.** Bets that settle in a break or self-exclusion window are recorded with 0 points (`note = 'excluded'`) once the player is back; unclaimed rewards and the tier are kept. |

Claim states (derived by `rewardState()`): `locked` (not yet available — the "Coming up" list) · `available` · `claimed` ·
`expired` (only with a real `expiresAt` that has passed).

## 2. How it is computed (ledger, never a stored truth)

- **`vip_point_entries`** — append-only (UPDATE rejected by trigger): one row per settled bet, unique `(source_kind,
  source_id)`. `VipPointsService.sync(userId)` turns settled DEMO bets that have no entry yet into entries under a per-player
  advisory lock, records first-time levels (`vip_level_ups`, unique `(user, level)`) with their level-up reward
  (`vip_rewards`), creates the weekly / monthly rewards that are due, and refreshes the `user_profiles.vip_*` projection so
  `/me` and the dashboard strip show the same level. It runs on every VIP page read and claim, and every minute for players
  with fresh bets (BullMQ `vip` queue, `JOBS_ENABLED=true`); it is idempotent and skipped while the player cannot accrue.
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
