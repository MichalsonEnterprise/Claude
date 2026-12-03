'use client';

import { formatUSDT, money } from '@gp/shared/money';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  BadgeCheck,
  CircleCheck,
  KeyRound,
  Lock,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import * as React from 'react';

import {
  withdrawalsStateOf,
  type WithdrawalsState,
} from '@/components/compliance/withdrawals-state';
import { ROUTES } from '@/components/shell/nav-config';
import { ShellOverride } from '@/components/shell/shell-overrides';
import { Alert } from '@/components/ui/alert';
import { VipBadge, type VipTierName } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import {
  useAccountStatus,
  useBalances,
  useCurrentRound,
  useDeposits,
  useGames,
  useLifetime,
  useMe,
  useMyEntries,
  useNotifications,
  useRg,
  useTwoFactor,
  type AccountStatusView,
  type MeView,
} from '@/lib/api/account';
import { failedQueries } from '@/lib/api/errors';
import { statePreviewEnabled } from '@/lib/home-preview';

import { DashboardPage } from '../page-shell';
import { ToneChip } from '../primitives';
import { ActivePoolSection } from './pool';
import { BalancesSection } from './balances';
import {
  GamesPreview,
  LicenceLine,
  NotificationsPreview,
  RecentActivity,
  RgModule,
  SetupChecklist,
  VipStrip,
  WelcomeOfferCard,
} from './sections';

/** Dev-only preview of the restricted state (`/dashboard?state=restricted`); real gating comes from the API. */
function usePreviewRestricted(): boolean {
  const sp = useSearchParams();
  return statePreviewEnabled && (sp.get('state') ?? '').split(',').includes('restricted');
}

function greeting(now: Date): string {
  const h = now.getHours();
  return h < 5
    ? 'Good evening'
    : h < 12
      ? 'Good morning'
      : h < 18
        ? 'Good afternoon'
        : 'Good evening';
}

function firstName(me: MeView | undefined): string {
  const n = me?.displayName?.trim() || me?.handle || '';
  return n.split(/\s+/)[0]?.replace(/\.$/, '') ?? '';
}

export function restrictionCopy(status: AccountStatusView | undefined, preview: boolean) {
  if (preview) return { restricted: true, country: 'United States' };
  if (!status) return { restricted: false, country: null };
  const region = !status.region.permitted;
  return {
    restricted: region || status.paused.gaming,
    country: status.region.current?.name ?? status.region.declared?.name ?? null,
    region,
  };
}

/**
 * Body of the restricted banner, composed from the account's holds: "withdraw your funds" is only promised while no AML
 * withdrawals hold (`paused.withdrawals`) applies — with one it names the hold instead (P5-COPY-a).
 */
export function restrictedBannerBody(country: string | null, withdrawalsHeld: boolean): string {
  const paused = `Games, deposits and new Global Pool entries are paused${country ? ' in your region' : ''}.`;
  return withdrawalsHeld
    ? `${paused} You can still view your account, change your limits and contact support. Withdrawals are on hold — support can explain what’s needed. Entries you already hold stay in their round.`
    : `${paused} You can still view your account, withdraw your funds, change your limits and contact support. Entries you already hold stay in their round.`;
}

