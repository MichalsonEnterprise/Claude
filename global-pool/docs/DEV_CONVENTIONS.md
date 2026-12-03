# GLOBAL POOL — Development conventions (brief for every coding agent)

Repository: `/home/user/Claude` (branch `claude/keen-wozniak-q8eb3p`). The platform lives in **`/home/user/Claude/global-pool/`** (pnpm workspace). The repo root contains an unrelated Vite landing page ("Tokenuj Metin2") — never modify it.

## Product guardrails (non-negotiable)
- **DEMO / testnet only.** A server-side feature flag `REAL_MONEY_ENABLED=false` (default) blocks any real-money path; mainnet RPCs/contract addresses are not configured. All seeded/mock data is DEMO and the UI shows the DEMO badge / DEMO bar exactly like Figma.
- Money is **never** a JS float: use `decimal.js` (shared helpers in `@gp/shared/money`) and Prisma `Decimal` (`@db.Decimal(38, 18)` for on-chain amounts, `@db.Decimal(20, 6)` for USDT ledger amounts). Format with `formatUSDT()` → `1,234.56 USDT`.
- **Fees:** platform fee **0.05 USDT per qualifying entry** is always its own line item, separate from the network fee. Entry price 10.00 USDT. Pool balance = Σ entry amounts; platform fees go to `fee_ledger`, never to the pool.
- **Balances:** Available / Locked / Pending / Owed are computed from an append-only double-entry ledger (never edited in place). The backend is NOT the authority for on-chain balances — chain state is read from RPC/indexer and reconciled.
- **Fairness / admin:** outcomes come only from verifiable randomness (Chainlink VRF v2.5 for the pool; commit–reveal seeds for games). No code path may let an admin edit results, choose winners, pay out arbitrarily, edit ledger rows or silently adjust balances. Sensitive admin actions require RBAC permission + reason + MFA re-auth (+ four-eyes approval where flagged) and always write an `audit_logs` row (hash-chained).
- **Compliance:** geo-restriction (configurable country list), age 18+, KYC levels, responsible-gaming limits (deposit/participation/loss/time, cool-down on increases, self-exclusion) enforced server-side. Consent checkboxes never pre-checked. No dark patterns: no fake timers, no fabricated wins presented as real, no VPN/geo-bypass hints, no hidden fees/odds, no obstruction of withdrawals or self-exclusion. Games run as non-monetary simulations until separately approved.
- Never commit secrets; use `.env.example`. Never use real/production wallets or keys; tests use Anvil/testnets and throwaway keys generated at runtime.


## Owner decisions (28 Nov 2026, answered in chat)
1. **Custody = hybrid.** Player funds live in platform balances: an append-only double-entry ledger with Available / Locked / Pending / Owed buckets. Deposits go to per-user deposit addresses, are detected by a chain watcher and credited after N confirmations. Withdrawals are queued with risk/AML checks, step-up 2FA and four-eyes approval for flagged cases. **Global Pool rounds are mirrored and drawn on-chain:** the pool contract records round commitments, requests Chainlink VRF v2.5, and settlement is verifiable. Entries are paid from the platform balance (network fee 0.00 for entries).
2. **MVP chain = Arbitrum Sepolia (chainId 421614)** for the pool contract, VRF and USDT deposits/withdrawals (test USDT). BNB Chain, Polygon, Ethereum and Solana stay in config as "coming soon" (disabled flags).
3. **Player auth = Privy.** Frontend: `@privy-io/react-auth` with email OTP, social logins and wallet login (incl. WalletConnect and embedded wallets); custom-styled to the GLOBAL POOL look. Backend: verify the Privy access token (ES256) with `@privy-io/server-auth` (env PRIVY_APP_ID, PRIVY_APP_SECRET, PRIVY_VERIFICATION_KEY); upsert the user by Privy DID (`privy_user_id` unique); sync linked email and wallets. First login runs an onboarding step that captures consents (18+, permitted jurisdiction, terms/privacy — never pre-checked; marketing opt-in separate) and country before any gaming or financial action. **No passwords for players.** Step-up 2FA (own TOTP + anti-phishing code) protects withdrawals, whitelist changes and security settings. **DEV MOCK:** when PRIVY_APP_ID is unset or PRIVY_MOCK=true, the web uses a mock auth provider and the API accepts locally signed dev tokens, so dev and e2e tests run offline. **Admins do NOT use Privy:** separate admin auth with email + password (argon2id) + mandatory TOTP.
   Figma impact: AUTH-01/03 show email+password. Implement the Privy flow in the same visual language: the email step then a 6-digit code (≈ AUTH-04), social/wallet options (≈ AUTH-02/09), and the onboarding consents from AUTH-01. Note deviations in your report.
