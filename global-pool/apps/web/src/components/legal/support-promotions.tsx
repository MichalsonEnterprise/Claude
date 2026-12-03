import { MIN_WITHDRAWAL } from '@gp/shared/limits';
import { formatAmount, formatUSDT } from '@gp/shared/money';
import {
  CASHBACK,
  DAILY_REWARD,
  MISSIONS,
  PROMO_PLACEHOLDER_NOTE,
  PROMO_TERMS_VERSION,
  RAKEBACK,
  TOURNAMENT,
  WELCOME_OFFER,
  tournamentPrizeTotal,
  welcomeConsent,
  welcomeWageringRequired,
} from '@gp/shared/promotions';
import { REFERRAL_PROGRAM } from '@gp/shared/referrals';
import Link from 'next/link';

import { BREAK_CLOCK_NOTE } from '@/components/promotions/break-copy';
import {
  AFFILIATE_TERMS_HREF,
  PROMO_TERMS_SECTIONS,
  VIP_TERMS_HREF,
} from '@/components/promotions/terms-anchors';
import { Card } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';

import { InfoPage, type InfoSection } from './info-page';

const linkCls = 'text-text-brand hover:underline';

/** Independent help organisations (real resources, same list as the footer). */
const HELP_ORGS = [
  { label: 'GamCare', href: 'https://www.gamcare.org.uk' },
  { label: 'Gamblers Anonymous', href: 'https://www.gamblersanonymous.org' },
  { label: 'BeGambleAware', href: 'https://www.begambleaware.org' },
];

const SUPPORT_SECTIONS: InfoSection[] = [
  {
    id: 'deposits',
    title: 'A deposit is late or failed',
    body: (
      <>
        <p>
          Deposits are credited automatically once they reach the confirmations shown on the
          deposit. Track every deposit and its reference (DP-…) in{' '}
          <Link href="/wallet/history?type=deposit" className={linkCls}>
            Wallet → History
          </Link>
          . Tokens sent on another network or to an old address are not credited automatically.
        </p>
      </>
    ),
  },
  {
    id: 'withdrawals',
    title: 'A withdrawal is pending',
    body: (
      <p>
        The{' '}
        <Link href="/wallet/history?type=withdrawal" className={linkCls}>
          withdrawal tracker
        </Link>{' '}
        shows each step (security checks, review, broadcast) and lets you cancel until the
        transaction is broadcast. Minimum withdrawal {formatUSDT(MIN_WITHDRAWAL)}; identity
        verification is needed first.
      </p>
    ),
  },
  {
    id: 'security',
    title: 'Account and security',
    body: (
      <p>
        If you think someone else used your account, end other sessions in{' '}
        <Link href="/account/sessions" className={linkCls}>
          Sessions
        </Link>
        , check{' '}
        <Link href="/account/devices" className={linkCls}>
          Devices
        </Link>{' '}
        and reset two-step sign-in in{' '}
        <Link href="/account/2fa" className={linkCls}>
          2FA settings
        </Link>
        . GLOBAL POOL never asks for your codes or wallet keys.
      </p>
    ),
  },
  {
    id: 'rg',
    title: 'Responsible gaming',
    body: (
      <>
        <p>
          Set limits, take a break or self-exclude in{' '}
          <Link href="/responsible-gaming" className={linkCls}>
            Responsible gaming
          </Link>{' '}
          — it works at once, without contacting anyone. Free, independent help:
        </p>
        <ul>
          {HELP_ORGS.map((o) => (
            <li key={o.href}>
              <a href={o.href} target="_blank" rel="noreferrer" className={linkCls}>
                {o.label}
              </a>
            </li>
          ))}
        </ul>
      </>
    ),
  },
  {
    id: 'contact',
    title: 'Contact',
    body: (
      <p>
        Use the{' '}
        <Link href="/contact" className={linkCls}>
          contact form
        </Link>{' '}
        with the reference shown on the screen (DP-…, WD-…, EP-…). DEMO build: the form stores your message, but nobody
        reads that inbox and there is no live chat or ticket desk, so messages are not answered. Lost access to your
        account?{' '}
        <Link href="/account-recovery" className={linkCls}>
          Account recovery
        </Link>
        .
      </p>
    ),
  },
];

