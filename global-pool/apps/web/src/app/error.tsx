'use client';

import { useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import { ServerErrorContent } from '@/components/status/error-pages';

/**
 * PUB-25 — 500. Error boundary for every route below the root layout. Standalone on purpose (no shell): when the
 * failure came from the shell itself, rendering it again would only throw again. `error.digest` is the id the server
 * logged for this failure — the player's reference for support.
 */
export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const queryClient = useQueryClient();
  React.useEffect(() => {
    // The message is never shown (it can contain internals); it stays in the browser console for debugging.
    console.error(error);
  }, [error]);
  return (
    <ServerErrorContent
      reference={error.digest ?? null}
      onRetry={() => {
        // A render crash can come from a bad cached response: drop the cache so Try again starts from fresh data.
        queryClient.clear();
        reset();
      }}
    />
  );
}
