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

**Lock order (the invariant of every payout).** `player advisory lock (hashtext('promotions:<user>')) → promo rows → demo_credit_accounts row
(FOR UPDATE) → audit-chain lock (taken last, inside grantCredits)`. No path takes the audit-chain lock before a per-player lock: the weekly
settlement therefore freezes the ranking in one short transaction without any per-player lock and pays each prize in its own transaction
(§4) — the earlier single transaction deadlocked (Postgres 40P01) with a top-20 winner's claim. `test/grant-lock-order.e2e-spec.ts` proves it
for the daily claim, the VIP claim and sync, the welcome release and the prize payment; `test/promotions-settlement.e2e-spec.ts` replays the old
deadlock by hand and with real claim requests.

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
| Weekly cashback | 10 % of the net DEMO losses of a UTC week (Mon–Sun), claimable from Monday 10:00 UTC after it, **never expires**, nothing for a winning week. Because it never expires, the read model lists and totals **every** unclaimed week with a loss: the 4-week history table plus an "older weeks" list (`cashback.older`, 12 per page, `GET /promotions/cashback/older`); the hub's "Ready to claim" uses the same total. |
| Weekly tournament | Orbit Rush Sprint, Mon 00:00 – Sun 23:59:59 UTC, 1 point per 1.00 wagered on Orbit Rush (settled rounds, rounded down; published tie-break below), pool 2,500.00 (1st 1,000 · 2nd 500 · 3rd 250 · 4th–10th 75 · 11th–20th 22.50). **Tie-break (published in `TOURNAMENT.tieBreak`, implemented by `rankStandings`, one order for the code and the terms):** more points · equal points → the player whose **last** counted round ended earlier (they reached the score first) · still equal → whose **first** counted round ended earlier · still equal → the **older account** · still equal → the lower account id (a fixed, arbitrary order that is practically never reached). **Tied prizes are not split**: each rank is paid by its own place. Players are *named* only through the community opt-in (§8). |
| Welcome offer | Opt-in (explicit, **never pre-ticked**, terms version `2026-12-02.1` stored with the consent text): 50.00 DEMO bonus credits as a **locked bonus balance shown apart from the play balance**, 30× wagering (1,500.00) counted from real settled bets placed while active (Originals 100 %, table games 10 %, Global Pool 0 %), 14 days (until 23:59:59 UTC of that day), **maximum OPENING bet 5.00 while active — enforced before a bet is placed** (`400 BONUS_MAX_BET` in `GamesPolicyService`). **Extra-stake rule:** a stake added inside a round that is already open (a Twenty-One double or split) is **not capped** by the bonus; it counts toward wagering like any other stake and is limited only by the player's balance and own limits — the stored consent text and `terms.maxBetRule` say so. Completing the wagering releases the bonus (only) to the play balance (by the promotions job, never by reading the page); forfeiting or expiry removes only the bonus. One welcome offer per player. |

