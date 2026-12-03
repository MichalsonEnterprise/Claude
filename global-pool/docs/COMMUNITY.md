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
  **Switching OFF → ON without an explicit `nameStyle` starts MASKED** (verify3 privacy#1): the stored style is kept while the setting is off (so the card still shows the last
  choice) but is NOT revived by the next opt-in — a player who once chose "My handle" is never named by their raw handle because of a choice made before they were hidden. An explicit
  `nameStyle` always wins; ON → ON keeps the stored style. The promotions alias (`PUT /promotions/preferences`) names no style, so it follows the same rule.
* Players appear **only while it is on** and active, under a **masked name** (`n****k`: first letter + four stars + last letter — the star
  count is fixed so the handle's length is not revealed) or, only if they pick it, their **handle**. Everyone else is **"Hidden player"** on the
  Winners Hall (amount, date and proof stay public, as on the Global Pool verify page) and **absent** from the leaderboard (ranks are among
  listed players).
* DEMO history rows without a user (the seeded Global Pool snapshots carry only a handle) resolve to the **DEMO persona** (`users.is_demo`)
  with that handle — never to a real player with the same handle — and follow that persona's opt-in.
* **Switching off is immediate, history included**: names are resolved at request time; every cache key carries a fingerprint of the
  preference table (opted-in count + newest update), so no cache entry computed before the change is served after it, on any replica.
* Public responses contain no id, email, DID, handle of a non-listed player or any PII (asserted in `community.e2e-spec.ts` and the browser e2e; the Global Pool and Orbit Rush surfaces in `public-identity.e2e-spec.ts`).
* The opt-in switch is in **Account → Notification preferences → Public boards** (`/account/notifications#public-boards`): unchecked by default,
  saved the moment it is changed, the name choice disabled until it is on, a live preview of how you appear.

## API (see API.md "community")

`GET /community/winners` · `GET /community/winners/summary` · `GET /community/leaderboard` (public) ·
`GET /community/leaderboard/me` · `GET|PUT /community/preferences` (player). Public routes: no auth, rate limited per client
(`COMMUNITY_THROTTLE_LIMIT`, default 240 / min per route, `429 RATE_LIMITED`), paginated (`pageSize` ≤ 50), `Cache-Control: public, no-cache` + ETag
(a shared cache revalidates, so a hidden player cannot linger), and a 20 s in-process cache (bounded, key = query + opt-in fingerprint).
There is no route that creates, edits, ranks by hand or hides a result: POST/PUT/PATCH/DELETE on the board routes answer 404 (tested).

## Responsible gaming and honest promotion

Play call-to-actions (e.g. "Play Orbit Rush" in the leaderboard hero) are shown **only when something positive says play is open here**: a member's
account status has answered and is not a break, self-exclusion, restricted region, suspension / gaming hold or unfinished onboarding, or a guest's location check
says *permitted* — and the visitor has not answered "under 18" on the age gate. While a check has not answered, failed, or says restricted, there is no play link
(the page says why for a member and links to limits; the server enforces all of it anyway). On top of that, `/winners`, `/leaderboard`, `/r/<code>`, `/vip`,
`/affiliates` and the account referral / VIP pages are inside the compliance gates (`components/compliance/routes.ts` `GEO_GATED` / age gate), so a visitor from a
restricted region or an under-18 visitor does not reach them at all (verify2 privacy#2 / truth#5; the gate wiring is fx3's). "Boards are optional" +
"Set limits" sit next to every board. No fake countdown: the leaderboard timer exists only for windows that really reset (day / week /
month) and shows the true reset time; all time has none. No fabricated winners, no scarcity, no loss-chasing copy, no VPN / geo hints.

## The proof pages and live feeds follow the same rule (verify2 privacy#0, closed)

`PreferencesService.playersOf()` is the **single source of a public display name**. Besides the two boards it now names every winner / buyer /
bettor on `GET /pool/winners`, `/pool/rounds`, `/pool/rounds/:n`, `/pool/rounds/:n/verify`, `/pool/rounds/:n/feed`, the `/pool` socket's
`pool:update.lastPurchase`, `GET /games/orbit-rush/state` and the `/crash` socket — so a "Hidden player" on the Winners Hall is **not** one
click away from a name on the proof page. A player who did not opt in is `hidden: true` with no name (never the account handle, never the
internal `GP-xxxxx` id); an opted-in player is shown in their chosen style (masked by default). The proof itself is unaffected: it is checked by
entry code, sequence number and amount, not by name. Contract, `mine` flag and caching rules: API.md "Public identity". Seed-pair game rows of a
hidden player no longer publish their session seed commitment (it would group their wins), and `isDemo` marks seeded fictional personas only
(`users.is_demo` / a DEMO snapshot — never the handle) so the web can tag them on the Winners Hall and the Leaderboard.
The homepage "Recent wins" strip and activity table are fed by `GET /community/winners` (and the round history, `GET /pool/rounds`) in an API build — the same rows and the same names as the Winners Hall (verify3 truth#3);
only the default mock build shows typed fixtures, captioned "Example activity — typed DEMO fixtures, not real players or results".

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

## Copy that names who is hidden (verify2 truth#8, closed after the API fix)

"Off — no public board, round page, live feed or tournament table names you" is now literally true: `PreferencesService.playersOf()` names every winner / buyer / bettor on the two
boards, the Global Pool pages and feeds, the `/pool` and `/crash` sockets and the tournament table (see above). What is **not** covered by the opt-in, and is therefore not claimed:
the staff consoles (RBAC, masked), the masked handle that a referrer sees for the players they invited (REFERRALS.md §3), and the signed-in player's own rows. The web renders the contract
in `components/pool/public-player.ts` (`Hidden player`, no `@`, no link, a neutral avatar; a masked name gets no `@` and no initials; "You" from the server's `mine` flag).

### Wording of the one setting (verify3 privacy#1 / truth#11 / privacy#6, web)

- The switch on the promotion pages (hub, tournament) and the account card use ONE list of surfaces (`PUBLIC_BOARDS_SURFACES`): the Winners Hall, the leaderboards, the tournament table, Global Pool round / draw / feed pages and the Orbit Rush live bets — the list of the privacy
  policy. The promotion switch shows how the player appears (`You appear as n****k (masked name).`) from the server's answer: when the setting goes from off to on without an explicit style the API names the player **masked**, so the preview never shows a remembered `@handle`.
- "Off" says what is true: *no public board, round page, live feed or tournament table names you; the player who invited you sees you masked* (staff consoles are role-based and masked). It no longer says "nothing names you".
- After a successful change the web refetches `['community']`, `['promotions']`, the Global Pool keys (`['pool']`) and the Orbit Rush keys at once (the player's own open round page used to show the old name for up to 30 s).
- Open (web hand-off to the privacy policy text, `legal-docs.tsx`): the policy line "when a signed-out visitor opens an invite link" should read "a signed-out visitor or a member who is still setting up an account", because `captureDecision()` also records the click for the latter once the browser holds an 18+ confirmation.

