# apps/web — components & shell (quick reference)

Package `@gp/web` (Next.js 15 App Router · React 19 · Tailwind CSS v4 · Radix via `radix-ui` · lucide-react ·
TanStack Query · react-hook-form + zod · sonner). Visual catalogue of every component and state:
**`/design-system`**; live responsive shell: **`/design-system/shell?auth=guest|member&state=default|wrong-network|restricted`**.

```bash
pnpm build:packages                      # tokens + shared dist (once after install)
pnpm --filter @gp/web dev                # http://localhost:3000
pnpm --filter @gp/web typecheck | lint | test | build | start
pnpm --filter @gp/web visual             # Playwright screenshots → apps/web/test-results/visual/ (server must run)
```

## Conventions

- Imports use `@/…` (`src/`). `cn()` (`@/lib/utils`) is a token-aware tailwind-merge — use it for every className merge.
- Only token classes exist (`bg-surface-default`, `text-text-secondary`, `text-h3`, `text-number-m`, `rounded-lg`, …).
  Breakpoints: `tablet:` 768 · `lg:` 1024 (Tailwind default) · `laptop:` 1280 · `desktop:` 1440. `rail:` = sidebar is
  in its 72 px rail (forced or automatic 1024–1279).
- Money: pass **decimal strings** (`'9215.30'`) — formatting goes through `@gp/shared/money` (`formatUSDT`), never floats.
- **Touch targets (verify3 runner#3 / truth#7):** button sizes are S 32 / M 40 / L 48 px. On the wave-2 pages every S / M button (and `TabsTrigger` chip, `IconButton`) carries `max-tablet:min-h-11` (+ `max-tablet:min-w-11` for icon buttons) so it is 44 px below 768; a standalone terms link uses `min-h-11 tablet:min-h-6`; a link INSIDE a sentence is exempt. Unit guard: `smallTouchTargets()` in the vip / referrals / promotions tests; browser guard: `e2e/fx6-wave2.spec.ts` measures every control at 390.
- DEMO: every DEMO value carries `<DemoBadge>`; pages inside the shell get the pinned `<DemoBar>` automatically
  (`NEXT_PUBLIC_DEMO_MODE` ≠ `false`). Countdowns derive from absolute ISO times; `demoNow` only for DEMO clocks.
- Server vs client: files under `components/ui` without `'use client'` (Button, Badge, Card, Table, Skeleton, Avatar,
  EmptyState, DemoBadge) work in Server Components. Don't pass event handlers from server components.

## Layout & routes

| Path                                 | Purpose                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------- |
| `src/app/layout.tsx`                 | html/body, Inter (`@fontsource-variable/inter`) + Geist Mono (`geist`), `<Providers>` |
| `src/app/providers.tsx`              | QueryClient, `AuthProvider`, `TooltipProvider`, `Toaster`                             |
| `src/app/(app)/layout.tsx`           | casino shell for all player pages — put new pages in `(app)/…`                        |
| `src/app/(app)/page.tsx`             | **Homepage / public lobby (PUB-01, MOB-03)** — see “Homepage” below                   |
| `src/app/(auth)/layout.tsx`          | focused pages without the shell (onboarding, 2FA, admin sign-in)                      |
| `src/app/design-system/…`            | kitchen sink + shell preview (noindex)                                                |
| `src/components/shell/nav-config.ts` | `ROUTES`, `PRIMARY_NAV`, `ACCOUNT_NAV`, `TAB_NAV` — every href is a built page (unit-tested) |
| `src/app/(app)/legal/[doc]`, `/support`, `/promotions` | DEMO summaries behind consent / KYC / footer / bonus links (`components/legal/*`) |
| `src/app/(app)/promotions/**` | Promotions (PROMO-01…05, DEMO credits): hub `/promotions`, `/promotions/{daily,rakeback,tournament,welcome}`; the full terms — welcome offer, daily reward, rakeback / cashback and the weekly tournament, all typed from `@gp/shared/promotions` — live at `/promotions/terms` (`components/legal/support-promotions.tsx`, verified against fx3's rewrite in verify2; `components/promotions/*`, `lib/api/promotions.ts`; see PROMOTIONS.md) |
| `/vip` · `/account/vip/**` | VIP Club (PUB-10 public programme, USR-V1…V4 member pages, DEMO credits; `components/vip/*`, `lib/api/vip.ts`; see VIP.md). The sidebar's VIP item is also active on `/account/vip/*` (`NavItem.match`) |
| `/affiliates` · `/account/referrals/**` · `/r/[code]` | Referral / affiliate programme (PUB-11 public page + calculator, USR-R1…R5 member pages: overview `/account/referrals`, `/statistics`, `/invited`, `/earnings`, `/payouts`; DEMO credits; `components/referrals/*`, `lib/api/referrals.ts`; see REFERRALS.md). `/r/<code>` is the invite landing (code shown, saved in the `gp_ref` cookie, removable; **nothing is written and no click is counted for a signed-in member with a finished account, a restricted-region visitor, an under-18 answer, or a browser without an 18+ confirmation (a guest and a member who is still onboarding answer the 18+ gate first)** — `captureDecision()`; it states what is stored and what the inviter can see); the sign-up form shows it in an editable "Referral code (optional)" field. The member's invite link is rebuilt from `window.location.origin` when the API hands out its localhost default (`lib/referrals/invite-link.ts`). Payout copy says what is true in this build: a request reserves its amount and two admins review it in the DEMO admin console (an approval only marks it approved), nothing is paid because payout execution is disabled, and a request can be cancelled only while it is Requested. The sidebar's Affiliates item is also active on `/account/referrals/*` |
| `/winners` · `/leaderboard` | Community boards (PUB-05 Winners Hall · PUB-06 Leaderboard): real settled results only, names by opt-in; `components/community/*`, `lib/api/community.ts`; see COMMUNITY.md. Sidebar "Winners" + "Leaderboards", footer Promo column; the opt-in card lives in Account → Notification preferences |
| `/about` `/security` `/status` `/official-channels` `/how-it-works` `/networks` `/faq` `/contact` `/maintenance` `/account-recovery` `/reset-password` | real public pages — see "Public information, legal, status & error surfaces" below |

## Auth — `@/lib/auth` + `@/components/auth/*`

`useAuth()` → `{ mode: 'privy'|'mock', status: 'loading'|'guest'|'member', user, profile, syncing, signIn(), signUp(),
signOut(), openAuth(view?, { next }), getAccessToken() }`. `profile` is the API `GET /me` view (`MeProfile` in
`@/lib/api/auth`: handle, emailMasked, `onboardingRequired`, `security.antiPhishingCode`, `isDemo`, …).

- **One GLOBAL POOL flow for sign-in and sign-up** (owner decision #3): `<AuthDialog>` (split dialog over the dimmed
  lobby ≥ 1024, single pane 768–1023, full-height bottom sheet with sticky CTA < 768) drives Privy **headlessly**
  (`useLoginWithEmail` email → 6-digit code, `useLoginWithOAuth` Google / Apple, `useLoginWithSiwe` browser wallet;
  WalletConnect-style wallets open Privy's themed modal). Routes: `/sign-in`, `/sign-up`, `/verify` (lobby behind,
  `?next=` honoured, URL follows the step). Open it from anywhere with `useAuth().signIn()` / `openAuth('sign-up', { next })`.
- **DEV MOCK** (no `NEXT_PUBLIC_PRIVY_APP_ID` or `NEXT_PUBLIC_PRIVY_MOCK=true`): the same dialog; no email is sent — any
  6 digits work (`000000` simulates a wrong code). `nova.k@example.com`, Google, Apple and wallets sign in as the seeded
  DEMO player **@nova.k** (`did:privy:demo-nova-k`); any other email is a NEW player (deterministic DID) who must
  onboard. `getAccessToken()` exchanges the mock session for a real DEV token via `POST /auth/dev/token` (cached in
  localStorage `gp.devMockToken`, so one browser = one API session) — **only in an API-data build** (`NEXT_PUBLIC_DATA_SOURCE=api`): the default build has no API behind it, so `requestDevToken()` refuses locally, a
  player-authenticated call fails without a request and the page logs no `ERR_CONNECTION_REFUSED` (verify3 runner#8; `e2e/default-build-smoke.spec.ts` asserts zero API requests for a signed-in mock member). Session: localStorage `gp.devMockSession`.
- **The welcome offer card** (side panel `BrandPanel`, dialog `CompactOffer`) is shown only where promotions are available: `useWelcomeOfferAllowed()` = the location check answered "permitted" and no "I am under 18" answer in this
  session (`welcomeOfferAllowed()`); a restricted-region / under-18 / not-yet-answered visitor sees the logo, trust points and 18+ footer, never the offer (sign-in routes themselves stay open — verify3 truth#9).
- **Session layer** (mounted by `AuthProvider`, nothing to add in pages): registers the player token provider for
  `apiRequest()`, runs `POST /auth/session` once per login then `GET /me`, redirects members with
  `onboardingRequired` to `/onboarding?next=…` (exempt: `/onboarding`, `/restricted/*`, `/legal/*`, `/sign-*`, `/verify`,
  `/2fa/*`, `/responsible-gaming`, `/support`, `/admin`, `/design-system`), signs out after
  `NEXT_PUBLIC_IDLE_TIMEOUT_MINUTES` (default 30, `0` = off) or when any player query/mutation fails with 401
  `UNAUTHENTICATED`, then shows **AUTH-20** `<SessionExpiredDialog>` ("Sign in again" returns to the same page), and
  shows **AUTH-21** `<NewDeviceDialog>` for `GET /auth/new-device-alerts` (never auto-opens for seeded DEMO accounts).
- **Player caches** (`src/lib/api/player-cache.ts`): player query keys are not scoped by user, so sign-out / expiry /
  sign-out in another tab removes every player prefix (`clearPlayerData`), and every financial or RG write calls
  `invalidatePlayerFinancials()` (wallet, pool/me, account, history, rg, me, auth balances + account-status). Admin
  sign-out / idle expiry removes `['admin']` and `['admin-b']` (`clearAdminData`). `?next=` goes through `safeNext()`
  (`safeAdminNext()` in the admin console): no control characters / whitespace / backslashes, same origin only, and
  the normalised path must still start with a single `/` (dot segments such as `/.//host` are refused).
  Signing out (or another account taking over the tab) also remounts the player UI below the session layer once the
  old data is gone, so `keepPreviousData` observers never show the previous player's rows (not on `/admin/*`).
  **Per-player browser storage** (P4-R38b, `src/lib/auth/player-storage.ts`): ONE registry lists every player-scoped key
  (`gp.withdrawDraft`, `gp.roulette.lastBets`, `gp.stepUp.*`, `gp.newDeviceDismissed`); the session layer clears it in the
  same place as the query data — member → guest and a DID change (`identityChange()`) — BEFORE the remount, so the
  remounted screens read empty storage (A's withdrawal address / amount / idempotency key, last roulette bets and step-up
  token never reach B). The tab's storage is also stamped with the signed-in account (`gp.playerStorageOwner`): if it
  still belongs to another account (B signed in from a second tab and this one was reloaded, no sign-out ran here),
  `claimPlayerStorage()` empties it and remounts. Device-level keys (18+ confirmation, location override, sidebar, DEV MOCK
  session, admin session) are listed in `DEVICE_STORAGE_KEYS` and kept. A new storage key must be classified in one of the
  two lists — `test/closeout-pass4-web.test.tsx` scans `src/` and fails otherwise. Known residual: a response that
  arrives AFTER the sign-out (a Pool Roulette spin that was in flight) can still write its bet slip once the clear has run;
  that slip (bet types and amounts only) would be offered to the next account on the same tab as "Repeat" — it is removed
  at the following sign-out or account switch.
- **Onboarding-gated player queries** (`usePlayerDataReady()`, `src/lib/api/player-ready.ts`): wallet, history and
  Global Pool member queries wait until `GET /me` has answered and stay off while a member who still has to onboard is
  about to be redirected (exempt pages such as `/responsible-gaming` keep them on); RG / 2FA / account-status are open
  before onboarding. Money writes classify failures with `writeOutcome()` (`lib/api/client.ts`): `unknown` keeps the
  intent (same idempotency key) locked even when a retry is refused before the key lookup (429, 401, policy 403),
  `already_used` = IDEMPOTENCY_CONFLICT, `refused` = nothing was booked.
  Chrome that is on every page uses the strict `playerOnboarded()` / `usePlayerOnboarded()` (no exempt pages: member +
  profile answered + onboarding done) — the shell's balance pill, unread count and entries chip (`shellMemberData()` in
  `shell/app-shell.tsx`; "—" instead of a skeleton for a member who still has to onboard), the homepage's member data and
  every `lib/api/account.ts` query (`/kyc/application`, `/transactions`, `/deposits`, `my-entries`, …; P3-Q12). A member
  who still has to onboard therefore triggers no 403 ONBOARDING_REQUIRED.
  After sign-in the dialog lands via `postSignInLanding()` (`components/auth/landing.ts`): onboarding first; with
  gaming paused by the account gate (self-exclusion / break, suspension, region, gaming hold) a gambling destination
  becomes the matching `/restricted/*` page, while withdraw / wallet / history / account / RG destinations are kept.
  That landing only covers the dialog's own Continue / X buttons, so the session layer also runs an **account-gate
  guard** (`gateGuardTarget()` in the same file; P3-Q15): a signed-in, onboarded member whose gaming is paused by a break /
  self-exclusion, suspension or gaming hold is moved from the lobby (`/`) to the matching `/restricted/*` page however
  they got there — Escape or an outside click on the dialog, the topbar's Sign in, opening `/sign-in` while signed in,
  an OAuth return, the Privy wallet modal. It waits while the dialog is open, decides on a fresh
  `GET /auth/account-status` (a failed check lets the page render — the API still refuses gaming) and leaves a
  restricted REGION (the lobby's PUB-01 variant), a withdrawals-only hold and every page that renders its own pause
  (Global Pool, games, deposit) alone.
  The lobby's member CTAs ("Add entries", "Enter round", "Participate" — `home/member-cta.tsx`) follow the same status
  (P4-Q15b, `homeGamingState()`): **neutral and disabled ("Checking your account…") while `GET /auth/account-status` has not
  answered**, disabled with a plain note for an account whose gaming is paused, a link only when gaming is open; a failed
  status check keeps the documented behaviour (page renders, API refuses). Guests, the mock data source and the dev
  `?state=` preview are unchanged.
  Writes whose response is lost (`isOutcomeUnknown()`) are shown as "couldn't confirm" and retried with the same key.
- **Onboarding** `/onboarding` (`<OnboardingScreen>`): handle, country (prefilled from `GET /compliance/region`), date of
  birth (18+), consents never pre-checked (Terms + Privacy · 18+ + jurisdiction · optional marketing) →
  `POST /auth/onboarding`. Errors: taken handle, `GEO_RESTRICTED` (no bypass hints).

### Step-up 2FA — `useStepUp()` / `<StepUpDialog>` (`@/components/auth/step-up`)

```tsx
const { requestStepUp } = useStepUp();
const step = await requestStepUp({
  purpose: 'withdrawal',                       // 'withdrawal' | 'whitelist_change' | 'security_settings'
  title: 'Confirm withdrawal WD-20931',        // optional
  description: 'Enter the code to send 1,500.00 USDT.', // optional
  summary: <KeyValueBox>…</KeyValueBox>,       // optional — what is being confirmed (amount, address, fees)
  confirmLabel: 'Confirm withdrawal',          // optional
});
if (!step) return;                             // cancelled
await apiRequest('/withdrawals', { method: 'POST', body, stepUpToken: step.stepUpToken });
```

AUTH-08 states: anti-phishing code (from `/me`), authenticator code or backup code, wrong code (attempts left from the
API), 15-minute lock with a countdown to the real `lockedUntil`, "Set up two-step sign-in first" (links to
`/2fa/setup?next=<this page>`) when 2FA is off. The token is single-use, 5 min, bound to session + purpose.
Pages: **`/2fa/setup`** (AUTH-07: QR + setup key → TOTP confirm → 10 backup codes, Finish disabled until "I've saved my
backup codes" is ticked; `?next=` returns to the caller) and **`/2fa/challenge?purpose=…&next=…`** (page version;
the next page reads the token once with `consumeStoredStepUp(purpose)`).

### Wallet connect & verification — `useWalletConnect()` (`@/components/auth/wallet-dialogs`)

`const { openConnect, openVerify } = useWalletConnect()` — **AUTH-09** `<ConnectWalletDialog>` (list · WalletConnect
QR · connecting · rejected · wrong network → "Switch to Arbitrum" · success) then **AUTH-10** `<VerifyWalletDialog>`
(human-readable message, "No transaction / No gas · 0.00 / Can't move funds", 10-minute nonce with live countdown,
success record · rejected · expired nonce). Privy: browser wallets via EIP-1193 + `useLinkWithSiwe`; other wallets
via Privy's link-wallet modal. After a successful link the session is re-synced (`POST /auth/session`) and `auth`,
`me`, `wallet`, `wallets` queries are invalidated. DEV MOCK uses a DEMO wallet and a neutral "Mock wallet" pop-up.

### Account gate & restricted pages (AUTH-18)

`GET /auth/account-status` (`authApi.accountStatus()`) → `{ gate: ok|onboarding|suspended|self_excluded|region|
under_review, restrictions[{type, since, reference}], paused{gaming,deposits,withdrawals}, selfExclusion, region }`.
`routeForGate(gate)` and `restrictedRouteFor(apiError)` map to **`/restricted/suspended · under-review ·
self-excluded · region`** (`/restricted` picks the right one). Withdrawals stay available unless an AML freeze applies
(`withdrawals_frozen` → gate `under_review`: the page lists withdrawals as paused and leads with Contact support).
Every sentence about withdrawals / deposits on these pages is composed from the account's own flags in `copyFor()`
(P4-COPY-a): with `paused.withdrawals` (a freeze combined with a suspension, break, self-exclusion or region) no variant
says "withdraw at any time" / "you can still take it out" / "can be withdrawn" — the withdraw entry leaves "What still
works" and "Withdrawals" joins the paused list; with `paused.deposits` the review page no longer promises that pending
deposits are "credited when confirmed" (it points to support instead — what happens to a transfer already sent during a
pause is an open owner decision, R03). `regulatoryCopy()` (ERR-05) takes the same flag as `ctx.withdrawalsPaused`.
**Every** other withdrawals / funds statement on these pages is composed from the same flag too (P5-COPY-a): the balance
card's Available hint ("Usable for withdrawals now" ⇄ "Withdrawals are on hold", `availableHint()`), the region body
("Your account and funds are not affected." ⇄ "Your balance stays in your account, but withdrawals are on hold" — in
`copyFor('region')` and in `regulatoryCopy('region' | 'licence')`), the self-excluded help card (since verify3 truth#2 it
no longer promises a support team that "explains the hold" or "helps you withdraw": independent helplines + the DEMO note), the decorative status card in the hero (never a mint "Withdraw …"
lookalike next to the disabled button), the shell's region banner (`<ShellOverride withdrawalsPaused>`: "Withdrawals are
on hold" + Contact support instead of "withdraw funds"; the account dashboard's own restricted banner, `restrictedBannerBody()`,
does the same), and the failed-status error (`AccountStatusError`, which cannot
know the hold and so only says that a failed read does not change the balance). The unit test renders `RestrictedView`
for all four variants × withdrawals frozen alone / + deposits blocked / + gaming blocked / + suspended / + break and
asserts that no rendered text claims withdrawals or funds are available (`test/closeout-pass5-web.test.tsx`;
`e2e/web-closeout-pass5.spec.ts` does the same in the browser, banner included). A disabled withdraw button is shown
as unavailable, not a claim.

**The other region surfaces follow the same rule (P6-GEO / P6-BAL).** One reader — `useWithdrawalsState()` /
`byWithdrawals()` (`components/compliance/withdrawals-state.ts`, re-exported by `wallet/account-pause`) — turns
`GET /auth/account-status` into `open` (a guest, or a member whose status says no hold) · `held` (`paused.withdrawals`) ·
`unknown` (a member whose status has not answered: pending or failed). Wording that would promise withdrawals is
composed from it everywhere it can be read: **`open` keeps the original text, `held` says "Withdrawals are on hold" and
leads with Contact support, `unknown` promises nothing** (no "withdraw", no "funds are not affected", no Withdraw CTA).
Covered: the PUB-21 interstitial (alert, body, the Withdraw button / "Withdraw your balance" row, the sticky mobile
caption), `regulatoryCopy()` via `ctx.withdrawalsPaused` / `ctx.withdrawalsUnknown`, `<RegulatoryState>` /
`<RegulatoryNotice>` / `<RegulatoryGuard>` (they read the state themselves unless the caller states `withdrawalsPaused`,
which then wins — so deposit-flow, participate-flow and `/compliance-preview` need no change), the shell's region banner
(`regionBannerText()`; `ConnectedShell` reads the status itself while the banner is shown when the page's
`<ShellOverride>` — pool-hub, game pages — does not pass `withdrawalsPaused`, so a normal page costs no extra request),
the lobby's restricted variant (`HomeView.withdrawals`: "Your funds stay yours" card, the "Enter round" caption, the
region FAQ), the dashboard Available card (`composition()`: "…withdrawable now" ⇄ "Withdrawals are on hold" ⇄ "Usable
for entries"), the dashboard KYC footnote, the KYC intro footnote, the close-account hint and the RG finance
withdrawals empty state. Unit: `test/closeout-pass6-web.test.tsx` (every gated route × guest / member without a hold /
frozen member / unread status, plus the callers above); browser: `e2e/web-closeout-pass6.spec.ts` (API behind
`TRUST_PROXY=true GEO_COUNTRY_HEADER=x-country`, the freeze shown through a stubbed `GET /auth/account-status`).

**No support desk, no review queue, no response time (verify3 truth#2 / fx7).** `/contact` and `/support` say that in this DEMO build nobody reads the contact form and there is no
live chat; every page that used to promise otherwise now says the same in the same words — `DEMO_SUPPORT_NOTE` / `DEMO_NO_REPLY_NOTE` (`components/info/demo-support.ts`: *"DEMO build: nobody reads the contact form, there is no live chat
and no review queue — use the status and account pages."*). Removed: the home FAQ's "Live support 24/7 … first reply under 2 minutes", its `?chat=1` button and "usually under 4 hours" AML time; `restricted.tsx`'s "usually 2 business days",
"appeal within 30 days", "usually finished within 48 hours", "Live chat usually answers in under 5 min · email within 24 h", "Chat with support" and the "keep their expiry date plus the review time" line (a welcome bonus that is not finished by
its expiry time **still expires during a hold** — `WelcomeService.sweep()`). New copy must not reintroduce a response time, an appeal window, a staffed chat or a review SLA; the generic "Contact support" links that remain are an owner
decision (relabel while no inbox is read, or keep) and are listed in the report. The unit guard is `test/fx7-wave2.test.tsx` (`SUPPORT_PROMISES`).

QA: `/auth-preview?show=<state>` (dev / `NEXT_PUBLIC_STATE_PREVIEW=true` only) renders every dialog state with DEMO
fixtures; `node scripts/auth-qa.mjs` screenshots them at 1440 / 390; e2e: `e2e/auth.spec.ts`.

**QA crawler** (`apps/web/scripts/qa-crawler.mjs`, run it against your own stack — its header has the full recipe): every
route × guest / nova / new-player / four admin roles × 1440 / 390; exit code 0 = clean, 1 = a finding. It reads the DEMO
admin credentials from `E2E_ADMINS_FILE` (default the shared `apps/api/.dev/demo-admins.json`, as for
`e2e/integration/_journey.ts`), writes to `QA_CRAWL_OUT` (default `test-results/visual/qa-crawl`) and is told whether the
build has the state-preview pages with `STATE_PREVIEW=true` (default off). By design, and listed under "By-design
findings" in `summary.txt` instead of counted (`scripts/lib/crawler-policy.mjs`, unit-tested): the 404 of `/auth-preview`
and `/compliance-preview` while the preview flag is off, and the ERR-02 specimen texts + skeleton gallery of
`/design-system/**`. API request failures that are **expected for the identity** — a 401 / 403 for a guest, a never-onboarded
player's `ONBOARDING_REQUIRED` on the games pages, an admin role without the permission for an `/admin/…` page
(`classifyNet`) — are listed in `summary.txt` (marked "[expected for role]") but **not counted toward the exit code**, so a
clean run exits 0. Everything else — page errors, console errors, overflow, every other failing request, dead links, and
every check on every real page — stays strict. The preview flag is a statement about the build, not something the crawler
can see: a wrongly "on" flag makes the preview 404s count (a false alarm), a wrongly "off" flag on a build that HAS the
previews could excuse a genuinely broken preview route, so compare "state preview on|off" in the "By-design findings"
heading of `summary.txt` with the build under test.

### Compliance gates — PUB-21 · PUB-22 · ERR-05 (`@/components/compliance/*`)

A courtesy layer over the server-side rules: the API decides the location (`GET /compliance/region` · `/compliance/geo`)
and refuses every gaming / deposit request from a restricted country (451 `GEO_RESTRICTED`), so the web never is the
control. No VPN / proxy / bypass hints anywhere (Figma decision #26 keeps one explicit "please don't use a VPN or proxy").

- **`<ComplianceGate>` + `<GateContent>`** (mounted in `app/(app)/layout.tsx` around / inside `AppShell`) — per render
  `gateView()` (pure, unit-tested) picks: `geo` → **PUB-21 `<GeoBlockInterstitial>`** INSTEAD of shell + page (no
  sidebar / tab bar) on gaming & financial pages (`isGeoGated`: `/games`, `/pool`, `/promotions`, `/favourites`,
  `/recently-played`, **and (verify2 privacy#2 / truth#5) the wave-2 programme pages that carry play / sign-up / invite / claim CTAs: `/vip`, `/account/vip/*`,
  `/affiliates`, `/account/referrals/*`, `/r/<code>`, `/winners`, `/leaderboard`** (the same `isAgeGated` list: an "I am under 18" visitor is sent to the exit
  page from them too; `/legal`, `/status`, `/about`, `/security`, RG and support stay open), `/wallet/deposit` — NEW deposits only: the `?ref=DP-…` tracker of a deposit already sent stays open,
  read from the query string by a Suspense-wrapped probe); `hold` → skeleton while the decision loads on such a page — and, on
  `/wallet/deposit`, until the probe has read the query string, so a cached restricted decision never flashes the
  interstitial over the tracker (`geoGateWaitsForQuery`) (no gaming UI first;
  an unreachable API shows the page — the server still refuses); `age` → **PUB-22 `<AgeGateDialog>`** (modal ≥ 768,
  bottom sheet < 768; no close icon, Esc / outside ignored) for guests on gambling surfaces (`isAgeGated` = `/` + the
  geo-gated pages) without a valid confirmation; `exit` → `/age-restricted` after "I am under 18" (this browser session).
  Always open: withdraw, wallet, history, account, RG, legal, support, sign-in/up, onboarding, `/restricted/*`, admin.
- **What a page can ask the gate:** `useGateView()` (`compliance-gate.tsx`) = the decision of this render (`page` · `hold` · `geo` · `age` · `exit`);
  `useGeoPermitted()` (`use-geo.ts`) = `true` / `false` / `null` (not answered) — a public page shows a Play / sign-up CTA only for `true`.
  `holdsForAgeGate(path)` (`routes.ts`): `/r/<code>` is HELD (not mounted behind the 18+ modal) until the visitor answers, so no invite click is recorded and
  no `gp_ref` cookie is written for a visitor who has not confirmed (or who is under 18). While the geo decision loads, gated pages are held too.
- **Members who finished onboarding** never get the browser age gate: the onboarding `ageConfirmed` consent is authoritative (a member who still
  needs consents is sent to `/onboarding` by the session layer). The age question waits while the sign-in dialog is open.
  **Exception (verify3 privacy#0):** the programme pages that stay open before onboarding (`onboardingExempt`: `/vip`, `/winners`, `/leaderboard`, `/affiliates`, `/promotions*`, `/r/<code>`) are age-gated
  surfaces too, and a signed-in member who has NOT onboarded has no recorded 18+ consent there — `ComplianceGate` passes `onboarding: true` to `gateView()` (profile answered, `onboardingRequired`, path exempt) and treats them like a
  guest: the modal, the held `/r/<code>`, the exit page after "I am under 18" (no "Already a member? Sign in" line — `onSignIn` is omitted for a member). The invite landing additionally asks `captureDecision()` for a browser 18+
  confirmation (`readAgeConfirmation()`, input `ageConfirmed`) before it writes `gp_ref` or POSTs the click (`skip` / `age_unconfirmed` otherwise).
- **Memory** (`storage.ts`, every access in try/catch — blocked storage means "ask again", never "skip"): first-party
  cookie `gp_age_ok=<epoch s>.<country>` (30 days, SameSite=Lax, Secure on https) mirrored in localStorage `gp.ageGate`;
  "under 18" in sessionStorage `gp.ageGate.under18`. QA scripts that screenshot guest gambling pages pre-set the cookie
  (`context.addCookies([{ name: 'gp_age_ok', value: '<epoch>.PT', url }])`) — the same state a visitor has after Enter:
  `scripts/lib/age-gate.mjs` `presetAgeGate(context, BASE)` (crawler, home / visual / games QA scripts) and, for the
  journeys, `test` / `presetAgeGate()` from `e2e/integration/_journey.ts` (auto fixture on every page context).
- **PUB-22 form** `<AgeGateForm>`: Yes / No radios (neither selected), country of residence prefilled with the detected
  country and checked by the API (`?declared=`), jurisdiction checkbox (never pre-checked), licence notice, Terms /
  Privacy / RG / Restricted countries, Leave + Enter (`ageGateAction()`: Enter only after Yes + the box for a permitted
  country; No → Continue → exit page). Exit page `<AgeRestrictedPage>` (`/age-restricted`): help organisations, note for
  parents and carers, "Leave GLOBAL POOL", no casino navigation.
- **PUB-21** `<GeoBlockInterstitial decision>`: region banner, focused top bar (Sign up disabled), detected region (+ DEMO
  badge for a DEV override, "Checked at … UTC", "Wrong location? Tell support"), what still works (guest: "Log in to
  withdraw" → sign-in dialog → `/wallet/withdraw`; member: "Withdraw funds", entries & history), support, restricted
  countries, licence information, locked-tiles preview, sticky withdraw CTA < 768. Page version: `/region-unavailable`.
  The withdraw wording is composed from the withdrawals state (see "Account gate" above): for a member with a
  withdrawals hold the alert, body, button, list row and mobile caption name the hold and lead with Contact support; for
  a member whose status is not read yet nothing about withdrawing is said or offered.
- **ERR-05** one set for every regulatory block — `regulatoryCopy(kind, ctx)` (`region · licence · kyc_required ·
  self_excluded · cooling_off · age`: what happened, what still works, what is paused, actions with withdraw first where
  money is held, note), `regulatoryFromError(err)` (451 / `GEO_RESTRICTED` with the country's name, `SELF_EXCLUDED` →
  self-exclusion or cooling-off by `details.kind`, `KYC_REQUIRED`, `REAL_MONEY_DISABLED` → licence),
  `<RegulatoryState kind ctx layout="page|card">`, `<RegulatoryNotice>` (inline Alert), **`<RegulatoryGuard error>`**
  (module guard: the card instead of the module for a regulatory refusal, else its children — used by the deposit
  address step), `<HelpOrganisations>`, `<RegulatoryFooter>` (18+ · licence · RG). The AUTH-18 `/restricted/self-excluded`
  page uses the ERR-05 cooling-off copy for a break.
- Routes: `app/(gates)/region-unavailable`, `app/(gates)/age-restricted` (outside `(app)`: no shell);
  dev / `NEXT_PUBLIC_STATE_PREVIEW=true` only: `/compliance-preview?kind=<kind|age-gate>&layout=page|card|notice`.
  DEV QA location (state-preview builds + an API with NODE_ENV=development): `?devCountry=US` (kept for the tab).

QA: `BASE_URL=http://localhost:3313 API_URL=http://localhost:4313 node scripts/gates-qa.mjs` →
`test-results/visual/gates/*.png` (API with `TRUST_PROXY=true GEO_COUNTRY_HEADER=x-country`; the script adds the CDN
header per shot); e2e: `E2E_BASE_URL=http://localhost:3313 E2E_API_URL=http://localhost:4313 pnpm --filter @gp/web
test:e2e -- e2e/gates.spec.ts`; unit: `test/gates.test.tsx`.

## UI primitives — `@/components/ui/*`

| Component                                                                                                                 | Key props                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Button`                                                                                                                  | `variant` primary·secondary·ghost·danger·gold·link, `size` s(32)·m(40)·l(48), `loading`, `leadingIcon`, `trailingIcon`, `block`, `asChild` (wrap `<Link>`; **`disabled` / `loading` make the link inert** — `aria-disabled`, `tabindex -1`, `pointer-events-none`, click / Enter cancelled; before verify2 truth#6 it was silently ignored) |
| `IconButton`                                                                                                              | `label` (required a11y name), `variant` ghost·secondary, `size` s·m·l, `asChild`                                                                                   |
| `StatusBadge`                                                                                                             | `status` pending·processing·confirmed·approved·failed·rejected·under_review·restricted·live·new·expired·neutral, `size` s·m, `label`, `uppercase`                  |
| `CountBadge` / `VipBadge` / `AgeBadge` / `Tag`                                                                            | `count,max,tone` / `tier` / — / `tone` neutral·brand·gold·danger                                                                                                   |
| `DemoBadge` / `DemoBar`                                                                                                   | `size` xs·s·m (`m` = "DEMO DATA"), `label` / `message`, `shortMessage` (< 768)                                                                                     |
| `Card` (+`CardHeader/Title/Description/Action/Content/Footer`, `Overline`)                                                | `variant` default·raised·outline·sunken·gold·interactive, `radius` lg·xl, `padding` none·s·m·l                                                                     |
| `Field`                                                                                                                   | `label`, `labelAside`, `helper`, `error`, `success`, `disabled`, `hideLabel` — wires id/aria to the control inside                                                 |
| `Input` / `InputGroup` + `InputControl` / `Textarea`                                                                      | `size` s·m·l, `state` default·error·success, `leadingIcon`, `trailing`                                                                                             |
| `PasswordInput`                                                                                                           | `showStrength` (+ exported `passwordStrength()`) — admins only; players have no passwords                                                                          |
| `OtpInput`                                                                                                                | `value`, `onChange`, `onComplete`, `length`=6, `invalid`, `disabled`, `focusOnMount` (one real input, `autocomplete=one-time-code`)                                |
| `SearchInput`                                                                                                             | `size` s·m, `shortcut` (⌘K / Ctrl K focuses), `onClear`                                                                                                            |
| `Select`, `SelectTrigger`(`size`), `SelectContent`, `SelectItem`(`description`, `aside`), `SelectValue`                   | Radix select styled as Select/Field                                                                                                                                |
| `Checkbox` / `CheckboxField`                                                                                              | consents are never pre-checked (`label`, `description`)                                                                                                            |
| `Switch` / `SwitchField`                                                                                                  | never default ON for spend/risk settings                                                                                                                           |
| `Tabs`, `TabsList`(`variant` underline·pill·segmented), `TabsTrigger`(`count`), `TabsContent`                             |                                                                                                                                                                    |
| `Tooltip`… / `InfoTooltip`(`label`) / `DefinitionTooltip`(`term`, `definition`)                                           |                                                                                                                                                                    |
| `Dialog`, `DialogContent`(`size` s 400·m 560·l 720, `showClose`), `DialogHeader/Body/Footer/Title/Description`            | `DialogBody` / `SheetBody` that really overflow become a focusable, labelled region (`tabIndex 0`, `role=region`, `aria-label` = prop or "Scrollable content") so keyboard users can scroll — `ui/scroll-region.ts`, no tab stop when everything fits |
| `Sheet`, `SheetContent`(`side` bottom·right·left), `SheetHeader/Body/Footer/Title/Description`                            | bottom = mobile sheet with grabber                                                                                                                                 |
| `DropdownMenu*` (`DropdownMenuItem destructive`), `Popover*`                                                              |                                                                                                                                                                    |
| `toast({ type, title, description?, progress?, action? })`, `ToastCard`                                                   | types success·error·warning·info·tx (tx = pending with progress, no auto-dismiss)                                                                                  |
| `Alert`                                                                                                                   | `type` info·warning·security·restricted·maintenance·regulatory, `layout` inline·full, `title`, `actions`, `onDismiss` (ignored for security/restricted/regulatory) |
| `Skeleton`, `LoadingLabel`                                                                                                | shimmer stops under reduced motion                                                                                                                                 |
| `EmptyState`                                                                                                              | `type` no-data·no-results·error, `title`, `description`, `actions`, `reference`                                                                                    |
| `ErrorState` (+ `useRetryCountdown`)                                                                                      | ERR-02. `error` (whatever the query threw), `onRetry`, `retrying`, `what`, `title`/`description` overrides, `note`, `actions`, `variant` panel·inline — see "States" |
| `SecurityWarning` (+ `securityWarningCopy()`)                                                                             | ERR-07. `kind` wrong-network·new-address·new-device·suspicious-login·phishing·anti-phishing·unverified-contract + context props, `actions`, `layout` — never dismissible |
| `Table`(`density`), `TableContainer`, `TableHeader/Body/Row/Head`(`align`, `sort`, `onSort`)`/Cell`(`align`), `CellStack` |                                                                                                                                                                    |
| `Avatar`                                                                                                                  | `initials`, `size` xs·s·m·l·xl, `status`, `tone`, `label`                                                                                                          |
| `Separator`, `Label`                                                                                                      |                                                                                                                                                                    |

### States — empty · error · loading · security (ERR-01 / 02 / 03 / 07)

Audit + route × state matrix: **`docs/STATES.md`** (`scripts/qa-states.mjs`). Rules for every query-backed view:

1. **Loading (ERR-03)** — `Skeleton` blocks shaped like the content (+ `LoadingLabel` or `aria-busy`) **only while the
   request is pending**. A failed request is never "still loading": render an error instead. Buttons use `loading`.
2. **Error (ERR-02)** — `<ErrorState error={q.error} onRetry={() => void q.refetch()} what="your balances" />`
   (module wrappers `QueryError` / `QueryErrorPanel` / `QueryState` / `DashboardPage failure` already use it).
   `describeError(err, what)` (`@/lib/api/errors`) maps every error to one readable title + next step per kind:
   `network` (offline / API down) · `timeout` · `rate-limited` (429, Try again disabled for `Retry-After` seconds,
   default 10 s) · `maintenance` (503, keeps the API's "… is temporarily paused" message) · `server` (5xx, request id
   as "Ref …") · `not-found` · `forbidden` · `unauthenticated` · `validation` (field issues) · `client` (the API's own
   business message). Raw transport text ("Failed to fetch", "502 Bad Gateway", HTML, "signal is aborted") never
   reaches the UI. Several queries on one page: `failedQueries(a, b, …)` → `{ failed, error, retry, retrying }`
   (only queries that failed **with nothing cached**). Writes: `isOutcomeUnknown(err)` → never say "nothing was
   saved / charged" for a timeout, a dropped connection or a 5xx; retry with the same idempotency key.
   `writeErrorText(err, unknownOutcome, what?)` gives the player text for a failed write (field issue / API message,
   plus your honest "we couldn't confirm…" sentence when the outcome is unknown) — used by the RG limit and break forms.
3. **Empty (ERR-01)** — `EmptyState` (`no-data` with the next action, `no-results` with "Clear filters"). A failed
   request is never an empty state ("No transactions yet", "Choose a round", "Not set" for an unknown value).
4. **Security (ERR-07)** — `SecurityWarning` (copy library, consistent next steps, no dark patterns / bypass hints).

Plumbing: every request has a timeout (`apiRequest` / `apiGet` → `fetchText()` in `@/lib/api/transport`, 20 s,
`NEXT_PUBLIC_API_TIMEOUT_MS`) and throws `ApiNetworkError` / `ApiTimeoutError` with readable messages; envelope-less
error responses get `statusMessage(status)`; `Retry-After` is parsed into `details.retryAfterSeconds`. Queries retry
once for network / 5xx and never for 4xx, 429, 503 or a timeout (`shouldRetryQuery`, set in `providers.tsx`). The
player shell shows a connection banner with Try again when the API can't be reached (`useApiConnectivity()`), and
its own figures show "—" instead of an endless skeleton (`shellValue()`); the admin console keeps the session and shows
"Can't reach the admin API" + Try again on a transient failure (`AdminSessionStatus` `unreachable`).
Wrong network: `useInjectedWallet()` + `isWrongNetwork()` (`@/lib/wallet/injected`, prompt-free `eth_chainId` /
`eth_accounts`) drive the topbar "Wrong network" button (≥ 768) and a `SecurityWarning` banner (< 768) only when the
member's own linked wallet is connected on another chain; `switchToMvpChain()` asks the wallet to switch.
Catalogue: `/design-system` → Feedback (ErrorState per kind, SecurityWarning kinds). Tests: `test/states.test.tsx`.

**Default build without the API — `<ApiOnly>` (`@/components/states/api-only`).** A build without `NEXT_PUBLIC_DATA_SOURCE=api` has no API behind it,
so a live page must not fire requests or print "You seem to be offline". Wrap the page shell: `<ApiOnly title="Weekly tournament">…</ApiOnly>`
(mock build → the honest "This page shows live DEMO data from the GLOBAL POOL API. This preview build runs without it …" card with the hosted DEMO /
API-docs links and the pages that do work; the children are never mounted, so nothing is requested). `guests="static"` keeps a public static guest
view and gives only a signed-in member the state; `variant="panel"` + `what="…"` replaces just the live panel of a mostly static page;
`available` overrides the data source (tests, design-system). `useApiAvailable()` is the hook. Rules + the smoke check: **`docs/STATES.md`**
("Default build without the API"). Tests: `test/fx3-wave2.test.tsx`, `e2e/default-build-smoke.spec.ts`.

## Brand — `@/components/brand/*`

| Component                 | Props                                                                                                                                                                                   |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Logo` / `LogoMark`       | `variant` full·mark, `height` (px), `title` ('' = decorative) — inline SVG, gold "$" over each letter                                                                                   |
| `ChainMark` / `TokenMark` | `chain` (ChainKey), `size`, `label`; `CHAIN_NAMES`                                                                                                                                      |
| `GameArt`                 | `game`: global-pool·orbit-rush·pool-dice·double-side·pool-roulette·twenty-one·vault-sweeper·skyline·pinfall·fortune-ring; `GAME_TILE_GRADIENT`, `TILE_GRADIENT_CLASS`, `isGameArtKey()` |

## Domain — `@/components/domain/*`

| Component                    | Props                                                                                                                                                            |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Amount`                     | `value` (decimal string), `tone` neutral·signed·gold·brand·muted, `unit`, `decimals`                                                                             |
| `StatCard`                   | `label`, `value` (pre-formatted), `unit`, `delta {value, trend up·down·neutral, context}`, `series`, `icon`, `size` m·l, `demo`                                  |
| `BalanceCard`                | `type` total·available·locked·pending·owed, `amount`, `total` (share bar), `composition`, `updatedLabel`, `demo`; `BALANCE_SPEC` holds colours/icons/definitions |
| `NetworkPill`                | `chain`, `status` operational·degraded·congested·down, `showStatusLabel`, `showChevron`, `size`                                                                  |
| `AddressChip`                | `address` (full or `0x12ab…9f3C`), `chain`, `size`, `demo`, `copyable`, `copyValue`                                                                              |
| `AmountInput`                | `value`, `onChange`, `available`, `min`, `max`, `decimals`, `limitsLabel`, `error`, `demo` (+ `sanitizeAmount()`, `maxAmountFill()` — MAX writes the cap rounded DOWN to `decimals`, i.e. exactly what the field can hold; a `,` typed after the decimals is dropped whatever their number, only a pasted `9.215,30` — digits AFTER the comma — is comma-decimal, P4-R59b)                                                |
| `AddressInput`               | `chain`, `value`, `onChange`, `addressStatus` whitelisted·new, `cooldownHours`, `onScanRequest`, `showNetwork` (+ `isValidAddress()`)                            |
| `NetworkSelect`              | `value`, `onValueChange`, `showFee`, `allowDisabledChains` (only enabled chains selectable — MVP Arbitrum Sepolia)                                               |
| `Countdown` / `useCountdown` | `closesAt` (ISO), `demoNow`, `size` s·m·l, `caption`, `doneLabel`                                                                                                |
| `JackpotMeter`               | `amount`, `size` m·l·xl (capped by container width), `live`, `demo`, `caption`, `bare`, `label` — fills its container width                                      |
| `GameTile`                   | `game`, `name`, `subtitle`, `href`, `edgeLabel`, `players`, `demo`, `tag` live·hot·new, `restricted`, `size` m(160×213)·s(100×133)                               |

## Shell — `@/components/shell/*`

| Component                                                                                               | Notes                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AppShell`                                                                                              | wired to `useAuth` + router; props `wrongNetwork`, `restricted`                                                                                                 |
| `AppShellFrame`                                                                                         | presentational shell: `auth`, `member: ShellMember`, `pathname`, handlers, `wrongNetwork`, `restricted`, `demoBar`, `poolAmount`                                |
| `Sidebar`                                                                                               | `auth`, `mode` auto·expanded·collapsed, `activeHref`, `counts {entries, notifications}`, `poolAmount`, `hidePromos`, `embedded`                                 |
| `SidebarNav`, `SidebarPromoTiles`, `resolveActiveHref()`                                                | shared by sidebar + drawer                                                                                                                                      |
| `Topbar`                                                                                                | guest (Sign in/Sign up/language) · member (balance pill + Deposit, network pill or Wrong network, bell, avatar menu) · `restricted` · `auth="loading"` skeleton |
| `MobileTopbar`, `MobileTabBar`, `MobileDrawer`                                                          | < 768 chrome; drawer below 1024                                                                                                                                 |
| `FooterMega`                                                                                            | desktop columns / mobile accordions                                                                                                                             |
| `BalancePill`, `NotificationsButton`, `WrongNetworkButton`, `UserMenu`, `LanguageMenu`, `LicenceNotice` | building blocks (`shell-parts.tsx`)                                                                                                                             |

Responsive: ≥ 1280 sidebar 240 (burger collapses to 72, saved in localStorage `gp.sidebar`) · 1024–1279 rail 72
(burger expands) · < 1024 burger opens the drawer · < 768 mobile top bar 56 + tab bar 56 (+ safe area).
Shell member data: with `NEXT_PUBLIC_DATA_SOURCE=api` a signed-in member sees their own Available (`walletKeys.balances`),
entries in the open round (`poolKeys.myRound`), unread notifications and the live pool amount (skeletons while loading);
`DEMO_SHELL_MEMBER` is only the mock data source / `?state=member` preview. The handle is always `@handle`
(`shellHandle()`). The region banner names the country only when the page passes `<ShellOverride restricted regionName=… />`.
Homepage feeds that are still mock-only (live bets, rakeback, VIP tier) are never presented as a real member's own:
`viewerIsDemoPlayer()` (`home/home-context.tsx`) is true only in the mock data source. The pool snapshot treats an
`open` round whose `opensAt` is still ahead as the next round (no "Closes in" / Enter round before it opens).

## Homepage (PUB-01) — `src/components/home/*`

Route `/` (`app/(app)/page.tsx`, dynamic): the server page parses the dev preview, prefetches every query with
`prefetchHome()` and hydrates `<HomePage>` through TanStack `HydrationBoundary`. Sections (each its own file):

| Section                                       | Component (file)                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------ |
| H1 hero carousel + side promos + draw card    | `HeroSection` (`hero.tsx`, art in `art.tsx`)                             |
| H2 Global Pool live                           | `PoolLiveSection` (`pool-live.tsx`, chart `pool-chart.tsx`)              |
| H3 Originals / Table & live rails, categories | `GamesSection` (`games.tsx`)                                             |
| H4 recent wins + activity table               | `ActivitySection` (`activity.tsx`; real feeds in an API build, captioned typed fixtures otherwise — see below) |
| H5 How it works · H6 networks · H8 security   | `info-sections.tsx`                                                      |
| H7 Provably fair (real in-browser verifier)   | `FairnessSection` (`fairness.tsx`, algorithm `src/lib/fairness/dice.ts`) |
| H9 VIP · H10 Affiliate calculator             | `programs.tsx`                                                           |
| H11 FAQ + support/RG + SEO text               | `faq.tsx`                                                                |
| H12 footer                                    | shell `FooterMega`                                                       |

Shared view state comes from `useHomeView()` (`home-context.tsx`): `viewer` guest/member, `restricted`, `scenario`,
pool `snapshot`, `demoNow` (DEMO clock anchor), `myEntries`, `balance`. Pages tell the shell about region gating /
preview viewer with `<ShellOverride restricted previewMember previewGuest />` (`shell/shell-overrides.tsx`).

The H2 threshold meters anchor their "Min …" label with `markerLabelPlacement()` (P4-OVF): centred under the marker
while it fits, start / end aligned within 16 % of either end, so a pool at / below the minimum (marker 100 %) never pushes
the page wider than the viewport.

**Responsive fixes found by the verify3 measurement (fx7).** The deposit banner of H6 (title + five chain chips + button) is a single row only from `desktop:` (1440, content 1200 px); at 1280 the sidebar leaves 976 px and the row was ~1,060 px wide, so
the home page scrolled sideways by 86 px — it now stacks until 1440 (the Deposit button stays left-aligned, the network cards' "Typical · varies with load" wraps instead of being clipped). The H2 pool chart (`pool-chart.tsx`) renders 640 px wide until
it has been measured, so it is clipped with `overflow-x-clip` (and measured before the first paint): on a phone the server-rendered page no longer scrolls sideways for that first frame. `e2e/fx7-wave2.spec.ts` asserts no horizontal overflow at 1280 / 768 / 390 for
the home, recovery, contact, official channels, privacy, FAQ, sign-up and History → Rewards pages. The hero carousel's slide dots and pause button are 44 × 44 below 768 (`max-tablet:h-11 min-w-11`, pill 48 px tall).

**Dev-only state preview** (`src/lib/home-preview.ts`; enabled in `next dev` or builds with
`NEXT_PUBLIC_STATE_PREVIEW=true`): `/?state=member`, `restricted`, `no-round`, `guest`, combinable
(`/?state=member,no-round`). A dev switcher is rendered at the end of the page when enabled.

## Data layer — `src/lib/data/*`

- `types.ts` view models (shapes follow the API views + `@gp/shared/types`; money = decimal strings, `isDemo` flags).
- `queries.ts` (server-safe): `queryKeys`, query-option factories (`poolSnapshotQuery`, `poolHistoryQuery`,
  `entriesFeedQuery`, `gamesQuery`, `liveBetsQuery`, `networksQuery`, `regionQuery`, …) and `prefetchHome()`.
- `hooks.ts` (client): `usePoolSnapshot`, `useEntriesFeed`, `useGames`, `useLiveBets`, `useRegion`, … and
  `useServerNow(serverNow, dataUpdatedAt)` — countdowns / “x s ago” derive from the snapshot's server clock, never a
  fake timer.
- `source.ts`: `NEXT_PUBLIC_DATA_SOURCE=api` switches fetchers that have an API endpoint (`/pool/rounds/current`,
  `/pool/rounds/:n/feed`, `/games`, `/compliance/region`, and — for the activity strips — `/community/winners` and `/pool/rounds`); everything else stays on the mock (marked
  `api: not yet`). Default `mock` = `@gp/shared/demo` + homepage extras in `mock-home.ts` (all `isDemo: true`).

**H4 activity (verify3 truth#3).** In an API build (`NEXT_PUBLIC_DATA_SOURCE=api`) the "Recent wins" strip and the table are the REAL public feeds, mapped by the pure functions in `lib/data/activity-feed.ts`:
the strip and "Latest wins" ← `GET /community/winners` (settled Global Pool prizes and DEMO-credit game wins, last 7 days), "Big wins" ← the biggest Global Pool prizes of the last 30 days (`scope=pool&sort=win`), "Round history" ←
`GET /pool/rounds?status=settled,cancelled`. A hidden player is `handle: null` → "Hidden player", a masked name has no `@`, a cancelled round has no player (a dash); every name is printed by `PlayerTag` through `components/pool/public-player.ts`
(nothing prints `@${handle}` by hand); amounts carry their unit (`TokenAmount unit`: test USDT for Global Pool, "DEMO" for a game win). The caption says where the numbers come from and links the Winners Hall; there is no LiveDot and no
"Live" wording. The default (mock) build renders the typed DEMO fixtures of `mock-home.ts` and says so: *"Example activity — typed DEMO fixtures, not real players or results."* Tests: `test/fx7-wave2.test.tsx` (mock build),
`test/fx7-wave2-api.test.tsx` (API build, stubbed fetch). Still mock-only in an API build and not yet fixed: the 14-day pool chart (`poolHistoryQuery`), `networksQuery`, `verifierSampleQuery`, `drawRandomnessQuery`, `vipTiersQuery`.

QA: `NEXT_PUBLIC_STATE_PREVIEW=true pnpm --filter @gp/web build && pnpm --filter @gp/web start`, then
`pnpm --filter @gp/web visual:home` → `test-results/visual/home-<state>_<1440|390>.png` (fails on horizontal overflow
or console errors).

## Admin console (admin-a) — `src/components/admin-a/*`, routes `src/app/admin/*`

Separate product shell (owner decision #3: admins never use Privy). Routes: `/admin/login` (ADM-01, no shell) and the
`app/admin/(console)/` group (session guard + shell): `/admin` overview (ADM-02), `/admin/approvals` (ADM-00 inbox,
ADM-X1), `/admin/alerts` (MOB-11), `/admin/users` (U1), `/admin/users/[id]` + `/account` `/wallets` `/kyc` `/aml`
`/transactions` `/restrictions` `/responsible-gaming` `/audit` (U2–U10), `/admin/audit` (S3), `/admin/roles` (S1),
`/admin/permissions` (S2), `/admin/no-access` (ADM-00 no-permission). Unknown `/admin/*` paths render an honest
"not in this build" state via `[...slug]`; static module routes (e.g. admin-b's `/admin/finance/*`) take precedence.

| Export (`@/components/admin-a/…`)                                    | Notes                                                                                                                                                    |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `session`: `AdminSessionProvider`, `useAdminSession()`               | `{status, admin, can(p), canAny(ps), login(), logout(), staySignedIn(), idleDeadline, expired}`; registers `setAdminTokenProvider`; access JWT in memory, rotating refresh token in sessionStorage; 15-min idle timeout with a 2-min warning (only "Stay signed in" extends it) |
| `shell`: `AdminShell`, `AdminSidebar`, `AdminTopbar`, `SessionTimeoutDialog` | sidebar 248 (≥ 1280) / drawer (< 1280) / mobile top bar + Admin Tab Bar (< 768); env badge, ⌘K, approvals + alerts counts                       |
| `nav-config`: `ADMIN_NAV`, `resolveAdminNav()`, `visibleAdminTabs()` | the 10 groups; access = any of the group's permissions (lock state otherwise). No group is `planned` any more (Games, Blockchain, Affiliates and Marketing are built); the `planned` flag stays for a future module — such a group shows "Soon" and is neither a link nor a palette entry. The Admin Tab Bar shows only the tabs the role can open. Other modules add children additively |
| `command-palette`: `CommandPalette`                                  | pages (permission-aware) + player search (`/admin/users?q=`)                                                                                             |
| `four-eyes`: `ConfirmWithReasonDialog`, `ApprovalReviewDialog`, `actionErrorMessage()` | ADM-X1: reason category + reason + fresh 2FA (+ four-eyes notice → AR reference); second-approver review / self-approval blocked / decision trail |
| `primitives`: `AdminPageHeader`, `Panel`, `KeyValue`, `KpiTile`, `RoleChip`, `KycChip`, `RiskChip`, `Meter`, `NoPermission`, `QueryErrorPanel`, `Pagination` | admin density building blocks                                                       |
| `hooks`: `useAdminQuery()` + per-endpoint hooks, `adminKeys`         | queries run only while signed in; all keys start with `'admin'`                                                                                          |

API wrappers: `src/lib/api/admin-a.ts` (all `auth: 'admin'`). QA: `BASE_URL=http://localhost:3106 API_URL=http://localhost:4106
node scripts/admin-a-qa.mjs` (env `ADMIN`, `WIDTHS`, `PAGES`) → `test-results/visual/admin-a/*.png`; e2e: `e2e/admin-a.spec.ts`.
Dev-only login states: `/admin/login?state=error|locked|blocked|expired|2fa` (dev or `NEXT_PUBLIC_STATE_PREVIEW=true`).

## Account module (USR-00/01/02, USR-A1…A10, AUTH-11…17) — `src/components/account/*`

Routes (all inside the casino shell, member-only — guests get a sign-in prompt): `/dashboard` (USR-01 overview:
Active · New user checklist · Restricted from `GET /auth/account-status`; dev preview `/dashboard?state=restricted`),
`/notifications` (USR-02), `/account` (A1), `/account/security` (A2), `/account/2fa` (A3), `/account/kyc` (A4),
`/account/kyc/verify` (AUTH-11…17 dialog over A4; full screen on mobile), `/account/documents` (A5),
`/account/login-history` (A6), `/account/devices` (A7), `/account/sessions` (A8), `/account/notifications` (A9),
`/account/anti-phishing` (A10). Data: `src/lib/api/account.ts` (`accountApi`, `accountKeys`, `use*` hooks; member
queries only run when signed in).

| Component (file)                                | Notes                                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `DashboardPage` (`page-shell.tsx`)              | USR-00 frame: breadcrumb, title + chips + actions, dashboard sub-nav (underline tabs), Account & security pills (`accountTab`), mobile "Dashboard sections" bottom sheet, sign-in gate |
| `DASHBOARD_TABS`, `ACCOUNT_TABS`, `ACCOUNT_ROUTES`, `HISTORY_ROUTES` (`nav.ts`) | in-page navigation config                                                         |
| `Demo`, `IconTile`, `ToneChip`, `CheckLine`, `SettingRow`, `KeyValue`, `Meter`, `ScoreRing`, `NoteBox`, `QueryState`, `CardSkeleton` (`primitives.tsx`) | account building blocks (tone = success·warning·danger·info·pending·brand·neutral·gold) |
| `ConfirmSurface` (`confirm.tsx`)                | confirmation as a modal ≥ 768 and a bottom sheet on mobile (MOB-09)                                            |
| `dashboard/*`                                   | `BalancesSection` (+ mobile compact breakdown), `ActivePoolSection`, `VipStrip`, `SetupChecklist`, `WelcomeOfferCard` (info only), `GamesPreview`, `NotificationsPreview`, `RecentActivity`, `RgModule` |
| `kyc-flow/*`                                    | `KycFlowDialog` (stepper, context panel, DEMO decision controls on the pending screen), `DetailsStep` (RHF + `kycDetailsSchema`), `DocumentStep` (SHA-256 in the browser, metadata only), `LivenessStep` (camera or DEMO capture), `KycArt` |

Step-up 2FA uses the auth module's `useStepUp().requestStepUp({ purpose: 'security_settings' })` (A3 disable /
reset / backup codes, A10). Enabling 2FA links to the auth module's `/2fa/setup?next=/account/2fa`.

## Responsible gaming + history (rg-history) — `src/components/rg-history/*`

Routes: `/responsible-gaming` (USR-RG1 hub) · `/deposit-limits` (RG2) · `/participation-limits` (RG3) · `/time-limits`
(RG4) · `/reality-checks` (RG5) · `/cooling-off` (RG6) · `/self-exclusion` (RG7, 4 steps); `/history/transactions`
(F6, filters + CSV export) · `/deposits` · `/withdrawals` · `/fees` · `/rewards` · `/refunds` (F1–F5);
`/history/games` (G1) · `/entries` · `/active` · `/results` · `/winnings` · `/rounds` · `/favourites` (G2–G7).
API wrappers + TanStack hooks: `src/lib/api/rg-history.ts` (`rgApi`, `historyApi`, `useRgState`, `useHistoryTransactions`, …). History queries use the STRICT onboarding gate (`usePlayerOnboarded`) — the RG pages are exempt from the onboarding redirect, so a member who still has to onboard sees the full RG controls and "Available after onboarding" notes (`useHistoryAvailability()`) where history would be, and nothing is requested (P4-DEP) — including the self-exclusion step 2 / 3 "What happens to your money" card (`MoneyCard`, P5-DEP2).

| File                    | Exports                                                                                                                    |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `reality-check.tsx`     | `RealityCheckHost` (mounted in `app/(app)/layout.tsx`: play heartbeat + reminder when due), `RealityCheckCard`, RG5 page |
| `limit-setter.tsx`      | `LimitSetter` (RG/Limit Setter: period, input, usage meter, pending increase / removal, cancel)                            |
| `session-bar.tsx`       | `SessionBar` (RG/Session Bar), `useElapsed(startedAt)` — real clock from an absolute time                                  |
| `help-resources.tsx`    | `HelpResources` (RG/Help Resources — real help organisations, self-check, support)                                         |
| `self-check.tsx`        | `SelfCheckDialog` (9 PGSI questions, answers never leave the dialog)                                                       |
| `page-shell.tsx`        | `PageShell` (breadcrumb, title, desktop tabs / mobile pills), `MemberOnly`, `PageSkeleton`, `QueryError`                   |
| `history-common.tsx`    | `FinancePage`, `GamingPage`, `Kpi`, `TxTable` (≥1024), `TxCards` (<1024), `txStatus/txTitle/txAmount`, `txFeeLine` (an entry purchase's platform fee as its own line under the stake), `Pager` |
| `export-dialog.tsx`     | `ExportDialog` (period, types, separator, hashes → `GET /history/transactions/export`; dialog ≥768, bottom sheet <768)     |
| `ui.tsx`                | `IconTile`, `Meter`, `Chip`, `KV`, `Bullet`, `NoteBox`, `Columns`, `CardHead`, `SectionHead`                                |

**History → Rewards (`/history/rewards`, verify3 truth#1).** The page lists USDT-ledger rewards and refunds only (test USDT — today the seeded DEMO "Owed opening balance"). Daily, VIP, rakeback, cashback, tournament and welcome-bonus rewards are
DEMO credits that never touch the USDT ledger; `RewardsScopeNote` says so with links to *Promotions* (`/promotions`) and *VIP → Rewards* (`/account/vip/rewards`), the KPIs are labelled "USDT ledger rewards", the empty state is "No USDT ledger
rewards", and "Terms apply" links `/promotions/terms`. It no longer says "cash rewards", "settle to Available automatically" or "bonus funds must be wagered before they can be withdrawn; Global Pool entries contribute 0%" (that belonged to the DEMO welcome bonus).

The reality-check host only runs with `NEXT_PUBLIC_DATA_SOURCE=api`; play time counts on `/pool`, `/games`, `/casino`,
`/originals` with real input in the last 90 s (idle tabs and browsing do not count). QA: `node scripts/rg-history-qa.mjs`;
e2e: `pnpm --filter @gp/web test:e2e -- e2e/rg-history.spec.ts`.

## Global Pool (pool) — `src/components/pool/*`

Routes: `/pool` (GP-01 hub · MOB-04 mobile with sticky participate bar · PUB-02 signed-out variant) ·
`/pool/rounds/[number]` (status-driven: GP-05 drawing / VRF delayed, GP-06 your result, GP-07 public results, GP-09
round detail, cancelled → refunds, GP-13) · `/pool/rounds/[number]/verify` (GP-12) · `/pool/history` (GP-08) ·
`/pool/entries` (GP-10) · `/pool/prizes` (GP-11) · `/provably-fair` (PUB-07). API wrappers: `src/lib/api/pool.ts`
(mock fallback = shifted `@gp/shared/demo`; buying entries always needs the API).

| File                     | Exports                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `use-pool.ts`            | `poolKeys`, `useCurrentRound`, `useRound`, `useRounds`, `useRoundFeed`, `useVerification`, `useMyRoundEntries`, `useEntryHistory`, `useViewerBalances`, `useViewerRg`, `useNow` (real clock), `useLivePool` (socket.io `/pool`: patches round + feed caches) |
| `logic.ts`               | `checkParticipation` (balance + RG participation/loss limits → insufficient / limit reached / max entries), `oddsAfter`, `roundPhase` (incl. `not_open_yet`, `delayed`), `relativeTime`, `verifyDraw` (re-derives winners + prizes in the browser with `@gp/contracts/verify`), `hasVerifiableDraw` / `isSnapshotRound` (is "Verify this draw" offered? only for a settled round with a fulfilled randomness request and entries — the DEMO history snapshots #1,244 / #1,246 carry winners but no random word / entry list and show a "DEMO snapshot — not independently verifiable" note instead, P3-Q06; the seed's latest settled round #1,247 has an entry list and a fixed DEV-mock word, so it IS verifiable, P4-J63), `winnerCount` / `winningEntries` (the winner count comes from the round's data, not a constant) |
| `parts.tsx`              | `PoolPageHeader`, `PoolTabs`, `CardHeading`, `Meter`, `KV`, `RiskLine`, `LicenceCard`, `RoundStatusBadge`, `Steps`, `PrizeDistributionCard`, `ThresholdCard`, `VrfExplainerCard`, `QueryError`, `Callout`, `SnapshotNote`, `POOL_ROUTES` |
| `participate-flow.tsx`   | `ParticipateFlow` — GP-02 preview (RHF + zod `enterRoundSchema`, unchecked consent, fee lines, odds, RG check, licence) → GP-03 pending → GP-04 receipt, GP-13 "round closed" outcome; dialog ≥ 768 / bottom sheet < 768; one idempotency key per intent; a locked (unanswered) intent keeps its own round (title, close time, closed step) after a roll-over, and a standing SELF_EXCLUDED / break / region refusal of its retry releases the lock, keeps the ERR-05 notice up and flags the earlier attempt (P4-R41b); `pauseUnknown` keeps Confirm off while the pause state is unknown (P4-Q16) |
| `pool-hub.tsx`           | `PoolHub`, `RoundCard`, `gamingPause()`, `gamingPauseCheck()` — while the account gate has not answered ("checking") or could not be loaded ("failed" → Try again) Participate is a disabled "Checking your account…" / "Couldn’t check your account", never enabled (P4-Q16); guests keep the sign-in CTA |
| `round-page.tsx` · `verify-page.tsx` · `history-page.tsx` · `entries-page.tsx` · `prizes-page.tsx` · `provably-fair-page.tsx` | one page component each |
| `preview.ts`             | dev `?state=` flags for `/pool`: `guest`, `restricted`, `no-round`, `wrong-network`, `participate`                              |

Countdowns run on the real clock against the round's real `closesAt` (the mock is shifted by whole days to the next
20:00 UTC — `src/lib/data/demo-clock.ts`; the homepage uses the same clock. The API seed shifts onto the latest window
that has already opened: between rounds #1,248 is `closed` and #1,249 `scheduled` for 08:00 — docs/API.md → DEMO seed). e2e:
`E2E_BASE_URL=http://localhost:3105 E2E_API_URL=http://localhost:4105 pnpm --filter @gp/web test:e2e -- e2e/pool.spec.ts`
(needs a round that is open right now).

## Wallet (wallet) — `src/components/wallet/*`

Routes: `/wallet` (WAL-01 overview · MOB-05 mobile tiles) · `/wallet/deposit` (WAL-03…09, `?step=` + `?ref=DP-…`) ·
`/wallet/withdraw` (WAL-10…19, `?step=` + `?ref=WD-…`; unsent draft in `sessionStorage gp.withdrawDraft` — `withdraw-draft.ts`: the draft carries the idempotency key AND `unresolved` (the request sent with that key has no definite answer yet), so a remount / Back / reload keeps "couldn't confirm"; while it is set the withdrawal is locked — no Back, `?step=` deep links stay on the 2FA step, amount / address / network / key cannot change — until a definite answer or an explicit "I've checked my withdrawal history" discard, P4-R41b) ·
`/wallet/withdraw/[reference]` (WAL-22 tracker) · `/wallet/history` (WAL-20, filters in the URL, `?tx=` opens the WAL-21
drawer) · `/wallet/connected` (WAL-02) · `/wallet/whitelist` (WAL-23). Below 768 px the deposit / withdraw flows open as a
bottom sheet over the wallet page (MOB-06 / MOB-07). API wrappers + TanStack hooks: `src/lib/api/wallet.ts`.

| File                       | Exports                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `wallet-ui.tsx`            | `WALLET_ROUTES`, `WalletTabs`, `WalletPageHeader`, `TxStatusBadge`, `TxIcon`, `KeyValueList`, `QueryError`, `MemberGate`, `SectionTitle`, `ConfirmationRing`, `ConfirmationBar` |
| `balance-breakdown.tsx`    | `BalanceBreakdown` (total + share bar + 4 buckets, `compact`), `BalanceGlossary`, `composition()`                               |
| `flow-shell.tsx`           | `FlowShell` (page ≥ 768 / bottom sheet < 768), `FlowStepper`, `FlowFooter`, `NextButton`, `FlowHeading`, `OptionRow` (radio row) |
| `deposit-flow.tsx`         | `DepositFlow` — network → token → address (+ session re-check, wrong-network via EIP-1193 `eth_chainId`) → QR (`qr-code.tsx`, client-side `qrcode`) → pending n / 20 (polled; a confirmed deposit the API reports as `held` shows "Deposit on hold" + the reason, an "On hold" badge and a review step instead of "Confirming"; the DEMO control then stops auto-advance and offers "Check the hold again") → confirmation → receipt; DEMO controls "Simulate testnet deposit" + "Add 5 confirmations" |
| `withdraw-flow.tsx`        | `WithdrawFlow` — asset → network → address (whitelist / new, format checks) → amount (quote every 15 s) → fees + unchecked confirmation → risk check (`GET /withdrawals/precheck`) → 2FA (authenticator `totpCode`, anti-phishing code) → pending / done. A withdrawals hold is said on every step, also on `?ref=` (the existing request is still shown; Cancel is off) and `/wallet/withdraw/[reference]`; no fee quote is requested while it applies and a quote refused for a restriction is not polled again (P4-Q19b) |
| `withdrawal-status.tsx`    | `WithdrawalOutcome` (WAL-17/18/19), `WithdrawalTracker` (WAL-22), `phaseOf`, `withdrawalTimeline`                               |
| `history.tsx` · `tx-list.tsx` · `tx-detail.tsx` | `WalletHistory` (table ≥ 1280, cards below, CSV export of the page), `TxList`, `TxDetailDrawer` (right drawer / bottom sheet), `TxHash` |
| `addresses.tsx`            | `WhitelistPage`, `AddAddressModal` (24 h cool-down, unchecked ownership box, 2FA), `ConnectedWalletsPage`                       |
| `banners.tsx`              | WAL-24 `WalletStatusBanners`, `InsufficientFundsModal`, `DepositLimitModal`, `MaintenanceModal`                                  |
| `account-pause.tsx`        | `accountPause(status, 'gaming' \| 'deposits' \| 'withdrawals')` (break · self-exclusion · region · admin restriction, from `useAccountGate()` = `GET /auth/account-status`), `AccountPauseNotice`, `restrictionCopy`, `restrictionPause(err)`, `withdrawalsLine()` — copy is composed from the whole restriction set: a deposits / gaming pause on an account that ALSO has `paused.withdrawals` carries `withdrawalsHeld` and never says "withdrawals stay available" (P4-Q19b) — the deposit flow, the withdraw flow (hold) and the pool hub / participation modal say a pause up front. **Every other "withdrawals stay open / you can still withdraw / withdrawable now" sentence** (held-deposit alert, wallet overview + balance help, RG hub / limits / break / self-exclusion pages, pool region notice) is picked with `useWithdrawalsState()` (`open` = no hold or a guest · `held` = `paused.withdrawals` · `unknown` = member whose account status has not answered) and `byWithdrawals(state, { open, held, unknown })`, which needs all three variants: a hold says "on hold", an unread status promises nothing (P5-Q19b) |
| `two-factor.tsx` · `timeline.tsx` · `responsive-modal.tsx` | `TwoFactorField`, `AntiPhishingCode`, `stepUpError`; `StatusTimeline`; `ResponsiveModal` (dialog / drawer ≥ 768, bottom sheet < 768) |

Dev-only previews (`next dev` or `NEXT_PUBLIC_STATE_PREVIEW=true`): `/wallet/deposit?step=address&preview=wrong-network|expired`,
`?step=pending&ref=…&preview=delayed`. e2e: `E2E_BASE_URL=http://localhost:3104 E2E_API_URL=http://localhost:4104
pnpm --filter @gp/web test:e2e -- e2e/wallet.spec.ts`. `Button asChild` now renders `leadingIcon` / `trailingIcon` inside the
child (Radix `Slottable`); without icons it is unchanged.

## Promotions (key promotions) — `src/components/promotions/*`, routes `/promotions` · `/promotions/{daily,rakeback,tournament,welcome,terms}`

PROMO-01…05, DEMO credits only (rules: **PROMOTIONS.md**). Data: `src/lib/api/promotions.ts` (`promotionsApi`, `promoKeys`, `usePromoSummary` / `useDailyView` /
`useRakebackView` / `useWelcomeView` / `useTournamentView` / `useTournamentMe`; member queries use the STRICT `usePlayerOnboarded()` because the pages are public
information pages a not-yet-onboarded member may read). `useClaimMutation(fn, targetOf?)` keeps **one idempotency key per target** (`useIntentKeys`: a mission key,
a cashback week, "single") — a lost answer for mission A never lends its key to mission B (verify2 truth#13).

| File | Notes |
| --- | --- |
| `terms-anchors.ts` | where the terms live: `/promotions/terms#<section>` (`PROMO_TERMS_SECTIONS`, `promoTermsHref(section)`), `VIP_TERMS_HREF` `/vip#terms`, `AFFILIATE_TERMS_HREF` `/affiliates#partner-terms`. Every "Terms apply" / "Rules" / "Full terms" link opens ITS section (`<TermsLink section>`, `<TermsTextLink>`) |
| `welcome-summary.ts` | `welcomeOfferFacts()` — the published welcome terms as display strings, derived from `@gp/shared/promotions`; used by the sign-up panel, the sign-in dialog card, the dashboard card |
| `break-copy.ts` | the truth about a break: claims pause, **the clocks keep running** (streak restarts after a missed UTC day, an unfinished welcome bonus still expires) — `BREAK_CLOCK_NOTE`, `WELCOME_BREAK_NOTE` |
| `format.ts` | pure helpers: `fmt`, `isPositive` / `isNegative` (decimal sign tests, never `Number()` on money), `showPlayCta(eligibility)`, `blockedCopy` (each reason names its real next step — never "Contact support": nobody reads that inbox in this build), `instantLabelUTC`, `PUBLIC_BOARDS_HELP` |
| `parts.tsx` | `PromoPage` frame, `BalanceChips`, `TermsLink`, `BlockedNotice`, `OnboardingPending` + `useOnboardingPending()` (a member who has not onboarded sees the information and "Finish setting up your account", no request — both are the SHARED `components/states/onboarding-pending.tsx`, see below), `ReadErrorNote` (a failed LIST read: "Could not load …. Nothing was claimed." — never the "may have been applied" clause of `ClaimErrorNote`) |
| `hub.tsx` · `daily.tsx` · `rakeback.tsx` · `tournament.tsx` · `welcome.tsx` | the screens. **Play / Continue / Play Originals are hidden — not disabled — unless the server answered `eligibility.canClaim === true`** (a guest of the tournament keeps its CTA: the geo / 18+ gates cover the page). The tournament board names players only through the single community opt-in (`player.name`: `@handle` / `n****k` / "Hidden player"), tags seeded personas `DEMO` (`isDemo`), lists the published tie-break, and the switch is the ONE "Show me on public boards" setting (link: Account → Notifications → Public boards). Cashback shows every older claimable week (`cashback.older`, "Show older weeks" pages `GET /promotions/cashback/older`) |

`/promotions/terms` (`components/legal/support-promotions.tsx`) prints the real, version-stamped terms of every active promotion from the shared constants
(`DAILY_REWARD`, `MISSIONS`, `RAKEBACK`, `CASHBACK`, `TOURNAMENT`, `WELCOME_OFFER`, `welcomeConsent()`, `PROMO_TERMS_VERSION`) — never a number typed by hand.
QA: `test/promotions.test.tsx` (state matrix), `test/fx3-wave2.test.tsx` (the verify2 fixes), `e2e/promotions.spec.ts`, `e2e/fx3-wave2.spec.ts`.

## VIP Club (key vip) — `src/components/vip/*`, routes `/vip` · `/account/vip/{points,rewards,benefits}`

PUB-10 + USR-V1…V4, DEMO credits only (full rules: **VIP.md**). Data: `src/lib/api/vip.ts` (`vipApi`, `vipKeys`,
`useVipSummary` / `useVipPoints` / `useVipRewards`, `useClaimMutation` with one idempotency key per claim target). The published
terms (levels, thresholds, rates, FAQ, "same for every tier") come from `@gp/shared/vip` — the same config the API enforces — so
the public page needs no request.

| File | Notes |
| --- | --- |
| `parts.tsx` | `VipFrame` (breadcrumb, title, 4-tab sub-nav as underline tabs ≥ 768 / scrolling pills below, guest sign-in gate, compliance footer), `ProgressBar`, `Credits`, `TierPill`, `BlockedNotice`, `ClaimErrorNote`, `PlayWithinLimitsCard`, `useServerNow` |
| `format.ts` | pure helpers (unit-tested): DEMO / points formatting, UTC labels, countdowns, level ladder, blocked / claim-error copy, tier benefits, history CSV |
| `tiers.tsx` | `TierCard`, `TierCarousel`, `ComparisonTable` (table ≥ 768, one tier at a time on phones), `PointsLadderCard`, `LevelsGrid` |
| `programme.tsx` · `level.tsx` · `points.tsx` · `rewards.tsx` · `benefits.tsx` | PUB-10 · USR-V1 · USR-V2 · USR-V3 · USR-V4 |

QA: `apps/web/test/vip.test.tsx` (state matrix), `apps/web/e2e/vip.spec.ts`
(`E2E_BASE_URL=… E2E_API_URL=… pnpm --filter @gp/web test:e2e -- e2e/vip.spec.ts`), screenshots in `test-results/visual/vip/`.

## Community boards (key community) — `src/components/community/*`, routes `/winners` · `/leaderboard`

PUB-05 + PUB-06 (full rules: **COMMUNITY.md**). Data: `src/lib/api/community.ts` (`communityApi`, `communityKeys`, `useWinners` / `useWinnersSummary` /
`useLeaderboard` / `useMyStanding` / `useCommunityPreferences` / `useSetCommunityPreferences`); names, windows, schemas and view contracts come from
`@gp/shared/community`. Public pages need no sign-in; filters live in the URL (`parseWinnersFilters` / `winnersSearch`, `parseBoardParams` / `boardSearch`).

| File | Notes |
| --- | --- |
| `format.ts` | pure helpers (unit-tested): amounts + units (`unitText`, `amountSpoken`), UTC labels, countdown to a REAL reset, URL ⇄ filter state (never an API-refused combination), range / paging, win details, standing notes, `playBlocked` (no play CTA on a break / region / hold) |
| `parts.tsx` | `CommunityFrame`, `PlayerName` (avatar + name, "Hidden player" muted), `ProofLink`, `Pagination`, `CommunityFooter`, `useServerNow`, route map |
| `winners.tsx` | `WinnersPage`: latest-round banner + podium, 4-stat strip, filter bar (inline ≥ 768 · "Filters" bottom sheet < 768), table ≥ 1440 / compact rows below, pagination, empty / no-match / error / stale states, info cards |
| `leaderboard.tsx` | `LeaderboardPage`: period + metric controls, hero with a real countdown (none for all time), podium, standings, "Your standing", rules, "Boards are optional" |
| `privacy-setting.tsx` | `PublicBoardsSetting` (Account → Notification preferences): switch OFF by default, saved on change, masked / handle choice, live preview, error with honest outcome text |

**One public-boards setting.** `PUBLIC_BOARDS_SURFACES` / `PUBLIC_BOARDS_OFF_NOTE` (`community/format.ts`) are the single wording of the account card and of the promotion switches (`PUBLIC_BOARDS_HELP` lists every surface: Winners Hall, leaderboards, tournament table, Global Pool round / draw / feed pages, Orbit Rush live bets); "off" says exactly what it covers (no public surface names you; the inviter sees you masked). The promotion switches show `publicBoardsPreview()` from the SERVER's `nameStyle` and a change calls `invalidatePublicIdentity()` (`lib/api/community.ts`): `['community']`, `['promotions']`, `poolKeys.all` and `orbitRushKeys.all` refetch at once instead of after the 30 s poll.

QA: `apps/web/test/community.test.tsx` (state matrix), `apps/web/e2e/community.spec.ts` (needs a scratch `E2E_DATABASE_URL`),
screenshots in `test-results/visual/community/`.

## Onboarding-exempt pages and the finish-setup state (verify3 runner#0 / truth#0)

`INFO_PAGES` in `lib/auth/routes.ts` (VIP, Winners Hall, Leaderboard, affiliates, every promotion page, `/r/<code>`) are open to a signed-in member who has **not** finished onboarding, but their member queries are
disabled (`usePlayerDataReady()` / `usePlayerOnboarded()`), and **a disabled TanStack query with no data is `isPending` forever**. Rules for every page on those routes:

- Ask `useOnboardingPending()` (`components/states/onboarding-pending.tsx`: member + profile answered + `onboardingRequired === true`) BEFORE any `isPending` guard, and render the ONE shared prompt where the personal state would be:
  `<OnboardingPrompt what="…" open="…" />` = "Finish setting up your account to see your own **{what}** — **{what stays open}**." + a "Finish setup" button to `/onboarding`. No request is sent, nothing is claimable.
- A skeleton / "Loading …" only while something really loads: the profile (`auth.syncing`) or the query (`fetchStatus !== 'idle'`) — never for a disabled query. A failed read is an `ErrorState` with a retry.
- Where it is wired: `/vip` hero + a full-width prompt (`vip-onboarding`, CTA becomes "Finish setup"); `VipFrame` (`/account/vip*`) and `ReferralsPage` (`/account/referrals/*`) replace their body by the prompt (those routes normally redirect to
  `/onboarding` first); `/leaderboard` "Your standing" (`standing-onboarding`) and the optional card's "Finish setting up your account to play" line; every promotion page (`promo-onboarding`, the same component); the tournament YouCard
  shows `ErrorState` ("your rank", Try again) when `GET /promotions/tournament/me` fails (`you-error`). `/winners`, `/affiliates` and `/r/<code>` have no member query behind a skeleton (audited).
- Tests: `test/fx6-wave2.test.tsx` renders each page with `onboardingRequired: true` and asserts no `aria-busy` / "Loading" and the prompt; `e2e/fx6-wave2.spec.ts` does the same in a browser at 1440 / 768 / 390.

## Games kit (P1) — `src/components/games/kit/*` (import from `@/components/games/kit`)

**NON-MONETARY SIMULATION.** Every game uses **DEMO credits only** (label `CREDITS_LABEL` = "DEMO credits · no cash value",
unit `DEMO`), never USDT; bet panels always show **"Fees 0.00"** and **"You can lose your stake"**. Outcomes come only from
the server (commit–reveal seeds); the browser verifier re-derives them with `verifyBet()` from `@gp/shared/fair`.
API wrappers + hooks: **`src/lib/api/games.ts`** (`gamesApi`, `gameKeys`, `useGameCatalogue`, `useCatalogueGame`,
`useDemoCredits`, `useSeeds`, `useGameBets`, `useBetVerification`, `usePlaceBet`, `useResetCredits`, `useRotateSeed`,
`applySettledBet(qc, slug, bet)` for stateful games, `classifyGameError(err)` → `{ kind, message, details }`).

Routes: `/games` lobby (PUB-03 + GM-02 catalogue, `?category=`), `/games/<slug>` = the game's **static play route**
(pool-dice, double-side, pool-roulette, orbit-rush, twenty-one) — any other slug falls through to the details page
(PUB-04) via `app/(app)/games/[slug]`; **`/games/<slug>/details`** is the details page for every game (link "Rules &
payouts" there). When your play page lands, keep its slug in `PLAY_SCREENS` (`registry.ts`).

| Export | What it does |
| --- | --- |
| `GameLayout` | Whole game screen: `ShellOverride collapseSidebar` (72 px rail ≥ 1024, burger expands for the visit), `GameHeader` (breadcrumb, title, mechanic / Provably fair / House edge chips, favourite, Provably fair, Rules & payouts), `DemoCreditsChip`, `[panel 340 \| stage]` card, **GM-01** `GameSessionBar`, `below` / `aside` columns, `children` (history, seeds, rail), licence line, `mobileBar`. Props: `slug, title, mechanic, icon, gate, busy, notice, panel, stage, mobileBar, below, aside, onFairness`. Blocking states render `GameNotice` over the dimmed, `inert` stage. |
| `useGameGate()` | `{ gate: loading·guest·onboarding·region·self_excluded·blocked·time_limit·loss_limit·offline·ok, credits, lossLimit (DEMO, daily used from /games/credits), regionName, exclusionEndsAt, exclusionKind, blockedKind (suspended · gaming_blocked), withdrawalsPaused, online, refetch }` — mirrors the server's GAMING_POLICY (server re-checks every bet). `blocked` comes from `accountBlocksGaming(status)` = suspended / `paused.gaming` / a `gaming_blocked` · `account_suspended` restriction only: a withdrawals freeze or a deposits block makes the account gate `under_review` but does NOT stop DEMO play (P3-Q18). `blockedKind` / `withdrawalsPaused` (`accountBlockKind` / `accountWithdrawalsPaused` on the account-status answer) pick what the paused copy may truthfully say (P4-COPY-b). `withdrawals` (`'held' · 'clear' · 'unknown'`, `accountWithdrawalsHold`) is what every copy reads: an account status that is still loading or failed is `unknown` — **never** "no hold" — and only `clear` lets a sentence say withdrawals stay available / aren't affected (P5-COPY-b); `useWithdrawalsHold()` gives it to components that do not hold the gate. |
| `useBetRunner(send, { maxAttempts, onSettled, onError })` | One idempotency key per intent; network/5xx failures **retry with the same key** (DI-07 "Connection lost — bet held on the server"; `phase` placing·reconnecting·settled·failed, `attempt`, `retryNow`); holds the reality check while in flight; a `409 REALITY_CHECK_DUE` refusal asks the RG host to show the reminder. |
| `BetPanel` (Manual/Auto radiogroup) · `BetAmountField` (½ · 2× · Min · Max; Max ≤ balance and table max) · `BeforeYouBet` (house edge, rows, **Fees 0.00 DEMO**, `StakeRiskNote`) · `AutoPlayPanel` + `useAutoPlay(placeOne, gapMs, reveal?)` | Auto-play: required stop-loss, **unticked** confirmation, constant stake (never raised after a loss), stops on stop-loss / profit / count / error / reality check / tab hidden (`autoplay.ts` pure rules, unit-tested). **No early reveal (P4-Q28):** a game that animates its result passes a `useRevealGate()` (`begin()` when the server has settled, `end()` when the marker / coin has landed): "N rolls · net ±X" (`data-testid="auto-progress"`) updates only then, and `gapMs` is the pause AFTER the landing. A bet settled while the player pressed Stop is still counted once it has landed. |
| `amount.ts` | `sanitizeStakeInput`, `parseStake`, `applyPreset`, `stakeCeiling`, `stakeProblem` + `stakeProblemMessage`, `payoutPreview`, `profitPreview` (decimal.js via @gp/shared/money). |
| `DemoCreditsChip` | Balance + "DEMO credits · no cash value" + Reset dialog (once per hour, audited server-side; disabled while `busy`). |
| `GameSessionBar` | GM-01: session time (real clock), net this session + loss-limit meter in DEMO credits, normal / approaching (≥ 80 %) / reached, 18+, Responsible gaming, Take a break, Session details popover (desktop) / bottom sheet (mobile). **`withdrawals` is a REQUIRED prop** (pass `gate.withdrawals`; there is no default, so no call site can silently say "no hold"): the reached-limit line is "…Your history and withdrawals stay available." only for `clear`, else "…Your history stays available." (P5-COPY-b; every page that mounts the bar is rendered in `test/games-pass5.test.tsx`). |
| `SeedDisplay` · `SeedsDialog` · `SeedLine` · `CopyValue` · `shortHash` | Commitment (server seed hash), client seed, next nonce; change client seed / rotate (reveals the server seed); revealed pairs. |
| `VerifyDrawer` (`betId, open, onOpenChange, describeOutcome, formula, noun`) · `verifyInBrowser()` | DI-06: commitment → revealed seed → inputs → result recomputed **in the browser** with `@gp/shared/fair` (editable seeds show the mismatch state; "Rotate seeds & reveal" while the seed is secret). Right drawer ≥ 768, bottom sheet below. |
| `BetHistory` (`slug, columns, summary, onVerify, noun`) · `RecentResults` | DI-05: KPIs (bets / wagered / returned / net), All·Wins·Losses, table ≥ 1024 / cards below, pagination, Verify per row; pill strip of the last 10 results. Give the section `id="my-bets"` via a wrapper `div`. |
| `ResultBanner` · `HowItWorksCard` · `MoreGamesRail` | Win/lose banner (icon + label, ref, nonce, Verify) from the settled bet only; published rules/edge/limits; tile rail. |
| `GameNotice` · `PromptCard` · `PanelNotice` · `GameSkeleton` · `insufficientCopy` | guest, onboarding, region (no bypass hints; withdraw stays primary), self-excluded, blocked, time limit, loss limit, offline, reconnecting; insufficient DEMO credits / bet limits in the panel. **Region and self-excluded / cooling-off render the shared ERR-05 `RegulatoryState` card** (`@/components/compliance`; `exclusionKind` from `useGameGate()` picks the break vs self-exclusion copy, `withdrawalsPaused` drops the withdraw promise while an AML hold applies). While the kind AND the end date are still unknown (account-status / responsible-gaming loading or failed) the card is the neutral "Play is paused on your account" (`data-regulatory-state="paused_unknown"`, "Check again") — never "Permanently", never an invented date (P4-G04). The "blocked" and loss-limit copy comes from `kit/paused-copy.ts` (`blockedNoticeCopy(kind, withdrawalsPaused)`, `lossLimitFunds`, `lossLimitBarCopy`; unit-tested matrix): "withdrawals are not affected" is said only when the gate knows no hold applies and the account is not suspended (P4-COPY-b). Games spread `gateNoticeProps(gate)` into `<GameNotice>`, whose `withdrawals` prop (tri-state; an absent prop is `unknown`, the older boolean `withdrawalsPaused` still means known held / clear) drives the copy: with an `unknown` hold the loss-limit card says only "Your balance isn’t affected by this limit." and the ERR-05 break / self-exclusion / region cards are the neutral "Play is paused on your account" (`data-regulatory-state="paused_unknown"`, "Check again") instead of a card with a "Withdraw your balance" entry (P5-COPY-b). |
| `RefusalNotice` (`error, title, tone?, note?`) · `regulatoryOfGameError(e)` | Panel notice for a refused bet: region (451) / `SELF_EXCLUDED` / `REAL_MONEY_DISABLED` → the ERR-05 `RegulatoryNotice` (region · break or self-exclusion · licence), anything else → `PanelNotice` with the server message + request ref. A region refusal is composed from the account state too (`useWithdrawalsHold()`: held → no "funds are not affected"; unknown → the server's own message + ref). Used by every game's refusal panel — Twenty-One's open-hand "That move wasn't made" included (a refused Double / Split / Insurance for a break, self-exclusion or region shows the ERR-05 notice, other refusals keep the server's message + ref). The `/games` lobby's region banner is the shared `RegulatoryNotice kind="region"`. |
| `useMemberPhase(query)` · `memberPhase(status, isPending)` | `guest · loading · ready` for member-only sections (history, recent results, seeds): a disabled TanStack query stays `isPending` for ever, so guests get a "Sign in to see your …" line straight away, never a skeleton (G02). |
| `lockStake(credits, stake, base?)` · `freezeBet(gate, stake, base?)` · `presentGate(gate, frozen)` · `validationBalance(live, frozen)` (`kit/freeze.ts`) | No early reveal: the credits a game shows while a bet is in flight (pre-bet balance — or a previous unrevealed bet's balance — minus the locked stake). `freezeBet` snapshots what the gate shows when a bet starts — credits with the stake locked, loss-limit meter, gate — plus the balance the stake was validated against; `presentGate` presents that snapshot until the result has landed; `validationBalance` is the balance every stake message (Not enough DEMO credits, amount error, Reset, the Roll / Flip label) reads: the balance captured at the start while the bet is in flight. The LIVE credits may already carry the settled bet (a refetch lands mid-animation: the RG heartbeat of the first bet per minute invalidates them, and they poll every 30 s), so reading them would show a lost Max stake as "Not enough DEMO credits" with an enabled Reset before the result (P5-Q28). The real balance applies the moment the marker / coin / last card has landed. |
| `MobileBetBar` | < 768 sticky bar above the tab bar: summary + "You can lose your stake" + CTA (render the panel CTA with `hidden tablet:flex`). |
| `registry.ts` | `PLAY_SCREENS`, `GAMES_ROUTES`, `playStateOf(slug)`, `GAME_MOTION` (wheel-spin 4500, coin-flip 1600, card-deal 350, crash-frame 100 from `@gp/tokens`), `GAME_COPY`. |

Reality checks: `holdRealityCheck()` / `requestRealityCheck()` were added (additively) to
`components/rg-history/reality-check.tsx` — hold the reminder while a round is in progress (stateful games: hold from deal
to settle) so it only appears between bets. Reduced motion: the kit's `useReducedMotion()` → show the result instantly
(no roll / spin / flip animation).

### Lobby, details and Pool Dice (key "kit") — `src/components/games/lobby/*`, `src/components/games/dice/*`

| Route | Component | Notes |
| --- | --- | --- |
| `/games` | `GamesLobby` (`lobby/games-lobby.tsx`) | PUB-03 + GM-02: banner (angled block + fanned tile art), category tabs (All · Jackpot · Originals · Table · Slots · Live · Draws & bingo, counts from the catalogue), search (debounced into `?q=`), chips Provably fair · House edge ≤ 1% · Playable now · Favourites (members), sort, Global Pool spotlight (live round from the pool module, gold CTA), DEMO-credits card, sections (≥ 768 grid `minmax(168px,1fr)`; < 768 originals 2-col + "Show all", other sections swipe rails), filters bottom sheet < 768, empty state with matches in other categories, region-restricted tiles (no bypass hints). URL state: `?category=&q=&fair=1&edge=1&playable=1&fav=1&sort=az|edge`. |
| `/games/<slug>/details` · `/games/<slug>` (no play screen) | `GameDetails` (`lobby/game-details.tsx`) | PUB-04: hero (copy + angled art), at a glance, how to play, **payouts computed with `@gp/shared/fair`** (`game-content.ts`), rules (published `FAIR_GAMES` lines), PF explainer, play / limits rail (Fees 0.00 DEMO), RG card, related rail. "Play (DEMO credits)" only when the game has a play screen; otherwise "Play screen coming soon" / "Coming soon" (disabled). Global Pool links to `/pool` (USDT, 0.05 fee line). |
| `/games/pool-dice` | `DiceGame` (`dice/dice-game.tsx`) | DI-01…07 on the kit: `DiceStage` (readout, `DiceSlider` role="slider" ←→/↑↓ ±1.00, Shift ±0.01, PageUp/Down ±10, Home/End; roll marker eases to the REAL result in 800 ms, instant under reduced motion; **no early reveal** — bets go through `gamesApi.placeBet` and `applySettledBet` runs when the marker lands (or on unmount), so the balance chip, session bar, loss-limit meter, history and nonce show the pre-roll snapshot minus the locked stake until then (Q28); stake **validation** (Not enough DEMO credits, amount error, Reset, the Roll label) reads the balance captured when the roll started while it is in flight (`freezeBet` / `validationBalance`, P5-Q28 — the P4 rule "always read the live balance" let a credits refetch flip a LOSING Max roll to "Not enough DEMO credits" ~700 ms in; the e2e `games-pass4.spec.ts` P5-Q28 forces a loss at Max and proves the refetch landed mid-roll), and everything that states the result — the caption under the Roll button, "Roll again", the result banner, the auto-play "N rolls · net" line — reads the roll whose marker has LANDED, a reality-check reminder is held until then (P4-Q28)), linked Target ↔ Win chance ↔ Multiplier inputs (`dice-math.ts`, integer hundredths + the server's `dice.diceMultiplier`), Roll over/under radios, Space to roll, Manual/Auto, result banner, recent results, My rolls, seeds, verify drawer, states (loading, out of range, above max with "Set to 1,000.00", insufficient DEMO credits with "Bet X instead" / reset, reconnecting, loss limit, time limit, self-excluded, region, guest). |

`GameTile` (domain) gained additive props: `art` + `gradient` for titles without a GameArt key (`lobby/tile-art.tsx` draws
reels / balls / bingo card / cards / tower / duel curves) and `comingSoon` (tag "Soon", hover "Coming soon · Details", "Coming
soon" in the accessible name). `ShellOverride` gained `collapseSidebar` (used by `GameLayout`).

QA: `BASE_URL=http://localhost:3112 API_URL=http://localhost:4212 node scripts/games-kit-qa.mjs [screen-prefix…]` (fresh DEV
MOCK players per run; fails on horizontal overflow / console errors) → `test-results/visual/games/kit/*.png`; e2e:
`E2E_BASE_URL=http://localhost:3112 E2E_API_URL=http://localhost:4212 pnpm --filter @gp/web test:e2e -- e2e/games-kit.spec.ts`
(lobby → dice → roll → balance = 1,000.00 ± net, USDT wallet unchanged → verify drawer (rotate & reveal, browser
re-derivation, mismatch state) → dropped response replayed with the same idempotency key → auto-play (constant stake) →
details; plus `403 REAL_MONEY_DISABLED` for a non-DEMO currency). Unit tests: `test/games-kit.test.ts`.

### Pool Roulette (key "roulette") — `src/components/games/roulette/*`

European single zero on the kit (decision #35), DEMO credits only (no cash value), Fees 0.00. What a bet covers and pays
always comes from `roulette.coveredNumbers` / `ROULETTE_PAYOUTS` in `@gp/shared/fair` (the server's rule module).

| Route | Component | Notes |
| --- | --- | --- |
| `/games/pool-roulette` | `RouletteGame` (`roulette-game.tsx`) | RL-01…05 + RL-09. Own layout built from kit parts (`GameHeader` + `chips`, `GameSessionBar` above the table, `GameNotice` over the dimmed table, `DemoCreditsChip`, `BeforeYouBet`, `SeedDisplay`, `BetHistory`, `VerifyDrawer`, `useBetRunner`, `useGameGate`): [stage \| 340 px slip] ≥ 1280, stacked below. `RouletteWheel` (SVG, wheel order, 4 500 ms `wheel-spin` token with `--ease-wheel`, ball drops at 71 %, lands exactly on the server's pocket; reduced motion = instant). `RouletteFelt` (≥ 768): 0 · 1–36 · 2:1 · dozens · even-money; pointer targets on lines / edges / crossings (`feltZones()` = 60 splits, 14 streets incl. trios, 23 corners incl. first four, 11 lines); keyboard: roving arrows, Enter = straight, B = bet-type chooser, Delete = take a chip off, Space = spin, Backspace / Ctrl+Z = undo; right-click removes. `RouletteFeltVertical` + `OutsidePanel` (< 768, "Numbers \| Outside bets"), `BetTypeSheet` (bottom sheet on mobile, dialog on desktop), sticky chip tray + Undo / Clear / Repeat + Spin above the tab bar, slip in a bottom sheet. `BetSlip` (Empty · Filled · Over limit · Locked), outcome preview ("If the ball lands on…", expected return), locked card while spinning, per-bet settlement + result banner (win / even / lose) from the server's outcome. Limits are flagged, never auto-changed ("Set Straight · 19 to 1,000.00"). Everything shown while a spin is in flight comes from a snapshot taken when Spin is pressed (`LockedSpin`: pre-spin balance minus the stake, loss-limit meter, gate, slip pre-checks, nonce + commitment) — `/games/credits` keeps polling and the RG heartbeat refetches it after a bet, so live values would already carry the settled spin (a spin that reaches the loss limit would flip the gate early); the e2e asserts the snapshot survives a mid-spin refetch; the reality check is held until the wheel stops. "Repeat" only loads the last bets onto the felt — the player still presses Spin. |
| `/games/pool-roulette/my-bets` | `RouletteHistoryPage` (`roulette-pages.tsx`) | RL-06: period (Today / 7 / 30 days / All, UTC) + result filters sent to `GET /games/pool-roulette/bets?from&result` (KPIs follow the filters), table ≥ 1024 / cards below, row details (per-bet settlement, seeds, Verify, "Repeat these bets" → `/games/pool-roulette?repeat=1`), your last 50 pockets with the independence note, session & limits card. |
| `/games/pool-roulette/rules` | `RouletteRulesPage` | RL-07: "Where each bet goes" (static felt with example chips), inside / outside pay tables computed from the shared rules, how a spin works, limits (largest single win = 1,000.00 × 35), RG card. |
| `/games/pool-roulette/fairness` | `RouletteFairnessPage` | RL-08: choose a spin (`?bet=<id>`), rotate & reveal, editable seeds, five steps recomputed in the browser with `verifyInBrowser()` (HMAC block 0 → f → × 37 → pocket → per-bet sum), "check it yourself" pseudo-code. |

Kit fix (shared, layout only): `GameSessionBar` (desktop) renders the "New bets are paused" line as a full-width row under the stats — as a sibling flex item it squeezed the stats into a column at ≥ 1280 in the Limit reached state.

Kit fix (shared, behaviour-preserving): `verifyInBrowser` compared outcome values with `JSON.stringify`, which is key-order
sensitive — a roulette outcome (nested `bets[]`) read back from JSONB therefore showed a false "doesn't match"; it now
compares key-sorted JSON (`test/games-roulette.test.ts` covers it).

QA: `BASE_URL=http://localhost:3114 API_URL=http://localhost:4214 node scripts/games-roulette-qa.mjs [RL-0x…]` →
`test-results/visual/games/roulette/*.png` (+ `_vp` viewport shots on mobile); e2e:
`E2E_BASE_URL=http://localhost:3114 E2E_API_URL=http://localhost:4214 pnpm --filter @gp/web exec playwright test e2e/games-roulette.spec.ts`.
Unit tests: `test/games-roulette.test.ts`.

### Double Side (key "dice-coinflip") — `src/components/games/coinflip/*`

DEMO credits only ("DEMO credits · no cash value"); the side always comes from the server's commit–reveal seeds and the
browser re-derives it with `verifyBet()` (`@gp/shared/fair`). Fees 0.00 on every bet panel.

| Route | Component | Notes |
| --- | --- | --- |
| `/games/double-side` | `CoinflipGame` (`coinflip-game.tsx`) | CF-01…03 + CF-06 on `GameLayout arrangement="stacked" sessionBarPosition="above" panelCredits={false} headerChips` (CF frames: one card, Heads card \| coin \| Tails card ≥ 1024, coin + compact picks below; full-width bet bar with Manual/Auto + DEMO credits chip, Bet amount, "This flip" tiles, Fees 0.00 line, `StakeRiskNote`, CTA "Flip for Heads · 10.00 DEMO"). `CoinflipStage` (`coinflip-stage.tsx`, `role="radiogroup"` "Your pick", ←→ / H / T, Space flips), `FlipCoin` (`coin.tsx`: CSS 3D + Web Animations, `coin-flip` 1 600 ms token, ≥ 6 half-turns to the SERVER's side via `landingAngle()` — spin length never depends on win/lose; instant under reduced motion; reality check held until the coin lands), `CoinFace` (Heads mint + logo medallion, Tails silver + pool glyph, never gold), `SideDisc` (H/T). States: loading skeleton, guest, insufficient DEMO credits ("Bet X instead" / reset), above max ("Set to 1,000.00"), connection lost (CF-06 inline banner above the picks — same idempotency key, Retry now, the stage stays visible), DEMO credits failed to load (server error: "Couldn’t load your DEMO credits" + Try again, flipping paused), loss / time limit, self-excluded, region, offline (kit `GameNotice`). **No early reveal:** bets go through `gamesApi.placeBet` and `applySettledBet` runs only when the coin lands (or on unmount), so the balance chip, session bar, recent strip and nonce never show the outcome before the animation does; while a flip is in flight they show the pre-flip balance minus the locked stake — gate and loss-limit meter included, and the stake is validated against the balance captured when the flip started, so a credits refetch mid-turn changes nothing on screen (P5-Q28). Recent results (last 12 landed sides, counts, `#my-bets`) + "How Double Side works" + `SeedDisplay` + `MoreGamesRail`. **Legacy DEMO history rows** (no params, dice-shaped outcome — written before the engine) are tolerated everywhere a side is shown (`engineFlip()` in `coinflip-math.ts`): a neutral `LegacyDisc` / "—" and "Not replayable (legacy demo record)", left out of the Heads / Tails tallies, never "landed Tails", never through `mappingLine` (P4-G01). Auto-play: "N flips · net" waits for the coin to land (reveal gate, P4-Q28). |
| `/games/double-side/my-flips` | `MyFlipsPage` (`my-flips.tsx`) | CF-04: period (Today · 7 days · 30 days · All, UTC) + Picked Heads/Tails + Wins/Losses + search (flip ID or nonce) → `GET /games/double-side/bets?from&pick&result&search` (KPIs follow the filters: flips, wagered, net, landed Heads/Tails), table ≥ 1024 with expandable detail row (hash, client seed, nonce, `0.2288 → below 0.5000 → Heads`, Verify this flip, Copy details) / cards below, rows per page + pagination, Export CSV (`/history/game-rounds/export?game=double-side`). A legacy DEMO record expands to "Not replayable (legacy demo record)" instead of a result line (P4-G01; `FlipDetail` / `detailText` are exported for tests). |
| `/games/double-side/fairness` | `CoinflipFairnessPage` (`fairness.tsx`) | CF-05: load a flip (`?bet=<id>` or flip ID / nonce), secret seed → "Rotate seeds & reveal", editable server seed / client seed / nonce re-derived with `verifyInBrowser()` (verified / failed — e.g. a 63-char seed), "Verify with your own tools" with the flip's real HMAC values, "Your seeds" (previous pair revealed, new commitment, client seed, rotate), "How a flip is decided" (commit → combine → scale `u32 ÷ 2³²` → map → pay). |

Shared: `CoinflipSubpage` + `CoinflipTabs` (`coinflip-pages.tsx`: breadcrumb, session bar, Play · My flips · Fairness · Rules
& payouts — "All flips" is left out, there is no all-player feed), `coinflip-math.ts` (pure helpers, unit-tested),
`routes.ts` (`COINFLIP_ROUTES`). Kit additions (additive): `GameLayout` props `arrangement`, `sessionBarPosition`,
`panelCredits`, `headerChips`; `GameHeader` `chips` (second row); `BetHistory` `actions` (Pool Dice now has DI-05 "Export
CSV"); `useGameBets(slug, page, pageSize, filters?)` / `gamesApi.bets(…, filters?)` + `GameBetsFilters`.

QA: `BASE_URL=http://localhost:3113 API_URL=http://localhost:4213 [WIDTHS=1440,390] node scripts/games-coinflip-qa.mjs [CF-0x…]` (includes `CF-01_loading`, `CF-02_flipping-motion` — a real flip captured mid-turn with motion on — and `CF-06_credits-error`) →
`test-results/visual/games/dice-coinflip/*.png` (fresh DEV MOCK players; fails on overflow / console errors); e2e:
`E2E_BASE_URL=http://localhost:3113 E2E_API_URL=http://localhost:4213 pnpm --filter @gp/web exec playwright test e2e/games-dice-coinflip.spec.ts`.
Unit tests: `test/games-coinflip.test.tsx`.

### Orbit Rush (key "crash") — `src/components/games/crash/*`

Live crash rounds (decision #42) over socket.io **`/crash`**, DEMO credits only ("DEMO credits · no cash value"), Fees
0.00, house edge 1.00 % at every target. Everything live comes from the server: phases, 100 ms multiplier frames
(`crash-frame` token), crash points and the bets other players really placed — nothing is simulated or fabricated
client-side, and every countdown is the server's `startedAt` / `nextRoundAt` corrected by the measured clock offset.
API wrappers + hooks: **`src/lib/api/orbit-rush.ts`** (`orbitRushApi`, `orbitRushKeys`, `useCrashRounds`,
`useCrashStats`, `useCrashVerification`, `useCrashMyBets`; player keys live under `['games-kit', …]` so sign-out clears them).

| Route | Component | Notes |
| --- | --- | --- |
| `/games/orbit-rush` | `CrashGame` (`crash-game.tsx`) | CR-01…04, CR-06, CR-08. [bet panel 320 \| stage \| live bets 340] ≥ 1280, [panel \| stage] + live bets below at 1024, stacked below. Kit parts: `GameHeader` (+ Max / Bet chips), `DemoCreditsChip`, `BetPanel` Manual/Auto, `BetAmountField`, `GameSessionBar`, `GameNotice` (guest is not blocked — watching is public), `StakeRiskNote`, `LicenceLine`, `useBetRunner` (one idempotency key per bet, retried with the same key), `useAutoPlay`, `useGameGate`. `ReadoutCard` + `CrashCurve` (SVG in real pixels; samples `crash.multiplierAt` on server frames up to the last frame received, auto cash-out line, my cash-out marker + callout, red once crashed) + `RoundFooter` (seed hash, Verify). Bet panel summary per state (If the round reaches T · Your bet · Your position at m with "Chance to reach T" = m ÷ T · Cashed out · Result), CTA Place bet / Bet placed / Cash out · value / Cash out unavailable offline / Bet next round (queued, cancellable) / Not enough DEMO credits; Space = primary action. `ResultCard` from MY settled bet only. A round in progress is never interrupted: with my bet in the air no gate notice covers the stage, and the reality check is held until the bet settles. Mobile: recent strip, compact readout + curve, 3 summary tiles, sticky bet bar above the tab bar. **No live round (P5-ORB, `live-wait.ts`):** the stage keeps its skeletons only for the connecting window (`LIVE_ROUND_WAIT_MS` = 8 s); with no round after that — the server answered with none (crash loop idle) or nothing arrived — `LiveRoundUnavailable` (`data-testid="crash-live-unavailable"`, `data-phase="unavailable"`) says "Waiting for the next round" / "Live round unavailable" with "Check again" (`CrashLiveClient.refresh()`: reconnects a dropped socket, reloads REST and fills a state that still has no round); no multiplier, countdown or bets are shown, the primary action is the disabled "Waiting for the next round", and a round that arrives clears it. **Load error (P6-ORBR):** when no snapshot could be loaded at all (REST failed and nothing arrived over the socket) the stage is the ERR-02 `ErrorState` (`data-phase="error"`, "Try again"), which retries with `CrashLiveClient.refresh()` exactly like "Check again": `retryNow()` returns early for a connected socket, so with the socket connected but silent "Try again" did nothing even after REST recovered; `refresh()` re-fetches REST (and reconnects a dropped socket first). Tests: `test/games-pass6.test.tsx`, `e2e/games-pass6.spec.ts`. |
| (dialog) | `AutoPlayDialog` (`autoplay-dialog.tsx`) | CR-06: fixed bet (never raised after a loss), REQUIRED auto cash-out target + stop-loss, optional profit stop, ≤ 100 rounds, UNTICKED "I understand I can lose my stake in every auto round" every time it opens; dialog ≥ 768, bottom sheet below. Auto-play places one ordinary bet per betting window and stops on stop-loss / profit / count / refusal / reality check / tab hidden / lost connection. |
| `/games/orbit-rush/rounds` | `RoundHistoryPage` (`crash-pages.tsx`) | CR-05: Last 50 · Today · 7 days + round search, table ≥ 1024 / cards below (players, wagered, paid out in DEMO credits, ended, Verify), rows per page; `#statistics` Game statistics (24h/7d/30d KPIs vs expected, distribution bars with the published 0.99 ÷ m marker, independence note) + "Your session · Orbit Rush" (my bets since the RG session start). |
| `/games/orbit-rush/my-bets` | `MyCrashBetsPage` | My crash bets + summary (All · Cashed out · Lost), Verify per round. |
| `/games/orbit-rush/fairness?round=N` | `CrashFairnessPage` | CR-07: recomputes the round in the browser with `verifyRoundInBrowser()` (`crash-math.ts` → `crash.crashCommitment`, `crash.verifyChainSeed`, `crash.crashPointOf` from `@gp/shared/fair`): commitment, hash-chain position, crash point vs recorded; editable seed shows the mismatch; "seed still secret" for a live round; verify another round; report. |

`live-client.ts` = `CrashLiveClient` (external store: snapshot / phase / tick / bet / cashout / crashed, my bet merged
from events, ack errors → `ApiRequestError`, lost acks → `ApiNetworkError` so callers retry with the same key, REST
fallback for bets while the socket is down, `waitFor()` for auto-play, reconnect attempts 1…5 then offline + Retry now);
`use-crash-live.ts` = `useCrashLive()` (one connection per screen, re-auth on sign-in/out) + `useServerNow()`.
`crash-math.ts` = pure helpers (win chance 99 ÷ T, conditional chance, payout/profit with decimal.js, targets, ticks,
curve samples, median, pill tones, browser verification).

QA: `BASE_URL=http://localhost:3115 API_URL=http://localhost:4215 node scripts/games-crash-qa.mjs [CR-0x…]` against an
API with `CRASH_LOOP_ENABLED=true` (real rounds; fresh DEV MOCK players) → `test-results/visual/games/crash/*.png`;
e2e: `E2E_BASE_URL=http://localhost:3115 E2E_API_URL=http://localhost:4215 pnpm --filter @gp/web exec playwright test e2e/games-crash.spec.ts`.
Unit tests: `test/games-crash.test.ts`.

### Twenty-One (key "blackjack") — `src/components/games/blackjack/*`

Blackjack against the dealer on the kit, DEMO credits only ("DEMO credits · no cash value"), Fees 0.00, house edge ≈ 0.50 %
with basic strategy. The hand lives on the server (`POST /games/twenty-one/hands`, `…/hands/:id/action`,
`GET …/hands/current`): every deal and every decision is ONE request with ONE idempotency key (kit `useBetRunner`,
retried with the same key after a dropped connection), only the server's `allowedActions` are enabled, the dealer's
hole card stays `null` until the server settles the hand, and every result shown is the server's. Totals, the shoe and
the verifier use `blackjack` / `verifyBet()` from `@gp/shared/fair` (no duplicated maths). API wrappers + hooks:
**`src/lib/api/twenty-one.ts`** (`twentyOneApi`, `twentyOneKeys`, `useBjCurrent`, `useBjHands` — history keys live
under `gameKeys.bets('twenty-one')` so `applySettledBet` refreshes them).

| Route | Component | Notes |
| --- | --- | --- |
| `/games/twenty-one` | `TwentyOneGame` (`bj-game.tsx`) | BJ-01 … BJ-05, BJ-09. `BjHeader` (art, breadcrumb, chips, Play · My hands · Rules · Fairness tabs, favourite) · [340 px panel \| felt] ≥ 1024. Panel: `DemoCreditsChip`, kit `BetAmountField`, `ChipTray` (1 · 5 · 10 · 25 · 100, roving arrows) + "tap the bet spot to add", Undo / Clear / Rebet, Deal · Hit / Stand / Double · +x / Split · +x ("Split again" disabled after a split) · Rebet & deal / Change bet / Verify hand, "If you win this hand" (decimal.js `payoutTable`), Fees 0.00, `StakeRiskNote`, keyboard Space · H · S · D · P. `BjTable` (`bj-table.tsx`): table-limits placard, shoe, dealer zone, "Blackjack pays 3 to 2" print, hands with totals (gold only for a paid 3:2), bet pills, status line, overlay. Cards (`cards.tsx`, `PlayingCard` / `CardBack` / `MiniCard`) land one per beat in shoe order (`revealPlan` — card-deal 350 ms + fast 150 ms; hole card turns over before the dealer draws); reduced motion = instant. Balance, session bar (net, loss-limit meter), the loss-limit / paused gate notice and history only move when the last card is down (`freezeBet` snapshot from the deal / decision until the settlement's last card, P5-Q28). Overlays: insurance card (≥ 768) / bottom sheet (< 768) with stake, 2:1 return and the ≈ 7.4 % insurance edge; result card (`ResultCard`, real settled hand, ref + time + Verify); connection lost ("your hand is safe", attempt n of 5, Retry now); gate notices (guest, onboarding, region, self-excluded, blocked, limits, offline) only when NO hand is open — an open hand can always be finished (self-exclusion pauses Double / Split / Insurance only). Recovery: an open hand from `GET …/hands/current` is restored with a "Reconnected — hand BJ-x restored" banner; a hand finished in another tab is loaded as settled. Reality checks are held from deal to the last card. Mobile: sticky bar above the tab bar (Deal / 2 × 2 actions / Rebet & deal), result card under the felt, `GameSessionBar`, bet card. Lower row: `RecentHands`, `TableRulesCard`, kit `SeedDisplay`. |
| `/games/twenty-one/my-hands` | `MyHandsPage` (`bj-pages.tsx`) | BJ-06: KPIs (hands, wagered incl. doubles/splits/insurance, net, W · L · P by net), result chips → server `outcome` filter (All · Wins · Losses · Pushes · Blackjacks · Busts · Splits & doubles), period (Today / 7 / 30 days / All, UTC), search (hand ID or nonce), table ≥ 1024 (hand, bet, your hand, dealer, decisions, result, net, Verify) / cards below, expandable "What happened" (`handTimeline`) + seed pair + Verify / Copy hand data, pagination, Export CSV. |
| `/games/twenty-one/rules` | `BjRulesPage` | BJ-07: how to play, table rules, payouts (computed for a 10.00 bet), basic strategy hard-totals chart (6 decks, S17, DAS), "Play within your limits". Public. |
| `/games/twenty-one/fairness` | `BjFairnessPage` (`bj-fairness.tsx`) | BJ-08: load a hand (`?bet=<id>` or hand ID / nonce), rotate & reveal while secret, editable seeds re-derived with kit `verifyInBrowser()` (commitment, computed vs recorded result; edited seed = failed), shoe order (first dealt cards + 2 not dealt, labelled You / Dealer up / Dealer hole / hits / dealer draws via `shoeSlots`), how the shoe is built, download hand data (JSON). |

API addition (additive, engine module): `GET /games/:slug/bets` accepts `outcome=win|lose|push|blackjack|bust|split_double`
and its summary adds `outcomes { win, lose, push }` (by net) — `apps/api/test/games-twenty-one-history.e2e-spec.ts`.

QA: `BASE_URL=http://localhost:3116 API_URL=http://localhost:4216 node scripts/games-blackjack-qa.mjs [BJ-0x…]` (real hands;
result variants are played from the UI until each comes up) → `test-results/visual/games/blackjack/*.png`; e2e:
`E2E_BASE_URL=http://localhost:3116 E2E_API_URL=http://localhost:4216 pnpm --filter @gp/web exec playwright test e2e/games-blackjack.spec.ts`.
Unit tests: `test/games-blackjack.test.ts`.

### Pinfall + Skyline (key "games-instant-a") — `src/components/games/{pinfall,skyline}/*`

Two instant games on the kit (GM-04 / GM-05), DEMO credits only ("DEMO credits · no cash value"), Fees 0.00, house edge
1.00 %. **No API change**: the engine endpoints of docs/GAMES.md §3 + §5 (`POST/GET /games/{pinfall,skyline}/bets`,
`/seeds`, `/bets/:id/verify`) are used as they are. Every path / result comes from the server's commit–reveal stream; the
browser verifier re-derives it with `verifyBet()` (through the kit's `verifyInBrowser()`); there is no second copy of the
maths. Both slugs are in `PLAY_SCREENS`, so the lobby tile and `/games/<slug>/details` offer "Play (DEMO credits)".

| Route | Component | Notes |
| --- | --- | --- |
| `/games/pinfall` | `PinfallGame` (`pinfall-game.tsx`) | GM-04. Kit `GameLayout` [340 px panel \| stage]: Manual / Auto, `BetAmountField` ("Bet per ball"), Risk radiogroup (Low · Medium · High), Rows `Select` 8–16, "Drop ball · 1.00 DEMO" (Space), "N balls in play" caption, **`BeforeYouBet title="Before you drop"`** (House edge, **Board RTP** exact to 3 dp — 16·Medium is 99.016 %, every generated board 98.98 – 99.00 %, Top bucket with the chance of landing on ANY bucket that pays it, Most likely = every bucket paying ≤ 1×, limits, Fees), `FairRefRow`. Stage: tiles (Board · Balls in play · Stake at risk · Previous ball → "This ball" once landed), `BallBanner`, `PinfallBoard`. Recent results strip + "How Pinfall works" + seeds + more games. One ball at a time (a settled ball is never revealed while another is falling). |
| (component) | `PinfallBoard` (`pinfall-board.tsx`) | SVG board (`boardGeometry(rows)`: row r has r + 3 pegs, rows + 1 buckets). Buckets show the published multiplier, coloured by `bucketTone()` (≤ 1× grey · < 4× green · < 30× amber · ≥ 30× red; the number is always printed). The ball follows the path the SERVER settled (`routePoints` / `ballAt`: one left / right per row, 110 ms per row = `dropDurationMs`), dashed trail, "Row 9 of 16 · landing in ≈ 0.6 s" is the animation's own progress. `ball.state` `dropping` → the board animates and calls `onLanded(id)`; `landed` is drawn at rest (**reduced motion goes straight to landed**). The landed bucket gets the highlight ring and the tag "Landed in 4× · paid 4.00 DEMO"; below: chance per bucket (exact, BigInt: 1 ÷ 65,536 = 0.0015 %); mobile shows the colour legend pills instead of the per-bucket numbers. |
| (component) | `BallBanner`, `RecentBalls`, `StageTile` (`pinfall-parts.tsx`) | A bucket under 1× is **never a win**: the banner is "You won" only for profit, "Bet back" for 1×, and "X back — less than your bet" (amber) below; pills, KPIs and history filters read the NET result (`ballResult()`), not `bet.win` (which is `payout > 0` and true for every Pinfall ball). |
| `/games/pinfall/my-bets` | `MyBallsPage` (`pinfall-pages.tsx`) | Period + outcome chips (Profit · Bet back · Less than bet → `GET …/bets?outcome=win\|push\|lose`, net based) + search (ball ID / nonce), KPIs (balls, wagered, net with the profit / bet back / less counts, returned), table ≥ 1024 / cards below, expandable detail (path L R …, bucket, chance, seeds, Verify, Copy details), CSV export. |
| `/games/pinfall/fairness` | `PinfallFairnessPage` | `?bet=<id>` or ball ID / nonce; rotate & reveal; editable seeds; **"Every row decision"** (`RowDecisionTable`: row · HMAC block · the 4 bytes · mod 2 · Left / Right · rights so far · ✓ against the recorded ball; `rowDecisions()` reads the same `ByteStream`; a unit test pins `u32 mod 2` to the engine's path for 9 board sizes × 60 seeds). |
| `/games/skyline` | `SkylineGame` (`skyline-game.tsx`) | GM-05. Panel: `BetAmountField`, **Target multiplier** (1.01× – 1,000.00×, integer hundredths, ↑ ↓ ±0.10×, Shift ±1.00×, invalid → message + disabled CTA), read-only **Win chance** (99 ÷ target: 49.50 % · 9.90 % · 0.099 %), "Bet 10.00 DEMO", `BeforeYouBet` (Payout on win, Win chance, limits). Stage: `SkylineScene`, `ResultBanner` (settled bet only), `LiveOdds` (win chance · multiplier · payout on win), independence note. Mobile: Target · Win chance · Payout tiles above the scene. |
| (component) | `SkylineScene` (`skyline-scene.tsx`) | City skyline, dashed target line (log scale: 1.00× on the roof line, 100× + at the top, `sceneY`) and a rocket; the readout counts up from 1.00× to the SERVER's result in **one fixed 1.4 s** (`rollValue`: exponential in log space, ends exactly on the result — never longer or different for a win than for a loss); neutral while rolling, green / red + words + icon once landed. Reduced motion = landed at once. |
| `/games/skyline/my-bets` · `/fairness` | `MyRoundsPage` · `SkylineFairnessPage` | Same pages as Pinfall with Wins / Losses chips and the published steps (HMAC → 52 bits H → `floor(99·2⁵² ÷ (2⁵² − H)) ÷ 100` → compare with the target; `limboDraw()` shows H and is pinned to `crash.limboResult` by a test). |

**No early reveal** (same contract as Pool Dice / Double Side): the settled bet is applied (balance, session bar, history,
nonce, recent strip, banner, toasts) only when the ball has rested / the readout has landed (`useRevealGate`,
`freezeBet` / `presentGate` / `validationBalance`, reality check held); auto-play ("N balls · net") waits for the landing.

Kit additions (additive): `BeforeYouBet` gained `title`; **`kit/instant-pages.tsx`** (import it by path,
`@/components/games/kit/instant-pages`): `InstantGameMeta`, `InstantSubpage` + `InstantTabs` (Play · My bets · Fairness ·
Rules & payouts), `InstantHistoryPage<B>` (config: outcome chips, columns, KPIs, detail), `InstantFairnessPage<B>` (config:
recorded / computed wording, steps, own-tools lines, an `extra` slot), `StepsCard`, `FairRefRow`, `normaliseBetSearch`,
`instantPeriodFrom`. Any further instant game can reuse them.

Details pages (PUB-04): `pinfall/pinfall-content.ts` and `skyline/skyline-content.ts` are registered (two additive lines) in
`lobby/game-content.ts`; their payout tables are computed (Pinfall 16·Medium with exact chances, Skyline targets with 99 ÷ target).

QA: `BASE_URL=http://localhost:3122 API_URL=http://localhost:4222 node scripts/games-instant-a-qa.mjs [screen-prefix…]` →
`test-results/visual/games-instant-a/*.png` (1440 / 390, fresh DEV MOCK players, fails on overflow / console errors); e2e:
`E2E_BASE_URL=http://localhost:3122 E2E_API_URL=http://localhost:4222 pnpm --filter @gp/web exec playwright test e2e/games-instant-a.spec.ts`;
unit: `test/games-instant-a.test.tsx`. Deviations from the Figma frames: DEMO credits instead of USDT (and no "≈ $" hint);
no sound / full-screen header buttons (no audio in this build); the quick amounts are the kit's ½ · 2× · Min · Max;
"Top multiplier … per ball" counts both edge buckets (0.0031 %, the Figma 0.0015 % is one bucket); "Most likely" is the exact
chance of the ≤ 1× buckets (78.99 %; Figma 79.6 %); "Balls in play" is 0 or 1.

### Vault Sweeper + High Card (key "games-stateful") — `src/components/games/{vault-sweeper,high-card}/*`

Two **server-held round** games on the kit (GM-03 mines 5×5, GM-08 hi-lo), DEMO credits only ("DEMO credits · no cash value"),
Fees 0.00, house edge 1.00 % (per cash-out / per call), max payout 100,000.00, limits 0.10 – 1,000.00. **No API change**: the
engine endpoints of docs/GAMES.md §3 + §5 are used as they are (`POST/GET /games/{vault-sweeper,high-card}/rounds[/current]`,
`…/rounds/:id/{reveal,action,cashout}`, `/seeds`, `/bets`, `/bets/:id/verify`). Every move is ONE request with ONE idempotency
key (kit `useBetRunner`, retried with the same key after a dropped connection), only what the server says is shown (the mine
layout is `null` until the round is settled; High Card shows only the cards already drawn) and every sure call is refused by the
server as well (Ace "higher or same", King "lower or same" are never offered). The browser verifier re-derives the mines / the
cards with `verifyBet()` from `@gp/shared/fair` (kit `verifyInBrowser()`) — no second copy of the maths. API wrappers + hooks:
**`src/lib/api/vault-sweeper.ts`** (`vaultSweeperApi`, `vaultSweeperKeys`, `useSweeperCurrent`, `MinesBetView`) and
**`src/lib/api/high-card.ts`** (`highCardApi`, `highCardKeys`, `useHiloCurrent`, `HiloBetView`); the open-round caches live under
`['games-kit', slug, 'current']` so sign-out clears them. Both slugs are in `PLAY_SCREENS`, so the lobby tile and
`/games/<slug>/details` offer "Play (DEMO credits)"; the details payout tables are computed from the shared rules
(`vault-sweeper/sweeper-content.ts`, `high-card/hilo-content.ts`, registered in `lobby/game-content.ts`).

| Route | Component | Notes |
| --- | --- | --- |
| `/games/vault-sweeper` | `VaultSweeperGame` (`sweeper-game.tsx`) | GM-03 on `StatefulGameLayout`: [340 px panel \| stage] ≥ 1024, the stage first on mobile (stats → board → recent strip → panel → session bar → round line, sticky Cash out bar). Panel: Manual / Auto, `BetAmountField` (locked while a round is in play), **Mines 1 – 24** (`Select`) + derived **Gems** (25 − mines), the "Total profit" tile (what a cash-out pays right now / what the first gem would pay / how the last round ended), the CTA **Bet · 10.00 DEMO → Cash out 17.10 DEMO** (disabled until the first gem), "Pick a random tile" (the player's own tap — crypto-random over UNREVEALED tiles; the mines are fixed by the seeds before the first pick), `BeforeYouBet` (house edge, "With 3 mines · first gem pays 1.12×" → "Next tile 1.99× · 85.71% safe", limits, max payout, Fees 0.00), the round line "Round VS-30418 · nonce 418 · seeds committed · Verify". Stage: `StatTiles` (multiplier · cash-out value · next safe tile · board; after the round: round result · paid to balance · net · what ended it), `SweeperBoard` (`sweeper-board.tsx`: 25 buttons, one roving tab stop, arrows / Home / End move, Enter / Space reveals, `aria-label` "Row 3 · column 4, gem"; tiles settle in `base` 240 ms), status line, `BoardLegend`, `ResultBanner`. A mine reveals the whole board (hit mine red, other mines and gems you did not pick dimmed). Keys: Space bet / cash out. |
| `/games/vault-sweeper/my-bets` | `SweeperHistoryPage` (`sweeper-pages.tsx`) | My rounds on `RoundSubpage`: kit `BetHistory` (KPIs in DEMO credits, All / Wins / Losses, table ≥ 1024 / cards below, a round still in play is "In play" — never a loss), Verify per round, **Export CSV** (`/history/game-rounds/export?game=vault-sweeper`), seeds card. |
| `/games/vault-sweeper/fairness` | `SweeperFairnessPage` | `?bet=<id>`, the latest settled rounds, or a round ID / nonce; rotate & reveal; editable seeds; the **mine positions re-derived from the revealed seed** drawn on a miniature board next to the server's record ("Identical mine positions" / a failed verification). |
| `/games/high-card` | `HighCardGame` (`hilo-game.tsx`) | GM-08 on `StatefulGameLayout`. Panel: Manual / Auto, bet amount (locked while the run is open), **Higher or same · 1.28× / Lower or same · 3.21× / Skip this card (free)** (≥ 1024 here, below 1024 in the stage — exactly one set of buttons per viewport), "Run profit", CTA **Start run · 5.00 DEMO → Cash out 10.75 DEMO**, `BeforeYouBet` (house edge per call, the chance · multiplier of both calls). Stage: `StatTiles` (run multiplier · cash-out value · right calls · skips "Free · no payout change"), `HiloCardStage` (`hilo-table.tsx`: the fresh-deck stack, the card showing in big `PlayingCard` from the Twenty-One module — Ace low, King high —, `CallCard`s with chance, multiplier and "If right: 13.80 DEMO"; a sure call is dimmed "Not offered — every card is the same or higher than an Ace, so the call can’t lose"; after a wrong call the drawn card sits in the big face and the called side says "Your call · wrong"), `RunStrip` ("This run": every card with the call that led to it, ✓ / ✗, skips), status line, `ResultBanner`. Keys: Space start / cash out · H higher · L lower · S skip. "If right" is stake × truncated(exact run multiplier × step), the exact multiplier being re-derived from the shown cards with `hilo.hiloStepMultiplier` (`runExact`, unit-tested against the server's `hiloPlay` over replayed runs). |
| `/games/high-card/my-bets` · `/fairness` | `HiloHistoryPage` · `HiloFairnessPage` | The same pages for runs; the fairness proof is a table of every draw (n 0 – 51 → card, your move, right / wrong) re-derived in the browser. |

**Recovery** (`useStatefulRound`): an open round from `GET …/rounds/current` is restored after a reload / reconnect / in another tab
("Reconnected — round VS-… restored", the stake stays locked, the board shows exactly what the server holds); a round finished in
another tab is loaded as settled (`GET /games/bets/:id` carries no `round` view, so the hook's `hydrateSettled` option rebuilds it
from the stored outcome — `withSettledRound` in `sweeper-math.ts` / `hilo-math.ts` — and the refused move shows "That round is
already over", never a raw id; `e2e/games-stale-tab.spec.ts`); back online with an open round resyncs; **Connection lost — your round is safe** (attempt n of 5,
Retry now) while the same key is retried, or "Reload round" when an answer never arrived (the server may already have applied it —
a move is never applied twice). A round that is open is never covered by a gate notice: self-exclusion, a limit or a region block
only refuse NEW rounds ("New rounds are paused"), guest / onboarding still block. **No early reveal** (same contract as Twenty-One):
a settling response is held until the tile / card has landed (`landMs` 390 ms / 350 ms; instant under reduced motion) — only then
the balance, session bar, history, result card and toasts move, the stats keep what they showed, the mines stay hidden, and
everything that states a balance is the snapshot taken when the move started (`freezeBet` / `presentGate`, P5-Q28); a reality check
is held from the start to the landed result.

**Auto-play** (kit `AutoPlayPanel` + `useAutoPlay`: required stop-loss, UNTICKED confirmation, constant stake — never raised after a
loss —, stops on stop-loss / profit / count / error / reality check / hidden tab): every auto round is an ordinary round with one
request per step. Vault Sweeper: *gems per round* N → start, N random tiles, cash out (a mine ends the round). High Card: *right calls
per run* N → start, the likelier side each card (a tie → higher or same, never a sure call, never a skip), cash out after N right calls.
A Stop mid-round finishes the round safely (first gem / right call, then cash out). "N rounds · net" waits for the landing.

Kit additions (additive, import from `@/components/games/kit`): **`useStatefulRound`** (the recovery / no-early-reveal engine above),
**`StatefulGameLayout`** + `roundBlockingKind`, **`StatTiles`**, `RoundRefLine`, `RoundRestoredBanner`, `RoundConnectionCard`,
`useRetryIn`, `RoundTabs`, **`RoundSubpage`** + `roundRoutes` / `roundTabs`, `ExportRoundsButton`, **`RoundVerifier`** +
`RoundFairnessBody` (`derivation` slot for the game-specific proof). `BetHistory` / `RecentResults` now treat `status: 'active'` rows
as "In play" (no win / loss verdict, no profit) — behaviour-preserving for instant games.

QA: `BASE_URL=http://localhost:3121 API_URL=http://localhost:4221 node scripts/games-stateful-qa.mjs [screen-prefix…]` →
`test-results/visual/games-stateful/*.png` (1440 / 390, fresh DEV MOCK players, real rounds, fails on overflow / console errors); e2e:
`E2E_BASE_URL=http://localhost:3121 E2E_API_URL=http://localhost:4221 pnpm --filter @gp/web exec playwright test e2e/games-stateful.spec.ts`;
unit: `test/games-stateful.test.tsx`. Deviations from the Figma frames: DEMO credits instead of USDT (no "≈ $" hint, no Deposit); no
sound / full-screen header buttons (no audio in this build); the quick amounts are the kit's ½ · 2× · Min · Max; the "Gems" field is
a derived read-only value; the recent-results strip is the kit's (last 10, newest first); "Max payout per bet" reads "Max payout";
High Card's "If right" follows the server's truncation (13.80 where the frame shows 13.75).

### Fortune Ring + Pool Keno (key "games-instant-b") — `src/components/games/{fortune-ring,pool-keno}/*`

Two instant games on the kit (GM-06 wheel, GM-07 keno), DEMO credits only ("DEMO credits · no cash value"), Fees 0.00, house edge
1.00 % (Fortune Ring exactly on every ring; Pool Keno 1.00 – 1.35 % per table — the panel shows the exact edge and RTP of the
table you picked, e.g. 6 picks · Classic = RTP 98.997 %, edge 1.003 %). **No API change**: the engine endpoints of docs/GAMES.md
§3 + §5 are used as they are (`POST/GET /games/{fortune-ring,pool-keno}/bets`, `/seeds`, `/bets/:id/verify`). Every segment /
drawn number comes from the server's commit–reveal stream; the browser verifier re-derives it with `verifyBet()` (kit
`verifyInBrowser()`); there is no second copy of the maths — the "how it is drawn" tables only SHOW the published arithmetic and a
unit test pins them to `wheel.playWheel` / `keno.kenoDraw` over hundreds of seeds. Both slugs are in `PLAY_SCREENS`, so the lobby
tile and `/games/<slug>/details` offer "Play (DEMO credits)"; the details payout tables are computed from the shared rules
(`fortune-ring/ring-content.ts`, `pool-keno/keno-content.ts`, registered in `lobby/game-content.ts`).

| Route | Component | Notes |
| --- | --- | --- |
| `/games/fortune-ring` | `FortuneRingGame` (`ring-game.tsx`) | GM-06 on `GameLayout` [340 px panel \| stage]: Manual / Auto, `BetAmountField` ("Bet per spin"), Risk radiogroup (Low · Medium · High, arrow keys), Segments `Select` 10 · 20 · 30 · 40 · 50, "Spin · 10.00 DEMO" (Space), **`BeforeYouBet title="Before you spin"`** (House edge, Return to player exact to 3 dp = 99.000 % on every ring, Top multiplier with the exact chance of landing on ANY segment that pays it, No-win segments "15 of 30 · 50.00%", limits, Fees). Stage: tiles (Ring · Stake · Status → Result · Previous spin → Paid to balance), `InstantResultBanner` (landed spin only), `FortuneWheel`, `RingLegend` (every multiplier of the ring with segment count and exact chance), recent results (under the wheel on mobile, in the lower row ≥ 768). |
| (component) | `FortuneWheel` (`ring-wheel.tsx`) | SVG ring of 10–50 sectors coloured by `ringTiers()` (rank among the paying multipliers: lowest green · … · highest gold, 0× grey — Medium · 30 reads grey · green · sky · violet · gold like GM-06), fixed pointer, centre readout (Ready · Spinning… "Result already fixed by your seeds" · "3.00×  You won 30.00 DEMO" / "No win this spin"). The ring turns **5 full turns in 4 500 ms (`wheel-spin` token, `--ease-wheel`)** and lands on the CENTRE of the segment the server settled (`landingRotation()`; the same turns and time for a win and a loss, never a near-miss stop); reduced motion = at rest at once. The pill "Spinning · lands in ≈ N s" is the animation's own clock, never a server deadline. |
| `/games/fortune-ring/my-bets` · `/fairness` | `MyRingSpinsPage` · `FortuneRingFairnessPage` | The kit's instant history / verifier pages (`InstantHistoryPage`, `InstantFairnessPage`): Profit · No win chips (net result) and the segment pill; the verifier adds **"How the segment is drawn"** (`SegmentDerivationTable`: the first 4 bytes, rejected values, value mod n, segment, published multiplier, ✓ against the recorded spin). |
| `/games/pool-keno` | `PoolKenoGame` (`keno-game.tsx`) | GM-07 on `GameLayout`: Manual / Auto, "Bet per draw", Risk `Select` (Low · Classic · Medium · High), **Quick pick** (the player's OWN numbers: crypto-random integers with rejection sampling, `quickPick()`; 6 when the board is empty, otherwise the same count) and **Clear**, "Your picks N of 10" (progress, sorted list; "Drawn: …" after the draw), "Bet 1.00 DEMO · 6 picks" (disabled with "Pick 1–10 numbers to bet" until a ticket is valid), `BeforeYouBet` (Return to player and house edge of THIS table, Draw "10 numbers from 40", Top payout, "With 6 picks, 0 or 1 hit (52.60% of draws) pays nothing."). Stage: tiles (Picks → Draw n of 10 → Hits "3 of 6" · Risk · Stake · Top payout → Payout), `InstantResultBanner`, `KenoBoard`, `KenoPayTable` ("Payout for 6 picks · Classic risk": every hit count with its multiplier and exact hypergeometric chance, the landed row marked), `KenoLegend`. |
| (component) | `KenoBoard` (`keno-board.tsx`) | 1–40 grid (8 columns ≥ 768, 5 on a phone, cells ≥ 44 px): `aria-pressed` toggles, one roving tab stop, arrows / Home / End move, Enter / Space picks. An 11th number is refused with a message (never swapped). After a bet the server's 10 numbers appear **one by one in draw order (240 ms each = `base` token)**: a drawn pick is a HIT (check + "HIT"), a drawn number you did not pick is "DRAWN", a pick that never came up is "NOT DRAWN" only once the whole draw is on the board — state is always words + icon, never colour alone. Changing a pick / the risk after a draw starts a new ticket (the overlay and banner go away). |
| `/games/pool-keno/my-bets` · `/fairness` | `MyKenoDrawsPage` · `PoolKenoFairnessPage` | Profit · Bet back · No win chips; detail rows list your picks and the drawn numbers with hits marked. The verifier adds **"How the 10 numbers are drawn"** (`DrawStepsTable`: for each of the first 10 shuffle steps the 4 bytes, numbers left, value mod left, swap position, number drawn, ✓ against the recorded draw). |

**No early reveal** (same contract as Pool Dice / Pinfall): the settled bet is applied (balance, session bar, history, nonce, recent
strip, banner, toasts) only when the ring has stopped / the last number is on the board (`useRevealGate`, `freezeBet` /
`presentGate` / `validationBalance`, reality check held); auto-play ("N spins / draws · net") waits for the landing. Auto-play is the
kit's (required stop-loss, UNTICKED confirmation, constant stake — never raised after a loss; Keno plays the same ticket every draw).

Kit additions (additive): **`kit/instant-stage.tsx`** (import it by path, `@/components/games/kit/instant-stage`): `StageTile`,
`InstantResultBanner` (profit "You won" · "Bet back" · "No win this spin" · "X back — less than your bet", always icon + words + net),
`RecentStrip<B>` (the pills of the player's last bets coloured by net, with a note and "View all"; members only, never a skeleton for
a guest), `netClassOf` / `netWord` / `netTone`, `returnedOf`. `InstantGameMeta` (`kit/instant-pages.tsx`) gained the optional
`artNode` + `gradient` for a title without a `GameArt` key (`art` is now optional) — Pool Keno uses the lobby's ball-grid tile art.
Multipliers are printed with grouping (`9,140.00×`). Because Pool Keno's edge differs per table (1.00 – 1.35 %), three
optional, additive props state it honestly instead of the catalogue's nominal 1.00 % / 99.00 %: `GameLayout` / `GameHeader`
`edgeLabel` (header chip), `HowItWorksCard` `edge`, and `GameContent.rail` (the details page's "Play" rail).

QA: `BASE_URL=http://localhost:3123 API_URL=http://localhost:4223 node scripts/games-instant-b-qa.mjs [screen-prefix…]` →
`test-results/visual/games-instant-b/*.png` (1440 / 390, fresh DEV MOCK players, fails on overflow / console errors); e2e:
`E2E_BASE_URL=http://localhost:3123 E2E_API_URL=http://localhost:4223 pnpm --filter @gp/web exec playwright test e2e/games-instant-b.spec.ts`;
unit: `test/games-instant-b.test.tsx`. Deviations from the Figma frames: DEMO credits instead of USDT (no "≈ $" hint, no Deposit); no
sound / full-screen header buttons (no audio in this build); the quick amounts are the kit's ½ · 2× · Min · Max (the frames show
½ · 2× · 1.00 · 10.00); "Quick pick" / "Clear" (frame: "Auto pick" / "Clear table" — "Auto pick" would read like auto-play); the
Pool Keno frame's header chip says "Keno · 10 drawn from 40" and the House edge row shows the exact edge of the chosen table
(1.003 % for 6 picks · Classic, the frame says 1.00 %); RTP is printed to 3 dp (98.997 %, 99.000 %) instead of 99.0 %; the recent
strip is the kit's (last 10, newest first) with an extra "returned X on Y staked" figure; "Previous spin" starts as "—" (this
session's last landed spin, never fabricated).

## Public information, legal, status & error surfaces (key public-b) — `src/components/{info,status,legal}/*`

API: `GET /public/status`, `GET /public/restricted-countries`, `POST /public/contact` (docs/API.md "public"); client in
`src/lib/api/public-status.ts` (`usePublicStatus`, `useRestrictedCountries`, `contactSchema` — same rules as the API's
`contact.dto.ts`, kept in step by hand; `@gp/shared` was not touched). Facts on every page come from `@gp/shared`
constants (`components/info/facts.ts`), never hand-typed numbers; claims are limited to what this build does (no audit,
no bug bounty, no multisig, no invented channels, no response-time promises, no VPN hints).

| Route | Ledger | Notes |
| --- | --- | --- |
| `/how-it-works` | PUB-08 | five steps, fee table (platform fee on its own line), worked example (35 entries = 351.75, hypothetical), prize split via `prizeBreakdown`, thresholds, fairness, RG |
| `/networks` | PUB-09 | Arbitrum Sepolia = only live network (live chain status chip); BNB / Polygon / Ethereum / Solana "Planned" with no fees or times |
| `/about` | PUB-12 | mission, three principles, "what we will never do", "what this build is" (no team / company / numbers invented) |
| `/security` | PUB-13 | hybrid custody, contract UNAUDITED + testnet-only (live: configured? address, provider, mirror), protections you control, "we will never ask", report path |
| `/faq` | PUB-14 | 25 answers / 7 categories, `?q=` / `?cat=` search (pure `faq-search.ts`), highlight, counts, empty state, `#faq-<id>` deep links; restricted-region withdrawal answer composed from the account gate |
| `/contact` | PUB-15 | `ContactForm` (RHF + zod): validation summary, sending, stored (CT- reference + DEMO notice), failed (same idempotency key on retry), rate-limited (countdown) |
| `/legal/terms · privacy · aml-kyc · restricted-countries · fees · cookies · licence` | PUB-16 · 17 · 19 · 20 | 11 / 10 / 10 sections with contents + document list; restricted countries from the API with search + region check; withdrawal wording follows the account gate |
| `/responsible-gaming` | PUB-18 | the existing RG hub (rg-history) — audited, see the report |
| cookie banner + preferences | PUB-23 | `CookieConsent` mounted in `(app)/layout.tsx`: three equal buttons, Essential locked, optional OFF, choice in `localStorage` `gp.cookieConsent` (try/catch; device-level key); no analytics code exists in this build |
| `app/not-found.tsx` · `error.tsx` · `global-error.tsx` | PUB-24 · 25 | 404 in the shell (hero art, FAQ search, where-to-next, live status strip); 500 standalone with the error digest as reference, Try again drops the query cache |
| `/status` · `/maintenance` | PUB-26 | live component table, chain / contract / provider cards, incidents, how statuses are decided; maintenance state with real windows only |
| `/account-recovery` · `/reset-password` | AUTH-19 · AUTH-06 | recovery guidance (email / wallet / authenticator) + identity-verification request via the contact API; AUTH-06 is N/A (no player passwords) — the page says so |
| connection banner + platform banners | ERR-04 · ERR-06 | `ConnectionBanner` (offline / unreachable + last-answer time + "Back online" toast) and `PlatformBanners` (one full-width slot from `/public/status`) mounted by `ConnectedShell` |

Official channels (`/official-channels`) read `components/info/channels.ts` (`OFFICIAL_CHANNELS`, empty on purpose) — the
page and the footer's Community column show an honest "none published yet" until an owner adds one.
`scripts/public-b-visual.mjs` screenshots every page at 1440 / 390; `e2e/public-b.spec.ts` covers the happy paths and the
stubbed states.

## Public player names — `components/pool/public-player.ts` (verify2 privacy#0)

Every place that prints a player taken from a PUBLIC endpoint or a broadcast (Global Pool round / verify / history / prizes pages, the live feed and `pool:update`, the home lobby strips — `PlayerTag` in `home/primitives.tsx` and the "Recent wins" tiles of `home/activity.tsx` since verify3 truth#3 —, Orbit Rush live bets)
goes through this one module; nothing prints `@${handle}` by hand. The API names a player only when they opted in to the public boards (API.md "Public identity"): `hidden: true` → **"Hidden player"**,
no `@`, no link, a neutral avatar (`EyeOff`) and an empty CSV cell; a handle is `@nova.k`; a masked name (`n****k`, contains `*`) has no `@` and only its first letter as the avatar. "You" comes from the
server's `mine` flag (`(you)` in the feed, "You" badge in the winners table, the highlighted Orbit Rush row) in addition to ids the page already knows (`entryIds`, `myBetId`); broadcast events carry no `mine`.
Unit tests: `test/public-identity.test.tsx`; e2e: `e2e/pool.spec.ts`, `e2e/games-crash.spec.ts`.

## Admin Blockchain (key adm-chain, ADM-B1…B8) — `src/components/admin/blockchain/*`, routes `/admin/blockchain/{networks,contracts,addresses,transactions,events,health,failed,gas}`

Eight read-mostly screens over the `/admin/blockchain/*` API (docs/API.md "Admin back-office: Blockchain"); hooks in `lib/api/admin-chain.ts`
(query keys `['admin','chain',…]`, so sign-out drops them). The sidebar group is open (`BLOCKCHAIN_NAV`, any of `system.read` / `deposits.read`).

| Piece | Notes |
|---|---|
| `primitives.tsx` | `ChainHeader` (admin page header + the section `SubNav`), `RpcLine`/`RpcPill`/`SourceNote` (every chain-derived value says where it was read — RPC block + age — or that it is MIRRORED from the platform's rows), `ExplorerLink` (external; "no public explorer" on a local devnet), `DetailSheet` (right drawer ≥ 768, bottom sheet on phones), `SrHeader` (screen-reader header cell inside a scrolling table — `.sr-only` alone escapes the scroll container and widens the page), `LiveToggle`, `useNow` |
| `format.ts` | pure, unit-tested helpers: `groupDigits` (digit strings, never floats), `ageLabel`, `durationLabel`, `plural`, `signedAmount`, `shortHex`, label/tone maps, `verificationLabel(state, type)` ("Contract code present" / "Wallet (no code)" — the check reads the code at the address at one block; there is no bytecode or ABI comparison, so nothing is called "verified"). There is no CSV helper any more |
| `export-button.tsx` | `ChainExportButton` + `downloadChainExport`: the address book and the recorded events are exported by the SERVER (`POST /admin/blockchain/exports`, `useChainExport` in `lib/api/admin-chain.ts`): reason dialog (no code), watermark, SHA-256, formula guard and one `chain.exported` audit row; the browser only saves the file the API returned. Needs `reports.export` (the button is disabled with its reason without it). The events export covers the last 1 / 7 / 30 / 90 days (all categories, ≤ 10,000 rows; the page filters are not applied) |
| `change-requests.tsx` | four-eyes cards for address-change and broadcast-retry requests (`ChangeRequestCard`), `ProposeAddressDialog` / `RetryRequestDialog` (reason + fresh 2FA via admin-b `ReasonDialog`; a second admin of a different role decides — approving an address change only RECORDS the decision, the address changes through the deployment configuration) |
| `networks-page` · `contracts-page` · `addresses-page` · `transactions-page` · `events-page` · `health-page` · `failures-page` · `gas-page` | B1 … B8 |

Hard rules the screens keep (and `test/admin-chain.test.tsx` guards): no control moves funds, edits a result/winner/odds or shows a signer key; addresses are public-only and read-only
(a "Propose change" request, never an edit); a retry goes through the existing withdrawal broadcaster only; gas costs are an upper bound (gas used × signed fee cap) and never converted to USDT.
Chain amounts are TEST USDT on Arbitrum Sepolia ("Amount (test USDT)", "Test USDT (Arbitrum Sepolia)"), never a bare "USDT" or the mainnet standard name.
Unit tests: `test/admin-chain.test.tsx` (helpers, server-export wiring, nav + routes, loading / 500 / 403 / offline / populated / empty / no-RPC / degraded matrix for all eight screens);
e2e: `e2e/admin-chain.spec.ts`; screenshots (1440 / 390): `test-results/visual/adm-chain/`.

## Admin Game Management (key adm-games, ADM-G1…G7) — `src/components/admin/games/*`, routes `/admin/games` · `/config` · `/status` · `/stats` · `/rounds` · `/history` · `/pf-logs`

Seven screens over the `/admin/games/*` API (docs/API.md "Admin back-office: Game Management", docs/GAMES.md §7.1); hooks in
`lib/api/admin-games.ts` (query keys rooted at `['admin','games',…]` so a sign-out clears them). The `games` group in `ADMIN_NAV` is no longer
`planned`: it lists the seven screens, access = `games.read`. Every screen has skeleton / error + retry (403 without retry) / empty / populated
states, DEMO labels ("DEMO credits — no cash value"; Figma's USDT is not used) and the "Outcomes cannot be changed by admins" note.
**Wording rules (fx11):** nothing is "certified" — no external certificate is on record, so the screens say "published" (the API fields `certifiedEdge` /
`certifiedApprox` keep their names but carry the published edge); a title without an engine shows "— (catalogue entry, no engine)" and no provider
(`edgeText()`, `providerText()` in `format.ts`); Pool Dice / Pinfall / Keno show the range and Twenty-One "≈0.50%" from the API's `houseEdge.display`; the
health row says "Accepting new bets", never "Operational"; G3 pause / maintenance really refuse NEW bets on the server (unlike S6 maintenance, which only informs).

| Piece | Use |
| ----- | --- |
| `GamesTabs`, `GamesHeader`, `GameThumb`, `StatePill`, `OutcomesNote`, `NotAvailableStrip` | the section frame shared by the seven pages (tab bar shows the pending-request count) |
| `ApprovalSteps`, `RequestStatusPill`, `RequestFacts`, `ReasonQuote`, `DecideDialog`, `WithdrawDialog` | the four-eyes request card: requester → withdraw; another `games.configure` admin → approve / reject with reason + fresh 2FA (`ReasonDialog`) |
| `ConfigurationPage` (+ `compareRows`, `boundsText`, `parseRegions`) | current vs proposed vs engine bounds, live validation, `Propose change` editor (limits, enabled, regions) — no odds, edge, seed, payout or timing control exists |
| `StatusPageView` (+ `cardAction`, `utcInputToIso`) | per-title pause / resume / maintenance-window requests |
| `StatsPageView`, `RoundsPageView`, `HistoryPageView`, `PfPageView`, `charts.tsx` (`Sparkline`, `Histogram`, `MultiplierCurve`) | read-only monitoring; the live crash curve is public data, sealed seeds are labelled "Sealed", only revealed seeds are shown and copyable. The G5 "flag" is an **audited note** ("Add an audited note"; offered only with `games.configure`, because it writes to the audit log): there is no Compliance case, queue or notification behind it and the screens say so; G6 has no dispute workflow and no `/support` link |
| `ExportButton` (`export-dialog.tsx`) | reason + `reports.export`; the file carries a watermark and SHA-256 |

Unit tests: `test/admin-games.test.tsx` (pure helpers, nav vs `ADMIN_NAV`, state matrix per page, guards: no outcome controls, no raw hex, no
USDT label, only the six documented write routes). e2e: `e2e/admin-games.spec.ts`; screenshots (1440 / 390): `test-results/visual/adm-games/`.

## Admin Compliance + System (key adm-compliance, ADM-C3…C7 and ADM-S4…S6) — `src/components/admin/{compliance,system}/*`, routes `/admin/compliance/{cases,sanctions,restricted-countries,self-exclusion,rg-reports}` · `/admin/system/{api-settings,security,config}`

Eight screens over `/admin/compliance/*` and `/admin/system/*` (docs/API.md "Admin back-office: Compliance and System"); hooks and query keys in
`lib/api/admin-compliance.ts` (keys rooted at `['admin','adm-compliance',…]` so signing out clears them). The Compliance sidebar group lists C3…C7 (access
adds `rg.read`; the self-exclusion register C6 needs `rg.read` AND `aml.read`, like its API route), the System group lists API settings / Security / System configuration (access adds `system.config.manage`); the System tab row
(`system/header.tsx`, `visibleSystemNav`) shows only the tabs the signed-in role can open. Every screen has skeleton / error + retry (403 without
retry, offline, rate-limited) / empty / populated / read-only-role states and DEMO labels. Money is never a JS number (digit strings via `MoneyText`).

| Piece | Use |
| ----- | --- |
| `compliance/shared.tsx` — `ChangeRequestCard`, `RequestList`, `RequestStatusPill`, `ExportDialog`, `FOUR_EYES_NOTICE` | the one four-eyes request card for geo rules, sanctions confirmations, maintenance, flags and API settings: from → to, reason, effect in plain words, Approve / Decline for a DIFFERENT admin (own reason + fresh 2FA), Withdraw for the requester; the export dialog never pre-checks "include @handles" |
| `compliance/format.ts` | pure helpers (`requestNeeds`, `capabilities`, `ageLabel`, `plural`, `niceCeil` / `barHeights` / `pctOf` for the chart axis, `localToIso` / `isoToLocal`, `downloadCsv`) — unit-tested |
| `CasesPage`, `CaseDetailView` (C3) | cases on the AML alerts: rule-based flags, risk meter, case notes (append-only), escalate / close / dismiss via the existing resolve endpoint; the tipping-off alert is always shown; no freeze or release control exists |
| `SanctionsPage` (C4) | provider status alert ("No live provider connected"), the DEMO list cards, run-a-screening dialog, dismiss and confirm-request (four-eyes); a "no match in DEMO list" result is never worded as cleared |
| `GeoPage`, `GeoPageView`, `TargetSummary` (C5) | restricted-country table (status, origin, players, pending reference), propose restrict / permit (reason + 2FA, four-eyes; `TargetSummary` names the country and shows today's rule and the players who declared it — no count for an unlisted country; a `permit` needs the legal-basis category), what restricted players can and cannot do ("request withdrawals — the normal withdrawal checks still apply", never "always"), how the region is decided — no evasion hints |
| `ExclusionsPage` (C6) | self-exclusions and cooling-off: view + regulator export only; a "Cool-down ends … cannot be shortened" line; no end / shorten / lift / edit control or hook exists |
| `RgReportsPage`, `GroupedBars` (C7) | aggregated RG indicators with CSS bar charts (`role="img"` with the numbers in its label), "not measured in this build" list, CSV export without PII |
| `ApiSettingsPage`, `ApiSettingsBody` (S4) | read-only settings, masked secrets, no webhooks / keys in this build, four-eyes proposals for non-secret values only |
| `SecurityPage`, `SecurityBody`, `ChainCheckView` (S5) | MFA coverage, sessions, failed-login log, policy (the texts come from the API and state what the code enforces; "not configured" where nothing is), admins, the audit-chain check (Verify needs `audit.read` + `system.read`; it only reads; a result inside the cool-down is shown as "Cached result" with `computedAt` / `nextRunAt`) |
| `ConfigPage`, `ConfigBody` (S6) | `REAL_MONEY_ENABLED` read-only, maintenance mode and flags as four-eyes requests (maintenance is "announced as possibly affected" — it informs players and stops no route; withdrawals cannot be named), banner messages and the web state (reason + 2FA, no second admin, plain text only), the web state says "(operator-reported; never set)" until somebody wrote it, incidents with a public timeline, change history |

Dialog props that are lists (`categories`) are module-level constants — an inline literal would reset the form and wipe the typed reason + 2FA code on
every parent render. Unit tests: `test/admin-compliance.test.tsx` (pure helpers, nav vs `ADMIN_NAV`, request card, the loading / 500 / 403 / offline / 429
matrix per screen, populated and empty states, read-only roles, guards: no forbidden buttons, no raw hex, no browser storage, no hook that could end an
exclusion or change real money). e2e: `e2e/admin-compliance.spec.ts`; screenshots (1440 / 390): `test-results/visual/adm-compliance/`.

## Admin Affiliates + Marketing (key adm-growth, ADM-A1…A5 and ADM-M1…M6) — `src/components/admin/{affiliates,marketing}/*`, routes `/admin/affiliates` · `/statistics` · `/commissions` · `/payouts` · `/fraud` and `/admin/marketing/{banners,promotions,announcements,notifications,referral-campaigns,cms}` · `/items/new` · `/items/[id]`

Eleven screens over `/admin/affiliates/*` and `/admin/marketing/*` (docs/API.md "Admin back-office: Affiliates and Marketing"); hooks, view types and query keys in
`lib/api/admin-growth.ts` (`growthKeys`, rooted at `['admin','growth',…]` so sign-out clears them). The sidebar groups "Affiliate Management" and "Marketing" are live
(`admin-a/nav-config.ts`, children from `affiliates/nav.ts` / `marketing/nav.ts`; the section tab rows mirror them). Every screen has skeleton / error + retry (403 without
retry, offline) / empty / populated / read-only-role states and DEMO labels; amounts are DEMO credits shown as digit strings ("DEMO credits · no cash value"), never USDT,
never a JS number. No screen has a control that edits a balance, a wagering requirement, a ranking or a prize, pays out, or messages a chosen player.

| Piece | Use |
| ----- | --- |
| `affiliates/shared.tsx` — `AffiliatesHeader`, `SectionTabs` (live badges), `GrowthKpi`, `Sparkline`, `AffiliateStatusPill`, `CaseStatusPill`, `PersonCell`, `DemoCreditsNote`, `NotAvailableStrip`, `ExportButton` | page header + tabs, KPI tile with delta / sparkline, status pills, the watermarked CSV export dialog (reason, audit) |
| `affiliates/format.ts` | `credits`, `count`, `dt` (already ends in "UTC"), `deltaText`, `windowText`, `ago`, `monthShort` — pure, digit strings |
| `AffiliatesPage`, `StatusActionDialog` (A1) | roster with search / status chips; hold or suspend (Marketing and Compliance, a written reason: it only stops FUTURE accrual, and rounds settled during a suspension stay permanent zero 'skipped' rows - the dialog says so); lifting a suspension or approving a held or under-review affiliate needs the `affiliates.release` permission (Compliance and Super Admin), a reason and a fresh 2FA code - no button is shown to a role that cannot use it, with the reason it is missing; status history |
| `ProposalDialog` (`affiliates/proposal-dialog.tsx`, A4) | the propose / decide / withdraw dialog of a payout request: the reject variant has a required reason CATEGORY (the only text the player sees, no default, the confirm button stays disabled until one is chosen) plus an admin-only written reason, and 2FA |
| `StatsPage`, `DailyChart` (A2) | click → sign-up → KYC → first-entry funnel, channels, daily bars (`role="img"` with the numbers), what is excluded from commission |
| `CommissionsPage` (A3) | read-only month ledger, "fees × 20%, rounded down", accrual drill-down with a per-row recomputation (a mismatch is flagged, never edited) |
| `PayoutsPage`, `DecisionPanel` (A4) | requests with pre-checks; propose approve / reject (reason + 2FA) → a DIFFERENT admin confirms / declines; the proposer sees "You proposed this" and a Withdraw button only; "Execution disabled" tile and "Approved — and nothing was paid" |
| `FraudPage`, `CaseDetail` (A5) | cases with rule, risk and effect; note / keep hold / escalate (marks the case escalated and writes an audit row - nobody is notified automatically) / dismiss (review-severity only, needs `affiliates.release` + 2FA; the button is disabled with a reason for blocking rules) / confirm (2FA); rules are listed read-only |
| `marketing/shared.tsx` — `MarketingHeader`, `MarketingTabs`, `NewItemButton` (authors only), `ItemStatePill`, `ReviewPill`, `StepFlow` (follows the LATEST version), `ChecksList`, `FindingsList` | the workflow vocabulary: draft → in review → approved → scheduled → live; a live older version stays in force while a newer one is in review |
| `marketing/lists.tsx` — `ItemsTable` (`compact` beside a side panel), `StateChips`, `CountStrip` | list per kind with derived state, review pill and key-terms summary |
| `marketing/forms.tsx` — `fieldsFor`, `defaultContent`, `validateContent`, `ContentForm` | one form definition per kind; the compliance trio (18+ badge, "Terms apply" link, terms path) starts visible; promotions have NO amount / wagering / expiry fields (derived from the programme) |
| `marketing/previews.tsx` — `BannerPreview`, `PromotionPreview`, `AnnouncementPreview`, `NotificationPreview`, `ReferralPreview`, `CmsPreview`, `KeyTermsTable` | what the player will see, rendered from the unsaved edits; a hidden "Terms apply" or 18+ badge is shown as a red warning |
| `ItemWorkspace`, `CreateItem`, `NoItemSelected` (`workspace.tsx`, `item-pages.tsx`) | create / edit / submit / retire; version diff; comments; audit trail; the review panel (checklist, approve = reason + 2FA, request changes = reason). The author sees why they cannot review; Approve stays disabled while a blocking finding is open |
| `BannersPage`, `PromotionsPage` (+ `ReviewQueue`), `AnnouncementsPage`, `NotificationsPage` (+ `AudienceBreakdownPanel`), `ReferralCampaignsPage`, `CmsPage` (+ `PageTree`) | M1…M6; notifications show counts only (no player rows), the exclusions and the opt-in report |

Dialog props that are lists are module-level constants (an inline literal would reset the typed reason + 2FA code on every render). Unit tests: `test/admin-growth.test.tsx`
(helpers, nav vs `ADMIN_NAV`, the loading / 500 / 403 / offline matrix per screen, populated and empty states, four-eyes and read-only roles, review states, guards: no forbidden
control, no raw hex, no browser storage, no float arithmetic on money). e2e: `e2e/admin-growth.spec.ts`; screenshots (1440 / 390): `test-results/visual/adm-growth/`.
Deviations from the frames (all deliberate honesty decisions): USDT → DEMO credits; one flat commission plan (no revenue share / CPA / hybrid, no partner invitation, no
KYB); payouts are listed per request, not as a batch, and approval only marks a request approved; promotion terms come from the programme (no free-typed bonus amounts); a
notification send is one-time and in-app only; fraud rules are shown read-only (an engineering change, not an admin setting).

## Admin shared building blocks — fixes of the wave-3 verification (fx9)

`components/admin-b/primitives.tsx` is shared by every admin console (finance, pool, compliance, blockchain, games, system, affiliates, marketing). What changed, and what a new page must do:

| Piece | Rule |
| --- | --- |
| `DataTable` `onRowClick` (truth#3) | A clickable row is no longer mouse-only. The first cell carries a real `<button type="button">` (covering the cell, `pointer-events-none` so links / copy buttons inside the cell keep working; the row's own `onClick` still handles the click, so there is one handler): Tab reaches it, Enter / Space open the row, a visible 2 px focus ring, `aria-pressed` when the table has a `selectedKey`. Its name is "Open" + the first cell's text, or `rowLabel(row)` ("Open sanctions screening SCR-12"). Tables whose rows already have an explicit per-row button (chain events / failed / transactions, games rounds) pass `rowAction="none"` — no second tab stop. Link rows (`rowHref`) are unchanged. `data-row-action` marks the button for tests. |
| `QueryView` + `StaleBanner` (truth#21) | Error panel on the FIRST failed load; a failed refetch with data keeps the page and shows the banner (see STATES.md). `query.dataUpdatedAt` / `isFetching` are optional extras of the query object. |
| `CopyHash` (truth#22) | `copyToClipboard()` never throws or leaves an unhandled rejection (no `navigator.clipboard` in a non-secure context, a refused permission); the button is 44 px below 768 px, its name becomes "Copied …" for 1.5 s and a `role="status"` region announces "Copied" (or the failure). |
| `ModuleHeader` Compliance tabs (truth#23) | The tab row is the sidebar group's children (`ADMIN_NAV` → `COMPLIANCE_NAV` in `admin-b/nav.ts`), filtered by `permittedNav()` with the role's permissions (`useAdminMe()`); the breadcrumb links to `/admin/compliance` (the permission-aware index), never straight to `/kyc`. |
| `ReasonDialog` (truth#20) | Dismissal is ignored while submitting; a failure after the form is gone becomes an error toast; `serverErrorTarget()` routes a failure by API code / field, not by message words. |
| `ui/dialog.tsx` `DialogContent busy` | Additive: `busy` ignores Escape / outside interaction and disables the close icon. |
| `ui/search-input.tsx`, admin breadcrumbs (truth#22) | 44 px targets below 768 px (the field, its clear button, breadcrumb links) with a visible focus ring. |
| Time inputs (truth#18) | Admin datetime fields are UTC and say so in the label ("Starts (UTC)"); `utcInputToIso()` / `isoToUtcInput()` (`admin/compliance/format.ts`) convert without ever reading the browser's zone. |
| Inbox rows (runner#3, truth#19) | The "Decided today" row clamps its title to two lines (`min-w-0`, flex basis) and wraps the status block below on narrow widths — no horizontal page overflow with the longest wave-3 label. A request owned by another module (`decideAt`) shows the viewer's role ("You requested" / "Not your role" / the link "Decide in its module" only for an admin who can decide — `opensInModule()`); it cannot be withdrawn from the inbox, the dialog links to its module. |


## Admin wording rules — fixes of the wave-3 verification (fx11)

The admin console only says what the code does. A copy change that adds a claim must be true of the API as it is, and `test/fx11-admin-copy.test.tsx` plus the module suites pin the wording below.

| Where | Rule |
| --- | --- |
| "certified" (truth#13) | Never used: no external certificate is on record. "Published" / "engine-defined" / "the engine's published limits". The API fields `certifiedEdge` / `certifiedApprox` / `realisedEdge.certified` are names only. A source scan in `test/admin-games.test.tsx` and `test/fx11-admin-copy.test.tsx` fails on the word in any admin component. |
| Withdrawals (truth#16) | A restricted country or a self-exclusion does not stop sign-in or a withdrawal REQUEST — but a withdrawal can still be held (AML hold, account / withdrawal freeze, KYC and limits, the circuit breaker). The copy says "request withdrawals (the normal withdrawal checks still apply)", never "always available" (C5 page, `capabilities()`, user restrictions tab). |
| Escalation (truth#6) | "Add an audited note" (G5) is one audit-log row: no Compliance case, queue or notification exists for it and the copy says so; there is no `/support` pointer and no dispute workflow (G6). "Escalate" on a C3 case marks it "Escalated" in the Compliance console (nothing is frozen or sent). The affiliate fraud "Escalate" is worded by the growth console (fx10). |
| Four-eyes expiry (runner#3) | `APPROVAL_EXPIRY_NOTE` (`admin-a/four-eyes.tsx`): 4 h for withdrawals, holds, suspensions and role changes, 24 h for game, blockchain, compliance, system and affiliate requests; a row / dialog prints its own `expiresAt`, an expired request says how long it was open (`expiredAfter()`). The sign-in card lists every flow that needs a second admin. |
| Permission matrix (truth#8) | `PermissionView.policyNote` (from `GET /admin/permissions`) is printed under the permission; a "flagged" four-eyes policy reads "4-eyes (in some cases)". |
| Maintenance (runner#0) | S6 maintenance is "announced as possibly affected" and "does not stop any route by itself"; there is no "paused" wording and no withdrawals option. G3 pause / maintenance windows DO refuse new bets on the server and say so. |
| Operator-reported state (truth#17) | The S6 web state prints "(operator-reported; never set)" until somebody wrote it (`webComponent.neverSet`), plus the API's `sourceLabel`. |
| Chain checks and tokens (truth#15, truth#28, runner#14) | "Contract code present" / "Wallet (no code)", never "verified on-chain"; amounts are "test USDT" on Arbitrum Sepolia. |
| Exports | Blockchain exports are server-side (`ChainExportButton`); no admin page builds a CSV in the browser except through an audited API response. |

## Admin shared building blocks — fixes of the second wave-3 verification (fx13)

What changed in the shared admin pieces (`components/admin-b/*`, `components/admin-a/*`) and what a new page must do. Every rule below has a unit test
(`test/fx13-admin-ui.test.tsx` and the module suites) and, where it needs a browser, a Playwright proof (`e2e/fx13-admin-ui.spec.ts`).

| Piece | Rule |
| --- | --- |
| `ReasonDialog` — reason category (truth#0) | **Nothing is pre-selected.** The category starts empty (placeholder "Choose a category"), a dialog that offers `categories` REQUIRES a choice (schema message "Choose a reason category") and its confirm button stays disabled until one is made. The approver card (`ChangeRequestCard`) therefore shows a category only when the requester really chose it. Specs choose it with `chooseCategory()` (`e2e/helpers/admin-dialog.ts`). |
| `ReasonDialog` — one request at a time (truth#5) | A double click / double Enter sends ONE request: `createSubmitGuard()` (`admin-b/reason-logic.ts`) blocks a second run while one is in flight and, for good, after a success (until the dialog is opened again). A failure that follows our own success is ignored (`submitFailureSurface`). `affiliates/proposal-dialog.tsx` uses the same guard. |
| `ReasonDialog` — reset (truth#6) | The form resets on the closed → open transition only (`shouldResetOnOpen`), never because a parent passed a new `categories` array. (Passing module-level constants is still the convention.) |
| Failed writes (truth#1) | `adminWriteErrorMessage()` / `adminWriteErrorToast()` (`admin-b/reason-logic.ts`): **"Nothing was changed" only for a definite 4xx.** A timeout, a network drop, a 5xx / 408 and an in-flight 409 say "We did not get an answer, so this may already have been applied. Check the request list or the audit log before trying again." (+ the request reference). The change-request dialogs already send one idempotency key per opening (`newIdempotencyKey()` on open), so a retry from the same dialog reuses it. Used by `ReasonDialog`, `ProposalDialog`, `ConfirmWithReasonDialog` (`actionErrorMessage`), the G2 editor and the G3 status dialog. |
| `QueryView` (truth#12, truth#13, security#14) | A **401 / 403 on a refresh unmounts the data** and shows the full error panel (a role downgrade must not leave player-level data on screen; no retry for these). A query that is **paused because the browser is offline** shows `OfflinePanel` ("You are offline") on a first load instead of a skeleton forever, and a `StaleBanner offline` above kept data. `liveState(query)` / `liveCaption()` decide whether a "Live · refreshed …" label is still true (`live` / `stale` / `offline`); the games list and rounds pages use them. `/admin/approvals` follows the same rules. |
| `AdminConnectionBanner` (truth#13) | The admin shell has its own connection-lost banner (`admin-a/connection-banner.tsx`, mounted in `AdminShell`): offline or an unanswered API → "figures may be out of date; if a request was in flight, check the request list or the audit log". |
| `RevealRegion` + `useRevealToken` (truth#14) | A row that opens its detail ELSEWHERE (below the table, in a side column) moves focus to it: the page bumps the token in its row handler, the detail is a named `<section tabIndex=-1>` and takes focus + scrolls into view (never for the automatic first selection). Wired on sanctions, cases, games history / rounds, affiliate payouts / fraud / commissions. A new page with a row → detail layout must do the same. |
| `CopyHash`, `ExplorerLink`, `DataTable` row click (truth#15) | A click on a control inside a row never also opens the row: both stop propagation, and the row handler ignores a click whose target is a link / button / input inside the row (`isInteractiveRowClick`; the row's own keyboard button `data-row-action` still opens it). |
| Scroll regions (truth#16) | A table that scrolls sideways is a focusable, named region **while it really overflows**: `DataTable` wrapper, `ScrollX` (any wide table / chart), the G2 `SettingsTable` (via `useScrollRegion('x')`, which `ui/scroll-region.ts` now takes an axis for — additive). The Pool Dice `Histogram` carries a visually hidden table of its 20 bins (from, to, rolls). |
| Permission-aware headers (runner#5, truth#7, truth#22) | `GamesHeader`, `AffiliatesHeader`, `MarketingHeader` render no actions and no tab row for a role without the section's read permission (`games.read` / `affiliates.read` / `marketing.promotions.read`; unknown = no). Export buttons (games, chain) are disabled WITH a visible sentence ("Needs the “Export reports” permission."), never only a `title`. "Review change requests" is primary only with `games.configure`, else "View change requests". Sanctions "Run a screening" needs the API's `controls.canRun` (`aml.screen`); dismiss / confirm follow `aml.resolve`, case notes `aml.note`. The command palette honours `allOf` (`adminDestinations()` carries it; the self-exclusion register needs `rg.read` AND `aml.read`). |
| Inbox titles (runner#4) | `approval-titles.ts`: a module request's raw target ("orbit-rush", "status.maintenance", "PT") is printed as a title ("Orbit Rush", "Maintenance mode", "Portugal (PT)"; the label or reference the request carries, a humanised key, an opaque id left alone). |
| `ui/search-input.tsx` (truth#23) | **Deliberate app-wide change**, listed here because it was not flagged when made: below 768 px the field and its clear button are 44 px for EVERY search field (player pages included), with a visible focus ring. |
| Chain amounts (runner#10) | `testUsdt()` (`admin/blockchain/format.ts`) turns a bare "USDT" in API-supplied limit text into "test USDT"; the limits card uses it. |

Wording rules added by fx13 (pinned by `test/fx13-admin-ui.test.tsx`): no "IT security was alerted / notified" (the audit log records a failed or locked sign-in; nothing is sent to anyone — the screens say "recorded in the audit log" and "15 minutes by default");
"Escalate" on an AML alert or a C3 case is **"Mark as escalated"** and says "this only changes the status and writes the audit log; no MLRO queue exists and nobody is notified" (Cases KPI: "Marked escalated, no further workflow in this build");
the S6 maintenance card labels a switched-off or finished window "Last setting (not announced now)" and says "ended …", never "until …"; the restricted-countries panel renders the player app's own copy (`regulatoryCopy('region', …)`) instead of an API summary;
a country PERMIT states up front that the approver must hold a DIFFERENT ROLE; the G2 editor pins the version the draft started from (`baseVersion`), shows "v4 came into force while you were editing — your draft was based on v3" and blocks the submit until "Rebase" (`rebaseSettings()` keeps only the author's own changes on top of the new version).

## Admin shared building blocks — fixes of the third wave-3 verification (fx15)

Every rule below has a unit test (`test/fx15-admin-ui.test.tsx`, plus `admin-chain` / `admin-games` / `admin-compliance` for the pieces that live there) and, where it needs a browser, a Playwright proof (`e2e/fx15-admin-ui.spec.ts`).

| Piece | Rule |
| --- | --- |
| `useResetOnOpen(open, fn)` (`admin-b/use-open-reset.ts`) — runner#0 | A dialog that keeps local state (G3 request, geo / address / API-setting proposals, the System config dialogs, the export dialog, Retire) re-initialises **when it opens**, never because query data, an `initial…` prop or an array a parent rebuilt changed identity. The G3 dialog used to reset every 15 s (`data.cards` is a new array whenever a card's counters move): the typed reason, the authenticator code and — when opened from the header — the chosen game fell back to "first card / pause". `test/fx15-admin-ui.test.tsx` scans every `useEffect` of `components/admin*` and fails on `if (open) …` effects with a data dependency. |
| `ReasonDialog` — `blockedBecause`, `PreflightError` (truth#10) | A rule the client already knows is broken (no assigned ISO country code, a subject under 3 characters, a private key or malformed address, an empty value) is passed as `blockedBecause`: the confirm button is disabled and the sentence is printed in a strip right above the footer buttons (`aria-describedby`), so nobody types a one-time code for a request that cannot be sent. The sentence sits in a strip directly ABOVE the footer, outside the scrolling body (a reason that is scrolled out of sight next to a disabled button tells nobody anything; found while looking at the 1440 screenshot of the geo dialog). A rule that is only known at submit time is thrown from `onSubmit` as `new PreflightError(message, field?)` (`admin-b/reason-logic.ts`): the dialog shows it on the form and **keeps the typed code** (nothing was sent). No admin dialog builds an `ApiRequestError` on the client any more (scan in the tests). |
| `ReasonDialog` — category list that changes | A chosen category that the (changed) `categories` list no longer offers is dropped. The geo "permit" offers only the documented legal bases (`GEO_PERMIT_REASON_CATEGORIES`) and says so before any code is typed (`data-testid="geo-permit-basis"`). |
| `ExportCsvDialog` (security#9, runner#2) | The purpose starts **empty** ("Choose a purpose", `exportFormSchema` requires it, "Generate CSV" is disabled until one is chosen); `EXPORT_FORM_DEFAULTS` is exported and pinned. Used by 8 Finance pages and 4 Pool pages. |
| `ChartTwinTable` (truth#3) | The table twin of a `role="img"` chart: a clipped `sr-only` table with the exact value of every bucket / day / hour, placed NEXT to the picture (never inside it). On the Network-health throughput chart, the Gas daily chart and the referral clicks / sign-ups chart (`data-testid` `throughput-table`, `gas-daily-table`, `daily-clicks-table`). A `title` tooltip is not an alternative: keyboard, touch and screen-reader users cannot reach it. |
| `DataTable mobileRowAction` (truth#4) | `button` (default): the whole phone card is one `<button>`. `none`: a plain card, for a card that carries its OWN link (the marketing lists' "Open →"): a link inside a button is invalid HTML, not reliably focusable and a tap can fire both. |
| `QueryView` on the chain list pages (truth#5) | Events, Transactions and Failed transactions and their drawers use `QueryView`: offline at first load says "You are offline" (not a skeleton forever), a failed refresh keeps the rows under the `StaleBanner`, a 401 / 403 unmounts the data. |
| `RequesterNotice`, `requesterBlocksApproval` (power#3) | Every four-eyes request view carries `requesterState` (`active` / `disabled` / `lost_permission`) and `requesterNote` (absent on an older server = active). A request whose requester was disabled or lost the permission shows the notice, its **Approve is disabled** (the API refuses it with 409 `REQUESTER_DISABLED` / `REQUESTER_LOST_PERMISSION`), **Decline / Reject stays**. Wired on: the inbox rows ("Requester disabled · decline only" — also on the rows decided in their OWN module, next to the "Decide in its module" link, which is what the games, system, compliance, chain and payout requests are; found by the fx15 browser run, the first version only covered rows decided in the inbox) and the decision dialog, the games request cards (G2, G3), the chain change requests, the compliance / system request cards and the affiliate payout proposals. |
| `GlobalSwitchNotice`, `paused_global` (power#2) | While the S6 global games switch is OFF (`banner` / `globalSwitch.off` of the G1 and G3 responses) the Games console says so: a warning banner with a link to System › Configuration (the console cannot flip the switch), "Accepting new bets · 0", "Paused by the global switch · N" on G3, the same count on the G1 "Paused for new bets" tile, per-title state "Paused · global switch" (no per-title pause is offered for such a title). |
| `/admin/no-access` (truth#6, truth#7) | A locked **child** page names itself and prints its OWN permissions (`needsLines()`: "Needs all of: aml.read rg.read" for the self-exclusion register, "Needs any of: …" otherwise); the group wording only for a group link. It also says when the role can open other pages of the group. The "Your access by module" matrix is `MODULE_ACTIONS` (exported, pinned against `ROLE_PERMISSIONS` for every role): Games approve = `games.configure`, System approve = `admins.manage` or `system.config.manage`, Compliance approve = `compliance.geo_rules.manage` or `aml.resolve`; the chain and pool columns are **by role** (Super Admin, Finance, Compliance — `moduleCellState`, "By role: …" under the cell). |
| Admin shell (truth#12, truth#13) | A locked sidebar child has `aria-label="<label> — no access for your role"` like the group row. The environment line comes from `GET /admin/system/health` only (`envLabelFor`): until it answers (or when the role cannot read it) it is "Environment —" and no version — never "development" or "v0.1.0". |
| Defaults that were not chosen (truth#14) | G3 request dialog: Game and Action start empty ("Choose a game" / "Choose an action", `statusDialogInitial()`); a card button or `?game=` passes what the person already chose; the header button reads "Request a status change". New promotion: no programme (`defaultContent('promotion').programme === ''`, "Choose…" placeholder; an empty non-nullable `ContentForm` select shows the placeholder). Testnet native token: "test ETH" on the Contract addresses balances AND on the Gas statistics fee upper bound (`testNative()`, `admin/blockchain/format.ts`). |
| Retire dialog (truth#9) | `retireImpact(detail)` (`admin/marketing/retire.ts`) names what is removed ("Regulatory notice announcement", "Legal CMS page (/legal/terms)") and who sees it now (the API's own audience notes; "Nobody sees it now: it is not live"). It no longer says "Removing content never needs a review" — it says retiring needs a reason only and no second admin reviews it in this build. A LIVE service / regulatory notice or legal page also needs an un-ticked-by-default confirmation box. |
| Case notes (truth#11) | The "Add note" button enables exactly when `caseNoteSchema` accepts the text (5 characters, the floor the API enforces); the helper text says "At least 5 characters". |
| Denial wording (runner#6) | `errorText(403)` (a READ denial) no longer ends with "Nothing was changed" — that sentence is for a failed write with a definite 4xx only. The Games list description says "the engine titles" until the count is known (`engineTitlesPhrase`). |
| S5 roles (runner#5) | `roleLabels()` maps role keys to the labels used everywhere else ("Super Admin", "Read-only auditor"). |
| Home winners feed (runner#4) | The "Recent wins" strip and the live-bets table render the shared `ErrorState` (with its Retry-After countdown and "Try again") when the winners feed fails (a 429 included), instead of 10 + 6 skeletons forever. The row-count sentence is not printed for a failed feed. |
| E2E hygiene (runner#3) | `e2e/helpers/game-status.ts` (`ensureGameLive`) and `e2e/helpers/games-switch.ts` (`ensureGamesOn`, `setGamesSwitch`) restore a paused title / the global switch through the audited API (a request by one admin, an approval by a different one) — used in `finally` / `afterAll` by `admin-games`, `fx9`, `fx13` and `fx15` specs. `admin-compliance.spec.ts` drops the restricted country, the pending requests and the maintenance setting in `afterAll`. |

## Admin shared building blocks — fixes of the fourth wave-3 verification (fx17)

Every rule below has a unit test (`test/fx17-admin-ui.test.tsx`) and, where it needs a browser, a Playwright proof (`e2e/fx17-admin-ui.spec.ts`). They are the web halves of the pass-4 API changes (fx16) plus two runner findings.

| Piece | Rule |
| --- | --- |
| Marketing text — the rule in the help (security#0 / #10) | Every free text of every marketing kind (the fields `publicTextFields()` of `@gp/shared/schemas` covers: banner name / eyebrow / headline / body / call-to-action label, promotion headline / body / label, announcement title / message, notification name / title / body / label, referral campaign name / headline / body, CMS title and body in every language) is a `plain: true` field spec in `marketing/forms.tsx`: its help ends with the rule (`PLAIN_TEXT_RULE`, "Plain text only: no links, e-mail, wallet addresses, phone numbers or markup." — a one-line input says "Plain text only."), and `ContentForm` prints the rule once above the fields (`PlainTextRuleNote`, `data-testid="plain-text-rule"`; not for a read-only form). A unit test pins the set of `plain` fields to what the shared guard checks, per kind, so a field added to one side only fails the build. A path on this site (`ctaHref`, `termsHref`, `statusHref`, the CMS URL) is a link field, not text. |
| The reason beside the field | While the author types, `liveTextProblems()` (the schema's own refinement, so the API's own sentences: "Links are not allowed in marketing text") shows the exact reason under the field. For a SAVED version the server's blocking `public_text` finding (M6, re-run on every read) is shown the same way while the field still holds the saved text (`textFindingsByField()`: "Blocking finding · Link in public text: Links are not allowed in marketing text. Rewrite it as plain text."); editing the field hands over to the live check. A 400 on create / save is read per field (`serverFieldErrors()`, `details.issues[].field`) and shown while the field holds the text that was sent (`useTextFieldErrors().remember`). Merge order: server refusal < live check < saved-version finding < the errors a click produced. |
| The submit button stays usable — the server decides | "Create draft", "Save draft" and "Submit for compliance review" are never disabled by a text finding (Save is disabled only when nothing changed, Submit while there are unsaved edits). Create / Save validate with the shared schema first (the same code the API runs) and show the highlighted fields; Submit sends the request and the server answers 400 `PUBLIC_TEXT` (the dialog keeps its place and prints the server's sentence; the item is reloaded so the findings are current). When the saved version already holds a failing `public_text` check the submit dialog says so and lists the findings (`submit-text-findings`): it no longer says that a blocked text "will be shown to the reviewer" (that is true of the other blocking findings, which block approval only). |
| The CMS editor offers no markup | The page body is a plain `<textarea>` (no toolbar, no editor library, no `dangerouslySetInnerHTML`, no markdown renderer); its help says "The only placeholders: {key_terms_block} … · {rg_link} …" and the plain-text rule; `<b>x</b>` typed into it shows "HTML is not allowed in marketing text" at once; the preview renders the body as text (`CmsPreview`: markup stays literal). |
| Self-exclusion register — the handle (security#6) | The API returns `player.handle: null` and searches by handle only with `users.pii.read`. `PlayerCell` prints the GP- id (mono) and a dash for the handle ("Handle —", with `HANDLE_NEEDS_PII` = "Handle shown only with the personal-data permission" as its title and screen-reader text) for a role without the permission; with it, the @handle and the GP- id under it (a null handle then reads "none set", not a permission message). The search box becomes a GP- id search for a role without the permission (placeholder "Search by GP- id", the sentence above under it, `data-testid="exclusion-search-gp-only"`); `searchTermFor()` sends nothing for a typed name (so a reader cannot confirm that a named person is in the register, and the page says "what you typed is not a GP- id, so it was not sent"). |
| Audit feed — hidden fields (security#7) | `null` reason / actor / source address / request id are `<Dash what="…">`: a dash with "Reason: not recorded, or not shown to your role" for screen readers and as its title, never "null" and never an error; a system row keeps "System". One sentence under the feed says what a dash can mean (`AUDIT_DASH_NOTE`, `data-testid="audit-dash-note"`): who signed in and from where, the free text written about a player's restrictions / identity checks / gambling, and the per-type delivery counts of a marketing send need a narrower permission; the row itself is never left out. An expanded `marketing.dispatched` row shows `DispatchCounts`: "Delivered · batch" as numbers, or dashes where the API left the keys out. |
| KYC detail — `canDecide` (security#11) | `kycDecisionOffered(apiCanDecide, holdsKycReview)`: the decision buttons (header and Decision panel) are offered only when the API says THIS caller can decide (an open case AND the caller's own `kyc.review`) and the session's permission list agrees — a stale API cannot offer a button the decision route answers 403 to. For an OPEN case a role that cannot decide reads "This case is still open, but your role can view it and not decide it. Deciding needs the kyc.review permission (Compliance and Super Admin)." (`data-testid="kyc-cannot-decide"`), never "Decided …"; a decided case says "Decided" for everyone. |
| KPI tiles at 390 px (runner#5) | The label of `KpiTile` (`admin-b/primitives`), `GrowthKpi` (`affiliates/shared`) and the games `StatTile` WRAPS (`min-w-0 break-words`) and takes the whole row when it cannot share it with the DEMO badge (`flex-wrap`: the badge then drops to its own right-aligned line instead of squeezing the title, where a long word such as "Reinstatement" would be cut in the middle), and the value / caption breaks between words (`break-words`, not `break-all`: "awaiting approver" is no longer cut to a lone "r"). The Playwright spec sweeps every console page at 390 px for a truncated element, a word broken in the middle and a tile wider than its box. |
| A direct 403 names the permissions (runner#12) | `QueryError` on a 403 prints `ForbiddenNeeds` under the generic title: the page's own permission list in the words of `/admin/no-access` ("Needs all of: aml.read rg.read" for the self-exclusion register) — `lockedPageNeeds(pathname, permissions)` in `admin-a/nav-config.ts` (the nav child of the pathname, else its group) when the role's permissions (`GET /admin/auth/me`) do not open it. A role that DOES hold the page's permissions is not told it lacks them: it sees what the API itself named (`details.missingPermissions`, "Missing for this request: …"), else nothing is claimed. `needsLines()` moved to `nav-config.ts` (still re-exported by `no-access.tsx`): one source for both screens. |
| G2 / G3 copy (handoff of fx16, pass-4 power#3) | G2 shows, for Twenty-One only, an info alert "Limits apply to the opening stake" (`TWENTY_ONE_STAKE_TITLE` + `TWENTY_ONE_STAKE_NOTE`): a double, a split and insurance add stake to an accepted hand without the configured limits or the pause being checked (docs/GAMES.md 7.1; behaviour unchanged, an owner question). The G3 maintenance-window dialog states the horizon (at most `GAME_STATUS_MAX_AHEAD_DAYS` = 90 days ahead) and the cap (`GAME_STATUS_MAX_OPEN_WINDOWS` = 10 waiting windows) from the shared constants; a refusal (400 / 409 `TOO_MANY_WINDOWS`) shows the API's sentence on the dialog like every other definite refusal. |


## Design-system catalogue — DS-07 Motion, DS-08 Data-viz, CMP-11 Charts, CMP-15/16/17, MOB-12 Tablet (key ds-tablet)

`/design-system` gained seven sections, appended after the shell section (additive: no existing section changed). Their
files: `app/design-system/_sections/{motion,dataviz,charts,game-components,user-admin,tablet}-section(s).tsx` (data
and parts in `components/design-system/{motion,charts}/*`, `game-parts.tsx`, `account-admin-parts.tsx`,
`tablet-sheet.ts`). `ds.tsx` `DS_SECTIONS` lists them for the contents rail; `Frame` is `relative` so absolutely positioned
screen-reader labels of a specimen cannot widen the page at 390 px. Everything on these cards is a DEMO value (Badge/DEMO in
every chart header and tooltip, the shared DEMO set: round #1,248, pool 186,400.00, fees 932.00). Tests:
`test/ds-tablet-logic.test.ts` (pure functions), `test/ds-tablet-sections.test.tsx` (rendered state matrices),
`test/ds-tablet-mob12.test.tsx` (pinned column, server/client boundary guard); browser proof `e2e/ds-tablet.spec.ts`.
Wave-4 fix round (fx21) added `test/fx21-focus-ring.test.ts`, `fx21-ds-charts.test.tsx`, `fx21-ds-data.test.tsx`, `fx21-pinned-tables.test.tsx` and
the browser specs `e2e/fx21-focus-ring.spec.ts`, `fx21-ds-geometry.spec.ts`, `fx21-pinned-tables.spec.ts`; see "Wave-4 fix round" below for what each one proves.

| Section | What it documents | Source of truth |
| --- | --- | --- |
| **Motion (DS-07, `#motion`)** | Duration + easing token tables (`DURATION_USAGE` / `EASE_USAGE`, a unit test pins one usage row per token in `tokens.motion`), the easing curves plotted from the stored cubic-béziers (`parseCubicBezier`, `cubicBezierPoints`, `bezierProgress`), eight storyboards (pool tick-up, ticket shimmer, wheel spin, crash multiplier, coin flip, card deal, toast, skeleton) and the principles + reduced-motion table. Each storyboard thumbnail is the SAME pure function of elapsed time at four documented times; **Replay** runs that function against the clock. The reduced-motion preview honours the OS `prefers-reduced-motion` OR a switch (`MotionPreviewProvider`, `useMotionPreview`): every storyboard then shows its settled/fallback state. | `@gp/tokens` (`tokens.motion.duration/ease`); crash frames use the game's own `crash.multiplierAt` (growth 0.1117/s), pool ticks use `tickValue()` on integer cents (never a float) |
| **Data-viz style guide (DS-08, `#dataviz`)** | Form-first rules, the categorical palette in its validated order (slot 1 mint, 2 sky, 3 gold; slot 4 = tonal companion of 1 for hover/accruing; slot 5 = green only where the data means success; the tail folds into `chart/other`), ordinal prize ramp, sequential/diverging/status/structure roles, anatomy, mark specs, Do/Don't specimens, number-formatting table (produced by the real formatters), accessibility rules, the DEMO rule. The "Validator results" card reproduces the Figma numbers; they were re-run with the dataviz skill's `validate_palette.js` (dark mode, surface #2B2F30): slots 1-3 PASS except the accepted dark lightness band (CVD ΔE 19.6 deutan, normal floor 21.3 pass; `validate_palette.js`'s OVERALL verdict on those three slots is FAILED only because of the lightness band, decision 25 in `design/figma-build/decisions.md`), the five-brand set FAILS (mint↔mint-400 ΔE 6.0, mint↔gold 2.1 protan, success↔secondary 11.8) which is why slots 4 and 5 are role-restricted, the brand lightness band is an accepted deviation, the prize ramp steps ΔL 0.084-0.095 with 4.33:1 as the lowest contrast. | `chart/*` semantic tokens (below) |
| **Charts (CMP-11, `#charts`)** | Line-Area (the real `PoolBalanceChart`, five states), Bar vertical + stacked (legend toggles, pattern mode, table view), Donut, Sparkline (real admin `Sparkline`), Multiplier Curve, Heat Strip (roulette last 50), Histogram (real admin `Histogram`), Gauge (3 states + a "Scale positions" geometry strip at 20 · 60 · 81 · 99.97), Progress Ring, Round Timeline, Tooltip, Legend. | `components/design-system/charts/*` |
| **Game components (CMP-15, `#game-components`)** | Chip, Bet Slip (real `BetSlip`, 3 states), Odds Display, Result Banner (5 equal-weight outcomes; gold only for blackjack), History Strip, Seed Display, Provably Fair Verifier (empty / verified / failed are **recomputed live**: SHA-256 + `dice.playDice` of the shared fair maths), Playing Card, Die, Coin, Roulette Wheel (real), Roulette Cell, Multiplier Readout, Crash Curve (real `CrashCurve`). | `game-parts.tsx` + the real game components |
| **User components (CMP-16, `#user-components`)** | KYC status chip (5 statuses × L1-L3), 2FA status, Device row, Session row, Notification item (icon + word for every status; Revoke is never the only choice on a flagged device). | `account-admin-parts.tsx` |
| **Admin components (CMP-17, `#admin-components`)** | KPI tile, Queue card (SLA states), Risk score meter, Role chip (the real `RoleChip`), Permission cell, Audit log header/row (immutable: no edit affordance, chain-alert state), Reconciliation row, Approval request card, Contract card, Event stream, Filter bar, Confirm-with-reason (disabled until category + reason + code), Compliance callout. **No specimen offers a control that edits a result, picks a winner, sets odds, edits a ledger row, adjusts a balance or pays out funds**; an e2e asserts it. | `account-admin-parts.tsx` |
| **Tablet 768 (MOB-12, `#tablet`)** | The behaviour sheet: four topics × desktop / tablet / phone, the three switch points (≥1280 / 768-1279 / <768), what the code does at 768 and where it deviates (`IMPLEMENTATION` rows in `tablet-sheet.ts`). | `tablet-sheet.ts`, the crawler probe, `e2e/ds-tablet.spec.ts` |

### Chart tokens, colours and formatters

- `packages/tokens/tokens.json` (additive) has 13 semantic tokens: `chart/series-1..5`, `chart/other`, `chart/prize-1..4`,
  `chart/grid`, `chart/baseline`, `chart/crosshair`. They are generated into `--gp-chart-*` (always emitted in `:root`) and into
  Tailwind `--color-chart-*`.
- **Always colour charts with `cssVar(token)` (`var(--gp-…)`), never an inline `var(--color-…)`.** Tailwind v4 only emits a theme
  variable when a utility class in the source uses it, so an inline reference to e.g. `--color-chart-series-2` resolved to
  nothing and series 2+ (donut ring, stacked segments, legend keys) were invisible in the first build. `test/ds-tablet-logic.test.ts`
  ("chart colours are always-emitted custom properties") forbids inline `--color-*` in the chart files and checks that every
  `--gp-*` variable they use exists in the generated `tokens.css`. No raw hex anywhere in charts (`tokenHex` is documentation only).
- `charts/chart-data.ts` is the pure layer (all unit-tested): `foldSeries` (≤3 hues + Other, never repaints a survivor),
  `seriesTokenFor`, formatters `chartMoney` (2 decimals, never rounded up), `axisTick` (K/M from 10,000), `denseAggregate`,
  `sharePercent` (integers, one decimal under 10 %), `chartProbability` (truncated, `≈` when approximate), `chartDelta` (U+2212,
  **throws without a named period**), `chartMultiplier` (`2.47×`), `chartCount`, `axisDate`, `chartSeconds`, and geometry
  (`niceMax`, `niceTicks`, `stackSegments`, `donutAngles`, `arcPath`, `gaugeFraction`, `ringDash`, `moveFocusIndex`). Money is
  `MoneyDecimal` strings end to end; there is no float arithmetic on amounts.
- Components (`'use client'` where interactive): `ChartCard` (title, subtitle, Badge/DEMO, headline + delta, legend, "View as
  table" toggle), `ChartLegend` (toggle / hover / off state), `ChartTooltip` (single / delta / multi / bin, same content on hover and
  keyboard focus), `ChartStateFrame` (default / refetch at 40 % opacity / loading / empty / error with retry — loading never flashes
  over data), `BarChart` + `BarChartTable`, `DonutChart`, `Gauge`, `ProgressRing`, `HeatStrip`, `RoundTimeline`,
  `MultiplierChart` (uses `crash.multiplierAt`, so the specimen reveals nothing about a crash point). A table view ("View as table")
  exists for the line chart, the two bar charts and the histogram; the donut, gauge, progress ring, round timeline, heat strip and
  multiplier curve have NO table twin: they print every value as visible text beside the mark (legend values, centre readout,
  step times, cell numbers, readout + cash-out labels). Bars, the line chart and the legend / donut chips move with the arrow
  keys. A cancelled round is drawn at its RETAINED fee and labelled "Stakes refunded · fee kept" (never a zero bar, and "Refunded"
  never stands alone: only the stakes go back, the 0.05 per entry stays in the fee account — docs/API.md).

### Pinned-column tables at 768 (MOB-12)

`TableContainer` (`components/ui/table.tsx`) takes `pinFirstColumn` (default **true**): between 768 and 1279 the first column is
`position: sticky` over an opaque fill (`--pin-bg`, default `surface-default`; override on the container for a different card
fill), with a 1 px `border-strong` edge once the table overflows (`data-overflow`) and a shadow once it has scrolled
(`data-scrolled`). `TableScrollAffordance` (client) measures the scroller, makes it a focusable `role="region"` with an
accessible name when it overflows, and shows a "Show more columns" chevron. Admin `ScrollX` (`admin-b/primitives.tsx`) uses the
same pieces. **Server/client gotcha:** the class constants and the pure `scrollState()` live in `components/ui/table-pin.ts`
(no `'use client'`): a constant exported from a client module reaches a server component as a client *reference*, `cn()` silently
dropped it and no pinned class was emitted (the unit test could not see it). `test/ds-tablet-mob12.test.tsx` has a boundary
guard for this. Pass `pinFirstColumn={false}` for a table whose first column is not a key.

**Fills (ds#6).** A pinned cell paints what its row paints: body cells take `--pin-bg`; header / footer cells take `--pin-head-bg`
if the table sets it, else the fill the `thead` / `tfoot` or its row really has (class tokens `bg-bg-secondary/60` — the `TableHeader`
/ `TableFooter` primitives —, `bg-bg-secondary`, `bg-surface-default`, `bg-surface-raised`, written literally in `table-pin.ts` so Tailwind
emits them), else the card fill (a header with no fill, as on `/pool/prizes`). A header fill outside that list sets
`[--pin-head-bg:…]` on its container (`test/fx21-pinned-tables.test.tsx` scans every `TableContainer` file for it). A first cell with a
`colspan` is never pinned (`:first-child:not([colspan])` on every rule); the label inside such a cell is sticky instead (`left-5`,
`w-fit`), so a group row reads "Same for every tier" while the table scrolls. **Names:** `TableContainer` takes `scrollLabel`; the
scroller is named "<label> (scrolls sideways)" (caption, then "Table", as fallback): two tables on one page must not share a name
(`/pool/prizes`: "Prize tiers", "Recent rounds"). **`/pool/prizes` at 390** shows both tables as stacked cards (the page never
scrolls sideways, as the MOB-12 sheet says); from 768 the tables return with the pinned column. **RTL is not supported** (the product
is `lang="en"` only): the pin uses physical `left-0`, so with `dir="rtl"` the key column would scroll away; use logical `start-0` if RTL ever ships.

Modules fixed from the 768 crawl (small, local): `/networks` and `/pool/history` (a card clipped its table: now a
`TableContainer`), `/pool/prizes` and `/vip` tier comparison (pinned container with matching `--pin-bg`), the shell burger
(40 → 44 px below 1024) and the cookie banner (the text column was ~130 px wide at 768: it stacks below 1024).

### Wave-4 fix round (fx21): what changed and what is verified

- **Focus rings (ds#1).** In Tailwind v4 `.outline-none` sets `--tw-outline-style: none`, so `outline-none` + `focus-visible:outline-2`
  computes to `outline: <colour> none 2px`: no ring is drawn. Nine elements had that pair (chart legend items, bars, donut chips, the
  Replay tracks, the chart / timeline state tabs, the line-chart slider in `home/pool-chart.tsx`, the age-gate radio, the game tile);
  `outline-none` was removed from each (the `focus-visible:outline-2` utility replaces the UA outline by itself). **Rule: never combine
  `outline-none` / `outline-hidden` with a `focus(-visible):outline-<width>` utility** (use `focus-visible:shadow-focus-ring` if you want a
  shadow ring instead). Verified: `test/fx21-focus-ring.test.ts` parses every file under `src/` (TypeScript AST, className / `cn()` /
  `cva()` groups, multi-line strings) and fails for the pair (it found 9 on the pre-fix source); `e2e/fx21-focus-ring.spec.ts`
  keyboard-focuses a legend item, a bar, a donut chip, the line-chart slider, a chart state tab, a timeline tab, a Replay track, a game tile and the age-gate radio
  in Chromium and asserts `:focus-visible` matches, `outline-style` is not `none` and the width is not 0, takes a before / after picture of two of
  them (the pixels change; 0 changed before the fix) and re-adds `outline-none` to show that the check sees the old bug. Not verified: forced-colours mode.
- **Gauge (ds#0).** The value arc of a half gauge used to set the SVG large-arc flag to 1 above 50 %, which draws the other, longer arc on a different circle
  (Degraded 99.62 left its card). `gaugeGeometry()` (`chart-data.ts`) builds both arcs with `arcPath()` and the flag is always 0; the "SLO" label is HTML
  (Caption size at every width) placed inside the ring. Verified: the unit tests derive the circle centre a browser would use from the path flags
  (it is (110, 110) for every value; the old path has another centre) and check the bounding boxes; `e2e/fx21-ds-geometry.spec.ts` compares `getBBox()` of
  the value arc with the track for the 3 states + 4 scale positions (f = 0.2 · 0.6 · 0.81 · 0.9997) at 1440 / 768 / 390 and that the label is inside the gauge.
- **Chart text size (ds#9).** `MultiplierChart` draws at its measured width (1 user unit = 1 CSS px, `chartBox()`), axis text is 11 px at every width and the
  cash-out pills are placed so they cannot overlap (`placeMarks()`); the gauge label is HTML. Verified: the e2e measures the rendered size of every `<text>` in
  the chart cards at 390 / 768 / 1440 (none below 10 px or above 14 px; it was 5.6 px at 390 and 18.9 px at 1440). Not covered: the roulette wheel of CMP-15
  (game artwork, 9 px pocket numbers at 390 in a 280 px specimen).
- **Money maths (ds#2).** `DonutChart` sums with `sumMoney()` (decimal.js): 0.10 + 0.70 = 0.80; the pool tick-up animation does its cent maths in decimal too.
  `Number()` remains only for geometry, ARIA values and counts and every such line says so (`number-ok`); `test/fx21-ds-charts.test.tsx` scans
  `components/design-system/**` and `app/design-system/**` and fails for `Number()` / `parseFloat()` on an amount-like name without the marker.
- **Reconciled data (ds#3, ds#5).** The histogram bins sum to the 1,000 rolls (bin 45.00 – 49.99 holds 52, the tooltip reads it), the multi tooltip prints the day
  it names (26 Nov), the "Fold the tail" card sums the same per-network arrays as the stacked chart (Polygon + Solana = Other every day), the fees note counts
  12 settled + 1 cancelled + 1 accruing, the line chart and the timeline caption read the shared DEMO round #1,245 (41,200.00 stakes, 206.00 fee kept).
  `test/fx21-ds-data.test.tsx` sums the arrays and compares them with every printed total.
- **Dice specimens (ds#4).** The "You won" / "No win" banners and the history strip are computed with `demoDiceRound(nonce)` from the DEMO seed pair (nonce 422 wins,
  nonce 417 — the verifier's — loses); an independent HMAC implementation in the test reproduces the rolls.
- **Lazy sections (runner#6, ds#17).** `motion`, `charts`, `game-components`, `user-components` and `admin-components` are `DeferredSection`s
  (`_sections/deferred-section.tsx`): the heading, anchor and description are server-rendered (`section-meta.ts`), the specimens are separate chunks loaded when the
  section comes within 1,200 px of the viewport, when `#id` is the URL hash, or on `hashchange`; `data-deferred="pending|ready"` marks the body. Browser tests call
  `openSection()` first. `page.tsx` must not import the section modules (a unit test checks it). **First load of `/design-system`: 578 kB → 434 kB** (API-data build, `next build` table; route chunk 61.3 → 28.0 kB; the build of the commit before wave 4 was 426 kB).
  The +4 – 8 kB on ~150 other routes (`/vip`, `/sign-in`, `/admin/*`) is NOT from the catalogue, and it IS attributed (fx26, re-verify webSkeptic#10 / runner#5 — the sentence "not attributed to a file" that stood here was wrong): one chunk (`73583-*.js`, 126.9 kB raw / 37.3 kB gzip) held the multilingual word lists of the admin marketing public-text scanner (`packages/shared/src/schemas/public-text.ts`, `marketing-copy.ts`), and 193 of 220 route entries loaded it — the public `/`, `/sign-in`, `/games` included — because 58 web files imported the `@gp/shared/schemas` BARREL (one `export *` list, no sideEffects boundary), which pulls the scanner into every client graph that imports one schema. Fix: a `@gp/shared/schemas-lite` entry (every schema EXCEPT `public-text`, `marketing-copy`, `marketing` and the three admin modules that import them: `admin-growth`, `admin-games`, `admin-system`) and the 58 imports switched to it; `import type` lines may stay on the barrel (types are erased); the admin pages that really use a scanner value (`components/admin/{marketing,affiliates,games,system}/**`) keep the full barrel. Result (same tree, `next build` with the API-data env, 220 routes before and after): route entries that load a scanner chunk **193 → 18, all `/admin/**`** (the marketing editor needs it); the chunk is 89.5 kB raw / 24.3 kB gzip there. First Load JS per route: median **−23 kB**, range −25 … +1 kB (`/` 447 → 425, `/games/[slug]` 495 → 472, `/pool` 455 → 432, `/vip` 368 → 345, `/sign-in` 448 → 426, `/design-system` 434 → 413, `/onboarding` 458 → 437; `/admin/*` unchanged), shared-by-all 106 kB unchanged. (fx21's earlier measurement of the rest still stands: the six table files of wave 4 add ≈ 1 kB on ~130 routes, the shell chunk 0.2 kB.) The tree under test also carries other agents' edits of the same hour, so the delta is the scanner plus noise of ±1 kB; the cause is shown by the chunk marker count (the scanner's word-list marker sits in 1 chunk, loaded by 193 → 18 entries), not only by the sum. Guarded by `test/fx26-schemas-lite-imports.test.ts` (no runtime import of the barrel in `apps/web/src`), `packages/shared/test/fx26-schemas-lite.test.ts` (the entry exports everything but the scanner) and **a budget**: `node apps/web/scripts/check-first-load.mjs <next build log>` fails when a route is over its group's limit — shared 110 kB, `/admin` 370, `/games` 480, `/design-system` 425, every other route 445 (the largest measured now: 106 / 363 / 472 / 413 / 437); the limits are in `scripts/lib/first-load-budget.mjs`, unit-tested on a fixture (`test/fx26-first-load-budget.test.ts`) and run on the real before / after logs (34 routes over the limits before, none after). It is a manual / CI step: no pipeline runs it yet.
- **Not verified / known gaps:** forced-colours rendering; the line chart's own "Live · 186,400.00" end label — fixed in fx25 (runner#0 / web#17): `PoolBalanceChart` takes `live` (default false), a non-live series is announced "Example data." and never prints "Live ·" or a LIVE delta;
  contrast of chart text tokens other than the series hues and `text/tertiary`.

### Wave-4 fix round 2 (fx26): touch targets, pinned tables, anchors, focus, budget — what changed and what is verified

- **ONE touch-target utility (re-verify webSkeptic#4 / runner#6).** `@utility touch-target` in `app/globals.css`: below `lg` (1024 px, the break `Button` / `IconButton` already use with
  `max-lg:min-h-11`) the control is at least 44 × 44 px; with `data-hit="pad"` it keeps its look and gets an invisible 44 × 44 `::after` hit area (checkbox, switch, copy icon). Desktop density is untouched (everything sits inside
  `@media (width < 64rem)`). Applied to: header logos, balance chip, notification bell, account menu, language button, footer helpline links / "Contact form" / the tablet link columns, `Tabs` triggers (chips, pills), `Input` / `SearchInput`,
  `Select`, `Checkbox`, `Switch`, the table "Show more columns" chevron, the home `ArrowLink`, the fairness copy icon and round-id input, the game-history filter pills, breadcrumb links (a `nav[aria-label='Breadcrumb'] a` base rule).
  **Exempt, on purpose: a link inside a sentence** (WCAG 2.5.8 inline exception — the target is the sentence). Do not add the utility to one; do not combine it with another `min-h-*` / `min-w-*` (use `lg:min-h-*`). `test/fx26-touch-target.test.ts` compiles the CSS and pins both forms and the controls above.
  **Measured** (`/tmp` script `measure-touch.cjs`: 18 public routes as a returning visitor, as a guest and as a signed-in DEMO member, every visible interactive element, inline text links counted separately): controls under 44 px
  that are NOT inline links — at **390**: 238 → **69** (guest), 258 → **89** (member); under 24 px: 98 → 56 in both. At **768**: 925 → **119** (guest), 987 → **162** (member); under 24 px: 725 → 66, 726 → 67 (the footer's tablet link columns were 17 px
  inline links and are the bulk of the 768 drop). **What is still under 44 px (not fixed, listed so nobody reads this as "all controls"):** (1) links inside sentences (55 per sweep, exempt by design); (2) stand-alone text links in the body copy
  of ~80 hand-written pages (`/security` 8, `/legal/terms` 16, `/about`, `/status`, the helpline / e-mail rows of the contact blocks): 15 – 20 px high, `text-label-m text-text-brand hover:underline`; (3) controls owned by other work:
  the hero slideshow dots and pause button (32 px at 768 – 1023: their `max-tablet:` rule stops at 768, a `max-lg:` rule needs the pill container re-laid out), the cookie banner and the games-lobby / pool-chart controls (fx25's files); (4) the 28 px category pills of the home
  games section are **stretched links** (`after:absolute after:inset-0`, the whole card is the target) that the script measures as 28 px — a false positive of the measurement, not a defect; (5) the visually hidden "Skip to content" link, 32 × 16 until focused; (6) the
  client-seed `<input>` on the home verifier is 16 px high inside a 48 px `<label>` box (the whole box focuses it). **Desktop is untouched, checked at 1440 x 900** (`probe-desktop.cjs`, `/`, `/games`, `/games/pool-dice`): the utility is inside `@media (width < 64rem)`, no control has an active `data-hit="pad"` `::after` pad (0 on all three pages), and the controls that carry `touch-target` and still show a minimum size at 1440 get it from their OWN classes, not from the utility: the helpline links (`lg:min-h-10`, 40 px, `footer-mega.tsx`), the games-lobby Sort select (`tablet:min-h-10`, 40 px, `games-lobby.tsx`) and the Pool Dice history filter pills (`lg:min-w-11`, the `min-w-11` they had before, now restated for `lg:` because the utility supplies the 44 px below it). The two 1440 screenshots (`/` and `/games`) were looked at and show the lobby as designed; there are no "before" screenshots to diff them with (the earlier build was overwritten), so this is a visual sanity check, not a pixel comparison.
- **Focus rings (webSkeptic#3).** The home FAQ triggers (a 4 % wash) and `TabsContent` (`outline-none`) drew nothing under keyboard focus. Fixed in `home/faq.tsx`, `ui/tabs.tsx` (and the same gotcha in `ui/dropdown-menu.tsx`, `ui/select.tsx`, `auth/auth-dialog.tsx`);
  `test/fx26-outline-none.test.ts` scans every class group of `src/` for `outline-none` / `outline-hidden` without a visible replacement (`ring`, `shadow`, `border-border-focus`, or an outline width + style) or a reviewed exemption. **Verified with the REAL keyboard** (Tab until the element is focused, 1440 px):
  the FAQ trigger (131 Tab presses) and the `/provably-fair` tabpanel (41) both report `outline: 2px solid rgb(91, 232, 156)`, `:focus-visible` true, and the clipped screenshots show the green ring.
- **Pinned first column on a table that stays a table at 390 (runner#8).** `TableContainer` takes `pinFirstColumn?: boolean | 'mobile'`; `'mobile'` pins from the narrowest phone (`PINNED_FIRST_COLUMN_FROM_MOBILE` in `ui/table-pin.ts`: the same declarations as the tablet list under `max-laptop:` instead of `tablet:max-laptop:`) and shows the "Show more columns" cue below 768.
  Only the tournament leaderboard uses it. It also had to FIT: its cell padding (`max-tablet:px-2`) lost to the compact density rule (`group-data-[density=compact]/table:px-3`, a higher-specificity selector) — measured 12 px at 390 — so it is `max-tablet:px-2!`
  (`test/fx26-pinned-table-css.test.tsx` compiles the utility and fails on the plain class; it also compiles the pinned rules hermetically and runs 5 mutations: a ceiling drop, a missing `position: sticky`, … — the old `toContain('position: sticky')` of `fx21-pinned-tables.test.tsx` matched any sticky in the CSS). Browser (`e2e/fx26-layouts.spec.ts`):
  tournament table at **390: 370 px in a 356 px card (Prize cut by 14 px, nothing pinned) → 356 in 356, Prize header's right edge = the card's, first column `position: sticky` in head and body, no page overflow**; at 768 it fits exactly (718 / 718).
- **High Card "This run" strip (runner#8).** `RunStrip` (`games/high-card/hilo-table.tsx`): below 768 an item is a column (card, name, call; 88 px), so a short run fits a phone and starts at `scrollLeft` 0 (the first card was cut mid-word); a longer run opens on the newest cards with a fade at the cut edge (`hilo-fade-start` / `-end`),
  and is a focusable, named scroller ("… (scrolls sideways)", `tabindex=0`) only while it overflows. Browser-verified at 390 and 768: short run `scrollLeft 0`, nothing cut, no tabindex; long run `scrollLeft` 268 (390) / 1,052 (768), named, the arrow keys scroll it back, a focus ring is drawn, no page overflow. (Home / End do not scroll a horizontal scroller in a browser.)
- **Admin audit rows (runner#8).** Below 768 an entry is a stacked grid (time, actor, action, target), so the action and the actor are readable without opening the row (`data-testid="audit-entry-row"`; the expand toggle has a 44 px hit area through `data-hit="pad"`). 390: action width 324 px, no ellipsis on action or actor; 768: 207 px.
- **Design-system anchors (webSkeptic#2).** `DsSection` used `scroll-mt-24`, so every heading sat at 137 px (96 + border + `pt-10`) even without any layout shift, and a lazy section above the target that mounted after the jump moved it (`#game-components` 5,176 px below the top, `#user-components` −7 px on a fresh page).
  Now `scroll-mt-16` (64 = the sticky header → the heading at **105 px**) and `HashAnchorPin` (`app/design-system/_sections/hash-anchor-pin.tsx`, mounted once in `(catalogue)/page.tsx`): for the `#id` of the URL, on `hashchange` and on a click of an in-page `a[href^="#"]`, it calls `scrollIntoView({ block: 'start', behavior: 'instant' })` again on every resize of `<main>`
  until the reader's first wheel / touch / key / pointer input or `PIN_MAX_MS` (10 s) — a reader who scrolls is never pulled back. `e2e/fx26-ds-anchors.spec.ts`: on the OLD build 5 of 7 tests failed (136.6 – 137.5 px everywhere, 5,175.7 / −7.3 px on a fresh page); on the new build all 21 headings by rail (one page), by deep link at 1280 and at 390, and the five lazy ones from a fresh page are at 104.7 – 105.5 px.
  In a 12,000 px window the last sections cannot reach the top because the document ends first (the old code gave the same 543.7 / 2,624.7 px): the spec accepts that only at the document's end; at 7,000 px the strict 64..120 range holds. Unit tests: `test/fx26-ds-anchors.test.ts` (geometry pins, the pin with an injected fake environment).
- **Crawler dynamic routes and the layouts spec on a fresh database (runner#11, runner#8).** `qa-crawler.mjs` now resolves the dynamic route families
  from the API it crawls (rounds, a user, a withdrawal, game slugs, legal documents, a referral code, restricted variants; `/admin/marketing/items/[id]` and
  `/admin/compliance/kyc/[id]` only when a marketing item or a KYC case exists) and prints `unresolved dynamic routes` instead of silently dropping a family.
  **Run on the seeded scratch database `globalpool_f26` (crash loop on, `WIDTHS=1440,768,390`, all seven personas): 2,343 visits, 0 unexpected API-failure kinds (63 expected-for-role 403s not counted), 0 page-error
  kinds, 0 console-error kinds, 0 dead links, 21 visits with by-design findings (not counted); 3 visits with "skeletons still visible after 10 s" (`/games/pool-keno/fairness` as a signed-in player at 1440,
  `/admin/marketing/banners` as support at 390, `/admin/system/api-settings` as compliance at 390) that did NOT reproduce when each was visited alone
  (0 problems) — the machine reported a memory-pressure kill while the full run was going (not shown to be this process), so they are reported as unconfirmed load noise, not as fixed; 2 families
  unresolved (the seed has no marketing item and no KYC case in review), so those two route patterns were not crawled.**
  `e2e/fx26-layouts.spec.ts` first failed 2 of 6 on this fresh database (the tournament table is only drawn once somebody has a settled Orbit Rush bet; the
  earlier pass relied on other specs having played that game); it now plays one round itself with a throw-away DEMO player in its own browser context
  (`ensureStandings`) and fails with a message naming `CRASH_LOOP_ENABLED=true` when the game has no live round (a failure, not a skip) — 6 of 6 pass.

### Crawler: tablet layout probe

`apps/web/scripts/qa-crawler.mjs` default widths are `1440,768,390` (`WIDTHS`); the layout probe runs at `LAYOUT_WIDTHS`
(default `768`) for every route and role. `scripts/lib/tablet-checks.mjs` (typed by `tablet-checks.d.mts`, pure
`classifyLayout` / `classifyTabletNav` unit-tested) reports **problems** (counted, exit code 1): content clipped by an
`overflow:hidden` card, a table wider than its card, a control outside the viewport, and — on shell pages — a persistent sidebar or
bottom tab bar at 768, a missing burger, a burger under 44 px, a header outside 56-72 px. Scrolling tables whose first column is not
pinned or whose scroller is not keyboard-reachable are listed as **advisories** (not counted). Run
`WIDTHS=768 SHOTS=false CONCURRENCY=3 BASE_URL=… API_URL=… E2E_ADMINS_FILE=… QA_CRAWL_OUT=… node scripts/qa-crawler.mjs`.

### Deviations from the Figma frames (documented, not hidden)

- **DEMO credits, not USDT, for game and promo features.** Figma CMP-15 shows `USDT` on chips, bet slip, banners and readouts;
  games run on DEMO credits with no cash value and fees 0.00, so the specimens say `DEMO` (and "no cash value"). Global Pool
  specimens keep USDT (testnet pool).
- **Crash curve** is drawn with the game's real `m(t) = e^(0.1117·t)` (`crash.multiplierAt`), not the `e^(0.1·t)` written in the
  DS-07 caption; the DS-07 frame values (1.84×, 3.27×) and the CMP-11 "3.12× / 10.2 s" frame are replaced by computed values
  (4.12× crashes at 12.7 s).
- **Chart datasets are DEMO values** chosen so the cards reconcile (pool 186,400.00 → fees 932.00 → 1st prize 93,200.00); the
  Figma bars between #1,235 and #1,243 are not data (rounds #1,244 – #1,248 are the shared DEMO rounds), so the fees headline
  differs from the frame's (10,984.65). Every printed total is derived from the arrays that are drawn (`demo-data.ts`).
  The cancelled round #1,245 keeps its platform fee: 4,120 entries × 0.05 = 206.00 USDT is drawn, counted in the total and
  labelled "Stakes refunded · fee kept" (the Figma frame has a small bar too). Whether the fee of a cancelled round should be
  refunded is an OWNER decision (NEXT_TASKS.md, question b); the ledger and docs/API.md say not, and the specimen follows them.
- **Verifier specimen** shows the committed hash, revealed seed, client seed, nonce and computed result; Figma's extra game
  select / round-ID rows and "How verification works" link belong to the Provably Fair page, not this specimen.
- **Tablet shell**: between 1024 and 1279 the shell shows the 72 px rail (decision #19) instead of the sheet's drawer; some
  modules (wallet history, rg-history, community, promotions) render stacked cards below 1024 instead of a table at 768.
  Figma has no Shell/Topbar 768 component variant and no modal max-height variant (design-file gaps found while reading MOB-12; the 768 shell is built from the desktop components).
- Advisory leftovers (not converted, not clipped): the home "Recent wins" table and `vip/rewards` use their own hidden-scrollbar
  wrappers without a pinned column.

### Prototype flows PRO-06 … PRO-10 (Figma) — integration journeys, not new screens

The prototype flows are click paths through screens that already exist; they are covered by browser specs, so they are marked
**N/A as new UI** and mapped here: PRO-06 (lobby → Pool Dice → roll → verify): `e2e/games-kit.spec.ts` + the game branch specs
(`games-instant-*`, `games-crash`, `games-roulette`, `gates.spec.ts`); PRO-07 (KYC L1 → L2 upload → reject → resubmit →
approve): `e2e/account.spec.ts` + `e2e/integration/j1-new-player.spec.ts`; PRO-08 (admin restriction, four-eyes, audit):
`e2e/integration/j4-admin-restriction.spec.ts` (apply, self-approval blocked, approval, player effect, hash chain; the lift step is
covered for exclusions in `admin-compliance.spec.ts`); PRO-09 (withdrawal four-eyes): `e2e/integration/j3-withdrawal-four-eyes.spec.ts`
+ `admin-b.spec.ts`; PRO-10 (admin pool monitoring + circuit breaker): **new** `e2e/integration/j7-admin-pool-monitoring.spec.ts`
(read-only monitoring pages, pause request → pending 1 of 2 → no self-approval → second approver → NEW entries refused with 503
and the non-dismissible status banner → resume through the other admin → audit rows of both admins + hash chain). It toggles a
platform-wide switch, so run it against your own database and it restores the switch in `finally`.
