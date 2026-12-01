# GLOBAL POOL — Community boards (PUB-05 Winners Hall · PUB-06 Leaderboard)

> **DEMO / testnet only.** Boards show only **real settled results** — never a generated, padded or edited row. Game amounts are
> **DEMO credits · no cash value** (never bought, withdrawn or converted; never on the USDT ledger, wallet, pool or fee tables).
> Global Pool prizes are the test-USDT prizes of DEMO rounds, shown in USDT and labelled DEMO. `REAL_MONEY_ENABLED=false`
> stays false; nothing here can move money, change odds, write a result or edit a ledger row.

Files: `apps/api/src/modules/community/**` · `apps/api/prisma/migrations/20261201130000_community` · `apps/api/prisma/seed-community.ts` ·
`packages/shared/src/community/**` (`@gp/shared/community`) · `apps/web/src/components/community/**` · `apps/web/src/lib/api/community.ts` ·
routes `/winners`, `/leaderboard` · setting card in Account → Notification preferences (`#public-boards`) ·
tests `apps/api/test/community.e2e-spec.ts`, `src/modules/community/*.spec.ts`, `packages/shared/test/community.test.ts`,
`apps/web/test/community.test.tsx`, `apps/web/e2e/community.spec.ts`.

## What is shown

| Board | Source (read only) | Rule |
| --- | --- | --- |
| **Winners Hall** — Global Pool | `winners` of **settled** rounds (written only by settlement) | amount = the prize, with its place, share of the pool and a link to `/pool/rounds/<n>/verify`. The link says **Verify draw** only when the round publishes its fulfilled random word and its whole entry list; otherwise **Draw details** + "DEMO snapshot — not re-computable". A mock provider is labelled "DEV mock randomness". |
| **Winners Hall** — Games | settled `game_results` + Orbit Rush `crash_bets` with `payout > stake`, DEMO currency | amount = payout (incl. stake); Orbit Rush rows link to the public round check, seed-pair games show only the **seed commitment** (the player can reveal the pair and verify it) — never a fake "verified". |
| **Leaderboard** | the same settled DEMO bets, per player, windowed | `wagered` = Σ stake · `multiplier` = best payout ÷ stake of a winning bet · `win` = best payout of a winning bet. Windows are UTC and real: day, ISO week (Monday 00:00), calendar month, all time. Ties: higher wagered, then first bet in the window. |

"All wins" mixes pool prizes (USDT) and game wins (DEMO credits) only **newest first** — sorting by amount across two units is refused
(`400 VALIDATION_FAILED`). With nothing to show the pages render an honest empty state; there is no placeholder row anywhere.

## Privacy (owner rule: opt-in, never pre-checked)

* `community_preferences` (`show_on_public_boards` **default false**, `name_style` `masked` | `handle`). No row = off. The API requires
  `showOnPublicBoards` to be sent **explicitly** (omission → 400), so nothing can switch it on by default. Every change is audited
  (`user.community.boards_display_changed`). It is never blocked by a break / self-exclusion (hiding yourself always works).
* Players appear **only while it is on** and active, under a **masked name** (`n****k`: first letter + four stars + last letter — the star
  count is fixed so the handle's length is not revealed) or, only if they pick it, their **handle**. Everyone else is **"Hidden player"** on the
  Winners Hall (amount, date and proof stay public, as on the Global Pool verify page) and **absent** from the leaderboard (ranks are among
  listed players).
* DEMO history rows without a user (the seeded Global Pool snapshots carry only a handle) resolve to the **DEMO persona** (`users.is_demo`)
  with that handle — never to a real player with the same handle — and follow that persona's opt-in.
* **Switching off is immediate, history included**: names are resolved at request time; every cache key carries a fingerprint of the
  preference table (opted-in count + newest update), so no cache entry computed before the change is served after it, on any replica.
* Public responses contain no id, email, DID, handle of a non-listed player or any PII (asserted in `community.e2e-spec.ts` and the browser e2e).
* The opt-in switch is in **Account → Notification preferences → Public boards** (`/account/notifications#public-boards`): unchecked by default,
  saved the moment it is changed, the name choice disabled until it is on, a live preview of how you appear.

## API (see API.md "community")

`GET /community/winners` · `GET /community/winners/summary` · `GET /community/leaderboard` (public) ·
`GET /community/leaderboard/me` · `GET|PUT /community/preferences` (player). Public routes: no auth, rate limited per client
(`COMMUNITY_THROTTLE_LIMIT`, default 60 / min, `429 RATE_LIMITED`), paginated (`pageSize` ≤ 50), `Cache-Control: public, no-cache` + ETag
(a shared cache revalidates, so a hidden player cannot linger), and a 20 s in-process cache (bounded, key = query + opt-in fingerprint).
There is no route that creates, edits, ranks by hand or hides a result: POST/PUT/PATCH/DELETE on the board routes answer 404 (tested).

## Responsible gaming and honest promotion

Play call-to-actions (e.g. "Play Orbit Rush" in the leaderboard hero) are **hidden** for a player on a break, self-excluded, in a restricted
region or with a gaming hold — the page says why and links to limits (the server enforces all of it anyway). "Boards are optional" +
"Set limits" sit next to every board. No fake countdown: the leaderboard timer exists only for windows that really reset (day / week /
month) and shows the true reset time; all time has none. No fabricated winners, no scarcity, no loss-chasing copy, no VPN / geo hints.

## Known gap (owner decision / next task — another module's code)

The pre-existing public Global Pool endpoints `GET /pool/winners` and `GET /pool/rounds/:n/verify` (and their pages, which the Winners
Hall links to as the proof) return each winner's **raw handle regardless of the opt-in** — they were built before this setting existed. The
community boards themselves honour it everywhere. To make "Hidden player" hold on the proof pages too, route `RoundsService.recentWinners` /
`winnerViews` through `PreferencesService.playersOf()` (exported by `CommunityModule`); the pool module's tests currently expect raw handles, so
this was **not** changed here.

## DEMO seed

`prisma/seed-community.ts` (idempotent, appended to the Docker seed chain) opts the fictional DEMO personas (those named by a settled
prize snapshot or with settled game bets) in to the public boards — `@nova.k` **masked** (`n****k`), the personas by handle — so the hosted
demo shows data (labelled DEMO). It creates no wins or bets and never overwrites an existing row (a player who switched off stays off).
Real players are never opted in.

## Deviations from the Figma frames (owner may revisit)

* **Leaderboard frames show a USDT prize race** (Orbit Rush Sprint, points, 2,500.00 USDT pool, prize breakdown). Per the brief the page is
  real aggregates in **DEMO credits** (wagered / biggest multiplier / biggest win × day / week / month / all time); the layout (header + period
  control, hero with a real reset countdown, podium, standings, "Your standing", rules, "Boards are optional") is mirrored. The weekly tournament
  (prizes in DEMO credits, own terms) stays in Promotions and is linked from the weekly hero.
* Winners frames show USDT everywhere and a "Hide my handle" button, a player search box and a "100 % wins with a public proof" stat. Here: game
  wins are DEMO credits; "Hide my handle" is a link to the privacy setting; **no player search** (it would let anyone test whether a named person
  appears); the proof stat is "Draws you can re-compute: x of y" (computed — snapshot rounds are not re-computable).
* The mobile "Biggest multipliers this week" tile row is covered by Games → sort "Highest multiplier first"; below 1440 px (the 7-column table needs the full content width) and on mobile the wins are compact rows; < 768 also uses a
  Filters sheet; paging is page buttons (not "Load more").
