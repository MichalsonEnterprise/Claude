/**
 * FAQ content (PUB-14). Every answer is checked against the code and docs of THIS build: docs/GAMES.md (house edges,
 * DEMO credits), the fee / limit constants in @gp/shared (no hand-typed numbers where a constant exists), the account
 * rules (24 h address cool-down, step-up 2FA) and the responsible-gaming tools. Answers that talk about withdrawing
 * for the visitor's own account carry a `withdrawals` variant composed from the account gate (open / held / unknown).
 */
import { DAILY_WITHDRAWAL_LIMIT } from '@gp/shared/limits';
import { formatUSDT } from '@gp/shared/money';

import type { WithdrawalsState } from '@/components/compliance/withdrawals-state';

import { FACTS, usdt } from './facts';

export interface FaqCategory {
  id: string;
  label: string;
}

export const FAQ_CATEGORIES: readonly FaqCategory[] = [
  { id: 'fees', label: 'Fees' },
  { id: 'money', label: 'Deposits & withdrawals' },
  { id: 'pool', label: 'Global Pool' },
  { id: 'games', label: 'Games & DEMO credits' },
  { id: 'fairness', label: 'Fairness' },
  { id: 'security', label: 'KYC & security' },
  { id: 'region', label: 'Restrictions & responsible gaming' },
];

export interface FaqLink {
  label: string;
  href: string;
}

export interface FaqItem {
  id: string;
  category: FaqCategory['id'];
  q: string;
  /** Plain text (searched and highlighted). */
  a: string;
  /** Account-specific variants for answers that promise withdrawals; they replace `a`. */
  withdrawals?: Record<WithdrawalsState, string>;
  example?: string;
  links?: readonly FaqLink[];
}

const limits = DAILY_WITHDRAWAL_LIMIT;

