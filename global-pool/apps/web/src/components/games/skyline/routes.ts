/** Skyline routes (play · My rounds · Fairness) — static routes under app/(app)/games/skyline. */
export const SKYLINE_ROUTES = {
  play: '/games/skyline',
  myRounds: '/games/skyline/my-bets',
  fairness: '/games/skyline/fairness',
  /** Fairness page focused on one round (bet id). */
  verify: (betId: string) => `/games/skyline/fairness?bet=${encodeURIComponent(betId)}`,
  details: '/games/skyline/details',
} as const;
