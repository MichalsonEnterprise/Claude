'use client';

import '@fontsource-variable/inter';
import './globals.css';

import { GeistMono } from 'geist/font/mono';
import * as React from 'react';

import { ServerErrorContent } from '@/components/status/error-pages';

/**
 * PUB-25 — 500 for a failure of the ROOT layout itself (the only place `error.tsx` cannot catch). It replaces the
 * whole document, so it brings its own <html>/<body> and styles and uses no providers.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  React.useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <html lang="en" className={GeistMono.variable}>
      <body>
        <ServerErrorContent reference={error.digest ?? null} onRetry={reset} />
      </body>
    </html>
  );
}
