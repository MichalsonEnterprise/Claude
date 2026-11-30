'use client';

/**
 * Sub-pages shared by the instant games that have a "My <bets>" history and a Fairness page (Pinfall, Skyline, …):
 * the page frame + tab row, the filterable history page and the provably-fair verifier page. Each game supplies its
 * own labels, columns and published steps (`InstantGameMeta`, `InstantHistoryConfig`, `InstantFairnessConfig`);
 * everything that decides a result stays in `@gp/shared/fair` — the verifier calls `verifyBet()` through
 * `verifyInBrowser()`, there is no maths here. DEMO credits only — no cash value.
 */
import { CLIENT_SEED_PATTERN, sha256Hex } from '@gp/shared/fair';
import { formatDateTimeUTC, formatTimeUTC } from '@gp/shared/format';
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleCheck,
  CircleX,
  Code2,
  Copy,
  Download,
  History,
  Info,
  KeyRound,
  LogIn,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';

import {
  GameArt,
  GAME_TILE_GRADIENT,
  TILE_GRADIENT_CLASS,
  type GameArtKey,
  type TileGradient,
} from '@/components/brand/game-art';
import { ShellOverride } from '@/components/shell/shell-overrides';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input, InputControl, InputGroup } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import {
  classifyGameError,
  gamesApi,
  useBetVerification,
  useGameBets,
  useRotateSeed,
  useSeeds,
  type BetVerification,
  type GameBetView,
  type GameBetsFilters,
  type GameBetsPage,
} from '@/lib/api/games';
import { historyApi, saveCsv } from '@/lib/api/rg-history';
import { useAuth } from '@/lib/auth';
import { MQ, useMediaQuery } from '@/lib/hooks/use-media-query';
import { cn } from '@/lib/utils';

import { CopyValue, SeedLine, shortHash } from './seeds';
import { GameSessionBar } from './session-bar';
import { PromptCard } from './states';
import { CreditsAmount, KitChip, LicenceLine, credits, toneOfNet } from './parts';
import { GAMES_ROUTES } from './registry';
import { useGameGate } from './use-game-gate';
import { verifyInBrowser, type BrowserVerification } from './verify';

// ── game description ───────────────────────────────────────────────────────────────────────────

export interface InstantGameMeta {
  slug: string;
  name: string;
  /** One bet in the player's words: "ball", "round". */
  noun: string;
  nounPlural: string;
  /** Public reference prefix ("PF") and an example ("PF-71206"). */
  refPrefix: string;
  refExample: string;
  /** GameArt key (omit for a title without one and pass `artNode` + `gradient`, e.g. Pool Keno). */
  art?: GameArtKey;
  /** Custom header art for a title without a GameArt key. */
  artNode?: React.ReactNode;
  /** Tile gradient behind `artNode`. */
  gradient?: TileGradient;
  routes: { play: string; myBets: string; fairness: string };
}

/** `…/fairness?bet=<id>` — the verifier focused on one bet. */
export const instantVerifyHref = (g: Pick<InstantGameMeta, 'routes'>, betId: string): string =>
  `${g.routes.fairness}?bet=${encodeURIComponent(betId)}`;

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "PF-71206" / "pf71206" → "PF-71206"; digits only → a nonce; anything else → null. */
export function normaliseBetSearch(prefix: string, input: string): string | null {
  const s = input.trim().toUpperCase().replace(/\s+/g, '');
  if (!s) return null;
  if (/^\d{1,9}$/.test(s)) return s;
  const m = new RegExp(`^${prefix}-?(\\d{1,9})$`).exec(s);
  return m ? `${prefix}-${m[1]}` : null;
}

export type InstantPeriod = 'today' | '7d' | '30d' | 'all';

export const INSTANT_PERIODS: { id: InstantPeriod; label: string; caption: string }[] = [
  { id: 'today', label: 'Today', caption: 'since 00:00 UTC' },
  { id: '7d', label: '7 days', caption: 'last 7 days' },
  { id: '30d', label: '30 days', caption: 'last 30 days' },
  { id: 'all', label: 'All', caption: 'all time' },
];

/** ISO lower bound of a history period (UTC); undefined = all time. */
export function instantPeriodFrom(period: InstantPeriod, now: Date = new Date()): string | undefined {
  switch (period) {
    case 'today':
      return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
    case '7d':
      return new Date(now.getTime() - 7 * 86_400_000).toISOString();
    case '30d':
      return new Date(now.getTime() - 30 * 86_400_000).toISOString();
    case 'all':
      return undefined;
  }
}

/** Net result of a bet in words that never call a partial return a "win": profit · bet back · less than the bet. */
export type NetClass = 'profit' | 'even' | 'below';

// ── frame + tabs ───────────────────────────────────────────────────────────────────────────────

export type InstantTab = 'play' | 'my-bets' | 'fairness' | 'rules';