## 3. API (all under `/promotions`, see also API.md)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/summary` | player | PROMO-01 hub: ready-to-claim total + items, daily, missions, rakeback, cashback, tournament rank, welcome status, preferences |
| GET | `/claims` | player | The player's promotion payouts (newest first) |
| GET · POST | `/daily` · `/daily/claim` | player · claim | PROMO-02: streak calendar, missions, recent payouts · claim today (once per UTC day) |
| POST | `/missions/claim` | claim | `{ missionKey }` — a completed mission of this week, once |
| GET · POST | `/rakeback` · `/rakeback/claim` | player · claim | PROMO-03: claimable rakeback with the per-game calculation, 4 weeks of cashback · claim everything accrued since the last claim |
| GET | `/cashback/older[?before=YYYY-MM-DD&limit=]` | player | claimable cashback weeks older than the 4-week table, newest first, bounded pages (default 12, max 26); `nextBefore` continues the list |
| POST | `/cashback/claim` | claim | `{ week }` — a finished week (Monday), from Monday 10:00 UTC; never expires. `week` must be a real Monday inside `2025-01-06 … 2099-12-28` and not later than the current week, else `400` (never a 500: '9999-12-27' used to overflow the week arithmetic — verify3 money#4). The same window applies to `GET /cashback/older?before=` |
| GET | `/tournament[?week=YYYY-MM-DD]` | **public** | PROMO-04: window, prize tiers, published tie-break, top 20 — named only through the community opt-in (`player`), `isDemo` marks seeded personas |
| GET | `/tournament/me` | player | own rank / points / prize now / next tier / held prizes |
| POST | `/tournament/claim` | claim | credits prizes that were **held** (break, self-exclusion, suspension, gaming hold, restricted region) once the player can receive them |
| GET · PUT | `/preferences` | player | mirror / alias of the one public-boards setting (**off by default**, §8) |
| GET | `/welcome` | player | PROMO-05: terms, status, bonus balance, wagering progress, activity, timeline — **side-effect free** |
| POST | `/welcome/opt-in` | claim | `{ accepted: true, termsVersion, idempotencyKey }` |
| POST | `/welcome/forfeit` | player | `{ confirmed: true, idempotencyKey }` — removes only the bonus. The key is REQUIRED (`400 VALIDATION_FAILED`, `idempotencyKey: expected string`, without it); a replay of the same key answers the first result with `"replayed": true`. Answer `{ status: 'forfeited', forfeited: '50.00', … }` (verify5 web#12) |

**There is no endpoint — admin or otherwise — that edits a ranking, a tournament result, a prize, a balance or a claim.**
(e2e asserts such paths are 401/404; the DB rejects UPDATE on `promo_claims`, any change of rank / points / prize / window
of a result or tournament, and any DELETE of a result.)

## 4. Tournament settlement (two steps, one lock order)

`TournamentService.settleDue()` (BullMQ queue `promotions`, every minute when `JOBS_ENABLED=true`; callable any time):

1. **Missed weeks.** `ensureMissedWindows()` creates the window of the current week **and of every missed week** after the latest earlier window that has settled
   Orbit Rush bets (look-back bounded to 104 weeks; none before the first window ever created) — a worker that was down for weeks, with nobody opening the tournament
   page, still settles each of them.
2. **Freeze** (`settle` → `freeze`, one SHORT transaction, no per-player lock): compare-and-set `scheduled → settled` (≥ 1 minute after the end), the whole ranking is
   written to `promo_tournament_results` with bulk `createMany` (immutable rows), then ONE audit row `promotions.tournament.settled` is written — last, so the global
   audit-chain lock is held for a single statement. 4,000 synthetic participants settle in about a second (`promotions-settlement.e2e-spec.ts` measures it and the
   latency of an audited bystander request meanwhile).
3. **Distribute** (`distribute`, one short transaction **per prize**, same lock order as a claim, idempotent by claim key `tournament:<id>:<user>` and grant key):
   player lock → re-read the result (a paid prize is skipped) → `PromoEligibilityService.forUserId` → `PromoPayoutService.pay`. A prize for a player who cannot receive it
   right now — **break, self-exclusion, suspension, gaming hold or restricted declared country** — is **HELD** (`paid_at` null) and credited by `POST /tournament/claim`
   once the player is eligible again; nothing is lost and nothing is paid automatically later. When every prize is credited or deliberately held the tournament is marked
   (`payouts_completed_at`, audit `promotions.tournament.prizes_distributed` with the paid / held counts). A crash or a transient error between the steps leaves the
   marker empty and the next job run finishes the distribution (two workers at once pay each prize once).

**Failures are isolated (verify3 money#7).** `settleDue()` wraps the freeze and the distribution of **each** tournament in its own try / catch: a window whose freeze or
`markDistributed` throws is logged, listed in the result's `failed`, retried by the next run, and the other due windows are still settled. The job (`PromotionsProcessor`) runs
the welcome-bonus release / expiry `sweepAll` in a `finally`, so a failing settlement never skips it (and still fails the job). `test/promotions-job-isolation.e2e-spec.ts`
injects the failures. **`payouts_completed_at` is set once in the database** (`gp_promo_tournament_guard`, migration `20261202110000_payouts_completed_set_once`): NULL → a timestamp
is allowed once, for a settled tournament; clearing, moving or setting it early is rejected (`test/db-guards.e2e-spec.ts`).

A second `settleDue` run is a no-op. The welcome-bonus **release** uses the same eligibility rules and the same lock order (`WelcomeService.sweep`); `sweepAll`
visits **every** active bonus (keyset pagination by id, 500 per page — more than 500 active bonuses are all processed, one failing grant does not stop the rest).
`GET /promotions/welcome` and `GET /promotions/summary` never sweep: complete wagering is shown as `releasePending` / `releasePaused`, an unfinished bonus past its
expiry is shown as `expired` until the job persists it.

## 5. Data model (additive migration `20261201100000_promotions`)

`promo_claims`, `promo_bonus_grants`, `promo_preferences`, `promo_tournaments`, `promo_tournament_results`;
`demo_credit_entries.grant_key` (unique) and the enum value `DemoCreditEntryKind.grant`; additive migration `20261202100000_promo_settlement_payout_marker` adds
`promo_tournaments.payouts_completed_at` (the distribution marker of §4; tournaments settled before it are back-filled as complete). `promo_preferences` is **deprecated** (kept,
no longer read — §8). DEMO seed:
`prisma/seed-promotions.ts` (idempotent, appended to the Docker seed chain) writes the current tournament window and the 19
fictional DEMO personas' Orbit Rush bets in a separate, inactive, **verifiable** hash chain; the personas opt in through the community setting (by handle), like `seed-community`.

## 6. Tests

`packages/shared/test/promotions.test.ts` (terms, streak, progress, rakeback, cashback, wagering, ranking + the published tie-break, strict schemas, consent text) ·
`apps/api/src/modules/promotions/promotions-common.spec.ts` · `apps/api/test/promotions.e2e-spec.ts` (idempotent grant,
audit, daily UTC-day rules + parallel claims, break / region / hold refusals, missions from real engine bets, rakeback,
cashback weeks, tournament ranking + settlement once + immutability + held prize, welcome consent / max bet / wagering /
release / forfeit / expiry, USDT footprint unchanged) · `apps/web/test/promotions.test.tsx` (every rendered state) ·
`apps/web/e2e/promotions.spec.ts` (happy path, blocked path, error state, 390 px). Added by the wave-2 fixes: `apps/api/test/promotions-settlement.e2e-spec.ts` (the
deadlock replayed by hand and with real claims — fails with `40P01` on the old settlement —, crash-between-steps replay, two workers, 4,000-participant bulk settlement,
missed weeks, > 500 active bonuses), `apps/api/test/grant-lock-order.e2e-spec.ts` (the audit-chain lock is free while any grant path waits for a player lock, with a negative
control) and new cases in `promotions.e2e-spec.ts` (held prizes / releases for gaming hold, suspension and region, side-effect-free reads, tie-break, older cashback weeks,
strict bodies, the opening-bet consent, names through the community opt-in).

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
7. **Max bet while a bonus is active** applies to the **opening** bet of a bet / round. A Twenty-One double / split adds stake inside the round and is not capped — the
   consent text ("maximum opening bet"), the terms (`maxBetRule`) and this document now say so (terms version `2026-12-02.1`). Existing opt-ins keep their stored version and text and
   stay valid (the enforced rule is the same). Owner: should the extra stake be capped too (a small change in the games engine, which also skips the loss-limit and time checks for added stakes today)?
8. The hub's "Ready to claim" opens Rewards (it does not claim everything at once); there is no "claim all".
9. Leaderboard identity: a player is named only through the **community opt-in** (§8) — masked (`n****k`) by default, `@handle` if they chose that style, otherwise `Hidden player`
   — with their rank, points and prize (rank order stays intact).
10. Home page promo cards now link to the new routes and show DEMO-credit wording (the rakeback card no longer says "Not live
    in this build yet").

## 8. One public-boards setting (privacy#1 / truth#9) — migration of the old tournament flag

Until this fix the tournament board had its own flag (`promo_preferences.leaderboard_public`), independent of "Show me on public boards" (`community_preferences`), and printed the raw
handle. Now **`PreferencesService.playersOf()` (community) is the single source of truth**: the board shows rank, points and prize for everybody, and a *name* only for players who
opted in to public boards (masked by default, `@handle` if chosen; suspended / closed accounts and everyone else are `Hidden player`). `isDemo` marks the seeded fictional personas.

* `GET /promotions/preferences` keeps working and keeps its `leaderboardPublic` field, but it is now a **read-only mirror** of `community_preferences.show_on_public_boards`
  (plus `nameStyle` and `managedAt: '/account/notifications'`). The meaning changed on purpose and is documented in `@gp/shared/promotions` (`PromoPreferencesView`).
* `PUT /promotions/preferences { leaderboardPublic }` is kept as an **alias** that writes the community setting (audited as `user.community.boards_display_changed`, never blocked by a
  break), so the existing toggle cannot disagree with the Winners Hall / Leaderboard switch. There is no second switch any more. It names no style, so (verify3 privacy#1)
  **switching OFF → ON starts MASKED** (also for `PUT /community/preferences { showOnPublicBoards: true }` without a `nameStyle`): a player who chose "My handle" once, switched off
  and later ticks the switch is not named by their raw handle on the strength of that old choice. An explicit `nameStyle` always wins; ON → ON keeps the stored style; OFF keeps it for display.
* `GET /promotions/tournament` answers `Cache-Control: public, no-cache` (names are resolved per request; the ETag stays) — the same directive as the community boards.
* **Migration of the old flag: none, deliberately.** A consent given for "the tournament board" is not copied into the broader "public boards" setting (that would widen it). Everybody
  who had the old flag set is private on the tournament board until they opt in to public boards. The table and column stay for audit and are no longer read or written.
* Web hand-off (copy is owned by the web agents): the promotions toggle / the tournament privacy card must say it is the same setting as the Winners Hall and the leaderboard, or
  link to Account → Notifications → Public boards; render `player.name` (not `handle`), show the DEMO tag when `isDemo`, and stop printing "Private player".

## 9. Open owner decisions raised by the wave-2 fixes

1. **Tied prizes**: published rule = no split, each rank by its own place in the tie-break order. Split / average instead?
2. **Welcome extra stake**: cap a Twenty-One double / split by the bonus maximum too (needs a small change in the games engine), or keep it uncapped and disclosed?
3. **Welcome release / prizes held for a restriction or region**: held until the player can claim (as for a break) — confirm. Should a held prize or release expire after some time?
4. **Old tournament flag**: confirm it is *not* migrated into the public-boards opt-in (privacy-safe default) and that the promotions toggle should simply be replaced by a link.
5. **Seeded personas in the prize race** (money#6, unchanged): the 19 fictional DEMO personas hold paid ranks in a seeded deployment; only `isDemo` is exposed.
6. **Look-back of the missed-week catch-up** (104 weeks) and the page size of older cashback weeks (12) are engineering defaults, not product decisions.

## 10. Web copy and behaviour fixed by the verify2 pass (fx3)

* **`/promotions/terms` is the real terms page** (it said "100% up to 500 USDT" and "not active in this build"): one anchored section per promotion
  (`general`, `daily-reward`, `missions`, `rakeback`, `cashback`, `tournament`, `welcome-offer`, `vip`, `affiliates`, `responsible-gaming`), every number printed
  from `@gp/shared/promotions`, version-stamped (`PROMO_TERMS_VERSION`), headline "DEMO credits · no cash value · never bought, withdrawn or converted". Every
  "Terms apply" / "Rules" / "Full terms" link opens its own section. The sign-up panel, the sign-in dialog card and the dashboard card show the same published
  welcome terms (`welcomeOfferFacts()`), never the legacy deposit match.
* **A break is not "nothing is lost".** It pauses claims and nothing accrues, but the clocks run on: a missed UTC day restarts the streak, and an unfinished
  welcome bonus still expires (only its release is held). The break notice, the welcome "Time limit" key term, the terms dialog and the terms page say so
  (`components/promotions/break-copy.ts`). *Owner decision (unchanged, §7 item 6):* should the bonus clock pause during a break?
* **Play / Continue / Play Originals are hidden** (not disabled) while `eligibility.canClaim` is false or not answered; the tournament page renders the
  `BlockedNotice`; `<Button asChild disabled>` is now really inert (`aria-disabled`, `tabindex -1`, activation cancelled).
* **One public-boards switch.** The promotions toggle is "Show me on public boards" (the community setting, §8): the board prints `player.name`
  (`@handle` / `n****k` / "Hidden player"), a `DEMO` tag marks seeded personas, "Private player" is gone.
* **Rakeback accrues on every settled bet and is credited when claimed**; cashback never expires, so older claimable weeks are listed and paged.
* **Idempotency keys are per target** (mission key, cashback week).
* Blocked states never send a player to an unread inbox (suspended / hold → their status page with the case reference; region → the restricted-countries list). **That is now true of the destinations too (verify3 truth#2 / fx7):** `/restricted/suspended` and `/restricted/under-review` (`components/auth/restricted.tsx`) no longer promise a support desk, a review queue, an appeal window or any response time (the old "Live chat usually answers in under 5 min · email within 24 h", "usually 2 business days", "appeal within 30 days", "usually finished within 48 hours" are gone); they say *"DEMO build: nobody reads the contact form, there is no live chat and no review queue — use the status and account pages."* (`DEMO_SUPPORT_NOTE`, `components/info/demo-support.ts`, the same facts `/contact` and `/support` state). The under-review page also stops promising that offers "keep their expiry date plus the review time": **a welcome bonus that is not finished by its expiry time still expires during a hold** (`WelcomeService.sweep()` expires at `expiresAt`, §7 item 6). The generic *"Contact support"* buttons and "support can …" sentences elsewhere stay as they are — an owner decision (relabel while no inbox is read, or keep).

## 9. Web copy for the settle split (verify3 truth#5)

`status: 'settled'` means the **ranking is frozen**, not that every prize is credited (§4: freeze, then distribute; a prize held for a break / exclusion / suspension / hold / restricted region is claimed afterwards). The tournament page therefore says
*"Final · standings locked"* and *"Final standings were locked on …. Prizes are credited to every player who can receive them; a prize held for a break, exclusion, hold or restricted region is claimed afterwards."* to every viewer; only the player's own card is exact about their prize (`final.paid`).
(The long-form promotion terms in `components/legal/support-promotions.tsx` said "Prizes are credited once to your play balance right after settlement" — fixed in fx7: *"Prizes are credited to your play balance once the final standings are locked, with no wagering; a prize held for a break, exclusion, hold or restricted region is claimed afterwards."*)

## 11. Other promotion copy fixed by verify3 (fx7)

* **The welcome offer is not shown to a restricted-region or under-18 visitor on the always-open sign-in / sign-up surfaces** (the side panel `BrandPanel` and the dialog's `CompactOffer`, `components/auth`): `welcomeOfferAllowed({ permitted, underAge })` — only a location check that answered "permitted" and no "I am under 18" answer in this browser session (an unanswered / failed check shows nothing, like the dashboard card). The logo, trust points and the 18+ footer stay; sign-in itself stays open.
* **History → Rewards** (`/history/rewards`) lists **USDT ledger** rewards and refunds only (test USDT; today the seeded DEMO "Owed opening balance"). Daily, VIP, rakeback, cashback, tournament and welcome-bonus rewards are DEMO credits that never touch the USDT ledger; the page says so with links to *Promotions* and *VIP → Rewards*, and no longer says "cash rewards", "settle to Available automatically" or "bonus funds must be wagered before they can be withdrawn; Global Pool entries contribute 0%" (that line belonged to the DEMO welcome bonus, not to USDT).
* **Home VIP block:** "Weekly reward up to 0.80% of DEMO credits wagered" (settled DEMO-credit game bets, not Global Pool entries).

## Admin Marketing: how promotion copy gets in front of players (verify wave 3, fx10)

Promotion, banner, announcement and notification copy is authored in Admin › Marketing (`docs/API.md` → "Admin back-office: Affiliates and Marketing"), reviewed by a
second admin with the compliance review permission (reason, full checklist, fresh authenticator code) and only then shown, on its real UTC schedule. The key terms
of a promotion are derived from the published programme terms of this document (never typed), so an offer cannot advertise terms that differ from what is enforced.

* **The prohibited-wording scan is advisory.** It reads a normalised text (look-alike letters, hidden characters, dash and space tricks, leetspeak) and finds
  "risk-free" / "no risk" / "zero risk", guarantees ("can't lose", "no way to lose", "100% win"), loss-chasing ("win back your losses", "lost a round? reload"),
  fake urgency ("hurry", "only 3 left"; "limited time" / "ends tonight" only with a real end time), geo-bypass wording and income claims — in the copy, the CTA label
  and the links. A clean text reads "no match", never "verified": the reviewer's checklist is the control.
* **Audiences.** Promotional banners / promotions / notification campaigns reach only the audiences `all_visitors`, `members`, `new_players`, `opted_in_members`
  (the loyalty-tier segment "VIP members" was removed: a tier tracks play volume); self-excluded and cooling-off players, restricted regions, suspended accounts and
  players who did not finish onboarding are always excluded, and a notification campaign needs the player's recorded in-app opt-in (Promotions in Account > Notifications,
  which the player can switch off at any time).
* **Service notices** (announcements) may link only to informational pages and contain no offers; maintenance, warning and regulatory notices reach every active
  account, an `info` notice reaches only the opted-in, never-excluded group. Open owner question: should service notices ever reach self-excluded players (regulatory
  messages only?).
