# GLOBAL POOL — state audit (ERR-01 empty · ERR-02 errors · ERR-03 loading · ERR-07 security warnings)

> DEMO / testnet only. Scope: every P0 route of `apps/web` (player + admin) except games (`/games/**`, owned by the
> games agents), the design system and dev previews. Figma: the ERR boards (page 12, ledger ERR-01/02/03/07) are
> still **NOT STARTED** in the ledger, so the copy follows the ledger descriptions, the existing library components
> (Table/Empty State, Alert/Banner, Skeleton) and the module screens already built from Figma.

## How the audit works — `apps/web/scripts/qa-states.mjs`

Playwright visits every route (`src/app/**/page.tsx`, dynamic segments resolved with real ids, plus the URL-state
steps `/wallet/deposit?step=address` and `/wallet/withdraw?step=address`) at **1440 and 390** and forces each state
with request interception on the API origin:

| State | How it is forced | Passes when |
| --- | --- | --- |
| `ok` | no interception (guest / @nova.k / super admin) | no crash, no raw text, no skeleton left, no overflow |
| `empty` | a fresh, onboarded DEV MOCK player (no deposits, entries, limits, KYC, 2FA) | empty states instead of headers-only tables |
| `down` | every API request fails (`connectionrefused`) — API down / offline | readable error + Try again (or the shell banner), no endless skeleton |
| `500` | data requests → 500 `INTERNAL_ERROR` envelope | same |
| `502` | data requests → 502 HTML page without the envelope (a proxy) | "502 Bad Gateway" / HTML never shown |
| `429` | data requests → 429 `RATE_LIMITED` + `Retry-After: 20` | "Too many requests", Try again counts down |
| `503` | data requests → 503 `SERVICE_UNAVAILABLE` ("temporarily paused") | maintenance copy, balance-safe note |
| `slow` | every response delayed 4 s (slow 3G latency) | a skeleton / loading state early (never blank), page completes |
| `timeout` | data requests never answer (representative routes) | an error with Try again after the client timeout (20 s) |
| `validation` | form scenarios: onboarding submitted empty, deposit limit answered with a 400 `VALIDATION_FAILED`, malformed withdrawal address | field-level message, no raw text |

"Data requests" = everything except the auth bootstrap (dev token, `/auth/session`, `GET /me`, admin auth), so the
identity stays signed in while the page's data fails. Per visit it flags **crash** (page error), **blank**, **raw**
(raw transport / status / code / `undefined` / `NaN` / HTML text), **skeleton** (still visible after 15 s),
**no-retry** (an error without Try again / Retry), **silent** (the page's own requests failed but nothing says so —
e.g. "No transactions yet" for a failed request), **overflow** and **empty-table**. The shell's own requests
(balance pill, pool tile, unread count, admin nav badges) count as shell data — they degrade to "—" plus the
connection banner — so a page without data of its own is not reported as silent.

```bash
bash scripts/dev-services.sh start
(cd apps/api && pnpm exec tsc -p tsconfig.build.json --outDir .dev/dist-co-states && \
  API_PORT=4314 JOBS_ENABLED=false THROTTLE_LIMIT=5000 DEV_TOKEN_THROTTLE_LIMIT=3000 ADMIN_LOGIN_THROTTLE_LIMIT=200 \
  CORS_ORIGINS=http://localhost:3314 node .dev/dist-co-states/src/main.js &)
flock /tmp/gp-web-build.lock env NEXT_DIST_DIR=.next-co-states NEXT_PUBLIC_DATA_SOURCE=api \
  NEXT_PUBLIC_API_URL=http://localhost:4314 NEXT_PUBLIC_WS_URL=ws://localhost:4314 pnpm --filter @gp/web build
(cd apps/web && NEXT_DIST_DIR=.next-co-states pnpm exec next start -p 3314 &)
BASE_URL=http://localhost:3314 API_URL=http://localhost:4314 \
  BASELINE=apps/web/test-results/visual/qa-states-baseline/report.json node apps/web/scripts/qa-states.mjs
```

Output: `apps/web/test-results/visual/qa-states/<state>/<route>_<1440|390>.png` (+ `_early` for `slow`),
`report.json`, `matrix.md`, `summary.txt` (git-ignored). Env: `STATES`, `WIDTHS`, `ONLY`, `CONCURRENCY`,
`SKELETON_MS`, `SLOW_MS`, `TIMEOUT_WAIT_MS`, `TIMEOUT_ROUTES`, `SHOTS`, `BASELINE`, `OUT`.

A tab that crashes (memory pressure on a shared machine) is retried once in a fresh context — a crash is not a
finding. Several workers share one fresh player and log the super admin in once each (TOTP steps are single-use, so
each login waits for its own 30 s window).

**Baseline**: the `.next-co-states` build from 08:55 UTC, i.e. before any state fix of this work (the shared error
model, timeouts, ErrorState and every per-route fix came after it), run at 1440 with the same script. A matrix cell
reads **fixed** when that baseline had a problem there and the current build has none.

