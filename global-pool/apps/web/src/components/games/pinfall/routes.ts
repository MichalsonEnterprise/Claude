/** Pinfall routes (play · My balls · Fairness) — static routes under app/(app)/games/pinfall. */
export const PINFALL_ROUTES = {
  play: '/games/pinfall',
  myBalls: '/games/pinfall/my-bets',
  fairness: '/games/pinfall/fairness',
  /** Fairness page focused on one ball (bet id). */
  verify: (betId: string) => `/games/pinfall/fairness?bet=${encodeURIComponent(betId)}`,
  details: '/games/pinfall/details',
} as const;