/** Play · My bets · Fairness · Rules & payouts. */
export function InstantTabs({
  game,
  active,
  className,
}: {
  game: InstantGameMeta;
  active: InstantTab;
  className?: string;
}) {
  const count = useGameBets(game.slug, 1, 1);
  const total = count.data?.total;
  const tabs: { id: InstantTab; label: string; href: string; count?: number }[] = [
    { id: 'play', label: 'Play', href: game.routes.play },
    { id: 'my-bets', label: `My ${game.nounPlural}`, href: game.routes.myBets, count: total },
    { id: 'fairness', label: 'Fairness', href: game.routes.fairness },
    { id: 'rules', label: 'Rules & payouts', href: GAMES_ROUTES.details(game.slug) },
  ];
  return (
    <nav aria-label={game.name} className={cn('no-scrollbar -mx-4 overflow-x-auto px-4 tablet:mx-0 tablet:px-0', className)}>
      <ul className="flex min-w-max gap-6 border-b border-border-subtle">
        {tabs.map((t) => (
          <li key={t.id}>
            <Link
              href={t.href}
              aria-current={t.id === active ? 'page' : undefined}
              className={cn(
                'relative inline-flex h-12 items-center gap-2 text-label-l text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-2 focus-visible:outline-border-focus',
                t.id === active &&
                  'text-text-primary after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-brand',
              )}
            >
              {t.label}
              {t.count !== undefined && t.count > 0 && (
                <span className="rounded-full bg-brand px-1.5 py-px text-[11px] font-semibold text-text-on-primary tabular-nums">
                  {t.count}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * Frame of a game's sub-pages: collapsed sidebar, breadcrumb + title, actions, GM-01 session bar, tab row, content and
 * the licence line. Members only (guests get a sign-in prompt).
 */
export function InstantSubpage({
  game,
  crumb,
  title,
  chips,
  actions,
  tab,
  children,
}: {
  game: InstantGameMeta;
  crumb: string;
  title: string;
  chips?: React.ReactNode;
  actions?: React.ReactNode;
  tab: InstantTab;
  children: React.ReactNode;
}) {
  const auth = useAuth();
  const gate = useGameGate();
  return (
    <div className="flex flex-col gap-5 tablet:gap-6">
      <ShellOverride collapseSidebar restricted={gate.gate === 'region'} />
      <header className="flex flex-col gap-4 laptop:flex-row laptop:items-center laptop:justify-between">
        <div className="flex min-w-0 items-center gap-4">
          <span
            className={cn(
              'flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg tablet:size-16',
              TILE_GRADIENT_CLASS[game.art ? GAME_TILE_GRADIENT[game.art] : (game.gradient ?? 'violet')],
            )}
          >
            {game.art ? <GameArt game={game.art} className="size-14 tablet:size-16" /> : game.artNode}
          </span>
          <div className="flex min-w-0 flex-col gap-1.5">
            <nav aria-label="Breadcrumb">
              <ol className="flex flex-wrap items-center gap-1.5 text-caption text-text-tertiary">
                <li>
                  <Link href={GAMES_ROUTES.lobby} className="hover:text-text-primary">
                    Casino games
                  </Link>
                </li>
                <li aria-hidden>›</li>
                <li>
                  <Link href={game.routes.play} className="hover:text-text-primary">
                    {game.name}
                  </Link>
                </li>
                <li aria-hidden>›</li>
                <li aria-current="page" className="text-text-secondary">
                  {crumb}
                </li>
              </ol>
            </nav>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className="text-h3 text-text-primary">{title}</h1>
              {chips}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          <Button asChild className="min-h-11 tablet:min-h-10" leadingIcon={<ArrowLeft aria-hidden />}>
            <Link href={game.routes.play}>Back to game</Link>
          </Button>
        </div>
      </header>

      {gate.gate !== 'guest' && (
        <GameSessionBar
          data={gate.credits}
          lossLimit={gate.lossLimit}
          loading={gate.gate === 'loading'}
          withdrawals={gate.withdrawals}
        />
      )}

      <InstantTabs game={game} active={tab} />

      {auth.status === 'guest' ? (
        <div className="flex justify-center py-10">
          <PromptCard
            icon={LogIn}
            title={`Sign in to see your ${game.nounPlural}`}
            body={`Your ${game.name} ${game.nounPlural}, seeds and verification live in your account. DEMO credits have no cash value.`}
            note="18+ · permitted jurisdictions only · you can lose your stake."
            actions={
              <Button className="min-h-11 tablet:min-h-10" onClick={() => auth.signIn()} leadingIcon={<LogIn aria-hidden />}>
                Sign in
              </Button>
            }
          />
        </div>
      ) : (
        children
      )}

      <LicenceLine className="rounded-lg border border-border-subtle px-4 py-3" />
    </div>
  );
}

// ── "Ball PF-71206 · nonce 418 · path fixed by your seeds — Verify" ───────────────────────────────

/** The panel's provably-fair footer row: the settled bet's reference and nonce (or the next nonce) and a Verify link. */
export function FairRefRow({
  noun,
  settledRef,
  nonce,
  fixedBy,
  onVerify,
  className,
}: {
  noun: string;
  /** Reference of the last LANDED bet (null before the first one / while the next one is in flight). */
  settledRef: string | null;
  /** Nonce of the settled bet when `settledRef` is set, else the next nonce. */
  nonce: number | null;
  /** "path fixed by your seeds" / "result fixed by your seeds". */
  fixedBy: string;
  onVerify?: () => void;
  className?: string;
}) {
  return (
    <div className={cn('flex items-start gap-2 text-caption text-text-secondary', className)} data-testid="fair-ref">
      <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-brand" />
      <p className="min-w-0 flex-1">
        {settledRef ? (
          <>
            {cap(noun)} {settledRef}
            {nonce !== null ? ` · nonce ${nonce}` : ''} · {fixedBy}
          </>
        ) : nonce !== null ? (
          <>Next {noun} uses nonce {nonce} · {fixedBy}</>
        ) : (
          <>Sign in to see your seed pair</>
        )}
      </p>
      {settledRef && onVerify && (
        <Button variant="link" size="s" className="min-h-11 shrink-0 tablet:min-h-0" onClick={onVerify}>
          Verify
        </Button>
      )}
    </div>
  );
}

// ── shared bits ────────────────────────────────────────────────────────────────────────────────

const CARD = 'flex min-w-0 flex-col gap-4 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-6';

function CardTitle({ icon: Icon, title, sub, aside }: { icon: LucideIcon; title: string; sub?: string; aside?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-icon-brand" />
      <div className="flex min-w-0 flex-col">
        <h2 className="text-h5 text-text-primary">{title}</h2>
        {sub && <p className="text-caption text-text-tertiary">{sub}</p>}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">{aside ?? <DemoBadge size="s" />}</div>
    </div>
  );
}

function safeSha(s: string): string {
  try {
    return sha256Hex(s);
  } catch {
    return '';
  }
}

/** Plain-text record of a bet for "Copy details". */
export function betRecordText(bet: GameBetView, extra: string[] = []): string {
  return [
    `${bet.game.name} ${bet.ref} (DEMO credits — no cash value)`,
    `time: ${bet.createdAt}`,
    `stake: ${bet.stake} · payout: ${bet.payout} · net: ${bet.net}`,
    `server seed hash: ${bet.fairness.serverSeedHash}`,
    `client seed: ${bet.fairness.clientSeed} · nonce: ${bet.fairness.nonce}`,
    ...extra,
  ].join('\n');
}

// ── history page ───────────────────────────────────────────────────────────────────────────────

export type OutcomeFilter = 'win' | 'lose' | 'push';

/** The history summary; `outcomes` counts the filtered bets by NET result (won more · lost money · got the stake back). */
export type InstantSummary = GameBetsPage['summary'] & { outcomes?: { win: number; lose: number; push: number } };

export interface InstantHistoryConfig<B extends GameBetView> {
  game: InstantGameMeta;
  /** Chips that filter by the NET result (GET …/bets?outcome=): profit / bet back / less than the bet. */
  outcomes: { id: OutcomeFilter; label: string }[];
  /** Header of the game-specific column (e.g. "Landed", "Result") and its cell. */
  resultHeader: string;
  resultCell: (bet: B) => React.ReactNode;
  /** Optional extra column between the time and the bet (e.g. "Board", "Target"). */
  extraHeader?: string;
  extraCell?: (bet: B) => React.ReactNode;
  /** Payout multiplier cell. */
  multiplierCell: (bet: B) => string;
  /** Mobile row: leading disc, one-line summary, result word + tone. */
  rowDisc: (bet: B) => React.ReactNode;
  rowSummary: (bet: B) => string;
  rowResult: (bet: B) => { label: string; tone: NetClass };
  /** Expanded "What happened" content (the bet's own numbers). */
  detail: (bet: B) => React.ReactNode;
  /** Extra lines of "Copy details". */
  detailText?: (bet: B) => string[];
  /** KPI tiles from the filtered summary. */
  kpis: (s: InstantSummary, periodLabel: string) => { label: string; value: React.ReactNode; sub: string; tone?: string }[];
  /** Closing sentence (a record, not a strategy). */
  footnote: string;
  searchPlaceholder: string;
  searchHint: string;
}

const toneClass: Record<NetClass, string> = {
  profit: 'text-text-success',
  even: 'text-text-secondary',
  below: 'text-text-danger',
};

function Chip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex h-11 shrink-0 items-center rounded-full border px-4 text-label-m text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-2 focus-visible:outline-border-focus tablet:h-9',
        pressed ? 'border-border-brand bg-brand-tint text-text-brand' : 'border-border-default bg-surface-default',
      )}
    >
      {children}
    </button>
  );
}

/** "My <bets>": period + outcome filters, search by reference or nonce, KPIs, table ≥ 1024 / cards below, detail rows. */
export function InstantHistoryPage<B extends GameBetView>({ cfg }: { cfg: InstantHistoryConfig<B> }) {
  const { game } = cfg;
  const [period, setPeriod] = React.useState<InstantPeriod>('today');
  const [outcome, setOutcome] = React.useState<OutcomeFilter | 'all'>('all');
  const [searchText, setSearchText] = React.useState('');
  const [search, setSearch] = React.useState<string | null>(null);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);
  const [open, setOpen] = React.useState<string | null>(null);
  const [exporting, setExporting] = React.useState(false);
  const wide = useMediaQuery(MQ.lg, true);

  const from = React.useMemo(() => instantPeriodFrom(period), [period]);
  const searchInvalid = searchText.trim() !== '' && normaliseBetSearch(game.refPrefix, searchText) === null;
  React.useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(normaliseBetSearch(game.refPrefix, searchText));
      setPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [searchText, game.refPrefix]);

  const filters = React.useMemo<GameBetsFilters & { outcome?: OutcomeFilter }>(
    () => ({
      ...(from ? { from } : {}),
      ...(outcome !== 'all' ? { outcome } : {}),
      ...(search ? { search } : {}),
    }),
    [from, outcome, search],
  );
  const q = useGameBets<B>(game.slug, page, pageSize, filters);
  const s = q.data?.summary;
  const items = q.data?.items ?? [];
  const periodInfo = INSTANT_PERIODS.find((p) => p.id === period)!;
  const filtered = outcome !== 'all' || !!search;

  const reset = (fn: () => void) => {
    fn();
    setPage(1);
    setOpen(null);
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const csv = await historyApi.exportGameRounds({ game: game.slug, ...(from ? { from } : {}) });
      saveCsv(typeof csv === 'string' ? csv : String(csv), `globalpool_${game.slug}_${period}_${new Date().toISOString().slice(0, 10)}.csv`);
      toast({ type: 'success', title: 'CSV exported', description: 'Seeds and nonces included · DEMO credits (no cash value).' });
    } catch (err) {
      toast({ type: 'error', title: 'Could not export', description: classifyGameError(err).message });
    } finally {
      setExporting(false);
    }
  };

  const total = q.data?.total ?? 0;
  const first = total ? (page - 1) * pageSize + 1 : 0;
  const last = Math.min(total, page * pageSize);
  const totalPages = q.data?.totalPages ?? 1;
  const pages = Array.from({ length: totalPages }, (_, i) => i + 1).filter(
    (n) => n === 1 || n === totalPages || Math.abs(n - page) <= 1,
  );

  const detailOf = (b: B, className?: string) => (
    <div className={cn('flex flex-col gap-4', className)} id={`detail-${b.id}`}>
      {cfg.detail(b)}
      <dl className="grid gap-3 tablet:grid-cols-[1fr_120px]">
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="text-caption text-text-tertiary">Server seed hash (committed before the {game.noun})</dt>
          <dd className="break-all font-mono text-mono-s text-text-primary">{b.fairness.serverSeedHash}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <dt className="text-caption text-text-tertiary">Client seed · nonce</dt>
          <dd className="break-all font-mono text-mono-s text-text-primary">
            {b.fairness.clientSeed} · {b.fairness.nonce}
          </dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button asChild size="s" className="min-h-11 tablet:min-h-8" leadingIcon={<ShieldCheck aria-hidden />}>
          <Link href={instantVerifyHref(game, b.id)}>Verify this {game.noun}</Link>
        </Button>
        <Button
          variant="secondary"
          size="s"
          className="min-h-11 tablet:min-h-8"
          leadingIcon={<Copy aria-hidden />}
          onClick={() => {
            void navigator.clipboard
              ?.writeText(betRecordText(b, cfg.detailText?.(b)))
              .then(() => toast({ type: 'success', title: 'Details copied' }))
              .catch(() => toast({ type: 'error', title: 'Could not copy' }));
          }}
        >
          Copy details
        </Button>
      </div>
    </div>
  );

  const cols = 7 + (cfg.extraHeader ? 1 : 0);

  return (
    <InstantSubpage
      game={game}
      crumb={`My ${game.nounPlural}`}
      title={`My ${game.nounPlural}`}
      tab="my-bets"
      chips={
        <>
          <KitChip>DEMO credits · no cash value</KitChip>
          <DemoBadge size="m" />
        </>
      }
      actions={
        <Button variant="secondary" className="min-h-11 tablet:min-h-10" onClick={() => void exportCsv()} loading={exporting} leadingIcon={<Download aria-hidden />}>
          Export CSV
        </Button>
      }
    >
      <div className="flex flex-col gap-3 laptop:flex-row laptop:items-center">
        <div role="radiogroup" aria-label="Period" className="inline-flex w-fit shrink-0 gap-1 rounded-md border border-border-subtle bg-bg-secondary p-1">
          {INSTANT_PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={period === p.id}
              onClick={() => reset(() => setPeriod(p.id))}
              className={cn(
                'h-11 rounded-sm px-3 text-label-m text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-2 focus-visible:outline-border-focus tablet:h-9',
                period === p.id && 'bg-surface-raised text-text-primary shadow-elevation-1',
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 tablet:mx-0 tablet:flex-wrap tablet:px-0" role="group" aria-label={`Filter ${game.nounPlural}`}>
          <Chip pressed={outcome === 'all'} onClick={() => reset(() => setOutcome('all'))}>
            All results
          </Chip>
          {cfg.outcomes.map((o) => (
            <Chip key={o.id} pressed={outcome === o.id} onClick={() => reset(() => setOutcome(outcome === o.id ? 'all' : o.id))}>
              {o.label}
            </Chip>
          ))}
        </div>
        <div className="flex flex-col gap-1 laptop:ml-auto laptop:w-72">
          <InputGroup size="m" state={searchInvalid ? 'error' : 'default'} className="min-h-11 tablet:min-h-10">
            <Search aria-hidden className="size-4 text-icon-muted" />
            <InputControl
              value={searchText}
              onChange={(e) => setSearchText(e.target.value.slice(0, 16))}
              placeholder={cfg.searchPlaceholder}
              aria-label={cfg.searchPlaceholder}
              aria-invalid={searchInvalid || undefined}
              autoComplete="off"
              spellCheck={false}
            />
            {searchText && (
              <button type="button" className="flex size-8 items-center justify-center rounded-sm text-icon-muted hover:text-text-primary" aria-label="Clear search" onClick={() => setSearchText('')}>
                <X aria-hidden className="size-4" />
              </button>
            )}
          </InputGroup>
          {searchInvalid && <p className="text-caption text-text-danger">{cfg.searchHint}</p>}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-3 laptop:grid-cols-4 tablet:gap-4" aria-busy={q.isPending}>
        {q.isPending
          ? Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[120px] rounded-xl" />)
          : s
            ? cfg.kpis(s as InstantSummary, periodInfo.label).map((k) => (
                <div key={k.label} className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-5">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-overline text-text-tertiary uppercase">{k.label}</dt>
                    <DemoBadge size="xs" />
                  </div>
                  <dd className={cn('text-h4 break-words text-text-primary laptop:text-number-l', k.tone)}>{k.value}</dd>
                  <dd className="text-caption text-text-tertiary">{k.sub}</dd>
                </div>
              ))
            : null}
      </dl>

      <section aria-label={cap(game.nounPlural)} className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface-default">
        {q.isPending ? (
          <div className="flex flex-col gap-2 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : q.isError ? (
          <EmptyState
            type="error"
            title={`Couldn’t load your ${game.nounPlural}`}
            description={classifyGameError(q.error).message}
            actions={
              <Button variant="secondary" size="s" onClick={() => void q.refetch()}>
                Try again
              </Button>
            }
          />
        ) : !items.length ? (
          <EmptyState
            type={filtered ? 'no-results' : 'no-data'}
            title={search ? `No ${game.noun} matches “${searchText.trim()}”` : `No ${game.nounPlural} ${period === 'all' ? 'yet' : 'in this period'}`}
            description={
              filtered
                ? `Change the filters or search for another ${game.noun} reference or nonce.`
                : `Your ${game.nounPlural} appear here with the seeds and nonce needed to verify them.`
            }
            actions={
              <Button variant="secondary" size="s" asChild>
                <Link href={game.routes.play}>Play {game.name}</Link>
              </Button>
            }
          />
        ) : wide ? (
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">
              My {game.name} {game.nounPlural}, newest first
            </caption>
            <thead className="bg-bg-secondary">
              <tr className="text-overline text-text-tertiary uppercase">
                <th scope="col" className="h-11 px-4 font-semibold">
                  {cap(game.noun)}
                </th>
                <th scope="col" className="px-4 font-semibold" aria-sort="descending">
                  <span className="inline-flex items-center gap-1">
                    Time (UTC) <ChevronDown aria-hidden className="size-3.5" />
                  </span>
                </th>
                {cfg.extraHeader && (
                  <th scope="col" className="px-4 font-semibold">
                    {cfg.extraHeader}
                  </th>
                )}
                <th scope="col" className="px-4 font-semibold">
                  {cfg.resultHeader}
                </th>
                <th scope="col" className="px-4 text-right font-semibold">
                  Bet
                </th>
                <th scope="col" className="px-4 text-right font-semibold">
                  Multiplier
                </th>
                <th scope="col" className="px-4 text-right font-semibold">
                  Profit
                </th>
                <th scope="col" className="px-4 font-semibold">
                  Fairness
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((b) => {
                const expanded = open === b.id;
                return (
                  <React.Fragment key={b.id}>
                    <tr className={cn('border-t border-border-subtle', expanded && 'bg-surface-selected')}>
                      <td className="h-[52px] px-4">
                        <span className="inline-flex items-center gap-2">
                          <span className="font-mono text-mono-s text-text-primary">{b.ref}</span>
                          <DemoBadge size="xs" />
                        </span>
                      </td>
                      <td className="px-4 text-body-s text-text-secondary tabular-nums">{formatTimeUTC(b.createdAt, { seconds: true }).replace(' UTC', '')}</td>
                      {cfg.extraCell && <td className="px-4 text-body-s text-text-secondary">{cfg.extraCell(b)}</td>}
                      <td className="px-4">{cfg.resultCell(b)}</td>
                      <td className="px-4 text-right">
                        <CreditsAmount value={b.stake} className="text-body-s-strong text-text-primary" />
                      </td>
                      <td className="px-4 text-right text-body-s-strong text-text-primary tabular-nums">{cfg.multiplierCell(b)}</td>
                      <td className={cn('px-4 text-right text-body-s-strong', toneOfNet(b.net))}>
                        <CreditsAmount value={b.net} signed />
                      </td>
                      <td className="px-4">
                        <Button
                          variant="ghost"
                          size="s"
                          aria-expanded={expanded}
                          aria-controls={`detail-${b.id}`}
                          onClick={() => setOpen(expanded ? null : b.id)}
                          leadingIcon={expanded ? <ChevronUp aria-hidden /> : <ShieldCheck aria-hidden />}
                        >
                          {expanded ? 'Hide' : 'Verify'}
                          <span className="sr-only"> {b.ref}</span>
                        </Button>
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="border-t border-border-subtle bg-surface-raised">
                        <td colSpan={cols} className="px-6 py-5">
                          {detailOf(b)}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        ) : (
          <ul className="flex flex-col">
            {items.map((b) => {
              const expanded = open === b.id;
              const r = cfg.rowResult(b);
              return (
                <li key={b.id} className="border-b border-border-subtle last:border-b-0">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={`detail-${b.id}`}
                    onClick={() => setOpen(expanded ? null : b.id)}
                    className={cn(
                      'flex min-h-[72px] w-full items-center gap-3 p-4 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-focus',
                      expanded && 'bg-surface-selected',
                    )}
                  >
                    {cfg.rowDisc(b)}
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-center gap-2">
                        <span className="font-mono text-mono-s text-text-primary">{b.ref}</span>
                        <DemoBadge size="xs" />
                      </span>
                      <span className="truncate text-caption text-text-secondary">
                        {cfg.rowSummary(b)} · {formatTimeUTC(b.createdAt, { seconds: true })}
                      </span>
                    </span>
                    <span className="flex flex-col items-end">
                      <span className={cn('text-body-s-strong', toneOfNet(b.net))}>
                        <CreditsAmount value={b.net} signed />
                      </span>
                      <span className={cn('text-caption', toneClass[r.tone])}>
                        {r.label} · bet {credits(b.stake)}
                      </span>
                    </span>
                    {expanded ? <ChevronUp aria-hidden className="size-4 shrink-0 text-icon-muted" /> : <ChevronDown aria-hidden className="size-4 shrink-0 text-icon-muted" />}
                  </button>
                  {expanded && detailOf(b, 'border-t border-border-subtle bg-surface-raised p-4')}
                </li>
              );
            })}
          </ul>
        )}

        {q.data && total > 0 && (
          <div className="flex flex-col gap-3 border-t border-border-subtle p-4 tablet:flex-row tablet:items-center">
            <div className="flex items-center gap-3">
              <span className="text-caption text-text-tertiary">Rows per page</span>
              <Select
                value={String(pageSize)}
                onValueChange={(v) => {
                  setPageSize(Number(v));
                  setPage(1);
                  setOpen(null);
                }}
              >
                <SelectTrigger size="s" className="w-20" aria-label="Rows per page">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[10, 20, 50].map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {n}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="text-caption text-text-secondary tabular-nums">
                {first}–{last} of {total}
              </span>
            </div>
            <nav aria-label="Pagination" className="flex items-center gap-1 tablet:ml-auto">
              <Button variant="secondary" size="s" className="size-11 px-0 tablet:size-8" aria-label={`Newer ${game.nounPlural}`} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                <ChevronLeft aria-hidden />
              </Button>
              {pages.map((n, i) => (
                <React.Fragment key={n}>
                  {i > 0 && n - pages[i - 1]! > 1 && <span className="px-1 text-text-tertiary">…</span>}
                  <Button
                    variant={n === page ? 'secondary' : 'ghost'}
                    size="s"
                    className={cn('size-11 px-0 tablet:size-8', n === page && 'border-border-brand text-text-brand')}
                    aria-current={n === page ? 'page' : undefined}
                    onClick={() => setPage(n)}
                  >
                    {n}
                  </Button>
                </React.Fragment>
              ))}
              <Button variant="secondary" size="s" className="size-11 px-0 tablet:size-8" aria-label={`Older ${game.nounPlural}`} disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                <ChevronRight aria-hidden />
              </Button>
            </nav>
          </div>
        )}
      </section>

      <p className="flex items-start gap-2 text-body-s text-text-secondary">
        <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
        {cfg.footnote}
      </p>
    </InstantSubpage>
  );
}

// ── fairness page ──────────────────────────────────────────────────────────────────────────────

export interface InstantFairnessConfig<B extends GameBetView> {
  game: InstantGameMeta;
  /** The recorded result in words, or null when the stored row is not in the published format (legacy DEMO rows). */
  recorded: (bet: B) => string | null;
  /** The recomputed outcome in words (same wording as `recorded`). */
  computed: (outcome: Record<string, unknown>) => string;
  /** "How a ball is decided" — five published steps with this bet's numbers when a bet is loaded. */
  stepsTitle: string;
  steps: (bet: B | null, v: BetVerification | null) => [title: string, body: string][];
  /** "Verify with your own tools" — pseudo-code with this bet's real values. */
  toolLines: (v: BetVerification, check: BrowserVerification | null, bet: B) => [code: string, comment: string][];
  /** The sentence under the pseudo-code. */
  toolNote: string;
  /** Extra section under the verifier (Pinfall: every row decision). */
  extra?: (v: BetVerification, bet: B, check: BrowserVerification, seed: { serverSeed: string; clientSeed: string; nonce: number }) => React.ReactNode;
  /** What a "Verified" result says the seeds reproduce. */
  verifiedBody: (bet: B) => string;
}

function Verifier<B extends GameBetView>({ cfg, v, onRevealed }: { cfg: InstantFairnessConfig<B>; v: BetVerification; onRevealed: () => void }) {
  const { game } = cfg;
  const bet = v.bet as unknown as B;
  const recorded = cfg.recorded(bet);
  const unreplayable = v.replayable === false || recorded === null;
  const rotate = useRotateSeed(game.slug);
  const fromV = React.useMemo(
    () => (v.verify.serverSeed ? { serverSeed: v.verify.serverSeed, clientSeed: v.verify.clientSeed, nonce: String(v.verify.nonce) } : null),
    [v.verify.serverSeed, v.verify.clientSeed, v.verify.nonce],
  );
  const [edit, setEdit] = React.useState<{ serverSeed: string; clientSeed: string; nonce: string } | null>(fromV);
  React.useEffect(() => setEdit(fromV), [fromV]);
  const nonceNum = edit && /^\d{1,9}$/.test(edit.nonce) ? Number(edit.nonce) : null;
  const check = React.useMemo(
    () => (edit && nonceNum !== null ? verifyInBrowser(v, { serverSeed: edit.serverSeed.trim(), clientSeed: edit.clientSeed.trim(), nonce: nonceNum }) : null),
    [v, edit, nonceNum],
  );
  const edited = !!edit && !!fromV && (edit.serverSeed !== fromV.serverSeed || edit.clientSeed !== fromV.clientSeed || edit.nonce !== fromV.nonce);
  const hashOfInput = edit ? safeSha(edit.serverSeed.trim()) : '';

  const reveal = async () => {
    try {
      await rotate.mutateAsync(undefined);
      onRevealed();
      toast({ type: 'success', title: 'Seed pair rotated', description: `The server seed is revealed — recomputing your ${game.noun}.` });
    } catch (err) {
      toast({ type: 'error', title: 'Could not rotate seeds', description: classifyGameError(err).message });
    }
  };

  return (
    <section aria-labelledby="verify-title" className={cn(CARD, check?.matches ? 'border-border-brand' : check ? 'border-border-danger' : '')}>
      <div className="flex items-start gap-3">
        <ShieldCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-icon-brand" />
        <div className="flex min-w-0 flex-col">
          <h2 id="verify-title" className="text-h5 text-text-primary">
            Verify a result
          </h2>
          <p className="text-caption text-text-tertiary">
            Recompute {game.noun} {bet.ref} — runs in your browser
          </p>
        </div>
        <DemoBadge size="s" className="ml-auto" />
      </div>

      {!v.revealed || !edit ? (
        <>
          <div className="flex items-start gap-3 rounded-lg border border-status-info bg-status-info-tint p-4" role="status">
            <Lock aria-hidden className="mt-0.5 size-5 shrink-0 text-text-info" />
            <div className="flex flex-col gap-2 text-body-s">
              <p className="text-body-s-strong text-text-primary">The server seed of this pair is still secret.</p>
              <p className="text-text-secondary">
                Rotate your seed pair to reveal it — then {bet.ref} (and every other {game.noun} made with the pair) can be recomputed here. Rotating never changes a result: it only reveals the seed you were committed to.
              </p>
              <Button size="s" variant="secondary" className="min-h-11 w-fit tablet:min-h-8" onClick={() => void reveal()} loading={rotate.isPending} leadingIcon={<RefreshCw aria-hidden />}>
                Rotate seeds & reveal
              </Button>
            </div>
          </div>
          <SeedLine label={`Server seed hash (committed before the ${game.noun})`} value={v.verify.serverSeedHash} />
          <div className="grid grid-cols-[1fr_120px] gap-3">
            <SeedLine label="Client seed" value={v.verify.clientSeed} />
            <SeedLine label="Nonce" value={String(v.verify.nonce)} />
          </div>
          <p className="text-body-s text-text-secondary">
            Recorded for {bet.ref}: {recorded ?? `no ${game.name} result recorded`}
          </p>
        </>
      ) : (
        <>
          <Field label="Server seed (revealed)">
            <InputGroup size="l" state={check?.commitmentValid ? 'success' : 'error'}>
              <InputControl
                value={edit.serverSeed}
                onChange={(e) => setEdit({ ...edit, serverSeed: e.target.value })}
                className="font-mono text-mono-s"
                spellCheck={false}
                autoComplete="off"
                data-testid="verify-server-seed"
              />
              <CopyValue value={edit.serverSeed} label="server seed" />
            </InputGroup>
          </Field>
          <div className="flex flex-col gap-1">
            <span className="text-caption text-text-tertiary">Server seed hash (committed before the {game.noun})</span>
            <div className="flex min-h-11 items-center gap-2 rounded-md border border-border-subtle bg-bg-secondary px-3">
              <span className="min-w-0 flex-1 break-all font-mono text-mono-s text-text-primary">{v.verify.serverSeedHash}</span>
              <Lock aria-label={`Locked — published before the ${game.noun}`} className="size-4 shrink-0 text-icon-muted" />
            </div>
          </div>
          <div className="grid grid-cols-[1fr_120px] gap-3">
            <Field label="Client seed">
              <Input size="l" value={edit.clientSeed} onChange={(e) => setEdit({ ...edit, clientSeed: e.target.value })} className="font-mono" spellCheck={false} autoComplete="off" />
            </Field>
            <Field label="Nonce" error={nonceNum === null ? 'Whole number' : undefined}>
              <Input size="l" value={edit.nonce} inputMode="numeric" onChange={(e) => setEdit({ ...edit, nonce: e.target.value.replace(/\D/g, '') })} className="font-mono" />
            </Field>
          </div>

          <div className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-bg-secondary p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-col">
                <span className="text-caption text-text-tertiary">SHA-256(revealed seed)</span>
                <span className="font-mono text-mono-s text-text-primary">{shortHash(hashOfInput, 12, 8)}</span>
              </div>
              {check?.commitmentValid ? (
                <KitChip icon={CircleCheck} tone="brand">
                  Matches commitment
                </KitChip>
              ) : (
                <KitChip icon={CircleX} tone="danger">
                  Doesn’t match the commitment
                </KitChip>
              )}
            </div>
            <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border-subtle pt-3">
              <div className="flex min-w-0 flex-col">
                <span className="text-caption text-text-tertiary">Computed result</span>
                <span className="text-body-m-strong break-words text-text-primary" data-testid="verify-computed">
                  {check?.result ? cfg.computed(check.result.outcome) : '—'}
                </span>
              </div>
              <div className="flex min-w-0 flex-col items-end text-right">
                <span className="text-caption text-text-tertiary">Recorded for {bet.ref}</span>
                <span className="text-body-m-strong break-words text-text-primary">{recorded ?? `no ${game.name} result recorded`}</span>
              </div>
            </div>
          </div>

          {unreplayable && !edited ? (
            <div role="alert" className="flex items-start gap-3 rounded-lg border border-border-danger bg-status-danger-tint p-4" data-testid="verify-unreplayable">
              <CircleX aria-hidden className="mt-0.5 size-5 shrink-0 text-text-danger" />
              <div className="flex flex-col gap-1">
                <p className="text-body-s-strong text-text-primary">{bet.ref} can’t be re-derived — it does not verify</p>
                <p className="text-body-s text-text-secondary">
                  {v.replayable === false
                    ? v.message
                    : `The recorded result of ${bet.ref} isn’t in the published ${game.name} format, so it can’t be checked against the seeds.`}
                </p>
              </div>
            </div>
          ) : check?.matches ? (
            <div role="status" className="flex items-start gap-3 rounded-lg border border-border-brand bg-brand-tint-subtle p-4" data-testid="verify-ok">
              <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-icon-brand" />
              <div>
                <p className="text-body-s-strong text-text-brand">Verified — the result was fixed before you bet</p>
                <p className="text-body-s text-text-secondary">
                  The revealed seed hashes to the commitment shown before {game.noun} {bet.ref}, and {cfg.verifiedBody(bet)}
                </p>
              </div>
            </div>
          ) : (
            <div role="alert" className="flex items-start gap-3 rounded-lg border border-border-danger bg-status-danger-tint p-4" data-testid="verify-failed">
              <CircleX aria-hidden className="mt-0.5 size-5 shrink-0 text-text-danger" />
              <div className="flex flex-col gap-1">
                <p className="text-body-s-strong text-text-primary">Verification failed — the inputs don’t reproduce {bet.ref}</p>
                <p className="text-body-s text-text-secondary">
                  {check?.error
                    ? check.error
                    : !check?.commitmentValid
                      ? `The pasted server seed hashes to ${shortHash(hashOfInput)}, not the committed ${shortHash(v.verify.serverSeedHash)}${edit.serverSeed.trim().length !== 64 ? ` (${edit.serverSeed.trim().length} characters — a server seed has 64; re-copy it)` : ''}.`
                      : `${bet.ref} used client seed ${v.verify.clientSeed} and nonce ${v.verify.nonce}.`}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={() => fromV && setEdit(fromV)}
              leadingIcon={edited ? <RefreshCw aria-hidden /> : <ShieldCheck aria-hidden />}
              className="min-h-11 tablet:min-h-10"
            >
              {edited ? `Use the seeds of ${bet.ref}` : 'Verify again'}
            </Button>
            <Link href={GAMES_ROUTES.provablyFair} className="ml-auto inline-flex min-h-11 items-center gap-1.5 text-label-m text-text-brand hover:underline tablet:min-h-0">
              <BookOpen aria-hidden className="size-4" /> How verification works
            </Link>
          </div>
          <p className="text-caption text-text-tertiary">
            Recomputed with <code className="font-mono">verifyBet()</code> from @gp/shared/fair — the same code the server settles with. Server check: {v.matches === null ? 'pending' : v.matches ? 'match' : 'mismatch'}.
          </p>
          {cfg.extra &&
            check &&
            nonceNum !== null &&
            cfg.extra(v, bet, check, { serverSeed: edit.serverSeed.trim(), clientSeed: edit.clientSeed.trim(), nonce: nonceNum })}
        </>
      )}
    </section>
  );
}

function OwnTools<B extends GameBetView>({ cfg, v }: { cfg: InstantFairnessConfig<B>; v: BetVerification }) {
  const bet = v.bet as unknown as B;
  const seed = v.verify.serverSeed;
  const check = React.useMemo(
    () => (seed ? verifyInBrowser(v, { serverSeed: seed, clientSeed: v.verify.clientSeed, nonce: v.verify.nonce }) : null),
    [v, seed],
  );
  const lines = cfg.toolLines(v, check, bet);
  return (
    <section aria-labelledby="own-tools" className={CARD}>
      <div className="flex items-center gap-2">
        <Code2 aria-hidden className="size-5 text-icon-brand" />
        <h2 id="own-tools" className="text-h5 text-text-primary">
          Verify with your own tools
        </h2>
        <DemoBadge size="s" />
      </div>
      <pre className="no-scrollbar overflow-x-auto rounded-lg border border-border-subtle bg-bg-secondary p-4 font-mono text-mono-s leading-6">
        {lines.map(([code, comment], i) => (
          <div key={i} className="whitespace-pre">
            <span className={i === 1 && check?.commitmentValid ? 'text-text-success' : 'text-text-primary'}>{code}</span>
            {comment && <span className="text-text-tertiary">{'  '}{comment}</span>}
          </div>
        ))}
      </pre>
      <p className="text-caption text-text-tertiary">
        Values of {cfg.game.noun} {bet.ref} ({v.verify.rulesVersion}). {cfg.toolNote}
      </p>
    </section>
  );
}

/** "Your seeds" — previous pair revealed, new commitment, client seed, nonce, rotate. */
function YourSeeds({ g }: { g: InstantGameMeta }) {
  const seeds = useSeeds(g.slug);
  const rotate = useRotateSeed(g.slug);
  const [client, setClient] = React.useState('');
  const a = seeds.data?.active;
  const prev = seeds.data?.revealed[0];
  React.useEffect(() => {
    if (a) setClient(a.clientSeed);
  }, [a]);
  const valid = CLIENT_SEED_PATTERN.test(client);
  const act = async (clientSeed?: string) => {
    try {
      const r = await rotate.mutateAsync(clientSeed);
      toast({
        type: 'success',
        title: 'Seed pair rotated',
        description: `Server seed ${shortHash(r.revealed.serverSeed)} revealed — new hash ${shortHash(r.active.serverSeedHash)} committed.`,
      });
    } catch (err) {
      toast({ type: 'error', title: 'Could not change seeds', description: classifyGameError(err).message });
    }
  };
  return (
    <section aria-labelledby="your-seeds" className={CARD}>
      <div className="flex items-start gap-3">
        <KeyRound aria-hidden className="mt-0.5 size-5 shrink-0 text-icon-brand" />
        <div className="flex min-w-0 flex-col">
          <h2 id="your-seeds" className="text-h5 text-text-primary">
            Your seeds
          </h2>
          <p className="text-caption text-text-tertiary">Provably fair · {g.name} seed pair</p>
        </div>
        <DemoBadge size="s" className="ml-auto" />
      </div>
      {seeds.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : !a ? (
        <p className="text-body-s text-text-secondary">Couldn’t load your seeds.</p>
      ) : (
        <>
          {prev && (
            <div className="flex items-start gap-3 rounded-lg border border-border-brand bg-brand-tint-subtle p-4">
              <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-icon-brand" />
              <div className="flex flex-col gap-0.5">
                <p className="text-body-s-strong text-text-brand">Seed pair rotated</p>
                <p className="text-caption text-text-secondary">
                  The previous server seed is revealed below — use it to verify your last {prev.bets} {prev.bets === 1 ? g.noun : g.nounPlural}. New bets use the new pair from nonce 0.
                </p>
              </div>
            </div>
          )}
          {prev?.serverSeed && (
            <div className="flex flex-col gap-1">
              <SeedLine label="Previous server seed (revealed)" value={prev.serverSeed} display={shortHash(prev.serverSeed, 16, 12)} />
              <p className="text-caption text-text-tertiary">
                SHA-256 of this value = the hash you were shown before betting ({shortHash(prev.serverSeedHash)}).
              </p>
            </div>
          )}
          <div className="flex flex-col gap-1">
            <span className="flex items-center gap-2 text-caption text-text-tertiary">
              New server seed (hashed · SHA-256)
              <KitChip tone="brand" className="h-5 px-2 text-[10px]">
                LIVE
              </KitChip>
            </span>
            <SeedLine label="Committed server seed hash" value={a.serverSeedHash} display={shortHash(a.serverSeedHash, 16, 12)} className="[&>span:first-child]:sr-only" />
            <p className="text-caption text-text-tertiary">Committed before your next bet — the unhashed seed stays secret until you rotate.</p>
          </div>
          <Field
            label="Client seed"
            helper="Yours to change at any time — it is mixed into every result. Changing it reveals the current server seed."
            error={client && !valid ? 'Use 1–64 letters, digits, dot, dash or underscore.' : undefined}
          >
            <InputGroup size="l">
              <InputControl value={client} maxLength={64} onChange={(e) => setClient(e.target.value.trim())} className="font-mono" spellCheck={false} autoComplete="off" />
              <Button variant="secondary" size="s" className="min-h-11 tablet:min-h-8" disabled={!valid || client === a.clientSeed} loading={rotate.isPending && rotate.variables !== undefined} onClick={() => void act(client)}>
                Use
              </Button>
            </InputGroup>
          </Field>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-col">
              <span className="text-caption text-text-tertiary">Next nonce</span>
              <span className="font-mono text-h4 text-text-primary">{a.nonce}</span>
              <span className="text-caption text-text-tertiary">Resets to 0 with every new pair</span>
            </div>
            <div className="flex flex-col items-end gap-1">
              <Button variant="secondary" className="min-h-11 tablet:min-h-10" onClick={() => void act(undefined)} loading={rotate.isPending && rotate.variables === undefined} leadingIcon={<RefreshCw aria-hidden />}>
                Rotate seed
              </Button>
              {prev?.endedAt && <span className="text-caption text-text-tertiary">Last rotated {formatDateTimeUTC(prev.endedAt)}</span>}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

/** The published steps of a result, numbered. */
export function StepsCard({
  title,
  steps,
  footer,
  highlight = steps.length - 2,
}: {
  title: string;
  steps: [string, string][];
  footer?: React.ReactNode;
  /** Index of the step drawn in brand colour (the mapping step). */
  highlight?: number;
}) {
  return (
    <section aria-labelledby="how-decided" className={CARD}>
      <CardTitle icon={ShieldCheck} title={title} aside={<span />} />
      <ol className="flex flex-col gap-4">
        {steps.map(([t, body], i) => (
          <li key={t} className="flex gap-3">
            <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-full text-label-s', i === highlight ? 'bg-brand-tint text-text-brand' : 'bg-surface-raised text-text-secondary')}>
              {i + 1}
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <p className="text-body-s-strong text-text-primary">{t}</p>
              <p className="break-words text-body-s text-text-secondary">{body}</p>
            </div>
          </li>
        ))}
      </ol>
      {footer}
    </section>
  );
}

/** Provably fair: load a bet (`?bet=<id>` or reference / nonce), verify it in the browser, your seeds, the published steps. */
export function InstantFairnessPage<B extends GameBetView>({ cfg }: { cfg: InstantFairnessConfig<B> }) {
  const { game: g } = cfg;
  const params = useSearchParams();
  const router = useRouter();
  const latest = useGameBets<B>(g.slug, 1, 1);
  const betId = params.get('bet') ?? latest.data?.items[0]?.id ?? null;
  const v = useBetVerification(betId);
  const seeds = useSeeds(g.slug);
  const [lookup, setLookup] = React.useState('');
  const [looking, setLooking] = React.useState(false);
  const [lookupError, setLookupError] = React.useState<string | null>(null);
  const prev = seeds.data?.revealed[0];

  const find = async (e: React.FormEvent) => {
    e.preventDefault();
    const s = normaliseBetSearch(g.refPrefix, lookup);
    if (!s) {
      setLookupError(`Use a ${g.noun} reference like ${g.refExample} or a nonce like 418.`);
      return;
    }
    setLooking(true);
    setLookupError(null);
    try {
      const page = await gamesApi.bets<B>(g.slug, 1, 1, { search: s });
      const hit = page.items[0];
      if (!hit) setLookupError(`No ${g.name} ${g.noun} ${s} in your account.`);
      else router.replace(instantVerifyHref(g, hit.id), { scroll: false });
    } catch (err) {
      setLookupError(classifyGameError(err).message);
    } finally {
      setLooking(false);
    }
  };

  const bet = (v.data?.bet as unknown as B | undefined) ?? null;

  return (
    <InstantSubpage
      game={g}
      crumb="Fairness"
      title="Provably fair"
      tab="fairness"
      chips={
        <>
          {prev?.endedAt && (
            <KitChip icon={RefreshCw} className="hidden tablet:inline-flex">
              Seed pair rotated {formatDateTimeUTC(prev.endedAt)}
            </KitChip>
          )}
          <KitChip>DEMO credits · no cash value</KitChip>
          <DemoBadge size="m" />
        </>
      }
      actions={
        <Button variant="secondary" asChild className="min-h-11 tablet:min-h-10" leadingIcon={<History aria-hidden />}>
          <Link href={g.routes.myBets}>My {g.nounPlural}</Link>
        </Button>
      }
    >
      <div className="grid gap-5 laptop:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] tablet:gap-6">
        <div className="flex min-w-0 flex-col gap-5 tablet:gap-6">
          <form onSubmit={(e) => void find(e)} className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:flex-row tablet:items-end tablet:p-5">
            <Field label="Game" className="tablet:w-44">
              <Input size="l" value={g.name} readOnly aria-readonly />
            </Field>
            <Field label={`${cap(g.noun)} reference or nonce`} error={lookupError ?? undefined} className="flex-1">
              <InputGroup size="l">
                <Search aria-hidden className="size-4 text-icon-muted" />
                <InputControl
                  value={lookup}
                  onChange={(e) => {
                    setLookup(e.target.value.slice(0, 16));
                    setLookupError(null);
                  }}
                  placeholder={bet?.ref ?? g.refExample}
                  autoComplete="off"
                  spellCheck={false}
                />
              </InputGroup>
            </Field>
            <Button type="submit" variant="secondary" size="l" loading={looking} className="min-h-12">
              Load {g.noun}
            </Button>
          </form>

          {!betId && !latest.isPending ? (
            <div className={CARD}>
              <CardTitle icon={ShieldCheck} title="Verify a result" />
              <p className="text-body-s text-text-secondary">
                No {g.nounPlural} yet. Play {g.name} and come back — every {g.noun} can be recomputed here from the seeds.
              </p>
              <Button asChild className="w-fit">
                <Link href={g.routes.play}>Play {g.name}</Link>
              </Button>
            </div>
          ) : v.isError ? (
            <div className={CARD} role="alert">
              <CardTitle icon={ShieldCheck} title="Verify a result" />
              <p className="text-body-s text-text-danger">{classifyGameError(v.error).message}</p>
              <Button variant="secondary" size="s" className="w-fit" onClick={() => void v.refetch()}>
                Try again
              </Button>
            </div>
          ) : !v.data ? (
            <Skeleton className="h-[520px] w-full rounded-xl" />
          ) : (
            <>
              <Verifier cfg={cfg} v={v.data} onRevealed={() => void v.refetch()} />
              <OwnTools cfg={cfg} v={v.data} />
            </>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-5 tablet:gap-6">
          <YourSeeds g={g} />
          <StepsCard title={cfg.stepsTitle} steps={cfg.steps(bet, v.data ?? null)} />
        </div>
      </div>
    </InstantSubpage>
  );
}
