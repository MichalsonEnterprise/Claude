import {
  ENTRY_NETWORK_FEE,
  ENTRY_PRICE,
  MAX_ENTRIES_PER_PURCHASE,
  PLATFORM_FEE_PER_ENTRY,
  PLATFORM_WITHDRAWAL_FEE,
} from '@gp/shared/fees';
import {
  DAILY_WITHDRAWAL_LIMIT,
  MIN_AGE,
  MIN_DEPOSIT,
  MIN_WITHDRAWAL,
  NEW_ADDRESS_COOLDOWN_HOURS,
  RG_LIMIT_INCREASE_COOLDOWN_HOURS,
  STEP_UP_LOCK_MINUTES,
  STEP_UP_MAX_ATTEMPTS,
} from '@gp/shared/limits';
import { formatUSDT } from '@gp/shared/money';
import { PRIZES_PER_ROUND, ROUND_THRESHOLDS } from '@gp/shared/pool';
import Link from 'next/link';
import type * as React from 'react';

import { PUBLIC_BOARDS_OFF_NOTE, PUBLIC_BOARDS_SURFACES } from '@/components/community/format';

import { CookieSettingsButton } from './cookie-consent';
import type { InfoLink, InfoSection } from './info-page';
import { kindLabel, storageOf, type StorageItem } from './storage-inventory';

/**
 * DEMO summaries behind every legal link in the app (consent checkboxes, footer, KYC, licence card). They describe
 * how THIS testnet build behaves; they are not terms for real-money play, which is switched off server-side.
 * PUB-16 Terms · PUB-17 Privacy · PUB-19 AML/KYC · PUB-20 Restricted countries (live list, see
 * restricted-countries.tsx) · plus licence, fees and cookies.
 */
export const LEGAL_DOC_KEYS = [
  'terms',
  'privacy',
  'aml',
  'aml-kyc',
  'restricted-countries',
  'licence',
  'fees',
  'cookies',
] as const;
export type LegalDocKey = (typeof LEGAL_DOC_KEYS)[number];

/** Date the DEMO documents were last reviewed against the build. */
export const LEGAL_UPDATED = '2026-12-01';

export interface LegalDoc {
  title: string;
  description: string;
  intro: React.ReactNode;
  sections: InfoSection[];
  related: InfoLink[];
}

export function isLegalDocKey(v: string): v is LegalDocKey {
  return (LEGAL_DOC_KEYS as readonly string[]).includes(v);
}

/** The document list shown beside / above every legal page (one entry per distinct document). */
export const LEGAL_NAV: readonly { key: LegalDocKey; label: string }[] = [
  { key: 'terms', label: 'Terms of service' },
  { key: 'privacy', label: 'Privacy policy' },
  { key: 'aml-kyc', label: 'AML / KYC policy' },
  { key: 'restricted-countries', label: 'Restricted countries' },
  { key: 'fees', label: 'Fees' },
  { key: 'cookies', label: 'Cookies' },
  { key: 'licence', label: 'Licence details' },
];

const DEMO_NOTE =
  'DEMO / testnet build: real-money play is disabled, balances are test USDT on Arbitrum Sepolia and nothing here is an offer to gamble with real money.';

const usdt = (v: string) => formatUSDT(v);

/** One line per stored key: the key, where it lives, what it holds, how long (rendered from ./storage-inventory.ts). */
function StorageList({ items }: { items: StorageItem[] }) {
  return (
    <ul>
      {items.map((i) => (
        <li key={i.key}>
          <code className="font-mono text-mono-s">{i.prefix ? `${i.key}…` : i.key}</code> ({kindLabel(i.kind)}, {i.lifetime}) — {i.purpose}
        </li>
      ))}
    </ul>
  );
}
const link = 'text-text-brand hover:underline';

