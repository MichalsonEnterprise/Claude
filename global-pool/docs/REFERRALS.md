# GLOBAL POOL — Referrals / affiliate programme (PUB-11, USR-R1…R5)

> **DEMO credits only — no cash value.** Commission and payout requests are denominated in DEMO credits: a play balance that
> is never bought, withdrawn or converted and never touches the USDT ledger, wallet balances, pool or fee ledgers (the fee
> ledger is only **read** to size a commission). `REAL_MONEY_ENABLED=false` stays false. **The numbers are DEMO placeholders**
> taken from the Figma frames; the commission model, tiers, minimum, KYC level and payout currency are the owner's decision.
> The rate is published, fixed and identical for every player: no per-user rate, no hidden term, no admin override. There is no
> multi-level promise: only the player who invited you earns, nobody above them.

Code: `packages/shared/src/referrals/**` (`@gp/shared/referrals`: terms, pure calculations, schemas, view types) ·
`apps/api/src/modules/referrals/**` · `apps/api/prisma/migrations/20261201120000_referrals` · `apps/api/prisma/seed-referrals.ts` ·
`apps/web/src/components/referrals/**` · `apps/web/src/lib/api/referrals.ts` · routes `/affiliates`, `/account/referrals/**`, `/r/[code]`.

## 1. How it works

