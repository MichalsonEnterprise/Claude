/** Pool Keno routes (play · My draws · Fairness) — static routes under app/(app)/games/pool-keno. */
export const KENO_ROUTES = {
  play: '/games/pool-keno',
  myDraws: '/games/pool-keno/my-bets',
  fairness: '/games/pool-keno/fairness',
  /** Fairness page focused on one draw (bet id). */
  verify: (betId: string) => `/games/pool-keno/fairness?bet=${encodeURIComponent(betId)}`,
  details: '/games/pool-keno/details',
} as const;