const AML: LegalDoc = {
  title: 'AML / KYC policy',
  description: 'How identity checks, withdrawal limits and anti-money-laundering reviews work.',
  intro: (
    <p>
      We verify who you are before you can withdraw and review unusual activity. This policy describes how those checks
      work in this build. {DEMO_NOTE}
    </p>
  ),
  sections: [
    {
      id: 'purpose',
      title: '1. Why we check',
      body: (
        <p>
          Operators must confirm age and identity, keep out sanctioned and prohibited users and watch for money
          laundering. These checks are the reason withdrawals have limits and why some need a review.
        </p>
      ),
    },
    {
      id: 'levels',
      title: '2. Verification levels and daily withdrawal limits',
      body: (
        <ul>
          <li>Not verified: withdrawals {usdt(DAILY_WITHDRAWAL_LIMIT.none)} per day — verify first.</li>
          <li>Level 1 (identity details): up to {usdt(DAILY_WITHDRAWAL_LIMIT.level_1)} per day.</li>
          <li>Level 2 (ID document + liveness check): up to {usdt(DAILY_WITHDRAWAL_LIMIT.level_2)} per day.</li>
          <li>Level 3 (enhanced review): up to {usdt(DAILY_WITHDRAWAL_LIMIT.level_3)} per day.</li>
          <li>
            Start or continue your verification in <Link href="/account/kyc" className={link}>Account → Verification</Link>.
          </li>
        </ul>
      ),
    },
    {
      id: 'documents',
      title: '3. What we keep from your documents',
      body: (
        <p>
          Document photos are hashed (SHA-256) in your browser; this build stores the hash and metadata (type, size,
          time), not the image. Personal details are shown masked to staff and revealing one is a logged action.
        </p>
      ),
    },
    {
      id: 'reviews',
      title: '4. Withdrawal checks',
      body: (
        <ul>
          <li>Every withdrawal needs your authenticator code (step-up two-step check).</li>
          <li>
            New destination addresses wait {NEW_ADDRESS_COOLDOWN_HOURS} h before first use and can go to a routine AML
            review.
          </li>
          <li>
            Every request is screened. Flagged withdrawals need two different staff members to approve (four-eyes); every
            decision is recorded in a tamper-evident audit log.
          </li>
          <li>You can see each step and the reason for any wait in the withdrawal tracker.</li>
        </ul>
      ),
    },
    {
      id: 'enhanced',
      title: '5. Source of funds and enhanced checks',
      body: (
        <p>
          We may ask for more information — for example proof of the source of your funds — when activity is unusual or
          reaches a threshold. The request names what is needed and what stays available meanwhile.
        </p>
      ),
    },
    {
      id: 'sanctions',
      title: '6. Sanctions and restricted countries',
      body: (
        <p>
          Withdrawals and accounts are screened against sanctions lists, and access from{' '}
          <Link href="/legal/restricted-countries" className={link}>restricted countries</Link> is blocked.
        </p>
      ),
    },
    {
      id: 'holds',
      title: '7. Holds and restrictions',
      body: (
        <ul>
          <li>A compliance hold can pause withdrawals on an account. Your account then says that it is on hold and why.</li>
          <li>Staff cannot change balances, edit ledger entries or pay out outside these flows: a hold pauses, it never moves funds.</li>
          <li>Responsible-gaming limits, breaks and self-exclusion keep working during a hold.</li>
        </ul>
      ),
    },
    {
      id: 'records',
      title: '8. Records',
      body: (
        <p>
          Deposits, withdrawals, entries and fees are kept in an append-only ledger and cannot be edited or deleted; audit
          records of staff actions are hash-chained. They are kept even after an account is closed.
        </p>
      ),
    },
    {
      id: 'you',
      title: '9. What we expect from you',
      body: (
        <ul>
          <li>Give accurate details and keep them up to date.</li>
          <li>Use your own account and your own funds only.</li>
          <li>Answer verification requests promptly — until you do, limits stay where they are.</li>
        </ul>
      ),
    },
    {
      id: 'contact',
      title: '10. Questions',
      body: (
        <p>
          Use the <Link href="/contact" className={link}>contact form</Link> (DEMO: nobody reads that inbox) or the
          trackers in your account for the status of any check.
        </p>
      ),
    },
  ],
  related: [
    { label: 'Verify your identity', href: '/account/kyc' },
    { label: 'Privacy policy', href: '/legal/privacy' },
    { label: 'Fees', href: '/legal/fees' },
  ],
};