**Final run**: the current build at 1440 + 390 (1844 visits). Afterwards two cosmetic tweaks to the shared
`ErrorState` (the inline variant wraps its actions under the text on phones; the generic offline text no longer
repeats the module's "your balance is safe" note) and the < 768 selector of the withdraw validation scenario were
made; the validation scenarios were re-run on that build (rows below) — the matrix verdicts do not depend on either
tweak.

## Result

Final run (2026-11-28, current build, widths [390, 1440]): **1844 visits, 5 with a problem** — exactly the 5 accepted `/admin/login` 390 cells (silent, see ¹). Baseline (pre-fix build, 1440): 882 visits, 476 with a problem ({'skeleton': 373, 'identity-error': 1, 'raw': 110, 'silent': 64, 'no-retry': 52, 'no-validation-message': 1, 'scenario-error': 1}).

Matrix cells (route × state, both widths merged): **445 OK · 469 fixed · 5 accepted · 0 gap** (n/a = state not run for that route: `timeout` runs on representative routes only, `empty` needs a member page).

### Route × state matrix

| Route | ok | empty | down | 500 | 502 | 429 | 503 | slow | timeout |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `/` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/2fa` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/2fa/challenge` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/2fa/setup` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/about` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/account` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | fixed |
| `/account/2fa` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/account/anti-phishing` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/account/devices` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/account/documents` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/account/kyc` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/account/kyc/verify` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/account/login-history` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/account/notifications` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/account/security` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/account/sessions` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/admin` | OK | n/a | fixed | OK | fixed | OK | OK | OK | fixed |
| `/admin/[...slug]` | fixed | n/a | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/admin/alerts` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/approvals` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/audit` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/compliance` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/compliance/aml` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/compliance/kyc` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/compliance/kyc/[id]` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/finance` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/finance/deposits` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/finance/fees` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/finance/ledger` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/finance/pool-accounting` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/finance/reconciliation` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/finance/refunds` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/finance/reports` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/finance/withdrawals` | OK | n/a | fixed | OK | fixed | OK | OK | OK | fixed |
| `/admin/finance/withdrawals/[id]` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/login` | OK | OK | accepted¹ | accepted¹ | accepted¹ | accepted¹ | accepted¹ | OK | n/a |
| `/admin/no-access` | OK | n/a | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/admin/permissions` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/pool` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/pool/active` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/pool/balance` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/pool/participants` | OK | n/a | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/admin/pool/policy` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/pool/prizes` | OK | n/a | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/admin/pool/refunds` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/pool/rounds` | OK | n/a | fixed | OK | fixed | OK | OK | OK | fixed |
| `/admin/pool/settlement` | OK | n/a | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/admin/pool/vrf` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/roles` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/users` | OK | n/a | fixed | OK | fixed | OK | OK | OK | fixed |
| `/admin/users/[id]` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/users/[id]/account` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/users/[id]/aml` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/users/[id]/audit` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/users/[id]/kyc` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/users/[id]/responsible-gaming` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/users/[id]/restrictions` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/users/[id]/transactions` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/admin/users/[id]/wallets` | OK | n/a | fixed | OK | fixed | OK | OK | OK | n/a |
| `/affiliates` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/age-restricted` | OK | OK | OK | OK | OK | OK | OK | OK | n/a |
| `/compliance-preview` | OK | OK | OK | OK | OK | OK | OK | OK | n/a |
| `/dashboard` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | fixed |
| `/favourites` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/history` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/history/deposits` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/history/fees` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/history/games` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/history/games/active` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/history/games/entries` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/history/games/favourites` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/history/games/results` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/history/games/rounds` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/history/games/winnings` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/history/refunds` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/history/rewards` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/history/transactions` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | fixed |
| `/history/withdrawals` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/legal/[doc]` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/notifications` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | fixed |
| `/official-channels` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/onboarding` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/pool` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | fixed |
| `/pool/entries` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/pool/history` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/pool/prizes` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/pool/rounds/[number]` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/pool/rounds/[number]/verify` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/promotions` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/provably-fair` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/recently-played` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/region-unavailable` | OK | OK | OK | OK | OK | OK | OK | OK | n/a |
| `/responsible-gaming` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | fixed |
| `/responsible-gaming/cooling-off` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/responsible-gaming/deposit-limits` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/responsible-gaming/participation-limits` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/responsible-gaming/reality-checks` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/responsible-gaming/self-exclusion` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/responsible-gaming/time-limits` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/restricted` | fixed | OK | fixed | fixed | fixed | fixed | fixed | fixed | n/a |
| `/restricted/[variant]` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/security` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/sign-in` | OK | n/a | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/sign-up` | OK | n/a | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/status` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/support` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/transactions` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/verify` | OK | n/a | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/vip` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/wallet` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | fixed |
| `/wallet/connected` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/wallet/deposit` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/wallet/deposit?step=address` | OK | OK | OK | OK | OK | OK | OK | OK | n/a |
| `/wallet/history` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | fixed |
| `/wallet/whitelist` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/wallet/withdraw` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/wallet/withdraw/[reference]` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |
| `/wallet/withdraw?step=address` | OK | OK | OK | OK | OK | OK | OK | OK | n/a |
| `/winners` | OK | OK | fixed | fixed | fixed | fixed | fixed | OK | n/a |

¹ `/admin/login` silent: the only request is the decorative system-status line of the policy panel, which is hidden below 1024 px; at 390 the sign-in form shows its own error on submit (1440 shows "Status check failed" + Try again).

### Validation scenarios

| Validation scenario | Width | Result | Messages shown |
| --- | --- | --- | --- |
| deposit limit: server answers 400 VALIDATION_FAILED | 390 | OK | Amount must be at most 1,000,000.00 |
| deposit limit: server answers 400 VALIDATION_FAILED | 1440 | OK | Amount must be at most 1,000,000.00 |
| onboarding: submit with nothing filled | 390 | OK | Enter your date of birth / Required. Real-money play is offered only where an applicable licence permits it. / Accept the Terms of Service a |
| onboarding: submit with nothing filled | 1440 | OK | Enter your date of birth / Required. Real-money play is offered only where an applicable licence permits it. / Accept the Terms of Service a |
| withdraw: malformed address | 390 | OK | Not a valid Arbitrum address — check the network before you continue. |
| withdraw: malformed address | 1440 | OK | Not a valid Arbitrum address — check the network before you continue. |

## What was fixed

Shared (every route):

- **Client timeout + readable transport errors** (`src/lib/api/transport.ts`): every `apiRequest()` / `apiGet()` has a
  20 s timeout (`NEXT_PUBLIC_API_TIMEOUT_MS`) and throws `ApiNetworkError` / `ApiTimeoutError`; envelope-less error
  pages (a proxy's "502 Bad Gateway" HTML) get `statusMessage()`; `Retry-After` is exposed. Before: a hung API kept
  skeletons forever and "Failed to fetch" / "502 Bad Gateway" reached the UI.
- **One error model** (`src/lib/api/errors.ts` `describeError`) + **`<ErrorState>`** (`src/components/ui/error-state.tsx`),
  used by every module wrapper (wallet `QueryError`, pool `QueryError`, rg-history `QueryError`, account
  `QueryState` + `DashboardPage failure`, admin-a `QueryErrorPanel`, admin-b `QueryError`).
- **Retry policy** (`shouldRetryQuery`): one retry for network / 5xx, none for 4xx, 429, 503 or timeouts (a timeout
  retry doubled the skeleton time to ~40 s).
- **Shell**: balance pill / pool tile / drawer show "—" ("couldn't be loaded") instead of an endless skeleton
  (`shellValue`); connection banner with Try again when the API can't be reached (`useApiConnectivity`).
- **Admin console**: a transient failure while restoring the session (API down, timeout, 5xx, 429) keeps the session
  and shows "Can't reach the admin API" + Try again instead of signing the admin out (`unreachable`).

Per route (state handling only):

| Route | Problem (baseline) | Fix |
| --- | --- | --- |
| `/restricted` | 3–4 skeletons forever for guests, on errors and for an account still onboarding (QA Q10) | sign-in prompt · `ErrorState` · "Finish setting up your account" link (`components/auth/restricted.tsx`) |
| `/restricted/[variant]` | raw `error.message`, no 429 wait | shared `ErrorState` |
| `/account/kyc/verify` | KYC dialog step content stuck on skeletons for guests and on errors (QA Q10) | sign-in prompt / `ErrorState` in the dialog (`kyc-flow/flow.tsx`) |
| `/account/anti-phishing` | failed profile shown as code "Not set" | `DashboardPage failure` → `ErrorState` |
| `/2fa/challenge` + every step-up dialog | 2FA status failure silent; anti-phishing code "Not set yet" when unknown; raw message on failure | inline `ErrorState`, "Couldn't load your code right now", `describeError` copy |
| withdrawal 2FA field | anti-phishing code "Not set" when the profile failed | "Couldn't load — check before you continue" |
| `/wallet/deposit` | step 1: failed status / limits silent; address step: generic error shown as a **security** alert with the raw message (QA Q17's error part); "Recent deposits" side card skeleton forever | inline `ErrorState` ("couldn't check your deposit status and limits"); address error = `ErrorState` (maintenance title for 503); side card `ErrorState` |
| `/wallet/withdraw` | step 1: balance skeleton forever + Continue disabled with no reason; address step: failed saved-address list silent (skeleton); amount step: failed balance / limit read as 0.00; review: fee quote failure = skeleton forever, platform fee shown as 0.00 while unknown; side card daily limit skeleton forever | `ErrorState` with Try again, "—" for unknown figures, fee "…" until quoted |
| `/wallet/history` | 10 lifetime-tile skeletons forever | inline `ErrorState` |
| `/notifications` | preferences rail skeleton forever | inline `ErrorState` |
| `/onboarding` | failed location check silent; save error said "Nothing was saved" even when the outcome was unknown | "We couldn't check your location right now — choose your country"; `describeError` copy + honest outcome-unknown sentence |
| `/` (homepage; also behind `/onboarding`) | snapshot failure with no server data = skeleton forever; failed live refresh kept a silent "LIVE" badge on stale figures; live entries feed skeleton forever | `ErrorState` (Try again); "Live pool updates are paused — figures below are from HH:MM UTC" inline notice; feed `ErrorState` |
| `/responsible-gaming/*` limit + break forms | validation errors showed "Request validation failed"; breaks / self-exclusion said "nothing was changed" for a timeout or dropped connection (it may have been applied) | `writeErrorText()`: field issue / API message, honest "couldn't confirm — check your status" when the outcome is unknown |
| `/region-unavailable` (gates page) | "We couldn't check your region — Try again in a moment" without a button | Try again (`geo.refetch`) |
| `/admin` overview | audit feed, approvals, networks and round panels: errors without Try again | `onRetry` on each `QueryErrorPanel` |
| `/provably-fair` | recent draws: error rendered as an empty list; no empty state | pool `QueryError`; "No completed draws yet" |
| `/admin/login` | "API unreachable" without retry (also for a 500) | "Status check failed" / "API unreachable" + Try again |
| `/admin/pool/prizes` | 11 skeletons forever when the overview failed or there was no round | skeleton → `QueryError` / "Choose a round" |
| `/admin/pool/participants`, `/admin/pool/settlement` | failed overview / history shown as "Choose a round" / "No settled round yet" | `QueryError` |
| admin tables (pool overview recent rounds, pool accounting rounds ledger, circuit-breaker history, winners) | empty `DataTable` rendered nothing | `EmptyState` |

## ERR-07 — security warnings inventory

Library: `SecurityWarning` (`src/components/ui/security-warning.tsx`, on `Alert` — security kinds are never
dismissible) with one copy set per kind (`securityWarningCopy()`); catalogue in `/design-system` → Feedback.
Every warning says what happened, what is still safe and the next step; none pushes a player past a protection,
fakes urgency or hints at VPN / geo bypass.

| Warning | Where it shows | Status |
| --- | --- | --- |
| Wrong network | Topbar "Wrong network · Switch to Arbitrum" (≥ 768) + full-width `SecurityWarning` banner (< 768) when the member's **own linked wallet** is connected to the site on another chain (`useInjectedWallet` + `isWrongNetwork`, prompt-free `eth_chainId` / `eth_accounts`); "Switch" calls `wallet_switchEthereumChain` (toast if the wallet refuses). Deposit address step (WAL-05) `SecurityWarning wrong-network` with the wallet's chain id + Switch. Connect wallet dialog (AUTH-09) "Switch network" step. Pool participation modal (GP-02, preview state). | **fixed** — the topbar state existed only in previews and its button did nothing; it is now driven by the real wallet. Deposit warning moved to the library copy. |
| New address cool-down | `/wallet/whitelist` (cooling-down banner with unlock time + "Remove it", per-row "Cooling down · unlocks …"), withdraw address step (a cooling address can't be chosen; unlock time; `ADDRESS_COOLDOWN` refusal → "Choose another address"), 24 h cool-down explained in the add-address modal. | OK (existing, server-enforced) — library kind `new-address` available for new surfaces. |
| New device | AUTH-21 `NewDeviceDialog` (`GET /auth/new-device-alerts`: device, location, time, "Yes, it was me" / "No, secure my account"), `/account/devices` + `/account/sessions` ("Not you? Revoke"), security notifications. | OK (existing). |
| Suspicious sign-in | `/account/login-history` flags unusual sign-ins ("Flagged entries are unusual for you"); library kind `suspicious-login`. | OK (existing). |
| Phishing | Sign-in dialog note (check the address bar; we never ask for seed phrase / 2FA codes), wallet dialogs "We never ask for your seed phrase", footer + `/official-channels`, `/account/security` "We will never ask for…", support page, admin login. Library kind `phishing`. | OK (existing). |
| Anti-phishing code | Step-up dialog (AUTH-08), withdrawal 2FA field (`AntiPhishingCode`), `/account/anti-phishing`, new-device dialog, emails (API). | **fixed** — when the profile failed to load the code was shown as "Not set" / "Not set yet" (wrong security information); it now says it couldn't be loaded and to check before continuing; `/account/anti-phishing` shows an error with Try again instead of "Not set". |
| Unverified (look-alike) token contract | Deposit address step: `SecurityWarning unverified-contract` — only the configured test-USDT contract on Arbitrum Sepolia is credited (the deposit watcher reads `Transfer` logs of that contract only); look-alike "USDT" tokens and airdrops are never credited and often scams. | **added** (no such warning before). |

Gaps / not built (no owner decision needed, recorded for the next batch): the pool contract address and its
explorer-verification status are not shown anywhere yet (the contract is not deployed on Arbitrum Sepolia — see
ARCHITECTURE "Not yet built"); the round page already says on-chain records appear once rounds are mirrored. The
Figma ERR-07 board is not started, so the copy follows the ledger and the module screens.

## ERR-01 / ERR-02 / ERR-03 coverage notes

- **ERR-01 empty states** — every list a fresh player reaches has an `EmptyState` with the next step (wallet
  history, transactions, deposits / withdrawals, pool entries, game history tabs, notifications, devices / sessions,
  login history, whitelist, documents, admin tables). The `empty` column is a fresh, onboarded DEV MOCK player.
  Admin empty tables are checked by code (`DataTable empty`), the DEMO database is never empty for admins.
- **ERR-02 error states** — `down` / `500` / `502` / `429` / `503` / `timeout` columns above; validation table
  below the matrix. Chain-level errors from the Figma ledger row (congestion, tx failed / dropped / replaced) are
  module states that already exist (`NetworkPill` congested · down, withdrawal timeline failed / refunded, deposit
  delayed) and are not forced by this audit (they need chain fixtures, see `wallet.spec.ts` / chain e2e).
- **ERR-03 loading** — `slow` column (early screenshot `_early` must show a skeleton or busy state, never a blank
  area; the page must finish). Progress: deposit confirmations ring / bar (n / 20), withdrawal status timeline,
  `toast({ type: 'tx' })` for pending transactions, `Button loading` on submits. **Optimistic UI is deliberately
  not used for money or RG** (balances, entries, deposits, withdrawals, limits, breaks): the server ledger is the
  authority, so these views wait for the confirmed response and then invalidate (`invalidatePlayerFinancials`).

## Default build without the API — the "needs the API" state (verify2 runner#2)

`NEXT_PUBLIC_DATA_SOURCE` unset = the **mock** data source: the web build a plain preview serves, with **no API behind it**. The wave-2 pages
(promotions, VIP, referrals, Winners Hall / Leaderboard, status …) show *live DEMO data that only the API has*. Before this change every one of
them fired requests at `http://localhost:4000`, logged `ERR_CONNECTION_REFUSED` and showed "You seem to be offline" — the wrong diagnosis for an
outage that is really "this build has no API".

**Decision:** one shared wrapper, `<ApiOnly>` (`src/components/states/api-only.tsx`, hook `useApiAvailable()`), used by every wave-2 page shell
(`app/(app)/**/page.tsx`). In a mock build it renders ONE designed, honest state and **never mounts the page**, so no query of the page can fire;
with the API (`NEXT_PUBLIC_DATA_SOURCE=api`) it renders its children unchanged.

| Variant | Where | What the visitor sees |
| --- | --- | --- |
| `page` (default) | pages that are entirely live: `/promotions/tournament`, `/winners`, `/leaderboard`, `/r/<code>`, `/status`, `/maintenance`, `/account/vip/**`, `/account/referrals/**` | the page title (H1) + a card: *"This page shows live DEMO data from the GLOBAL POOL API. This preview build runs without it, so there is nothing to show here."* with **Open the full DEMO environment** (the hosted app) and **API documentation** (the hosted Swagger), and links to the pages that do work in this build (Lobby, Games, How it works, Provably fair, Responsible gaming) |
| `page` + `guests="static"` | pages with a public, static guest view (the published terms): `/promotions`, `/promotions/{daily,rakeback,welcome}`, `/vip`, `/affiliates` | guests keep their static content (their live hooks are disabled without a session, so nothing is sent); only a signed-in mock member — whose own data lives in the API — gets the state |
| `panel` | the live panel of a mostly static page: `/legal/restricted-countries` (the live country list under the written policy), `/security` (platform status + contract facts, `security-center.tsx`) and `/networks` (network status, `networks.tsx`) — wrapped in 4a2ecdb | the static text stays; only the panel is replaced (*"This panel shows live DEMO data …"*) |
| not wrapped | static pages: `/about`, `/official-channels`, `/promotions/terms` | unchanged |

The two links are the hosted DEMO environment of `docs/DEPLOY.md` (`https://global-pool.vercel.app`, API docs
`https://api-production-bf1f910a.up.railway.app/docs`) — constants `HOSTED_DEMO_URL` / `HOSTED_API_DOCS_URL`; when the page is itself served from the
hosted origin the "open the hosted environment" button is not shown (it would only loop). Whether the Vercel preview should instead be wired to the
hosted API (then none of this state is ever seen there) is an **owner decision** (DEPLOY.md).

**Smoke check** (`e2e/default-build-smoke.spec.ts`, skipped unless `E2E_DEFAULT_BUILD=1`): build without `NEXT_PUBLIC_DATA_SOURCE`, serve it with **no API**,
then every wave-2 route must answer **200**, log **no console error**, send **no failed request** and **no wave-2 request** (`/promotions`, `/vip`,
`/referrals`, `/community`, `/public`), and show no "You seem to be offline"; live pages show `data-testid="needs-api"`; a signed-in mock member of a
live page gets the state and sends **no request to the API origin at all** (verify3 runner#8: the DEV MOCK auth provider used to exchange its DID through
`POST /auth/dev/token` on every page and log `ERR_CONNECTION_REFUSED`; `requestDevToken()` in `lib/auth/mock-auth-provider.tsx` now refuses the exchange locally
when `NEXT_PUBLIC_DATA_SOURCE` is not `api`, so a player-authenticated call fails without touching the network; the API-data build still exchanges the token).

```bash
NEXT_DIST_DIR=.next-smoke pnpm --filter @gp/web build        # no NEXT_PUBLIC_DATA_SOURCE
NEXT_DIST_DIR=.next-smoke pnpm --filter @gp/web exec next start -p 3175 &    # and nothing listening on :4000
E2E_DEFAULT_BUILD=1 E2E_BASE_URL=http://localhost:3175 E2E_API_URL=http://localhost:4000 \
  pnpm --filter @gp/web test:e2e -- e2e/default-build-smoke.spec.ts
```

The same wrapper is for crawler runs: a mock build's wave-2 routes are expected to be `needs-api`, never `error`.

## Tests

- `apps/web/test/states.test.tsx` (unit, 54 tests): transport timeouts / network errors / proxy pages / Retry-After,
  the `describeError` matrix, retry policy, `writeErrorText`, `ErrorState` + every module error panel, shell figures,
  the ERR-07 `SecurityWarning` kinds + `isWrongNetwork`, the shell wrong-network state, `/restricted` index states.
- `apps/web/e2e/states.spec.ts` (Playwright, fresh DEV MOCK players): wrong network on desktop (topbar + Switch) and
  mobile (banner), no warning for a foreign wallet, `/restricted` guest, deposit address 503, look-alike token
  warning, withdraw with balances failing, anti-phishing page with the profile failing.
- `apps/web/scripts/qa-states.mjs`: the route × state sweep above.

## Decisions

1. The geo gate request (`GET /compliance/geo`) is treated as bootstrap in the audit and the PUB-22 age gate is
   pre-confirmed in the audit browsers: both are owned and tested by the gates work (`e2e/gates.spec.ts`); the gate
   fails open on an error (the API enforces region / age), so pages are still measured in every state.
2. Timeouts are not retried automatically (20 s, then an error with Try again) — a retry doubled the skeleton time.
3. A failed write never says "nothing was saved / changed" unless the API gave a definite refusal
   (`isOutcomeUnknown`, `writeErrorText`).
4. The shell's wrong-network warning appears only when the member's **own linked wallet** is connected to the site
   on another chain (prompt-free reads), never just because a wallet extension is installed.
5. No owner decision was needed for this work.

## E2E environment for the public pages and the community boards (verify2 runner#3 / runner#4)

- **`e2e/public-b.spec.ts` (contact + recovery forms).** The contact API is rate-limited by design: `CONTACT_THROTTLE_LIMIT` (default **5 posts per client per minute**), plus 3 messages per address and
  10 per client per hour. One full run sends 6 real posts, so the API must be started with **`TRUST_PROXY=true`** (the normal e2e start: every test that posts to the real API presents its own RFC 5737 client
  address in `X-Forwarded-For` via `ownClient()`, so the last submission of the run does not depend on the earlier ones) **or** `CONTACT_THROTTLE_LIMIT=1000` (any value ≥ 10). Without either, the final
  submission shows "You have sent several messages recently" and the run fails. `E2E_DATABASE_URL` (a local `globalpool_<key>` scratch database) clears the e2e messages before a run. The header of the spec
  says the same. `public-status.e2e-spec.ts` on the API side sets `CONTACT_THROTTLE_LIMIT=100000` for its own reasons.
- **`e2e/community.spec.ts` (privacy path).** Must pass on a database seeded with the Docker seed chain, which lists ~20 opted-in DEMO personas on the daily board — more than one page of 15. The spec never
  assumes how many players are listed: the player's row is found by the rank the API reports (`GET /community/leaderboard/me`), checked against the "Your standing" card, then opened by paging
  ("Next page") to the page that holds it. It needs `E2E_DATABASE_URL` (scratch database) because it seeds one settled DEMO win.
- **`e2e/referrals.spec.ts`:** the invite-link tests run signed-out; the "signed-in member writes no cookie and records no click" test uses a DEV MOCK player. **`e2e/pool.spec.ts` / `e2e/games-crash.spec.ts`:** read
  public names from the API, so they only see names for players who opted in (the seeded personas do; a fresh player does not).

## Onboarding-exempt pages: "finish setting up", never an endless skeleton (verify3 runner#0 / truth#0)

A signed-in member who has not onboarded may stay on the public programme pages (`INFO_PAGES`), but their member queries are disabled and a disabled query is `isPending` forever. Those pages render the shared
`OnboardingPrompt` ("Finish setting up your account to see your own … — … open to everyone" + Finish setup → `/onboarding`) instead; skeletons are only for a query that really fetches (`fetchStatus !== 'idle'`) or a profile that is still loading.

| Route | Before | Now |
| --- | --- | --- |
| `/vip` | hero line "Loading your level…" forever; a failed level read looked the same | prompt under the hero + "Finish setup" CTA; "We could not load your level" + Try again on an error |
| `/leaderboard` | "Your standing" = empty grey skeleton (qa-crawler `new-player` @1440 / 768 / 390) | prompt card; "Finish setting up your account to play" in the optional card |
| `/account/vip*`, `/account/referrals/*` | skeleton while the redirect to `/onboarding` is pending | prompt body (the redirect still happens) |
| `/promotions/tournament` | own-rank card skeleton forever when `GET …/tournament/me` fails | `ErrorState` "your rank" + Try again (`you-error`) |
| `/promotions/rakeback` "Show older weeks" | a failed list read said "It may have been applied — check your balance" | "Could not load older weeks. Nothing was claimed." + the cause + Try again (`read-error`) |
| `/winners`, `/affiliates`, `/r/<code>` | audited: no member query behind a skeleton | unchanged (the invite landing is also held behind the 18+ question, see WEB_COMPONENTS.md) |

## Admin consoles: stale data, in-flight dialogs and the default build (wave-3 verify1, fx9)

| State | Rule | Where |
| --- | --- | --- |
| **Stale data** (truth#21) | A failed BACKGROUND refetch keeps the data TanStack Query already holds (v5 sets `isError` and keeps `data`). `QueryView` renders the children as before and puts a `StaleBanner` above them: "Could not refresh — showing data from HH:MM UTC." + **Retry** (`role="status"`, no Retry for 401 / 403, which cannot succeed). The full error panel is for the FIRST load only. An open G2 editor (reason, limits, 2FA code), a decision dialog or any typed draft stays mounted. The inbox (`/admin/approvals`) does the same with the same banner. | `admin-b/primitives.tsx` (`QueryView`, `StaleBanner`), `admin-a/approvals.tsx` |
| **Dialog in flight** (truth#20) | While a dialog's request is in flight, Escape, an outside click / focus move, the close icon and Cancel are ignored (`DialogContent busy`, plus the guarded `onOpenChange` of `ReasonDialog` / `ConfirmWithReasonDialog` / the G3 status dialog), so a failure always lands on the form the person is looking at. If the form is gone anyway (the parent closed or unmounted it), the failure is raised as an error toast, never swallowed. | `ui/dialog.tsx`, `admin-b/reason-dialog.tsx`, `admin-a/four-eyes.tsx`, `admin/games/status-page.tsx` |
| **Which field owns a server error** | By the API error CODE / field, never by words in the message: `STEP_UP_REQUIRED` / `STEP_UP_LOCKED` / `UNAUTHENTICATED`, `details.field === 'mfaCode'` or an `issues` path `mfaCode` → the authenticator-code field; `VALIDATION_FAILED` on `reason` → the reason field; everything else (a "country code" message, a 5xx) → the form alert. | `serverErrorTarget()` in `reason-dialog.tsx` |
| **Default (mock-data) build, `/admin/*`** (runner#10) | No API behind the build: every `/admin` route ends on `/admin/login`, which shows the shared "needs the API" page state (`NeedsApiState`) and mounts nothing that could call the API (it used to fire `GET <api>/health` → `ERR_CONNECTION_REFUSED`: 1 console error + 1 failed request per route). The API-data build is unchanged. | `admin-a/login.tsx`, `e2e/default-build-smoke.spec.ts` |
| **Permission-aware landing** (truth#23) | `/admin/compliance` and `/admin/system` open the FIRST child page the role can open (`SectionIndexRedirect`), the "no permission" page when it can open none, and the Compliance tab row lists only the tabs the role can open. | `admin-b/section-redirect.tsx`, `admin-b/nav.ts` |
| **Honest "people" panels** (S5) | A role without `system.read` is not served the admin list or the live sessions: those panels say "Not shown to your role" instead of "No active sessions". | `admin/system/security-page.tsx` |

Tests: `test/fx9-admin-ui.test.tsx` (static markup + pure helpers), `e2e/fx9-admin-ui.spec.ts` (browser), `e2e/default-build-smoke.spec.ts` (mock build, no API).

### Admin consoles: stale / offline / forbidden refresh (wave-3 verify2, fx13)

| State | Rule | Where |
| --- | --- | --- |
| **403 / 401 on a refresh** (truth#12, security#14) | The data is UNMOUNTED and the full panel is shown ("Your role can’t open this page" / "Your admin session has ended"), without Retry. Only a 4xx-other / 5xx / network failure keeps the data under a `StaleBanner`. A "Live · refreshed" label is replaced by "Not live: the last refresh failed · data from HH:MM". | `admin-b/primitives.tsx` (`QueryView`, `liveState`, `liveCaption`), `admin-a/approvals.tsx` |
| **Offline** (truth#13) | A first load that TanStack has paused (`fetchStatus: 'paused'`) shows `OfflinePanel` ("You are offline"); a paused refresh keeps the data with "You are offline — showing data from HH:MM. The figures may be out of date until the connection is back."; the admin shell also shows `AdminConnectionBanner` ("check the request list or the audit log before you send it again"). Back online, the banner and the "Live" label recover by themselves. | `QueryView`, `admin-a/connection-banner.tsx`, `admin-a/shell.tsx` |
| **A write with no answer** (truth#1) | "We did not get an answer, so this may already have been applied. Check the request list or the audit log before trying again." — never "Nothing was changed" unless the API gave a definite 4xx. The form keeps the typed reason and the category; a retry reuses the same idempotency key. | `admin-b/reason-logic.ts` and every admin dialog |
| **Double submit** (truth#5) | One request per confirmation; a second click / Enter during or after it does nothing; no error toast next to the success toast. | `ReasonDialog`, `ProposalDialog` |
| **No permission for the section** (runner#5) | The page says "Your role can’t open this page" and offers nothing to click: no header actions, no tab row. | `GamesHeader`, `AffiliatesHeader`, `MarketingHeader` |
| **A detail that opens elsewhere** (truth#14) | Focus moves to the named detail region (and it scrolls into view); the automatic first selection does not steal focus. | `RevealRegion` |

Tests: `test/fx13-admin-ui.test.tsx` (markup + pure helpers), `e2e/fx13-admin-ui.spec.ts` (browser: double click, 500 / 422 / 403, offline, keyboard walks, layout at 4 widths, stale G2 draft).

### Admin consoles: dialogs, offline lists and honest defaults (wave-3 verify3, fx15)

| State | Rule | Where |
| --- | --- | --- |
| **Dialog while the page refreshes** (runner#0) | A form in a dialog is re-initialised when the dialog OPENS only. A 15 s refresh that changes a card, a rebuilt `initial` object or a new `entries` array never clears the typed reason, the authenticator code or the chosen game / action. | `admin-b/use-open-reset.ts`, `admin/games/status-page.tsx` and the geo / chain / system proposal dialogs |
| **A rule the client already knows** (truth#10) | The confirm button is disabled with the sentence printed in a strip right above the footer buttons, outside the scrolling body (`blockedBecause`); a rule found at submit time is a `PreflightError` shown on the form and the typed code stays. Never an `ApiRequestError` built in the browser, never a cleared code for a request that was not sent. | `admin-b/reason-dialog.tsx`, `admin-b/reason-logic.ts` |
| **Offline at first load, a list page** (truth#5) | `QueryView`: "You are offline" (no skeleton forever); a failed or paused refresh keeps the rows under the banner. Events, Transactions and Failed transactions and their detail drawers follow the same rules as every other admin page. | `admin/blockchain/{events,transactions,failures}-page.tsx` |
| **A chart** (truth#3) | A `role="img"` chart has a table twin with the exact value of each bucket, next to it, visually hidden. | `ChartTwinTable` |
| **A request whose requester is gone** (power#3) | "Requester disabled" / "Requester lost permission" notice; Approve disabled, Decline / Reject available; the inbox row says "decline only". | `RequesterNotice` + every request card |
| **The global games switch is off** (power#2) | Banner + "Accepting new bets · 0" + "Paused by the global switch · N" + per-title "Paused · global switch"; no per-title pause offered. | `admin/games/{list,status}-page.tsx`, `GlobalSwitchNotice` |
| **No permission for a page of an open group** (truth#6) | The page names itself and its own permissions, and says the role can open other pages of the group. | `admin-a/no-access.tsx` |
| **The API has not answered about the environment** (truth#13) | "Environment —", no version: nothing is assumed. | `admin-a/shell.tsx` (`envLabelFor`) |
| **A read denial** (runner#6) | "Your role can't open this page … Ask a Super Admin for the permission if you need it." — no "Nothing was changed". | `admin-b/primitives.tsx` (`errorText`) |
| **A public feed that failed** (runner#4) | `ErrorState` (inline) with Try again and the 429 countdown in both home strips; no skeletons forever. | `components/home/activity.tsx` |

Tests: `test/fx15-admin-ui.test.tsx` (+ `admin-chain`, `admin-games`, `admin-compliance`, `admin-growth`), `e2e/fx15-admin-ui.spec.ts` (browser: the G3 dialog across a refresh, keyboard-only decision and export walks, offline chain pages, phone cards, the global switch, a disabled requester, the real 429).

### Admin consoles: hidden fields, locked pages and text refusals (wave-3 verify4, fx17)

| State | Rule | Where |
| --- | --- | --- |
| **A field the API left out for this role** (security#6 / #7) | A `null` handle, reason, actor, source address or delivery count is a dash with a screen-reader name ("Reason: not recorded, or not shown to your role"), never "null", an empty cell or an error; where the reason is a permission the page says which ("Handle shown only with the personal-data permission"); the feed explains the dash once. Rows are never dropped. | `admin-a/audit.tsx` (`Dash`, `DispatchCounts`, `AUDIT_DASH_NOTE`), `admin/compliance/exclusions-page.tsx` (`PlayerCell`) |
| **A search the role may not use** (security#6) | The register search is by GP- id only without `users.pii.read`: a typed name is not sent, the page says so, and the whole list stays on screen (never an empty result that looks like "not in the register"). | `searchTermFor()` |
| **A direct 403 on a page** (runner#12) | "Your role can’t open this page" + the page's own permission list in the words of `/admin/no-access` ("Needs all of: aml.read rg.read"); no Retry, no data. A role that holds the page's permissions is shown the API's own list ("Missing for this request: …"), else nothing is claimed. | `admin-b/primitives.tsx` (`QueryError`, `ForbiddenNeeds`), `admin-a/nav-config.ts` (`lockedPageNeeds`, `needsLines`) |
| **A case the caller cannot decide** (security#11) | An open KYC case says "your role can view it and not decide it" and offers no decision button; "Decided" is said only of a decided case. | `admin-b/compliance/kyc-pages.tsx` |
| **A text the server refuses** (security#0) | The reason (the API's own sentence) sits under the field — live while typing, from the saved version's `public_text` finding, from a 400 on create / save — and the submit button stays enabled: the server answers 400 `PUBLIC_TEXT` on the dialog, which stays open with the typed reason. | `admin/marketing/forms.tsx`, `workspace.tsx` |
| **KPI tiles on a phone** (runner#5) | The title wraps, the caption breaks between words, nothing is cut with an ellipsis. | `KpiTile`, `GrowthKpi`, games `StatTile` |

Tests: `test/fx17-admin-ui.test.tsx` (markup + pure helpers + source scans), `e2e/fx17-admin-ui.spec.ts` (browser: marketing text, the register as the Read-only auditor and as Compliance, the audit feed as Finance, the KYC detail as Support and Compliance, a direct 403 as Support, the KPI tiles of every console page at 390 px).

