'use client';

import { isFairGameSlug, sha256Hex } from '@gp/shared/fair';
import { formatDateTimeUTC } from '@gp/shared/format';
import { ArrowLeft, CircleCheck, CircleX, Download, LifeBuoy, LogIn, RefreshCw, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';

import { ShellOverride } from '@/components/shell/shell-overrides';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import {
  classifyGameError,
  gamesApi,
  useBetVerification,
  useGameBets,
  useRotateSeed,
  type BetVerification,
  type GameBetView,
} from '@/lib/api/games';
import { historyApi, saveCsv } from '@/lib/api/rg-history';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

import { CreditsAmount, toneOfNet } from './parts';
import { GAMES_ROUTES } from './registry';
import { RoundTabs, type RoundTab } from './round-parts';
import { SeedLine, shortHash } from './seeds';
import { GameSessionBar } from './session-bar';
import { PromptCard } from './states';
import { useGameGate } from './use-game-gate';
import { useMemberPhase } from './use-member-phase';
import { verifyInBrowser, type BrowserVerification } from './verify';

export interface RoundGameRoutes {
  play: string;
  myBets: string;
  fairness: string;
  details: string;
  /** Fairness page focused on one round (bet id). */
  verify: (betId: string) => string;
}

export const roundRoutes = (slug: string): RoundGameRoutes => ({
  play: `/games/${slug}`,
  myBets: `/games/${slug}/my-bets`,
  fairness: `/games/${slug}/fairness`,
  details: `/games/${slug}/details`,
  verify: (betId) => `/games/${slug}/fairness?bet=${encodeURIComponent(betId)}`,
});

/** Play · My rounds · Fairness · Rules & payouts. */
export function roundTabs(routes: RoundGameRoutes, noun: string, count?: number): RoundTab[] {
  return [
    { id: 'play', label: 'Play', href: routes.play },
    { id: 'my-bets', label: `My ${noun}s`, href: routes.myBets, count },
    { id: 'fairness', label: 'Fairness', href: routes.fairness },
    { id: 'rules', label: 'Rules & payouts', href: routes.details },
  ];
}

/**
 * Frame of a round game's sub-pages (My rounds, Fairness): collapsed sidebar, breadcrumb + title, "Back to game", the GM-01
 * session bar, the tab row, content and the licence line. Members only — a guest gets a sign-in prompt.
 */
export function RoundSubpage({
  slug,
  name,
  noun,
  art,
  routes,
  crumb,
  title,
  chips,
  actions,
  tab,
  guestTitle,
  guestBody,
  children,
}: {
  slug: string;
  name: string;
  noun: string;
  art: React.ReactNode;
  routes: RoundGameRoutes;
  crumb: string;
  title: string;
  chips?: React.ReactNode;
  actions?: React.ReactNode;
  tab: 'my-bets' | 'fairness';
  guestTitle: string;
  guestBody: string;
  children: React.ReactNode;
}) {
  const auth = useAuth();
  const gate = useGameGate();
  const count = useGameBets(slug, 1, 1);
  return (
    <div className="flex flex-col gap-5 tablet:gap-6">
      <ShellOverride collapseSidebar restricted={gate.gate === 'region'} />
      <header className="flex flex-col gap-4 laptop:flex-row laptop:items-center laptop:justify-between">
        <div className="flex min-w-0 items-center gap-4">
          <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg tablet:size-16">{art}</span>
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
                  <Link href={routes.play} className="hover:text-text-primary">
                    {name}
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
            <Link href={routes.play}>Back to game</Link>
          </Button>
        </div>
      </header>

      {gate.gate !== 'guest' && (
        <GameSessionBar data={gate.credits} lossLimit={gate.lossLimit} loading={gate.gate === 'loading'} withdrawals={gate.withdrawals} />
      )}

      <RoundTabs name={name} tabs={roundTabs(routes, noun, count.data?.total)} active={tab} />

      {auth.status === 'guest' ? (
        <div className="flex justify-center py-10">
          <PromptCard
            icon={LogIn}
            title={guestTitle}
            body={guestBody}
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
    </div>
  );
}

/** "Export CSV" of this game's rounds with seeds and nonces (GET /history/game-rounds/export, audited). */
export function ExportRoundsButton({ slug }: { slug: string }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Button
      variant="secondary"
      size="s"
      className="min-h-11 tablet:min-h-8"
      loading={busy}
      leadingIcon={<Download aria-hidden />}
      onClick={() => {
        setBusy(true);
        historyApi
          .exportGameRounds({ game: slug })
          .then((csv) => {
            saveCsv(typeof csv === 'string' ? csv : String(csv), `globalpool_${slug}_${new Date().toISOString().slice(0, 10)}.csv`);
            toast({ type: 'success', title: 'CSV exported', description: 'Seeds and nonces included · DEMO credits (no cash value).' });
          })
          .catch((err: unknown) => toast({ type: 'error', title: 'Could not export', description: classifyGameError(err).message }))
          .finally(() => setBusy(false));
      }}
    >
      Export CSV
    </Button>
  );
}

// ── fairness ────────────────────────────────────────────────────────────────────────────────────

const CARD = 'flex min-w-0 flex-col gap-4 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-5';

function StepRow({ n, title, body, mono, bad = false }: { n: number; title: string; body: React.ReactNode; mono?: string; bad?: boolean }) {
  return (
    <li className="flex gap-3">
      <span
        className={cn(
          'flex size-7 shrink-0 items-center justify-center rounded-full border text-label-s',
          bad ? 'border-border-danger bg-status-danger-tint text-text-danger' : 'border-border-brand bg-brand-tint text-text-brand',
        )}
      >
        {n}
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="flex items-center gap-1.5 text-body-s-strong text-text-primary">
          {title}
          {bad ? <CircleX aria-label="failed" className="size-4 text-text-danger" /> : <CircleCheck aria-label="passed" className="size-4 text-icon-brand" />}
        </p>
        <div className="text-body-s text-text-secondary">{body}</div>
        {mono && (
          <code className="w-fit max-w-full truncate rounded-sm border border-border-subtle bg-bg-secondary px-2.5 py-1.5 font-mono text-mono-s text-text-primary">
            {mono}
          </code>
        )}
      </div>
    </li>
  );
}

function safeSha(s: string): string {
  try {
    return sha256Hex(s);
  } catch {
    return '';
  }
}

export interface RoundDerivationContext {
  v: BetVerification;
  /** The browser's own re-derivation (null until the seed is revealed). */
  check: BrowserVerification | null;
}

/**
 * Verifier of one settled round on the Fairness page: commitment → revealed seed → inputs → result recomputed IN THE BROWSER
 * with `verifyBet()` from @gp/shared/fair (the same code the server settles with). The seeds can be edited ("verify it
 * yourself": an edited seed shows the mismatch). `derivation` draws the game-specific proof (the re-derived mine positions,
 * the card sequence). Nothing here can change a result.
 */
export function RoundVerifier({
  v,
  noun,
  formula,
  describeOutcome,
  derivation,
  onRevealed,
}: {
  v: BetVerification;
  noun: string;
  formula: string;
  describeOutcome: (o: Record<string, unknown>) => string;
  derivation?: (ctx: RoundDerivationContext) => React.ReactNode;
  onRevealed: () => void;
}) {
  const rotate = useRotateSeed(v.verify.game);
  const fromV = () =>
    v.verify.serverSeed ? { serverSeed: v.verify.serverSeed, clientSeed: v.verify.clientSeed, nonce: String(v.verify.nonce) } : null;
  const [edit, setEdit] = React.useState<{ serverSeed: string; clientSeed: string; nonce: string } | null>(fromV);
  React.useEffect(() => {
    setEdit(fromV());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.verify.serverSeed, v.verify.clientSeed, v.verify.nonce]);

  const nonceNum = edit && /^\d{1,9}$/.test(edit.nonce) ? Number(edit.nonce) : null;
  const check = React.useMemo(
    () => (edit && nonceNum !== null ? verifyInBrowser(v, { serverSeed: edit.serverSeed.trim(), clientSeed: edit.clientSeed.trim(), nonce: nonceNum }) : null),
    [v, edit, nonceNum],
  );
  const edited = !!edit && (edit.serverSeed !== v.verify.serverSeed || edit.clientSeed !== v.verify.clientSeed || edit.nonce !== String(v.verify.nonce));
  const ref = v.bet.ref;
  const text = (o: Record<string, unknown> | null | undefined) => (o ? describeOutcome(o) : '—');
  const Noun = noun[0]!.toUpperCase() + noun.slice(1);

  const reveal = async () => {
    try {
      await rotate.mutateAsync(undefined);
      onRevealed();
    } catch (err) {
      toast({ type: 'error', title: 'Could not rotate seeds', description: classifyGameError(err).message });
    }
  };

  if (!v.revealed || !edit) {
    return (
      <div className="flex flex-col gap-5" data-testid="round-verifier" data-state="secret">
        <div className="flex items-start gap-3 rounded-lg border border-status-info bg-status-info-tint p-4">
          <ShieldCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-text-info" />
          <div className="flex flex-col gap-2 text-body-s text-text-primary">
            <p className="text-body-s-strong">The server seed of this pair is still secret.</p>
            <p className="text-text-secondary">
              Rotate your seed pair to reveal it — then this {noun} (and every other {noun} made with the pair) can be recomputed here.
              {` ${Noun}s in play block rotation: finish an open ${noun} first.`}
            </p>
            <Button size="s" variant="secondary" className="min-h-11 w-fit tablet:min-h-8" onClick={() => void reveal()} loading={rotate.isPending} leadingIcon={<RefreshCw aria-hidden />}>
              Rotate seeds & reveal
            </Button>
          </div>
        </div>
        <SeedLine label="Server seed hash (committed before you bet)" value={v.verify.serverSeedHash} />
        <div className="grid grid-cols-2 gap-3">
          <SeedLine label="Client seed" value={v.verify.clientSeed} />
          <SeedLine label="Nonce" value={String(v.verify.nonce)} />
        </div>
        <p className="text-body-s text-text-secondary">Recorded result: {text(v.bet.outcome)}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5" data-testid="round-verifier" data-state={check?.matches ? 'verified' : 'failed'}>
      {check?.matches ? (
        <div role="status" className="flex items-start gap-3 rounded-lg border border-border-brand bg-brand-tint-subtle p-4">
          <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-icon-brand" />
          <div>
            <p className="text-body-s-strong text-text-primary">
              {Noun} {ref} verified
            </p>
            <p className="text-body-s text-text-secondary">
              Recomputed in your browser from the revealed seeds: {text(check.result?.outcome)} — the same as the recorded result.
            </p>
          </div>
        </div>
      ) : (
        <div role="alert" className="flex items-start gap-3 rounded-lg border border-border-danger bg-status-danger-tint p-4">
          <CircleX aria-hidden className="mt-0.5 size-5 shrink-0 text-text-danger" />
          <div className="flex flex-col gap-2">
            <p className="text-body-s-strong text-text-primary">
              The recomputed {noun} doesn’t match the recorded {noun}
            </p>
            <p className="text-body-s text-text-secondary">
              {check?.error
                ? check.error
                : `Most mismatches come from pasting a server seed from another seed pair or changing the nonce. ${ref} used client seed ${v.verify.clientSeed} and nonce ${v.verify.nonce}.`}
            </p>
            <div className="flex flex-wrap gap-2">
              {edited && (
                <Button
                  size="s"
                  variant="secondary"
                  className="min-h-11 tablet:min-h-8"
                  onClick={() => setEdit({ serverSeed: v.verify.serverSeed!, clientSeed: v.verify.clientSeed, nonce: String(v.verify.nonce) })}
                  leadingIcon={<RefreshCw aria-hidden />}
                >
                  Use the seeds from {ref}
                </Button>
              )}
              <Button size="s" variant="ghost" asChild className="min-h-11 tablet:min-h-8">
                <Link href={GAMES_ROUTES.support}>
                  <LifeBuoy aria-hidden />
                  Contact support
                </Link>
              </Button>
            </div>
          </div>
        </div>
      )}

      <ol className="flex flex-col gap-4">
        <StepRow n={1} title="Commitment published" body="Before your bet we showed the SHA-256 hash of the server seed. It has not changed since." mono={shortHash(v.verify.serverSeedHash, 12, 8)} />
        <StepRow
          n={2}
          title="Seed revealed"
          bad={!check?.commitmentValid}
          body={
            check?.commitmentValid
              ? 'Hashing the revealed server seed gives exactly the committed value.'
              : `The server seed hashes to ${shortHash(safeSha(edit.serverSeed))}, not the committed ${shortHash(v.verify.serverSeedHash)}.`
          }
          mono={shortHash(edit.serverSeed, 12, 8)}
        />
        <StepRow n={3} title="Your inputs" body={`Client seed and nonce ${edit.nonce} — ${noun} number ${edit.nonce} with this seed pair (counting from 0).`} mono={`${edit.clientSeed} · ${edit.nonce}`} />
        <StepRow
          n={4}
          title={`${Noun} recomputed`}
          bad={!check?.matches}
          body={
            <>
              {formula} Recorded: {text(v.bet.outcome)}.
            </>
          }
          mono={check?.result ? text(check.result.outcome) : (check?.error ?? '—')}
        />
      </ol>

      {derivation?.({ v, check })}

      {check?.firstBlock && <SeedLine label="HMAC block 0 (hex)" value={check.firstBlock} display={shortHash(check.firstBlock, 16, 8)} />}

      <fieldset className="flex flex-col gap-3 rounded-lg border border-border-subtle p-4">
        <legend className="px-1 text-label-m text-text-secondary">Verify it yourself</legend>
        <Field label="Server seed (revealed)">
          <Input value={edit.serverSeed} onChange={(e) => setEdit({ ...edit, serverSeed: e.target.value })} className="font-mono" spellCheck={false} autoComplete="off" data-testid="verify-server-seed" />
        </Field>
        <div className="grid grid-cols-1 gap-3 tablet:grid-cols-[1fr_120px]">
          <Field label="Client seed">
            <Input value={edit.clientSeed} onChange={(e) => setEdit({ ...edit, clientSeed: e.target.value })} className="font-mono" spellCheck={false} autoComplete="off" />
          </Field>
          <Field label="Nonce" error={nonceNum === null ? 'Whole number' : undefined}>
            <Input value={edit.nonce} inputMode="numeric" onChange={(e) => setEdit({ ...edit, nonce: e.target.value.replace(/\D/g, '') })} className="font-mono" />
          </Field>
        </div>
        <p className="text-caption text-text-tertiary">
          Recomputed with <code className="font-mono">verifyBet()</code> from @gp/shared/fair — the same code the server settles with. API
          check: {v.matches === null ? 'pending' : v.matches ? 'match' : 'mismatch'}.
        </p>
      </fieldset>
    </div>
  );
}

/**
 * Fairness page body: pick a settled round (`?bet=<id>`, the latest ones, or a round reference / nonce), then verify it.
 * Open rounds are not verifiable (their seed is secret and rotation is refused until they finish).
 */
export function RoundFairnessBody({
  slug,
  noun,
  formula,
  describeOutcome,
  derivation,
  explain,
  seeds,
  refExample,
}: {
  slug: string;
  noun: string;
  /** A reference of this game for the search placeholder ("VS-10001"). */
  refExample: string;
  formula: string;
  describeOutcome: (o: Record<string, unknown>) => string;
  derivation?: (ctx: RoundDerivationContext) => React.ReactNode;
  /** "How a round is decided" card. */
  explain: React.ReactNode;
  /** The "Your seeds" card. */
  seeds: React.ReactNode;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const betId = params.get('bet');
  const recent = useGameBets<GameBetView>(slug, 1, 12);
  const phase = useMemberPhase(recent);
  const settled = (recent.data?.items ?? []).filter((b) => b.status === 'settled');
  const [query, setQuery] = React.useState('');
  const [searching, setSearching] = React.useState(false);
  const [notFound, setNotFound] = React.useState<string | null>(null);

  // default to the latest settled round when none is chosen
  const chosen = betId ?? settled[0]?.id ?? null;
  const verification = useBetVerification(chosen);
  const select = (id: string) => router.replace(roundRoutes(slug).verify(id), { scroll: false });

  const find = async () => {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setNotFound(null);
    try {
      const res = await gamesApi.bets<GameBetView>(slug, 1, 5, { search: q });
      const hit = res.items.find((b) => b.status === 'settled');
      if (hit) select(hit.id);
      else setNotFound(res.items.length ? `${res.items[0]!.ref} is still in play — finish it to verify it.` : `No ${noun} matches “${q}”.`);
    } catch (err) {
      setNotFound(classifyGameError(err).message);
    } finally {
      setSearching(false);
    }
  };

  const v = verification.data;
  return (
    <div className="grid gap-5 laptop:grid-cols-[minmax(0,1fr)_400px] tablet:gap-6">
      <div className="flex min-w-0 flex-col gap-5">
        <section className={CARD} aria-label={`Choose a ${noun}`}>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-h5 text-text-primary">Choose a {noun}</h2>
            <DemoBadge size="xs" />
          </div>
          {phase === 'loading' ? (
            <Skeleton className="h-10 w-full" />
          ) : settled.length ? (
            <ul className="no-scrollbar flex gap-2 overflow-x-auto" aria-label={`Your latest ${noun}s`}>
              {settled.map((b) => (
                <li key={b.id}>
                  <button
                    type="button"
                    onClick={() => select(b.id)}
                    aria-pressed={b.id === chosen}
                    className={cn(
                      'inline-flex h-11 items-center gap-2 rounded-full border px-3 text-label-s whitespace-nowrap focus-visible:outline-2 focus-visible:outline-border-focus tablet:h-9',
                      b.id === chosen ? 'border-border-brand bg-brand-tint text-text-brand' : 'border-border-default bg-surface-raised text-text-secondary hover:text-text-primary',
                    )}
                  >
                    {b.win ? <CircleCheck aria-hidden className="size-3.5" /> : <CircleX aria-hidden className="size-3.5 text-text-danger" />}
                    <span className="font-mono">{b.ref}</span>
                    <span className={cn('tabular-nums', toneOfNet(b.net))}>
                      <CreditsAmount value={b.net} signed unit={false} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-s text-text-tertiary">No settled {noun}s yet — play one and come back to verify it.</p>
          )}
          <form
            className="flex flex-col gap-2 tablet:flex-row tablet:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              void find();
            }}
          >
            <Field label={`${noun[0]!.toUpperCase() + noun.slice(1)} ID or nonce`} className="flex-1" error={notFound ?? undefined}>
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`e.g. ${refExample} or 42`} autoComplete="off" data-testid="round-search" />
            </Field>
            <Button type="submit" variant="secondary" className="min-h-11 tablet:min-h-10" loading={searching} disabled={!query.trim()}>
              Load {noun}
            </Button>
          </form>
        </section>

        <section className={CARD} aria-label="Verification">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-h5 text-text-primary">{v ? `Verify ${noun} ${v.bet.ref}` : 'Verification'}</h2>
            {v && (
              <span className="text-caption text-text-tertiary">
                {v.bet.game.name} · nonce {v.verify.nonce} · stake <CreditsAmount value={v.bet.stake} /> · rules {v.verify.rulesVersion} ·{' '}
                {formatDateTimeUTC(v.bet.settledAt ?? v.bet.createdAt)}
              </span>
            )}
          </div>
          {!chosen ? (
            phase === 'guest' ? null : <EmptyState type="no-data" title={`No ${noun} to verify yet`} description={`Settle a ${noun} and it appears here with everything needed to check it.`} />
          ) : verification.isPending ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : verification.isError || !v ? (
            <EmptyState
              type="error"
              title={`Couldn’t load this ${noun}`}
              description={classifyGameError(verification.error).message}
              actions={
                <Button variant="secondary" size="s" onClick={() => void verification.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : !isFairGameSlug(v.verify.game) ? (
            <p role="alert" className="text-body-s text-text-danger">
              Unknown game.
            </p>
          ) : v.bet.status === 'active' ? (
            <p className="text-body-s text-text-secondary">
              {v.bet.ref} is still in play. Its server seed stays secret until the {noun} is settled and you rotate your seeds.
            </p>
          ) : (
            <RoundVerifier v={v} noun={noun} formula={formula} describeOutcome={describeOutcome} derivation={derivation} onRevealed={() => void verification.refetch()} />
          )}
        </section>
      </div>
      <div className="flex min-w-0 flex-col gap-5">
        {seeds}
        {explain}
      </div>
    </div>
  );
}