export function SupportPage() {
  return (
    <InfoPage
      crumb={{ label: 'Support' }}
      title="Support"
      intro={
        <p>
          Most questions are answered by your own account pages — every deposit, withdrawal and
          entry has a reference and a status you can check at any time.
        </p>
      }
      sections={SUPPORT_SECTIONS}
      related={[
        { label: 'Fees', href: '/legal/fees' },
        { label: 'Terms of service', href: '/legal/terms' },
        { label: 'Restricted countries', href: '/legal/restricted-countries' },
      ]}
    />
  );
}

const A = PROMO_TERMS_SECTIONS;
const fmtAmt = (v: string) => formatAmount(v);
const unitList = 'flex flex-col gap-1';

/** The streak, the missions, the prize tiers … are typed in `@gp/shared/promotions`: this page only prints them. */
function promotionSections(): InfoSection[] {
  const wagering = welcomeWageringRequired();
  const c = WELCOME_OFFER.contributionPercent;
  const lastDay = DAILY_REWARD.streak.length;
  return [
    {
      id: A.general,
      title: 'What applies to every promotion',
      body: (
        <>
          <ul className={unitList}>
            <li>
              <strong>DEMO credits · no cash value.</strong> Every reward below is paid in DEMO
              credits, a play balance that is never bought, withdrawn or converted into any other
              currency. It never touches wallet balances, the Global Pool or the fee accounts.
            </li>
            <li>
              Rates, amounts and rules are fixed, published and the same for every player. There is
              no per-player rate, no hidden term and no administrator override, and a promotion
              never changes odds or outcomes.
            </li>
            <li>
              Every promotion is optional. The welcome offer is opt-in with a box that is never
              pre-ticked; every claim is your own action.
            </li>
            <li>
              Claims need an onboarded 18+ account in a permitted region that is not on a break,
              self-excluded, suspended or on a gaming hold. Your own limits apply to every bet,
              bonus play included.
            </li>
            <li>All times are UTC (the server&rsquo;s clock). {BREAK_CLOCK_NOTE}</li>
            <li>
              Terms version <strong>{PROMO_TERMS_VERSION}</strong>. A welcome bonus keeps the
              version and wording you accepted when you opted in.
            </li>
            <li>{PROMO_PLACEHOLDER_NOTE}</li>
          </ul>
        </>
      ),
    },
    {
      id: A.daily,
      title: 'Daily reward',
      body: (
        <ul className={unitList}>
          <li>
            One claim per UTC day. The streak pays{' '}
            {DAILY_REWARD.streak.map((a, i) => `day ${i + 1}: ${a}`).join(' · ')} DEMO credits (
            {DAILY_REWARD.cycleTotal} per cycle); day {lastDay + 1} starts a new cycle at day 1.
          </li>
          <li>The day resets at {DAILY_REWARD.resetTimeUtc} UTC, shown with a countdown from the server clock.</li>
          <li>
            A missed UTC day restarts the streak at day 1 — also while you are on a break or
            self-excluded, because the UTC day does not pause.
          </li>
          <li>No wagering, no expiry, no deposit or purchase.</li>
        </ul>
      ),
    },
    {
      id: A.missions,
      title: 'Weekly missions',
      body: (
        <ul className={unitList}>
          {MISSIONS.map((m) => (
            <li key={m.key}>
              {m.title}: {fmtAmt(m.reward)} DEMO credits.
            </li>
          ))}
          <li>
            A mission week runs Monday 00:00 – Sunday 23:59:59 UTC. Progress is computed from your
            settled bets only and is never stored by hand; each mission pays once per week. No
            wagering, no expiry.
          </li>
        </ul>
      ),
    },
    {
      id: A.rakeback,
      title: 'Rakeback',
      body: (
        <ul className={unitList}>
          <li>
            {RAKEBACK.sharePercent}% of the published house edge of each game, calculated on your
            own settled DEMO wagers since your last claim. It accrues on every settled bet and is
            credited to your play balance when you claim — claim any time.
          </li>
          <li>
            Rounded down to 0.01. No wagering, no expiry. Global Pool entries are not DEMO bets and
            earn no rakeback. Nothing accrues during a break or self-exclusion.
          </li>
        </ul>
      ),
    },
    {
      id: A.cashback,
      title: 'Weekly cashback',
      body: (
        <ul className={unitList}>
          <li>
            {CASHBACK.percent}% of your net DEMO losses of a UTC week (Monday–Sunday), calculated
            on settled bets. Nothing is returned for a winning week.
          </li>
          <li>
            Claimable from Monday {String(CASHBACK.claimableHourUtc).padStart(2, '0')}:00 UTC after
            the week ended. It never expires: every unclaimed week with a loss stays claimable until
            you claim it.
          </li>
          <li>
            Cashback softens a loss; it never makes one profitable — the rest of the loss stays
            lost.
          </li>
        </ul>
      ),
    },
    {
      id: A.tournament,
      title: `Weekly tournament · ${TOURNAMENT.title}`,
      body: (
        <ul className={unitList}>
          <li>
            Every week, Monday 00:00 – Sunday 23:59:59 UTC. {TOURNAMENT.pointsPerCredit} point per
            1.00 DEMO credit wagered on {TOURNAMENT.gameName} (settled rounds only, rounded down).
            Final standings lock {TOURNAMENT.settlementDelayMinutes} minute after the end.
          </li>
          <li>
            Prize pool {fmtAmt(TOURNAMENT.prizePool)} DEMO credits (total of the tiers:{' '}
            {fmtAmt(tournamentPrizeTotal())}), top {TOURNAMENT.topPaid} paid:{' '}
            {TOURNAMENT.prizeTiers
              .map(
                (t) =>
                  `${t.from === t.to ? `#${t.from}` : `#${t.from}–${t.to}`} ${fmtAmt(t.prize)}${t.from === t.to ? '' : ' each'}`,
              )
              .join(' · ')}
            . Prizes are credited to your play balance once the final standings are locked, with
            no wagering; a prize held for a break, exclusion, hold or restricted region is claimed afterwards.
          </li>
          <li>
            <strong>Ties</strong> are decided in this order:
            <span className="mt-1 flex flex-col gap-0.5" data-testid="tie-break">
              {TOURNAMENT.tieBreak.map((t, i) => (
                <span key={t}>
                  {i + 1}. {t}
                </span>
              ))}
            </span>
            {TOURNAMENT.tiedPrizesSplit
              ? ' Tied prizes are shared.'
              : ' Tied prizes are not split: each rank is paid by its own place in this order.'}
          </li>
          <li>
            A prize you could not receive when it was awarded (a break, self-exclusion, suspension,
            gaming hold or restricted region) is held and credited when you claim it afterwards.
          </li>
          <li>
            Players are named on the board only if they opted in to public boards (Account →
            Notifications); everyone else is “Hidden player”. Rank, points and prize always show.
            In this DEMO build some ranks can be held by fictional DEMO players; they carry a DEMO
            tag.
          </li>
        </ul>
      ),
    },
    {
      id: A.welcome,
      title: 'Welcome offer',
      body: (
        <>
          <ul className={unitList}>
            <li>
              Opt-in only, never pre-ticked, and no deposit: {fmtAmt(WELCOME_OFFER.bonus)} DEMO
              credits as a <strong>locked bonus balance</strong> shown apart from your play balance.
              One welcome offer per player.
            </li>
            <li>
              <strong>
                {WELCOME_OFFER.wageringMultiple}× wagering = {fmtAmt(wagering)} DEMO credits
              </strong>{' '}
              of settled bets placed while the bonus is active. Contribution: Originals{' '}
              {c.originals}% · table games (Pool Roulette, Twenty-One) {c.table}% · Global Pool
              entries {c.globalPool}% (they are not DEMO bets).
            </li>
            <li>
              {WELCOME_OFFER.durationDays} days to complete (until 23:59:59 UTC of that day).
              Maximum <strong>opening</strong> bet {fmtAmt(WELCOME_OFFER.maxBet)} while the bonus is
              active — a larger opening bet is refused before it is placed. {WELCOME_OFFER.maxBetRule}
            </li>
            <li>
              Completing the wagering releases the bonus (only the bonus) to your play balance.
              Forfeiting at any time, or letting it expire, removes only the bonus — your play
              balance is never reduced.
            </li>
            <li>
              A break or self-exclusion does not pause the {WELCOME_OFFER.durationDays}-day limit: a
              bonus that is not finished by its expiry time still expires. A bonus whose wagering
              was already complete is released after the break.
            </li>
          </ul>
          <p>The text you tick when you opt in, word for word:</p>
          <blockquote className="rounded-md border border-border-subtle bg-surface-raised p-3 text-body-s text-text-primary">
            {welcomeConsent()}
          </blockquote>
        </>
      ),
    },
    {
      id: A.vip,
      title: 'VIP Club',
      body: (
        <p>
          Levels, tiers, status points and the weekly, monthly and level-up rewards (DEMO credits,
          the same table for everyone) have their own published terms on the{' '}
          <Link href={VIP_TERMS_HREF} className={linkCls}>
            VIP Club page
          </Link>
          .
        </p>
      ),
    },
    {
      id: A.affiliates,
      title: 'Affiliate programme',
      body: (
        <p>
          A published {REFERRAL_PROGRAM.ratePercent}% of the platform fee of the qualifying Global
          Pool entries of players you invite, credited as DEMO credits (no cash value; payout
          execution is disabled in this DEMO build). The full partner terms are on the{' '}
          <Link href={AFFILIATE_TERMS_HREF} className={linkCls}>
            affiliates page
          </Link>
          .
        </p>
      ),
    },
    {
      id: A.responsible,
      title: 'Responsible gaming',
      body: (
        <p>
          You can set limits, take a break or self-exclude at any time in{' '}
          <Link href="/responsible-gaming" className={linkCls}>
            Responsible gaming
          </Link>
          ; it works at once and a promotion can never be used to return to play early. 18+ only.
          You can lose the DEMO credits you bet.
        </p>
      ),
    },
  ];
}

