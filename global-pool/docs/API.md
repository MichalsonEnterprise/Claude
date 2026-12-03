# GLOBAL POOL — API (`apps/api`, `@gp/api`)

> **DEMO / testnet only.** MVP chain Arbitrum Sepolia (421614). `REAL_MONEY_ENABLED=true` is rejected at boot.
> NestJS 11 · Prisma 6 · PostgreSQL 16 · Redis 7 / BullMQ · socket.io · zod (shared schemas from `@gp/shared`).
> Live OpenAPI: **`GET /docs`** (Swagger UI) and **`GET /docs-json`**. The main endpoints carry response schemas
> (`src/infra/openapi/response-schemas.ts`, contract-tested against live responses) and every operation documents
> the shared error envelope as its `default` response.

## Quick start

```bash
bash scripts/dev-services.sh start                 # Postgres :5432 (globalpool, globalpool_test) + Redis :6379
cp .env.example .env                                # once (git-ignored)
flock /tmp/gp-pnpm.lock pnpm install && pnpm build:packages
pnpm --filter @gp/api db:migrate:deploy             # apply migrations (non-destructive)
pnpm --filter @gp/api db:seed                       # DEMO data (DEMO_MODE=true); writes apps/api/.dev/*.json
pnpm --filter @gp/api start:dev                     # http://localhost:4000 · /docs · /health
```

- **Player (DEV MOCK):** `POST /auth/dev/token {"did":"did:privy:demo-nova-k"}` returns a bearer token for the seeded
  DEMO player **@nova.k**. Any other `did` creates a new player who must onboard first. Real Privy verification is
  used when `PRIVY_APP_ID` is set and `PRIVY_MOCK=false`.
- **Admins:** the seed writes the DEMO admin credentials (password + TOTP secret each) to
  `apps/api/.dev/demo-admins.json` (git-ignored). Log in with `POST /admin/auth/login {email, password, totpCode}`.
  The @nova.k TOTP secret (for step-up) is in `apps/api/.dev/demo-player.json`. Seeding a PRIVATE database (QA, a
  parallel agent) with `DEMO_CREDENTIALS_DIR=<dir>` writes both files there instead, so the shared ones — and the
  admins / players that use them — are left alone.
- **Fresh DEMO database:** `pnpm --filter @gp/api db:reset` drops all data, re-applies the migrations and seeds. The
  seed refuses to run on a non-empty ledger, because ledger rows can never be deleted.
- **Docker:** `docker compose --profile dev up --build` runs the DEMO stack with `NODE_ENV=development`, so the DEV
  MOCK player login works (migrations + DEMO seed on start; credentials via
  `docker compose exec api-dev cat apps/api/.dev/demo-admins.json`). `--profile prod` runs production mode, where the
  DEV MOCK is refused and player sign-in needs a Privy app id (`PRIVY_APP_ID` + `NEXT_PUBLIC_PRIVY_APP_ID`; the prod
  web is built with the mock off). The prod profile reads secrets from `.env` only — never `.env.example` — and the
  API refuses to boot in production with any committed placeholder (`dev-only…` / `change-me…`) secret.
  `docker compose up -d postgres redis` = services only.
