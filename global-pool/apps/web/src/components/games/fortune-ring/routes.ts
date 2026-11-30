/** Fortune Ring routes (play · My spins · Fairness) — static routes under app/(app)/games/fortune-ring. */
export const RING_ROUTES = {
  play: '/games/fortune-ring',
  mySpins: '/games/fortune-ring/my-bets',
  fairness: '/games/fortune-ring/fairness',
  /** Fairness page focused on one spin (bet id). */
  verify: (betId: string) => `/games/fortune-ring/fairness?bet=${encodeURIComponent(betId)}`,
  details: '/games/fortune-ring/details',
} as const;