| Step | Rule |
| --- | --- |
| Code | One per player, created on first view of `/account/referrals` (`NOVAK27`-style: handle letters + digits), never changed, never re-issued. `/r/<code>` is the invite link; `?src=telegram\|x\|email\|qr` names the share channel. |
| Click | `POST /referrals/clicks` (public, throttled): one row per device (HMAC of address + user agent) per code per UTC day (unique key). Only hashes are stored. |
| Attribution | **Explicit and once.** The invite page shows the (masked) inviter and saves the code in the first-party cookie `gp_ref` (30 days) — removable on that page. The sign-up form shows it in an editable "Referral code (optional)" field; only a code left in the field is sent with `POST /auth/onboarding` and attributed in the onboarding transaction. An unknown code refuses the onboarding with a field error. The database rejects any change of referrer / referred / code (`referrals_guard`), so nothing is ever re-assigned. |
| Qualification | Commission starts when the invitee reaches KYC level 1 (`referrals.qualified_at`); fee rows from before it earn nothing. |
| Accrual | `ReferralAccrualService.accrue()` (job every minute with `JOBS_ENABLED=true`, and lazily on every read of the referrer's pages): per (referral, **settled** round) one append-only `referral_commissions` row = `Σ fee_ledger.amount × 20 %`, rounded down to 6 decimals, for fee rows created after qualification and inside 12 months of sign-up. Cancelled rounds (fees refunded) and open rounds earn nothing yet (open rounds show as **pending**). Unique `(referral_id, round_id)` ⇒ idempotent and race-safe. |
| Break / self-exclusion | If the referrer was on a break or self-excluded when the round settled, nothing accrues for it: a `skipped` row (amount 0, `referrer_on_break`) records why. |
| Balances | Computed, never stored: `available = Σ accrued − Σ requested/approved/paid payout requests`; `pending` = commission of open/closed/drawing rounds; `lifetime = paid out + in review + available + pending`. |
| Payout request | `POST /referrals/payouts`: idempotent (key), 2FA step-up (`referral_payout`), explicit unticked-by-default confirmation naming the terms version, minimum **20.00**, KYC level 2, one open request (partial unique index), `GAMING`-style policy (permitted region, not on a break / self-excluded, no suspension or AML hold). It **reserves** the amount; the player can cancel an open request. |
| Execution | **Disabled in this DEMO build** ("Payout execution is disabled in this DEMO build"). There is no route that approves, executes or edits a request, and the database only allows `requested → approved \| rejected \| cancelled`, `approved → paid \| rejected` (and never edits amount / owner / reference). The admin four-eyes approval (`affiliates.payouts.approve`, reason + MFA + audit) is built in the admin wave. |

## 2. Fraud rules (rule-based, recorded as flags, visible to admin review)

Run at attribution; each hit is a `referral_fraud_flags` row (evidence is immutable, never deleted). `block` voids the referral
(it never earns, and is not listed for the referrer); `review` holds it (`under_review`, shown to the referrer only as "Under
review"; no accrual until an admin clears it — the clear/confirm action ships with the admin wave).

| Rule | Severity | Fires when |
| --- | --- | --- |
| `self_referral` | block | the invitee is the code owner |
| `shared_wallet` | block | the invitee links a wallet address of the code owner (the address is never stored in the flag) |
| `shared_ip` | review | the sign-up network address was also used by the code owner in the last 30 days |
| `ip_cluster` | review | ≥ 3 sign-ups for one code from one network address within 7 days (the whole cluster is held) |
| `duplicate_device` | review | same address + user agent as the code owner or another invitee |

`GET /admin/referrals/fraud-flags` (permission `affiliates.read`) lists them. Only pseudonymous HMAC hashes of addresses /
devices are kept on `referrals` / `referral_clicks`.

## 3. Privacy

Invited players are shown **masked** (`ju•••88`; short handles keep one character) with initials only; the API never returns a
real handle, user id or DID to the referrer; the search matches the visible part of the masked handle only (no
de-anonymising by search); CSV exports are generated client-side from the same masked rows. The invitee sees only "invited by
@no•••va" — never any fraud/review information.

## 4. Data model (additive migration `20261201120000_referrals`)

`referrals` (+ `status`, `source`, `channel`, `signup_ip_hash`, `device_hash`, `is_demo`), `referral_codes`, `referral_clicks`
(append-only), `referral_fraud_flags`, `referral_commissions` (append-only), `referral_payout_requests`, sequence
`referral_payout_ref_seq` (PO-1000…), index `fee_ledger(user_id, round_id)` (read path of the accrual) and the enum value
`StepUpPurpose.referral_payout`. DEMO seed `prisma/seed-referrals.ts` (idempotent, appended to the Docker seed chain): NOVAK27, ten
fictional DEMO invitees, 190 DEMO clicks, DEMO accruals for the settled history rounds (those rounds are aggregate-only in the
main seed — no fee rows — so these accruals are flagged `is_demo` sample rows; the personas' real fee rows in the still-open
round #1248 already show as **real** pending commission) and one DEMO rejected request (PO-0351). The seed never writes a "paid"
payout: none can exist in this build.

## 5. Owner decisions needed (assumed, not decided)

1. **Commission model**: 20 % of the platform fee, 12 months per invited player, flat (no tiers) — from the Figma frames; the admin frames
   (ADM-A) show NGR revenue share / CPA / hybrid plans for media partners which conflict with the public page (a Figma issue noted by
   the design agent). Only the standard plan is built; "Media-partner plans are not offered in this DEMO build" is stated.
2. **Payout currency**: DEMO credits now (the frames show USDT to the Available balance). Whether a real build pays USDT, and the
   destination, minimum (20.00), KYC level (L2) and fee (0.00).
3. **What a payout does** once execution is enabled (credit DEMO play balance? a real transfer?) and the four-eyes approval flow.
4. **Review of `under_review` referrals** (clear / confirm / void) and clawback policy.
5. **Is the invite cookie `gp_ref` strictly necessary?** It is written only after the visitor opens an invite link (`/r/<code>`), holds
   just the code + share channel (30 days, first-party, `SameSite=Lax`), is shown on the invite page and in the sign-up field, can be
   removed on the invite page, and is cleared when onboarding finishes. It is listed under "Essential storage" in the cookie policy
   (`legal-docs.tsx`) and classified as device-level in `lib/auth/player-storage.ts`. Whether it needs opt-in consent under the
   operator's jurisdiction is a legal call: if it does, move it behind the "Preferences" category (the sign-up field still accepts a typed code).
6. The Figma "Refer-a-friend boost (RC-14)" promo (5.00 USDT bonus funds each after KYC L2 + first deposit) is **not built**: it
   needs deposits and real bonus funds.

## 6. Deviations from the frames

USDT → DEMO credits on every amount (labelled "DEMO credits · no cash value"); **"Paid out" is always 0.00** and the history never
shows a paid payout (the frames' PO-0412 / PO-0388 cannot exist while execution is disabled; only the rejected PO-0351 sample is
seeded); "paid in the Monday 10:00 UTC run" / "next payout run" / example partner payouts removed (no such run exists);
"Apply as a partner" → "Get your referral link" (every player has a code; no application flow exists); RC-14 boost card omitted;
the "Stats refresh every 15 minutes" note → "counted live"; "Verified" and the funnel count the players who signed up in the period
(cohort), the earned KPI counts commission of rounds that settled in the period; the request modal's "Continue to 2FA" opens the
shared step-up dialog; "You receive, to Available" → "Available after request" (nothing is received); a fifth earnings figure
("In review") reconciles amounts reserved by an open request.

## 7. Tests

`packages/shared/test/referrals.test.ts` · `apps/api/src/modules/referrals/{referrals-common,fraud-rules}.spec.ts` ·
`apps/api/test/referrals.e2e-spec.ts` (code per player, public check, click de-duplication, one-time attribution + DB guards, fraud
flags + admin read, accrual from REAL fee rows — settled only, after KYC, 12-month window, review holds, cancelled round, break skip,
idempotent + parallel — payout request rules, 2FA, idempotency, one open request, cancel, parallel requests, no execution path, USDT
ledger untouched, region / break / hold) · `apps/web/test/referrals.test.tsx` (every rendered state) · `apps/web/e2e/referrals.spec.ts`
(public page + calculator, invite → masked inviter → remove, sign-up shows the code and attributes once, member pages, payout
request + cancel, locked / paused states, error with Try again, 390 px).
