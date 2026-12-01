/** Game Management sections (ADM-G1…G7). `/admin/games` is the list; every other section is its own page. */
export interface GamesTab {
  href: string;
  label: string;
  /** Pages under this prefix keep the tab active. */
  prefix?: boolean;
}

export const GAMES_TABS: readonly GamesTab[] = [
  { href: '/admin/games', label: 'Games list' },
  { href: '/admin/games/config', label: 'Configuration', prefix: true },
  { href: '/admin/games/status', label: 'Game status' },
  { href: '/admin/games/stats', label: 'Statistics' },
  { href: '/admin/games/rounds', label: 'Round management' },
  { href: '/admin/games/history', label: 'Game history' },
  { href: '/admin/games/pf-logs', label: 'Provably fair logs' },
];

/** Sidebar children of the Game Management group (same order / hrefs as the tabs). */
export const GAMES_SIDEBAR_CHILDREN = GAMES_TABS.map((t) => ({ label: t.label, href: t.href }));