export const FAQ_ITEMS: readonly FaqItem[] = [
  // ── Fees ───────────────────────────────────────────────────────────────────────────────────────
  {
    id: 'platform-fee',
    category: 'fees',
    q: `What is the ${usdt(FACTS.platformFee)} platform fee?`,
    a:
      `One Global Pool entry costs ${usdt(FACTS.entryPrice)} plus a platform fee of ${usdt(FACTS.platformFee)} per qualifying entry. ` +
      'The fee is always its own line before you confirm and goes to the platform’s fee account — it is never added to the pool. ' +
      `Entries are paid from your platform balance, so the network fee is ${usdt(FACTS.entryNetworkFee)}. ` +
      `If a round is cancelled, the ${usdt(FACTS.entryPrice)} stake of each entry is refunded to your Owed balance; platform fees are not refunded.`,
    example: `Example: 35 entries → ${usdt('350.00')} to the pool + ${usdt('1.75')} platform fee = ${usdt('351.75')} in total.`,
    links: [
      { label: 'Fee schedule', href: '/legal/fees' },
      { label: 'How it works', href: '/how-it-works' },
    ],
  },
  {
    id: 'withdrawal-fee',
    category: 'fees',
    q: 'Do I pay a fee to withdraw?',
    a:
      `GLOBAL POOL’s own withdrawal fee is ${usdt(FACTS.withdrawalPlatformFee)}. The network fee of the chain is shown, with the amount that arrives, before you confirm.`,
    links: [{ label: 'Fee schedule', href: '/legal/fees' }],
  },
  {
    id: 'game-fees',
    category: 'fees',
    q: 'Are there fees on game bets?',
    a:
      'No. Games are played with DEMO credits and every bet panel shows Fees 0.00. Each game publishes its fixed house edge instead — for example Orbit Rush 1.00 % and Pool Roulette 2.70 %.',
    links: [{ label: 'Games', href: '/games' }],
  },

  // ── Deposits & withdrawals ────────────────────────────────────────────────────────────────────
  {
    id: 'test-money',
    category: 'money',
    q: 'Is the USDT in this build real money?',
    a:
      `No. This is a DEMO / testnet build: balances are test USDT on ${FACTS.network} and have no cash value, real-money play is switched off on the server, and games use DEMO credits that cannot be bought, withdrawn or converted.`,
    links: [{ label: 'Security Center', href: '/security' }],
  },
  {
    id: 'networks',
    category: 'money',
    q: 'Which networks can I deposit on?',
    a:
      `Only ${FACTS.network} (a testnet), with test USDT. BNB Chain, Polygon, Ethereum and Solana are planned and switched off. ` +
      `The minimum deposit is ${usdt(FACTS.minDeposit)} and a deposit is credited after ${FACTS.confirmations} confirmations. ` +
      'Send only test USDT on the network shown next to your deposit address — other tokens and other networks are not credited automatically.',
    links: [{ label: 'Supported networks', href: '/networks' }],
  },
  {
    id: 'withdrawal-time',
    category: 'money',
    q: 'How long does a withdrawal take?',
    a:
      'A request goes through security checks first: your authenticator code, your verification-level limit and AML screening. ' +
      'A flagged request is reviewed by two staff members before it is sent. The withdrawal tracker shows every step and the reason for any wait, and you can cancel until the transaction is broadcast.',
    links: [{ label: 'Support', href: '/support' }],
  },
  {
    id: 'address-cooldown',
    category: 'money',
    q: `Why is there a ${FACTS.addressCooldownHours}-hour wait on new withdrawal addresses?`,
    a:
      `It protects you if someone gets into your account: a newly whitelisted address can receive withdrawals ${FACTS.addressCooldownHours} hours after you add it.`,
  },
  {
    id: 'withdrawal-limits',
    category: 'money',
    q: 'What are the minimum withdrawal and the daily limit?',
    a:
      `The minimum withdrawal is ${usdt(FACTS.minWithdrawal)}. The daily limit depends on your verification level: not verified ${formatUSDT(limits.none)}, ` +
      `Level 1 ${formatUSDT(limits.level_1)}, Level 2 ${formatUSDT(limits.level_2)}, Level 3 ${formatUSDT(limits.level_3)} a day.`,
    links: [{ label: 'AML / KYC policy', href: '/legal/aml-kyc' }],
  },

  // ── Global Pool ───────────────────────────────────────────────────────────────────────────────
  {
    id: 'winner-selection',
    category: 'pool',
    q: 'How is the winner chosen?',
    a:
      'When a round closes, the winners are derived from a verifiable random number: the design uses Chainlink VRF v2.5 on Arbitrum, and anyone can recompute the winners from the stored inputs on the round’s verification page. ' +
      'Nobody — including GLOBAL POOL staff — can choose or change a winner. In this DEMO environment the number may come from a DEV mock provider; the status page and the Security Center show which provider is active right now.',
    links: [
      { label: 'Provably Fair', href: '/provably-fair' },
      { label: 'Status', href: '/status' },
    ],
  },
  {
    id: 'threshold',
    category: 'pool',
    q: 'What if a round misses its threshold?',
    a:
      `A round draws only with at least ${FACTS.minParticipants} participants and a ${usdt(FACTS.minPool)} pool. If it closes below either, it is cancelled and the ${usdt(FACTS.entryPrice)} stake of every entry goes back to your Owed balance. Platform fees are not refunded.`,
  },
  {
    id: 'prizes',
    category: 'pool',
    q: 'How many prizes are paid and how are they split?',
    a:
      `${FACTS.prizes} prizes per round: 1st prize 50 %, 2nd 20 %, 3rd 10 % and ten runner-up prizes of 2 % each, taken from the pool (the entry amounts only — never the platform fees).`,
    links: [{ label: 'How it works', href: '/how-it-works#prizes' }],
  },
  {
    id: 'lose-stake',
    category: 'pool',
    q: 'Can I lose my stake?',
    a:
      `Yes. Most entries win nothing. Only enter with money you can afford to lose; an entry cannot be cancelled once it is confirmed, and you can buy up to ${FACTS.maxEntries.toLocaleString('en-US')} entries per purchase.`,
    links: [{ label: 'Responsible gaming', href: '/responsible-gaming' }],
  },
  {
    id: 'odds',
    category: 'pool',
    q: 'Does VIP status or the size of my deposit change my odds?',
    a:
      'No. Every entry has the same chance in a round, so more entries mean proportionally more chances. VIP level, deposit size and account age never change anyone’s odds — there is no per-user odds setting anywhere.',
  },

  // ── Games & DEMO credits ──────────────────────────────────────────────────────────────────────
  {
    id: 'demo-credits',
    category: 'games',
    q: 'What are DEMO credits?',
    a:
      `A play balance with no cash value that every game uses. You start with ${FACTS.demoCreditsStart}; DEMO credits are never bought, never withdrawn, never converted to or from USDT and never touch your wallet, the pool or the fee accounts. ` +
      'You can reset them to the starting balance at most once an hour, and not while a round is open.',
    links: [{ label: 'Games', href: '/games' }],
  },
  {
    id: 'house-edge',
    category: 'games',
    q: 'What is the house edge of each game?',
    a:
      'Each game publishes one fixed edge that is identical for every player: Pool Dice 1.00 %, Double Side 2.00 %, Pool Roulette 2.70 %, Orbit Rush 1.00 %, Twenty-One about 0.50 % with basic strategy. Details and rules are on each game page.',
    links: [{ label: 'All games', href: '/games' }],
  },

  // ── Fairness ──────────────────────────────────────────────────────────────────────────────────
  {
    id: 'verify-game',
    category: 'fairness',
    q: 'How do I verify a game result?',
    a:
      'Every Originals bet uses a server seed that was committed before you played (you see its SHA-256 hash), your client seed and a nonce. After you rotate your seeds the server seed is revealed, and Provably Fair recomputes the result in your browser — the result and the commitment must match.',
    links: [{ label: 'Provably Fair', href: '/provably-fair' }],
  },
  {
    id: 'no-edits',
    category: 'fairness',
    q: 'Can staff change a result or pick a winner?',
    a:
      'No. There is no function to choose or edit results, winners or odds, to edit ledger entries or to adjust a balance. Sensitive staff actions need a role, a written reason and a fresh authenticator check (plus a second approver where flagged) and are written to a tamper-evident audit log.',
    links: [{ label: 'Security Center', href: '/security' }],
  },

  // ── KYC & security ────────────────────────────────────────────────────────────────────────────
  {
    id: 'why-kyc',
    category: 'security',
    q: 'Why do I need to verify my identity?',
    a:
      'Operators must confirm age and identity and screen for money laundering. Your verification level sets your daily withdrawal limit. ' +
      'Document photos are hashed in your browser; this build stores the hash and metadata (type, size, time), not the image.',
    links: [{ label: 'AML / KYC policy', href: '/legal/aml-kyc' }],
  },
  {
    id: 'seed-phrase',
    category: 'security',
    q: 'Will you ever ask for my seed phrase?',
    a:
      'Never. We never ask for a seed phrase, private keys or an authenticator code, in any message. Players have no passwords, and once email is switched on every email from us will show the anti-phishing code you chose (this DEMO build sends none yet). Anything else is a scam.',
    links: [
      { label: 'Security Center', href: '/security' },
      { label: 'Official channels', href: '/official-channels' },
    ],
  },
  {
    id: 'sign-in',
    category: 'security',
    q: 'How do I sign in, and what if I lose access?',
    a:
      'You sign in with a one-time code sent to your email, a social sign-in or a wallet signature — there are no passwords. If you lose your email, your wallet or your authenticator device, follow the recovery guide.',
    links: [{ label: 'Account recovery', href: '/account-recovery' }],
  },
  {
    id: 'step-up',
    category: 'security',
    q: 'When am I asked for an authenticator code again?',
    a:
      `Withdrawals, whitelist changes and security settings ask for a fresh authenticator code. After ${FACTS.stepUpAttempts} wrong codes the check is locked for ${FACTS.stepUpLockMinutes} minutes.`,
    links: [{ label: 'Two-step sign-in', href: '/account/2fa' }],
  },

  // ── Restrictions & responsible gaming ─────────────────────────────────────────────────────────
  {
    id: 'play-from-country',
    category: 'region',
    q: 'Can I play from my country?',
    a:
      'Only where GLOBAL POOL is permitted. The server checks your location on every game, entry and deposit request and blocks restricted countries — the list is published and read from the server’s own rules.',
    links: [{ label: 'Restricted countries', href: '/legal/restricted-countries' }],
  },
  {
    id: 'withdraw-restricted',
    category: 'region',
    q: 'Can I withdraw if my country is restricted?',
    a:
      'A restricted country blocks games, Global Pool entries and deposits. You can still sign in and see your history.',
    withdrawals: {
      open:
        'A restricted country blocks games, Global Pool entries and deposits. You can still sign in, see your history and request a withdrawal of your Available balance.',
      held:
        'A restricted country blocks games, Global Pool entries and deposits. Withdrawals on your own account are currently on hold for a separate reason — contact support to understand the hold.',
      unknown:
        'A restricted country blocks games, Global Pool entries and deposits. Sign in to see what applies to withdrawals on your own account.',
    },
    links: [{ label: 'Restricted countries', href: '/legal/restricted-countries' }],
  },
  {
    id: 'rg-tools',
    category: 'region',
    q: 'What limits and breaks can I set?',
    a:
      `You can set deposit, participation, loss and time limits. Lowering a limit applies at once; raising one waits ${FACTS.rgIncreaseCooldownHours} hours. ` +
      'A break lasts 24 hours, 7 days or 30 days; self-exclusion lasts 6 months, 1 year, 5 years or permanently. A break cannot be shortened and a self-exclusion cannot be reversed early.',
    links: [{ label: 'Responsible gaming', href: '/responsible-gaming' }],
  },
  {
    id: 'rg-help',
    category: 'region',
    q: 'Where can I get help with gambling?',
    a:
      'Free, confidential help is available from independent organisations such as GamCare, Gamblers Anonymous and BeGambleAware. They are not run by GLOBAL POOL. Our own tools (limits, reality checks, breaks, self-exclusion) are on the Responsible gaming page.',
    links: [{ label: 'Responsible gaming', href: '/responsible-gaming' }],
  },
];

/** The answer to show for the visitor's withdrawals state (account-aware answers swap their text). */
export function answerFor(item: FaqItem, withdrawals: WithdrawalsState): string {
  return item.withdrawals ? item.withdrawals[withdrawals] : item.a;
}
