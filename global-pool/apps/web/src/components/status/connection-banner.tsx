'use client';

import { formatTimeUTC } from '@gp/shared/format';
import * as React from 'react';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/sonner';
import { onApiReachability } from '@/lib/api/transport';

export interface ConnectionState {
  unreachable: boolean;
  offline: boolean;
  retry: () => void;
  retrying: boolean;
}

/**
 * Time of the last answer this tab got from the API (any response counts), or null when none arrived yet. Kept in a ref
 * (no re-render per response) and read when the banner shows, to say which time the figures on screen are from.
 */
export function useLastReachableAt(): React.RefObject<Date | null> {
  const ref = React.useRef<Date | null>(null);
  React.useEffect(
    () =>
      onApiReachability((reachable) => {
        if (reachable) ref.current = new Date();
      }),
    [],
  );
  return ref;
}

/** Copy of the banner (pure — unit-tested). */
export function connectionCopy(state: Pick<ConnectionState, 'offline'>, lastAnswerAt: Date | null) {
  return {
    title: state.offline ? 'You’re offline' : 'Can’t reach GLOBAL POOL right now',
    body:
      (lastAnswerAt
        ? `Figures on this page are from ${formatTimeUTC(lastAnswerAt)} and may be out of date. `
        : 'Figures on this page may be out of date. ') +
      'Check your internet connection. Entries, bets and withdrawals can’t go through until you’re back — if a request was in flight, check your history before you try again. Your balance and entries are safe.',
  };
}

/**
 * ERR-04 (04.5 offline / 04.6 back online) and ERR-02 connection banner: pinned under the top bar on every page
 * while the API can't be reached or the browser is offline. Not dismissible while it applies; "Try again" re-runs the
 * queries that failed. When the connection comes back a toast says so and when the data was refreshed. (The browser
 * itself retries the connection — this build does not claim an automatic back-off.)
 */
export function ConnectionBanner({ connection }: { connection?: ConnectionState }) {
  const lastAnswerRef = useLastReachableAt();
  const down = Boolean(connection?.unreachable);
  const wasDown = React.useRef(false);
  React.useEffect(() => {
    if (down) {
      wasDown.current = true;
      return;
    }
    if (wasDown.current) {
      wasDown.current = false;
      toast({
        type: 'success',
        title: 'Back online',
        description: `Live data refreshed at ${formatTimeUTC(new Date())}. If a purchase or withdrawal was in flight when the connection dropped, check your history before you try again.`,
      });
    }
  }, [down]);
  if (!connection?.unreachable) return null;
  const copy = connectionCopy(connection, lastAnswerRef.current);
  return (
    <Alert
      type="warning"
      layout="full"
      data-testid="connection-banner"
      title={copy.title}
      actions={
        <Button size="s" variant="secondary" onClick={connection.retry} loading={connection.retrying}>
          Try again
        </Button>
      }
    >
      {copy.body}
    </Alert>
  );
}