const DOCS: Record<LegalDocKey, LegalDoc> = {
  terms: {
    title: 'Terms of service',
    description:
      'The rules of the GLOBAL POOL DEMO build: who can play, how entries, draws and withdrawals work.',
    intro: <p>These are the terms you accept when you create an account. {DEMO_NOTE}</p>,
    sections: [
      {
        id: 'eligibility',
        title: '1. Who can use GLOBAL POOL',
        body: (
          <ul>
            <li>You must be {MIN_AGE} or older and use GLOBAL POOL from a permitted country.</li>
            <li>One account per person. Keep your sign-in methods and authenticator to yourself.</li>
            <li>
              Access from{' '}
              <Link href="/legal/restricted-countries" className={link}>restricted countries</Link> is blocked; the
              server checks your location on every game, entry and deposit request.
            </li>
          </ul>
        ),
      },
      {
        id: 'account',
        title: '2. Your account and verification',
        body: (
          <ul>
            <li>You sign in with an email code, a social account or a wallet — players have no passwords.</li>
            <li>
              Withdrawals, whitelist changes and security settings ask for a fresh authenticator code; after{' '}
              {STEP_UP_MAX_ATTEMPTS} wrong codes the check is locked for {STEP_UP_LOCK_MINUTES} minutes.
            </li>
            <li>
              Your verification level sets your daily withdrawal limit — see the{' '}
              <Link href="/legal/aml-kyc" className={link}>AML / KYC policy</Link>.
            </li>
            <li>You are responsible for what happens with your sign-in methods and devices. Lost access? See <Link href="/account-recovery" className={link}>Account recovery</Link>.</li>
          </ul>
        ),
      },
      {
        id: 'money',
        title: '3. Deposits and withdrawals',
        body: (
          <ul>
            <li>
              Deposits are credited after the required confirmations; minimum {usdt(MIN_DEPOSIT)}. Only test USDT on the
              network shown next to your address is credited.
            </li>
            <li>
              Withdrawals need step-up verification and a verified level; minimum {usdt(MIN_WITHDRAWAL)}. GLOBAL POOL
              charges {usdt(PLATFORM_WITHDRAWAL_FEE)} — you pay the network fee shown before you confirm.
            </li>
            <li>
              Your own funds can be withdrawn, also while you take a break or are in a restricted country — unless a
              compliance hold applies to your account, which your account always names.
            </li>
          </ul>
        ),
      },
      {
        id: 'entries',
        title: '4. Global Pool entries',
        body: (
          <ul>
            <li>
              One entry costs {usdt(ENTRY_PRICE)} plus a platform fee of {usdt(PLATFORM_FEE_PER_ENTRY)} per qualifying
              entry (its own line, never added to the pool). Network fee for entries: {usdt(ENTRY_NETWORK_FEE)}. Up to{' '}
              {MAX_ENTRIES_PER_PURCHASE.toLocaleString('en-US')} entries per purchase.
            </li>
            <li>Entries are paid from your Available balance and are final once confirmed.</li>
            <li>
              A round draws only if it reaches {ROUND_THRESHOLDS.minParticipants} participants and{' '}
              {usdt(ROUND_THRESHOLDS.minPool)}; otherwise it is cancelled and every stake is refunded to Owed (platform
              fees are not). {PRIZES_PER_ROUND} prizes are drawn per round from a verifiable random number and can be
              verified by anyone.
            </li>
            <li>You can lose your stake. Only enter with money you can afford to lose.</li>
          </ul>
        ),
      },
      {
        id: 'games',
        title: '5. Games',
        body: (
          <p>
            Originals and casino games in this build use DEMO credits with no cash value. They cannot be bought,
            withdrawn or exchanged. Each game publishes its fixed house edge, the same for every player.
          </p>
        ),
      },
      {
        id: 'fees',
        title: '6. Fees',
        body: (
          <p>
            Every fee is shown as its own line before you confirm. The full schedule is on the{' '}
            <Link href="/legal/fees" className={link}>Fees page</Link>.
          </p>
        ),
      },
      {
        id: 'rg',
        title: '7. Responsible gaming',
        body: (
          <p>
            You can set deposit, participation, loss and time limits, take a break or self-exclude at any time. Lower
            limits apply at once; increases wait {RG_LIMIT_INCREASE_COOLDOWN_HOURS} h. A break cannot be shortened and a
            self-exclusion cannot be reversed early. See{' '}
            <Link href="/responsible-gaming" className={link}>Responsible gaming</Link>.
          </p>
        ),
      },
      {
        id: 'conduct',
        title: '8. Fair play and prohibited conduct',
        body: (
          <ul>
            <li>No second account, no account sharing and no use of someone else’s funds.</li>
            <li>No automation, collusion or exploit that interferes with a draw, a game or the platform.</li>
            <li>No attempt to hide your location to reach a restricted country.</li>
          </ul>
        ),
      },
      {
        id: 'commitments',
        title: '9. What we commit to',
        body: (
          <ul>
            <li>Nobody — including staff — can choose winners, change a result or edit odds.</li>
            <li>Staff cannot edit ledger entries or adjust balances; sensitive actions need a reason, a fresh authenticator check and are audited.</li>
            <li>Consents are never pre-ticked, and marketing is opt-in only.</li>
          </ul>
        ),
      },
      {
        id: 'suspension',
        title: '10. Suspension and closing your account',
        body: (
          <p>
            We can restrict or suspend an account for compliance reasons; your account then says what is paused and
            why. You can self-exclude or ask support to close your account; ledger and audit records are kept as the law
            requires.
          </p>
        ),
      },
      {
        id: 'changes',
        title: '11. Complaints and changes',
        body: (
          <p>
            Send a complaint through the <Link href="/contact" className={link}>contact form</Link> (DEMO: nobody reads
            that inbox). These terms are dated at the top of this page; a change would be announced on the status page and
            in your notifications before it applies.
          </p>
        ),
      },
    ],
    related: [
      { label: 'Privacy policy', href: '/legal/privacy' },
      { label: 'Fees', href: '/legal/fees' },
      { label: 'Responsible gaming', href: '/responsible-gaming' },
      { label: 'Provably Fair', href: '/provably-fair' },
    ],
  },
  privacy: {
    title: 'Privacy policy',
    description: 'Which personal data the GLOBAL POOL DEMO build processes, why, and your choices.',
    intro: <p>What we collect, why, and what you can ask us to do. {DEMO_NOTE}</p>,
    sections: [
      {
        id: 'who',
        title: '1. Who is responsible',
        body: (
          <p>
            This DEMO build has no operating company: the operator named in the footer is a labelled placeholder. Questions
            about your data: <Link href="/contact" className={link}>contact form</Link> (DEMO inbox).
          </p>
        ),
      },
      {
        id: 'collect',
        title: '2. What we collect',
        body: (
          <ul>
            <li>Sign-in identifiers from our sign-in provider: email address, linked wallets, social sign-in id.</li>
            <li>Profile: handle, country, date of birth and the consents you gave (with time).</li>
            <li>Security: devices, sign-in history, the country derived from your connection, two-step status.</li>
            <li>Identity checks: verification details and document hashes (not the images).</li>
            <li>Activity: deposits, withdrawals, entries and limits in an append-only ledger.</li>
            <li>Contact form: the details you type; only a keyed hash of your network address is kept, to rate-limit abuse.</li>
            <li>
              Referral clicks: when a signed-out visitor, or a member who is still setting up an account, opens an invite
              link in a browser that has confirmed 18+ (never for a signed-in member with a finished account, nor from a
              restricted-region or under-18 visitor), one record per network address, code and day holds a keyed hash of the
              network address (not the address itself), kept for fraud checks. It is salted with the day and the code, so two
              of your visits cannot be linked to each other.
            </li>
            <li>
              Referral sign-ups: if you create an account with a referral code, we keep that code, the share channel and
              two keyed hashes (of your network address, and of the address together with your browser) to catch
              self-referrals and duplicate accounts. These records are append-only and, in this DEMO build, no retention
              period is set.
            </li>
            <li>
              Public boards: only if you switch on “Show me on public boards” (off by default, never pre-ticked), your
              masked name or handle appears with your results on {PUBLIC_BOARDS_SURFACES}. {PUBLIC_BOARDS_OFF_NOTE}{' '}
              Switching it off applies on the next request.
            </li>
          </ul>
        ),
      },
      {
        id: 'why',
        title: '3. Why we use it',
        body: (
          <p>
            To run your account, keep it secure, meet age, location and anti-money-laundering rules, apply your
            responsible-gaming limits and show you your own history.
          </p>
        ),
      },
      {
        id: 'marketing',
        title: '4. Marketing',
        body: (
          <p>
            Marketing messages are sent only if you opted in; the box is never pre-ticked and you can opt out at any time in
            your notification settings.
          </p>
        ),
      },
      {
        id: 'cookies',
        title: '5. Cookies and local storage',
        body: (
          <p>
            Essential storage only; optional categories are off by default and this build loads no analytics or advertising
            code. See <Link href="/legal/cookies" className={link}>Cookies</Link>.
          </p>
        ),
      },
      {
        id: 'sharing',
        title: '6. Who sees it',
        body: (
          <ul>
            <li>Our sign-in provider (Privy) handles email codes and social / wallet sign-in when it is configured.</li>
            <li>Identity and AML checks use a mock provider in this build, so no document or detail leaves the platform.</li>
            <li>Blockchain data (addresses, transactions) is public by nature.</li>
            <li>Staff see personal details masked; revealing one is a logged action.</li>
            <li>
              The player who invited you, if you signed up with their referral code: your masked handle (a few
              characters), the day you joined, your verification level, your qualifying entries, the platform fees on them
              and the commission they earn. Never your name, e-mail, wallet address or balance.
            </li>
            <li>
              Everyone, only if you opted in to the public boards: the name you chose with your results. Amounts, times
              and proofs on those pages are public with or without a name.
            </li>
          </ul>
        ),
      },
      {
        id: 'keep',
        title: '7. How long we keep it',
        body: (
          <p>
            Records the law requires us to keep (the ledger, AML and audit records) are append-only and kept even after an
            account is closed. Promotion, VIP and referral ledgers are append-only as well: they cannot be deleted row by
            row, so a live service would keep them and take your identity off the account record instead. A retention
            schedule for other data is not defined in this DEMO build.
          </p>
        ),
      },
      {
        id: 'rights',
        title: '8. Your choices',
        body: (
          <ul>
            <li>See your data in your account and change notification preferences.</li>
            <li>Export your history from <Link href="/history" className={link}>History</Link> (CSV).</li>
            <li>
              Copy, correction or deletion. In this DEMO build nobody processes access or deletion requests. A live service
              would answer them within the time the law requires, by anonymising your account record; promotion, VIP and
              referral ledgers that must be kept stay without your identity. Records the law requires us to keep stay (see
              section 7).
            </li>
          </ul>
        ),
      },
      {
        id: 'security',
        title: '9. How we protect it',
        body: (
          <p>
            Two-step secrets are encrypted at rest, document images are never stored, personal details are masked to staff,
            sessions are revocable and sensitive staff actions are audited in a tamper-evident log.
          </p>
        ),
      },
      {
        id: 'changes',
        title: '10. Changes',
        body: <p>This policy is dated at the top of the page; a change would be announced in your notifications.</p>,
      },
    ],
    related: [
      { label: 'Cookies and local storage', href: '/legal/cookies' },
      { label: 'Terms of service', href: '/legal/terms' },
      { label: 'Support', href: '/support' },
    ],
  },
  aml: AML,
  'aml-kyc': AML,
  'restricted-countries': {
    title: 'Restricted countries',
    description: 'Where GLOBAL POOL is not available, and what happens to your account there.',
    intro: (
      <p>
        Games, deposits and new Global Pool entries are blocked from restricted countries. The list below is read live from
        the server’s own rules and checked on every request. {DEMO_NOTE}
      </p>
    ),
    sections: [],
    related: [
      { label: 'Terms of service', href: '/legal/terms' },
      { label: 'Responsible gaming', href: '/responsible-gaming' },
      { label: 'Support', href: '/support' },
    ],
  },
  licence: {
    title: 'Licence details',
    description: 'The licensing status of the GLOBAL POOL DEMO build.',
    intro: (
      <p>
        This DEMO build runs on testnets only and holds no gaming licence: real-money play is disabled on the server, and
        test USDT has no value. Before any real-money launch, Global Pool would be offered only where an applicable licence
        permits it.
      </p>
    ),
    sections: [
      {
        id: 'fairness',
        title: 'Fairness',
        body: (
          <p>
            Draws are designed around Chainlink VRF v2.5 and mirrored on Arbitrum Sepolia when the pool contract is deployed;
            anyone can re-derive the winners in the browser. No one at GLOBAL POOL can choose winners or edit results. The
            <Link href="/security" className={link}> Security Center</Link> shows the live contract and provider state.
          </p>
        ),
      },
    ],
    related: [
      { label: 'Provably Fair', href: '/provably-fair' },
      { label: 'Restricted countries', href: '/legal/restricted-countries' },
      { label: 'Responsible gaming', href: '/responsible-gaming' },
    ],
  },
  fees: {
    title: 'Fees',
    description: 'Every fee GLOBAL POOL charges, each on its own line.',
    intro: (
      <p>No hidden fees: every fee is shown as its own line before you confirm. {DEMO_NOTE}</p>
    ),
    sections: [
      {
        id: 'entries',
        title: 'Global Pool entries',
        body: (
          <ul>
            <li>Entry price: {usdt(ENTRY_PRICE)} — all of it goes into the round’s pool.</li>
            <li>
              Platform fee: {usdt(PLATFORM_FEE_PER_ENTRY)} per qualifying entry — kept separately, never added to the pool,
              and not refunded if a round is cancelled (stakes are).
            </li>
            <li>Network fee: {usdt(ENTRY_NETWORK_FEE)} — entries are paid from your platform balance.</li>
          </ul>
        ),
      },
      {
        id: 'wallet',
        title: 'Deposits and withdrawals',
        body: (
          <ul>
            <li>Deposits: no GLOBAL POOL fee. Your wallet charges the sender’s network fee.</li>
            <li>
              Withdrawals: GLOBAL POOL fee {usdt(PLATFORM_WITHDRAWAL_FEE)}. The network fee is taken from the amount and
              shown, with what arrives, before you confirm.
            </li>
          </ul>
        ),
      },
      {
        id: 'games',
        title: 'Games',
        body: <p>Games use DEMO credits only: fees 0.00, no cash value.</p>,
      },
    ],
    related: [
      { label: 'Terms of service', href: '/legal/terms' },
      { label: 'Global Pool', href: '/pool' },
    ],
  },
  cookies: {
    title: 'Cookies and local storage',
    description: 'What GLOBAL POOL stores in your browser, and your cookie choices.',
    intro: (
      <p>
        Only essential storage is on. Preferences, analytics and marketing are off unless you switch them on — and this
        build loads no analytics, advertising or marketing code at all, so for analytics and marketing your choice is recorded
        but changes nothing yet; Preferences only controls the sidebar layout.{' '}
        {DEMO_NOTE}
      </p>
    ),
    sections: [
      {
        id: 'essential',
        title: 'Essential storage (always on)',
        body: (
          <>
            <p>
              Needed to sign you in, keep you secure and honour your choices. Keys marked “this tab” disappear when the tab
              closes; the per-tab keys of one account are cleared when you sign out, so the next account never inherits them.
            </p>
            <StorageList items={storageOf('essential').filter((i) => !i.scope)} />
            <p>
              Only in development and staff builds (a normal player session never writes these):
            </p>
            <StorageList items={storageOf('essential').filter((i) => i.scope === 'dev-only' || i.scope === 'staff-only')} />
            <p>
              Only when Privy sign-in is enabled (not in the DEMO build, which uses a mock sign-in and loads no Privy code). Privy’s
              own sign-in code writes these, not ours; they are strictly necessary for that sign-in, apart from the analytics id
              (<code className="font-mono text-mono-s">privy:caid</code>), which is Privy’s and is described as such:
            </p>
            <StorageList items={storageOf('essential').filter((i) => i.scope === 'privy-only')} />
          </>
        ),
      },
      {
        id: 'optional',
        title: 'Optional categories (off by default)',
        body: (
          <>
            <ul>
              <li>
                <strong>Preferences</strong> — remembers a display choice you make. In this build that is one thing: the
                sidebar layout (below). Nothing is written until you switch Preferences on.
              </li>
              <li><strong>Analytics</strong> — no analytics code is loaded, whatever you choose.</li>
              <li><strong>Marketing</strong> — no advertising or marketing code is loaded, whatever you choose.</li>
            </ul>
            <StorageList items={storageOf('preferences')} />
          </>
        ),
      },
      {
        id: 'change',
        title: 'Change your choice',
        body: (
          <div className="flex flex-col items-start gap-3">
            <p>You can change it at any time; clearing site data also resets it and you will be asked again.</p>
            <CookieSettingsButton>Open cookie preferences</CookieSettingsButton>
          </div>
        ),
      },
    ],
    related: [
      { label: 'Privacy policy', href: '/legal/privacy' },
      { label: 'Terms of service', href: '/legal/terms' },
    ],
  },
};

export function legalDoc(key: LegalDocKey): LegalDoc {
  return DOCS[key];
}