/** USR-01 Dashboard overview: Active, New user (checklist) and Restricted states from live API data. */
export function DashboardOverview() {
  const me = useMe();
  const status = useAccountStatus();
  const balances = useBalances();
  const lifetime = useLifetime();
  const round = useCurrentRound();
  const mine = useMyEntries(round.data?.id);
  const notes = useNotifications({ page: 1, pageSize: 3 });
  const rg = useRg();
  const games = useGames();
  const tfa = useTwoFactor();
  const deposits = useDeposits();
  const previewRestricted = usePreviewRestricted();
  const [now, setNow] = React.useState<Date | null>(null);
  React.useEffect(() => setNow(new Date()), []);

  const demo = me.data?.isDemo ?? false;
  const partial = failedQueries(status, lifetime, round, mine, games, notes, rg, tfa, deposits);
  const gate = restrictionCopy(status.data, previewRestricted);
  const restricted = gate.restricted;
  const depositsPaused = previewRestricted || (status.data?.paused.deposits ?? false);
  const withdrawalsHeld = !previewRestricted && (status.data?.paused.withdrawals ?? false);
  // P6-BAL: the balances card says "withdrawable now" only for a status that was read and holds nothing. The dev
  // restricted preview has no account behind it (= open, like its banner).
  const withdrawals: WithdrawalsState = previewRestricted
    ? 'open'
    : withdrawalsStateOf(status.data);
  const hasDeposit = (deposits.data?.total ?? 0) > 0 || money(lifetime.data?.deposits ?? '0').gt(0);
  const isNew =
    Boolean(balances.data && lifetime.data && deposits.data) &&
    !hasDeposit &&
    money(balances.data?.total ?? '0').isZero() &&
    (lifetime.data?.entries ?? 0) === 0;
  const kycLevel = me.data?.kyc.level ?? 'none';
  const canEnter =
    !restricted &&
    money(balances.data?.available ?? '0').gte(money('10.05')) &&
    kycLevel !== 'none';
  const blockedReason = restricted
    ? undefined
    : kycLevel === 'none'
      ? 'Unlocks after identity verification (KYC Level 1) and your first deposit.'
      : money(balances.data?.available ?? '0').lt(money('10.05'))
        ? 'Deposit first — one entry needs 10.05 USDT in Available.'
        : undefined;

  const name = firstName(me.data);
  const title = !me.data
    ? 'Dashboard'
    : isNew
      ? `Welcome to GLOBAL POOL${name ? `, ${name}` : ''}`
      : `${now ? greeting(now) : 'Hello'}${name ? `, ${name}` : ''}`;

  const chips = me.data ? (
    <>
      <VipBadge tier={me.data.vip.tier as VipTierName} />
      <ToneChip tone={kycLevel === 'none' ? 'neutral' : 'success'} icon={BadgeCheck}>
        KYC{' '}
        {kycLevel === 'none'
          ? 'L0 · Not started'
          : `L${kycLevel.slice(-1)} · ${me.data.kyc.status === 'verified' ? 'Approved' : me.data.kyc.status.replace(/_/g, ' ')}`}
      </ToneChip>
      <ToneChip
        tone={tfa.data?.enabled ? 'success' : 'warning'}
        icon={tfa.data?.enabled ? CircleCheck : KeyRound}
      >
        2FA {tfa.data?.enabled ? 'on' : 'off'}
      </ToneChip>
      <span className="text-caption text-text-tertiary">
        {me.data.displayHandle} · {me.data.publicId}
        {me.data.country?.name ? ` · ${me.data.country.name}` : ''}
      </span>
    </>
  ) : null;

  const actions = (
    <>
      <Button
        variant="secondary"
        size="m"
        leadingIcon={<ArrowUpFromLine aria-hidden />}
        disabled={isNew}
        asChild={!isNew}
      >
        {isNew ? <span>Withdraw</span> : <Link href={`${ROUTES.wallet}/withdraw`}>Withdraw</Link>}
      </Button>
      {depositsPaused ? (
        <Button size="m" disabled leadingIcon={<Lock aria-hidden />}>
          Deposit
        </Button>
      ) : (
        <Button size="m" leadingIcon={<ArrowDownToLine aria-hidden />} asChild>
          <Link href={ROUTES.deposit}>Deposit</Link>
        </Button>
      )}
    </>
  );

  const banner = restricted ? (
    <Alert
      type="restricted"
      title={
        gate.country
          ? `Not available in your region (${gate.country})`
          : 'Gaming is paused on your account'
      }
      actions={
        <>
          {!withdrawalsHeld && (
            <Button size="s" variant="secondary" asChild>
              <Link href={`${ROUTES.wallet}/withdraw`}>Withdraw funds</Link>
            </Button>
          )}
          <Button size="s" variant="ghost" asChild>
            <Link href={ROUTES.responsibleGaming}>Limits &amp; self-exclusion</Link>
          </Button>
          <Button size="s" variant="ghost" asChild>
            <Link href={ROUTES.support}>Contact support</Link>
          </Button>
        </>
      }
    >
      {restrictedBannerBody(gate.country, withdrawalsHeld)}
    </Alert>
  ) : null;

  return (
    <DashboardPage
      tab="overview"
      crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Overview' }]}
      title={title}
      chips={chips}
      actions={actions}
      demo={demo}
      banner={banner}
      failure={{ ...failedQueries(me, balances), what: 'your dashboard' }}
    >
      {restricted && (
        <ShellOverride restricted regionName={gate.country} withdrawalsPaused={withdrawalsHeld} />
      )}
      {partial.failed && (
        <ErrorState
          variant="inline"
          error={partial.error}
          onRetry={partial.retry}
          retrying={partial.retrying}
          title="Some sections couldn’t load"
        />
      )}
      {isNew && me.data ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 laptop:grid-cols-[minmax(0,1fr)_360px]">
          <SetupChecklist
            restricted={restricted}
            withdrawals={withdrawals}
            s={{
              emailVerified: me.data.emailVerified,
              emailMasked: me.data.emailMasked,
              twoFactor: tfa.data?.enabled ?? false,
              kycLevel,
              hasDeposit,
            }}
          />
          {!restricted && <WelcomeOfferCard demo />}
        </div>
      ) : (
        me.data && !restricted && <VipStrip me={me.data} balances={balances.data} demo={demo} />
      )}

      {/* A section whose data failed is left out (the inline error above says so) — never an endless skeleton. */}
      {!lifetime.isError && (
        <BalancesSection
          balances={balances.data}
          lifetime={lifetime.data}
          dailyLimit={undefined}
          withdrawals={withdrawals}
          demo={demo}
          updatedAt={balances.dataUpdatedAt}
          isNew={isNew}
        />
      )}

      {!round.isError && !mine.isError && (
        <ActivePoolSection
          round={round.data}
          mine={mine.data}
          restricted={restricted}
          canEnter={canEnter}
          enterBlockedReason={blockedReason}
          demo={round.data?.isDemo ?? demo}
        />
      )}

      {(!games.isError || !notes.isError) && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 laptop:grid-cols-[minmax(0,1fr)_360px]">
          {!games.isError && (
            <GamesPreview
              games={games.data}
              restricted={restricted}
              title={isNew ? 'Popular right now' : 'Games'}
              demo={games.data?.some((g) => g.isDemo) ?? demo}
            />
          )}
          {!notes.isError && (
            <NotificationsPreview
              items={notes.data?.items}
              unread={notes.data?.unread ?? 0}
              demo={demo}
            />
          )}
        </div>
      )}

      <RecentActivity demo={demo} isNew={isNew} />
      {!rg.isError && <RgModule rg={rg.data} isNew={isNew} />}
      {balances.data && money(balances.data.owed).gt(0) && restricted && (
        <p className="text-caption text-text-tertiary">
          {formatUSDT(balances.data.owed)} is owed to you and can still be claimed and withdrawn.
        </p>
      )}
      <LicenceLine />
    </DashboardPage>
  );
}
