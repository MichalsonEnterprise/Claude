'use client';

import * as React from 'react';

import { shouldResetOnOpen } from './reason-logic';

/**
 * Runs `onOpen` ONLY when `open` goes from false to true (and once on a mount that is already open) — never because
 * query data, an `initial…` prop or an array a parent rebuilt changed identity. A dialog that re-initialised its form on a
 * data dependency threw away a typed reason, the authenticator code and the chosen game whenever the page refreshed
 * (wave-3 verify3 runner#0). `onOpen` may close over fresh props: the latest one is called.
 */
export function useResetOnOpen(open: boolean, onOpen: () => void): void {
  const latest = React.useRef(onOpen);
  React.useEffect(() => {
    latest.current = onOpen;
  });
  const was = React.useRef(false);
  React.useEffect(() => {
    if (shouldResetOnOpen(was.current, open)) latest.current();
    was.current = open;
  }, [open]);
}
