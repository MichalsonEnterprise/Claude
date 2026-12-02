# Preview deployment (Vercel)

- **URL:** https://global-pool.vercel.app (public, `X-Robots-Tag: noindex`). Vercel project `global-pool` in the owner's Hobby team, linked to `MichalsonEnterprise/Claude`, root directory `global-pool/apps/web`.
- **Continuous:** every push to `claude/keen-wozniak-q8eb3p` (the project's production branch) builds and replaces the production URL. Pushes that don't touch `apps/web`, `packages/`, `pnpm-lock.yaml` or `package.json` are skipped (`ignoreCommand` in `apps/web/vercel.json`). Per-commit deployment URLs (`global-pool-<hash>-…vercel.app`) are behind Vercel Authentication (owner login).
- **Build:** `apps/web/vercel.json` — pnpm 10.28.0 via `npx` (Vercel only reads `packageManager` from the repo-root package.json, which belongs to the unrelated landing page), git SSH → HTTPS rewrite for the public `@zksync/contracts` git dependency of `@chainlink/contracts`, packages built before `next build`. `next.config.ts` traces output files from the git repo root when `VERCEL` is set.
- **Mode (until 28 Nov 14:50 UTC):** web only, `NEXT_PUBLIC_DATA_SOURCE=mock`, DEMO mode, no API. Works: public pages, homepage, Global Pool hub, games lobby + game screens (guest view), provably-fair explainer, legal/RG pages, design system, age gate. Does NOT work without a hosted API: sign-in (DEV MOCK exchanges a token with the API), member dashboard, wallet, entries, game play, admin console.
- **Not deployed:** NestJS API, Postgres, Redis, contracts. Hosting for these is an open owner decision (see PROJECT_STATUS.md §4).

## Hosted DEMO backend (Railway) — since 28 Nov 2026 14:50 UTC

- **API:** https://api-production-bf1f910a.up.railway.app (`/health`, Swagger at `/docs`). Railway project `global-pool` (owner's workspace): services `api` (Dockerfile.api), `Postgres`, `Redis` (private networking; no public DB endpoint).
- **Web wiring (Vercel env):** `NEXT_PUBLIC_DATA_SOURCE=api`, `NEXT_PUBLIC_API_URL`/`NEXT_PUBLIC_WS_URL` → the Railway API, `NEXT_PUBLIC_PRIVY_MOCK=true`. API `CORS_ORIGINS=https://global-pool.vercel.app`.
- **Mode:** `NODE_ENV=development` so the DEV MOCK player sign-in works (any e-mail + any 6-digit code; `nova.k@example.com` = the seeded DEMO player @nova.k). `DEMO_MODE=true`, `REAL_MONEY_ENABLED=false`, mock KYC/AML/randomness, country forced to PT (`DEV_COUNTRY_OVERRIDE`), jobs + Orbit Rush loop on, DEMO rounds auto-settle. **Anyone with the URL can sign in as any test e-mail** — never enter real personal data.
- **Secrets:** fresh random values stored only as Railway variables (JWT/admin JWT, TOTP encryption key, entry-salt key, mock signing secret, admin seed password, `ADMIN_SEED_TOTP_MASTER`). Never in the repo. DEMO admin credentials were handed to the owner in the session; admin TOTP secrets are derived from `ADMIN_SEED_TOTP_MASTER` (see `seedTotpSecret` in `apps/api/prisma/seed.ts`).
- **Seeding:** `SEED_ON_START=true` runs the DEMO seed chain before the API starts on an empty database — `seed`, `seed-history-demo`, `seed-admin-ops` (also three Arbitrum Sepolia DEMO deposits for the Blockchain console), `seed-promotions`, `seed-vip`, `seed-referrals`, `seed-community` and `seed-adm-compliance` (self-exclusions, RG limits, sanctions screenings; fx8) — each idempotent and refusing to run without `DEMO_MODE=true`; it is now `false`. To reset: recreate the Postgres service, set `SEED_ON_START=true`, redeploy, set it back. The main seed also gives the latest settled history round (#1,247) a verifiable draw — its entry list plus a fixed, labelled DEV-mock randomness word, no ledger rows (`apps/api/src/modules/pool/demo-snapshot-draw.ts`; `GET /pool/rounds/1247/verify` → `recomputed.matchesStoredWinners: true`). A database seeded before that gets it idempotently from the same seed's "DEMO data already present" path (`SEED_ON_START=true` once) or with `tsx prisma/seed-snapshot-draw.ts`.
- **Deploying API changes:** from `global-pool/`: `RAILWAY_API_TOKEN=… railway up --service api --detach` (the token is injected by the session proxy). Not yet linked to GitHub auto-deploys — web deploys automatically on push, the API is redeployed on demand.

## Database time zone must be UTC (verify2 money#4)

Every `timestamp` column stores UTC wall-clock time, and the windowed amounts (rakeback, cashback, missions, welcome wagering, tournament
ranking, VIP points, referral commission, community windows) compare UTC instants with them. Prisma binds a JS `Date` as an instant, so under a
non-UTC session time zone each such comparison shifts by the zone offset (measured: with `Asia/Tokyo` rakeback claimable `0.00` instead of `0.05`,
welcome wagering stuck at `0`, an empty tournament ranking, referral commission `0.00` instead of `0.03`). Three layers keep it UTC:

1. **Migration `20261202091000_pin_db_timezone`** runs `ALTER DATABASE <current> SET timezone TO 'UTC'` (every new session of this database
   starts in UTC). It needs the database owner; if the deploy user lacks the privilege it only warns — run the statement as the owner.
2. **The API's connection URL** carries a `-c TimeZone=UTC` startup option (`infra/prisma/connection-url.ts`), which outranks any
   `ALTER DATABASE / ROLE ... SET timezone`. A `TimeZone` option someone put in `DATABASE_URL` is replaced. Behind PgBouncer in
   transaction mode add `ignore_startup_parameters = options` (otherwise PgBouncer refuses the startup option).
3. **Boot assertion** (`infra/prisma/timezone-guard.ts`): the API checks a fixed summer and a fixed winter instant against the session and
   **refuses to start** (any `NODE_ENV`) with a message that names the fix when the offset is not zero — so a pooler that dropped the startup
   option is caught, not silent. Nothing to configure.

Raw SQL in the API spells the conversion out (`utcTs(date)` = `(${date}::timestamptz AT TIME ZONE 'UTC')`, `utcNow`) instead of relying on the
pin; new windowed queries must do the same (`infra/prisma/utc.ts`). Scripts that open their own `PrismaClient` (seeds, one-off tools) use the
database default, which layer 1 pins. To prove a deployment, run `SHOW timezone;` (expect `UTC`) and the wave-2 money specs against a database whose
default is mis-set (`ALTER DATABASE <test db> SET timezone TO 'Asia/Tokyo'`, then `pnpm --filter @gp/api exec vitest run --config
vitest.e2e.config.mts test/promotions.e2e-spec.ts test/vip.e2e-spec.ts test/referrals.e2e-spec.ts test/community.e2e-spec.ts`): they pass because
the API session stays UTC (`test/db-timezone.e2e-spec.ts` covers the pin, the boot assertion and the explicit conversions).

## Append-only tables and data erasure

The ledgers and the DEMO-credit / promotion / VIP / referral record tables are append-only **in the database** (triggers, migrations
`20261128021639_init`, `20261202090000_append_only_guards`): UPDATE, DELETE and TRUNCATE are rejected (the only opt-in is the session setting
`gp.allow_truncate = 'on'`, TRUNCATE only, used by test resets). A hard `DELETE FROM users` therefore fails for any player with such rows;
a player-erasure process must anonymise the `users` / profile rows (clear handle, e-mail, DID link) and keep the records. See API.md "Ledger".

## Web build without the API — the "needs the API" state

A web build made WITHOUT `NEXT_PUBLIC_DATA_SOURCE=api` (the default) has no API behind it. Its wave-2 pages (promotions, VIP, referrals, Winners Hall /
Leaderboard, status …) render one honest state — "This page shows live DEMO data from the GLOBAL POOL API. This preview build runs without it, so there is
nothing to show here." — with links to the hosted DEMO environment (`https://global-pool.vercel.app`) and the API docs
(`https://api-production-bf1f910a.up.railway.app/docs`) listed above, and send no request (`docs/STATES.md`, `components/states/api-only.tsx`).
**Owner decision:** keep a no-API preview (it then shows this state), or wire every Vercel preview to the hosted API (`NEXT_PUBLIC_DATA_SOURCE=api`,
`NEXT_PUBLIC_API_URL`, `CORS_ORIGINS`) so the pages are live there. If the hosted URLs change, change `HOSTED_DEMO_URL` / `HOSTED_API_DOCS_URL` in
`apps/web/src/components/states/api-only.tsx` together with this file.

## Game configuration cache and several API instances (fx8)

`GameConfigService` (admin Games section) reads the configuration and status in force for each title through a **2-second in-process cache per API
instance**. An approval invalidates the cache of the instance that handled it at once; every other instance reads the new version up to 2 seconds later.
For that window another replica can still accept a NEW bet under the old limits / status (a bet already accepted is never altered by a pause, so
nothing wrong can be booked), and a configuration proposal made on that replica can pass the `STALE_BASE` check — the activation re-checks the base
version, so a stale proposal can never apply. Run one replica for the games API, or accept the 2 s; a Redis pub/sub invalidation would remove the window
(owner decision, not built). The same applies to `GeoService` (60 s rule cache, documented in API.md).

**The global games switch (S6 `games.simulation.enabled`, fx12) has its own cache.** The flag is read through `FeatureFlagsService`, which keeps the flags in a **15-second
in-process cache per API instance**; the instance that applied the approval drops it at once, the others read the new value up to 15 s later. Until then another replica can accept a
NEW stake (it never changes a bet that was already accepted). The same pre-existing cache serves `pool.entries.enabled`, `deposits.enabled` and `withdrawals.enabled`.

**Migrations of the second wave-3 fix round** (additive, run by `db:migrate:deploy`): `20261203160000_rbac_games_cleanup` (grants `aml.note` / `aml.screen` to every role that holds `aml.resolve`,
removes the unused permission `system.feature_flags.manage`, gives `games.enabled` back to the titles an old approval had switched off) and `20261203170000_approval_payout_guards`
(guard triggers on `admin_approvals` and `referral_payout_requests`; `paid` needs the session setting `gp.real_money_payouts = 'on'`, which nothing in this build sets).

**Migrations of the third wave-3 fix round (fx14)** (additive, run by `db:migrate:deploy`): `20261203180000_approval_insert_guard` (the `admin_approvals` guard also fires on INSERT: a four-eyes request can only be created
`pending`, with no decision columns; every service and seed already did so).

**Check `games.enabled` after migrating a database whose titles were retired by direct SQL (verify3 power#7 / security#10).** Section 3 of the already applied migration `20261203160000_rbac_games_cleanup` sets
`games.enabled = true` for EVERY row that is `false` and has any `game_config_activations` row — it cannot tell a flag written by the old configuration mirror from a catalogue retirement made by SQL, and an applied
migration is never edited. No app path or seed retires a title, so this only matters where someone ran `UPDATE games SET enabled = false …` by hand. Before migrating such a database, list what the statement will flip:
`SELECT slug FROM games WHERE enabled = false AND slug IN (SELECT game_slug FROM game_config_activations);` — and after migrating, set the retirements again (`UPDATE games SET enabled = false WHERE slug = '…'`) or, better,
switch the title off in its configuration ("Not offered", four-eyes, `enabled: false`: a new stake then answers `503 GAME_DISABLED` and the lobby hides the tile). A title Compliance switched off through its
configuration is never re-offered by the migration. No follow-up SQL guard is shipped: it could not know which rows the migration flipped.

**Connections inside a transaction (fx14, power#0).** The API's database pool is small (Prisma default `2 × CPU + 1`, `connection_limit` in `DATABASE_URL`). Code that runs INSIDE a transaction must use the transaction client for
every read, including cached ones (feature flags, geo rules, game configuration): a second connection from inside a transaction deadlocks the pool under a burst. If you run a small instance, a pool timeout shows up as `500` with
`Timed out fetching a new connection from the connection pool` in the log and the request path of whatever was waiting.


**Migration of the fourth wave-3 fix round (fx16)** (additive, run by `db:migrate:deploy`): `20261203190000_game_four_eyes_flag_audit` — deferred constraint triggers on `game_status_events` and `game_config_activations`
(an approved four-eyes request decided by a DIFFERENT admin in the same transaction, for exactly this game / version) and on `feature_flags` (an audit row of an admin for this key and this value in the same transaction).
Nothing in the API, the seeds or the e2e global setup needs a manual step. A script or a psql session that writes one of these tables directly now fails at COMMIT (`23514`): use the admin consoles (flag requests, game status and
configuration requests, the circuit breaker). Existing rows are not re-checked (the triggers fire on new writes). Operators who must repair `feature_flags` by hand can `ALTER TABLE feature_flags DISABLE TRIGGER feature_flags_require_audit` inside ONE
transaction and re-enable it before the commit (what `test/helpers.ts → tamperFlags` does) — and should expect the audit-chain verification to be the only record of it.

**Logs and secrets (fx16, verify4 security#3 / #8).** Error messages of viem / fetch carry the full request URL; the API's logger scrubs every logged string and error (`common/redact.ts`: URLs become `[url]`, `?apikey=` style parameters and `Bearer …` are
replaced) and logs only an allow-list of query keys (`page`, `view`, `kind`, `status` …). Put RPC provider keys in `ARBITRUM_SEPOLIA_RPC_URL` as before; they no longer reach the log. Intentional refusals (`503 GAMES_PAUSED | GAME_PAUSED | GAME_DISABLED |
GAME_MAINTENANCE`, a switched-off service) are logged at `info` / `warn` without a stack: alert on `error`, not on 503. A malformed compressed body is a 400, not a 500.

## Hardening backlog (decided deferrals)

**Content-Security-Policy for the web app (verify4 security#9; DEFERRED, not built).** `apps/web/next.config.ts` sets only `X-Content-Type-Options`, `Referrer-Policy` and `X-Frame-Options`; the API sends a strict CSP of its own (helmet). The admin refresh
token lives in `sessionStorage`, so any future XSS would be fully exploitable; no sink exists today (`dangerouslySetInnerHTML` is used only for the wallet QR, and all admin-authored text is rendered as React text, which the public-text guard of
`@gp/shared` additionally keeps free of markup). A CSP needs a middleware pass and a full-site check, so it is not shipped in a fix round; the design for the follow-up:

1. **Start `Content-Security-Policy-Report-Only`**, never enforcing first, with a report endpoint (or the browser console) watched for a full release cycle across the public site, the player app and the admin console.
2. **`script-src 'self' 'nonce-<per-request>' 'strict-dynamic'`** — a nonce generated in `middleware.ts` for every request and passed to the root layout (`headers().get('x-nonce')`) so Next's inline bootstrap scripts carry it; no `'unsafe-inline'`, no
   `'unsafe-eval'` in production (development needs `'unsafe-eval'` for React refresh: a separate dev value). Third-party scripts (Privy, analytics if any) are listed by origin only after they are proven necessary.
3. **`connect-src 'self' <NEXT_PUBLIC_API_URL origin> <NEXT_PUBLIC_WS_URL origin>`** plus the auth provider's endpoints (Privy) and the RPC / WalletConnect hosts the wallet UI really uses; derived from the same environment variables the app reads, so a deploy
   cannot drift from its own API.
4. **`default-src 'self'`, `img-src 'self' data: blob:` (wallet QR is a data URL), `font-src 'self'`, `style-src 'self' 'unsafe-inline'`** (Tailwind / Radix inline styles; tightened with hashes later), `frame-src` the auth provider only, `object-src 'none'`,
   `base-uri 'self'`, `form-action 'self'`, **`frame-ancestors 'none'`** (the app sets `X-Frame-Options: SAMEORIGIN` today and frames none of its own pages; keep the header beside the directive for old browsers) and `upgrade-insecure-requests` outside local development.
5. **Enforce** (`Content-Security-Policy`) only after the report-only period is clean; keep `Report-Only` with a stricter candidate beside it for the next tightening. A page that needs an exception is fixed, not allow-listed wholesale.
6. The admin console may later get its own, stricter policy (no third-party origins at all) through a path-matched header, and the refresh token should move out of `sessionStorage` to an httpOnly cookie when the API supports it.

Checks for the follow-up: Playwright loads every route with the header on and fails on a CSP violation in the console; a unit test asserts the nonce differs per request and appears in the header. Owner decision recorded: **CSP is a decided deferral.**
