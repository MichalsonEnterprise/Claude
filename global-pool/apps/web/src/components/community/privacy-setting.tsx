'use client';

import { publicName, type NameStyle } from '@gp/shared/community';
import { Eye, EyeOff } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Alert } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/sonner';
import { writeErrorText } from '@/lib/api/errors';
import { useCommunityPreferences, useSetCommunityPreferences } from '@/lib/api/community';
import { cn } from '@/lib/utils';

/**
 * "Show me on public boards" (Account → Notification preferences). OFF by default, never pre-checked: nothing is public
 * until the player switches it on, and the choice is saved the moment they make it (no hidden "Save" step). The name style
 * defaults to the masked form; the handle is shown only if the player picks it. Switching off hides the player from every
 * board — Winners Hall rows included — on the next request.
 */
export function PublicBoardsSetting({ handle }: { handle?: string | null }) {
  const q = useCommunityPreferences();
  const save = useSetCommunityPreferences();
  const [error, setError] = React.useState<unknown>(null);

  const apply = (input: { showOnPublicBoards: boolean; nameStyle?: NameStyle }) => {
    setError(null);
    save.mutate(input, {
      onSuccess: (d) =>
        toast({
          type: 'success',
          title: d.showOnPublicBoards
            ? 'You can appear on public boards'
            : 'You are hidden from public boards',
          description: d.showOnPublicBoards
            ? `Shown as ${d.previewName ?? 'a masked name'}.`
            : 'You disappear from the Winners Hall and the leaderboards on their next refresh.',
        }),
      onError: (e) => setError(e),
    });
  };

  const data = q.data;
  const enabled = data?.showOnPublicBoards ?? false;
  const style = data?.nameStyle ?? 'masked';
  const h = handle ?? null;
  const preview = (s: NameStyle) =>
    h ? publicName(h, s) : s === 'handle' ? '@your-handle' : 'y****e';

  return (
    <Card padding="l" className="gap-4" id="public-boards" data-testid="public-boards-setting">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-surface-raised text-icon-muted">
          {enabled ? (
            <Eye aria-hidden className="size-5" />
          ) : (
            <EyeOff aria-hidden className="size-5" />
          )}
        </span>
        <div className="flex flex-col gap-1">
          <h2 className="text-h5">Public boards</h2>
          <p className="text-body-s text-text-secondary">
            The Winners Hall, the leaderboards, the tournament table, Global Pool round, draw and feed pages and
            the Orbit Rush live bets name a player only if they switch this on — it is off by default. Without it,
            your wins and bets show as “Hidden player” (the amount, the time and the proof stay public, without a
            name) and you are not ranked.
          </p>
        </div>
      </div>

      {q.isPending ? (
        <Skeleton className="h-24 rounded-lg" aria-busy="true" />
      ) : q.isError && !data ? (
        <ErrorState
          error={q.error}
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
          what="your board setting"
          variant="inline"
        />
      ) : (
        <>
          <div className="flex min-h-11 items-start gap-3">
            <Switch
              id="show-on-boards"
              checked={enabled}
              disabled={save.isPending}
              onCheckedChange={(v) => apply({ showOnPublicBoards: v })}
              aria-describedby="show-on-boards-help"
              className="mt-0.5"
            />
            <label htmlFor="show-on-boards" className="flex flex-col gap-0.5">
              <span className="text-body-s-strong">Show me on public boards</span>
              <span id="show-on-boards-help" className="text-caption text-text-tertiary">
                {enabled
                  ? 'On — you can be named on the Winners Hall, the leaderboards, round pages and live feeds, and ranked.'
                  : 'Off — no public board, round page, live feed or tournament table names you. Nothing names you until you switch this on.'}
              </span>
            </label>
          </div>

          <fieldset
            className={cn('flex flex-col gap-2', !enabled && 'opacity-60')}
            disabled={!enabled || save.isPending}
          >
            <legend className="mb-1 text-label-m text-text-secondary">How you appear</legend>
            {(
              [
                [
                  'masked',
                  'Masked name',
                  'The default. First and last letter only — the rest is hidden.',
                ],
                ['handle', 'My handle', 'Your chosen handle, exactly as you wrote it.'],
              ] as const
            ).map(([value, title, help]) => (
              <div
                key={value}
                className={cn(
                  'relative flex min-h-11 items-center gap-3 rounded-md border px-3 py-2 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-border-focus',
                  style === value
                    ? 'border-border-brand bg-brand-tint'
                    : 'border-border-default bg-surface-default',
                )}
              >
                <input
                  id={`name-style-${value}`}
                  type="radio"
                  name="name-style"
                  value={value}
                  checked={style === value}
                  aria-describedby={`name-style-${value}-help`}
                  onChange={() => apply({ showOnPublicBoards: true, nameStyle: value })}
                  className="size-4 accent-[var(--color-brand)]"
                />
                <div className="flex min-w-0 flex-1 flex-col">
                  <label
                    htmlFor={`name-style-${value}`}
                    className="text-body-s-strong after:absolute after:inset-0 after:content-['']"
                  >
                    {title} · {preview(value)}
                  </label>
                  <p id={`name-style-${value}-help`} className="text-caption text-text-tertiary">
                    {help}
                  </p>
                </div>
              </div>
            ))}
          </fieldset>

          <p className="text-caption text-text-tertiary" role="status" data-testid="board-preview">
            {enabled
              ? `You appear as ${data?.previewName ?? preview(style)}.`
              : 'You are not named on any public board, round page or live feed.'}{' '}
            Changing this never changes your odds, results or balances. See the{' '}
            <Link href="/winners" className="text-text-brand hover:underline">
              Winners Hall
            </Link>{' '}
            and{' '}
            <Link href="/leaderboard" className="text-text-brand hover:underline">
              leaderboards
            </Link>
            .
          </p>

          {error ? (
            <Alert type="warning" title="Not saved">
              {writeErrorText(
                error,
                'We could not confirm the result — check the switch above before you leave.',
                'your board setting',
              )}
            </Alert>
          ) : null}
        </>
      )}
    </Card>
  );
}
