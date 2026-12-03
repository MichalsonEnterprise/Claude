# GLOBAL POOL — Games engine (P1)

> **NON-MONETARY SIMULATION.** Games are played with **DEMO credits only — a per-user play balance with NO cash value.**
> DEMO credits are never bought, never withdrawn, never converted to or from USDT and never touch the USDT ledger,
> wallet balances, pool or fee ledgers. Every surface that shows them must label them **"DEMO credits · no cash value"**.
> `REAL_MONEY_ENABLED=false` (it cannot even boot as `true`) and the games engine has a second, server-side guard:
> any bet naming a currency other than `DEMO`, or on a game row that is not `mode = 'simulation'`, is refused with
> `403 REAL_MONEY_DISABLED` (unit + e2e tested). There is **no platform fee on game bets** (the 0.05 USDT fee is
> Global Pool only): every bet panel shows **"Fees 0.00"**.

Code: `packages/shared/src/fair/**` (`@gp/shared/fair`, pure maths shared by the API and the browser verifier) ·
`apps/api/src/modules/games/**` (REST, socket.io `/crash`, admin monitoring) · migration
`apps/api/prisma/migrations/20261128190000_games_engine`.

## 1. DEMO credits policy

| Rule                  | Value                                                                                                                                                                                                                                                                                                                            |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Currency code / label | `DEMO` · "DEMO credits · no cash value" (`DEMO_CREDITS_LABEL`)                                                                                                                                                                                                                                                                   |
| Starting balance      | **1,000.00** — granted on first use (`opening` entry)                                                                                                                                                                                                                                                                            |
| Reset                 | `POST /games/credits/reset` → back to **1,000.00**, at most **once per hour** (`429 RATE_LIMITED` + `availableAt`), refused while a round is open (`409 ROUND_IN_PROGRESS`), writes a hash-chained `audit_logs` row `user.games.demo_credits_reset`                                                                              |
| Precision             | `Decimal(20, 6)`; stakes have ≤ 2 decimals; payouts = stake × multiplier **truncated** to 6 decimals (never rounded up); decimal.js only, never JS floats                                                                                                                                                                        |
| Storage               | `demo_credit_accounts` (balance, row-locked per bet) + `demo_credit_entries` (opening / stake / payout / reset with running balance; UPDATE rejected by trigger) — **no relation to `ledger_*`, `transactions`, wallet, pool or fee tables** (e2e asserts a player's ledger accounts / transactions are unchanged after playing) |
| Fee                   | `0.00` (`GAME_BET_FEE`)                                                                                                                                                                                                                                                                                                          |

## 2. Provable fairness (commit–reveal)

**Seed pair** (`game_sessions`, one ACTIVE pair per player and game):

- server seed = 32 random bytes (64 lowercase hex), stored **AES-256-GCM encrypted** while active; the player only
  sees `serverSeedHash = sha256(serverSeed)` **before** betting;
- client seed = the player's, editable (`[A-Za-z0-9._-]{1,64}`; no `:` so messages stay unambiguous);
- nonce = bet counter of the pair (0, 1, 2 …), one per bet / round.
- **Encryption key (open item, verify5 games#7).** The active server seeds AND the Orbit Rush chain terminal seed are sealed with
  `encryptSecret` under `TOTP_ENCRYPTION_KEY`, the SAME key that seals the admin authenticator secrets: one leaked key would expose both.
  Nothing in the logs, responses, sockets or admin routes carries a seed or the key (checked by the verifiers). **Not built yet, listed as a
  backlog item:** a dedicated `GAMES_SEED_ENCRYPTION_KEY` with a KEY ID stored beside every sealed value (so the key can be rotated and a
  value says which key opens it), with a one-off re-seal job; until then keep `TOTP_ENCRYPTION_KEY` out of every log and shell history and
  rotate it only together with the re-seal. A change of the sealed format is a migration with a data step, so it is not made in a fix round.
- `POST /games/:slug/seeds/rotate` reveals the server seed (stored in plain from then on) and commits a new one;
  `POST /games/:slug/seeds/client {clientSeed}` does the same with a new client seed. Rotation is refused while a
  stateful round of that game is open (revealing would expose the rest of the round).

**Byte stream** (`ByteStream`, `stream.ts`):

```
block(r) = HMAC-SHA256(key = serverSeed (its ASCII text), message = `${clientSeed}:${nonce}:${r}`)   r = 0, 1, 2 …
stream   = block(0) ‖ block(1) ‖ …   read left to right
```

**Integer helpers** — outcomes use integer maths on these bytes only:

| Helper                 | Definition                                                                                | Precision                                                            |
| ---------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `nextU32()`            | next 4 bytes, big-endian                                                                  | exact                                                                |
| `uniformInt(min, max)` | rejection sampling on u32: reject `u ≥ 2³² − (2³² mod range)`, return `min + u mod range` | **no modulo bias**                                                   |
| `scaleU32(u32, n)`     | `floor(u32 × n / 2³²)` (= published `floor(f × n)`, `f = u32 / 2³²`)                      | exact for n < 2²¹; per-outcome bias < n / 2³² (roulette: 8.6 × 10⁻⁹) |
| `nextU52()`            | top 52 bits of the next 7 bytes (BigInt)                                                  | exact (BigInt maths)                                                 |
| `shuffle()`            | forward Fisher–Yates: step i swaps i with `uniformInt(i, n − 1)` (prefix-stable, lazy)    | exact                                                                |

**No code path, flag or admin tool can choose, edit, re-roll or bias an outcome.** Outcomes are a pure function of
(server seed, client seed, nonce, published rules); house edges are fixed per game, published, and identical for every
player (no per-user odds, no "hot / cold" adjustment, no near-miss engineering). Test vectors (fixed seeds → outcomes,
with the HMAC blocks computed independently by node:crypto) are published in
`packages/shared/src/fair/vectors.json` and checked by `test/fair/vectors.test.ts`.

**Verify a bet:** `GET /games/bets/:id/verify` returns seeds, nonce, params / recorded actions and — once the pair is
rotated — the API's own re-derivation (`recomputed`, `commitmentValid`, `matches`). The browser verifier calls
`verifyBet()` from `@gp/shared/fair` with the same inputs (no duplicated maths). A stored bet whose recorded params the
published rules reject (e.g. a DEMO history row written before the engine) is a **failed verification**, not a client
error: 200 with `replayable: false`, `matches: false`, `recomputed: null` and a `message` saying why (`replayable` is
`true` once re-derived, `null` while the seed is secret).

## 3. Games: rules, formulas, edges, limits

All limits are per bet in DEMO credits. `rulesVersion` is stored on every bet.

| Game (slug)                                      | Rules / payout                                                                                                                                                                                                                                                                 | PF formula                                                                                                                                   | House edge                                                             | Limits                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------- |
| **Pool Dice** (`pool-dice`, decision #34)        | roll 0.00–99.99; over T wins on T…99.99 (chance 100 − T %), under T wins on 0.00…T − 0.01 (chance T %); multiplier = 99 ÷ chance **truncated to 4 dp**; chance 0.01–98.00 %                                                                                                    | `roll = uniformInt(0, 9999) / 100`                                                                                                           | 1.00 % (exact RTP 98.98–99.00 % after truncation)                      | 0.10–1,000.00                                         |
| **Double Side** (`double-side`)                  | heads / tails 50 %, correct call pays 1.96×                                                                                                                                                                                                                                    | `u32 = first 4 bytes`; Heads iff `u32 < 2³¹` (CF-05 "x < 0.5")                                                                               | 2.00 %                                                                 | 0.10–1,000.00                                         |
| **Pool Roulette** (`pool-roulette`, #35)         | European single zero; straight 35:1, split 17:1, street 11:1, corner 8:1, six line 5:1, dozen / column 2:1, red/black/odd/even/low/high 1:1; zero bets 0-1/0-2/0-3 (17:1), 0-1-2/0-2-3 (11:1), 0-1-2-3 (8:1); outside bets lose on 0                                           | `pocket = floor(f × 37)`, f = first 4 bytes / 2³² (`scaleU32`)                                                                               | 2.70 % on every bet                                                    | 0.10–1,000.00 per spot, 5,000.00 per spin, ≤ 60 spots |
| **Orbit Rush** (`orbit-rush`, #42)               | see §4; auto cash-out 1.01×–1,000.00×; cap 1,000.00× (open bets cash out there)                                                                                                                                                                                                | hash chain + `crashPointOf`                                                                                                                  | 1.00 % at every target                                                 | 0.10–1,000.00                                         |
| **Twenty-One** (`twenty-one`, BJ notes + PUB-04) | 6 decks (312 cards) shuffled per hand; dealer stands on all 17s (S17); blackjack 3:2; double any first two cards incl. after split; split a pair (same value) once; split Aces one card each; dealer peeks with A / 10 showing; insurance half the bet, pays 2:1; no surrender | forward Fisher–Yates of the unshuffled shoe (deck by deck, suits S H D C, ranks A…K); deal order player, dealer up, player, hole, then draws | ≈ 0.50 % with basic strategy (Monte-Carlo: 99.5 % ± tolerance)         | **1.00**–1,000.00 per hand (BJ frames)                |
| **Skyline** (`skyline`, limbo)                   | target 1.01×–1,000.00×; win when result ≥ target, pays bet × target; chance = 99 ÷ target %                                                                                                                                                                                    | `result = floor(99·2⁵² / (2⁵² − H)) / 100`, H = `nextU52()`, min 1.00                                                                        | 1.00 % (exact ≤ 99 %)                                                  | 0.10–1,000.00                                         |
| **Fortune Ring** (`fortune-ring`, wheel)         | risk low / medium / high × 10/20/30/40/50 segments, full layout published; Medium·30 = GM-06 (0×15, 1.50×6, 1.70×1, 2.00×5, 3.00×3, segment 19 = 3.00×)                                                                                                                        | `segment = uniformInt(0, n − 1)`                                                                                                             | 1.00 % exactly on every ring                                           | 0.10–1,000.00                                         |
| **Pool Keno** (`pool-keno`)                      | pick 1–10 of 1–40, 10 drawn; tables low / classic / medium / high per pick count; 6-pick Classic = GM-07 (0 · 0 · 1.10 · 2.50 · 9.00 · 45.00 · 300.00)                                                                                                                         | drawn = first 10 of `shuffle(1…40)`                                                                                                          | nominal 1.00 %; exact RTP 98.65–99.00 % per table (`kenoRtp`, edge up to 1.35 %) | 0.10–1,000.00                                         |
| **Pinfall** (`pinfall`, plinko)                  | 8–16 rows × low / medium / high; bucket = number of right bounces; 16·Medium = GM-04 (100, 33, 10, 4, 3, 1.4, 1, 0.6, 0.3, …)                                                                                                                                                  | one `uniformInt(0, 1)` per row                                                                                                               | exact RTP 98.98–99.00 % per board; **16·Medium (designers') 99.016 %** | 0.10–1,000.00                                         |
| **Vault Sweeper** (`vault-sweeper`, mines 5×5)   | 1–24 mines; multiplier after k gems = 0.99 × C(25,k) / C(25−mines,k) truncated to 2 dp (3 mines: 1.12×, 1.47× after 3, 1.99× after 5); cash out after ≥ 1 gem                                                                                                                  | mines = first `mines` positions of `shuffle(0…24)` (tile = row × 5 + col)                                                                    | nominal 1.00 %; **exact RTP of a cash-out 98.28–99.00 % (edge up to 1.72 %)** — the 2-dp truncation | 0.10–1,000.00; max payout 100,000.00                  |
| **High Card** (`high-card`, hi-lo)               | Ace low, King high, fresh 52-card deck each draw; higher-or-same chance (14 − r)/13, lower-or-same r/13; each right call × 0.99 ÷ chance; free skips; sure calls (A higher, K lower) not offered                                                                               | card k = `uniformInt(0, 51)` in order; rank = n mod 13 + 1, suit S H D C = n div 13                                                          | nominal 1.00 % per call (GM-08 copy); **exact RTP of one call 98.46–99.00 % (edge up to 1.54 %)**; a run of k calls returns at most 0.99ᵏ (two calls can return 97.37 %) | 0.10–1,000.00; max payout 100,000.00                  |

Exact RTP proofs (`test/fair/rtp.test.ts`): every table / formula is evaluated over its whole outcome space with exact
decimal or BigInt maths; Monte-Carlo runs with **fixed seeds** (100k–200k bets per game, deterministic) check that the
stream + mappings produce the expected distribution (measured RTP within 4.5 standard errors of the exact value).

**The published edge is the exact range (verify5 games#3).** Several titles truncate a multiplier, so their exact return is NOT the flat
nominal 1.00 % / 99.00 % that tiles and rules pages used to print. `publishedEdge()` in `@gp/shared/fair` is the ONE source for every
surface: Pool Dice RTP 98.99–99.00 % (edge 1.00–1.01 %) · Vault Sweeper 98.28–99.00 % (edge up to 1.72 %: 1 mine after 4 gems) ·
High Card 98.46–99.00 % per call (edge up to 1.54 % per call) · Pool Keno 98.65–99.00 % per table (edge up to 1.35 %) · Pinfall
98.98–99.02 % per board · Twenty-One ≈ 0.50 % with basic strategy (an approximation: it depends on the player's decisions) · every other
title exactly its nominal figure. The ranges are the exact enumerations of `test/fair/rtp.test.ts` and `packages/shared/test/fx19-games.test.ts`,
rounded OUTWARD. `GET /games` and `GET /games/{slug}` keep `houseEdgePercent` / `rtpPercent` (the nominal figures; no field changes shape) and
add `edge { nominalHouseEdgePercent, nominalRtpPercent, minHouseEdgePercent, maxHouseEdgePercent, minRtpPercent, maxRtpPercent, kind, display,
label, detail }` (also under `play`); `edgeLabel` is now the range ("1.00–1.72% house edge"), and the admin configuration page reads the same
text. No paytable, multiplier or limit was changed: this is wording. Nothing is called "certified": no external certificate is on record.

**High Card and the card limit (verify5 games#0).** The run keeps the 52-card fresh-deck draw with a **200-card limit** (`HILO_RULES.maxCards`).
Before, a run that reached the limit could neither skip (refused) nor make a call that did not settle it, and the only exit was a cash-out
the player might not be allowed to take (no gem yet); the round stayed open for ever. Now the limit refuses **SKIPS only** (`409
ACTION_NOT_ALLOWED`, "Card limit reached — skipping is closed, make a call or cash out"): a **call** (higher / lower or same) and a
**cash-out** are never limited by the card count, so the run can always end — a wrong call loses the stake, a right call continues, and a
cash-out pays the run multiplier. (The provable-fairness byte stream is unbounded, so card 201 and later are derived exactly like the first
200 and verify the same way.) The public round state adds `cardsDrawn`, `maxCards` and `skipAllowed` so the client can disable Skip. A run with
no call yet stays refused for a cash-out as before (no gem to cash). Owner decision (listed in §9, taken the stricter way): the limit closes
the free action, it does not settle the run for the player.

## 4. Orbit Rush (crash)

- **Hash chain**: a chain of 10,000 seeds from a secret terminal seed (`crash_chains`, encrypted): `seed[i−1] =
sha256(seed[i])`; `seed[0]` is the public chain commitment. Round i uses `seed[i]`; its commitment `sha256(seed[i])`
  is shown when betting opens; the seed is revealed when the round crashes (`GET …/rounds/:n/verify` checks
  seed → commitment → chain commitment).
- **Crash point**: `stream = ByteStream(serverSeed = seed[i], clientSeed = chain salt (public), nonce = 0)`;
  `uniformInt(0, 99) = 0` → **1.00× instant crash (exactly 1 in 100 rounds)**; otherwise `H = nextU52()`,
  `crash = floor(100·2⁵² / (2⁵² − H)) / 100`, capped at **1,000.00×**. ⇒ `P(crash ≥ m) = 0.99 / m` for every target
  m ≥ 1.01 (RTP 99.00 % whatever the cash-out). About 1.98 % of rounds _show_ 1.00× (the 1 % instant crashes plus
  rounds that bust before 1.01×).
- **Phases**: `betting` 10 s → `running` (server-authoritative curve `m(t) = floor(100·e^(0.1117·t))/100`, t in s,
  100 ms frames, decimal.js) → `crashed` (4 s pause) → next round. Bets only in the betting window (one per player
  per round); `409 ROUND_NOT_OPEN` otherwise.
- **Cash-outs**: manual = current server frame multiplier; **auto cash-out runs on the server** at exactly the target
  (also after a disconnect); at the 1,000.00× cap every open bet is cashed out at the cap.
- **Loop**: `CrashEngineService.tick(now)` is the only state transition. With `JOBS_ENABLED=true` it runs every 100 ms
  on one replica (Redis lease `gp:crash:leader`); tests pin `GameClock` and call `tick()` manually.
  `CRASH_LOOP_ENABLED=true` runs the loop without the BullMQ workers (unset = follows `JOBS_ENABLED`).
- **History & statistics (read-only, CR-05)**: `GET /games/orbit-rush/rounds` items carry `players`, `wagered`,
  `paidOut` (DEMO credits) with optional `from` / `search` (round "CR-55102"); `GET /games/orbit-rush/stats?period=`
  `24h|7d|30d` returns count, median (expected 1.98×), share reaching 2.00× (expected 49.50 %), highest crash and the
  distribution in 6 buckets next to the published expectation (34.00 · 16.50 · 29.70 · 9.90 · 8.91 · 0.99 %);
  `GET /games/orbit-rush/bets` adds `summary` (bets, wagered, returned, net, wins, losses, best cash-out).
- **"Won" is decided by NET, like every other title (verify5 games#1).** A manual cash-out at exactly 1.00× (an instant 1.00× round) pays
  the stake back (net 0.00, "Bet back"); before, ANY cash-out counted as a win (`wins`, `result=win`), so a bet that returned its stake was
  shown and counted as won. `GET /games/orbit-rush/bets` now filters and counts by net: `result=win` · `outcome=win` (payout > stake) ·
  `result=lose` · `outcome=lose` (the bet crashed) · `outcome=push` (cashed out at exactly the stake); the page AND the summary use the same
  predicate, `summary.wins` / `summary.losses` follow it and `summary.outcomes { win, lose, push }` splits every settled bet. Every bet view
  adds `result: 'open' | 'win' | 'bet_back' | 'lose'`. The engine's multiplier and payouts are unchanged.

## 5. API contract

`player` = Privy / DEV MOCK bearer. New bets / rounds use `GAMING_POLICY` (onboarded, permitted region, not
self-excluded, no `gaming_blocked` / `account_suspended`); continuing an open round (hit / stand / reveal / cash out)
needs an onboarded, non-suspended player, and stake-adding actions (double, split, insurance) re-check self-exclusion.
Every write takes an `idempotencyKey` (replay → same response + `"replayed": true`; same key, different body →
`409 IDEMPOTENCY_CONFLICT`). Bet writes are also throttled per IP (`GAMES_BET_THROTTLE_LIMIT`, default 600/min).
Amounts are DEMO credit decimal strings. Optional `currency` must be `"DEMO"` (anything else → 403).

| Method   | Path                                                          | Auth            | Description                                                                                                                                                                                                                                                                                      |
| -------- | ------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET      | `/games` · `/games/{slug}`                                    | public          | Catalogue; playable games carry `play: { playable, kind, mode, currency: 'DEMO', creditsLabel, fee: '0.00', minBet, maxBet, tableMax, maxPayout, houseEdgePercent, rtpPercent, rulesVersion, rules[] }`                                                                                          |
| GET      | `/games/credits`                                              | player          | `{ currency, label, cashValue: false, balance, startingBalance, fee, reset: { to, cooldownMinutes, lastResetAt, availableAt, available }, session: { startedAt, durationSeconds, bets, wagered, returned, net, today: { bets, wagered, returned, net }, realityCheck, blockedReason }, notice }` |
| POST     | `/games/credits/reset`                                        | player          | Reset to 1,000.00 (once per hour; audited)                                                                                                                                                                                                                                                       |
| GET      | `/games/{slug}/seeds`                                         | player          | `{ active: { serverSeedHash, clientSeed, nonce, … }, revealed: [{ serverSeed, … }] }`                                                                                                                                                                                                            |
| POST     | `/games/{slug}/seeds/client`                                  | player          | `{ clientSeed }` → `{ revealed, active }`                                                                                                                                                                                                                                                        |
| POST     | `/games/{slug}/seeds/rotate`                                  | player          | → `{ revealed, active }`                                                                                                                                                                                                                                                                         |
| POST     | `/games/{slug}/bets`                                          | player · gaming | Instant games: `{ stake?, params, currency?, idempotencyKey }` → bet view + `balance`                                                                                                                                                                                                            |
| GET      | `/games/{slug}/bets`                                          | player          | My bets (paginated) + `summary { bets, wagered, returned, net, wins, losses, outcomes { win, lose, push }, landed? }`; optional filters `from`, `to`, `result=win\|lose`, `pick=heads\|tails` (Double Side), `outcome=win\|lose\|push\|blackjack\|bust\|split_double` (net result; the last three Twenty-One only), `search` (ref or nonce) apply to page and summary |
| GET      | `/games/bets/{id}` · `/verify`                                | player          | One bet · verification bundle (`verify { serverSeedHash, serverSeed                                                                                                                                                                                                                              | null, clientSeed, nonce, stake, params }`, `revealed`, `recomputed`, `matches`) |
| GET      | `/games/twenty-one/hands/current`                             | player          | Open hand (reconnect) or `null`                                                                                                                                                                                                                                                                  |
| POST     | `/games/twenty-one/hands`                                     | player · gaming | `{ stake, idempotencyKey }` → hand (may settle at once: naturals / dealer blackjack)                                                                                                                                                                                                             |
| POST     | `/games/twenty-one/hands/{id}/action`                         | player          | `{ action: hit                                                                                                                                                                                                                                                                                   | stand                                                                           | double                   | split | insurance, accept?, idempotencyKey }` |
| GET/POST | `/games/vault-sweeper/rounds[/current]`                       | player          | Start `{ stake, mines }`; `/{id}/reveal { tile }`; `/{id}/cashout`                                                                                                                                                                                                                               |
| GET/POST | `/games/high-card/rounds[/current]`                           | player          | Start `{ stake }`; `/{id}/action { action: higher_or_same                                                                                                                                                                                                                                        | lower_or_same                                                                   | skip }`; `/{id}/cashout` |
| GET      | `/games/orbit-rush/state`                                     | public          | Live round (commitment, phase; crash point only after the crash), multiplier, live bets, last 20 crash points                                                                                                                                                                                    |
| GET      | `/games/orbit-rush/rounds` · `/{number}` · `/{number}/verify` | public          | Crashed rounds · one round · public verification                                                                                                                                                                                                                                                 |
| POST     | `/games/orbit-rush/bets`                                      | player · gaming | `{ stake, autoCashOut?, idempotencyKey }` (betting window only)                                                                                                                                                                                                                                  |
| POST     | `/games/orbit-rush/bets/{id}/cashout`                         | player          | Manual cash-out at the current server multiplier (response = final bet state)                                                                                                                                                                                                                    |
| GET      | `/games/orbit-rush/bets` · `/bets/current`                    | player          | My crash bets · my bet in the live round                                                                                                                                                                                                                                                         |

**Bet view** (instant and stateful): `{ id, ref ("D-10482"), game { slug, name }, status (active|settled), stake, payout,
net, multiplier, win, fee: '0.00', params, outcome, fairness { seedPairId, serverSeedHash, clientSeed, nonce, revealed },
rulesVersion, currency: 'DEMO', createdAt, settledAt, isDemo }`; stateful games add `round` (public state: the dealer's
hole card and the mine positions stay `null` until the round is settled) and `balance`.

**Instant `params` per game**: dice `{ target: '50.50', condition: 'over'|'under' }` · coinflip `{ pick: 'heads'|'tails' }` ·
roulette `{ bets: [{ type, numbers?, amount }] }` (stake = Σ amounts; `stake` may be omitted) · skyline
`{ target: '2.00' }` · fortune-ring `{ risk, segments }` · keno `{ picks: number[], risk }` · pinfall `{ rows, risk }`.

**Errors**: rule violations `400 BAD_REQUEST` with `details.reason` (`OUT_OF_RANGE`, `INVALID_PARAMS`, `INVALID_STAKE`,
`BET_BELOW_MIN`, `BET_ABOVE_MAX`); illegal round actions `409 CONFLICT` (`ACTION_NOT_ALLOWED`, `ROUND_OVER`,
`ROUND_IN_PROGRESS`, `ALREADY_BET`, `NOT_RUNNING`, `REALITY_CHECK_DUE`); `422 INSUFFICIENT_FUNDS` (`details { currency:
'DEMO', available, required, shortBy }`); `422 RG_LIMIT_EXCEEDED`; `403 SELF_EXCLUDED`; `451 GEO_RESTRICTED`;
`403 REAL_MONEY_DISABLED`; `409 ROUND_NOT_OPEN` (crash betting closed); `429 RATE_LIMITED` (reset cooldown).

### socket.io namespace `/crash`

| Direction       | Event                         | Payload                                                                                                                        |
| --------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| server → client | `crash:snapshot`              | on connect and after `crash:subscribe`: same as `GET /games/orbit-rush/state`                                                  |
| server → client | `crash:phase`                 | round entering `betting` / `running` (no crash point)                                                                          |
| server → client | `crash:tick`                  | `{ roundId, number, multiplier, elapsedMs }` every 100 ms frame                                                                |
| server → client | `crash:bet` · `crash:cashout` | `{ roundId, bet: { id, ref, player, stake, autoCashOut, status, cashOutMultiplier, payout, cashOutKind } }`                    |
| server → client | `crash:crashed`               | round with `crashPoint`, `seed`, `crashedAt`, `nextRoundAt`                                                                    |
| client → server | `crash:bet`                   | `{ stake, autoCashOut?, idempotencyKey }` (handshake `auth.token` = player token) → ack `{ ok, bet }` / `{ ok: false, error }` |
| client → server | `crash:cashout`               | `{ betId, idempotencyKey }` → ack                                                                                              |

## 6. Responsible gaming (server-side)

- Cooling-off and self-exclusion block every new bet / round (`403 SELF_EXCLUDED`), re-checked inside the bet
  transaction; balance, history and verification stay readable.
- Daily play-time limit, session-length limit and quiet hours block new bets (`422 RG_LIMIT_EXCEEDED`, `details.type`).
- **Reality checks only between bets**: when a reminder is due and "pause game" is on, the next bet is refused with
  `409 { reason: 'REALITY_CHECK_DUE', dueAt }` until the player answers it (`POST /responsible-gaming/reality-check/ack`);
  a round in progress is never interrupted.
- The player's **loss limit also applies to DEMO play, counted separately in DEMO credits** (stakes − returns in the
  period, never mixed with USDT usage): `422 RG_LIMIT_EXCEEDED { type: 'loss', currency: 'DEMO', … }`. The
  participation (spend) limit stays USDT-only (decision, see §9). The check also holds for a stake **added** to an open round
  (a Twenty-One double or split).
- **A stake added to an open round meets the same controls as a new round (verify5 games#2).** A Twenty-One `double`, `split` or an ACCEPTED
  `insurance` takes new credits from the balance, so inside the action's transaction it now re-checks, in this order: self-exclusion /
  cooling-off (`403 SELF_EXCLUDED`) → a `gaming_blocked` restriction (`403 FORBIDDEN`, `details.restriction: 'gaming_blocked'`) → the request
  location and the declared country (`451 GEO_RESTRICTED`; an internal caller with no request fails closed) → the loss limit (`422
  RG_LIMIT_EXCEEDED`). A `stand`, a `hit` or a declined insurance, which add no stake, still work for a player who became restricted mid-hand, so an open hand can
  always be finished; nothing is settled for them. (`GeoService.assertPermitted(req, declared, db)` takes the transaction client: a second
  pool connection inside a transaction would deadlock the pool, see DEPLOY.md.)
- **The loss limit holds across different games (verify3 money#0).** Same-game bets were already serialised by the seed-pair row
  lock, but parallel bets on *different* games each read the committed loss before any of them committed. Every game
  transaction (instant bet, Twenty-One / Vault Sweeper / High Card open and each step, Orbit Rush bet) now takes the player's
  **RG advisory lock** (`ResponsibleGamingService.lockUser`, the lock deposits and pool entries use) first — `GamesPolicyService.lockPlayer`,
  and `assertCanPlay` / `assertCanAddStake` take it themselves. **Lock order of a DEMO bet:** RG advisory lock → shared Orbit Rush
  round row / seed pair / Twenty-One bet row → `demo_credit_accounts` row → audit-chain lock. Promotions payouts take
  `promotions:<user>` advisory lock → promo / vip rows → account row → audit and never an RG lock or a seed pair, so the two orders
  cannot form a cycle. Proven by `test/games-loss-limit.e2e-spec.ts` (limit 15.00, five parallel 10.00 bets on five games accept
  exactly one, three runs; a Twenty-One double racing another game's bet is held to the limit; the policy blocks on the RG lock;
  a parallel stress of bets + daily / rakeback / VIP claims + credit reset has no 5xx) and `test/grant-lock-order.e2e-spec.ts`.
- Auto-play is a client feature: it needs an unticked confirmation + a stop-loss, never raises the bet after a loss, and
  every round it places is an ordinary bet that passes all of the checks above (a due reality check stops it).
- `GET /games/credits` → `session` feeds the RG/Session Bar (session time from the RG session, session net in DEMO
  credits).

## 7. Admin

Two parts: the **read-only monitoring** endpoints below (since the engine) and the **Game Management console** of §7.1, which adds
configuration and status REQUESTS (four-eyes) on top of them. Nothing in either part can choose, edit or settle an outcome.

**Read-only monitoring.** `games.read`: `GET /admin/games/overview` (per game 24 h / 30 d: bets, wagered, returned, **measured vs published RTP**,
open rounds, limits) · `GET /admin/games/bets?game=&userId=` · `GET /admin/games/orbit-rush/rounds` (the live round
never shows its crash point). Responses carry `controls: 'none'`. There is no endpoint to set, edit, re-roll or bias an
outcome, change odds per player, or adjust DEMO balances (e2e asserts such paths are `404`).

### 7.1 Game Management console (ADM-G1…G7, key `adm-games`)

Seven real screens under `/admin/games/*` (web: `src/components/admin/games/*`; API: `src/modules/admin-games`, controller
`admin/games`; contracts in `@gp/shared/schemas` → `admin-games.ts` and `@gp/shared/fair` → `config.ts`):

| Screen | Route | What it does |
| ------ | ----- | ------------ |
| G1 Games list | `/admin/games` | the 33-title catalogue (11 engine titles + catalogue-only ones; Global Pool is shown but managed in Global Pool Management) with live status, the PUBLISHED house edge (Pool Dice / Pinfall / Keno as their exact RTP range, Twenty-One as `≈ 0.50 %` with basic strategy), limits in force, 24 h players, config version and status; filters, search, CSV export of the list. A title without an engine (the 21 catalogue-only entries; Global Pool is managed separately) shows a dash instead of an edge and no provider: nothing is invented for it |
| G2 Configuration | `/admin/games/config?game=` | current vs proposed limits checked against the engine bounds, immutable version history, the open four-eyes request with approve / reject / withdraw, the engine's published maths shown read-only |
| G3 Game status | `/admin/games/status` | engine checks that say what they query (Orbit Rush round activity in the last 60 s, seed chain, unsettled bets and idle rounds, player seed pairs with a stored commitment), "accepting new bets" per title (not an uptime figure), one card per title, pause / resume / maintenance-window requests (four-eyes; the server refuses NEW bets while one is in force) |
| G4 Statistics | `/admin/games/stats` | wagered, GGR, realised vs published edge (z-test on exact sums), Pool Dice roll histogram (χ²), Orbit Rush crash distribution, per-title table, CSV export |
| G5 Round management | `/admin/games/rounds` | monitor only: open rounds, the live Orbit Rush multiplier curve (public data — never the crash point), the seed COMMIT (hash), an audited note (it writes to the audit log only: there is no Compliance queue and nobody is notified; at most 10 per admin per 10 minutes, counted and written under a per-admin lock so parallel requests cannot exceed it) |
| G6 Game history | `/admin/games/history` | append-only record of every bet (instant, stateful, crash) with filters, the bet's proof and an API re-derivation; CSV export |
| G7 Provably fair logs | `/admin/games/pf-logs` | seed commitments, rotations, reveals and round commit / reveal events; a re-derivation sample; a verify-by-reference tool; the Global Pool VRF requests (read-only) |

**What an admin can change — and nothing else.** Per engine title: minimum and maximum bet (per spot for roulette, plus a
table maximum), offered / not offered, extra blocked regions (on top of Compliance's rules, never fewer), a status
(pause new bets, resume, a maintenance window ≤ 24 h). The rules text / `rules_version` is NOT an editable setting in this build (it is the
engine's own published value; every bet keeps the `rules_version` it was placed under, and the screens show the config version in force at
bet time). Values are
bounded by the engine's hard limits (`gameSettingsBounds` = the engine's published limits), so a version can only narrow. There is
**no** admin function that chooses, edits, re-rolls or biases an outcome, seed, crash point, card, winner or payout, that
changes a house edge, paytable or timing, that settles a round by hand, or that edits a settled bet; those paths answer
`404` (covered by `test/admin-games.e2e-spec.ts`). Unrevealed server seeds are never selected (`server_seed_enc` is never
read by the module) and never returned.

**Versioning and four-eyes.** Every change is a new immutable row (`game_config_versions`, append-only trigger); who and
when it became effective is an append-only activation (`game_config_activations`); status changes are append-only
`game_status_events`. Lifecycle lives in `admin_approvals` (pending / approved / rejected / cancelled / expired, 24 h TTL),
so the same request appears in the four-eyes inbox (modules "Games"). Proposing needs `games.configure` + reason + MFA; a
DIFFERENT admin with `games.configure` approves with their own reason + MFA (self-approval is `403 self_approval`); one open
request per game; a stale base version is `409 STALE_BASE`; an unchanged request is `400 NO_CHANGE`. Approval activates the
version in the same transaction as the audit entry (`games.config.requested|applied|rejected`, `games.status.*`,
`games.request.withdrawn`, `approval.expired`, `games.round.flagged`, `games.exported`; hash-chained). The effective configuration is the
highest activation whose `effective_from` has passed. It applies to bets placed after approval; a bet already accepted
and a round in progress keep the terms (and `rules_version`) they were placed under — a pause never cancels, alters or
re-runs a bet.

**"Not offered" and the global switch refuse NEW stakes only (fx12, power#0 / power#1).** `enabled: false` in the configuration in force means "not offered": the lobby hides the
tile and a NEW bet / round / hand answers `503 GAME_DISABLED` (this branch used to be unreachable: the approval mirrored `enabled` into the catalogue flag `games.enabled` and the
engine's `gameRow` answered 404 first). The mirror is gone: `games.enabled` is the catalogue's own flag again (a retired title is gone everywhere) and the configuration is the single
source. For a "not offered" title `GET /games/{slug}` answers 200 with `play.availability.state = 'disabled'`, and the player's own routes keep working — bet history
(`GET :slug/bets`), seeds (`GET/POST :slug/seeds[/rotate]`), open-round recovery (`GET …/current`), reveal, cash-out, stand and verify — so an accepted round can always be found, finished
and checked. The S6 flag `games.simulation.enabled` ("Switch off Games") is enforced at the same gate: with it off EVERY new stake answers `503` `details.reason = GAMES_PAUSED`; nothing else
changes (`GET /games*` reports `availability.state = 'paused'`). Open question for the owner: whether a player should keep access to the existing rounds of a switched-off title — we keep reads
and finishing open rounds and refuse only NEW stakes.

**The global switch is read on the transaction's own connection, and the console says so (fx14, verify3 power#0 / power#2).** The S6 flag is read by the ONE gate every stake route calls
(`GameConfigService.assertAcceptsNewBets(slug, where, now, tx)`) through `FeatureFlagsService.isEnabled(key, tx)`: a cache refresh runs on the connection the bet transaction already holds. Reading it
through the root client from inside the transaction (fx12's first version) needed a SECOND pool connection, so a burst of about 2.5× the pool size right after the 15 s flag cache expired held every
connection and failed with `500` after the pool timeout. `test/fx14-pool-burst.e2e-spec.ts` boots the API with a pool of 4 (a burst of 16 bets with cold caches, with the switch on and off) and with a pool
of ONE connection (every stake route settles with every cache cold). While the switch is OFF the Game Management console no longer says "live": G1 / G3 / G5 show `Paused · global switch`
(`state: 'paused_global'`), `acceptingNewBets` 0, a `banner` and a `global_switch` check; the console still cannot flip it.

**Enforcement is server-side, inside the bet transaction.** `GameConfigService.assertAcceptsNewBets` / `assertStake`
run in `BetsService.placeInstant`, the Twenty-One / Vault Sweeper / High Card open paths and the Orbit Rush bet (REST and
socket). Refusals are typed: `503 SERVICE_UNAVAILABLE` with `details.reason` `GAMES_PAUSED | GAME_DISABLED | GAME_PAUSED |
GAME_MAINTENANCE` (+ `until`), `451 GEO_RESTRICTED` (`GAME_REGION_BLOCKED`), `400` with `details.reason`
`BET_BELOW_MIN | BET_ABOVE_MAX`, `limit`, `source: 'game_config'`, `configVersion`. **Both locations are checked in the bet
transaction** (fx8): `assertAcceptsNewBets(slug, { declaredCountry, request })` receives the HTTP request itself, so the request
location (`x-country`, trusted only with `TRUST_PROXY`) is compared with the title's switched-off regions exactly like the
declared country — no URL spelling can route around it (Express answers `/GAMES/…`, `/Games/…/Bets` and a trailing slash with the same
handler; a doubled leading slash is a 404 that never reaches a controller). The global edge guard (`GameRegionGuard`) is only an
EARLY refusal for the same rule, on the normalised path. `GET /games/:slug` returns the limits in force, the `configVersion` and an
`availability` object for the player UI.

**The status reading and its limits (fx16, verify4 power#1 / power#5).** The status of a title is read from `game_status_events` as the ONE event in force (the latest that has started; a maintenance window that is over is skipped, so the state falls
back to the one before it — a pause that came earlier is still a pause) and the NEXT window that has not started — two `DISTINCT ON` queries for all titles, used by the gate (`assertAcceptsNewBets`), the lobby list (`all()`) and the console, so
the three always agree. The first version read the 50 newest events by start time: with 50 or more windows scheduled ahead the pause in force was cut out, the gate answered "live" and a paused title took stakes while G1 said Paused
(reproduced with 55 events; the regression test seeds 60 windows plus a pause and gets `503 GAME_PAUSED`). A maintenance window may start at most 90 days ahead and a title may have at most 10 windows waiting to start
(`409 TOO_MANY_WINDOWS`, checked when the request is made and again inside the approving transaction). The in-process cache has a generation counter: a read that began before `invalidate()` never puts its older rows back, so "applies at once on
the instance that approved it" no longer holds only within the 2 s bound. Database: `game_status_events` and `game_config_activations` can only be committed together with an APPROVED request decided by a different admin in the same transaction
(migration `20261203190000_game_four_eyes_flag_audit`; tamper-evident, not tamper-proof).

**Multi-instance staleness (documented, accepted).** `GameConfigService` keeps the configuration and status of each title in a
2-second in-process cache per API instance; an approval invalidates the cache of the instance that served it at once, other
instances read the new version up to 2 s later. So for at most ~2 s after an approval another instance can still accept a bet
under the old limits or status (a pause never alters a bet that was accepted, so nothing wrong can be booked), and
`proposeConfig` on that instance can pass the `STALE_BASE` check — the activation re-checks the base version, so a stale proposal can
never apply. A Redis pub/sub invalidation would remove the window (owner question; DEPLOY.md lists it for multi-instance setups).

**Twenty-One: the configured limits bound the OPENING stake only (documented, OWNER DECISION — behaviour unchanged, listed again by fx16 / verify4 power#3).** The configuration gate is called where a stake STARTS a hand or a round, and nowhere else:

| Route | `assertAcceptsNewBets` (switch, enabled, pause, maintenance, region) | `assertStake` (min / max / table max) |
| ----- | ----- | ----- |
| `POST /games/{slug}/bets` (instant titles, Pool Roulette per spot and per table) · Orbit Rush bet (REST + socket) | yes | yes |
| `POST /games/twenty-one/hands` (opens a hand) · `POST /games/vault-sweeper/rounds` · `POST /games/high-card/rounds` | yes | yes (the opening stake) |
| Twenty-One `action` **double**, **split**, **insurance** | **no** | **no** |
| Vault Sweeper / High Card step, cash-out, reveal, settle, history, seeds, verification | no (no stake is added) | no |

So a configured `maxBet` of 100.00 bounds the opening stake, not the hand: a split plus a double can put up to 4× the opening stake at risk, and a title that is paused, disabled, switched off by S6 or region-blocked still takes the added stake of a hand
that was already accepted ("an accepted hand can always be finished"; the player's loss limit and self-exclusion ARE re-checked for every added stake). This is the documented rule, not an oversight, but whether it is the
RIGHT rule is a product decision: **owner question — should double / split be held to the configured maximum (on the hand total), and refused while the title is not offered?** The G2 page of the admin console should say "limits apply to the opening
stake" next to a Twenty-One configuration (handed to the web owner).

**RBAC.** `games.configure` is now policy `REASON_MFA_4EYES` (was reason + MFA), and the Compliance role gains
`games.read` + `games.configure` (migration `20261203090000_admin_games`; the shared matrix is the source; the catch-up migration
`20261203130000_admin_rbac_catchup` repeats the grants idempotently for databases seeded before wave 3). Status and
history screens need `games.read`; exports need `games.read` + `reports.export` (+ reason, watermark, hash, audit entry; handles
masked, the `pf_logs` file included). **Flagging a round for Compliance appends a row to the hash-chained audit log, so it is a
write**: `games.configure` (never `games.read`), reason only, at most 10 per admin per 10 minutes (fx8).

**Deviations from Figma (all labelled in the UI).** Amounts are DEMO credits with no cash value, not USDT; the frames'
fabricated figures, incident numbers, version numbers (v14 / CR-0418) and "licence schedule" bounds are not replicated
(bounds are the engine's own limits, references are `GC-0001` / `GS-0001`); the Status page shows real engine checks, not
invented uptime / p95; G7 has no "player verified" counter (the app does not track one) and instead shows a re-derivation
sample made by the API.

## 8. Data model (additive migration `20261128190000_games_engine`)

`demo_credit_accounts`, `demo_credit_entries`; `game_sessions.server_seed_enc` (+ partial unique index: one active pair
per player and game); `game_results` extended (user_id, game_id, ref_number, status active|settled, multiplier, currency
'DEMO', params, state, rules_version, idempotency_key, settled_at; partial unique index: one active round per player and
game); `crash_chains`, `crash_rounds` (one live round at a time), `crash_bets`.

**Database guards on game history (verify5 games#4, migration `20261204090000_db_guards_wave4`).** Until this migration only
`demo_credit_entries` had the append-only triggers; the rest was "append-only" because no route edits it. Now a BEFORE UPDATE / DELETE row
trigger and a TRUNCATE guard (the `gp.allow_truncate` opt-in of every sibling table) protect `game_results`, `crash_rounds`, `crash_bets` and
`crash_chains`, each allowing exactly the engine's own transitions and nothing else:

| Table | Allowed | Refused |
| --- | --- | --- |
| `game_results` | INSERT; UPDATE of `state` / `stake` while `active`; ONE `active → settled` UPDATE (payout, multiplier, outcome, `settled_at`) | any change to the identity or the published inputs (user, game, nonce, params, rules version, idempotency key), any UPDATE of a settled row, a payout on an open round, DELETE, TRUNCATE |
| `crash_rounds` | `betting → running → crashed`; the seed, crash point and time are written WITH the crash | an earlier reveal of the seed / crash point (no early reveal), a change to the commitment, number or timing, any UPDATE of a crashed round, DELETE, TRUNCATE |
| `crash_bets` | `active → cashed_out | lost`, once | a change to stake or target, a payout on an open bet, a lost bet that pays, any UPDATE of a final bet, DELETE, TRUNCATE |
| `crash_chains` | `next_index` grows; `active` goes `true → false` | a change to commitment, salt, sealed seed or length, going back, reactivating, DELETE, TRUNCATE |

**Why `stake` may change while a `game_results` row is `active` (fx24, wave-4 re-verification, runner#15).** The engine needs it: a Twenty-One double, split or accepted
insurance adds stake to the OPEN round (`StatefulGamesService.step`: the extra stake is debited from the credits and the new total is written to `stake` in the same
transaction, after the loss-limit and restriction checks). The guard therefore allows an UPDATE of `state` / `stake` on an `active` row, and it is the one statement that a stray
`UPDATE` as the application role can still run against these tables (DEMO credits only; the payout, multiplier, outcome and `settled_at` of an open row, and every change to a
settled row, are refused). Freezing the stake after the first state change would break double / split; the open owner decision (docs/API.md, fx24) is whether to leave it, or to
allow the stake only to grow together with a matching credits debit.

**What this is, and is not.** It guards against ordinary writes: the API, a script or a stray `UPDATE` / `DELETE` now fails loudly
(`GP_APPEND_ONLY`, SQLSTATE 23514). It is NOT a defence against the table owner (the application role owns the tables and can disable a
trigger, see docs/API.md "what is and is not enforced"). The DEMO seed that replaces its own legacy rows (`prisma/seed-history-flips.ts`) and the
test helpers (`tamperGameResults`) switch the guard off INSIDE one transaction and on again before the commit; there is no setting that turns it
off for a session. Existing rows are not re-checked. Tests: `test/fx19-db-guards.e2e-spec.ts` (every refused statement per table, the engine's
own paths unchanged).

## 9. Decisions and open points (for the owner)

1. **DEMO credits instead of USDT** in every game (owner instruction): the Figma game frames show USDT amounts from the
   wallet; the web mirrors the layouts but shows DEMO credits.
2. **Pool Dice multiplier truncated to 4 dp** (`99 ÷ 50.50 = 1.96039…` → **1.9603×**; Figma decision #34 shows
   1.9604×). Truncation guarantees the published 1.00 % edge is never undercut.
3. **Pool Dice win chance 0.01–98.00 %** (decision #34 / DI frames); the PUB-04 copy says 1–98 % — align the copy.
4. **Twenty-One minimum bet 1.00** (BJ frames); PUB-04 says 0.10 — align one of them. A "pair" for splitting = two
   cards of the same value (e.g. K + Q).
5. **Pinfall / Keno / Fortune Ring tables** other than the designed ones (16·Medium, 6-pick Classic, Medium·30) were
   generated for these games with exact RTP ≤ 99.00 % and are published in code; the designers' Pinfall 16·Medium board
   returns **99.016 %** (edge 0.98 %) and is kept as designed — change 100× → 94× to bring it under 99 % if wanted.
6. **High Card edge per call** (1 % on every call, GM-08 copy) — a run of k calls returns 0.99ᵏ.
7. **Mines / High Card max payout 100,000.00** per bet (GM-03 copy; applied to High Card for consistency).
8. **RG**: loss limit applies to DEMO play in DEMO credits; participation limit does not (USDT spend only); a due reality
   check blocks the next bet (protective).
9. Crash bets live in `crash_bets` (no per-player seed pair), so `/history/game-rounds` (rg-history module) lists the
   seed-pair games only; the Orbit Rush history is `GET /games/orbit-rush/bets`.
10. **High Card at the card limit (verify5 games#0; stricter reading taken).** At 200 cards the run refuses SKIPS only and keeps calls and
    the cash-out open ("bet back" = the player can always end it). The alternative — settle the run automatically at the limit and pay the
    current multiple — would make the house decide when a player's run ends. Which is preferred is an owner decision.
11. **Twenty-One double / split versus `maxBet` (open since verify4).** The configured `minBet` / `maxBet` bound the OPENING stake; a double or
    split can take the hand's total above `maxBet`. Stake-adding actions now meet the same RG, restriction and
    region checks as a new hand (§6) and the loss limit, but not a per-hand cap on the total. Whether `maxBet` should bound the total is an owner
    decision.
12. **A dedicated games seed encryption key with a key id (verify5 games#7).** Backlog, not built: see §2. Needs the owner's key-management
    decision (where the key lives, who rotates it).