export function PromotionsPage() {
  return (
    <InfoPage
      crumb={{ label: 'Promotion terms' }}
      title="Promotion terms"
      updated={PROMO_TERMS_VERSION.slice(0, 10)}
      contents
      intro={
        <p>
          The full terms of every active promotion, in one place. Each “Terms apply” link in the
          lobby, the rewards pages and the sign-up form opens the section of its own promotion.
        </p>
      }
      sections={promotionSections()}
      related={[
        { label: 'Promotions', href: '/promotions' },
        { label: 'Welcome offer', href: '/promotions/welcome' },
        { label: 'VIP Club', href: '/vip' },
        { label: 'Responsible gaming', href: '/responsible-gaming' },
      ]}
    >
      <Card variant="gold" padding="l" className="gap-2" data-testid="promo-terms-headline">
        <p className="flex flex-wrap items-center gap-2 text-overline uppercase text-text-gold">
          Terms version {PROMO_TERMS_VERSION} <DemoBadge size="s" />
        </p>
        <h2 className="text-h4">
          DEMO credits · no cash value · never bought, withdrawn or converted
        </h2>
        <p className="text-body-s text-text-secondary">
          Promotions here pay play credits for a demonstration build on test funds. They have no
          value outside the game, they cannot be exchanged for anything, and they never change
          odds or outcomes.
        </p>
      </Card>
    </InfoPage>
  );
}
