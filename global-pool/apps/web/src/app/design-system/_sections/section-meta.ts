/** Heading data of the five HEAVY catalogue sections (motion, charts, game components, user and admin components): light, so the server page can render their anchors and headings without importing the specimens. */
export const DEFERRED_SECTIONS = {
  'motion': {
    id: 'motion',
    title: "Motion (DS-07)",
    description:
      "Motion explains what changed — it never pressures. Durations and easings live in the Motion token collection (motion/duration/*, motion/ease/*). Every animation reflects a real event and has a reduced-motion fallback.",
  },
  'charts': {
    id: 'charts',
    title: "Charts (CMP-11)",
    description:
      "Chart/Line-Area, Bar, Donut, Sparkline, Multiplier Curve, Heat Strip, Histogram, Gauge, Progress Ring, Timeline, Tooltip and Legend. One chart language (see DS-08): tokens chart/series-n, 2px marks, 1px solid grid, legend + direct labels, tooltip on hover AND keyboard focus, a table view behind the line, bar and histogram charts (the donut, gauge, ring, timeline, heat strip and multiplier curve print every value as visible text beside the mark), Badge/DEMO in every header, and the same five states everywhere.",
  },
  'game-components': {
    id: 'game-components',
    title: "Game components (CMP-15)",
    description:
      "Per-game component sets for roulette, crash, dice, coinflip and cards. Real game parts where they exist, spec-level components where a part lives inside a page. Games run on DEMO credits — no cash value, fees 0.00 — and every outcome comes from the shared provably-fair maths.",
  },
  'user-components': {
    id: 'user-components',
    title: "User components (CMP-16)",
    description:
      "KYC status chip, two-factor status, device and session rows, notification item. Statuses always pair an icon with a word; destructive actions (Revoke) are never the only choice on a flagged device; every row can be used with a keyboard.",
  },
  'admin-components': {
    id: 'admin-components',
    title: "Admin components (CMP-17)",
    description:
      "Admin building blocks for the operations console. Controlled operations only: no component offers result editing, winner selection, arbitrary payouts, ledger edits or balance adjustments.",
  },
} as const;

export type DeferredSectionId = keyof typeof DEFERRED_SECTIONS;
