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
| Click | `POST /referrals/clicks` (public, throttled 60 / min / address): ONE counted row per **network address** per code per UTC day (unique key). Only a keyed hash is stored: `HMAC(day, code, address)` — salted with the **UTC day and the code**, so two rows of one visitor cannot be linked across days or codes. The **User-Agent is not part of the key** (a script could otherwise mint one counted row per User-Agent string — verify3 privacy#2), and a request from a location the geo check treats as restricted records nothing (same `{ counted: false }` answer). |
| Attribution | **Explicit and once.** The invite page shows the (masked) inviter and saves the code in the first-party cookie `gp_ref` (30 days) — removable on that page. The sign-up form shows it in an editable "Referral code (optional)" field; only a code left in the field is sent with `POST /auth/onboarding` and attributed in the onboarding transaction. An unknown code refuses the onboarding with a field error. The database rejects any change of referrer / referred / code (`referrals_guard`), so nothing is ever re-assigned. |
| Qualification | Commission starts when the invitee reaches KYC level 1 (`referrals.qualified_at`); fee rows from before it earn nothing. |
| Accrual | `ReferralAccrualService.accrue()` (job every minute with `JOBS_ENABLED=true`, and lazily on every read of the referrer's pages): per (referral, **settled** round) one append-only `referral_commissions` row = `Σ fee_ledger.amount × 20 %`, rounded down to 6 decimals, for fee rows created after qualification and inside 12 months of sign-up. Cancelled rounds earn no commission (their stakes are refunded and their platform fee is KEPT, so there is no fee to share; the API note says "stakes were refunded … platform fees (…) were kept") and open rounds earn nothing yet (open rounds show as **pending**). Unique `(referral_id, round_id)` ⇒ idempotent and race-safe. |
| Break / self-exclusion | If the referrer was on a break or self-excluded when the round settled, nothing accrues for it: a `skipped` row (amount 0, `referrer_on_break`) records why. |
| Balances | Computed, never stored: `available = Σ accrued − Σ requested/approved/paid payout requests`; `pending` = commission of open/closed/drawing rounds; `lifetime = paid out + in review + available + pending`. |
| Payout request | `POST /referrals/payouts`: idempotent (key), 2FA step-up (`referral_payout`), explicit unticked-by-default confirmation naming the terms version, minimum **20.00**, KYC level 2, one open request (partial unique index: `requested` or `approved`), `GAMING`-style policy (permitted region, not on a break / self-excluded, no suspension or AML hold). It **reserves** the amount. The player can cancel a request **only while it is `requested`** (`referral-payouts.service.ts` refuses it afterwards: `NOT_CANCELLABLE`); a rejected request releases the amount, an approved one keeps it reserved. |
| Review | **Two admins in the DEMO admin console** (Admin › Affiliate Management › Payouts, `affiliates.payouts.approve`): one proposes approve / reject with a written reason + a fresh authenticator code, a DIFFERENT admin confirms or declines with their own. A rejection carries a neutral reason **category chosen from a fixed list** (`Minimum or KYC not met`, `Affiliate review open`, `Other`: no default, no free text) that the player sees exactly as chosen; the admins' written reasons are never shown to the player. |
| Execution | **Disabled in this DEMO build** ("Payout execution is disabled in this DEMO build"). An approval **only marks the request `approved`** (the amount stays reserved): nothing is paid, credited or converted. There is no route that executes or edits a request or marks it `paid`, and the database only allows `requested → approved \| rejected \| cancelled`, `approved → rejected` and — only inside a transaction that sets `gp.real_money_payouts = 'on'`, which nothing in this build sets (fx12, migration `20261203170000_approval_payout_guards`) — `approved → paid` (and never edits amount / owner / reference). While a request is `approved` it still counts as the one open request, so the player cannot file another (execution never runs): the requirements line says so (owner question below). |

## 2. Fraud rules (rule-based, recorded as flags, visible to admin review)

Run at attribution; each hit is a `referral_fraud_flags` row (evidence is immutable, never deleted). `block` voids the referral
(it never earns, and is not listed for the referrer); `review` holds it (`under_review`, shown to the referrer only as "Under
review"; no accrual until an admin releases the hold). An admin (Admin › Affiliate Management › Fraud detection) can **dismiss** a review-severity flag (releases
the hold: commission accrues from the next accrual run — a RELEASE decision, `affiliates.release` + fresh authenticator code, Compliance and Super Admin only) or
**confirm** the fraud (fresh code; the referral is voided and never earns); a blocking rule can never be dismissed. "Escalate" is a status mark only — nothing
notifies Compliance.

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

### Click and sign-up hashes — what is stored, and retention (privacy#4)

* **Clicks** (`referral_clicks`, append-only): `device_hash = HMAC(server secret; 'click', UTC day, code, address)` truncated to 128 bits (the column keeps its name; since verify3 privacy#2 it hashes
  the **address only** — no user agent). The address itself is never stored (the user agent is no longer read). Because the day and the code are inside the hash, the same visitor produces unrelated
  values on another day or on another code; "counted once per address per code per day" is still the unique key `(code, device_hash, day_key)`. Nothing else about the visitor is recorded.
  Rows written before this change used address + user agent; they stay as they are (append-only).
* **Sign-up** (`referrals.signup_ip_hash`, `referrals.device_hash`): kept **stable and minimal** on purpose — the fraud rules (§2) must recognise the same address / device at sign-up
  time. One hash of the address and one of the address + user agent, nothing more; never returned by any API except as a reviewed fraud flag for admins.
* **Retention is an owner decision — none is invented here.** The rows are append-only (the database rejects UPDATE / DELETE / TRUNCATE) and today live forever. Owner: after how many
  days should click rows be aggregated and the sign-up hashes of a settled review be dropped (this needs an additive, audited retention job and a change of the append-only guard)?
  Also open: the **retention job and the audited purge exception** to the append-only guard are NOT built (verify3 privacy#2 named them; they are an owner decision) — until then a flood from many
  addresses can still only be stopped by the throttle, and rows can only be removed by a superuser disabling the trigger.
  The privacy policy text (web, `legal-docs.tsx`) should name the click hash, the fraud hashes, the masked invitee data the referrer sees and the retention once decided.

### What the referrer sees about an invited player, and what the invitee is told (privacy#6)

`GET /referrals/invited` shows each invited player **masked** (`ju•••88`, initials) with the join date, KYC level, status, qualifying entries, platform fees and the commission earned — never a name, e-mail,
wallet, balance or the real handle. The invitee is told exactly this in three places: the invite landing (`/r/<code>`, "What @no•••va can see"), the affiliate terms ("What you see about the people you invite")
and the privacy policy ("Who sees it"). Whether to **reduce** this to aggregates only (no per-person entries / fees / KYC) is an owner decision — listed in §5.

### Invite landing: what is written, and when (runner#7 / privacy#4 / #5)

Opening `/r/<code>` writes the 30-day `gp_ref` cookie and records one de-duplicated click **only when** `captureDecision()` (`components/referrals/capture.ts`) says so: a signed-out visitor, or a signed-in member who
is still onboarding (the onboarding form reads the cookie), in a location the check calls *permitted*, who has not answered "under 18" **and whose browser holds a valid 18+ confirmation** (`readAgeConfirmation()`; verify3 privacy#0 — the compliance gate treats a member who has not onboarded like a guest on this page, so the modal comes first and the invite landing is held until it is answered). Nothing is written, and no click is counted, for a signed-in member with a
finished account (the page already says the code cannot be added to an existing account), a restricted-region visitor or an under-18 visitor; while the auth / profile / location check is still loading nothing is written
either, and a failed location check stores nothing (the sign-up field still takes a typed code). The page tells the visitor what the click row holds ("a keyed hash of your network address, kept for fraud
checks", salted with the UTC day and the code) and that no retention period is set yet. *(fx7: the privacy policy, `legal-docs.tsx` §2, already says what fx5's privacy#2 change made true — "one record per network address, code and day … a keyed hash of the network address (not the address itself)", for "a signed-out visitor, or a member who is still setting up an account … in a browser that has confirmed 18+". The invite landing page, `invite-landing.tsx`, now says the same: "one visit per network address, per code and day … a keyed hash of your network address".)*

## 4. Data model (additive migration `20261201120000_referrals`)

`referrals` (+ `status`, `source`, `channel`, `signup_ip_hash`, `device_hash`, `is_demo`), `referral_codes`, `referral_clicks`
(append-only), `referral_fraud_flags`, `referral_commissions` (append-only), `referral_payout_requests`, sequence
`referral_payout_ref_seq` (PO-1000…), index `fee_ledger(user_id, round_id)` (read path of the accrual) and the enum value
`StepUpPurpose.referral_payout`. DEMO seed `prisma/seed-referrals.ts` (idempotent, appended to the Docker seed chain): NOVAK27, ten
fictional DEMO invitees, 190 DEMO clicks, DEMO accruals for the settled history rounds (those rounds are aggregate-only in the
main seed — no fee rows — so these accruals are flagged `is_demo` sample rows; the personas' real fee rows in the still-open
round #1248 already show as **real** pending commission), **three small current-month DEMO accruals** (sample rows dated now for juno88, pixelfox and
tidewalker, `is_demo`, attributed to the newest settled round number with their own synthetic round id; added once per UTC month, never while the month already holds an
accrued row — so Admin › Affiliates › Commissions, which opens on the current month, is not empty on a hosted DEMO; the fee ledger is not touched) and one DEMO rejected
request (PO-0351). The seed never writes a "paid" payout: none can exist in this build.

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
6. **Retention of the click / sign-up hashes** (privacy#4, see §3): how long are they kept? Not invented here.
   The privacy policy (`legal-docs.tsx`) now names the click hash, the sign-up hashes, the masked invitee data the referrer sees and the opt-in boards, and says that no retention period is set; fill it in once decided.
7. **Cookie consent model for `gp_ref`** (runner#7 / privacy#5): as built, the cookie is still written on opening the link for a signed-out visitor (see §3 "Invite landing"). Options for the owner: (a) keep it as an
   essential cookie, (b) write it only after the visitor chose "Preferences" in the cookie banner, (c) carry the code in the URL (`/onboarding?ref=CODE`) or in `sessionStorage` instead of a cookie.
8. **Invitee view for the referrer** (privacy#6): keep the masked per-person rows, or show aggregates only (counts and totals, no per-person entries / fees / KYC)?
9. **Referral code design** (privacy#3): a random token instead of a handle-derived code (`NOVAK27` reveals the handle prefix of the owner)? Until decided the overview says so plainly (verify3 runner#6): *"Your code starts with the first letters of your handle, so sharing it shows them."* (`referral-code-note`).
10. **Calculator presets** on `/affiliates` (runner#13): the 250-player preset prints large monthly / 12-month figures. They are labelled "Illustration only. Not a forecast or an income promise, DEMO credits only."
    — should legal review the presets (or reduce them) before a live service?
11. The Figma "Refer-a-friend boost (RC-14)" promo (5.00 USDT bonus funds each after KYC L2 + first deposit) is **not built**: it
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
`apps/api/test/referrals.e2e-spec.ts` (code per player, public check, click de-duplication + the day / code salt, strict payout bodies, one-time attribution + DB guards, fraud
flags + admin read, accrual from REAL fee rows — settled only, after KYC, 12-month window, review holds, cancelled round, break skip,
idempotent + parallel — payout request rules, 2FA, idempotency, one open request, cancel, parallel requests, no execution path, USDT
ledger untouched, region / break / hold) · `apps/web/test/referrals.test.tsx` (every rendered state) · `apps/web/e2e/referrals.spec.ts`
(public page + calculator, invite → masked inviter → remove, sign-up shows the code and attributes once, member pages, payout
request + cancel, locked / paused states, error with Try again, 390 px).

## 8. Player copy that describes the payout review (verify wave 3, claim d — done by fx10)

The wave-2 copy said no review existed ("recorded only", "no review queue is running", "nothing is approved, rejected or paid", "cancel any time", "nothing clears the
hold"). Wave 3 built the two-admin review and the fraud review, so the player pages now say exactly this, from ONE source (`@gp/shared/referrals` → `terms.ts`:
`PAYOUT_EXECUTION_DISABLED_DETAIL`, `PAYOUT_CANCEL_NOTE`, `FRAUD_HOLD_NOTE`; the API `notice` of `GET /referrals/payouts` uses the same string):

* a request **reserves its amount** and is **reviewed by two admins in the DEMO admin console**, who can approve or reject it with a written reason;
* an **approval only marks the request approved** — nothing is paid, credited or converted, because payout execution is disabled (the amount stays reserved);
* a **rejected request releases the amount** and shows the player the reason category the admins chose;
* a request can be **cancelled only while it is Requested**;
* a player **held by a fraud check earns nothing until an admin releases the hold**; if an admin **confirms the fraud the referral is voided** and never earns;
* **DEMO credits have no cash value.**

Where: `payouts.tsx` (header, note box, rules list, history details, success dialog, toast), `affiliate-program.tsx` (payout cycle, "A request's life", the fraud-rule
term), `invited.tsx` (compliance strip), `referral-payouts.service.ts` (the notice and the open-request line: a `requested` request says "cancel it to file another", an
`approved` one says it can no longer be cancelled and payout execution is disabled). No response-time figure is given (`REFERRAL_PROGRAM.reviewWithinHours` does not exist).
The open-request API string for a `requested` request stays *"You already have an open payout request — cancel it to file another"*.

## 9. Copy rules added by verify3 (fx6)

- **Corrections.** The affiliate terms and the earnings strip do not describe an operator process that has no mechanism: *"In a live service a mistake would be corrected by a new, visible line; in this DEMO build nothing is corrected by hand."* Accrual rows are append-only (the database
  rejects UPDATE / DELETE); there is no correction route. The same applies to the VIP terms: no "30 days' notice" — *"Terms are versioned; the version in force is printed with the terms."*
- **Amounts are never floats in the web either**: sign tests on money strings use `isPositive()` (`money(x).gt(0)`, `components/referrals/format.ts`), never `Number(x) > 0`.


## 10. Admin Affiliates review (adm-growth) — what exists now, and the player copy that must follow

The admin console now has the review this document anticipated in section 8 (`docs/API.md` → "Admin back-office: Affiliates and Marketing"):

- **Payout requests** are listed in Admin › Affiliate Management › Payouts. One admin with `affiliates.payouts.approve` PROPOSES approve / reject (reason + fresh
  2FA), a DIFFERENT admin confirms or declines (own reason + fresh 2FA). Approval only sets `referral_payout_requests.status = 'approved'`; **execution is still
  disabled** (REAL_MONEY_ENABLED=false) — nothing is paid, credited or converted and no route marks a request `paid`. The player sees only the neutral reason
  category, never the admin's note.
- **Fraud flags** each open a review case (database trigger). Admins can note, keep a referral on hold, escalate, dismiss (review-severity rules only) or confirm
  (fresh 2FA; voids the referral). A blocking rule (self-referral, shared wallet) can never be dismissed.
- **Affiliate status**: an admin can hold an affiliate for review or suspend them (reason, audit). The accrual job then skips the affiliate (`skipped` rows with
  `affiliate_suspended`; an affiliate under review accrues nothing until approved, then catches up). No amount, balance or ledger row is ever edited.

The player-facing copy that was out of date after wave 3 (`PAYOUT_EXECUTION_DISABLED_DETAIL`, `payouts.tsx`, `affiliate-program.tsx`, `invited.tsx`) is rewritten — see §8.

### Separation of duties and suspension (verify wave 3, fx10)

* **Stopping** commission is a reason-only decision of `affiliates.manage` (Marketing, Compliance, Super Admin): hold, suspend, note, keep hold, mark a case escalated.
  **Releasing** commission needs `affiliates.release` (Compliance + Super Admin) AND a fresh authenticator code AND a reason: approving an affiliate (lift a suspension,
  release a hold) and dismissing a review-severity fraud case. The web shows no control a role cannot use and says why. Confirming fraud keeps its fresh code.
* **A suspension is permanent for the rounds it covers.** The accrual job books a `skipped` row of 0.00 for every round that settles while the affiliate is suspended
  (`affiliate_suspended`, `ON CONFLICT DO NOTHING`); lifting the suspension does **not** catch those rounds up (the next round accrues again). A hold (`under_review`) books
  nothing, so the held rounds ARE caught up when it is released. The suspend dialog, the API note and the audit row say so.
* **Owner questions:** (1) which role approves an affiliate that was put under review (Marketing no longer can); (2) should lifting a suspension catch up the skipped
  rounds; (3) should suspending also need a fresh code or a second approver (today: reason only, it only stops commission); (4) the "second approver" variant for
  dismissing a case (today: one Compliance admin with a code); (5) should an approved payout keep blocking a new request while execution is disabled.
