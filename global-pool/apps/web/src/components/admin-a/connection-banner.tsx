'use client';

/**
 * The admin console's own "connection lost" banner (wave-3 verify2 truth#13). The player shell has one
 * (`status/connection-banner`), but its copy talks about entries, bets and balances. This says what matters to an admin: the
 * figures on screen may be old, and a decision that was in flight may have been recorded — check the request list or the
 * audit log before sending it again. Shown while the browser is offline or the API answers nothing; "Try again" re-runs the
 * queries that failed. It is not dismissible while it applies.
 */
import { formatTimeUTC } from '@gp/shared/format';
import * as React from 'react';

import { useLastReachableAt } from '@/components/status/connection-banner';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useApiConnectivity } from '@/lib/api/connectivity';

/** Copy of the banner (pure — unit-tested). */
export function adminConnectionCopy(offline: boolean, lastAnswerAt: Date | null) {
  return {
    title: offline ? 'You are offline' : 'The API is not answering',
    body:
      (lastAnswerAt
        ? `Figures on this page are from ${formatTimeUTC(lastAnswerAt)} and may be out of date. `
        : 'Figures on this page may be out of date. ') +
      'Decisions can’t be sent until the connection is back. If a request was in flight, check the request list or the audit log before you send it again.',
  };
}

export function AdminConnectionBanner() {
  const connection = useApiConnectivity();
  const lastAnswer = useLastReachableAt();
  if (!connection.unreachable) return null;
  const copy = adminConnectionCopy(connection.offline, lastAnswer.current);
  return (
    <Alert
      type="warning"
      layout="full"
      data-testid="admin-connection-banner"
      title={copy.title}
      actions={
        <Button
          size="s"
          variant="secondary"
          className="max-tablet:min-h-11"
          onClick={connection.retry}
          loading={connection.retrying}
        >
          Try again
        </Button>
      }
    >
      {copy.body}
    </Alert>
  );
}