- **Local chain:** `pnpm --filter @gp/api devnet` starts Anvil (31337) with `GlobalPoolRounds`, the VRF v2.5 mock and
  a mock test-USDT deployed from throwaway runtime keys, and writes the env lines to `apps/api/.dev/devnet.env`. Run
  the API with them plus `POOL_ONCHAIN_MIRROR=true RANDOMNESS_PROVIDER=chainlink` (and
  `WITHDRAWAL_BROADCASTER_ENABLED=true`). See [On-chain operations](#on-chain-operations-testnet-only).

| Script                             | What it does                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------- |
| `typecheck` / `lint` / `build`     | `prisma generate` + `tsc --noEmit` / type-aware ESLint / `nest build` → `dist/src/main.js`  |
| `test`                             | unit tests (vitest + SWC) **and** e2e tests (supertest) against `globalpool_test`           |
| `test:unit` / `test:e2e`           | one suite only                                                                              |
| `start:dev` / `start:prod`         | watch mode / `node dist/src/main.js`                                                        |
| `db:migrate` / `db:migrate:deploy` | create and apply (dev) / apply only (CI, Docker)                                            |
| `db:seed` / `db:seed:prod`         | DEMO seed with tsx / compiled seed (`dist/prisma/seed.js`)                                  |
| `db:migrate:test`                  | reset the test database (destructive; e2e itself only runs `migrate deploy`). `--test-db` uses `DATABASE_URL_TEST` (default `globalpool_test`), never `DATABASE_URL`, and refuses a database not named `*_test` |
| `devnet`                           | local Anvil devnet with the contracts deployed (DEV ONLY; env written to `.dev/devnet.env`) |

## Conventions

- **Errors** always use the shared envelope (`errorEnvelopeSchema`):
  `{"error":{"code":"INSUFFICIENT_FUNDS","message":"…","statusCode":422,"requestId":"…","issues":[…],"details":{…}}}`.
  Codes and HTTP statuses come from `ERROR_HTTP_STATUS` in `@gp/shared/schemas`. A JSON body over the 256 KB limit answers `413 PAYLOAD_TOO_LARGE`
  (`details.limitBytes`) on every route, never a 500 (fx14, verify3 security#7); an unreadable body is `400` (a corrupt gzip / invalid data), a malformed JSON body `400 BAD_REQUEST`; **`415` is answered only for an unsupported `Content-Encoding`** — a body sent with another `Content-Type` than the route reads is a validation failure (`400 VALIDATION_FAILED`, re-verification api#9a).
- **Validation** uses the zod schemas from `@gp/shared/schemas` (nestjs-zod DTOs), so the web and the API validate
  with the same rules. Query strings are coerced (`?page=2&pageSize=20`).
- **Money** is a decimal string with at most 6 decimals (`"351.75"`), never a float. Format it in the UI with
  `formatUSDT()`.
- **Idempotency:** every financial write takes an `idempotencyKey` in the body. The first response is stored and
  replayed (`"replayed": true`). The same key with a different body returns `409 IDEMPOTENCY_CONFLICT`.
- **Request ids:** `X-Request-Id` is accepted and echoed. It is also in every error envelope (the parser-level `400` / `413` / `415` ones too) and log line.
- **Caching:** EVERY response carries an explicit `Cache-Control`, and there is no `max-age` anywhere. `/admin` and every signed-in player route (a floor: a weaker header of its own is replaced) answer `private, no-store`; a public route answers the value of the table "Cache-Control table (public routes)" (`no-cache` or `no-store`; a public route that is not in the table gets `no-store`); an error envelope is `no-store`; the country-dependent routes also say `Vary` on the CDN country header (fx24, runner#12; fx19, security#11 — see "Wave-4 re-verification, fix round 2 (fx24)"). `/docs` and `/docs-json` follow `SWAGGER_ENABLED` (default: off in production).
- **Rate limits:** `THROTTLE_LIMIT` per `THROTTLE_TTL_SECONDS` per IP; admin login `ADMIN_LOGIN_THROTTLE_LIMIT` per minute.
- **Auth headers:** player `Authorization: Bearer <Privy access token>` (or the `privy-token` cookie); admin
  `Authorization: Bearer <admin access token>`; step-up `X-Step-Up-Token: <token>`, or `totpCode` in the body.
- Every DEMO record carries `isDemo: true` so the UI can render the DEMO badge.
- **Response schemas** (OpenAPI components `RoundView`, `WalletBalances`, `WithdrawalView`, `EntryPurchase`, …) are
  `looseObject`s: listed fields are guaranteed; new fields may be added without notice, never removed silently.

## Modules

| Module           | Responsibility                                                                                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `config`         | zod-validated env (`src/config/env.ts`); refuses `REAL_MONEY_ENABLED=true`, weak secrets and a wrong-size TOTP key                                                                         |
| `health`         | `/health` with PostgreSQL and Redis checks (503 when degraded)                                                                                                                             |
| `ledger`         | append-only double-entry ledger: posting templates, balance computation, reconciliation                                                                                                    |
| `audit`          | hash-chained `audit_logs`: service, `@Audit()` interceptor, chain verification                                                                                                             |
| `idempotency`    | stored responses for financial writes (`idempotency_keys`)                                                                                                                                 |
| `auth`           | Privy verification (`@privy-io/server-auth`) or DEV MOCK tokens, user upsert by `privy_user_id`, linked email and wallet sync, onboarding consents, `PlayerAuth` guards and route policies |
| `security`       | TOTP (otplib; AES-256-GCM at rest; replay protection; lockout), backup codes, anti-phishing code, step-up tokens                                                                           |
| `users`          | `/me`, profile, sessions/devices and revoke, linked wallets, withdrawal whitelist (24 h cool-down)                                                                                         |
| `wallet`         | balances from the ledger (Available / Locked / Pending / Owed / Total with breakdown), lifetime stats, claim owed                                                                          |
| `deposits`       | per-user HD deposit addresses (xpub only), re-org-safe chain watcher (test-USDT `Transfer` logs via viem, receipts re-checked until credited), confirmations, DEMO simulation              |
| `withdrawals`    | request (step-up, KYC limit, AML), state machine, four-eyes approvals, testnet broadcaster (signer outbox, nonce manager, confirmation tracker), DEMO confirmation, BullMQ processing      |
| `transactions`   | user-facing activity history (paginated, filtered); never used for balances                                                                                                                |
| `pool`           | rounds, entries, live projections, lifecycle (close → draw → settle / cancel), WebSocket gateway `/pool`                                                                                   |
| `randomness`     | provider interface, `MockVrfProvider` (dev), `ChainlinkVrfProvider` (VRF fulfilment watcher: `DrawRequested` / `DrawFulfilled` of `GlobalPoolRounds` with confirmations), winner selection |
| `onchain-rounds` | round mirroring on `GlobalPoolRounds` (openRound → commitEntries with salted entry commitments → requestDraw → recordSettlement / cancelRound), public proofs and manifest                 |
| `games`          | catalogue + provably-fair games engine (DEMO credits only, commit–reveal seeds, instant / stateful games, Orbit Rush crash loop + `/crash` socket, read-only admin monitoring) — see GAMES.md |
| `promotions`     | DEMO-credit promotions — daily reward + weekly missions, rakeback + cashback, weekly Orbit Rush tournament (ranking from settled bets, idempotent settlement), welcome-offer bonus balance (opt-in, wagering from real bets) — every payout via `CreditsService.grantCredits`; see PROMOTIONS.md |
| `vip`            | VIP Club on DEMO credits — status-point ledger from settled DEMO bets (append-only, rolling 365 days), levels derived from it, level-up / weekly / monthly rewards with idempotent claims and claim states, public tier table; see VIP.md |
| `notifications`  | in-app notifications (email-worthy types are also queued for email)                                                                                                                        |
| `email`          | email adapter: `log` (dev console) / `smtp` (nodemailer) / `disabled`; BullMQ `emails` worker; anti-phishing code + DEMO notice in every email; honours A9 preferences                     |
| `compliance`     | geo rules + `RESTRICTED_COUNTRIES`, 18+, responsible gaming (limits, cool-down, self-exclusion, reality checks), admin restrictions                                                        |
| `kyc` / `aml`    | provider interfaces + mock providers (KYC level → withdrawal limit; withdrawal screening → alerts)                                                                                         |
| `affiliates`     | referral / affiliate **stub** (read-only)                                                                                                                                                  |
| `admin`          | separate admin auth (argon2id + mandatory TOTP, refresh-token families), RBAC, back-office endpoints                                                                                       |
| `admin-chain`    | admin Blockchain section (ADM-B1…B8): read-only networks / contracts / address book / transfers / events / health / failures / gas, plus two four-eyes REQUESTS (address-change proposal, retry of ONE stuck withdrawal through the existing broadcaster) — see "Admin back-office: Blockchain" |
| `reporting`      | dashboard KPIs computed from the ledger                                                                                                                                                    |
| `blockchain`     | chain config, viem clients (Arbitrum Sepolia or local Anvil only) and `ChainSignerService` (testnet keys, eth_chainId check, DB nonce manager, signed-tx outbox, re-broadcast, tracking)   |
| `feature-flags`  | operational kill switches (`pool.entries.enabled`, `deposits.enabled`, `withdrawals.enabled`, …)                                                                                           |
| `platform`       | public config (`/config`): fees, limits, chains, round rules, auth mode                                                                                                                    |
| `public-status`  | public status page (`/public/status`: components, RPC lag, VRF, breaker, maintenance, banners, incidents), `/public/restricted-countries`, `/public/contact`; `system_settings` store with audited `put()` (no HTTP write) |
| `community`      | Winners Hall + Leaderboard (PUB-05 / PUB-06): public, read-only views over settled Global Pool prizes and settled DEMO-credit game wins; opt-in privacy setting (default OFF, masked name or handle); see COMMUNITY.md |

## Endpoints

`player` = Privy / DEV MOCK bearer token, `admin` = admin bearer token. Player routes also apply a policy: onboarding
complete (all money and gaming routes — not RG tools, 2FA, account status or the profile); permitted region and not
self-excluded (entries, NEW deposits; deposit history and tracking stay open); admin restrictions
(`gaming_blocked`, `deposits_blocked`, `withdrawals_frozen`, `account_suspended`). Withdrawals stay available while a
player is self-excluded or abroad (no obstruction of withdrawals). A `withdrawals_frozen` hold refuses only what
quotes, pre-checks, requests or cancels a withdrawal (`403` with `details.restriction`); the player's own withdrawal
history — `GET /withdrawals`, `/withdrawals/{id}`, `/withdrawals/ref/{reference}` — stays readable (still scoped to the
caller).

### health

| Method | Path      | Auth   | Description                                                                       |
| ------ | --------- | ------ | --------------------------------------------------------------------------------- |
| GET    | `/health` | public | Liveness + readiness: PostgreSQL and Redis checks (503 when a dependency is down) |

### platform

| Method | Path             | Auth   | Description                                                                  |
| ------ | ---------------- | ------ | ---------------------------------------------------------------------------- |
| GET    | `/config`        | public | Public platform configuration: DEMO flags, chains, fees, limits, round rules |
| GET    | `/config/chains` | public | Chain configuration status (testnets only; no secrets)                       |

### public (status page, restricted countries, contact — module `public-status`)

All three are unauthenticated. `GET /public/status` is computed from real state on every request (cached for
`PUBLIC_STATUS_CACHE_SECONDS`, default 5 s); nothing in this module can change a setting, flag, balance, round or result.

| Method | Path                           | Auth   | Description                                                                                                                                                                                                                                                                                                                                         |
| ------ | ------------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/public/status`               | public | `{ status operational\|degraded\|outage\|maintenance, headline, checkedAt, environment, contract { configured, address, onchainMirror, randomnessProvider }, components[ web · api · chain · vrf · pool · deposits · withdrawals · games ], maintenance, banners[], incidents { active[], recent[] }, thresholds }` — see "Status components" below |
| GET    | `/public/restricted-countries` | public | The countries the server blocks: `geo_rules` rows with status `blocked` plus the `RESTRICTED_COUNTRIES` default list (an `allowed` rule removes a default country — the same decision `GeoService.isPermitted` applies). `{ countries[{ code, name, origin rule\|default, since }], updatedAt, checkedAt, stillAvailable[], paused[] }`. The admin's free-text rule reason is **not** exposed. |
| POST   | `/public/contact`              | public | `{ topic, name?, email, accountRef?, reference?, message (20–4000), idempotencyKey }` → `201 { reference "CT-n", topic, status, receivedAt, replayed, isDemo, notice }`. DEMO: the message is stored in `contact_messages`; nobody reads it and no email is sent (the notice says so). HTTP throttle `CONTACT_THROTTLE_LIMIT` (5/min/IP) **and** a rolling hour per email (3) and per client (10; only an HMAC of the IP is stored) → `429 RATE_LIMITED { details.retryAfterSeconds }`; same key + same message = replay, same key + other message = `409 IDEMPOTENCY_CONFLICT`. |

**Status components** — `status`: `operational · degraded · paused · maintenance · outage · not_configured` (neutral: the
environment has no such dependency); `source`: `measured` (probed now) · `control` (an operator kill switch) ·
`reported` (operator-set; the web app, which the API cannot probe).

| Component     | Rule                                                                                                                                                                                                                  |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api`         | database ping (2.5 s) — `outage` when it fails                                                                                                                                                                        |
| `chain`       | head block + `eth_chainId` of the Arbitrum Sepolia RPC (2.5 s): `not_configured` without a URL, `outage` when unreachable or serving another chain, `degraded` when the head block is older than 60 s (not on Anvil); metrics: head age, RPC latency, deposit-watcher lag in blocks (`chain_cursors`) |
| `vrf`         | oldest `randomness_requests.status = requested`: `degraded` after 15 min (`VRF_DELAYED_AFTER_MINUTES`); names the provider (`chainlink` / DEV `mock`)                                                                  |
| `pool`        | `pool.entries.enabled` flag (the dual-approved circuit breaker) → `paused`                                                                                                                                            |
| `deposits` · `withdrawals` · `games` | `deposits.enabled` · `withdrawals.enabled` · `games.simulation.enabled` flags → `paused`                                                                                                            |
| `web`         | operator-reported via `status.components` (default `operational`)                                                                                                                                                     |

`banners[]` (priority order, one is shown at a time by the web): maintenance in progress (10) · scheduled maintenance
in progress (12) · entries paused (20) · VRF delayed (30) · chain degraded / down (40) · scheduled maintenance
announced `NOTICE_LEAD_HOURS` = 72 h ahead (50) · info (60). Countdowns exist only for real `startsAt` / `endsAt`.

**Settings and incidents store (migration `20261201090000_platform_status`).** `system_settings` (`key` unique, JSON
`value`, `version`, `updated_by`) holds `status.maintenance` (`{ active, title, message, startsAt, endsAt, affects[] }` —
active only until `endsAt`), `status.notices` and `status.components`; every value is zod-validated on read (an invalid
row is ignored, never half-trusted). `platform_incidents` (`INC-n`, status, impact, components, `updates[]`) feeds
`incidents`. The admin write side is built later: `SystemSettingsService.put({ key, value, updatedBy, reason,
expectedVersion, audit })` is the only primitive — optimistic `version` compare-and-set, schema validation and a
**mandatory audit hook that runs inside the same transaction** (pass `AuditService.record(…, tx)`); a failing hook rolls
the write back. No HTTP route exposes it, and no code path lets a setting change a draw, a result or a balance. The
maintenance flag informs (banner, `/maintenance`, status page); the server-side switches that really pause things are the
feature flags above.

### auth

| Method | Path                                          | Auth   | Description                                                                                                                                                                                                                |
| ------ | --------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/auth/config`                                | public | Player auth mode: privy / mock (DEV MOCK, offline) / disabled                                                                                                                                                              |
| POST   | `/auth/dev/token`                             | public | DEV MOCK only (never in production): issue a locally signed player token. DEMO user: did:privy:demo-nova-k                                                                                                                 |
| POST   | `/auth/logout`                                | player | Revoke the current session for this API (call Privy logout on the client too)                                                                                                                                              |
| POST   | `/auth/onboarding`                            | player | First-login onboarding: consents (never pre-checked) + country + handle                                                                                                                                                    |
| POST   | `/auth/session`                               | player | Call after Privy login: verifies the token, upserts the user (privy_user_id), syncs linked email/wallets                                                                                                                   |
| GET    | `/auth/account-status`                        | player | Account gate for the web (AUTH-18): `ok · onboarding · suspended · self_excluded · region · under_review` (`under_review` = `gaming_blocked`, `deposits_blocked` or `withdrawals_frozen`; never `ok` while any restriction is active), restrictions (type, since, case reference — never the internal reason), paused features, self-exclusion, region |
| GET    | `/auth/new-device-alerts`                     | player | AUTH-21: sign-ins from a device label this player never used, shown on their OTHER sessions (14 days)                                                                                                                      |
| POST   | `/auth/new-device-alerts/{sessionId}/confirm` | player | “Yes, it was me” — clears the flag (audited)                                                                                                                                                                               |
| POST   | `/auth/new-device-alerts/{sessionId}/secure`  | player | “No, secure my account” — revokes every other session (audited)                                                                                                                                                            |

### auth · 2FA

| Method | Path                     | Auth   | Description                                                                                     |
| ------ | ------------------------ | ------ | ----------------------------------------------------------------------------------------------- |
| GET    | `/auth/2fa`              | player | Two-factor status (+ whether an anti-phishing code is set)                                      |
| POST   | `/auth/2fa/backup-codes` | player | Regenerate backup codes (step-up: security_settings)                                            |
| POST   | `/auth/2fa/challenge`    | player | Step-up challenge: verify a TOTP / backup code for a purpose → single-use step-up token (5 min) |
| POST   | `/auth/2fa/confirm`      | player | Confirm enrolment with the first code — returns 10 single-use backup codes (once)               |
| POST   | `/auth/2fa/disable`      | player | Disable 2FA (step-up: security_settings)                                                        |
| POST   | `/auth/2fa/enroll`       | player | Start TOTP enrolment — returns the secret + otpauth:// URI for the QR code                      |
| PUT    | `/auth/anti-phishing`    | player | Set the anti-phishing code shown in every email (step-up: security_settings)                    |

### users

| Method | Path                         | Auth   | Description                                                                |
| ------ | ---------------------------- | ------ | -------------------------------------------------------------------------- |
| GET    | `/me`                        | player | Current player profile (onboardingRequired = consents still missing)       |
| PATCH  | `/me`                        | player | Update display name / marketing opt-in                                     |
| GET    | `/me/sessions`               | player | Signed-in devices / sessions                                               |
| DELETE | `/me/sessions/{id}`          | player | Sign a device out (revokes that Privy session for this API)                |
| GET    | `/me/wallets`                | player | Linked wallets (Privy) and whitelisted withdrawal addresses                |
| POST   | `/me/wallets/whitelist`      | player | Whitelist a withdrawal address (step-up: whitelist_change; 24 h cool-down) |
| DELETE | `/me/wallets/{id}/whitelist` | player | Remove an address from the whitelist (step-up: whitelist_change)           |

### users · account (account module — USR-A1…A10)

| Method | Path                            | Auth   | Description                                                                                       |
| ------ | ------------------------------- | ------ | ------------------------------------------------------------------------------------------------- |
| GET    | `/me/preferences`               | player | Language, time zone, notification channels per category (locked categories resolved), idle timeout |
| PATCH  | `/me/profile`                   | player | A1: display name, language, time zone (verified identity is never editable here; audited)        |
| PUT    | `/me/notification-preferences`  | player | A9: channels per category — security + RG stay on; promotions are opt-in and mirror marketingOptIn |
| GET    | `/me/devices`                   | player | A7/A8: sessions as devices (masked IP, method, status); `?include=all` adds ended (90 days)        |
| POST   | `/me/sessions/revoke-others`    | player | A8: end every other session — protective, no 2FA code (audited)                                   |
| GET    | `/me/login-history`             | player | A6: sign-ins (one per Privy session), `?filter=all\|success\|flagged\|ended&days=30`, counts       |
| GET    | `/me/security`                  | player | A2: security score 0–100 from live protections + your own recent security events (audit log)     |

"Yes, it was me" / "Secure my account" for a flagged device use the auth module's
`POST /auth/new-device-alerts/{sessionId}/confirm|secure`.

### wallet

| Method | Path                 | Auth   | Description                                                                                     |
| ------ | -------------------- | ------ | ----------------------------------------------------------------------------------------------- |
| GET    | `/wallet/balances`   | player | Available / Locked / Pending / Owed / Total — computed from the append-only double-entry ledger |
| GET    | `/wallet/lifetime`   | player | Lifetime deposits, withdrawals, entries, platform fees paid, rewards                            |
| POST   | `/wallet/owed/claim` | player | Claim everything owed (refunds, prizes, rewards) to Available (idempotent)                      |
| GET    | `/wallet/status` | player | Deposits / withdrawals operational status + daily withdrawal limit usage (KYC level, used today, resets at) |

### deposits

| Method | Path                | Auth   | Description                                                            |
| ------ | ------------------- | ------ | ---------------------------------------------------------------------- |
| GET    | `/deposits`         | player | Your deposits with confirmation progress (stays available during a break / abroad); `held` = why a confirmed deposit is kept in Pending right now, else `null` |
| GET    | `/deposits/address` | player | Your per-user deposit address (HD-derived, Arbitrum Sepolia test-USDT) — deposit policy: permitted region, not self-excluded, no `deposits_blocked` |
| GET    | `/deposits/ref/{reference}` | player | One deposit by reference (DP-…) with confirmation progress and `held` (polled by the pending step) |

### withdrawals

| Method | Path                       | Auth   | Description                                                                                             |
| ------ | -------------------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| GET    | `/withdrawals`             | player | Your withdrawals (read-only: also answers while `withdrawals_frozen`)                                   |
| POST   | `/withdrawals`             | player | Request a withdrawal (idempotent): step-up 2FA, KYC daily limit, AVAILABLE → LOCKED, risk/AML screening |
| GET    | `/withdrawals/quote`       | player | Fee breakdown: network fee (deducted), platform fee 0.00, you receive (refused while `withdrawals_frozen`) |
| GET    | `/withdrawals/{id}`        | player | One of your withdrawals (read-only: also answers while `withdrawals_frozen`)                            |
| POST   | `/withdrawals/{id}/cancel` | player | Cancel before sending — funds return to Available (refused while `withdrawals_frozen`)                  |
| GET    | `/withdrawals/precheck` | player | Read-only risk validation before 2FA (KYC, limits + balance, 2FA, AML preview, address risk / cool-down, network) → pass / review / kyc_required / blocked; writes nothing (refused while `withdrawals_frozen`) |
| GET    | `/withdrawals/ref/{reference}` | player | One withdrawal by reference (WD-…) with its stored AML screening (status tracker; read-only: also answers while `withdrawals_frozen`) |

### transactions

| Method | Path                        | Auth   | Description                                                           |
| ------ | --------------------------- | ------ | --------------------------------------------------------------------- |
| GET    | `/transactions`             | player | Paginated, filtered activity history (type, status, network, from/to) |
| GET    | `/transactions/{reference}` | player | One transaction by reference (DP-…, WD-…, EP-…) with its timeline     |

### pool

| Method | Path                                | Auth   | Description                                                                                           |
| ------ | ----------------------------------- | ------ | ----------------------------------------------------------------------------------------------------- |
| GET    | `/pool/quote`                       | public | Entry quote: n × 10.00 + platform fee n × 0.05 (separate line) + network fee 0.00                     |
| GET    | `/pool/rounds`                      | public | Round history (closed, drawing, settled, cancelled); `?status=settled,cancelled&number=1245` (`number` ≤ 2,147,483,647, else `400`) |
| GET    | `/pool/rounds/current`              | public | Current round (open → next scheduled → latest) with pool, thresholds and prize table                  |
| GET    | `/pool/rounds/{number}`             | public | Round by public number (e.g. 1248). `{number}` is validated by `RoundNumberPipe` on every public round route (Global Pool and Orbit Rush `/rounds/{number}`, `/verify`, `/feed`): not a whole number → `400`; outside `1 … 2,147,483,647` → `404 NOT_FOUND` (never a 500) |
| GET    | `/pool/rounds/{number}/feed`        | public | Latest entry purchases in a round — a buyer is named only when opted in ([Public identity](#public-identity)) |
| GET    | `/pool/rounds/{number}/verify`      | public | Verification bundle: VRF word, algorithm, recomputed winners vs stored winners (by entry code; named only when opted in) |
| GET    | `/pool/rounds/{number}/chain`       | public | On-chain mirror status: contract, steps (open / commit / draw / settle) + tx links, rules hash, roots |
| GET    | `/pool/rounds/{number}/manifest`    | public | Committed entry leaves in index order (`?page&pageSize≤5000`) — rebuild the on-chain entries root     |
| GET    | `/pool/rounds/{number}/payouts`     | public | Payout leaves + Merkle proofs (check each with `verifyPayout` on-chain)                               |
| GET    | `/pool/rounds/{number}/my-proofs`   | player | Your entry receipts: index, entry id, secret salt, commitment and proof (`verifyEntry` on-chain)      |
| POST   | `/pool/rounds/{roundId}/entries`    | player | Buy entries (idempotent): RG limits, balance check, AVAILABLE → POOL + FEES in one DB transaction     |
| GET    | `/pool/rounds/{roundId}/my-entries` | player | Your entries in a round + odds disclosure                                                             |
| GET    | `/pool/winners`                     | public | Recent winners — named only when opted in; `id` is the public key `pool-<round>-<place>` (never a row id) |
| GET    | `/pool/me/entries`                  | player | Your entry history: one row per purchase (entries + separate platform fee) with its result + lifetime summary |

#### Public identity

Who may be named on a public or broadcast surface is decided in ONE place: `PreferencesService.playersOf()` (community module — the
"Show me on public boards" opt-in, default OFF, active account only). It is used by `GET /pool/winners`, `/pool/rounds`, `/pool/rounds/{n}`,
`/pool/rounds/{n}/verify`, `/pool/rounds/{n}/feed`, the `/pool` socket `pool:update.lastPurchase`, `GET /games/orbit-rush/state`, the
`/crash` socket (`crash:snapshot`, `crash:bet`, `crash:cashout`) and the Winners Hall / Leaderboard. One contract everywhere:

| Field | Meaning |
| ----- | ------- |
| `hidden` | `true` when the player is not publicly named: never opted in, switched off, suspended, closed, or a history snapshot with no matching DEMO persona. **The stable discriminator.** |
| name field | `null` when hidden — the Global Pool surfaces call it `handle`. Orbit Rush calls it `player` and keeps it a non-null string for older clients: the label `Hidden player`. When not hidden: the player's chosen style, as the Winners Hall prints it — masked (`n****k`, default) or their handle (Global Pool: bare `nova.k`; Orbit Rush: `@nova.k`). The account handle, the internal public id `GP-xxxxx`, e-mail, DID and user id are **never** a fallback. |
| `mine` | `true` on the signed-in viewer's own rows (also while they are hidden). Present only on responses to a request that carried a valid player token (soft auth: a missing / expired token is simply anonymous and never an error); `false` for everyone else. **A broadcast carries no per-viewer data**: `pool:update`, `crash:bet`, `crash:cashout` have no `mine`; `crash:snapshot` is sent to one socket, so it flags that socket's own bet. |

Amounts, entry counts, times, places and entry codes stay public (anonymous rows are fine — only identity is private). A switch-off or a
suspension applies to the very next request or event (names are resolved at request / emit time, nothing is cached). Routes whose rows
depend on who asks answer `Cache-Control: private, no-cache` + `Vary: Authorization, Cookie`. Staff views (`/admin/**`) still show the
account handle behind RBAC. The Winners Hall / Leaderboard shape (`player { name, hidden }`) is unchanged.

**The soft-auth viewer is read-only (verify3 runner#1).** The routes above attach `req.user` through `OptionalPlayerGuard`, which verifies the token and
SELECTs the user and the session — it never creates a user, syncs linked accounts or writes / refreshes a session row (a public GET, or every poll of it,
used to create an account for a never-seen DID). An unknown DID, a closed or suspended account, a signed-out session, a bad or expired token and no token are all
**anonymous** (`mine: false`, `200`). Signing in stays with the authenticated routes (`POST /auth/session`, onboarding).

**Code-level contract (verify3 privacy#4).** `RoundsService` has separate methods: `publicView(round, viewer)` · `publicHistory(query, filters, viewer)` · `recentWinners(limit, viewer)` ·
`verification(number, viewer)` — the viewer is REQUIRED (`null` = anonymous, no `undefined` in the type) and every winner name comes from `PreferencesService.playersOf`; the staff view is
`staffView(round)` / `staffHistory(query)` (account handle; admin consoles only; the old names `view` / `history` are deprecated aliases of them until the admin modules switch);
the `/pool` socket snapshot is `poolSummary(round)` (winner-free numbers). `rounds-public-contract.spec.ts` fails if a public module calls the staff view.

Row shapes: `winners[] { place, tier, handle, hidden, mine, entryId, entrySeq, amount }` (round views / verify) · `/pool/winners` rows
`{ id: "pool-<round>-<place>", handle, hidden, mine, roundNumber, tier, rank, amount, settledAt, isDemo }` · feed rows
`{ id, handle, hidden, mine, entries, amount, at, isDemo }` · `lastPurchase { handle, hidden, entries, amount, at }` · Orbit Rush bet
`{ id, ref, player, hidden, mine?, stake, autoCashOut, status, cashOutMultiplier, payout, cashOutKind, currency }`.

### games

**DEMO credits only — no cash value** (never bought, withdrawn or converted; never on the USDT ledger, wallet, pool or
fee ledgers; no fee on game bets). Provably fair (commit–reveal seeds, HMAC-SHA256 byte stream from
`@gp/shared/fair`). Full contract, formulas, house edges and limits: **[GAMES.md](./GAMES.md)**.

| Method | Path            | Auth   | Description                                                                 |
| ------ | --------------- | ------ | --------------------------------------------------------------------------- |
| GET    | `/games`        | public | Game catalogue (house edge disclosed; simulation mode — no real-money play); playable games carry `play { currency: 'DEMO', fee: '0.00', minBet, maxBet, houseEdgePercent, rtpPercent, rules }` |
| GET    | `/games/{slug}` | public |                                                                             |
| GET    | `/games/credits` | player | DEMO credit balance (starts at 1,000.00), reset availability, DEMO session + today summary |
| POST   | `/games/credits/reset` | player | Back to 1,000.00 — once per hour (429 otherwise), not while a round is open; audited |
| GET    | `/games/{slug}/seeds` | player | Active seed pair (server seed hash, client seed, nonce) + revealed pairs |
| POST   | `/games/{slug}/seeds/client` · `/seeds/rotate` | player | Change the client seed / rotate: reveals the server seed, commits a new one (409 while a round is open) |
| POST   | `/games/{slug}/bets` | player | Instant bet (Pool Dice, Double Side, Pool Roulette, Skyline, Fortune Ring, Pool Keno, Pinfall) — idempotent |
| GET    | `/games/{slug}/bets` | player | My bets for a game (paginated) + totals. Optional filters (applied to the page AND the summary): `from` / `to` (ISO), `result=win\|lose`, `pick=heads\|tails` (Double Side), `outcome=win\|lose\|push` (by NET: payout vs stake) or — Twenty-One — `outcome=blackjack\|bust\|split_double` (any hand of the bet), `search` (ref `CF-52107` / `52107` or nonce); summary adds `wins`, `losses`, `outcomes { win, lose, push }` (by net — a Twenty-One push or insurance-only return is not a win) and, for Double Side, `landed { heads, tails }` |
| GET    | `/games/bets/{id}` · `/games/bets/{id}/verify` | player | One bet · verification bundle (re-derived by the API once the seed is revealed; `replayable: false` + `matches: false` — never a 400 — when the stored inputs can't be replayed with the published rules) |
| GET/POST | `/games/twenty-one/hands[/current]` · `/hands/{id}/action` | player | Twenty-One: deal, `hit|stand|double|split|insurance`, reconnect |
| GET/POST | `/games/vault-sweeper/rounds[/current]` · `/{id}/reveal` · `/{id}/cashout` | player | Vault Sweeper (mines) |
| GET/POST | `/games/high-card/rounds[/current]` · `/{id}/action` · `/{id}/cashout` | player | High Card (hi-lo) |
| GET    | `/games/orbit-rush/state` · `/rounds` · `/rounds/{number}` · `/rounds/{number}/verify` · `/stats` | public | Orbit Rush live state (no crash point before the crash), history (`/rounds` items add `players`, `wagered`, `paidOut` in DEMO credits; optional `from`, `search=CR-55102`), public verification, statistics (`/stats?period=24h\|7d\|30d`: rounds, median, share reaching 2.00×, highest crash, distribution vs the published 0.99 ÷ m) |
| POST   | `/games/orbit-rush/bets` · `/bets/{id}/cashout` · GET `/bets` · `/bets/current` | player | Crash bets (betting window only), manual cash-out; auto cash-out runs server-side. GET `/bets` adds `summary { bets, wagered, returned, net, wins, losses, bestCashOut }` and optional `from` / `result=win\|lose` filters |
| GET    | `/admin/games/overview` · `/admin/games/bets` · `/admin/games/orbit-rush/rounds` | admin `games.read` | Read-only monitoring: measured vs published RTP, bets, rounds — no outcome controls |

New bets use the gaming policy (onboarded, permitted region, not self-excluded / on a break, no `gaming_blocked`), RG
time rules, a due reality check (`409 REALITY_CHECK_DUE`, only between bets) and the player's loss limit counted in DEMO
credits. Any currency other than `DEMO` or a non-simulation game → `403 REAL_MONEY_DISABLED`.

### promotions (DEMO credits only — no cash value)

Full rules, terms and decisions: **[PROMOTIONS.md](./PROMOTIONS.md)**. Every amount is a DEMO credit decimal string. Claims take
`idempotencyKey` and run under `GAMING_POLICY` (+ self-exclusion re-checked in the transaction); reads need an onboarded player
(`eligibility` explains a locked state). There is no endpoint that edits a ranking, a prize or a balance.

| Method | Path | Auth | Description |
| ------ | ---- | ---- | ----------- |
| GET | `/promotions/summary` | player | PROMO-01 hub: ready-to-claim, daily, missions, rakeback, cashback, tournament rank, welcome status |
| GET | `/promotions/claims` | player | Your promotion payouts |
| GET · POST | `/promotions/daily` · `/daily/claim` | player | PROMO-02: 7-day streak (resets 00:00 UTC server time) + weekly missions · claim once per UTC day |
| POST | `/promotions/missions/claim` | player · gaming | `{ missionKey }` — completed mission of the week (progress from settled bets) |
| GET · POST | `/promotions/rakeback` · `/rakeback/claim` | player | PROMO-03: 5 % of the published house edge on settled wagers (per-game table) + weekly cashback (10 % of net losses): the 4-week table **and every older claimable week** (`cashback.older`, `cashback.claimableTotal`) |
| GET | `/promotions/cashback/older` | player | `?before=YYYY-MM-DD&limit=1..26` — the next bounded page (default 12) of claimable cashback weeks older than the 4-week table, newest first (`before` must be a Monday, UTC) |
| POST | `/promotions/cashback/claim` | player · gaming | `{ week }` — any finished week with a net loss, from Monday 10:00 UTC after it; **never expires**. `week` outside `2025-01-06 … 2099-12-28`, not a Monday, or later than the current week → `400` |
| GET | `/promotions/tournament` | public | PROMO-04 weekly tournament, prize tiers, published tie-break, leaderboard — a player is named **only through the community opt-in** (`player: { name, hidden }`; masked `n****k` by default, `Hidden player` otherwise), `isDemo` marks seeded personas. `Cache-Control: public, no-cache` + ETag |
| GET · POST | `/promotions/tournament/me` · `/tournament/claim` | player | own standing · prizes that were **held** (break, self-exclusion, suspension, gaming hold, restricted region) and can be credited now |
| GET · PUT | `/promotions/preferences` | player | **mirror / alias** of the one community setting "Show me on public boards" (`PUT` writes `community_preferences`, audited as `user.community.boards_display_changed`); default off |
| GET | `/promotions/welcome` | player | PROMO-05 terms, bonus balance (apart from the play balance), wagering progress — **side-effect free** (never releases or expires anything) |
| POST | `/promotions/welcome/opt-in` · `/welcome/forfeit` | player | opt-in needs `accepted: true` (never pre-ticked) + `termsVersion` + `idempotencyKey`; forfeit needs `{ confirmed: true, idempotencyKey }` (the key is required: 400 without it) and removes only the bonus |

**Strict bodies.** Every claim / opt-in / forfeit / preferences body (promotions, `POST /vip/rewards/*/claim`, `POST /referrals/payouts[/{id}/cancel]`) is a *strict*
object: an unexpected key — a `currency`, a payout destination — answers `400 VALIDATION_FAILED` instead of being silently ignored. These routes
only ever pay DEMO credits; the web sends no such key.

**Job-only payouts (`promotions` queue, every minute with `JOBS_ENABLED=true`).** `TournamentService.settleDue()` creates every *missed* week window that
has settled Orbit Rush bets (bounded look-back of 104 weeks), settles every ended window and finishes unfinished prize distributions;
`WelcomeService.sweepAll()` pages through **all** active bonuses (keyset by id). Reads never settle, release or expire anything.

**Tournament settlement = two steps, one lock order.** A payout always takes `player advisory lock → promo rows → demo_credit_accounts row →
audit-chain lock`. (1) `freeze` — one short transaction: compare-and-set `scheduled → settled`, bulk insert of the ranking into
`promo_tournament_results` (`createMany`), one `promotions.tournament.settled` audit row written last, **no per-player lock**; (2) `distribute` — one short
transaction **per prize** (`promotions.tournament.prizes_distributed` is audited once, when every prize is credited or deliberately held;
`promo_tournaments.payouts_completed_at`). A prize of a player who cannot receive it now (`PromoEligibilityService.forUserId`: onboarding, suspension,
break / self-exclusion, gaming hold, restricted declared country) stays unpaid (`paid_at` null) and is credited by `POST /promotions/tournament/claim`.

**Contract changes of this fix (shared `@gp/shared/promotions`, `@gp/shared/vip`):**

| View | Field | Meaning |
| ---- | ----- | ------- |
| `TournamentRowView` | `player: { name, hidden }`, `isDemo` | board name resolved by `PreferencesService.playersOf()` (opt-in, masked by default, active accounts only); `isDemo` = `users.is_demo` (label seeded personas with the DEMO tag) |
| `TournamentRowView` | `handle` (**deprecated**) | raw handle only when the player opted in with name style `handle`; `null` for masked and hidden players (never prints a hidden name) |
| `TournamentView.tournament` | `tieBreak: string[]` | the complete published ranking order (points → earlier last round → earlier first round → older account → lower id); tied prizes are not split |
| `TournamentMeView` | `publicDisplay`, `toPass.player` | `publicDisplay` mirrors the community opt-in; `toPass` gains `player` (+ deprecated `handle`) |
| `PromoPreferencesView` | `leaderboardPublic` (= community `showOnPublicBoards`), `nameStyle`, `managedAt` | **meaning changed on purpose:** it is now a mirror of the one public-boards setting (see PROMOTIONS.md §8); the old `promo_preferences.leaderboard_public` flag is no longer read |
| `RakebackView.cashback` | `claimableTotal` (all claimable weeks), `claimableCount`, `older: { weeks, total, totalAmount, pageSize, nextBefore }` | cashback never expires: every unclaimed week with a loss is listed (4-week table + bounded `older` pages) and totalled; the hub's "Ready to claim" uses the same total |
| `HubView` | `cashback.weeks`, `ready.items[].count` | number of claimable cashback weeks behind the hub total |
| `WelcomeView.terms` | `maxBet`, `maxBetRule` | `maxBet` is the cap on the **opening bet**; `maxBetRule` says a Twenty-One double / split adds a stake that is not capped |
| `WelcomeView.wagering` | `releasePending`, `releasePaused` | complete wagering shows `releasePending` (the job releases within about a minute) or `releasePaused` (a break, self-exclusion, restriction / hold or restricted region); an unfinished bonus past its expiry is *shown* as `expired` (persisted by the job) |
| `VipRewardView` | `credited: boolean` | a DEMO credit grant was actually booked for the claim (derived from the claim's grant key, **never** from `source`) — a seeded reward that the player really claims is `credited: true` |

While a welcome bonus is active the games policy refuses an **opening** bet above the published max bet (`400 BONUS_MAX_BET`, before the
bet is placed); a stake added inside an open round (a Twenty-One double / split) is not capped by the bonus and the published terms say so.

### vip (DEMO credits only — no cash value)

Full rules, terms and decisions: **[VIP.md](./VIP.md)**. Status points come from the player's own settled DEMO bets (1 per 1.00
credit wagered, one published rate), levels are derived from the append-only point ledger (rolling 365 days), rewards are DEMO
credit grants (`CreditsService.grantCredits`). Claims take `idempotencyKey` and run under `GAMING_POLICY` (+ self-exclusion
re-checked in the transaction): a player on a break / self-excluded neither accrues nor claims. There is no endpoint that edits
points, a level, a reward, a claim or a balance.

| Method | Path | Auth | Description |
| ------ | ---- | ---- | ----------- |
| GET | `/vip/programme` | public | PUB-10 the published tier table: 5 tiers, 29 levels, thresholds, level-up rewards, weekly / monthly rates — identical for everyone |
| GET | `/vip/me` | player | USR-V1 tier, level, status points, progress, levels reached + reward states, newest weekly reward, weekly estimate, roll-off, `eligibility`, `accruing` |
| GET | `/vip/points` | player | USR-V2 `?filter=all\|originals\|table\|vip&page&pageSize` — KPIs, weekly bars, roll-off schedule, points history (bets + level-ups, running status total) |
| GET | `/vip/rewards` | player | USR-V3 `?limit` — claimable rewards, coming up (locked), claimed / expired history |
| POST | `/vip/rewards/{id}/claim` | player · gaming | `{ idempotencyKey }` — one reward, once (`409 ALREADY_CLAIMED \| NOT_CLAIMABLE_YET \| EXPIRED`) |
| POST | `/vip/rewards/claim-all` | player · gaming | `{ idempotencyKey }` — everything claimable now (`409 NOTHING_TO_CLAIM`) |

### responsible-gaming

All limits and breaks are enforced server-side (entries, game stakes and deposits); nothing here can block a withdrawal.
These routes are open from the first sign-in, **before onboarding** (protective tools: a new player can set limits, take
a break or self-exclude before ever playing); money and gaming routes still answer `403 ONBOARDING_REQUIRED`.
Every change is written to the hash-chained audit log, which also feeds the player's limit history.

| Method | Path                                         | Auth   | Description                                                                                                                         |
| ------ | -------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/responsible-gaming`                        | player | Limits (effective, usage, `resetsAt`, pending increase / removal), `exclusion` (break or self-exclusion), settings, session, 2FA on? |
| PUT    | `/responsible-gaming/limits`                 | player | Set a limit — new or lower limits apply now, increases after a 24 h cool-down                                                       |
| POST   | `/responsible-gaming/limits/remove`          | player | Remove a limit — waits for the 24 h cool-down (cancellable)                                                                         |
| POST   | `/responsible-gaming/limits/cancel-pending`  | player | Cancel a pending increase or removal — the current limit stays                                                                      |
| PUT    | `/responsible-gaming/session-limit`          | player | Session length limit (minutes, `null` = remove) — increases / removal wait 24 h                                                     |
| PUT    | `/responsible-gaming/quiet-hours`            | player | Quiet hours (UTC) — on applies now, off waits 24 h                                                                                  |
| POST   | `/responsible-gaming/settings/cancel-pending`| player | Cancel a pending session-limit change or quiet-hours switch-off                                                                     |
| PUT    | `/responsible-gaming/reality-check`          | player | Reality-check interval (15–240 min) + `pauseGame` / `pushNotification` toggles                                                      |
| POST   | `/responsible-gaming/reality-check/ack`      | player | Answer a reminder: `continue` / `history` / `break` (restarts the interval; logged)                                                 |
| GET    | `/responsible-gaming/session`                | player | Session: started, played today, sessions today, net session / today, next reality check (`due`), `blockedReason`                   |
| POST   | `/responsible-gaming/session/heartbeat`      | player | Activity heartbeat (web: every 60 s while playing) — drives time limits; a session ends after 15 min idle                          |
| GET    | `/responsible-gaming/history`                | player | `?kind=limits\|reality_checks\|all` — your RG changes and reminder answers (from the audit log)                                     |
| POST   | `/responsible-gaming/cooling-off`            | player | Break of 24 h / 7 d / 30 d, immediate; cannot be shortened — 409 while a break or self-exclusion of the same or a longer length is running (a repeat never restarts it) or one already ends later; a longer break or a self-exclusion extends it |
| POST   | `/responsible-gaming/self-exclusion`         | player | Self-exclude immediately. 6m / 1y / 5y / permanent need `phrase: "SELF-EXCLUDE"` + `acknowledged: true` (+ `totpCode` when 2FA is on: authenticator **or backup code**) |
| POST   | `/responsible-gaming/self-exclusion/reopen`  | player | After a 6m / 1y / 5y self-exclusion ended: ask to reopen — starts a 24 h cool-down (idempotent; 409 while it is still running or permanent) |
| POST   | `/responsible-gaming/self-exclusion/reopen/confirm` | player | After the cool-down and with a deposit limit + a loss limit set: reopen (409 before / 400 `missingLimits`) |

Time rules (`assertCanParticipate`): the daily `session_time` limit, the session-length limit and quiet hours block **new**
entries / bets with `422 RG_LIMIT_EXCEEDED` (`details.type` = `daily_time_limit` / `session_limit` / `quiet_hours`).
Breaks and self-exclusion answer `403 SELF_EXCLUDED` (`details.kind` = `cooling_off` / `self_exclusion`) on entries and
deposits; withdrawals and history stay available (incl. `GET /deposits`, `/deposits/ref/…` and the DEMO
confirmations route — only new deposits are paused).

**Nothing reopens automatically after a self-exclusion.** A break (24 h / 7 d / 30 d) ends on its date. A 6m / 1y / 5y
self-exclusion stays in force after its end date (`exclusion.reopen` = `awaiting_request`, also on
`/auth/account-status` → `selfExclusion.reopen`) until the player asks to reopen, waits the 24 h cool-down
(`cooling_down`), sets a deposit limit and a loss limit (`ready`, `missingLimits`) and confirms. Permanent never
reopens here. Every step is audited (`user.rg.reopen_requested`, `user.rg.reopened`).

Enforcement details: deposits and entries take a per-player advisory lock before the usage check, so parallel requests
cannot both pass a limit; refunds only offset stakes bought in the same period (a refund today for yesterday's
cancelled round does not free today's limit); an entry purchase counts as play activity (like a heartbeat) inside its
transaction, so the daily time and session-length limits accrue without client heartbeats.

### history (player financial + gaming history)

| Method | Path                              | Auth   | Description                                                                                                  |
| ------ | --------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------ |
| GET    | `/history/summary`                | player | Deposits / withdrawals / platform + network fees / rewards / refunds KPIs                                    |
| GET    | `/history/transactions`           | player | Paginated history: `types=deposit,withdrawal,…`, `status`, `network`, `from`, `to`, `q` (reference / hash)   |
| GET    | `/history/transactions/export`    | player | CSV (`format=csv\|csv_semicolon`, `includeHashes`) of the same filters — every export is audited            |
| GET    | `/history/fees`                   | player | Fee lines: 0.05 USDT platform fee per entry purchase and network fees per withdrawal (separate lines)       |
| GET    | `/history/entries`                | player | My Global Pool entries grouped by round (`status`, `roundFrom`, `roundTo`, `sort`) + odds share (rounded down) + result |
| GET    | `/history/rounds/active`          | player | Open / drawing rounds where I hold entries (+ `share` = my entries ÷ all entries, 6 dp, rounded DOWN)         |
| GET    | `/history/rounds/results`         | player | Settled / cancelled rounds I took part in                                                                    |
| GET    | `/history/winnings`               | player | Prizes, refunds and rewards split into owed vs settled                                                       |
| GET    | `/history/games`                  | player | My games: active rounds, recently played games, 30-day totals (Global Pool and simulation reported apart)   |
| GET    | `/history/game-rounds` (+`/export`) | player | Game results with commit–reveal seeds (server seed only after the session ended); CSV export audited       |
| GET    | `/history/favourites`             | player | Favourite games                                                                                              |
| PUT    | `/history/favourites/{slug}`      | player | Add a favourite (idempotent)                                                                                 |
| DELETE | `/history/favourites/{slug}`      | player | Remove a favourite                                                                                           |

DEMO simulation game history for @nova.k (idempotent, never touches the ledger):
`DEMO_MODE=true pnpm --filter @gp/api exec tsx prisma/seed-history-demo.ts`. Its Double Side rows are real engine bets
(`prisma/seed-history-flips.ts` settles them with `playInstant('double-side', …)`; params, published outcome shape, rules
version, revealed pair) — `GET /games/bets/:id/verify` answers `replayable: true, matches: true`; re-running the seed replaces
the dice-shaped Double Side rows an older run wrote (P4-G01).

### compliance

| Method | Path                 | Auth   | Description                                                                       |
| ------ | -------------------- | ------ | --------------------------------------------------------------------------------- |
| GET    | `/compliance/region` | public | Is the platform available from the current location? (no bypass hints, by design) |
| GET    | `/compliance/geo`    | public | PUB-21 / ERR-05 gate decision: `decision` permitted · restricted, country + name, `source`, optional `?declared=PT` check, `minAge`, `stillAvailable`, `paused` (no reason codes, no bypass hints) |

Location source, in order: DEV ONLY (`NODE_ENV=development`, ignored by every other build) `X-GP-Dev-Country: US` or
`?devCountry=US` per request; the CDN header `GEO_COUNTRY_HEADER` (default `cf-ipcountry`, e.g. `x-country`) only with
`TRUST_PROXY=true`; `DEV_COUNTRY_OVERRIDE` outside production; else unknown (fail-closed in production). Decided against
`geo_rules` (explicit allow / block) then `RESTRICTED_COUNTRIES`; every new-stake / new-deposit route enforces the same
answer (`test/gates.e2e-spec.ts` checks every such route from the route inventory).

### kyc

| Method | Path         | Auth   | Description                                                      |
| ------ | ------------ | ------ | ---------------------------------------------------------------- |
| GET    | `/kyc`       | player | KYC level, status and the resulting daily withdrawal limit       |
| POST   | `/kyc/start` | player | Start verification for a level (provider interface; mock in dev) |

KYC flow (AUTH-11…17, account module). Documents go to the KYC provider (mock in dev): the API stores metadata,
SHA-256 and check results in `kyc_records.details` — never the files.

| Method | Path                           | Auth   | Description                                                                                         |
| ------ | ------------------------------ | ------ | --------------------------------------------------------------------------------------------------- |
| GET    | `/kyc/application`             | player | Open (or latest) application: status, next step, requirements, documents, liveness, check results   |
| POST   | `/kyc/application`             | player | Start / resume a level above the current one (L3 needs L2); personal details carry over             |
| PUT    | `/kyc/application/details`     | player | AUTH-12: legal name, 18+ DOB, nationality, address + postal format, occupation, PEP, accuracy (true) |
| POST   | `/kyc/application/documents`   | player | AUTH-13: one document side (type/side/file name/mime/size/sha256); mock quality check (< 40 KB = blurry) |
| POST   | `/kyc/application/liveness`    | player | AUTH-14: mock liveness (≥ 3 s passes); 3 attempts, then manual review                                  |
| POST   | `/kyc/application/submit`      | player | AUTH-15: submit (L1 approved instantly; L2/L3 → in_review + notification; audited)                    |
| GET    | `/kyc/documents`               | player | A5: documents on file (metadata only) + counts                                                        |
| POST   | `/dev/kyc/reject`              | player | DEMO only: mock rejection with failed checks → resubmission_required (only those items are redone)    |

### notifications

| Method | Path                       | Auth   | Description                             |
| ------ | -------------------------- | ------ | --------------------------------------- |
| GET    | `/notifications`           | player | Notifications (paginated, ?unread=true, ?category=security\|transactions\|rounds\|promotions\|account) + per-category `counts` |
| POST   | `/notifications/read-all`  | player |                                         |
| POST   | `/notifications/{id}/read` | player |                                         |

### referrals

Referral / affiliate programme (PUB-11, USR-R1…R5) — **DEMO credits only, no cash value**; see REFERRALS.md. Commission =
20 % of the invited players' platform-fee rows (`fee_ledger`, read-only) of SETTLED rounds, after their KYC, inside 12 months
of sign-up; a payout is only a REQUEST (execution disabled, `REAL_MONEY_ENABLED=false`).

| Method | Path                         | Auth                  | Description                                                                                                       |
| ------ | ---------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------- |
| GET    | `/referrals/code/{code}`     | public (throttled)    | Is the code valid? Returns only a MASKED inviter handle                                                           |
| POST   | `/referrals/clicks`          | public (throttled)    | `{ code, channel }` — one counted click per **network address** per code per UTC day (the User-Agent is not part of the key, so a script cannot mint a row per User-Agent); the stored hash is salted with the UTC day and the code (unlinkable across days / codes); nothing is recorded for a request the geo check treats as restricted — the answer is the same `{ counted: false }` |
| GET    | `/referrals/me`              | player                | USR-R1: code + link, KPIs, earnings (lifetime = paid + in review + available + pending), payout requirements     |
| GET    | `/referrals/stats?range=`    | player                | USR-R2: `7d` \| `30d` \| `90d` — funnel, daily earnings, channels, active players                                |
| GET    | `/referrals/invited`         | player                | USR-R3: `?filter=all\|active\|inactive\|unverified&q=&page=&pageSize=` — MASKED handles, totals only            |
| GET    | `/referrals/earnings`        | player                | USR-R4: monthly chart, worked example, earnings by round (settled / pending / cancelled / skipped)                |
| GET    | `/referrals/payouts`         | player                | USR-R5: available, requirements, open request, history (`executionDisabled: true`)                                |
| POST   | `/referrals/payouts`         | player + step-up      | Payout REQUEST `{ amount, confirmTerms: true, termsVersion, idempotencyKey }` + `x-step-up-token` (purpose `referral_payout`) — ≥ 20.00, KYC L2, one open request, RG / geo / hold checks |
| POST   | `/referrals/payouts/{id}/cancel` | player            | Cancel your own `requested` payout (idempotent)                                                                   |
| GET    | `/admin/referrals/fraud-flags` | admin `affiliates.read` | Rule-based fraud flags (read-only here; a flag is decided at `/admin/affiliates/fraud/:id/actions`)                              |

`POST /auth/onboarding` accepts an optional `referralCode` (+ `referralChannel`): the code the player saw and kept on the
sign-up form is attributed once, in the onboarding transaction (unknown code → 400 `VALIDATION_FAILED`, `details.field =
referralCode`). There is no route that re-assigns an attribution, edits a code, approves or executes a payout.

### community (Winners Hall + Leaderboard — settled results only, DEMO credits)

Read-only; nothing here creates, edits, ranks by hand or hides a result, changes odds or touches a balance / the USDT ledger. A player is named
only while they have opted in (`PUT /community/preferences`, default OFF, explicit); everyone else is `Hidden player` (wins) or absent
(leaderboard). Public routes: anonymous, throttled (`COMMUNITY_THROTTLE_LIMIT`, **240** / min / client / route since fx18 — it was 60; see "pass 4 follow-ups"), `pageSize` ≤ 50, `Cache-Control: public,
no-cache` + ETag, 20 s server cache whose key carries the opt-in fingerprint (a switch-off shows on the next request). See COMMUNITY.md.

| Method | Path                          | Auth                | Description |
| ------ | ----------------------------- | ------------------- | ----------- |
| GET    | `/community/winners`          | public (throttled)  | PUB-05 list: `?scope=all\|pool\|games&game=<slug\|global-pool>&period=24h\|7d\|30d\|all&minPrize=0\|100\|1000\|10000&sort=newest\|win\|multiplier&page=&pageSize=` → `{ serverTime, query, from, total, page, pageSize, rows[{ id, kind pool\|game, game{slug,name}, player{name,hidden}, amount, unit USDT\|DEMO, at, multiplier, stake, reference, pool{roundNumber,place,shareBps,poolAmount}, proof{kind round\|orbit_round\|commitment,label,href,verifiable,commitment,provider}, isDemo }] }`. `isDemo` = the winner is a seeded fictional DEMO persona (`users.is_demo`) or a DEMO history snapshot without an account — never inferred from the handle; a real player's DEMO-credit win is `false`. `proof.commitment` is `null` for a hidden player (it would group their wins). `scope=all` is newest-first only (two units) — `sort=win` there, or `multiplier` for pool prizes, is `400` |
| GET    | `/community/winners/summary`  | public (throttled)  | Latest settled round + podium + paid total, next round (real close time), last 3 settled rounds (paid total, cancelled / refunded numbers between them), biggest prize of 7 days, prize split, `verifiableRounds { verifiable, settled }` |
| GET    | `/community/leaderboard`      | public (throttled)  | PUB-06: `?period=day\|week\|month\|all&metric=wagered\|multiplier\|win&page=&pageSize=` → `{ window { period, from, resetsAt }, listedPlayers, totals, rows[{ rank, player{name,hidden:false}, isDemo, bets, wagered, bestMultiplier, bestWin }] }` — opted-in players only, DEMO credits; `isDemo` as above (seeded persona → show a DEMO tag) |
| GET    | `/community/leaderboard/me`   | player              | Your own numbers for the window (always yours, listed or not), `rank` only while you are on the public board, `publicDisplay { enabled, nameStyle }` |
| GET    | `/community/preferences`      | player              | `{ showOnPublicBoards, nameStyle masked\|handle, previewName, updatedAt }` — default OFF / masked |
| PUT    | `/community/preferences`      | player              | `{ showOnPublicBoards: boolean (required), nameStyle? }` — audited `user.community.boards_display_changed`; never blocked by a break / self-exclusion |

### dev (DEMO only)

| Method | Path                                     | Auth   | Description                                                                                        |
| ------ | ---------------------------------------- | ------ | -------------------------------------------------------------------------------------------------- |
| POST   | `/dev/deposits/simulate`                 | player | DEMO only: simulate a confirmed test-USDT deposit (same ledger postings as a real one; idempotent) |
| POST   | `/dev/deposits/{reference}/confirmations` | player | DEMO only: add simulated confirmations to a `mode: "progressive"` DEMO deposit; credited by the regular posting at N — or kept in Pending (`held` set) while an admin restriction applies (`account_suspended` / `deposits_blocked`); advance again once lifted. A break or self-exclusion does **not** hold it: the player finishes a deposit already sent and its funds stay withdrawable |
| POST   | `/dev/kyc/approve`                       | player | DEMO only: mock-provider approval of your KYC level                                                |
| POST   | `/dev/withdrawals/{id}/simulate-confirm` | player | DEMO only: simulate broadcast + on-chain confirmation of a QUEUED withdrawal                       |
| POST   | `/dev/pool/rounds/{number}/close` · `/draw` · `/settle` | player | DEMO only, DEMO rounds only (QA): run the next REAL lifecycle step now — close (freeze entries + thresholds) → draw (mock VRF request, or cancel with refunds below the thresholds) → settle (winners = `selectWinners(word, entries)`, prizes to Owed). Refused for real rounds (403), on-chain-mirrored rounds and a non-mock provider (409); audited (`dev.round.*`) |

### admin · auth

| Method | Path                  | Auth   | Description                                                                                |
| ------ | --------------------- | ------ | ------------------------------------------------------------------------------------------ |
| POST   | `/admin/auth/login`   | public | Admin login: email + password (argon2id) + MANDATORY TOTP; lockout after repeated failures |
| POST   | `/admin/auth/logout`  | admin  |                                                                                            |
| GET    | `/admin/auth/me`      | admin  |                                                                                            |
| POST   | `/admin/auth/refresh` | public | Rotate the refresh token (reuse of an old one revokes the whole session family)            |

### admin

| Method | Path                                                  | Auth  | Description                                                                                   |
| ------ | ----------------------------------------------------- | ----- | --------------------------------------------------------------------------------------------- |
| GET    | `/admin/affiliates`                                   | admin | Affiliates (STUB)                                                                             |
| GET    | `/admin/aml/alerts`                                   | admin |                                                                                               |
| POST   | `/admin/aml/alerts/{id}/resolve`                      | admin | Resolve / dismiss / escalate an open / under-review (or escalated) alert (reason + MFA; decision + audit in one transaction; a closed alert → 409) |
| GET    | `/admin/approvals`                                    | admin | Four-eyes approvals awaiting a second admin — only requests of modules you may read (same rule as the inbox) |
| GET    | `/admin/audit-logs`                                   | admin | Hash-chained audit log (newest first)                                                         |
| GET    | `/admin/audit-logs/verify`                            | admin | Recompute the audit hash chain end-to-end — only for `audit.read` + `system.read` (the S5 rule); every other `audit.read` holder gets the last recorded result, `cached: true`, with nothing recomputed or written (fx14, power#1) |
| GET    | `/admin/dashboard`                                    | admin | KPIs (30 d) computed from the ledger + reconciliation status                                  |
| GET    | `/admin/feature-flags`                                | admin |                                                                                               |
| GET    | `/admin/ledger/balances`                              | admin | Balance per ledger account type (read-only — ledger rows can never be edited)                 |
| GET    | `/admin/ledger/reconciliation`                        | admin | Ledger invariants: total = 0, every posting balanced, pool accounts = projections             |
| GET    | `/admin/rounds`                                       | admin | Rounds (read-only — results come only from verifiable randomness)                             |
| GET    | `/admin/rounds/{number}`                              | admin |                                                                                               |
| GET    | `/admin/users`                                        | admin `users.read` | `?q` = handle (contains) · GP- id (equals) · e-mail by EXACT equality only with `users.pii.read` (audited `user.pii.search`); `amlOpenAlerts` / `amlRiskLevel` are `null` without `aml.read`; throttled (fx19, security#0 / #1) |
| GET    | `/admin/users/{id}`                                   | admin `users.read` | `amlAlerts` is `null` without `aml.read`; `restrictions[].reason` / `liftReason` are `null` without `users.restrict`, `aml.read` or `rg.read` (fx19, security#0) |
| POST   | `/admin/users/{id}/restrictions`                      | admin | Apply a restriction (reason + MFA re-auth; audited)                                           |
| POST   | `/admin/users/{id}/restrictions/{restrictionId}/lift` | admin | Lift a restriction (reason + MFA re-auth; audited)                                            |
| GET    | `/admin/withdrawals`                                  | admin | Withdrawal queue (default: open states) with four-eyes approval progress                      |
| POST   | `/admin/withdrawals/{id}/approve`                     | admin | Approve an under-review withdrawal (reason + MFA; flagged → second, different admin required) |
| POST   | `/admin/withdrawals/{id}/reject`                      | admin | Reject a withdrawal (reason + MFA; funds return to the player’s Available; audited)           |

### WebSocket: socket.io namespace `/pool`

| Event (server → client) | Payload                                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pool:snapshot`         | on connect and after `pool:subscribe`: `{ round: { id, number, status, closesAt, entries, participants, poolBalance, platformFees, isDemo } }`         |
| `pool:update`           | after every entry purchase: `{ type, roundId, roundNumber, status, entries, participants, poolBalance, platformFees, closesAt, lastPurchase { handle, hidden, entries, amount, at }, isDemo }` — broadcast to everyone: the buyer is named only when opted in ([Public identity](#public-identity)), no per-viewer data |
| `round:status`          | lifecycle change: `{ type, roundId, roundNumber, status, at }`                                                                                         |

The socket is read-only: clients cannot change state over it. CORS follows `CORS_ORIGINS`. With
`SOCKET_IO_REDIS_ADAPTER=true` broadcasts go through the socket.io Redis adapter (`@socket.io/redis-adapter`,
channel prefix `BULLMQ_PREFIX`), so an event raised on any API replica (e.g. the worker that settles a round) reaches
clients connected to every replica.

### WebSocket: socket.io namespace `/crash` (Orbit Rush)

| Event | Direction | Payload |
| ----- | --------- | ------- |
| `crash:snapshot` | server → client | on connect / `crash:subscribe`, to ONE socket: live round (commitment, phase — never the crash point before the crash), multiplier, live bets (`player`, `hidden`, and `mine` for the socket's own bet), last 20 crash points |
| `crash:phase` · `crash:tick` · `crash:bet` · `crash:cashout` · `crash:crashed` | server → client | phase changes, 100 ms multiplier frames, bets, cash-outs, crash (crash point + revealed seed). `bet` / `cashout` carry `player` + `hidden` per [Public identity](#public-identity) and no `mine` (broadcast) |
| `crash:bet` · `crash:cashout` | client → server (handshake `auth.token`) | place a bet / cash out; ack `{ ok, bet }` or `{ ok: false, error }` (same policy as REST) |

The crash loop runs with `JOBS_ENABLED=true`, or alone with `CRASH_LOOP_ENABLED=true` (no BullMQ workers — e.g. a QA / game instance; unset = follows `JOBS_ENABLED`), on one replica (Redis lease); see [GAMES.md](./GAMES.md#4-orbit-rush-crash).

### Capabilities that deliberately do not exist

No endpoint, admin or otherwise, sets results, chooses winners, settles a round by hand, credits or debits a balance,
or edits or deletes ledger rows. `POST /admin/rounds/:id/winner`, `PATCH /admin/ledger/entries/:id` and similar paths
return `404` (covered by e2e tests). Settlement runs only inside the round lifecycle, from a fulfilled random word. The
DEMO-only `/dev/pool/rounds/{number}/close|draw|settle` helper (404 in production / with real money; DEMO rounds only)
merely triggers those same lifecycle steps early — it takes no input that could influence winners or amounts.

### admin · console (admin-a)

| Method | Path                                    | Auth  | Description                                                                                                       |
| ------ | --------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------- |
| GET    | `/admin/approvals/inbox`                | admin | Four-eyes inbox (`?view=open\|waiting_for_me\|created_by_me\|decided_today\|expired`) with counts and your role per request — only requests of modules you may read (withdrawals → `withdrawals.read`, restrictions → `users.read`, role changes → `system.read`, breaker → `rounds.read`) |
| GET    | `/admin/approvals/{id}`                 | admin | One request: eligible approvers + its audit trail (`403` without the module's read permission)                    |
| POST   | `/admin/approvals/{id}/approve`         | admin | Second approver (different admin, own reason + fresh MFA); the requested action runs in the same transaction       |
| POST   | `/admin/approvals/{id}/reject`          | admin | Reject (reason + MFA): nothing changes (a flagged withdrawal is rejected → funds back to Available)                |
| POST   | `/admin/approvals/{id}/withdraw`        | admin | Requester withdraws their own pending request (reason; audited). A request another module owns (games, blockchain, compliance, system, affiliate payouts) is refused with `400` + `details.decideAt` / `details.withdrawAt` — it is withdrawn at its own endpoint so the module's own audit action (`games.request.withdrawn`, `chain.change_request.withdrawn`, …) and bookkeeping run (fx8). The circuit-breaker requests have no endpoint of their own and are still withdrawn here |
| GET    | `/admin/user-stats`                     | admin | Users KPIs (total, active 30 d, KYC verified, restricted)                                                         |
| GET    | `/admin/users/{id}/account`             | admin | Masked PII, consents, security, sessions                                                                          |
| POST   | `/admin/users/{id}/pii/reveal`          | admin | Reveal ONE field (`email` · `date_of_birth` · `last_ip`) with a reason (`users.pii.read`; audited, value not logged) |
| GET    | `/admin/users/{id}/wallets`             | admin | Linked wallets / whitelist / deposit addresses (read-only)                                                        |
| GET    | `/admin/users/{id}/kyc` · `/aml`        | admin | KYC records + limits by level · AML alerts + rule-based read-only risk score (`kyc.read` / `aml.read`)            |
| GET    | `/admin/users/{id}/transactions`        | admin | Paginated history + lifetime flows + ledger balances                                                              |
| GET    | `/admin/users/{id}/responsible-gaming`  | admin | RG limits / usage / self-exclusion history (`rg.read`; admins cannot loosen limits)                                |
| GET    | `/admin/roles` · `/admin/permissions`   | admin | Live RBAC matrix + permission policy (`system.read`)                                                              |
| POST   | `/admin/roles/{key}/change-requests`    | admin | REQUEST a role-permission change (`admins.manage`, reason + MFA) → four-eyes; Super Admin role is fixed            |
| GET    | `/admin/system/health`                  | admin | DB, Redis, queues, randomness, chains, kill switches, ledger invariants                                           |
| GET    | `/admin/alerts` · POST `/admin/alerts/{key}/ack` | admin | Live alerts computed from real state (role-filtered; each item says `canAcknowledge`) · acknowledge (audited, changes nothing else) — needs a WRITE permission of the alert's module, else `403 ACK_NOT_ALLOWED` (fx19, security#9) |

`GET /admin/users` also accepts `status`, `kycLevel`, `restricted=yes|no` and returns `totalBalance` (ledger) and the
open-AML `amlRiskLevel` per row. **Restrictions:** `withdrawals_frozen` and `account_suspended` need four eyes
(`RESTRICTION_REQUIRES_FOUR_EYES` in `@gp/shared/enums`): `POST /admin/users/{id}/restrictions` then answers
`{ status: 'pending_approval', approval: { id, ref, expiresAt } }` and nothing changes until a different admin with
`users.restrict` approves. `gaming_blocked` / `deposits_blocked` still apply immediately (`status: 'active'`). Requests
expire after `FOUR_EYES_EXPIRY_HOURS` (4) and then change nothing.
Requests created by other modules (e.g. the NEW-entries circuit breaker `pool.entries.pause|resume`, games, blockchain, compliance, system, affiliate payouts) appear in the inbox
with their `decideAt` page; `/admin/approvals/{id}/approve|reject|withdraw` refuse them (`400`, `details.decideAt`). Their `yourRole` is now computed like for native requests (fx8):
`requester` (you asked: "You requested"), `external` (you hold the permission / role that may decide it: "Decide in its module"), `not_eligible` ("Not your role"), `decided`.
`GET /admin/permissions` carries `policyNote` next to `policy` where three flags are not the whole truth (see `system.config.manage` below).

## Ledger model

Append-only double entry: `ledger_postings` (one business event) and `ledger_entries` (its lines).

- **Signed amounts:** `+` = value into the account, `−` = value out. **Every posting has at least 2 non-zero lines that
  sum to exactly 0.** This is validated in code (`normalizePosting`) and again by a deferred constraint trigger at
  COMMIT.
- **Balance** of an account = Σ of its lines. User buckets and liabilities are positive; `chain_clearing:<network>`
  mirrors custody holdings and runs negative. The whole ledger always sums to `0.00`.
- **Immutable:** database triggers reject `UPDATE` / `DELETE` / `TRUNCATE` on `ledger_postings`, `ledger_entries`,
  `pool_ledger`, `fee_ledger`, `audit_logs` and `withdrawal_events`. Corrections are new reversing postings.
  The DEMO-credit and promotion tables are append-only the same way (migration `20261202090000_append_only_guards`):
  `demo_credit_entries`, `promo_claims`, `vip_point_entries`, `vip_level_ups`, `vip_rewards`, `vip_reward_claims` reject UPDATE /
  DELETE / TRUNCATE; `promo_bonus_grants` keeps its accepted terms immutable and its status moves one way
  (`active → completed | forfeited | expired`, a completed grant releases exactly the bonus); `promo_tournaments.settled_at` is set once
  with the settle; `referral_codes` are never changed, deleted or re-issued (a code can be disabled once); every guarded table also
  rejects TRUNCATE. The only opt-in anywhere is the session setting `gp.allow_truncate = 'on'` (test resets; TRUNCATE only — DELETE has
  no bypass). Deleting a player never cascades into these tables: an erasure request anonymises the `users` row instead.
- **Time zone:** every `timestamp` column holds UTC wall-clock time, so the database session time zone must be UTC (the migration
  `20261202091000_pin_db_timezone` pins the database; the API starts every connection in UTC, asserts it at boot and refuses to start
  otherwise; raw SQL spells conversions out with `utcTs()` / `utcNow`). See DEPLOY.md.
- **Concurrency:** touched user-bucket rows are locked `FOR UPDATE` (sorted ids) inside the transaction; a debit that
  would overdraw a user bucket fails with `INSUFFICIENT_FUNDS`. A unique `event_key` prevents posting one event twice.

| Account (`ledger_accounts.code`)                         | Type               | Meaning                                                                          |
| -------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------- |
| `user:<id>:available` / `:locked` / `:pending` / `:owed` | `user_*`           | player buckets                                                                   |
| `pool:<round id>`                                        | `pool`             | Σ entry amounts of one round (platform fees never enter it)                      |
| `fees`                                                   | `fees`             | platform fees (0.05 per qualifying entry), mirrored line by line in `fee_ledger` |
| `prize_liability`                                        | `prize_liability`  | settled pools awaiting allocation to winners (0 after settlement)                |
| `refunds`                                                | `refunds`          | clearing account for cancelled-round refunds                                     |
| `operator_revenue`                                       | `operator_revenue` | recovered withdrawal network fees; DEMO reward funding                           |
| `chain_clearing:<network>`                               | `chain_clearing`   | on-chain custody counterpart of deposits and withdrawals                         |

**Player balances** (`GET /wallet/balances`): Available = `user_available`; Pending = `user_pending`; Owed =
`user_owed`; **Locked = `user_locked` (pending withdrawals) + the player's attributed lines in the POOL accounts of
rounds that are open, closed or drawing** (entry stakes; `ledger_entries.user_id` records the beneficial owner).
Total = the sum of the four.

| Event                                    | Posting kind                      | Lines                                                                                         |
| ---------------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------- |
| deposit detected                         | `deposit_detected`                | `chain_clearing −a`, `pending +a`                                                             |
| deposit confirmed (N confirmations)      | `deposit_credited`                | `pending −a`, `available +a`                                                                  |
| buy n entries                            | `entry_purchase`                  | `available −10.05·n`, `pool +10.00·n`, `fees +0.05·n`                                         |
| withdrawal requested                     | `withdrawal_lock`                 | `available −a`, `locked +a`                                                                   |
| withdrawal rejected / failed / cancelled | `withdrawal_release`              | `locked −a`, `available +a` (no fee charged)                                                  |
| withdrawal confirmed                     | `withdrawal_settle`               | `locked −a`, `chain_clearing +(a − networkFee)`, `operator_revenue +networkFee`               |
| round settled                            | `round_settlement`, `prize_award` | `pool −P`, `prize_liability +P`; then `prize_liability −P`, `owed(winner) +prize` per winner  |
| round cancelled                          | `round_refund`                    | per player: `pool −s`, `refunds +s`, `refunds −s`, `owed +s` (platform fees are not refunded) |
| claim owed                               | `owed_claim`                      | `owed −x`, `available +x`                                                                     |
| DEMO history / rewards                   | `demo_opening_balance`, `reward`  | seed only                                                                                     |

Reconciliation (`GET /admin/ledger/reconciliation`): the ledger total is 0, no posting is unbalanced, and every
unsettled round's POOL balance equals its `rounds.pool_amount` projection. Settlement refuses to run if they differ.

## Flows

### Player sign-in (Privy) and onboarding

1. The web app signs in with Privy (email OTP, social or wallet) and gets an access token (ES256).
2. `POST /auth/session` verifies the token (`PrivyClient.verifyAuthToken`), upserts the user by Privy DID, syncs the
   linked email and wallets and records the Privy session (`sid`) as a device. The response has `onboardingRequired`.
3. `POST /auth/onboarding {handle, country, dateOfBirth?, consents}`: 18+, permitted jurisdiction, terms and privacy
   must each be explicitly `true`; `marketingOptIn` is separate. The country of residence and the request location
   must be permitted (`451 GEO_RESTRICTED`). Until onboarding is done, every money or gaming route answers
   `403 ONBOARDING_REQUIRED`.
4. DEV MOCK: `POST /auth/dev/token` issues HS256 tokens signed with `PRIVY_MOCK_SIGNING_SECRET` (refused in production).

### Step-up 2FA

`POST /auth/2fa/enroll` returns the secret and otpauth URI; `POST /auth/2fa/confirm {code}` activates 2FA and returns
10 backup codes (shown once). Withdrawals, whitelist changes and security settings need either `totpCode` in the
request or a single-use `X-Step-Up-Token` from `POST /auth/2fa/challenge {purpose, code}` (5 min, bound to user,
session and purpose). Each TOTP time step is accepted once; 5 wrong codes pause step-up for 15 min
(`423 STEP_UP_LOCKED`).

### Deposit (hybrid custody, Arbitrum Sepolia)

`GET /deposits/address?network=arbitrum` assigns the next HD index of `DEPOSIT_XPUB` (public key only; a throwaway dev
xpub is generated when unset). The watcher job (every `DEPOSIT_WATCHER_POLL_SECONDS`, `DepositChainWatcherService`)
reads test-USDT `Transfer` logs to assigned addresses (block cursor in `chain_cursors`, chunked ranges), records
`confirming` deposits (posting `deposit_detected`, CHAIN_CLEARING → PENDING) and credits them after
`DEPOSIT_CONFIRMATIONS_ARBITRUM` (20) confirmations (`deposit_credited`, PENDING → AVAILABLE). Without an RPC URL or
token address it skips. DEMO: `POST /dev/deposits/simulate` posts the same two postings at once; with
`mode: "progressive"` it records the deposit as detected (0 / 20) and `POST /dev/deposits/:reference/confirmations`
adds simulated blocks until it is credited (wallet deposit-flow QA); at N an admin restriction (`account_suspended` /
`deposits_blocked`) keeps it in Pending until it is advanced again after the restriction is lifted. A break,
self-exclusion, the kill switch and RG limits do not hold a DEMO deposit (they refused the simulation up front), so a
player on a break finishes a deposit already sent and can withdraw it (P3-R27).

**Re-org safety.** Idempotent by `(network, txHash, logIndex)` (unique index + posting event keys). Each pass first
re-checks every unconfirmed deposit against the canonical chain through its receipt, then scans; the scan always
re-reads the last N blocks (N = required confirmations).

| Observation                                  | Effect                                                                                                    |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| receipt in another block / new log index     | block number, hash and log index updated; confirmations restart; credited once it is N deep               |
| receipt missing (block re-orged out)         | `reorg_seen_at_block` set, confirmations 0, "Network re-organisation detected — waiting for re-inclusion" |
| still missing N blocks after that            | `deposit_reversed` posting (PENDING → CHAIN_CLEARING), status `rejected`, transaction `failed`, notified  |
| receipt reverted / matching Transfer missing | reversed the same way                                                                                     |
| a reversed deposit's transfer is back        | the SAME deposit is reopened (`confirming`, `deposit_detected` posted again under a new event key) — never a second deposit |
| several identical Transfers in one tx        | one deposit per `(txHash, logIndex)`; a re-org that shifts the indices re-indexes all deposits of the tx together (a sibling whose transfer is gone is moved out of the way, then reversed); a batch of reversed deposits re-included at shifted indices is reopened in one pass |
| N confirmations, but a hold applies          | stays in Pending (`under_review`, "On hold — …"), player notified (`deposit.held`), re-checked every pass |

Credit happens only from a fresh receipt with ≥ N confirmations. Credited deposits are final (that is what N is for).
The watcher only reads an RPC whose `eth_chainId` equals `EVM_CHAIN_ID` (else the pass is skipped with an ALERT), and
one failing transaction never stops the pass for everyone else.

**Holds before Available (on-chain deposits).** On-chain funds cannot be refused, but before a confirmed deposit is
credited the same server-side rules as the deposit routes apply: `account_suspended` / `deposits_blocked`, an active
break or self-exclusion, the `deposits.enabled` kill switch and the player's RG deposit limits (counted on deposits
credited in the period). While one applies the deposit stays in **Pending** (never stakeable) and is credited by the
normal path once it no longer applies. A deposit that would exceed a limit is held as a whole. DEMO simulations keep
refusing up front and are held for the two admin restrictions only (see above); the hold of on-chain money during a
break or self-exclusion, and how held money is returned, remain the open R03 owner decision and are not extended to
DEMO. `GET /deposits` and `/deposits/ref/{reference}` return `held` (the reason, or `null`) for a deposit that is on
hold, so the tracker can say so.

### Enter a round

`POST /pool/rounds/:roundId/entries {entries, idempotencyKey}` runs one DB transaction: lock the round row → check it
is open and before `closesAt` → RG participation and loss limits, self-exclusion → `entry_purchase` posting
(balance-checked) → sequential tickets `E-<round>-<seq>` → `pool_ledger` / `fee_ledger` rows → round projections →
notification. Afterwards `pool:update` is broadcast. Example: 35 entries → Available −351.75, Locked +350.00,
fees +1.75.

### Withdrawal

`POST /withdrawals {network, address, amount, idempotencyKey, totpCode?}`: feature flag → the KYC level must allow
withdrawals (`DAILY_WITHDRAWAL_LIMIT`, else `403 KYC_REQUIRED`) → step-up → daily limit (read under a per-player
advisory lock, so concurrent requests cannot together exceed it) → new-address cool-down → `withdrawal_lock` posting → state machine (`WITHDRAWAL_TRANSITIONS` in `@gp/shared`):

```text
requested → risk_check → queued ─────────────────→ broadcast → confirmed
                       ↘ under_review → queued ↗            ↘ failed (funds returned)
                       ↘ rejected (funds returned)    cancelled by the player before broadcast (funds returned)
```

AML screening (mock, 6 checks): a sanctioned destination is rejected; a new destination, a large amount or high
velocity goes to `under_review` with **four eyes** (two different admins, each with reason and MFA); otherwise the
withdrawal is `queued`. **New destinations vs the whitelist cool-down (platform rule, independent of the AML
provider):** a whitelisted address is usable 24 h after it was added (`422 ADDRESS_NOT_WHITELISTED` before); a
destination that is not a whitelisted address already used for a confirmed withdrawal is never sent without four-eyes
review, even if the screening provider would approve it — so a brand-new address cannot bypass the cool-down
unreviewed. The first approval expires after `FOUR_EYES_EXPIRY_HOURS` (4) like every four-eyes request: a
second approval on an expired one expires it (system audit row) and starts a new first approval instead, and a first
approval withdrawn concurrently is never completed (status-guarded claim, `409`).

**Broadcaster (testnet, `WITHDRAWAL_BROADCASTER_ENABLED=true`, `WithdrawalBroadcasterService`).** For a queued
withdrawal: hot-wallet test-USDT and gas check (missing liquidity keeps it queued and logs an `ALERT`) →
`eth_call` simulation of `transfer(to, net)` → sign + store in the outbox (the same DB transaction moves it to
`broadcast` with its tx hash and nonce) → broadcast. The tracker job (`withdrawal.track`, every
`WITHDRAWAL_TRACK_POLL_SECONDS`) settles it after `WITHDRAWAL_CONFIRMATIONS` (`withdrawal_settle`: LOCKED →
CHAIN_CLEARING + network fee). A reverted or dropped transaction → `failed` and the full amount back to Available
(`dropped` only once the nonce is consumed `WITHDRAWAL_CONFIRMATIONS` blocks deep AND a second receipt lookup still
finds nothing — a just-mined transfer is never released). The liquidity check subtracts transfers already signed but
not yet mined (under the signer's nonce lock), so concurrent workers keep a withdrawal queued instead of letting it
revert on-chain; a
transfer whose simulation reverts never gets a nonce and fails from `queued` (new edge `queued → failed` in
`WITHDRAWAL_TRANSITIONS`), funds back. An unreachable RPC keeps it queued and retried. Without the broadcaster queued
withdrawals wait; DEMO: `POST /dev/withdrawals/:id/simulate-confirm` posts the confirmation.

### Round lifecycle and settlement

The BullMQ `rounds` queue ticks every 30 s: `scheduled → open` at `opensAt`; `open → closed` at `closesAt`, freezing
the thresholds (500 participants and a 50,000.00 pool by default, copied into the round when it opens); closed with
thresholds met → randomness requested → `drawing`; fulfilled → **settle**; thresholds not met or VRF timeout
(`VRF_TIMEOUT_HOURS`; for on-chain rounds the contract's `cancelRound(VRF_TIMEOUT)` first) → **cancel**, with stakes
returned to Owed. A round that was never mirrored while the Chainlink provider is active cannot get randomness: it is
alerted and cancelled with refunds `VRF_TIMEOUT_HOURS` after its close (never left `closed`). `ROUND_AUTO_SCHEDULE` opens the next daily round
(08:00–20:00 UTC). DEMO rounds are a frozen snapshot: they close at their real time but are drawn only with
`DEMO_ROUNDS_AUTO_SETTLE=true` or on demand with the DEMO-only `POST /dev/pool/rounds/{number}/close|draw|settle`
(mock VRF; same lifecycle code, audited).

**Winner selection** (`src/modules/randomness/selection.ts`, a mirror of `DrawMath.sol`):
`candidate_k = keccak256(abi.encode(keccak256("GLOBAL_POOL_WINNERS_V1"), roundId, randomWord, k))`; reject candidates
below `2^256 mod N` (no modulo bias); `index = candidate mod N`; skip duplicates. The i-th distinct index wins rank i
(entries ordered by `seq`, index = seq − 1). Prizes are `floor(pool × bps / 10000)` for ranks 2 and up; the 1st prize
takes the remainder, so prizes always sum to the pool. Unit tests check this against the Solidity-proven vectors in
`packages/contracts`. `GET /pool/rounds/:number/verify` returns the word, the request id, the algorithm and whether a
recomputation matches the stored winners. Providers: `RANDOMNESS_PROVIDER=mock` (dev; word =
`keccak256("GP_MOCK_VRF:" + requestId)`) or `chainlink` (reads `DrawRequested` / `DrawFulfilled` of `GlobalPoolRounds`
at `POOL_CONTRACT_ADDRESS`, waiting `VRF_FULFILLMENT_CONFIRMATIONS`).

### On-chain operations (testnet only)

`POOL_ONCHAIN_MIRROR=true` (requires `RANDOMNESS_PROVIDER=chainlink`, the RPC, `POOL_CONTRACT_ADDRESS` and
`POOL_OPERATOR_PRIVATE_KEY`; conversely `RANDOMNESS_PROVIDER=chainlink` requires the mirror) mirrors every non-DEMO round on `GlobalPoolRounds` (`RoundMirrorService`, driven by the
round tick; each step is a row in `round_chain_ops`):

| Round event                | On-chain call (signer)                                                              | Database                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| open (closes > 60 s ahead) | `openRound(rules…, rulesHash)` (OPERATOR)                                           | `chain_mirror`, `chain_id`, `contract_address`, `rules_hash` (keccak of the canonical rules JSON)                             |
| close → draw               | `commitEntries(root, entries, participants, pool)` (OPERATOR), after `closesAt`     | per entry: random 32-byte salt (AES-256-GCM at rest), `userCommitment`, leaf → `entry_commitments` + root, one DB transaction |
| thresholds missed (chain)  | `cancelRound(id, THRESHOLDS_NOT_MET)` (KEEPER, permissionless) → then the DB refund | stakes to Owed (fees not refunded)                                                                                            |
| thresholds met             | `requestDraw(id)` (KEEPER) → Chainlink VRF v2.5                                     | `randomness_requests` from the `DrawRequested` event                                                                          |
| `DrawFulfilled` (N conf.)  | —                                                                                   | **DB winners must equal `computeWinners()` and `prizeAmounts()`** (else settlement is blocked + `ALERT`), then settle         |
| settled                    | `recordSettlement(payoutsRoot, pool)` (SETTLER)                                     | `round_payouts` (leaves + proofs) + `payouts_merkle_root`; audited                                                            |
| unfulfilled for 24 h       | `cancelRound(id, VRF_TIMEOUT)` (KEEPER, permissionless) → then the DB refund — randomness is NEVER re-requested | request `timed_out`, round `cancelled` (`vrf_timeout`), stakes to Owed; a late VRF callback is ignored on-chain |

Every step is idempotent: the contract state decides whether a step is already done (then nothing is sent), and
frozen data (salts, commitments, payout leaves) is written once — `entry_commitments` and `round_payouts` are
append-only (database triggers). The canonical entry order is `seq` (index = seq − 1); the salted commitment is
`keccak256(abi.encode(keccak256(utf8(publicId)), salt))`, so the public manifest does not reveal who holds an entry.

**Signer (`ChainSignerService`).** Keys come from env (`POOL_OPERATOR_PRIVATE_KEY`, optional
`POOL_SETTLER_PRIVATE_KEY` / `POOL_KEEPER_PRIVATE_KEY`, `WITHDRAWAL_SIGNER_PRIVATE_KEY`; throwaway testnet keys only —
production keys belong in a KMS/HSM). Before the first signature it checks `eth_chainId == EVM_CHAIN_ID` (421614 or
31337 only; 31337 refused in production). `send()` simulates (decoded custom-error revert → nothing stored), estimates
gas (+20 %) and fees, then in one DB transaction locks the signer's `chain_signer_nonces` row, takes
`max(stored next nonce, pending nonce)`, signs, stores the raw tx in `chain_transactions` (unique per chain + signer +
nonce) and bumps the nonce; it broadcasts after commit. `track()` resolves `mined` / `reverted` with the required
confirmations, `dropped` when the nonce was consumed by another transaction, and re-broadcasts the same raw bytes after
`CHAIN_REBROADCAST_SECONDS`. A crash can therefore neither lose a transaction nor send a different one.

| Variable                                                      | Default                       | Purpose                                                |
| ------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------ |
| `EVM_CHAIN_ID`                                                | 421614                        | 421614 Arbitrum Sepolia · 31337 Anvil (dev / e2e only) |
| `POOL_ONCHAIN_MIRROR` / `POOL_CONTRACT_START_BLOCK`           | false / —                     | round mirroring · first block for event scans          |
| `CHAIN_WRITE_CONFIRMATIONS` / `CHAIN_TX_WAIT_SECONDS`         | 2 / 60                        | confirmations before the next step · wait per call     |
| `CHAIN_REBROADCAST_SECONDS`                                   | 120                           | re-send an unmined transaction (same hash)             |
| `VRF_FULFILLMENT_CONFIRMATIONS`                               | 20                            | confirmations of `DrawFulfilled` before settlement     |
| `ENTRY_SALT_ENCRYPTION_KEY`                                   | HKDF of `TOTP_ENCRYPTION_KEY` | salt encryption key (base64, 32 bytes)                 |
| `WITHDRAWAL_BROADCASTER_ENABLED` / `WITHDRAWAL_CONFIRMATIONS` | false / 20                    | broadcaster on · confirmations before settlement       |
| `WITHDRAWAL_TRACK_POLL_SECONDS`                               | 15                            | tracker job interval                                   |

**Tests** (`test/chain.e2e-spec.ts`, skipped when `anvil` is missing): a fresh Anvil per run, VRF mock +
`GlobalPoolRounds` + `MockUSDT` deployed from `@gp/contracts/artifacts/local-devnet.json` with keys generated at
runtime. They prove the full lifecycle (DB winners == contract winners, prizes == `prizeAmounts`, every payout passes
`verifyPayout`, the owner's receipts pass `verifyEntry`), the on-chain cancel for missed thresholds, the withdrawal
broadcaster (confirmation, consecutive nonces under concurrency, simulation revert, on-chain revert → funds back) and
the deposit watcher (credit once, re-org out → reversed, re-inclusion in another block → credited once).

### Email

Notifications of email-worthy types (`EMAIL_NOTIFICATION_CATEGORY` in `src/modules/email/email.service.ts`: deposits
credited / reversed, withdrawal updates, prizes, cancelled rounds, security, KYC, restrictions) are queued on the
BullMQ `emails` queue (job id = notification id, delayed so the business transaction has committed) and sent by the
worker. `MAIL_TRANSPORT=log` (dev: redacted log line + in-memory outbox), `smtp` (`SMTP_HOST`, `SMTP_PORT`,
`SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`; STARTTLS required on 587) or `disabled`. Every email shows the DEMO
notice and the player's anti-phishing code (or how to set one), never contains codes or keys, and links to the
notification preferences. Preferences come from `user_profiles.preferences.notifications` (A9); locked security
categories always send.

### Admin

`POST /admin/auth/login {email, password, totpCode}` checks the argon2id password and the mandatory TOTP in one step
(one generic error message — also when the admin's TOTP factor is locked) and locks the account for
`ADMIN_LOCKOUT_MINUTES` (15) after `ADMIN_LOGIN_MAX_ATTEMPTS` (5) failures. Attempts are counted under a row lock before
anything is checked (parallel guesses each count; a lock can never be cleared by a stale request), and an email with
no active admin gets the same 401 / 403 sequence (counted per email hash in Redis by one atomic Lua step, so parallel
guesses match the row-locked admin path; the counter has a sliding 30-day expiry), so responses never reveal which
emails exist. It returns an access JWT (`ADMIN_ACCESS_TTL`) and an opaque refresh token; refreshing rotates the token,
and reusing a rotated token revokes the whole family. **Idle timeout server-side:** a session with no admin request
for `ADMIN_IDLE_TIMEOUT` (15 min) is revoked on its next refresh or request (`401`, `details.reason = idle_timeout`).
The `admin.login` audit row stores a hashed `sessionRef`, never the family id. RBAC comes from `admin_roles` → `admin_permissions`
(`ROLE_PERMISSIONS` / `PERMISSION_POLICY` in `@gp/shared`). Sensitive actions need the permission, a written
`reason` and a fresh `mfaCode` (plus four eyes where flagged), and write a hash-chained audit row in the same
transaction.

## Data model

Prisma schema: `apps/api/prisma/schema.prisma`; migrations in `apps/api/prisma/migrations/` (the integrity triggers
are hand-written at the end of the init migration). UUID ids, snake_case tables, `created_at` / `updated_at`, USDT
`Decimal(20,6)`, raw on-chain amounts `Decimal(38,18)`, enums identical to `@gp/shared`.

Tables: `users`, `user_profiles`, `user_wallets`, `deposit_addresses`, `sessions`, `email_verifications`,
`totp_secrets`, `totp_backup_codes`, `user_restrictions`, `kyc_records`, `aml_alerts`, `geo_rules`,
`responsible_gaming_limits`, `responsible_gaming_self_exclusions`, `responsible_gaming_settings`, `deposits`,
`withdrawals`, `withdrawal_events`, `transactions`, `ledger_accounts`, `ledger_postings`, `ledger_entries`,
`pool_ledger`, `fee_ledger`, `rounds`, `entries`, `winners`, `prize_claims`, `randomness_requests`, `games`,
`game_sessions`, `game_results`, `demo_credit_accounts`, `demo_credit_entries`, `crash_chains`, `crash_rounds`, `crash_bets`, `referrals`, `affiliates`, `community_preferences`, `vip_levels`, `notifications`, `admin_users`,
`admin_roles`, `admin_permissions`, `admin_role_permissions`, `admin_user_roles`, `admin_approvals`, `audit_logs`,
`idempotency_keys`, `feature_flags`, `chain_cursors`, and for on-chain operations `chain_signer_nonces`,
`chain_transactions` (signed-tx outbox), `round_chain_ops`, `entry_commitments` (append-only) and `round_payouts`
(append-only). `deposits` carry `block_hash` / `reorg_seen_at_block`; `rounds` carry `chain_mirror`, `chain_id`,
`contract_address`, `rules_hash`, `payouts_merkle_root`, `onchain_status`.

## DEMO seed

`pnpm --filter @gp/api db:seed` runs only with `DEMO_MODE=true` and refuses `REAL_MONEY_ENABLED=true`. It loads the
`@gp/shared` DEMO data with its deterministic `de0000…` ids:

- **@nova.k** (GP-48213, KYC L2, VIP Gold III, 2FA on, anti-phishing AURORA-27, wallets, devices, RG limits) with
  **balances posted as balanced ledger postings**: Available 9,215.30 · Locked 1,850.00 · Pending 1,000.00 ·
  Owed 415.20 = **12,480.50** (WD-20850 / 20877 / 20931, DP-77380 / 77412, round #1,245 refund, a 115.20 "owed opening balance" (test USDT seed data — not a VIP reward: VIP rewards are DEMO credits only), plus one
  aggregated "DEMO history" opening posting).
- **Round #1,248** with 3,412 participants, 18,640 entries, pool 186,400.00 and fees 932.00 (DEMO crowd players;
  @nova.k holds E-1248-00981 … E-1248-01015): `open` when seeded during its 08:00–20:00 UTC window; seeded between
  rounds it is the round that closed at the last 20:00 (`closed`, awaiting its draw) and an empty #1,249 is
  `scheduled` for the next 08:00. No seeded purchase lies in the future. History #1,244–#1,247 is seeded as snapshots:
  settled rounds carry all 13 prizes of the split (Σ = pool; 1st prize and @nova.k's #1,244 runner-up from demo-data,
  the other handles fictional) and a DEMO participant count derived at #1,248's entries-per-participant ratio.
  **#1,244 and #1,246 stay pure snapshots** (no entry list or VRF word → `/verify` has nothing to recompute; the web
  labels them "DEMO snapshot — not independently verifiable"). **The latest one, #1,247, is verifiable end to end**
  (P4-J63): the seed also loads its 17,295 entries (3,166 DEMO players, one purchase block each) and a fulfilled
  randomness request with provider `mock` and the FIXED request id `mock-demo-snapshot-1247` — its word is
  `keccak256("GP_MOCK_VRF:" + requestId)`, recomputable by anyone and labelled mock everywhere. Which entries win is
  computed by `selectWinners()` (the draw function the lifecycle uses) from that word; the 13 winner rows only gain
  their `entry_id` / `entry_seq`, so `GET /pool/rounds/1247/verify` answers `recomputed.matchesStoredWinners: true` and
  the in-browser verifier passes. The seeded handles and prize amounts are unchanged: the 13 winning purchase blocks
  belong to the players the snapshot already names (DEMO fiction — no admin path chooses winners), and the loader
  refuses to run if the draw function disagrees with a stored amount. It writes **no** ledger posting, transaction,
  sub-ledger row, prize claim or balance (`src/modules/pool/demo-snapshot-draw.ts`, audited as
  `system.demo_snapshot_draw.loaded`). A database seeded earlier gets it by re-running the seed ("DEMO data already
  present" path) or, without touching the credential files:
  `DEMO_MODE=true pnpm --filter @gp/api exec tsx prisma/seed-snapshot-draw.ts` (idempotent). Draw #1,248 with the
  `/dev/pool/rounds` helper for a second, live-lifecycle settled round.
- **RBAC + 6 DEMO admins:** S. Iyer (Super Admin), A. Marin (Finance Lead), K. Osei (Compliance Officer), R. Duarte
  (Support L2), L. Moreau (Marketing Lead), E. Lindqvist (read-only auditor).
- Games, VIP levels, geo rules, feature flags, affiliates, notifications.

DEMO dates are shifted by whole days onto the latest daily window that has already opened (`DEMO_SEED_SHIFT_DAYS=0` keeps the
exact snapshot). The seed checks the 12,480.50 total and the ledger reconciliation before it finishes.

## Admin back-office: Finance · Global Pool · Compliance (`admin-ops`, admin-b)

Module `src/modules/admin-ops` (controllers `admin/finance`, `admin/pool`, `admin/compliance`; contracts in
`@gp/shared/schemas` → `admin-ops.ts`). Read endpoints are aggregates of the append-only ledger and its sub-ledgers;
writes are reviewed, audited workflow actions only. There is still no endpoint that sets results, picks winners, moves
funds, edits ledger rows or adjusts balances (`PATCH /admin/finance/ledger/:id`, `POST /admin/pool/rounds/:n/winners`,
`POST /admin/finance/refunds/:n/manual` → 404, covered by `test/admin-ops.e2e-spec.ts`).

| Method | Path | Permission | Description |
| ------ | ---- | ---------- | ----------- |
| GET | `/admin/finance/deposits` | deposits.read | Deposits (status/network/search), KPIs, network watchers, held deposits |
| GET | `/admin/finance/withdrawals` | withdrawals.read | Queue views (queue / awaiting 2nd / broadcasting / completed / rejected), SLA 4 h, four-eyes progress, SLA watch |
| GET | `/admin/finance/withdrawals/{id}` | withdrawals.read | Review detail: player, ledger balances, destination history, AML, approvals, postings, audit. Decisions stay on `POST /admin/withdrawals/{id}/approve|reject` |
| GET | `/admin/finance/fees` | ledger.read | Platform fees (0.05 × qualifying entries) from `fee_ledger`: 30-day series, by round, sub-ledger = fees account |
| GET | `/admin/finance/pool-accounting` | ledger.read | Liabilities = open-round escrow + owed prizes + refunds outstanding; account balances; round waterfall |
| GET | `/admin/finance/ledger` | ledger.read | Journals with balanced lines + per-journal chain hash (`prev → hash`, recomputed on read) |
| GET | `/admin/finance/ledger/integrity` | ledger.read | Append-only / no-truncate / balanced-posting triggers present on their table AND enabled (`tgenabled` O/A; incl. `entry_commitments`, `round_payouts`), Σ ledger = 0, unbalanced postings, journal digest, audit hash-chain verification |
| GET | `/admin/finance/reconciliation` | reconciliation.read | Scopes match / mismatch / pending (ledger total, fee/pool sub-ledgers, owed, locked, round pools, custody, in-flight deposits) |
| GET | `/admin/finance/refunds` | ledger.read | Cancelled rounds: refunded to Owed, claimed, outstanding (+ withdrawal releases, which are not refunds) |
| POST | `/admin/finance/refunds/{number}/remind` | notifications.send | In-app reminder to players with an unclaimed refund (reason; audited; max 1 per round per 24 h; never moves money) |
| GET | `/admin/finance/reports?days=` | ledger.read | Revenue: platform fees − rewards funded = net; network fees recovered shown but excluded |
| POST | `/admin/finance/exports` | reports.export (+ users.pii.read for personal data) | CSV export (reason required; personal data masked by default; 500,000-row limit; SHA-256; watermark line; audit `report.exported`) |
| GET | `/admin/pool/overview` · `/balance` · `/active-round` · `/rounds` · `/vrf` | rounds.read | Monitoring (current round, KPIs, pipeline health, ledger vs projection, feed, concentration, history, VRF requests) |
| GET | `/admin/pool/rounds/{number}/participants` · `/prizes` | rounds.read | Participants grouped by player; prize split, winners, settlement + claim status |
| GET | `/admin/pool/refunds` | rounds.read | ADM-P9 refund status for every role that monitors rounds: the `rounds` / `totals` / `policy` of `/admin/finance/refunds` without the finance-only returned withdrawals (`test/admin-pool-refunds.e2e-spec.ts`) |
| GET | `/admin/pool/circuit-breaker` | rounds.read | NEW-entries breaker state, pending request, history, rules |
| POST | `/admin/pool/circuit-breaker` | role Super Admin / Finance / Compliance | Request pause / resume of NEW entries (reason + fresh 2FA) — nothing changes yet |
| POST | `/admin/pool/circuit-breaker/{id}/decision` | role Super Admin / Finance / Compliance | Second approval or decline: a different person with a different role, reason + 2FA, within 30 min (re-checked inside the decision transaction); flips `pool.entries.enabled`; audited. A lapsed request is expired only while still pending, with an `approval.expired` audit row |
| GET | `/admin/compliance/kyc` · `/kyc/{id}` | kyc.read | KYC queue (SLA 48 h, decisions today, median time to decision, recent decisions) and review detail (PII masked) |
| POST | `/admin/compliance/kyc/{id}/decision` | kyc.review | approve / reject / request_info with reason + fresh 2FA (stricter than the REASON policy); approve raises the KYC level (limits only); player notified; audited |
| GET | `/admin/compliance/aml` | aml.read | AML alerts with risk summary and the linked withdrawal / deposit. Resolution: `POST /admin/aml/alerts/{id}/resolve` |

Business decisions (admin-b): the circuit breaker is the only pool control and is role-based dual control (requester
and approver must be different people holding different roles among Super Admin / Finance / Compliance, 30-minute
expiry); platform fees of cancelled rounds stay in the fees account (stakes are refunded in full) — the Figma copy
"fee released" was not implemented because the ledger posting rules do not refund fees. DEMO compliance cases for QA:
`pnpm --filter @gp/api exec tsx prisma/seed-admin-ops.ts` (idempotent, non-ledger rows only).

## Admin back-office: Blockchain (`admin-chain`, key adm-chain)

Module `src/modules/admin-chain` (controller `admin/blockchain`, ADM-B1…B8; contracts in `@gp/shared/schemas` → `admin-chain.ts`).
Every read says where a value comes from: **RPC reads** carry their block and read time (through
`BlockchainService.verifiedClient()`, so an RPC that serves another chain is never trusted), **configuration** values are named
by their env slot, and **database records** (deposits, withdrawals, the signed-tx outbox, round steps, randomness requests) are
labelled "mirrored". The backend is never presented as the authority for balances. Read permission: **any of**
`system.read` / `deposits.read` (same rule as the sidebar group; 403 `details.anyOf`). There is no endpoint that sends a
transfer, pays out, edits an address / ledger row / result, or accepts or returns a private key (those paths answer 404 — covered
by `test/admin-chain.e2e-spec.ts`).

| Method | Path | Description |
| ------ | ---- | ----------- |
| GET | `/admin/blockchain/networks` | B1 — the five networks (Arbitrum Sepolia `live`, the rest `coming_soon`), RPC state (from the public-status probe), deposit / withdrawal **mode** (`live` · `demo_simulation` · `paused` · `coming_soon`), limits, kill switches, recent address change requests |
| GET | `/admin/blockchain/contracts` | B2 — `GlobalPoolRounds` (one contract; `not_deployed` when `POOL_CONTRACT_ADDRESS` is unset, `UNAUDITED`), live `paused` / `coordinatorLocked` / `coordinatorPinned` / `vrfConfig` / `vrfCoordinator` read at one block, VRF v2.5 settings (configured vs on-chain, read-only), ABI facts (counts + sha-256) and the function table (checked against the real ABI by a test) |
| GET | `/admin/blockchain/addresses` | B3 — the address book (pool contract, test token, VRF coordinator, operator / settler / keeper / hot-wallet **addresses derived from the key slots — keys are never returned**), each checked on-chain at one block (code / EOA, ETH + test-USDT balances), cached 30 s; change requests |
| POST | `/admin/blockchain/address-changes` | PROPOSE an address change `{ entryKey, newAddress, reason, reasonCategory?, mfaCode, idempotencyKey }` → four-eyes request (`admin_approvals`, action `chain.address.change`, target `chain_config`). Role: Super Admin / Finance / Compliance; fresh 2FA; the address must be a valid non-zero public address that differs from the current one and from every other entry; one pending request per entry; 24 h expiry |
| GET | `/admin/blockchain/changes` | change / retry requests, newest first, with `canDecide` / `cannotDecideBecause` for the caller |
| POST | `/admin/blockchain/changes/{id}/decision` | second approver `{ decision approve\|decline, reason, mfaCode }` — a DIFFERENT person holding a DIFFERENT role among Super Admin / Finance / Compliance (same dual-control rule as the circuit breaker). **Approving an address change only records the decision** (hash-chained audit); the address changes through the normal configuration path (env / key store of the deployment) — the request then reads `rollout: waiting` until the configuration holds the new address (`applied`) |
| POST | `/admin/blockchain/changes/{id}/withdraw` | requester withdraws their own pending request (reason) |
| GET | `/admin/blockchain/transactions` · `/transactions/{kind}/{id}` | B4 — deposits, withdrawal transfers (with a tx hash) and round-mirroring steps, filters `type` · `status` · `q` (tx hash, address, `DP-n` / `WD-n`), pagination; DEMO simulations are listed with `onChain:false` and excluded from the KPIs; detail = fields, timeline, outbox (nonce, gas, attempts), ledger note, links |
| GET | `/admin/blockchain/events` · `/events/{source}/{id}` | B5 — recorded contract events (`RoundOpened`, `EntriesCommitted`, `DrawRequested`, `DrawFulfilled`, `RoundSettled`, `RoundCancelled`) and token `Transfer`s, category counts, decoded fields; watcher block / lag, providers (1 = no cross-check), re-orgs seen in 24 h |
| GET | `/admin/blockchain/health` | B6 — RPC probe, per-network rows (only Arbitrum Sepolia is live), platform components (chain, VRF, deposits, withdrawals), signer nonces / in-flight, recorded send → mined time (24 h), 5-minute throughput buckets, incidents naming the chain or randomness. No uptime history is recorded and none is shown |
| GET | `/admin/blockchain/failures?view=needs_action\|system_handled\|retry_requests` | B7 — stuck withdrawals (queued / broadcast for ≥ 10 min, non-DEMO), uncredited deposits, failed round steps; failed withdrawals and reverted / dropped round transactions as "handled by the system" (the ledger already returned the funds); retry requests of the last 30 days; KPIs (oldest open vs the 4 h target, amount still held) |
| POST | `/admin/blockchain/failures/{withdrawalId}/retry-requests` | ask for ONE stuck withdrawal to go through the **existing** `WithdrawalBroadcasterService` again (four-eyes, action `chain.broadcast.retry`, target `chain_withdrawal`, audit rows target `withdrawal`). Only a non-DEMO Arbitrum withdrawal that is `queued` / `broadcast` and stuck, with the broadcaster enabled. Approval runs `broadcast(id)` (queued) or `trackOne(id)` (broadcast) INLINE in the approver's own request — the API process signs and sends there, nothing is queued for later (fx19, power#8) (`trackOne`: re-checks the stored transaction and re-sends the SAME signed bytes only when it is stale — never a new transaction) — amount and destination are read from the stored withdrawal and cannot be supplied; the outcome (`sent` · `unchanged` · `confirmed` · `failed` · …) is stored on the request and in `chain.broadcast_retry.executed` |
| POST | `/admin/blockchain/exports` | `{ dataset addresses\|events, days?, reason }` — chain read access (`system.read` or `deposits.read`) + `reports.export`: server-side CSV of the PUBLIC address book (key, label, type, env slot, address, shares-operator-key flag — never a key) or of the recorded events (last `days`, default 7, ≤ 10,000 rows); watermark line, SHA-256, spreadsheet-formula guard (`csvCell`), one hash-chained audit row `chain.exported` (fx8; the browser-generated CSVs are gone). Response `{ fileName, dataset, rows, bytes, sha256, generatedAt, auditSeq, contentType, csv }` |
| GET | `/admin/blockchain/gas?days=` | B8 — gas used by transactions the platform signed (withdrawals, round steps) from the receipts it recorded; native-token fee is an **upper bound** (gas used × signed fee cap — the price paid per gas is not stored), nothing is converted to USDT; network fees charged to players come from the withdrawal ledger |

Audit actions: `chain.address_change.requested|approved|declined`, `chain.broadcast_retry.requested|approved|declined|started|executed`
(`started` is written INSIDE the decision transaction, before the broadcaster runs, so an error afterwards cannot lose the record that an execution was attempted — fx8),
`chain.change_request.withdrawn`, `chain.exported`, plus the system `approval.expired`. The Networks row labels the token "Test USDT (Arbitrum Sepolia)", never the mainnet name. Requests appear in the four-eyes inbox with
`decideAt` (`/admin/blockchain/addresses`, `/admin/blockchain/failed`); `POST /admin/approvals/{id}/approve` refuses them
(decided in their own module). No new permission and no Prisma model were added: the section reuses `admin_approvals`,
`audit_logs`, `chain_transactions`, `round_chain_ops`, `randomness_requests`, `deposits`, `withdrawals`.

Tests: `src/modules/admin-chain/*.spec.ts` (pure logic + the ABI-vs-claims check) and `test/admin-chain.e2e-spec.ts`
(no-RPC states, RBAC, the proposal / decision / expiry flow, recorded activity, "what must not exist", and — with Foundry's
`anvil` — chain-derived reads plus the retry of a stuck withdrawal through the real broadcaster on a throwaway devnet).
Test notes: the Anvil re-org tests of `test/chain.e2e-spec.ts` need a **freshly created `_test` database** (stale rows from other files make them fail; they
pass alone, after other files and on a fresh database), and two e2e suites must not share a Redis queue prefix or a database — run each with its own
`BULLMQ_PREFIX`, `REDIS_URL` db and `DATABASE_URL_TEST` (docs/DEV_CONVENTIONS.md).

## Admin back-office: Game Management (`admin-games`, key adm-games)

Module `src/modules/admin-games` (controller `admin/games`, ADM-G1…G7; contracts in `@gp/shared/schemas` → `admin-games.ts`, the
versioned settings in `@gp/shared/fair` → `config.ts`; narrative in `docs/GAMES.md` §7.1). DEMO credits only — every amount is a
decimal string in DEMO credits with no cash value; nothing here touches the USDT ledger, wallets, the pool or the fee ledgers.
Read = `games.read`; a configuration or status request = `games.configure` + reason + MFA + a SECOND admin (`REASON_MFA_4EYES`).
There is no endpoint that chooses, edits, re-rolls or biases an outcome, seed, crash point, card, winner or payout, changes a house
edge / paytable / timing, settles a round by hand or edits a bet (those paths answer 404 — `test/admin-games.e2e-spec.ts`).

| Method | Path | Description |
| ------ | ---- | ----------- |
| GET | `/admin/games/catalogue?page&pageSize&q&category&status` | G1 — the 33-title catalogue with state, the PUBLISHED house edge (`houseEdge { kind edge\|approx\|none, display, detail }`: Pool Dice / Pinfall / Keno carry their exact RTP ranges, Twenty-One is `≈0.50%` with basic strategy, a title without an engine has `kind: 'none'`, `display: null` and the web prints a dash — never the demo catalogue's marketing label), `provider` (`Platform (in-house)` for engine titles and the pool, `null` for catalogue-only titles), limits in force, 24 h players, config version and open request refs; KPIs (`playable` = the 11 engine titles) |
| GET | `/admin/games/config/{slug}` | G2 — settings in force, defaults, engine bounds, fixed (read-only) facts, version history, the open request and who may decide it |
| POST | `/admin/games/config/{slug}/changes` | propose `{ settings, baseVersion, reason, mfaCode }` → immutable version + `admin_approvals` row; `409 STALE_BASE` / `OPEN_REQUEST`, `400 NO_CHANGE` / `VALIDATION` with per-field issues |
| GET | `/admin/games/requests?slug&status&take` · `/requests/{id}` | change and status requests (also listed in the four-eyes inbox, module "Games") |
| POST | `/admin/games/requests/{id}/decision` | `{ decision approve\|reject, reason, mfaCode }` — a DIFFERENT admin with `games.configure` (`403 self_approval` otherwise); approve activates the version / status in the same transaction as the audit entry |
| POST | `/admin/games/requests/{id}/withdraw` | the requester withdraws their own pending request `{ reason }` |
| GET | `/admin/games/status` | G3 — `health` (`acceptingNewBets` = playable titles that are not paused, in maintenance or disabled — not an uptime figure; `operational` is its alias for older clients), `checks` (what each check queries: round activity in the last 60 s, seed-chain length, unsettled bets / idle rounds, active seed pairs with a stored commitment hash), per-title cards, maintenance windows, incidents, open requests. A pause or window is enforced by the server on NEW bets (`GAME_PAUSED` / `GAME_MAINTENANCE`), unlike the public maintenance mode of S6 |
| POST | `/admin/games/status/{slug}/requests` | request `{ action pause\|resume\|maintenance, startsAt?, endsAt?, publicMessage?, reason, mfaCode }`; a window is ≤ 24 h, starts at most 90 days ahead (`400` otherwise) and a title may have at most 10 windows waiting to start (`409 TOO_MANY_WINDOWS`; checked again when the request is approved) — fx16 / verify4 power#1 |
| GET | `/admin/games/stats?period=24h\|7d\|30d` | G4 — wagered, GGR, realised vs PUBLISHED edge with z-test, roll histogram (χ²), crash distribution, per-title table. The fields `certifiedEdge`, `certifiedApprox` and `realisedEdge.certified` keep their old names for compatibility and carry the published (nominal) edge; the screen labels them "Published" and never "certified" — no external certificate is on record (owner decision: when one is, the word may come back) |
| GET | `/admin/games/rounds` · `/rounds/{slug}/open` | G5 — monitor only: open rounds, the live Orbit Rush curve (never the crash point), seed commitments |
| POST | `/admin/games/rounds/flags` | an audited note `{ game, ref?, reason }` (the screens call it "Add an audited note"; there is NO Compliance case, queue or notification behind it — nobody is told automatically) — changes nothing. It appends to the hash-chained audit log, so it is a WRITE: `games.configure` (Super Admin, Compliance), reason only (no fresh code), at most 10 per admin per 10 minutes (`429 RATE_LIMITED`). Support and the Read-only auditor read the flags (`games.read`) but cannot add one (fx8) |
| GET | `/admin/games/history?…` · `/history/{id}` | G6 — append-only bets (instant, stateful, crash): filters `game` `q` `from` `to` `status` (settled\|active) `minStake` `result` (win\|loss); the detail re-derives the result through the engine's own verification |
| GET | `/admin/games/pf/summary` · `/pf/logs` · `/pf/verify?game&ref` · `/pf/vrf` | G7 (web route `/admin/games/pf-logs`; there is no `/fair` route and no redirect to keep) — commitments, rotations, reveals; verification by bet reference (revealed seeds only); Global Pool VRF requests (read-only) |
| POST | `/admin/games/exports` | `{ dataset catalogue\|history\|statistics\|pf_logs, game?, from?, to?, period?, reason }` — `games.read` + `reports.export`; watermarked CSV (JSON for `pf_logs`) with a SHA-256, handles masked everywhere INCLUDING the `scope` text of `pf_logs` (`@n•••k`, fx8), audited with the filters (`games.exported`), ≤ 50,000 rows. No fresh code (a reason, not a code: owner question). The on-screen G6/G7 views show full handles to `games.read` holders (owner question) |

Enforcement (player-facing, inside the bet transaction): `503 SERVICE_UNAVAILABLE` `details.reason` `GAMES_PAUSED` (the global S6 switch, fx12) `| GAME_DISABLED | GAME_PAUSED |
GAME_MAINTENANCE`, `451 GEO_RESTRICTED` (`GAME_REGION_BLOCKED`), `400` `BET_BELOW_MIN | BET_ABOVE_MAX` with `limit`, `source: 'game_config'`
and `configVersion`. **Both locations are checked inside the bet transaction** (fx8, power#0): `GameConfigService.assertAcceptsNewBets(slug, { declaredCountry, request })`
receives the HTTP request (instant bets, roulette, Twenty-One hands, Vault Sweeper and High Card rounds, Orbit Rush REST and socket) and compares the request location
(`x-country` / CDN header, trusted only with `TRUST_PROXY`) with the title's switched-off regions, so no URL spelling (`/GAMES/…`, `/Games/…/Bets`, `//games/…`,
a trailing slash) can route around it; the edge `GameRegionGuard` is only an early refusal and normalises the path (case, doubled and trailing slashes) first. Region codes
(game configuration and Compliance) must be officially assigned ISO 3166-1 alpha-2 codes (`ZZ`, `XX`, `UK` are rejected with 400).
The configuration and status in force are read through a 2-second in-process cache per API instance (`GameConfigService`): after an approval the instance that approved it
applies it at once, other instances up to 2 s later (see GAMES.md §7.1 and DEPLOY.md). `GET /games/{slug}` now also returns `configVersion` and `availability { state, until, message }`.
Tables (migration `20261203090000_admin_games`): `game_config_versions`, `game_config_activations`, `game_status_events` — all
append-only (Postgres triggers). Audit actions: `games.config.requested|applied|rejected`, `games.status.requested|applied|rejected`,
`games.request.withdrawn`, `approval.expired`, `games.round.flagged`, `games.exported`.
Tests: `src/modules/admin-games/admin-games.spec.ts` (pure stats maths and labels), `packages/shared/test/fair/config.test.ts`, and
`test/admin-games.e2e-spec.ts` (RBAC, bounds, the dual-control flow with a replay after the change, append-only triggers, audit chain,
reject / withdraw / expiry, roulette per-spot and per-spin limits, region and disabled refusals, pause / maintenance / resume incl. an
in-flight round, no forbidden routes, no secret seed in any response, exports, REAL_MONEY guard).

## Admin back-office: Compliance and System (`admin-compliance` + `admin-system`, key adm-compliance)

Modules `src/modules/admin-compliance` (controller `admin/compliance`, ADM-C3…C7) and `src/modules/admin-system` (controller `admin/system`,
ADM-S4…S6); contracts in `@gp/shared/schemas` → `admin-compliance.ts`, `admin-system.ts`, `admin-changes.ts`; migration
`20261203110000_admin_compliance_system`; DEMO seed `prisma/seed-adm-compliance.ts` (idempotent; writes no audit or ledger rows). Everything is
DEMO / testnet: nothing here moves money, freezes an account, ends or shortens a self-exclusion, changes a result, winner, odds or balance, or
touches `REAL_MONEY_ENABLED`. New permission `system.config.manage` (reason + MFA on every use; Super Admin and Compliance only). Its four-eyes flag is `flagged`, not `always` (fx8): a second admin is needed for maintenance mode, operational flags and API-setting proposals, while banner messages, the web-component state and incidents are applied by ONE admin (reason + fresh code) — `GET /admin/permissions` serves that sentence as `policyNote`. Whether public text should need a second admin (at least for major / critical incidents) is an owner question.

One generic four-eyes machine (`ChangeRequestsService`, `admin-compliance/change-requests.service.ts`) serves restricted-country changes,
sanctions confirmations, maintenance mode, feature flags and API-setting proposals: a request is an `admin_approvals` row (`payload.decideAt`
points at the module endpoint below — the generic `/admin/approvals/{id}/approve` refuses it with 400), a DIFFERENT admin holding the action's
permission approves or declines with their own reason + fresh TOTP, it lapses after 24 h and changes nothing, and the effect runs inside the
decision transaction with its audit row. Requests are listed in the four-eyes inbox too.

| Method | Path | Permission | Description |
| ------ | ---- | ---------- | ----------- |
| GET | `/admin/compliance/cases?view&q&page&pageSize` | `aml.read` | C3 — cases on top of the AML alerts (`open\|escalated\|closed\|all`), rule-based flags, risk score, held-not-seized KPI, the tipping-off warning, the flag catalogue |
| GET | `/admin/compliance/cases/{id}` | `aml.read` | case file: rule checks, player context, linked withdrawal, notes, audit trail, what the case can and cannot do |
| POST | `/admin/compliance/cases/{id}/notes` | `aml.note` | append a note `{ note }` (≥ 5 characters — the note IS the reason; no fresh code; append-only table `aml_case_notes`; the note text is not copied into the audit log). `aml.note` is held by exactly the roles that hold `aml.resolve` (fx8) |
| — | `POST /admin/aml/alerts/{id}/resolve` (existing) | `aml.resolve` | escalate / close / dismiss `{ resolution, reason, mfaCode }`; never freezes an account (that stays in the restriction flow) |
| GET | `/admin/compliance/sanctions?view&q&page&pageSize` | `aml.read` | C4 — provider status, lists, screenings, address hits from withdrawal screening, confirmation requests |
| POST | `/admin/compliance/sanctions/screenings` | `aml.screen` | run ONE screening `{ subjectType name\|address, subject, player?, reason, mfaCode, idempotencyKey }` against the provider interface — reason + fresh 2FA (a replay of an authorised key returns the stored result without asking for a code again). `aml.screen` is held by exactly the roles that hold `aml.resolve` (fx8) |
| POST | `/admin/compliance/sanctions/{id}/dismiss` | `aml.resolve` | dismiss a potential match as a false positive `{ reason, mfaCode }` |
| POST | `/admin/compliance/sanctions/{id}/confirm-requests` | `aml.resolve` | ask for a match to be recorded as CONFIRMED (four-eyes; never freezes anything by itself) |
| GET | `/admin/compliance/restricted-countries?view&q` | any of `aml.read`, `kyc.read`, `compliance.geo_rules.manage` | C5 — countries (default list + explicit rules), players by declared country, pending changes, how the region is decided, the player-facing message |
| POST | `/admin/compliance/restricted-countries/changes` | `compliance.geo_rules.manage` | propose `{ countryCode, change restrict\|permit, reason, reasonCategory?, mfaCode, idempotencyKey }` (four-eyes). `countryCode` must be an officially assigned ISO 3166-1 alpha-2 code (`ZZ` → 400); `reasonCategory` is one of `New national rules · Licence condition · Legal advice · Correcting a mistake · Other` (an enum, never free text). **Removing a restriction (`permit`)** — which overrides even the default list CU, IR, KP, SY, US — additionally REQUIRES `reasonCategory` = `Licence condition` or `Legal advice` and can be approved only by an admin whose role differs from the proposer's (`403 approval_blocked`, like the chain console; declining is never blocked). Not implemented, owner questions: a hard floor in code for embargoed jurisdictions, a minimum delay (fx8) |
| GET | `/admin/compliance/changes` · POST `/changes/{id}/decision` · `/changes/{id}/withdraw` | any of `aml.read`, `kyc.read`, `compliance.geo_rules.manage` to LIST; per action to decide | the Compliance requests: list, approve / decline `{ decision, reason, mfaCode }` (a different admin), requester withdraws `{ reason }`. **The list is filtered PER KIND (fx12, security#0):** restricted-country requests for the three permissions that open C5; a sanctions-confirmation request (screening reference, matched list entry, the requester's reason) only for `aml.read` — Support (kyc.read) receives no `sanctions_confirm` row, and `GET /admin/approvals/{id}` refuses it with 403 `aml.read` as before |
| GET | `/admin/compliance/self-exclusions?view&q&page&pageSize` | `rg.read` + `aml.read` | C6 — breaks and exclusions (`active\|ending\|reinstatement\|ended`); read only. The register lists the internal GP- id (a platform identifier that stays linkable to the person through the user record: the register is NOT anonymised and is treated as personal data), kind and dates; **the @handle is returned only with `users.pii.read`** (otherwise `player.handle: null`) and **`q` searches the handle only with `users.pii.read`** (otherwise by GP- id only: a name typed by an auditor finds nothing), fx16 / verify4 security#6; `controls.canSeePersonalData` says which. It needs `aml.read` as well: Support and Marketing no longer read it (fx8). Reads of the register and of a case file are not audited (owner question: the audit service has no read-event pattern except the PII reveal, which asks for a reason) |
| POST | `/admin/compliance/self-exclusions/export` | `rg.read` + `aml.read` + `audit.read` (+ `users.pii.read` for `includePersonalData`) | regulator CSV `{ reason, includePersonalData=false, view? }`: internal GP- ids (linkable, so the file is personal data and is handled as such), kind, dates, status; watermark + SHA-256 + audit entry; never names, e-mails or birth dates |
| GET | `/admin/compliance/rg-reports?days=7..90` | `rg.read` | C7 — aggregated RG indicators (limits, breaks, reality-check answers, UTC-Monday weeks) and what is NOT measured |
| POST | `/admin/compliance/rg-reports/export` | `rg.read` + `audit.read` | the same aggregates as CSV `{ reason, days }` — no player rows at all |
| GET | `/admin/system/api-settings` | `system.read` or `system.config.manage` | S4 — rate limits, CORS origins, webhooks (none), API keys (none), secret slots (configured / not set, always masked), integrations, requests |
| POST | `/admin/system/api-settings/changes` | `system.config.manage` | propose a NON-secret value `{ settingKey THROTTLE_LIMIT\|THROTTLE_TTL_SECONDS\|ADMIN_LOGIN_THROTTLE_LIMIT\|CORS_ORIGINS, newValue, reason, mfaCode, idempotencyKey }` (four-eyes); approval records the decision, `rollout: waiting\|applied` says whether the running configuration already holds it |
| GET | `/admin/system/security` | `system.read` or `audit.read` | S5 — MFA coverage, failed-login log (7 d), policies (an IP allowlist / FIDO is labelled "not configured" when it is; the policy texts state what the code enforces: approvals, restrictions and configuration changes ask for a fresh code, exports ask for a reason and are audited), the last audit-chain check. The admin list (e-mail, roles, MFA state), the live sessions (IP, device, last seen) and the failed sign-in rows (which account, from which IP) are served ONLY to holders of `system.config.manage` — Compliance and Super Admin (`controls.canSeePeople`); every other reader (Finance, the Read-only external auditor) gets the COUNTS of `kpis` only (fx12, security#7; before: `system.read`, which included the auditor — whether the auditor may see the lists is an owner question) |
| POST | `/admin/system/security/audit-chain/verify` | `audit.read` + `system.read` | recompute the hash chain from the first row; read-only (never repairs); the result is itself recorded as an audit entry (`audit.chain.verified`). One recomputation per 5 minutes across all callers AND routes (fx12, power#2 / security#4: `GET /admin/audit-logs/verify` and the finance ledger-integrity panel go through the SAME gate, `AuditChainCheckService`; `AuditService.verify()` stays the raw O(N) primitive and is not called from a request path): inside the window the last result is returned unchanged with `cached: true`, `computedAt` and `nextRunAt`, and no new audit row is written. Allowed to Super Admin and the Read-only auditor; Finance and Compliance (audit.read only) can read the last result but not trigger a run (fx8, choice documented) — **and since fx14 (verify3 power#1) the two GET routes follow the same rule**: `GET /admin/audit-logs/verify` and `GET /admin/finance/ledger/integrity` start a run only for a caller with `audit.read` AND `system.read`; for any other reader they return the last recorded result flagged `cached: true` (`state: 'never_checked'`, `ok: false`, `checked: 0` when nobody ever ran one: read it as "not checked", never as "broken") and write no audit row. **A result that found a break is shown for 30 s, not 5 minutes** (runner#7: `CHAIN_VERIFY_FAILED_COOLDOWN_MS`; `nextRunAt` says so) so a headline "intact" cannot outlive a detected tamper by minutes. Not done: a failed AUDIT WRITE does not invalidate the cooldown — a tamper in the middle of the chain cannot be seen without the O(N) recomputation (a tail check would only catch a changed head row) |
| GET | `/admin/system/config` | `system.read` or `system.config.manage` | S6 — `REAL_MONEY_ENABLED` (read-only, always false), maintenance, banner messages, web state, incidents, feature flags, requests, history |
| POST | `/admin/system/config/maintenance-requests` | `system.config.manage` | maintenance mode on / off `{ value, reason, mfaCode, idempotencyKey }` (four-eyes; "on" needs a real end time and switches itself off then). `value.affects` may name `games`, `pool_entries`, `deposits`, `sign_in` — NOT `withdrawals` (400): the product never obstructs a withdrawal. Maintenance mode only INFORMS: no route reads it, so `GET /public/status` says "Maintenance is announced for X; X may be affected during this window", never "paused" (fx8); a stored value that still lists `withdrawals` is read without it. Whether maintenance should enforce server-side pauses is an owner question |
| PUT | `/admin/system/config/notices` · `/config/web-component` | `system.config.manage` | status banner messages / web component state `{ …, expectedVersion, reason, mfaCode }` (reason + MFA, optimistic version, no second admin). Public free text (banner title / message, web note, incident title / summary / updates, maintenance title / message — and, since fx12, the public message of a game status request) goes through ONE shared best-effort guard (`publicTextProblem`, `@gp/shared/schemas` → `public-text.ts`): after NFKC and removal of invisible characters it refuses any dotted host name (any TLD, also `evil[.]example`, `evil dot example`, full-width and one-dot-leader dots), schemes (`https://`, `hxxps://`, `javascript:`), `@handles`, e-mail addresses, hex runs of 40+ characters, random-looking base58 runs of 32 to 44 characters and Bitcoin / Tron addresses, spaces and separators inside an address ignored — answers 400. It is documented as BEST EFFORT, not a security boundary. Since fx14 (verify3 security#6) it also refuses a scheme-less IPv4 / IPv6 literal (with port or path), a host written with spaces around its dots or slashes (`evil . example`, `evil. example/login`, `tinyurl com/abc`, `e v i l . c o m`), a spaced-out scheme (`h t t p s : / / …`), phone shapes (`+44 7700 900123`, `00 44 …`, `(555) 123-4567`), HTML tags and a request for a recovery phrase, private key, password, PIN or one-time code ("Do not share your password" passes: the negated warning is not the request). A determined author can still phrase a lure the filter does not know. The web-component state is OPERATOR-REPORTED: `GET /admin/system/config` returns `webComponent.neverSet` and `sourceLabel` ("Operator-reported · never set …") so "operational" is never shown as a measurement |
| POST | `/admin/system/config/flag-requests` | `system.config.manage` | switch an operational flag `{ key, enabled, reason, mfaCode, idempotencyKey }` (four-eyes); locked switches and flags owned by the circuit breaker / game status are not editable here. **`games.simulation.enabled` is enforced by the server (fx12, power#0):** once approved, every NEW stake (instant bet, roulette spin, Twenty-One hand, Vault Sweeper / High Card round, Orbit Rush bet over REST and socket) answers `503 SERVICE_UNAVAILABLE` `details.reason = GAMES_PAUSED` (`flag: games.simulation.enabled`); settle, cash-out, reveal, step, stand, history, seeds and every other read keep working, so a player can always finish what they started. The flag is read through `FeatureFlagsService` (15 s in-process cache; the instance that applied the change drops it at once, other instances read it up to 15 s later) |
| POST | `/admin/system/config/incidents` · `/incidents/{id}/updates` | `system.config.manage` | open an incident (idempotency key) / append a timeline update or resolve it `{ …, reason, mfaCode }` |
| GET | `/admin/system/requests` · POST `/requests/{id}/decision` · `/requests/{id}/withdraw` | per action | the System requests (maintenance, flags, API settings) |

Every S6 write (maintenance, flags, banner messages, web state, incidents) drops the few-second cache of `GET /public/status`, so the public page shows the
change at once (`test/admin-compliance.e2e-spec.ts`).

Self-exclusion rules (server side, `rg-logic.ts` + `exclusions.service.ts`): breaks of 24 h / 7 d / 30 d end on their date; 6 m / 1 y / 5 y stay
closed until the player asks to reopen and then wait a 24 h cool-down; a permanent exclusion never ends. There is no endpoint that ends,
shortens, edits or deletes one — `test/admin-compliance.e2e-spec.ts` asserts those paths answer 404.

### Unskippable audit of the system settings store (round-2 finding privacy#3)

`SystemSettingsService.put()` (`public-status/system-settings.service.ts`) and `PlatformIncidentsService`
(`public-status/platform-incidents.service.ts`) are the ONLY writers of `system_settings` / `platform_incidents` (a static scan in
`test/admin-compliance.e2e-spec.ts` fails when another module writes them). `put()` injects `AuditService`, ignores any caller-supplied audit hook,
requires `updatedBy` to be a real admin id and a non-empty reason, and writes the hash-chained `audit_logs` row (`system.setting.updated`;
incidents: `platform.incident.created|updated|resolved`) in the SAME transaction. A deferred constraint trigger
(`gp_require_setting_audit`, `gp_require_incident_audit`, migration `20261203110000_admin_compliance_system`) checks at COMMIT that the
transaction also wrote a matching audit row (same target and version) **by the same actor** (`audit_logs.actor_id = system_settings.updated_by`; an incident insert: the audit actor = `created_by`, and the actor must be a real admin) — so an ordinary UPDATE / DELETE / script without the audit row, or with an audit row for somebody else, fails at COMMIT. This is **tamper-evident, not tamper-proof**: the application database role owns these tables and could disable or drop a trigger, and anyone who can write `audit_logs` could forge a matching row; what exposes that is the hash chain (`GET /admin/audit-logs/verify`, S5 "verify audit chain"). Migration `20261203140000_admin_append_only_hardening` adds the rest (see "Wave-3 verification hardening" below).
Tests: `test/public-status.e2e-spec.ts` (hook ignored, actor validation, DB trigger refusal) and `test/admin-compliance.e2e-spec.ts`.

Tables (additive): `aml_case_notes` (append-only trigger), `sanctions_screenings`. Audit actions: `aml.case.note_added`,
`sanctions.screening.run|dismissed|confirmed`, `compliance.geo_rule.applied`, `compliance.rg_exported`, `system.api_setting.decision_recorded`,
`system.flag.changed`, `audit.chain.verified`, `system.setting.updated`, `platform.incident.created|updated|resolved`, plus the four-eyes
machine's `<prefix>.requested|approved|declined|withdrawn` (prefixes `compliance.geo_rule`, `compliance.sanctions`, `system.maintenance`,
`system.flag`, `system.api_setting`) and `approval.expired`.
Tests: `src/modules/admin-compliance/*.spec.ts` + `src/modules/admin-system/*.spec.ts` (pure logic: name similarity, RG state maths, API-setting
validation) and `test/admin-compliance.e2e-spec.ts` (RBAC per role, the four-eyes flows with self-approval refused, replays, expiry, sanctions
never claiming a clean result, geo rule enforced by the server after approval, exclusions cannot be ended, exports without PII, masked secrets,
maintenance and flags, incidents, no forbidden routes, REAL_MONEY guard).

## Wave-3 verification hardening (fx8)

Fixes from the independent verification of the admin consoles (`docs/reports-p1-interfaces-web-admin-verify1.json`); the behaviour is described next
to each route above, this section is the index of what changed and what is still an owner decision.

**Permissions (migration `20261203130000_admin_rbac_catchup`, idempotent; `ROLE_PERMISSIONS` / `PERMISSION_POLICY` in `@gp/shared/enums` stay the source).**
A database seeded before wave 3 lacked grants a fresh seed gives (the growth migration carried none: Compliance could not read the affiliate screens). The
catch-up migration inserts every missing wave-3 grant and the new permissions with `ON CONFLICT DO NOTHING` and never removes one;
`test/rbac-catchup.e2e-spec.ts` proves that "pre-wave-3 matrix + migration" equals "fresh seed" for roles and policy columns.

| Permission | Policy | Held by | Used by |
| ---------- | ------ | ------- | ------- |
| `aml.note` | reason (the note) | Compliance, Super Admin (= `aml.resolve`) | `POST /admin/compliance/cases/{id}/notes` |
| `aml.screen` | reason + fresh MFA | Compliance, Super Admin (= `aml.resolve`) | `POST /admin/compliance/sanctions/screenings` |
| `affiliates.release` | reason + fresh MFA | Compliance, Super Admin ONLY | the lenient directions of the affiliate controls — see below (enforced by `admin-growth`) |
| `system.config.manage` | reason + MFA, four-eyes `flagged` (was `always`) | Compliance, Super Admin | second admin only for maintenance, operational flags and API-setting proposals; banner messages, web state and incidents are one admin |

**`affiliates.release` (owner question: confirm the split).** `affiliates.manage` is reason-only and held by Marketing and Compliance; it lets one admin dismiss a
review-severity fraud case (which releases the held referral so commission accrues, and removes the "no open fraud case" payout pre-check), suspend an affiliate and lift a
suspension another admin placed — while voiding a referral needs a fresh code. The safer default: Marketing keeps `affiliates.read` + `affiliates.manage` (review notes,
keep on hold, escalate, suspend); **dismissing a review-severity fraud case and approving / lifting a suspended or under-review affiliate require `affiliates.release`**
(reason + fresh MFA, Compliance and Super Admin only). The permission, its policy, the role grants, the catch-up migration and the seed are in place and the routes in
`admin-growth` require it (fx10; a request without it answers 403 `missingPermissions: ['affiliates.release']`). Also documented here: **a suspension writes zero-amount `skipped` accrual rows (`affiliate_suspended`) for every
round of the suspension window, and lifting the suspension does NOT catch them up** (an affiliate under review IS caught up on approval) — one admin decision can therefore
zero a window of commission for good. Owner question: should lifting a suspension re-evaluate the skipped rows?

**One open request per target, under concurrency.** Every proposing transaction (games status + configuration, blockchain address change + broadcast retry, the generic
Compliance / System change requests, the generic four-eyes machine) takes a transaction-scoped advisory lock keyed on `(action, targetType, targetId)` BEFORE it
expires stale rows, looks for an open request and inserts its own (`admin/four-eyes-support.ts → lockProposal`; payout proposals of `admin-growth` should call the same
helper). Two parallel proposals: exactly one `201`, the other `409`. The lock order is proposal lock → approval rows → audit chain; a decision transaction starts at the
approval row, so no cycle exists. Expiry of lapsed requests is one `UPDATE … RETURNING` (rows locked in id order) followed by one `approval.expired` audit row each
(`expireLapsedApprovals`), never the old per-row loop that took the audit lock before locking the next row.

**Database hardening (migration `20261203140000_admin_append_only_hardening`).** TRUNCATE guards (`gp_reject_truncate`) on `system_settings`, `platform_incidents`,
`sanctions_screenings`, `marketing_versions`, `marketing_items`, `affiliate_admin_states`, `affiliate_fraud_cases` (the other wave-3 record tables already had one);
`sanctions_screenings` is never deleted, its identity and result columns never change and its decision is written once; a marketing version's decider, decision reason,
checklist and findings are frozen once it leaves `in_review` (the "author cannot approve" rule now also holds after the fact); the deferred "audit row required"
triggers of `system_settings` and `platform_incidents` also require that the audit row's actor is the row's actor (`updated_by` / `created_by`) and a real admin, and the same
deferred trigger now protects `game_config_activations` and `game_status_events` (`games.config.applied` / `games.status.applied` by the approving admin; since fx16 also the four-eyes record, see "pass 4").
Tests: `test/db-guards.e2e-spec.ts`. What this is **not**: tamper-proof. The application role owns the tables and could disable a trigger, and whoever can write
`audit_logs` can forge a matching row; the hash chain (`GET /admin/audit-logs/verify`) is what makes that visible.

**Honest wording served by the API.** Public status: maintenance is "announced", never "paused"; `withdrawals` cannot be named. Games: nothing is "certified" (no external
certificate is on record); Pool Dice / Pinfall / Keno carry their exact RTP ranges, Twenty-One is `≈ 0.50 %` with basic strategy; a catalogue-only title has `provider: null`
and `houseEdge: { kind: 'none', display: null }`; the engine checks name what they query (`seed_pairs` is a real query, the round-loop row says "last round activity").
S5's policy rows say what the code enforces. `GET /admin/system/config → webComponent.neverSet` says when the web state was never written.

**Owner decisions still open (listed, not decided):** exports need a fresh code? (the PII export of the self-exclusion register carries handles) · who may read the
self-exclusion register (now `rg.read` + `aml.read`: Compliance, Super Admin, Read-only auditor) and whether reads of it / of a case file must be audited · whether the
Read-only auditor sees sanctions subject names · a hard floor in code for embargoed countries and a delay for removing a restriction · two-person dismissal of a sanctions
match · a second admin for public status text (banner, incident — at least major / critical) · whether Support may propose a game pause or flag a round · an admin-editable
rules-text version · Redis pub/sub for the 2-second game-configuration cache · whether Twenty-One double / split / insurance stake is held to the configured maximum or to a
pause · whether maintenance mode should enforce server-side pauses · whether lifting an affiliate suspension catches up skipped accrual rows · whether `Correcting a mistake`
may justify permitting a country that is not on the default list · chain: store `effectiveGasPrice` for an exact gas cost, automate the address rollout, the thresholds
(10 min stuck, 4 h SLA, 24 h lapse, different person AND role) · on-screen G6 / G7 show full player handles to `games.read` holders (the audited export masks them).

## Wave-3 verification hardening, pass 2 (fx12)

Fixes from the second independent verification (`docs/reports-p1-interfaces-web-admin-verify2.json`; ids below are its pass-2 numbering). What is enforced
is stated; what is NOT is stated too.

**Games.** (1) `games.simulation.enabled` (S6 "Switch off Games") is enforced INSIDE `GameConfigService.assertAcceptsNewBets`, i.e. in the bet / round-start
transaction of every title — and only there. Refusal: `503 SERVICE_UNAVAILABLE`, `details.reason = GAMES_PAUSED`, `flag`, `game`. Never on settle, cash-out, step,
reveal, history, seeds or any read (tests: `games.e2e-spec.ts` — Twenty-One stand, Vault Sweeper cash-out, Orbit Rush manual cash-out with the switch off).
`GET /games`, `GET /games/{slug}` report `play.availability = { state: 'paused', … }` while it is off. (2) A configuration with `enabled: false` ("not offered") is
no longer MIRRORED into `games.enabled` (power#1): `games.enabled` is the catalogue's own flag again (a retired title is gone everywhere); the configuration in force is
the single source for "not offered". A NEW stake answers `503 GAME_DISABLED` (it was a dead branch behind a 404), the lobby hides the tile, `GET /games/{slug}` answers 200 with
`play.availability.state = 'disabled'`, and the player's own routes — `GET :slug/bets`, `GET/POST :slug/seeds[/rotate]`, `GET …/current` (open-round recovery), reveal,
cash-out, verify — keep working. Migration `20261203160000_rbac_games_cleanup` gives `games.enabled` back to every title that ever had an activation (the activation was its
only writer). `/admin/games/overview` reports `enabled` = catalogue AND configuration. (3) The note route says "Recorded in the audit log. Nobody was notified." and its
audit metadata says "a note recorded for audit review; no queue, nobody notified" (truth#21 / runner#9); the 10-per-10-minutes limit is counted and written under a
per-admin advisory lock in ONE transaction (security#3, test: 15 parallel notes → 10 rows + 5 × 429).

**Four-eyes claims and the decision record.** (1) The decision CLAIM of game requests and payout proposals carries the expiry predicate (`payload.expiresAt`, else
`created_at + TTL`) like chain and Compliance/System did (`claimUnexpiredApproval`, power#9; tests make a request lapse during the fresh-code check). (2) Migration
`20261203170000_approval_payout_guards`: trigger `admin_approvals_guard` — DELETE and TRUNCATE refused; `id`, `action`, target, `requested_by_admin_id`, `request_reason`,
`created_at` frozen; existing payload keys keep their value (the services append `ref` / `execution`); only pending → approved | rejected | cancelled | expired; an approval
names a decider who is not the requester; a decided row is final (power#7). Tamper-EVIDENT, not tamper-proof (the application role owns the table). (3)
`gp_referral_payout_guard` refuses `approved → paid` unless the transaction sets `gp.real_money_payouts = 'on'`; nothing in the API, the seeds or the jobs sets it and
`REAL_MONEY_ENABLED=false` stays the authoritative switch (a stray `UPDATE … SET status='paid'` now fails; the old service comment overstated the guard and is corrected).
(4) Permissions: `aml.note` / `aml.screen` are granted to EVERY role that holds `aml.resolve` (not only the role keys `compliance` / `super_admin`; a custom role keeps notes and
screenings), `affiliates.release` is NOT granted to `affiliates.manage` holders; the phantom `system.feature_flags.manage` (guarded no route) is removed with its grants
(power#3, power#10). `test/rbac-catchup.e2e-spec.ts` now builds the pre-wave-3 matrix from the 662b583 enums (checked-in fixture), not from "today minus what the migration restores".

**Reads that name people.** (1) `GET /admin/system/security`: admins, sessions AND failed-sign-in rows only for `system.config.manage`; others get counts (security#7). (2) Payout
pre-checks (`GET /admin/affiliates/payouts`, the refusal of a proposal / approval): a reader without `rg.read` AND `aml.read` (Marketing, Finance) gets ONE combined row
(`key: 'eligibility'`, **"Payout eligibility"**, "Eligibility check failed", blocker "the affiliate is not eligible for payout") that folds the self-exclusion / cooling-off fact
together with the open-fraud-case and suspended-account facts, so a failure cannot be attributed to one cause (fx14, verify3 security#1; the fx12 row existed only for the
self-exclusion fact and so still told a reader what a failure meant) — their rows are `open`, `affiliate`, `kyc`, `eligibility`, the refusal message is the same neutral sentence;
Compliance, Super Admin and the Read-only auditor (who may read the register) keep `cases` / `rg` / `account` and the detail. The server-side refusal is the same for everybody (security#2).
(3) `GET /admin/compliance/rg-reports` and its CSV: for a reader WITHOUT `aml.read` every aggregate cell of 1 to 4 players (threshold `RG_SMALL_CELL_THRESHOLD = 5`) is `null`
(CSV: `<5`), a total that would give a masked cell back by subtraction is masked with it, the percentage of a masked count too; `suppression { applied, threshold, maskedCells }` says so;
zero is never masked; roles with `aml.read` see exact counts (security#15).

**Input hardening.** A NUL character (U+0000) in ANY string of a body, query or path parameter — or in an object key — answers `400 VALIDATION_FAILED` naming the field
(global `RejectNulPipe`, registered before the zod pipe; it used to reach PostgreSQL and answer 500, security#6). Public admin text goes through ONE best-effort guard (see S6 above, security#5).

**Marketing.** (1) Announcement links are judged on the RESOLVED path: percent-decoded repeatedly (bounded), NFKC-folded, then refused when the path has a `.` / `..` / all-dots
segment, `//`, a backslash (raw or encoded), an encoded slash, `;`, a control / invisible character or a scheme; the allow-list is matched on what is left, in the schema
(`internalPathSchema`, `statusHref`) AND in the automated report; the offer-wording scan reads the resolved path (security#1; 46-variant table test). (2) The M6 scanner stays ADVISORY and
keeps the whole bypass table blocked, with ordinary service / safer-gambling copy let through (security#9 / truth#19 / runner#2): "After a loss, take a break", "Never lose sight of
your limits", "connection lost … try again", "the proxy server for the status page", "bypass the queue", "Dont wait for a reply", "Loops in the release cycle", "No risk assessment",
"A guaranteed 18+ age check applies" are clean; "Win it all back", "Few places left", "Out of credits? Top up and keep going", "Down? Top up now" are caught. The urgency and "guaranteed" rules
(`serviceExempt`) are skipped **only for an ANNOUNCEMENT** (`scanCopy(…, { serviceNotice: true })`, which `runMarketingChecks` sets for `kind === 'announcement'` and for nothing else) and
only when the text names a service topic (maintenance, statement, inbox, limits, a legal notice …) AND has no win / bonus / offer wording, no "add funds" call (top up, reload,
deposit, add funds), no play / entry / return wording (play, join, enter, come back, we miss you …) and no game name, seat, table, round, draw or pool. A banner, promotion, notification,
referral campaign or CMS page NEVER gets that allowance, whatever service word it contains (fx14, verify3 truth#0 / runner#1: until then one service word such as "security upgrade" switched urgency
blocking off for a banner — "Hurry! Only 5 seats left at the live table, now with a security upgrade" passed with 0 findings). So "Ends soon!" alone is blocking even in an announcement
(no service topic), "Ends soon: scheduled maintenance window" is not, and "Maintenance tonight. Ends soon. Reload and keep playing" / "Last chance to deposit before maintenance" / "Hurry: top up
now, maintenance starts at 20:00" are blocking in every kind. Safer-gambling and disclosure sentences with a NEGATION pass ("Never chase your losses", "There is no guarantee of winning",
"We cannot guarantee that you will win", "Nothing is risk free", "We do not offer a VPN workaround", "Chasing losses is a warning sign of problem gambling"); the negation must stand within four
plain filler words of the claim, so "No worries, guaranteed win" and "Do not worry, use a VPN" stay blocked (fx14, truth#1). The scan also catches "v p n" / "V.P.N", "risk . free",
"Selling fast", "Almost gone", "Limited spots", "Be quick", "Join before midnight", "you won't lose", "no losing", "sure-fire", "Bounce back after a loss", "Take another shot", "Add funds to keep
going", "Fund your account today", "Access from restricted countries" and "Trouble accessing? Try our new link" (truth#2) — **it is still ADVISORY: a word list cannot prove copy clean, and this
table does not claim the whole bypass table stays blocked**. No reviewer override exists (owner decision). (3) **"Blocking" blocks APPROVAL, not SUBMISSION**: every report carries `blockingMeaning`; submit
creates the `in_review` item with its findings; review refuses approval while one is open (`409 BLOCKING_FINDINGS`). (4) `GET /admin/marketing/summary` adds `reviewQueueTotal`,
`reviewQueueLimit`, `reviewQueueTruncated` (the queue is capped at 50, oldest first: "showing 50 of N"). (5) CMS pages never take a path the player app owns (`CMS_RESERVED_PREFIXES`
— `/legal`, `/responsible-gaming`, every first path segment of the web app — and the five existing `/promotions/*` pages): refused by the schema and as a blocking `cms_path` finding for old content; ONE live
page per path is enforced at approval under a lock (`409 PATH_IN_USE`). (6) The marketing audience "restricted region" is the EFFECTIVE list (blocked rows ∪ default list − permit overrides: the
same logic as `GeoService`), also on a database without explicit rows (security#8).

**Smaller.** DEMO seeds `seed-admin-ops`, `seed-adm-compliance`, `seed-history-demo` refuse `REAL_MONEY_ENABLED=true` (security#13). The chain console's platform limits read "… test USDT" (runner#10). The restricted-region player message says "request withdrawals (the normal
withdrawal checks still apply)" (runner#1; player-facing wording: for the owner's review).

**Tests of this round.** `packages/shared/test/marketing-copy.test.ts` (46 link walk-arounds × path schema × announcement schema, the ordinary-copy and caught-phrase tables, reserved CMS paths, the web-app
folder cross-check), `packages/shared/test/public-text.test.ts` (49 refused / 14 accepted spellings, every public admin text); API unit `rg-logic.spec.ts` (small cells), `admin-growth.spec.ts`
(neutral pre-checks); API e2e: `games.e2e-spec.ts` (global switch incl. Orbit Rush cash-out), `admin-games.e2e-spec.ts` ("not offered" keeps reads, 15 parallel notes, a request that lapses during the
code check), `admin-compliance.e2e-spec.ts` (per-kind list, one audit-chain gate, S5 counts-only, RG masking), `admin-growth.e2e-spec.ts` (neutral pre-checks per role, payout claim expiry),
`admin-growth-marketing.e2e-spec.ts` (blocking vs submission, link walk-arounds, CMS paths, effective restricted-region audience, queue totals), `db-guards.e2e-spec.ts` (`admin_approvals`, `paid`),
`rbac-catchup.e2e-spec.ts` (662b583 fixture, custom AML role, phantom permission, `games.enabled`), `fx12-wave3-pass2.e2e-spec.ts` (NUL on 13 lists + a body + a login, REAL_MONEY seeds).

**Owner decisions still open (listed, not decided):** suspend / review / escalate reason-only for Marketing (power#4) · a hard code floor for embargoed countries (power#5) ·
person-only vs person+role four-eyes per module (power#6) · a resumable sweep for an approved chain retry (power#8, hardening backlog) · the `aml.note` reason-only policy (security#11) ·
an M6 reviewer override · whether the Read-only auditor may see the staff lists of S5 and the self-exclusion register / RG aggregates · whether a player keeps access to the existing rounds
of a switched-off title (we keep reads and finishing open rounds and refuse only NEW stakes) · confirming a fraud case with one admin plus a code (runner#8) · the exact wording of the
restricted-region message.

## Wave-3 verification hardening, pass 3 (fx14)

Migration `20261203180000_approval_insert_guard` (additive). Tests: `test/fx14-pool-burst.e2e-spec.ts`, `test/fx14-wave3-pass3.e2e-spec.ts`, `packages/shared/test/fx14-scanner.test.ts`,
`public-text.test.ts` (fx14 block), `admin-growth-marketing` / `admin-growth` / `admin-compliance` / `db-guards` e2e additions, API units `feature-flags.service.spec.ts`,
`geo.service.spec.ts`, `infra/logging.spec.ts`, `admin/audit-redaction.spec.ts`.

**A stake route never opens a second database connection inside its bet transaction (power#0).** `GameConfigService.assertAcceptsNewBets` reads the S6 flag
`games.simulation.enabled` through `FeatureFlagsService.isEnabled(key, db)`; every stake route passes the TRANSACTION client it already holds (`placeInstant`, the
Twenty-One / Vault Sweeper / High Card open path, Orbit Rush REST and socket all call the one gate with `tx`), so a refresh of the 15 s flag cache runs on that connection.
Why not "warm the flag before `idempotency.run`": the cache can expire again while a request waits up to 10 s for a pool connection, so a synchronous in-transaction check would still need a
fallback read — one gate that takes `db` is a single code path for all twelve routes and cannot be forgotten at a call site. Also fixed on the same pattern: the deposit credit hold read
`deposits.enabled` through the root client inside its transaction, and `GeoService.isPermitted / checkRequest` (reached from the promotion claim transactions through `PromoEligibility`) now take the
transaction client. A refresh that started before `invalidate()` no longer puts its older rows back into the flag / geo cache (generation counter). The regression test boots the API with a
pool of 4 connections and fires 16 simultaneous bets right after the caches were dropped (instant, stateful and with the switch off): zero 5xx — against the previous code the same burst answered
`500` for all 16 requests (pool timeout, P2024 on the flag read) — and with a pool of ONE connection every stake route (instant ×7, Twenty-One, Vault Sweeper, High Card, Orbit Rush) settles with every cache cold.
Found by running the WHOLE e2e suite with a pool of ONE connection (`connection_limit=1&pool_timeout=3` on `DATABASE_URL_TEST`; 680 of 696 tests pass, the 16 that fail are the lock-choreography tests that by design hold one connection while a request needs another): the DEMO deposit simulation (`POST /dev/deposits/simulate`, both modes) looked the player's deposit address up through the root client from inside its transaction (`DepositAddressService.forUser`) — it now takes the transaction client. Audit method: a TypeScript-AST scan of every transaction callback and every `Tx`-typed helper for `this.prisma`, `this.flags`, `this.geo`, `this.gameConfig` calls that do not pass the transaction
(`apps/api` source: no direct `this.prisma` use inside a transaction callback remained; the two helper hits above were fixed; the rest are the `x ? run(x) : this.prisma.tx(run)` pattern).

**Games console and the global switch (power#2).** While `games.simulation.enabled` is OFF, G1 / G3 / G5 no longer say "live": `GET /admin/games/catalogue` and `GET /admin/games/status` carry
`globalSwitch { off, flag }` and `banner` (`null` when games are on; otherwise `{ tone: 'warning', title: 'All games are paused by the global switch', detail }`); a title that would be live has
`state: 'paused_global'`, `stateLabel: 'Paused · global switch'` and `status.pausedByGlobalSwitch: true` (a title with its own pause / maintenance / disabled state keeps it; the `paused` filter lists both);
`kpis.live` drops to 0 and `kpis.pausedByGlobalSwitch` counts them; `health.acceptingNewBets` / `operational` are 0 and `health.pausedByGlobalSwitch` counts them; `checks[0]` is a
`global_switch` row (`tone: 'warning'` while off). The console cannot flip the switch (a four-eyes request in System > Configuration).

**A request of a disabled requester cannot be approved (power#3).** In every four-eyes module (games, chain, compliance + system, affiliate payouts, the generic machine, the pool circuit breaker) the
approving branch checks, before the fresh code is spent and again inside the decision transaction, that the admin who asked is still `status = active` and still holds the permission the action needs
(chain / breaker: one of their roles): `409 CONFLICT`, `details.reason` `REQUESTER_DISABLED | REQUESTER_LOST_PERMISSION`, `details.requesterState`. DECLINING stays possible, so a stale request can be cleaned up;
nothing is auto-cancelled. The inbox / request views serve `requesterState: 'active' | 'disabled' | 'lost_permission'` and `requesterNote` (`ChangeRequestRow`, `ChainChangeRow`, the games `RequestView`, the payout
proposal and the generic inbox rows). `canDecide` / `yourRole` are unchanged on purpose (the second admin may still decline). Helper: `admin/four-eyes-support.ts`
(`assertRequesterStillValid`, `requesterStatesOf`). The direct withdrawal route (`POST /admin/withdrawals/:id/approve`, flagged withdrawals) applies the same rule to the FIRST approval: if the admin who gave it was disabled (or lost `withdrawals.approve`) since, the second admin's approval answers `409 REQUESTER_DISABLED` and releases nothing (rejecting stays possible). AdminUser disabling has no API route in this build (an ops action); the exposure is the window between disablement and expiry.

**One open circuit-breaker request, under concurrency (power#4).** `POST /admin/pool/circuit-breaker` takes the proposal lock (`lockProposal(tx, 'pool.entries.breaker', 'feature_flag', ENTRIES_FLAG)`)
first and repeats the open-request lookup inside the transaction: six parallel proposals now give one `201` and five `409` (before: six `201` and six pending rows). The generic four-eyes approve and
reject claim with `claimUnexpiredApproval` like every other module (power#6): a request that lapsed while the fresh code was being verified answers `409` and nothing is executed.

**The audit-chain gate and the two GET routes (power#1 / runner#7)** — see the S5 row above.

**The audit feed per role (security#2).** `GET /admin/audit-logs` never drops a row, but for a reader without `aml.read` the rows of `compliance.sanctions*`, `sanctions.*` and `aml.*` come without `reason`
and without the metadata keys `from`, `title`, `requestReason`, `effect`, `reason`, `subject`, `query`, `match`, `matchedEntry`, `name`, `handle`, `note` (Finance and the other `audit.read`-only roles);
for a reader without `system.config.manage` the rows of `admin.login*`, `admin.session*` and `audit.chain*` come with `actorId: null` (fx16, verify4 runner#0: the id joined to the names of the other rows gave the name back), `actorLabel: null`, `ip: null` and without `sessionRef` / `name` / `email` /
`emailHash` — the S5 rule: everybody sees THAT a sign-in happened, only Compliance and Super Admin see who and from where. **Widened by fx16 (verify4 security#7), see "Wave-3 verification hardening, pass 4".**

**Logs (security#3 of pass 3, rewritten by fx16 for verify4 security#3 / #8).** The pino request log writes the PATH only (`/admin/users`, never `?q=jane%40example.org`). Since fx16 the `query`
object is an ALLOW-LIST, not a block list: only `page`, `pageSize`, `limit`, `view`, `kind`, `type`, `sort`, `order`, `dir`, `status`, `state`, `category`, `period`, `days`, `placement`, `game` and `lang` keep their
value (and only when it is a short plain string); every other key — `q`, `search`, `email`, `handle`, a bracketed `q[]` / `q[a]` (the bracket suffix is cut before matching), a key nobody listed — logs `[redacted]`,
an object or array value only its shape, a hostile key name `[key]`, at most 30 keys. The 5xx / refusal log line uses the path too. Bodies and the `Authorization` header were never logged.
**URLs and credentials never reach a log line (verify4 security#3).** A viem / fetch error message carries the FULL request URL (`HTTP request failed. … URL: https://…/v2/<provider key>`), and an RPC provider key sits in
the URL path, so any RPC outage used to write it at `warn` level — triggered by any unauthenticated `GET /public/status` (15 s cache). Three layers: `errorSummary(err)` (the `shortMessage`, scrubbed) at every site that
builds a message by hand (`public-status.service.ts`, `blockchain.service.ts`); a pino `logMethod` hook that scrubs EVERY string a log call receives (`common/redact.ts → scrubSecrets`: `http(s)` / `ws(s)` URLs become `[url]`,
`URL: …` / `url=…` values, `?apikey=` / `&token=` style parameters and `Bearer …` credentials are replaced); and an `err` serializer that scrubs the serialised error (message, stack, `shortMessage`, `details`,
`cause`, depth- and size-bounded). Future sites are covered without remembering anything. Tests: `common/redact.spec.ts` (a real viem `HttpRequestError`), `infra/logging.spec.ts`,
`test/fx16-hardening.e2e-spec.ts` (an API booted with a keyed RPC URL that is down: the probe failure is logged, the key is not).

**Affiliates (security#5).** `GET /admin/affiliates/commissions/{userId}` answers `404` for any user that is not an affiliate (no referral code) and for an unknown id, exactly like `/history`; it never returns a handle for a
non-affiliate.

**Authenticator replay (runner#8, redone by fx16 for verify4 security#5 / power#0).** A REPLAY — a valid code of this admin's own factor for a step that was already accepted (a double submit, two tabs, a retry) — answers
`401 STEP_UP_REQUIRED` `invalid_code` as before and costs nothing. The first design (reserve a slot, give it back on a replay) was exact only below five simultaneous replays: the reservation that tripped the lock
reset the counter, the others were then "refunded" from zero and the tripper wrote `max − 1` back, so 5 to 20 parallel replays left the admin at 4 of 5 attempts and answered `423` to the rest. **Step-up (`TotpService.verifyRow`):
there is no reservation and no refund any more** — ONE transaction holds the row lock of the factor from the lock check to the bookkeeping, and what happens in between is CPU only (decrypt the seed, a few HMACs):
locked → refused without looking at the code; a correct code → the step is remembered and the counter reset; a replay → counter and lock untouched (however many arrive at once: `invalid_code`, `attemptsRemaining` unchanged,
never 423); a wrong code → counted, the `STEP_UP_MAX_ATTEMPTS`-th wrong code sets the lock and resets the counter. The attempt that trips the lock is still checked first. Brute-force protection is unchanged: nothing is checked
while a lock is on, parallel guesses take turns on the row (so at most the budget is ever checked), and a replay is recognised only after the code proved valid for THIS admin's own secret. **Admin sign-in
(`AdminAuthService.login`)** has its own counter (`admin_users.failed_login_attempts`, reserved BEFORE the password is checked so parallel password guesses cannot share a stale counter). A request whose password is right
and whose code is a replay (`VerifyOutcome.replay`) now gives its attempt back — a plain, exact decrement under the row lock, and the lock again when this very request set it; the audit row is
`admin.login.failed` with `reason: replayed_totp`. To make the decrement exact in every order the counter is KEPT at its value while the lock is on (it used to be reset to 0 at the trip), and an expired lock starts a new
cycle from 0. A wrong password is never refunded, a wrong code still counts, the 5th failed sign-in still locks for 15 minutes. That reserve-and-refund design was exact only up to `ADMIN_LOGIN_MAX_ATTEMPTS` (5) simultaneous sign-ins of one admin; **fx19 replaced it** ("Wave-4 verification hardening": a replay is recognised BEFORE an attempt is reserved, so a burst of any size never touches the counter). There is still no idempotency key on approve / decide routes
(a retry of a decision that did succeed answers `409 already decided`). Tests: `test/fx16-totp-replay.e2e-spec.ts` (2 to 20 parallel replays, 8 over HTTP on a sensitive route, the counter restored exactly with wrong codes mixed in,
double / triple click and 3 to 5 simultaneous sign-ins, wrong codes and wrong passwords still count and lock; 13 of its 18 tests fail on the previous code).

**Database (runner#9).** Migration `20261203180000_approval_insert_guard`: `admin_approvals_guard` now also fires on INSERT. A request is created `pending` with no decider, no decision reason and no decision time;
a row inserted already decided, or approved by its own requester, is refused (`GP_APPEND_ONLY`). Every service, seed and test path already inserted pending rows. As before: tamper-evident, not tamper-proof.

**Migration 20261203160000, section 3 (power#7 / security#10).** The applied statement `UPDATE games SET enabled = true WHERE enabled = false AND slug IN (SELECT game_slug FROM game_config_activations)` cannot tell a
mirror-written `false` from a catalogue retirement made by direct SQL. It cannot be edited and no follow-up guard can know which rows it flipped, so the operator note is in `docs/DEPLOY.md` ("Migrations of the third
wave-3 fix round"): check `games.enabled` after migrating a database whose titles were retired by SQL. A title switched off through its configuration stays refused (`GAME_DISABLED`) either way.

**Open owner decisions added by this round:** whether any announcement type other than `regulatory` may reach self-excluded or cooling-off players (we now allow only that one) and whether those players should receive only
allow-listed templates · whether `maintenance` / `warning` notices should also skip restricted-region players (they can still sign in and withdraw, so we reach them) · whether an essential notice that must name a game or a round
("round #1250 was cancelled") needs an allow-listed template path (the stricter second scan blocks such wording today) · an M6 reviewer override for blocked safer-gambling sentences (still none) · a second admin for banners and
incidents · whether Finance may learn why a payout is blocked (the pre-check now folds three causes into one row for readers without the register right).

## Wave-3 verification hardening, pass 4 (fx16)

Migration `20261203190000_game_four_eyes_flag_audit` (additive). Tests: `packages/shared/test/fx16-public-text.test.ts` (about 800 cases: 56 refused / 43 allowed texts in each of the six kinds, 40 clean and 39 blocked essential-notice samples for each of the three essential types), `test/fx16-totp-replay.e2e-spec.ts`, `test/fx16-games-status.e2e-spec.ts`,
`test/fx16-marketing-text.e2e-spec.ts`, `test/fx16-hardening.e2e-spec.ts`, `db-guards.e2e-spec.ts` (rewritten for the new triggers), API units `common/redact.spec.ts`, `common/http-exception.filter.spec.ts`,
`infra/logging.spec.ts`, `admin/audit-redaction.spec.ts`, `admin-games/game-config.service.spec.ts`. Every item below is a SHAPE / WORD-LIST check or a database guard: advisory or tamper-evident, never a certificate.

**Public text of EVERY marketing kind (security#0 / security#10).** The best-effort guard that already protected the S5 / S6 / G3 texts (`publicTextProblem`, links, e-mail, handles, wallet addresses, phone numbers, IP literals, HTML, requests for
a password or recovery phrase) now also protects every free text a player or visitor can read: banner name / eyebrow / headline / body / CTA label, promotion headline / body / CTA label, announcement title / message, notification name / title / body /
CTA label, referral campaign name / headline / body, CMS page title and body (both languages). Four places, so none of them is the only control:
(1) **the schema** (`MARKETING_CONTENT_SCHEMAS`, shared by the web form and the API): create and save answer `400 VALIDATION_FAILED` with the problem ("Links are not allowed in marketing text");
(2) **the M6 check `public_text`** (blocking; findings carry `check: 'public_text'`) is part of `runMarketingChecks`, which approval re-runs: an item stored before the schema refused such text cannot be approved (`409 BLOCKING_FINDINGS`) —
and cannot be SUBMITTED either (`400`, `details.reason: PUBLIC_TEXT`: the author edits the draft); (3) **reads**: `GET /marketing/announcements|pages|banners` withhold content whose served text fails the guard (a page answers 404);
(4) **delivery**: `MarketingDispatchService` never puts such a notification or announcement into an inbox (`DispatchResult.withheld`). New in the guard itself (`public-text.ts`, also for the S5 / S6 / G3 texts): a request to
**verify, confirm, validate, authenticate, update, renew, restore, unlock or reactivate "your wallet / account / password / PIN / seed / recovery / credentials / private key / 2FA / card details"** (the canonical lure "verify your wallet to keep
your balance"; a negation in front of the verb, as in "never verify your wallet for anyone", exempts it; "verify your identity" is a KYC service sentence and is NOT listed), markdown links and images (`[text](target)`), and HTML entities that spell markup
(`&lt;`, `&#60;`). **A CMS page body is plain text with exactly two tokens**, `{key_terms_block}` and `{rg_link}`: any other `{token}` is refused, there is no HTML, no script and no link (the in-site `{rg_link}` is filled by the renderer from the
record, never typed). The verifier's attack texts (a warning announcement asking to sign in again at a link and send a recovery phrase to an e-mail address; the CMS page with `<script>`, `<img onerror>`, `javascript:`) are tabled in every
kind: refused at create, save, submit and approval, and not served when already live. Honest limit, unchanged: a filter cannot prove text is free of a link or a lure — obfuscations (`evil d0t example`, `hxxp s://x`, a soft phishing
sentence without a listed noun) pass; the reviewer reads the text, and a second admin for public status text and an M6 reviewer override remain OWNER decisions.

**The essential-notice scan, reworked (security#1 / security#2).** The fx14 scan for maintenance, warning and regulatory notices blocked every NOUN of the product and so refused ordinary service sentences ("Games are paused for
scheduled maintenance", "Payouts will resume shortly", "Your loss limit changes on 1 January", "Entries already made stay valid", "Scheduled maintenance will not change any odds"), while it let re-engagement through ("welcome back, the lobby is open again",
"Fancy another go? The wheel is ready", "Dive back in", "Place a wager", "Check out our newest releases in the lobby"). It now looks for INVITING forms: play (except "play history / play responsibly …"), join, enter, claim, sign up, reserve, bet / wager /
"place a bet", spin / wheel, come back / welcome back / get back in / dive in, another go / try your luck, add funds / top up / reload / deposit (the verb), "your seat", "the next / new / upcoming round / draw / game", the catalogue ("newest", "new
games", "releases", "titles", "lobby", "check out"), an offer or prize (bonus, promo, reward, cashback, jackpot, prize, free spins, lucky, VIP, tournament …) and a SPECIFIC game title (`Orbit Rush`, `Pool Dice`, `Global Pool`, `Daily Draw` … — every title of
`DEMO.games` is covered by a unit test). The plain nouns loss(es), winnings, payouts, returns, odds, stakes, entries, bets, rounds and draws, the generic words "game(s)" and the word "crash" are NOT blocking, and a round named by its number ("round #1250 closes
at 20:00") is a reference, not an invitation; a NEGATED outcome verb is the disclosure, not the promise ("There is no guarantee of winning", "We cannot guarantee that you will win"), "deposit and loss limits" is not a call to deposit and "if play stops being fun" uses play as a noun. The text must still name a service topic — since fx16 also a
safer-gambling or regulatory one (responsible gaming, gambling, risk, DEMO credits / cash value, self-exclusion, cooling-off, "take a break", "guarantee"), so "Never chase your losses", "Nothing is risk free" and "This platform runs DEMO credits only; they have no cash value" can be published (verify4 runner#2 evidence, same defect as security#1). **An INFO announcement whose site banner is on gets the same wording scan** (check `site_banner_notice`, blocking; the banner is shown to every visitor, self-excluded players
included; no service-topic requirement); "do not wait" is fake urgency like "don't wait" (the "wait for a reply" exemption stays); `OFFER_RE` (every announcement type) also blocks welcome back, get back in, dive in, another go, wager. Tests: 40 clean and 39 blocked
samples, each run for the three essential types, and the blocked ones again for an info notice with the banner (`fx16-public-text.test.ts`). **Owner decisions, unchanged:** a reviewer override for a blocked sentence (still none: rewrite it), whether an essential
notice may name a game or the platform ("Global Pool is closed for maintenance" is still blocked: say "the platform"), a second admin for banners and incidents.

**Errors and log levels (security#4, power#6 / security#12).** Any error a middleware raised on purpose for the client — an integer 4xx `status` / `statusCode` and `expose === true`, which is what a `Content-Encoding: gzip | deflate | br` body with invalid
data produces (zlib error, no `type`) — answers its own status with the generic `The request body could not be read` (400) instead of `500 INTERNAL_ERROR`; the typed cases keep their answers (413 `entity.too.large`, 415
`encoding.unsupported`). A typed refusal the code produced on purpose — an `AppError` with a 5xx status other than `INTERNAL_ERROR`, such as `503 GAMES_PAUSED | GAME_PAUSED | GAME_DISABLED | GAME_MAINTENANCE` — is logged by the filter at `info` (the four
operator switches) or `warn` (other refusals) WITHOUT the exception object (no stack), and the request completion line is `warn` instead of `error` (`res.locals.gpRefusal`, `requestLogLevel`); an unexpected 5xx stays an error with its exception. 132 refused
stakes while the S6 switch is off therefore write 132 info lines and no error line.

**Compliance reads and the audit feed (security#6, #7, #11).** The self-exclusion register shows the @handle and searches by it only with `users.pii.read` (see the route row). `GET /admin/compliance/kyc/{id}` computes `canDecide` from the caller's own
`kyc.review` as well (Support reads, `canDecide: false`, and the decision route answers 403 as before). `GET /admin/audit-logs` still never drops a row, and now also: for a reader without the matching right the free text of
`user.restriction.*` (needs `users.restrict`, `aml.read` or `rg.read`), `kyc.*` (`kyc.read` or `kyc.review`) and `user.rg.*` / `rg.*` / `compliance.rg*` (`rg.read`) rows — `reason` and the metadata keys `reason`, `note`, `notes`, `requestReason`,
`decisionReason`, `rejectionReason`, `comment`, `message`, `text`, `explanation`, `details`, `context`, `narrative`, `summary` — comes back empty; `marketing.dispatched` rows lose `delivered` and `batch` unless the reader holds `rg.read` AND `aml.read`
(regulatory minus maintenance would give the excluded count to Finance); and **the source IP of every row written by an admin is `null` unless the reader holds `system.config.manage`**. **Choice and owner decision:** the admin's NAME (`actorLabel`) stays
on ordinary action rows for every `audit.read` holder — an audit feed that cannot say who approved a withdrawal is not an audit feed, and the same names are on the four-eyes inbox — while the S5 rule (login / session / chain rows without name, IP and
session reference) is unchanged. Whether the Read-only auditor may see staff names on every row (and staff IPs) is listed as an owner decision; the IP half is applied.

**The game status reading (power#1 / power#5).** `GameConfigService` no longer reads "the 50 newest status events": per game it asks for the ONE event in force (the latest that has started, a maintenance window that is over skipped so the state
falls back to the one before it) and the NEXT window that has not started (`DISTINCT ON`, two queries for all titles, also for the lobby list `all()`), so a pause is never cut out of the reading however many windows are scheduled (the verifier's 55 events: stakes
were accepted while the console said Paused; `test/fx16-games-status.e2e-spec.ts` seeds 60 and gets `503 GAME_PAUSED`). A window may start at most 90 days ahead and a title may have at most 10 windows waiting to start (`GAME_STATUS_MAX_AHEAD_DAYS`,
`GAME_STATUS_MAX_OPEN_WINDOWS`), checked when the request is made and again inside the approving transaction (`409 TOO_MANY_WINDOWS`, the claim rolled back, the request stays pending). The 2 s cache has a generation counter like `FeatureFlagsService` and
`GeoService`: a read that began before `invalidate()` no longer puts its older rows back after the approval committed.

**Database (power#2 / power#4) — migration `20261203190000_game_four_eyes_flag_audit`.** (1) `game_status_events` and `game_config_activations`: a deferred constraint trigger requires, at COMMIT, an `admin_approvals` row with `status = 'approved'` of the right
action / target type / game, `decided_by_admin_id` = the row's `approved_by_admin_id`, `decided_by <> requested_by` (and the requester recorded on the row is the requester of the approval), written IN THE SAME TRANSACTION (xmin); for an
activation the version it activates must exist, belong to this game, carry this version number and have that very approval. A stray `INSERT` with a forged audit row and an invented approval id is refused at commit (`23514`, "without an approved four-eyes request");
the normal approval path (claim, audit row, event, one transaction) is accepted unchanged. No foreign keys were added on purpose: the trigger checks both references, the referenced tables are append-only, and a foreign key would need relations on
`admin_approvals` in `schema.prisma` for no extra guarantee. (2) `feature_flags`: a deferred constraint trigger on INSERT / UPDATE / DELETE requires an audit row in the same transaction by an existing ADMIN for this key and THIS value — `system.flag.changed`
(`metadata.to`) or `pool.circuit_breaker.applied` (`metadata.action` pause / resume); an INSERT of an ENABLED flag (what the seed writes) and of the informational `real_money.enabled` is exempt, since a missing row reads as the default. The probe `UPDATE feature_flags SET
enabled = enabled` now fails. Tests that must write a flag directly use `tamperFlags(prisma, …)` (`test/helpers.ts`: the trigger is disabled and re-enabled inside ONE transaction), and `test/global-setup.ts` does the same for its one repair. Tamper-evident, not tamper-proof, as for every guard here.

**Decided deferral: Content-Security-Policy (security#9).** The web app still sends no CSP. It is NOT built in this round (it needs script nonces from a middleware pass and a full-site check); the design is recorded in `docs/DEPLOY.md` under
"Hardening backlog".

**Open owner decisions of this round (listed, not decided):** an M6 reviewer override · a second admin for banners, incidents and for retiring live essential content · whether Support holds `kyc.read` (the queue and the case detail, provider reference included, are
readable by Support today; `canDecide` is now honest about it) · the embargo floor (a hard code floor for embargoed jurisdictions) · reason-only suspend / review / escalate for Marketing · person-only vs person+role four-eyes per module (games, system, payouts) ·
Twenty-One double / split vs `maxBet` (see GAMES.md §7.1: the configured limits bound the OPENING stake) · whether the Read-only auditor may see staff names and IPs in the audit feed (IPs hidden, names kept) · a Content-Security-Policy as a decided deferral.

## Wave-3 verification hardening, pass 4 follow-ups (fx18)

The runner's API items of the fourth verification pass (`docs/reports-p1-interfaces-web-admin-verify4.json`, `runner#N`). fx16 had already done the parts of #0, #1, #2, #8, #9 that sat inside its own changes; this round finished the rest and re-proved the whole.

**The audit feed: nothing of a staff row names a person (runner#0).** The rule "everybody sees THAT a sign-in happened, only Compliance and Super Admin see who" (the S5 rule, holders of `system.config.manage`) was met for the label, the IP and the session reference, but the
actor id was still returned (fx16 nulled it) and other fields could be joined back. For the rows `admin.login*`, `admin.session*` and `audit.chain*` and a reader WITHOUT `system.config.manage`, `GET /admin/audit-logs` now returns: `actorId`, `actorLabel`, `ip` and
`requestId` = `null`; `targetId` = `null` when the target is a session (the idle-timeout and reuse rows carry the session reference there); `metadata` reduced to an ALLOW-list (`attempts`, `ok`, `checked`, `headHash`, `firstBrokenSeq`, `problem`) — `adminId`, `email`, `emailHash`,
`sessionRef`, `lastSeenAt`, `userAgent`, the new `nonce` and any key added later are dropped (the first version was a deny-list and missed `adminId` of the idle-timeout row). `reason`, `outcome`, `action`, `createdAt` and the hashes stay: they say THAT it happened. Three more ways back were closed:
(1) **the filters**: for such a reader `?actorId=` and `?targetId=` never match a staff row (`NOT action startsWith admin.login | admin.session | audit.chain` is added to the query, so `total` follows), else `?actorId=<id>&action=admin.login` answered "did this admin sign in" — the ordinary trail of
an admin (`?actorId=` alone) is still reachable; (2) **the row hash**: it covers the actor, the label and the time, so a reader who knew the admin names (they are on the ordinary rows) could recompute the hash of a failed-sign-in row per candidate and see which matched. Every staff row now
carries a random `metadata.nonce` (`AuditService.record` adds it for these action prefixes), hashed with the row and never shown to a reader without the right, so the test is impossible for him (a reader WITH the right sees the nonce and can recompute: the e2e does). **Honest limit:** rows written
BEFORE this change have no nonce and stay guessable by recomputation; the hash chain itself (`prevHash`) keeps linking the rows; (3) **who ran the chain check**: `GET /admin/audit-logs/verify` and the S5 `kpis.auditChain` returned `by` = the name of the admin who ran the last check — the actor label of an `audit.chain.verified` row. A
reader without `system.config.manage` now gets `by: "an administrator"` (his own run keeps his name; `nobody` stays). **Owner decision, listed:** whether the Read-only auditor (audit.read + system.read, no system.config.manage) should keep seeing who and where on the staff rows — it loses them now, the stricter reading; the names of
ordinary action rows stay (accountability). Code: `audit/staff-actions.ts`, `redactAuditRow`, `redactChainCheck`. Tests: `audit-redaction.spec.ts` (unit, per role), `test/fx18-followups.e2e-spec.ts` (per role over HTTP: no distinct actor id, no join to a name, the filter oracle, the hash test).

**Admin sign-in replay (runner#1).** Done by fx16 (`verifyRow` returns `replay`, the sign-in gives the attempt it reserved back — exact for up to five simultaneous requests of one admin, documented above). Verified here with the exact scenario: accept a code, replay it six times — `401` each time, `failed_login_attempts` stays 0, no lock,
and a fresh code still signs in; five WRONG codes still lock (`401 ×5`, then `403`) (`fx18-followups.e2e-spec.ts`, plus fx16's 18 tests).

**The announcement and CMS scans (runner#2, #3, #11).** All three are word lists and stay ADVISORY (the reviewer's checklist is the control; there is still NO reviewer override — owner decision). What changed, in `packages/shared/src/schemas/marketing-copy.ts` and `marketing.ts`:
- *Safer-gambling and regulatory sentences publish (runner#2).* `OFFER_RE` and the essential scan no longer read the VERB "offer" after a plain negation as an offer ("We do not offer a VPN workaround"; "Do not miss our offer" is still one). "Winning is never guaranteed" / "Wins are not guaranteed" / "Winning cannot be guaranteed"
  (the negation AFTER the word) is the disclosure like "There is no guarantee of winning". "You cannot play until it ends" (self-exclusion) is not the "play until it ends" push. The essential service-topic list gained responsible gaming / play, deposit / loss / session / time / spend limits, `unavailable`, `not available`, offline,
  interruption, disruption, VPN / geo-restriction / restricted country / jurisdiction, so "The games catalogue will be unavailable" and "We do not offer a VPN workaround" name a topic. Unchanged and re-tested: every inducement sample stays blocked for all four announcement types (76 in `fx18-scanner.test.ts`) and a sentence glued to a promise
  ("We do not offer a VPN workaround, but you can use a VPN") is blocked.
- *Scarcity and pressure with a service word (runner#11).* A service topic used to switch the whole `fake_urgency` and `time_pressure` rules off for an announcement, so "Few places left - maintenance", "Last chance, limited time - maintenance" and "Act now - security upgrade" had 0 findings. The allowance now covers only ordinary
  service wording: every alternative of `fake_urgency` (hurry, last chance, act now, don't miss out, few places / only N left, limited spots, almost gone, selling fast, before it's gone, running out …) and "limited offer" / "limited time" block even next to a service word. **Exception:** "limited availability" (how a maintenance
  notice talks about withdrawals) and "limited time" inside a plain maintenance window that NAMES A TIME (a maintenance / downtime / outage / upgrade word plus a clock time, UTC / GMT, a date, a day, tonight or tomorrow: "Limited time maintenance window 02:00-04:00 UTC"). "Ends soon", "today only" and "guaranteed delivery of your statement"
  stay ordinary service wording. The earlier pins "Act now to review your limits", "Hurry up and check your inbox" and "Limited time maintenance window" (no time) are blocked now, by design.
- *A CMS page describes, never invites (runner#3).* Two additions, both blocking and re-run at approval. (1) The prohibited-wording rule **`funds_call`**, for EVERY kind: an add-funds CALL — top up / reload / refill / deposit / add funds / fund your account with an immediacy word, a purpose or a reward next to it ("Top up now", "Deposit now for double
  credits", "Reload and keep playing", "Top up to keep playing"); the verb alone ("How to deposit USDT", "Deposits are credited after 3 confirmations", "Set a deposit limit", "Reload the page") and a negated one ("You do not need to deposit to play") pass. Promotions run on DEMO credits and never touch the USDT ledger, so no kind has a reason to push a deposit.
  (2) For a `cms_page` the new check **`public_page_wording`** (findings carry `check: 'public_page_wording'`; title and body of each language): the INVITING forms only — an imperative at the start of a clause with its target ("Play now", "Keep playing!", "Join the next draw before it closes", "Enter round 1250 now", "Claim your seat in the next round",
  "Return to the tables today", "Claim your welcome bonus"), "we miss you", "welcome back", "your seat is waiting", "come back and claim …". A page may still DESCRIBE a bonus, a limit, a draw or a round ("The welcome bonus is a locked balance of DEMO credits…", "you may return to the games after the cooling-off period", "enter the round number to verify a result").
  **Correction of the finding's evidence:** the runner's comparison ("the same copy blocks in a banner, promotion, notification or referral campaign") counted the structural findings of a minimal probe (missing 18+ badge, terms link, key terms); on a complete banner "Play now" and "Top up now" passed the copy scan too. The add-funds calls now block everywhere; "Play now" as a CALL-TO-ACTION label of a promotional kind is
  allowed by design (those kinds are consent-gated, carry the 18+ badge and terms, and never reach self-excluded players) and is NOT blocked there. English wording only — a Portuguese body is not scanned (the reviewer reads it). Tests: `packages/shared/test/fx18-scanner.test.ts` (217 cases: 17 publishable × 4 types, 9 glued, 76 inducement × 4 types, 16 blocked + 9 passing pressure phrases, 31 CMS invitations, 27 CMS descriptions, the funds call in every kind),
  `test/fx18-followups.e2e-spec.ts` (create → submit → approve through the real routes).

**Marketing review and a disabled author (runner#7).** `POST /admin/marketing/items/{id}/review` with `decision: approve` now refuses a version whose AUTHOR is no longer an active admin: `409 CONFLICT`, `details.reason: 'AUTHOR_DISABLED'`, `authorState: 'disabled'` — before the fresh authenticator code is spent (the refusal leaves the code usable), and again inside the decision
transaction. `request_changes` stays open, so the stale version can be cleaned up and an active admin can write a new one (`assertAuthorStillActive` in `admin/four-eyes-support.ts`, the same shape as `assertRequesterStillValid`; the author's permission is not re-checked: he is the author of that version, not a requester of a permission-bound action).

**Public community feeds and the rate limit (runner#6).** `GET /community/winners`, `/community/winners/summary` and `/community/leaderboard` are limited per client and per ROUTE; the default was 60 a minute, which about 25 pages of ordinary browsing used up (the home strips and the Winners Hall each ask; the whole-site crawl got 128 `429`), and a household behind one address shares it.
The default is now **240 a minute** (`COMMUNITY_THROTTLE_DEFAULT`, still overridable with `COMMUNITY_THROTTLE_LIMIT`). The alternative — a `Cache-Control: max-age` — was rejected: an opt-out from the boards must take effect on the NEXT request, so the responses stay `public, no-cache` + ETag. The feeds are read-only, answered from the 20 s server cache and carry no personal data.
No write route is touched (`PUT /community/preferences` keeps the global limit). The e2e proves 240 reads answer and the 241st is `429 RATE_LIMITED`.

**Already in the tree (checked, not redone):** request-log query allow-list (runner#8, fx16 security#8: `?foo=BARVALUE88` is logged as `[redacted]`), the generation counter of `GameConfigService` (runner#9, fx16 power#5), the Content-Security-Policy as a decided deferral with its design in `docs/DEPLOY.md` (runner#4, fx16 security#9). runner#13 is a typo in the task brief
(`/admin/games/fair` does not exist; the G7 route is `/admin/games/pf-logs`): nothing in the code to fix.

**Open owner decisions of this round (listed, not decided):** a reviewer override for a blocked announcement sentence (none: rewrite it) · whether the Read-only auditor may see who and where on the staff sign-in rows (it does not now) · a second admin for retiring a LIVE essential notice or a legal page (one admin, reason only, the web dialog asks for an acknowledgement) ·
whether "Play now" as the call-to-action of a banner / promotion / notification should be blocked too (only the add-funds calls are).

## Wave-4 verification hardening (fx19)

The API / database / shared items of the fifth verification report (`docs/reports-p1-interfaces-verify-all.json`, `security#N`, `games#N`, `power#N`, `runner#N`, `web#N`). Migration `20261204090000_db_guards_wave4` (ADDITIVE: new triggers, two replaced trigger-function bodies; no column,
row or applied migration is touched). Tests: `test/fx19-admin-users`, `fx19-admin-api`, `fx19-db-guards`, `fx19-games-api`, `fx19-signin-replay` (`.e2e-spec.ts`), `packages/shared/test/fx19-public-text.test.ts`, `fx19-games.test.ts`, units `admin/user-visibility.spec.ts`, `admin-growth/marketing-served.spec.ts`.
Every text rule below is a SHAPE / WORD-LIST check: advisory, never a certificate.

**What is and is not enforced in the database (power#0).** The guards of the migrations `20261203140000` … `20261204090000` (append-only tables, four-eyes and audit rows required at COMMIT, `feature_flags`, `geo_rules`, game history) **guard against ordinary writes**: the API, a script or a stray
`psql` `UPDATE` / `DELETE` / `TRUNCATE` fails loudly. They are NOT a defence against the table OWNER: the application role owns the tables and can `ALTER TABLE … DISABLE TRIGGER` or `SET session_replication_role = replica`, and nothing in the database stops it (the verifier did exactly that). The older migration headers say
"the hash chain exposes a bypass"; that is wrong — the chain recomputes audit rows only — and the headers are history (an applied migration is never edited). What exposes a row written without its approval or audit row is the **reconciliation** the audit-chain check now runs (below). The real fix is a separate migrator role that owns the tables (owner decision, not built); until then
"four-eyes, DB-enforced" means "enforced against ordinary writes and reconciled", nothing stronger.

**Reconciliation in the audit-chain check (power#0).** `AuditChainCheckService.reconcile()` runs inside every full chain check (`POST /admin/system/security/audit-chain/verify`, `GET /admin/audit-logs/verify` for a holder of `system.read`) and the result is stored in the `audit.chain.verified` row and returned as `reconciliation: { ok, gameStatusEvents, gameConfigActivations, featureFlags, geoRules }`,
each `{ rows, unmatched, sample[] }` (the sample holds at most five labels such as `pool-dice #12`, a game and a version, a flag key or a country code — never free text). It is READ-ONLY and reports, never repairs. It checks: every `game_status_events` row has its approved four-eyes request (right action, this game, decided by the admin the row names, not by its requester) AND the `games.status.applied` audit row of
that approval; every `game_config_activations` row the same for `games.config.*`; every `feature_flags` row agrees with the latest `system.flag.changed` / `pool.circuit_breaker.applied` audit row of its key (a flag that is ON and has no audit row is the default); every `geo_rules` row agrees with the latest `compliance.geo_rule.applied|seeded` row of its country. It does **not** change `ok` (that is the hash chain itself) —
read both. `redactChainCheck` keeps it for `system.config.manage` readers only.

**Four-eyes proof is best-effort and recent (power#4).** `gp_require_game_status_four_eyes` / `gp_require_game_config_four_eyes` prove "decided in THIS transaction" with the approval row's `xmin`; touching a decided row (the approval guard allows `updated_at` and new payload keys) re-stamps `xmin`, so an approval of an EARLIER transaction could be re-used by a later one that touched it first. Both functions
now ALSO require `decided_at >= transaction_timestamp() - 15 minutes` (wide for clock skew, narrow enough that a request approved yesterday cannot be re-used today). **Honest limit:** this is a best-effort bound, not a proof; a tight fix needs a decision-xid column or a guard that refuses touching a decided row (design change, open). The approval and version unique indexes still stop a second use of one approval.

**`feature_flags` and `geo_rules` (power#1, power#2).** `feature_flags` gets the missing TRUNCATE guard (`gp.allow_truncate` opt-in, as for every sibling table; a missing flag row reads as ENABLED, so a TRUNCATE would have re-enabled everything a breaker had switched off). `geo_rules` (ADM-C5 restricted countries) had NO guard: INSERT / UPDATE now need, at COMMIT, an audit row of this transaction by an existing admin for this country whose
`metadata.after` names the value written (`restricted` for `blocked`, `permitted` for `allowed`) — `compliance.geo_rule.applied` (the approving admin, existing path) or `compliance.geo_rule.seeded` (the DEMO seed, with the seeded Super Admin as actor); DELETE and TRUNCATE are refused (a rule is lifted by an approved "permit" change, which writes `allowed`). Tests that write a rule use `tamperGeoRules` (`test/helpers.ts`).
A database seeded before this migration is not re-checked; the web e2e that deletes `geo_rules` with psql must use the trigger-off transaction (handed to the web e2e owner).

**Maintenance windows in the past (power#5).** `POST /admin/games/status/{slug}/requests` refuses a window that is already over at REQUEST time: `409 WINDOW_PAST` (`details.reason: 'WINDOW_PAST'`), before any code is spent and without taking the title's single open-request slot; the approval-time check stays for an old stored request.

**Operator text is re-checked at approval and when it is served (security#2).** `activateStatus` (a G3 game status request), the S5 maintenance executor and the public status reader re-run the public-text guard: an approval of a stored request whose text now fails answers `409 BLOCKING_FINDINGS` (the request stays pending, nothing is published); `GET /public/status` and the game status events **withhold** a maintenance text, a notice, an incident or a component note that fails
(`PublicTextWithholder`: the state itself stays true — a withheld note never hides that a title is paused). **Served marketing content (security#3):** a banner's `keyTermsLine`, every `keyTerms` value of a promotion and every CMS page text is checked on read like the copy; `ctaHref` / `termsHref` are re-validated as same-site paths and served as `null` when they are not (`javascript:`, `//host`, `https://…`).
**Variants of the lures (security#4, #8).** The public-text guard (`@gp/shared` `publicTextProblem`) now folds look-alike letters (Cyrillic / Greek: `Verify yоur wallet`) and leetspeak (`V3rify your wallet`) before it looks, allows punctuation and up to four filler words between the verb and "your" (`Verify: your wallet`, `Please verify the wallet you use`), knows the secrets under other names ("the 12 words of your wallet", `24-word backup`,
`passphrase`, `secret key`, "send us your keys"), the sign-in lures ("Sign in again to keep your balance safe") and the same requests in Polish, German, Spanish, Portuguese, French and Russian; it also catches local phone shapes (`07700 900123`, `555-123-4567`), an IBAN, a percent-encoded host, "globalpool com slash login", a `.c0m` host, a scheme split by a tab or a line feed, an unclosed or spaced tag, an
entity without its semicolon, and a host before a file extension (`evil.example.pdf`, `update.zip`). Legitimate sentences stop failing (security#8): "We will never ask for your seed phrase", "Never share your password or recovery phrase with anyone", "You can update your password in Account > Security", "Sign in again if you see an error", "Update: withdrawals are back to normal", a file name such as `statement.xlsx`.
A clause is a DENIAL only when EVERY request verb in it is negated, so "We never ask for your password. Send us your password." stays blocked. Tabled in `packages/shared/test/fx19-public-text.test.ts` (45 refused, 44 allowed, the mixed cases and every earlier issue code). **Essential-notice and public-page scans (security#7):** the inviting forms the verifier found after maintenance ("Maintenance ended. Feeling lucky?", "Maintenance complete - log in and have a go",
"Maintenance finished. Hop back in!", "Try your luck again", "Come on back and have a go") are now found; plain service sentences are not. Honest limit, unchanged: a filter cannot prove text is free of a lure — the reviewer reads the text, and a reviewer override stays an owner decision.

**Admin user list and detail (security#0, #1, #5).** `users.read` opens the list to Finance, Support and the Read-only auditor, but AML data and the free text about a person's restrictions keep the narrower rights, in ONE helper (`admin/user-visibility.ts`) used by the list, the detail and the audit feed: AML alerts of a person (`amlOpenAlerts`, `amlRiskLevel` on the list, `amlAlerts` on the detail) need `aml.read` and are **`null` without it**
(never `0` / `[]`: "none" and "not yours to see" are different facts); `restrictions[].reason` and `liftReason` need one of `users.restrict`, `aml.read`, `rg.read` (otherwise `null`). **Search:** `GET /admin/users?q=` matches the handle (contains), the GP- id (equals) and, only for a holder of `users.pii.read` and only for a term that looks like an address (contains `@`, does not start with it), the e-mail by EXACT
lower-case equality; there is no substring match of an e-mail any more (it rebuilt an address one query at a time). Every search that was allowed to match an address writes one `user.pii.search` audit row (`metadata { field: 'email', hits }`, never the searched text). The route is throttled (`3 × ADMIN_LOGIN_THROTTLE_LIMIT` per minute per client). **The audit feed (`GET /admin/audit-logs`):** the `reason` and the free-text metadata keys of ANY
row whose target is a person (`targetType 'user'`, `user.pii.revealed`, the `approval.*` rows of a restriction …) are empty for a reader who holds neither `users.pii.read` nor the right of the row's own family (`RESTRICTION_TEXT_PERMISSIONS` for restrictions and four-eyes rows); the row itself (THAT it happened, who, when) stays. Owner decisions listed below: Support and the Read-only auditor still see the restriction REASONS (the stated permission list is followed literally).

**Alert acknowledgement (security#9).** `POST /admin/alerts/{key}/ack` needs a WRITE permission of the alert's own module, any one of: `aml.open` → `aml.note` / `aml.screen` / `aml.resolve`; `kyc.pending` → `kyc.review`; `vrf.pending` → `rounds.schedule` / `system.config.manage`; withdrawal, deposit and ledger alerts → `withdrawals.approve` / `withdrawals.reject`; any other key (services, queues, workers, kill switches) → `system.config.manage`. Without one:
`403`, `details { reason: 'ACK_NOT_ALLOWED', anyOfPermissions: […] }`. `GET /admin/alerts` adds `canAcknowledge` per item. No new permission was added; the Read-only auditor and Marketing hold none of them (they used to acknowledge a high AML alert for everybody).

**Envelopes, cache policy and the API docs (security#11, web#9, runner#11).**
- **Request id on every envelope.** The `400` / `413` / `415` answers of a body the parser rejected (invalid JSON, a gzip bomb, a wrong content type) carry `error.requestId` in the body AND `X-Request-Id` (a middleware that answers before the logger now creates it too), and never echo the body bytes: an invalid JSON body answers the generic `Malformed JSON body` (the parser message quoted a slice of the body: the verifier's red state).
- **`Cache-Control` policy** (`common/cache-control.ts`; first written by fx19, REPLACED by the fx24 policy below: see "Cache-Control table (public routes)"): every `/admin` response, answered or refused, and every `PlayerAuth` route: `private, no-store`; the public JSON routes that sent no header: `no-cache` or `no-store` per the table (a cache may keep a `no-cache` body
  but must revalidate before use); the community boards and the viewer-aware reads keep their own `public, no-cache` / `private, no-cache` + ETag. (fx19 listed `/compliance/geo` as `no-cache`: it depends on the caller's country, so it is `no-store` + `Vary` since fx24.)
- **`SWAGGER_ENABLED`** (env, optional boolean): the Swagger UI (`/docs`) and `/docs-json` list every operation, admin ones included. Default: **on outside production, off in production**; an explicit value wins. The hosted DEMO runs `NODE_ENV=development`, so it keeps the docs unless `SWAGGER_ENABLED=false` is set there (owner decision, see DEPLOY.md).

**Admin sign-in replay (runner#3, power#7).** The fx16 design (reserve an attempt, give it back on a replay) was exact only up to five simultaneous requests: the sixth and later replays of an accepted code met the temporary lock and answered `403` although the counter ended at 0, and a mixed burst could leave the lock on with the counter refunded below five. `AdminAuthService.login` now recognises the replay BEFORE it reserves an
attempt: the password is verified once, and a valid code of an ALREADY accepted step (`TotpService.isAcceptedReplay`, read-only, no lock) answers `401 invalid_code` with no reservation, no refund and no lock — however many arrive at once (`admin.login.failed`, `reason: replayed_totp`). A wrong password or a wrong code still counts and the 5th failure still locks for 15 minutes; `verifyRow` stays the authority when
the first use and its repeats really are simultaneous. Test: `test/fx19-signin-replay.e2e-spec.ts` (12 and 20 parallel replays: all 401, counter unchanged, no `admin.login.locked` row; wrong codes mixed in still lock).

**Games (games#0 – #4).** High Card at the 200-card limit refuses SKIPS only and keeps calls and the cash-out open; its public round state adds `cardsDrawn`, `maxCards`, `skipAllowed` (`docs/GAMES.md` §3). Orbit Rush `GET /games/orbit-rush/bets` classifies by NET (`result` / `outcome` filters, `summary.outcomes`, a view `result` field: `open | win | bet_back | lose`; §4). A Twenty-One double / split / accepted
insurance re-checks self-exclusion, `gaming_blocked`, the request location and the declared country, then the loss limit, inside the action's transaction (§6; `GeoService.assertPermitted(req, declared, db)` takes the transaction client). `GET /games` and `/games/{slug}` add `edge { … }` and the published `edgeLabel` is the exact range ("1.00–1.72% house edge"); `houseEdgePercent` / `rtpPercent` stay the nominal figures (§3).
Game history is guarded in the database (migration above; §8): `game_results`, `crash_rounds`, `crash_bets`, `crash_chains` accept only the engine's own transitions. A backlog item, not built: a dedicated games seed encryption key with a key id (§2).

**DEMO helper routes on the hosted preview (runner#9) — decision, no code.** `POST /dev/pool/rounds/{number}/close|draw|settle` (DEMO only) lets ANY signed-in DEMO player close, draw and settle the shared DEMO round early for everybody. It takes no outcome input (the winners come from the mock-VRF word), only works for DEMO rounds and writes an audit row (`dev.round.*`), so it is not an admin power and is not a way to choose a winner;
it is a griefing surface of the open preview, where anyone can sign in with any e-mail. The hosted DEMO accepts it by default (the demo needs a round that can finish). **Owner decision:** keep (documented), restrict to a QA flag, or restrict to admins on the hosted preview. The routes answer `404` unless DEMO endpoints are enabled (`DEMO_MODE=true`, `REAL_MONEY_ENABLED=false`, `NODE_ENV` not `production`), so a production or real-money deployment never serves them.

**Chain console wording (power#8).** Approving a blockchain retry request runs `WithdrawalBroadcasterService.broadcast(id)` / `trackOne(id)` INLINE in the approver's own request: the API process signs and sends the transfer there; nothing is queued for a later job. The amount and destination are read from the stored withdrawal and cannot be supplied, and it needs two admins of different roles and a fresh code. The route table and the console copy said "hands it back to the broadcaster"; they now say
what happens (the web strings are listed as a handoff).

**Open owner decisions of this round (listed, not decided; the stricter reading is in force):** DEMO helper routes on the hosted preview (above) · whether Support and the Read-only auditor may see restriction reasons (they do: the permission list is followed literally) and the exclusion state · a reviewer override of the M6 public-text guard (none) · whether Support may find a player by e-mail (no: `users.pii.read` only) ·
a separate migrator database role (so the application role cannot own, disable or replica-bypass the guards) · High Card "bet back at the card limit" (calls stay open) · Swagger on the hosted preview · Twenty-One double / split vs `maxBet` · whether the S6 maintenance mode should enforce server-side pauses (it informs; a per-title pause or maintenance window is enforced on new bets).

## Wave-4 re-verification, fix round 2 (fx24)

Source: `docs/reports-p1-interfaces-verify-all-reverify.json`, `runner.findings` #1, #2, #3, #4, #12 (fixed) and #9, #10, #15 (documented; owner decisions at the end). Each claim was reproduced first; the red state is in the test next to the fix.

### Cancelled round: stakes refunded, platform fee kept (runner#1)

The ledger rule did not change and is not changed here: a CANCELLED round (threshold not met, VRF timeout) posts `round_refund` for every entry STAKE (Owed), and the 0.05 USDT platform fee per entry is KEPT (it is in `fee_ledger` and never entered the pool). The referral commission is a share of the platform fee of SETTLED rounds, so a cancelled round earns none. Only words were wrong: three strings and one comment promised the player a fee back.

- `GET /referrals/invited` (a cancelled round's row): `No commission — the round was cancelled: stakes were refunded and its platform fees (<amount>) were kept` (`CANCELLED_ROUND_NO_COMMISSION_NOTE` in `modules/referrals/referrals-common.ts`).
- `GET /referrals/stats` (`notes`, kind `cancelled`): `Round #<n> was cancelled — stakes refunded, platform fee kept, so no commission` (`cancelledRoundStatsNote`).
- The accrual comment, `docs/REFERRALS.md`, `docs/CONTRACTS.md` and the `RoundStatus.CANCELLED` comment in `@gp/shared` say the same. The web strings that show these notes are the web agents' (the API text is what the player sees in the referral tables).
- Pinned by `src/common/fx24-fee-wording.spec.ts` (exact strings, plus a scan of `apps/api/{src,test,prisma,scripts}`, `packages/shared/{src,test}` and `docs/*.md` for any sentence that promises a fee back on a cancelled round, with a positive and a negative control so the scan itself cannot go blind) and by `test/referrals.e2e-spec.ts` (a real cancelled round: `fees: '0.15'`, both notes, and the old stats phrase is absent from `/referrals/stats`).

### Cache-Control table (public routes)

EVERY response has an explicit `Cache-Control` (`common/cache-control.ts`, one global interceptor, one exception filter, one `/admin` middleware). There is no `max-age` anywhere: nothing may be reused without asking the server.

- **Player routes** (behind `PlayerAuth` / `PlayerPolicy`, read from the route metadata, so a new route gets it without a second list): `private, no-store`, as a FLOOR. A header of its own that already says both `private` and `no-store` stays; a weaker one (`no-store` alone, `no-cache`, `public …`) is replaced. The verifier found one of 73 player GET routes that differed: `GET /history/transactions/export` said `no-store` alone (its own `@Header` is gone; the CSV is `private, no-store` and still `text/csv` + `attachment`).
- **Admin routes** (`/admin/**`): `private, no-store`, answered or refused (middleware).
- **Public routes**: the table below. A public route that is NOT in the table gets `no-store`: a new public route is never cached by accident, and listing it is a conscious, reviewed step. A route that sets its own header on a public route (the community boards `public, no-cache` + ETag, the viewer-aware reads `private, no-cache` + `Vary: Authorization, Cookie`) keeps it.
- **Errors**: an error envelope (4xx / 5xx, including a 404 of an unknown path, a 401 of a refused player route and the 400 / 404 of a `no-cache` route) is `no-store`; a header that already forbids storage (`private, no-store`) stays. Only a success of a `no-cache` route is revalidated.
- **`Vary`**: a route whose answer depends on the caller's country adds the configured CDN country header (`GEO_COUNTRY_HEADER`, default `cf-ipcountry`) to `Vary`; the CORS `Vary: Origin` is kept. `no-cache` means "keep the body, revalidate before every use" (the ETag answers `304`); `no-store` means nothing may keep a copy.

| Route | Cache-Control | Vary | Why |
| --- | --- | --- | --- |
| `/public/status` | `no-cache` | – | service status page data; changes with incidents, so every use is revalidated |
| `/public/restricted-countries` | `no-cache` | – | the list changes with a legal decision; revalidated on every use |
| `/games` | `no-cache` | – | the catalogue (status per title changes with an approved pause); revalidated on every use |
| `/games/:slug` | `no-cache` | – | one title of the catalogue; revalidated on every use |
| `/vip/programme` | `no-cache` | – | published programme terms; revalidated on every use |
| `/referrals/code/:code` | `no-cache` | – | does a code exist: a code can be disabled at any time; revalidated on every use |
| `/config` | `no-cache` | – | public platform configuration; revalidated on every use |
| `/config/chains` | `no-cache` | – | chain list and enabled flags (a chain is switched on by an approved change); revalidated on every use (ETag, `304`) |
| `/auth/config` | `no-cache` | – | sign-in configuration; revalidated on every use |
| `/marketing/pages` | `no-cache` | – | the approved CMS page in force (legal text versions go live at an exact time); revalidated on every use |
| `/compliance/geo` | `no-store` | `Vary: GEO_COUNTRY_HEADER` | the geo decision for THIS request: another country gets another body (fx19 had `no-cache`) |
| `/compliance/region` | `no-store` | `Vary: GEO_COUNTRY_HEADER` | is the platform available from THIS location: another country gets another body |
| `/health` | `no-store` | – | liveness / readiness: a stored "ok" is a lie |
| `/marketing/announcements` | `no-store` | – | service and regulatory notices in force now: a withdrawn or newly started notice must show on the next request |
| `/games/orbit-rush/rounds` | `no-store` | – | a new crashed round every few seconds |
| `/games/orbit-rush/rounds/:number` | `no-store` | – | a round that is not crashed yet answers 404 and must not be remembered as such |
| `/games/orbit-rush/rounds/:number/verify` | `no-store` | – | same as the round itself: the seed is revealed only when the round has crashed |
| `/games/orbit-rush/stats` | `no-store` | – | aggregates over the last 24 h / 7 d / 30 d, moved by every round |
| `/pool/quote` | `no-store` | – | the price and the platform fee of an entry: must be exact when a player decides |
| `/pool/rounds/:number/chain` | `no-store` | – | on-chain state of the round (VRF request, fulfilment): changes within seconds around the draw |
| `/pool/rounds/:number/manifest` | `no-store` | – | published after the draw; 404 before it must not be remembered |
| `/pool/rounds/:number/payouts` | `no-store` | – | published after settlement; 404 before it must not be remembered |

Tests: `src/common/cache-control.spec.ts` (the interceptor as a unit: floor, table, default, own header, Vary), `src/common/http-exception.filter.spec.ts` (errors), `test/fx24-cache-control.e2e-spec.ts` (walks EVERY controller route of the booted app from the Nest metadata: all player GET routes answer exactly `private, no-store`, all public GET routes the table value or a revalidating header of their own, all admin routes `private, no-store`; every key of the table is a real route; this table is checked row by row against the code). `test/fx19-admin-api.e2e-spec.ts` was updated (not loosened): `/compliance/geo` now expects `no-store`, `/health` now expects `no-store` (it had `undefined`). The web must not rely on caching `/compliance/geo` or `/compliance/region`.

### Test infrastructure (runner#2, #3, #4)

- **Crash loop in e2e (runner#2).** `games-crash-history.e2e-spec.ts` was order- and environment-dependent for two reasons: its stats window (`since`) came from the real clock while the server uses the pinned `GameClock`, and `CRASH_LOOP_ENABLED` / `JOBS_ENABLED` leaked in from the shell, so a live crash loop could run next to the pinned-clock specs. `test/setup-env.ts` now ASSIGNS `CRASH_LOOP_ENABLED=false` (no spec depends on the loop: every crash spec calls `CrashEngineService.tick(at)` with a pinned clock), and the spec computes `since` from the pinned clock and brackets the round count it asserts (before and after the request).
- **TOTP margin (runner#3).** The server accepts a code of the current step ±1 (30 s tolerance) and each step once. A code made with offset −1 is valid only until the END of the current step, and the old helper guard left 1 s, which an argon2 verify plus the DB round trips of an admin sign-in can eat (the `closeout-pass2-api-b` role-change test, `-1` then `0`). `totp()` in `test/helpers.ts` now waits for the next step when under 5 s of the step remain for a negative offset (the old 1 s guard stays for offsets ≥ 0); the pure rule is `test/totp-window.ts` and is checked against the server's own rule (otplib `verify`, `epochTolerance: 30`) in `src/modules/security/fx24-totp-window.spec.ts`. The `closeout-pass2-api-b` sign-in now uses the current step (login) and the NEXT step (the confirming code, `totp(secret, 1)`), which the server accepts at once and which has 60 s of grace. No test may ask for a code two steps back (it is never valid): a unit test scans `test/*.ts`.
- **File order of the e2e run (runner#4).** Vitest's default sequencer orders files from a results cache under `node_modules/.vite` (unknown files first, failed files first, slowest first), so the order of two runs on the same checkout differed after any failure. `vitest.e2e.config.mts` now sets `sequence.sequencer` to `E2ePathSequencer` (`test/e2e-sequencer.mts`): files run in code-unit order of their path relative to the API root, ignoring the cache. `vitest.config.mts` (the unit config) is untouched. Pinned by `src/common/fx24-e2e-sequencer.spec.ts` (a shuffled input with a poisoned cache sorts identically; the stock sequencer does not).

### Open owner decisions (listed, not decided; the stricter reading is in force)

- **Which admin roles may read AML / risk data and restriction reasons (runner#9).** The orchestrator's stated contract was that Read-only and Support see neither. The shipped matrix is the documented one (`ROLE_PERMISSIONS` in `@gp/shared`, gates in `modules/admin/user-visibility.ts`): AML alerts and the risk level of a person need `aml.read` (Super Admin, Compliance, **Read-only auditor**); the restriction reason text needs one of `users.restrict`, `aml.read`, `rg.read` (Super Admin, Compliance, **Support** via `rg.read`, **Read-only auditor**); Finance and Marketing see neither. Not a code defect (the permission list is followed literally); if the contract wins, `aml.read` leaves the Read-only auditor and the restriction text leaves Support and Read-only: the matrix, `user-visibility.ts`, the two open-decision lines of this document and the tests change together. Nothing was changed here.
- **The stake of an OPEN game round can be updated by the database role (runner#15).** Stray SQL as the application role was refused in 29 of 30 statements; the one allowed is an UPDATE of `game_results.stake` while the round is `active`, which `game_results_guard` allows on purpose because the engine needs it: a Twenty-One double, split or accepted insurance adds stake to the open round (`StatefulGamesService`, the same transaction debits the credits and re-checks the player's controls). A settled row, the payout, the multiplier and the outcome of an open row are refused. DEMO credits only; no USDT, wallet, pool or fee-ledger table is touched by it. The optional hardening (the trigger freezes the stake after the first state change) would break double / split, so it needs a decision: accept as is, or allow the stake only to grow and only together with a matching credits debit. Nothing was changed here.
- **Browser-driven round lifecycle (runner#10, web e2e coverage).** The close, draw and settle step of a pool round is not driven in a browser spec (the DEMO routes `POST /dev/pool/rounds/{number}/close|draw|settle` exist and are covered by API tests), and a few web specs skip when no round is open (time-of-day dependent). A "dev-only lifecycle helper" would be one more route that closes, draws or settles a round by hand: that is an owner decision (and never an admin route: no admin route may settle a round or choose an outcome). Nothing was added.

## Admin back-office: Affiliates and Marketing (`admin-growth`, key adm-growth)

Module `src/modules/admin-growth` (controllers `admin/affiliates` — ADM-A1…A5 — and `admin/marketing` + the public `marketing/*` reads — ADM-M1…M6);
contracts in `@gp/shared/schemas` → `admin-growth.ts` (requests, view types) and `marketing.ts` (per-kind content schemas, programme key terms, the
automated checks `runMarketingChecks`, the review checklist); migration `20261203120000_admin_growth`. Everything is DEMO credits ("DEMO credits ·
no cash value"): nothing here touches the USDT ledger, wallets, the pool, the fee ledgers, a balance, a wagering requirement, a ranking, a prize,
odds or a result, and `REAL_MONEY_ENABLED` is never read as true — there is no route that pays, credits or messages a chosen player.

**Affiliates.** The referral programme is the published flat plan of `@gp/shared/referrals` (20 % of the platform fee, 12 months, KYC level 1 to earn);
an admin cannot change a rate, an amount or an attribution. Admin decisions live in their own tables (`affiliate_admin_states`, append-only
`affiliate_admin_events`) and the accrual job reads them: a suspended affiliate books `skipped` rows (`affiliate_suspended`), an affiliate under review
is not an accrual candidate and is caught up on approval. **Suspension is permanent for the rounds it covers** (fx10, power#2): every round that settles while an
affiliate is suspended is booked as a `skipped` row of 0.00 (`ON CONFLICT DO NOTHING`), and lifting the suspension does NOT catch those rounds up — only a
hold (`under_review`, which books nothing) is caught up on release; the dialogs, the API `note` and `docs/REFERRALS.md` say so, and whether lifting should catch
up is an owner question. **Separation of duties** (verify wave 3, power#2 / security#2 / runner#1): holding, suspending, noting, keeping a hold and marking a case
escalated need `affiliates.manage` (Marketing, Compliance, Super Admin) and a reason; every decision that RELEASES commission — approving an affiliate (lifting a
suspension, releasing a hold) and dismissing a review-severity fraud case (an escalated one included) — needs `affiliates.release` (Compliance + Super Admin only)
AND a fresh authenticator code AND a reason; confirming fraud keeps its fresh code. Marketing therefore gets 403 `missingPermissions: ['affiliates.release']` and
the web shows no control it cannot use (with the reason). Impossible moves are refused (409) BEFORE a code is consumed. Commissions are a read-only recomputation of the append-only accrual ledger (each row
re-derived from its fee row; a mismatch is flagged, never edited). A payout request is decided by TWO admins: the first proposes (reason + fresh TOTP,
pre-checks: open, affiliate active, KYC level 2, no open fraud case, not self-excluded, account not suspended), a different admin with
`affiliates.payouts.approve` confirms or declines (own reason + fresh TOTP); the proposal is an `admin_approvals` row (24 h, `payload.decideAt`), and
approval only sets `referral_payout_requests.status = 'approved'` — **execution is disabled** (no route marks a request `paid`). The player-visible reason of a
REJECTION is `reasonCategory`, an enum (`Minimum or KYC not met` · `Affiliate review open` · `Other`: `PAYOUT_REJECT_CATEGORIES`) that the proposer MUST choose (no
default); an approval takes none (400); the admin's written `reason` is never shown to the player, and an old proposal carrying anything else tells the player
"Declined after review". A refused approval names what is wrong ("PO-1006 cannot be approved while a fraud case is open"), and proposals are serialised per request
(`lockProposal`, one open proposal) with fx8's single-`UPDATE … RETURNING` expiry. Fraud: the database opens one review case per `referral_fraud_flags` row (trigger
`gp_open_fraud_case`); admins note, keep on hold, escalate, dismiss (review-severity only) or confirm (fresh TOTP; voids the referral).

| Method | Path | Permission | Description |
| ------ | ---- | ---------- | ----------- |
| GET | `/admin/affiliates/overview?q&status&sort&page&pageSize` | `affiliates.read` | A1 — roster, KPIs, plan, status counts (the legacy `GET /admin/affiliates` roster is untouched) |
| GET | `/admin/affiliates/{userId}/history` | `affiliates.read` | the affiliate's append-only status history |
| POST | `/admin/affiliates/{userId}/status` | `affiliates.manage` (`review`, `suspend`); `affiliates.release` + fresh `mfaCode` (`approve`) | `{ action approve\|review\|suspend, reason, mfaCode? }` — state row + event + hash-chained audit, nothing already accrued changes; the response `note` says what the move does to commission (suspension: skipped rows for good) |
| GET | `/admin/affiliates/stats?range=7d\|30d\|90d` | `affiliates.read` | A2 — click → sign-up → KYC → first-entry funnel, channels, daily series, what is excluded from commission |
| GET | `/admin/affiliates/commissions?month&page&pageSize` | `affiliates.read` | A3 — per-affiliate month accruals (fees × 20 %, rounded down), skipped rows, held / suspended counts |
| GET | `/admin/affiliates/commissions/{userId}?month` | `affiliates.read` | the accrual rows with a recomputation per row (`matches`) |
| GET | `/admin/affiliates/payouts?status&page&pageSize` | `affiliates.read` | A4 — requests with pre-checks, proposals and history; `executionDisabled: true` |
| POST | `/admin/affiliates/payouts/{id}/proposals` | `affiliates.payouts.approve` | `{ decision approve\|reject, reason, reasonCategory (reject only, required, enum), mfaCode }` (reason + MFA, four-eyes) |
| POST | `/admin/affiliates/payouts/proposals/{approvalId}/decision` | `affiliates.payouts.approve` | a DIFFERENT admin confirms / declines `{ decision, reason, mfaCode }` |
| POST | `/admin/affiliates/payouts/proposals/{approvalId}/withdraw` | `affiliates.payouts.approve` | the proposer withdraws `{ reason }` |
| GET | `/admin/affiliates/fraud?status&group&page&pageSize` · `/fraud/{id}` | `affiliates.read` | A5 — cases, rule catalogue (read-only), outcomes; case file with evidence, timeline, policy |
| POST | `/admin/affiliates/fraud/{id}/actions` | `affiliates.manage`; `dismiss` needs `affiliates.release` | `{ action note\|keep_hold\|escalate\|dismiss\|confirm, reason, mfaCode? }` (`confirm` and `dismiss` need a fresh code; a blocking rule cannot be dismissed; `escalate` is a STATUS only — nothing creates a Compliance case, queue item or notification) |
| POST | `/admin/affiliates/exports` | `affiliates.read` + `reports.export` | CSV `{ dataset affiliates\|commissions\|payouts\|fraud\|consent, month?, reason }` — handles masked to the FIRST character + `•••` (no `@`, no referral code column), at most 2,000 rows (a longer result is cut and says so: `truncated`, `totalRows`, `rowCap`, a `# TRUNCATED` last line, the audit row), watermark, SHA-256, audit entry; the consent dataset omits the self-exclusion rows for roles without `rg.read` + `aml.read` |

**Marketing.** Banners, promotions, announcements, notifications, referral campaigns and CMS pages share one workflow: a versioned, immutable item
(`marketing_items` + `marketing_versions`): draft → in review → approved (or changes requested) → superseded by the next approved version. The author of a
version cannot approve it (DB guard `gp_marketing_version_guard` + service check), approval needs `marketing.promotions.review` (Compliance, Super Admin),
the full checklist, a reason and a fresh TOTP, and is re-checked against the automated report at approval time. A version in force stays in force until
its successor is approved. State (scheduled / live / ended) is derived from the real schedule — there are no looping countdowns. Promotions carry NO
free-typed terms: amount, wagering, expiry, eligibility and game contribution are derived from the chosen programme (`programmeKeyTerms`), written
into the version and compared field by field; a banner or page must show the key terms of an APPROVED linked promotion, the "Terms apply" link and the
18+ badge, and copy such as "risk-free", "guaranteed" or "can't lose" is a blocking finding. Players never see anything that is not approved and in force.

The prohibited-wording scan (`scanCopy`, `@gp/shared/schemas` → `marketing-copy.ts`; the web form and the API run the same function) reads a NORMALISED text
(NFKD, lower case, marks and zero-width / soft-hyphen characters removed, look-alike letters folded, every dash / no-break space / run of spaces one space,
`risk.free` and `r i s k` re-joined, leetspeak inside words) and also scans the CTA label and every link; it is ADVISORY (a word list cannot prove copy clean):
a clean text reads "no match", never "verified", and the reviewer's checklist is the control. Time-pressure wording ("limited time", "ends tonight") blocks
unless the version has a real end time (then a warning); copy urgency reads "urgency wording" and "looping timer" only when a countdown is set. The consent
and audience rows are POLICIES (`policy: true`, "enforced at dispatch"), not verified checks. There is NO loyalty-tier audience (`vip_members` is retired: the
schemas refuse it, old content reaches nobody, a version naming it cannot be approved). **Service notices** (announcements): the link (`statusHref`) must be an
informational page (`/status`, `/maintenance`, `/support`, `/security`, `/legal/…`, `/responsible-gaming…`, `/account/notifications` …) — never a game, the pool,
deposits, a promotion or an outside address; offer wording is found through look-alike tricks too. **By TYPE (fx14, verify3 security#0 — the author picks the type, so the type decides how far
a notice may travel):** a `regulatory` notice reaches every ACTIVE account in-app (self-excluded and cooling-off players included — the only type that may); `maintenance` and `warning`
notices reach signed-in players who finished onboarding and 18+ confirmation and who are NOT self-excluded, cooling off, suspended or gaming-blocked (they cannot play, so there is nothing for
them to act on; restricted-region players are still reached — they can sign in and withdraw, owner question); an `info` notice is not essential and reaches only players with the recorded in-app
opt-in who are not self-excluded or cooling off (the site banner is shown to every visitor either way). The three non-info types ("essential") get a SECOND scan (`scanEssentialNotice`, check
`essential_notice`) — **reworked by fx16 around INVITING forms** (see "pass 4"): an invitation to play, join, enter, claim, bet, come back or top up, an offer, a specific game title, a seat or table, "the next round / draw / game" and
news of the catalogue ("newest releases in the lobby") is a blocking finding, plain nouns of a service sentence (loss limits, winnings, payouts, odds, returns, stakes, entries, a game or round named by its number) are not, and the text must name a service
topic — the verifier's "Round closes tonight. Your seat is waiting - return to the tables today and take your place." (delivered to 9 self-excluded players with 0 findings) is now blocked for every
type, and `OFFER_RE` no longer exempts "claim … seat" (it also blocks "come back", "we miss you", "waiting for you", "return to the tables", "start / keep playing", "add funds", "join the next draw",
"enter round …"). Every ANNOUNCEMENT has a sixth review-checklist item, `service_notice` ("This really is a service notice … not a promotion, an invitation to play or a way to bring players back"):
approval without it is `400 VALIDATION_FAILED` (`details.field: 'checklist'`, `missing: ['service_notice']`); the item detail serves the checklist to tick (`reviewChecklist`). The audience preview
(`GET /admin/marketing/audience`) lists `announcements[]`: each type with its tier, the exact sentence of who gets it and — only for a role that may read the self-exclusion register — how many
accounts it reaches now (regulatory minus maintenance would give the excluded count by subtraction, so Marketing gets `recipients: null`). Roles without `rg.read` + `aml.read` (Marketing) see one
combined "excluded by safeguards" line in the audience preview and `null` self-exclusion counts in the consent report. The scan stays advisory: the checklist item is the control. Owner question: may any
type other than `regulatory` reach players who cannot play? (we allow only that one), and should self-excluded players receive only allow-listed templates instead of free text?

| Method | Path | Permission | Description |
| ------ | ---- | ---------- | ----------- |
| GET | `/admin/marketing/summary` · `/items?kind&state` · `/items/{id}` | `marketing.promotions.read` | counts (computed in SQL) + review queue (≤ 50, oldest first, retired items excluded); list per kind (the 200 newest, each row built from its newest and live version only — no version history); the item with versions, live automated report, comments, audit trail and what this admin can do (`you.*`) |
| POST | `/admin/marketing/items` | author permission of the kind (`marketing.promotions.manage` / `marketing.cms.manage`) | `{ kind, content, reason }` → draft v1 (content validated per kind; programme terms filled server-side; EVERY free text of every kind goes through the public-text guard: `400 VALIDATION_FAILED` "… not allowed in marketing text") |
| POST | `/admin/marketing/items/{id}/versions` | author permission | `{ content, baseVersion, reason }` — updates a draft in place, otherwise creates the next draft |
| POST | `/admin/marketing/items/{id}/submit` | author permission | `{ version, reason }` — runs and stores the checks; the version becomes read-only. A draft whose copy fails the public-text rule (a link, e-mail, handle, wallet address, phone number, markup or a request for credentials — only possible for content stored before the schema refused it) is refused here: `400 VALIDATION_FAILED`, `details.reason: PUBLIC_TEXT`; every other blocking finding blocks APPROVAL only |
| POST | `/admin/marketing/items/{id}/review` | `marketing.promotions.review` | `{ version, decision approve\|request_changes, reason, checklist, mfaCode? }` (approve: reason + fresh TOTP, a different admin than the author, no blocking finding, linked promotion approved, every item of `reviewChecklistFor(kind)` ticked — five for every kind, six for an announcement) |
| POST | `/admin/marketing/items/{id}/retire` · `/comments` | author permission | take down `{ reason }` (a reason only, NO second admin reviews it in this build — retiring a LIVE essential notice or a legal page by one admin is an open owner question; the web dialog asks for an explicit acknowledgement first) / comment `{ version, body }` (append-only; audited as `marketing.commented` in the same transaction, without the text) |
| GET | `/admin/marketing/audience?segment&marketing` · `/consent` | `marketing.promotions.read` | counts only (no player rows): who an audience reaches after the exclusions, `announcements[]` (who gets which announcement TYPE; counts only for a role that may read the self-exclusion register), and the opt-in report |
| GET | `/admin/marketing/programmes` · `/templates` · `/referral-campaigns/{id}/stats` | `marketing.promotions.read` | programme key terms, the (read-only) system templates, campaign funnel |
| GET | `/marketing/announcements` · `/marketing/pages?path&lang` · `/marketing/banners?placement` | public | approved, in-force content only; banners are viewer-aware (`OptionalViewer`: audience, region, self-exclusion / cooling-off). **Defence in depth (fx16, verify4 security#0):** an item whose served text fails the public-text guard (approved before the guard existed, or written by hand) is withheld — an announcement or banner is left out, a page answers `404` (one `warn` log per version, no text) — so markup, a link, a wallet address or a credential request never leaves these routes |

Delivery (`MarketingProcessor`, queue `marketing`, only with `JOBS_ENABLED=true`): notification campaigns reach only players with a recorded marketing
opt-in who are not self-excluded, cooling off, in a restricted region, suspended or gaming-blocked; announcements split by type (see above: `regulatory` every active account,
`maintenance` / `warning` the active players who are not excluded, cooling off, suspended or gaming-blocked, an `info` notice only the opted-in, never-excluded group; the audit row of a batch
says which: `audience: all_active_accounts | active_players_not_excluded | opted_in_not_excluded`). Idempotent per (version, player, channel) in the
append-only `marketing_dispatches`; a send is one-time (`run_complete`), so a player who opts in later never receives an old campaign. EVERY BATCH of
notification inserts is one transaction that also writes its `marketing.dispatched` audit row (and, for the last batch, the completion marker): a crash cannot
leave delivered notifications without an audit row, and migration `20261203150000_growth_audit_required` adds deferred constraint triggers that refuse an
affiliate status event, an admin fraud note, a marketing comment or an in-app delivery row committed without its audit row (same actor, same transaction;
`marketing_versions` / `marketing_items` are deliberately not covered). In-app only — e-mail and push are not connected and the screens say so.

Tables (additive): `affiliate_admin_states`, `affiliate_admin_events` (append-only), `affiliate_fraud_cases`, `affiliate_fraud_notes` (append-only),
`marketing_items`, `marketing_versions` (immutable content), `marketing_comments` (append-only), `marketing_dispatches` (append-only); sequences
`marketing_<kind>_seq` (`BN-0001`, `PR-0001`, `AN-0001`, `MK-0001`, `RC-0001`, `CMS-0001`). Audit actions: `affiliates.approve|review|suspend`, `affiliates.payout.proposed|approved|rejected|proposal_declined|proposal_withdrawn`, `affiliates.fraud.<action>`,
`growth.export`, `marketing.created|draft_saved|version_created|submitted|approved|changes_requested|retired|commented|dispatched`, `approval.expired`. The compliance role gained `affiliates.read` + `affiliates.manage` (additive); fx8's `affiliates.release` (Compliance + Super Admin) guards approve / dismiss.
Tests: `src/modules/admin-growth/admin-growth.spec.ts` (decimal-safe deltas, key terms, checks, audience maths), `packages/shared/test/admin-growth.test.ts`,
`test/admin-growth.e2e-spec.ts` (RBAC, status effects on accrual, ledger immutability, two-admin payout, fraud cases, exports) and
`test/admin-growth-marketing.e2e-spec.ts` (author ≠ approver, terms, prohibited copy, schedule-derived state, viewer-aware banners, opt-in-only delivery,
one-time idempotent dispatch).