4. **Code location = `global-pool/` in this repo** (confirmed).

## E2E helpers that write to the database (P4-E2E)
- **Proving specs must not self-skip because the shared dev database has no open round.** `apps/web/e2e/helpers/open-round.ts`
  exports `async function ensureOpenRound(): Promise<{ roundId: number }>` (`roundId` = the round NUMBER): specs call it in
  `test.beforeAll` (and `releaseEnsuredRounds()` in `test.afterAll`), then read the round with `currentRound(request)`.
  It makes the round the API serves as `current` (the open round that closes first) accept entries
  (status `open` and `opensAt ≤ now < closesAt`, ≥ 20 min to spare) through the same `rounds` rows the DEMO lifecycle uses and
  nothing else: an open round whose window is over / nearly over is extended (close = now + 12 h); with no open round the
  next `scheduled` one is opened; with neither, a new DEMO round is opened with the rules copied from the latest round
  (rules are immutable per round). It never creates results, winners, entries, randomness or ledger rows (the round's POOL
  ledger account appears with the first purchase, as for every round) and there is **no HTTP endpoint** for it.
- **Safety:** it writes only through `E2E_DATABASE_URL`, which MUST be set — a helper that WRITES has no default database
  any more (fx22, ds#11: the shared dev database used to be the silent default) — and only after `requireExplicitDatabase()` →
  `assertDemoDatabase()` (`e2e/helpers/db-guard.ts`, unit-tested): a local host, a database named `globalpool`, `globalpool_test`
  or `globalpool_<key>` (a name containing `prod` is refused), a URL with **no query string except Prisma's `schema=public`**
  (libpq lets `?host=` / `?hostaddr=` / `?port=` / `?dbname=` / `?service=` override the host and database the guard checked; fx26, re-verify
  webSkeptic#9) and `REAL_MONEY_ENABLED` not `true` in the runner's environment. A round the helper created is removed
  again by `releaseEnsuredRounds()` while nobody entered it (entered rounds stay: ledger rows are append-only); the shared
  seed round is only ever extended, never deleted. A spec that needs a round to count down to (the home hero of
  `fx20-public-wave4.spec.ts`, web#4) calls it in `beforeAll` and ASSERTS `status === 'open'` — it does not `test.skip` (fx26, re-verify
  webSkeptic#18 / runner#10); a test that skips itself on an empty database guards nothing.
- **Two API e2e suites on one Redis must not share a queue prefix (fx8, runner#16).** `test/setup-env.ts` defaults `BULLMQ_PREFIX` to `gp-test` but
  honours the environment: run each suite with its own `BULLMQ_PREFIX=gp-<key>` (and `REDIS_URL=redis://127.0.0.1:6379/<db>` — the env loader never
  overrides a variable that is already set). Use a separate `DATABASE_URL_TEST` too (the `_test` suffix is mandatory) and RECREATE that database before a
  full run: a reused one accumulates rows that break global-audit assertions.
- **The Anvil re-org tests (`test/chain.e2e-spec.ts`, deposit watcher) need a freshly created `_test` database** (fx11, truth#27 / runner#16): stale rows left
  by other e2e files make them fail. The two builder reports of wave 3 contradicted each other (one saw the two re-org tests fail on a stale `_test` database,
  the other said they fail "the same way when run alone"); the verification could not reproduce a failure on a fresh database — alone (13/13), after other
  files, on a dirty database with a stray confirming deposit — so the cause is most likely the environment (a reused database, or another suite on the same database / Redis
  prefix; unproven), not wave-3 code. Recreate the database (`dropdb … && createdb …`) before a full run and give every suite its own `BULLMQ_PREFIX` and Redis db.
- **Every reviewer / agent works in its OWN scratch directory with its OWN `DEMO_CREDENTIALS_DIR`** (fx12, pass-2 runner#11). A shared
  `/tmp/gp-<something>/creds` was overwritten by another agent's DEMO seed in the middle of a verification run: the admin passwords
  and TOTP secrets changed under the first Playwright run, and the diagnostic logins that followed locked an admin for 15 minutes
  (5 failed logins). Use `/tmp/gp-<key>/…` with your own key for scratch files, credentials, logs and screenshots, never a directory
  another run may seed into; run the DEMO seed only against your own database.
- **Four-eyes rows cannot be rewritten by a test any more** (fx12, power#7): migration `20261203170000_approval_payout_guards` puts a
  guard trigger on `admin_approvals` (DELETE / TRUNCATE refused; identity columns and existing payload keys frozen; only
  pending → decided; an approval needs a decider who is not the requester). A test that must backdate `created_at` or move
  `payload.expiresAt` uses `tamperApprovals(t.prisma, (db) => …)` from `test/helpers.ts` (the trigger is disabled and re-enabled
  inside ONE transaction). Production code never does that.
- **The pre-wave-3 RBAC matrix of `test/rbac-catchup.e2e-spec.ts` is a checked-in fixture** (`test/fixtures/role-permissions-662b583.json`,
  generated from `git show 662b583:global-pool/packages/shared/src/enums.ts`), not "today's matrix minus what the migration restores".
- **E2E hygiene rules of fx22 (and what is still SQL, fx26 re-verify webSkeptic#12 / #14).**
  - *One `test`.* Every spec imports `test` / `expect` from `e2e/helpers/test.ts` (directly or through `integration/_journey`): each page and each
    `browser.newContext()` starts as a returning visitor (cookie banner answered "Reject non-essential", 18+ confirmed). A spec that tests the banner or
    the gate opts out with `test.use({ firstVisit: true })`. Only `ds-tablet` and the `fx20-*` / `fx21-*` specs (other owners, their own consent / gate state)
    are exempt (`OWN_STATE` in `test/fx22-e2e-helpers.test.ts`); that test fails for any other spec that imports `@playwright/test` directly, `fx26-*` included.
  - *Database names.* A helper that WRITES calls `requireExplicitDatabase(process.env.E2E_DATABASE_URL)` (no default database; local host; `globalpool`,
    `globalpool_test` or `globalpool_<key>`; no `prod`; no query string except `schema=public`, because libpq lets `?host=` / `?dbname=` override what
    the guard read; `REAL_MONEY_ENABLED` not `true`). A spec that flips PLATFORM-WIDE state or writes fixtures calls `ownScratchDatabase()` /
    `requireScratchDatabase()`: only `globalpool_<key>`, never `globalpool`, `globalpool_test` or any `*_test`. Pure functions, unit-tested
    (`test/closeout-pass4-web.test.ts`, `test/fx26-db-guard.test.ts`).
  - *Scratch fixtures remove themselves.* `e2e/helpers/scratch-fixtures.ts` writes the one huge settled DEMO win `community.spec.ts` needs, for a FRESH
    player, and deletes exactly its own rows again inside ONE transaction that switches the append-only guard off and on (the shape of the `tamper*`
    helpers of the API tests); a crash is cleaned up by the next run.
  - *Limits are put back through the audited API, not SQL (fx26).* `restoreMaxBets` (`e2e/helpers/game-limits.ts`) WITHDRAWS a pending request of its own
    proposer (`POST /admin/games/requests/:id/withdraw`, the requester only, with a reason, audit action `games.request.withdrawn`), then restores the limit by
    a new request that a second admin approves with a fresh TOTP code. A pending request of ANY OTHER admin stops it with a message that names the game and the
    requester ("never edits the database"). Proven by `e2e/fx26-restore-max-bets.spec.ts` (needs the caller's scratch database, about 4 minutes) and
    pinned by `test/fx26-restore-max-bets.test.ts`.
  - *What is still SQL (honest list; none of it writes an outcome, a result, a balance, a bet, a ledger row or randomness).* `psqlWrite()` remains for:
    cancelling pending four-eyes requests a spec or an earlier run left (`ensureGameLive` in `helpers/game-status.ts`, `helpers/games-switch.ts`, the
    `beforeAll` of `admin-games.spec.ts`, `admin-compliance.spec.ts`, `fx15-admin-ui.spec.ts`, `fx22-admin-roles.spec.ts` — they cancel any approver's
    request of a kind, which the withdraw endpoint cannot do for requests of other admins); deleting the test's own geo rule or maintenance setting; disabling and
    re-enabling a DEMO admin or clearing a TOTP lock; DEMO fixture rows (`aml_alerts`, `deposits`, `withdrawals`, referral rows with `is_demo`) and one
    tampered marketing version that proves the delivery scanner. They need `E2E_DATABASE_URL` of the API under test and the guard above. Replacing the
    approval cancellations with the withdraw endpoint where the requester is one of the spec's own admins is open work, not done.
- Anything else that must be proven against a specific state (a low pool, a slow `/auth/account-status`, a withdrawals
  freeze) is stubbed in the browser (`page.route`, `page.clock`) — never by adding a back door to the API.
- Per-agent scratch database: `createdb globalpool_<key>`, `DATABASE_URL=… pnpm --filter @gp/api db:migrate:deploy`, then the
  DEMO seed with its credential files redirected (the seed rewrites `apps/api/.dev/demo-admins.json` / `demo-player.json`,
  which every agent shares and which lock an admin for 15 minutes after 5 failed logins) and run the e2e with
  `E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_<key>` and `E2E_ADMINS_FILE=<your redirected demo-admins.json>`
  (admin TOTP / passwords of that database; default: the shared `apps/api/.dev/demo-admins.json`). The QA crawler
  (`apps/web/scripts/qa-crawler.mjs`) reads the same variable, plus `QA_CRAWL_OUT` for its output directory.

## Database connections inside a transaction (fx14, verify3 power#0)
- **Never touch the root `PrismaService` (or any service that defaults to it) from inside a `prisma.tx(...)` / `idempotency.run(...)` callback.** The pool is small; a transaction that waits for a SECOND
  connection while holding its own deadlocks the pool under a burst (`P2024` after the pool timeout, `500`). Pass the transaction client (`tx`) to every helper — including the cached ones: `FeatureFlagsService.isEnabled(key, tx)`,
  `GeoService.isPermitted(country, tx)`, `GameConfigService.assertAcceptsNewBets(..., tx)`, `RestrictionsService.active(id, tx)`, `DepositAddressService.forUser(userId, network, tx)`. A cache that refreshes must accept a `db` argument.
- **Find the rest by running the e2e suite with a pool of ONE connection**: `DATABASE_URL_TEST='postgresql://postgres@127.0.0.1:5432/globalpool_<key>_test?schema=public&connection_limit=1&pool_timeout=3'`
  (own `BULLMQ_PREFIX`, `E2E_LOG_LEVEL=error`). Any read that goes through the root client while a transaction is open then waits for the only connection and answers `500` with `P2024` in the log; grep the log for
  `Timed out fetching a new connection` and read the stack. (fx14 found `forUser` in the DEMO deposit simulation this way; a static AST scan of the transaction callbacks had missed it because the read sat in a helper called without `tx`.)
- **Prove it with a small pool.** The e2e helper pattern in `test/fx14-pool-burst.e2e-spec.ts` boots the whole app with `connection_limit=1` (any second connection from inside a transaction then times out at once) and with
  `connection_limit=4` plus a burst of 4× the pool, right after dropping the caches (`FeatureFlagsService.invalidate()`, `GameConfigService.invalidate()`, `GeoService.invalidate()`).
- **A refusal for an admin whose requester is no longer valid** (`REQUESTER_DISABLED | REQUESTER_LOST_PERMISSION`) is a rule of every four-eyes module: use `assertRequesterStillValid(db, approval, { permission | anyRole })` from
  `admin/four-eyes-support.ts` in the APPROVING branch (before the fresh code is spent, and again inside the decision transaction); declining stays open.

## Feature flags and the game activation tables are guarded in the database (fx16)
- **Never write `feature_flags` from a test, a seed or a script with a plain UPDATE / INSERT-off / DELETE.** Migration `20261203190000_game_four_eyes_flag_audit` makes a change commit only together with an audit row of an admin in the same transaction (for that key and that value).
  A test that must set a flag uses `tamperFlags(t.prisma, (db) => db.featureFlag.upsert(…))` from `test/helpers.ts` (the trigger is disabled and re-enabled inside ONE transaction); the e2e `global-setup.ts` repair does the same. Production code never does.
- **`game_status_events` / `game_config_activations` need a real approved four-eyes request.** Test data with a long status history is written the way the approval writes it (pending request → approved by ANOTHER admin → audit row of the approver → the event, ONE transaction):
  see `seedStatusEvents` in `test/fx16-games-status.e2e-spec.ts`. Status events are append-only: a test that pauses a title must resume it (a `live` event) before it ends, and tests that fill a title with windows (cap of 10, 90 days) clear the windows still waiting to start before and after (`tamperStatusEvents`, fx19) so the file is re-runnable on the
  same `_test` database.
- **Replay of an authenticator code is free, a wrong code is not** (`TotpService.verifyRow`: one row-locked transaction). Tests that need a second code for the same admin use the NEXT step (`totp(secret, 1)`), never the same step twice; the admin sign-in
  gives a replayed code its attempt back (`test/fx16-totp-replay.e2e-spec.ts`).
- **Log lines never carry a URL, a key or a search term**: use `errorSummary(err)` for chain errors; `common/redact.ts → scrubSecrets` is applied to every logged string by the pino hook. Request logs show an allow-list of query keys.

## Audit rows about staff, and what a reader without `system.config.manage` may see (fx18)
- **Staff rows are `admin.login*`, `admin.session*`, `audit.chain*`** (`audit/staff-actions.ts`). `AuditService.record` adds a random `metadata.nonce` to every one of them: the row hash covers the actor, the label and the time, so without a value the reader never sees, a reader who knows the admin names could
  recompute the hash per candidate and learn who it was. The audit feed (`redactAuditRow`) hands such a row to a reader without the right with `actorId`, `actorLabel`, `ip`, `requestId` and a session `targetId` = null and `metadata` cut to an **allow-list** (`STAFF_PUBLIC_METADATA_KEYS`): new keys are private by default.
  A new audit action that names a person's sign-in or session must start with one of the three prefixes (or the prefix list must grow in ONE place). A test that recomputes a hash takes the metadata WHOLE (nonce included) — see `test/fx18-followups.e2e-spec.ts`.
- **A filter on a redacted field is an oracle.** `?actorId=` / `?targetId=` on the audit feed exclude the staff rows for a reader without the right; any new filter on a field you redact must do the same. Redact the same fact on every route that returns it (`redactChainCheck` for "who ran the check").
- **A four-eyes style approval of marketing content refuses a disabled AUTHOR** (`assertAuthorStillActive`, `409 AUTHOR_DISABLED`, approving branch only, before the fresh code is spent and again inside the transaction) — the author is the requester of that flow.

## Order-independent, re-runnable e2e specs and the guard helpers (fx19)
- **A spec must pass ALONE on a freshly created `_test` database and a second time on the same database.** Three specs used to depend on file order or on a previous run (verify5 runner#8 / power#3 / games#5): `admin-games` expected a recorded audit-chain check (a Compliance reader of a database where nobody ran one gets the honest `never_checked`, `ok: false`: a Super Admin runs the check first, as the spec now does);
  `rbac-catchup` updated a `games` row that only other specs create (`ensureGameRow(t.prisma, slug)` from `test/helpers.ts` upserts the catalogue row first); `fx16-games-status` left 10 waiting windows behind (it clears them with `tamperStatusEvents` before and after). When you write a spec, create what it needs, leave nothing that the next run trips on, and run it alone before you push.
  The proof is part of the verification: recreate `<db>_test`, run each file alone, then the whole suite twice on the same database.
- **Helpers that switch a guard off do it inside ONE transaction and switch it on again before the commit**, so a failure rolls the DDL back and the guard stays on for every other statement: `tamperFlags` (feature_flags), `tamperApprovals` (admin_approvals), `tamperStatusEvents` (game_status_events), `tamperGeoRules` (geo_rules audit + delete),
  `tamperGameResults` (game_results). A seed that must replace its own legacy rows does the same (`prisma/seed-history-flips.ts`). There is NO session setting that turns a guard off, and production code never disables a trigger. When you add a guard, add its `tamper*` helper next to the others.
- **What a guard is** (migrations `20261203140000` … `20261204090000`): protection against ORDINARY writes; the application role owns the tables and could disable a trigger, and the hash chain does not notice that (it recomputes audit rows only). Do not write "DB-enforced" or "the chain exposes a bypass" in a comment, a doc or a UI string: say "guarded against ordinary writes" and point at the reconciliation of the audit-chain check (`AuditChainCheckService.reconcile`, docs/API.md).
- **A guard that needs "this transaction" proves it with `xmin` AND a recent decision time** (`decided_at` within 15 minutes): `xmin` alone is re-stamped by any touch of a decided row. Treat it as best-effort.
- **An admin's TOTP step is accepted ONCE** (replay protection; a replay costs nothing and is never a guess). A spec that signs one admin in and then performs a sensitive action with a fresh code needs the NEXT step (`totp(secret, 1)`) and only one such extra step per admin and window; a spec with several sensitive actions creates one admin per action (`createAdmin`), like `fx19-admin-api.e2e-spec.ts`.
  Five failed sign-ins lock an admin for 15 minutes: never loop a wrong password against a shared admin.
- **New migrations take a timestamp AFTER `20261204090000`** (one prefix per agent, so parallel fix rounds never collide); an applied migration is never edited — a wrong comment in an old header is corrected in the docs, not in the file.
- **Hiding a field is a contract change for the web.** `GET /admin/users` and `/admin/users/{id}` now return `null` (not `0` / `[]`) for AML data a reader may not see (fx19): a client must treat `null` as "not yours to see".

## API e2e test infrastructure (fx24, re-verification runner#2, #3, #4)
- **File order is fixed.** `apps/api/vitest.e2e.config.mts` uses `E2ePathSequencer` (`test/e2e-sequencer.mts`): files run sorted by path, NOT by the Vitest results cache under `node_modules/.vite` (which put failed and never-seen files first and so hid order-dependent flakes). The unit config is untouched. A new e2e file must pass in its place in that order, alone on a fresh `_test` database, and a second time on the same database.
- **`test/setup-env.ts` pins `CRASH_LOOP_ENABLED='false'`** (and the other job flags): a value exported in the caller's shell no longer leaks into the run. A crash spec drives `CrashEngineService.tick(at)` with a pinned `GameClock` and computes every time window from THAT clock, never from `Date.now()`; a window that mixes the two fails as soon as another file has left rounds hours ahead of the wall clock.
- **`totp(secret, offset)` (test/helpers.ts):** the server accepts the current 30 s step plus or minus one, each step once per admin. A code made with a NEGATIVE offset is valid only until the end of the current step, so the helper waits for the next step when fewer than 5 s remain; prefer offset `0` and `+1`; never use `-2` or lower.
- **Public and player response headers have one policy** (`src/common/cache-control.ts`): player routes are exactly `private, no-store`; public routes are listed with a reason in `PUBLIC_CACHE_POLICIES` (docs/API.md, "Cache-Control table (public routes)"), anything unlisted is `no-store`, and an error envelope is always `no-store`. A new route that needs different caching is added to that table, and `test/fx24-cache-control.e2e-spec.ts` checks the table against the code and the docs row by row.

## Stack & layout
```
global-pool/
  apps/web        Next.js 15 (App Router) + React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui (Radix) + lucide-react + TanStack Query + React Hook Form + Zod
  apps/api        NestJS 11 + Prisma 6 + PostgreSQL 16 + Redis 7 + BullMQ + REST (+ WebSocket gateway for live pool/rounds) + Swagger (OpenAPI) + pino logging
  packages/shared @gp/shared — zod schemas/DTO contracts shared by web & api, money/fee helpers (decimal.js), constants (chains, limits), typed DEMO data
  packages/tokens @gp/tokens — tokens.json (mirror of Figma variables) → generated CSS variables + Tailwind v4 @theme + TS export
  packages/contracts  Foundry (Solidity 0.8.x, OpenZeppelin, Chainlink VRF v2.5) — after the custody decision
  scripts/dev-services.sh  starts local Postgres (postgresql://postgres@127.0.0.1:5432/globalpool, test DB globalpool_test) + Redis (redis://127.0.0.1:6379)
  docs/           conventions, architecture, ADRs
```
- Package manager: **pnpm** (workspace). To avoid concurrent installs corrupting the lockfile, ALWAYS wrap installs: `flock /tmp/gp-pnpm.lock pnpm --filter <pkg> add <deps>` (or `flock /tmp/gp-pnpm.lock pnpm install`). Prefer the libraries listed above; do not add alternatives for the same job.
- TypeScript strict everywhere. ESLint + Prettier. Each package has scripts: `dev`, `build`, `typecheck`, `lint`, `test`.
- If services are down (e.g. after a container restart): `bash /home/user/Claude/global-pool/scripts/dev-services.sh start`.

## Design source of truth (Figma)
- File: https://www.figma.com/design/QHF8iRUMFgGMcEn3bD25jl — tokens are mirrored in `packages/tokens/tokens.json` (do not invent colours; use semantic tokens: bg/base #232626, bg/secondary #1E2121, surface/default #2B2F30, surface/raised #323738, border/default #3A4142, brand mint #2CD97D with DARK text on it, jackpot gold #F4C96C, text/primary #F5F6F6, text/secondary #B3BEC1, text/tertiary #98A1A3).
- Layout architecture = BC.GAME-style casino shell: left sidebar 240 (collapsed 72) + top bar 64 + content (1440 − 240 = 1200, padding 32) + mega footer; mobile 390 = top app bar + bottom tab bar (Lobby, Pool, Games, Wallet, Account), bottom sheets.
- Reference renders: `/home/user/Claude/design/reference/` (homepage full 1440 render + parts, logo, banners, pool visual). Figma build notes per screen (exact copy, data, states, component names) are in `/home/user/Claude/design/figma-build/results/*.json` (search by ledger ID, e.g. "WAL-05") and component descriptions in `/home/user/Claude/design/figma-build/registry*.json`. Product rules + demo numbers: `/home/user/Claude/design/figma-build/demo-data.md`, `decisions.md`, master brief `/home/user/Claude/GLOBAL_POOL_FIGMA_MASTER_PROMPT.md`.
- **Figma MCP is heavily rate-limited (shared Pro seat, ~200 calls/day + per-minute cap, design agents also use it).** Coding agents must NOT call Figma tools unless the orchestrator explicitly allows it; use the references above.
- BANNED visual look (user feedback): no concentric orbit rings, radial glow blobs as backgrounds, floating particles/sparkles, centred logo-in-halo heroes. Use concrete objects (coins, tickets, chips, cards), real UI previews, angled colour blocks.
- Logo: mint gamepad with a fiat "$" centre + "GLOBAL POOL" wordmark (Inter ExtraBold; GLOBAL white, POOL mint) with a small flowing gold "$" above every letter (see `design/reference/brand_logo.png`). Implement as an inline SVG React component.
- Game names (original catalogue): Global Pool, Orbit Rush (crash), Pool Dice, Double Side (coinflip), Pool Roulette, Twenty-One (blackjack), Vault Sweeper (mines), Skyline (limbo), Pinfall (plinko), Fortune Ring (wheel), High Card (hi-lo), Ascend (tower), Pool Keno, Baccarat Lounge, Sic Bo Triad, Dragon & Phoenix, GP Studios slots (Neon Koi, Atlas Vault, …), illustrated live tables, draws, bingo.

## Quality bar & verification (mandatory)
- Every batch: `pnpm --filter <pkg> typecheck && lint && test && build` must pass before you report. Report the exact commands and results; never claim untested work works.
- Web screens: compare against the reference render with Playwright (`require('playwright')` works globally; chromium preinstalled — do not run `playwright install`). Take a 1440 and a 390 screenshot, inspect them, fix differences. Save comparison screenshots under `global-pool/apps/web/test-results/visual/` (git-ignored) and describe the remaining diffs honestly.
- API: unit tests for money/fee/ledger logic, e2e tests (supertest) against `globalpool_test`. Financial writes run in DB transactions with idempotency keys.
- Do NOT `git commit` — the orchestrator commits. Do not edit files outside your assigned directories except where your task says so; if you need a shared change (e.g. @gp/shared), make it additive and mention it.

## Report (final answer)
Return: what you built (files/dirs), commands run with pass/fail, what is verified vs not, known gaps, decisions you made (flag any business decision you had to assume), and the next tasks.
