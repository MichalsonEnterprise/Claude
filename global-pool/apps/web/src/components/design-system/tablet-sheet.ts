/**
 * MOB-12 Tablet (768) behaviour sheet — the data behind the /design-system "Tablet 768" section (Figma board 199:77678, plus
 * the four 768×1024 frames 296:100315 · 296:101496 · 298:102586 · 298:103186). "Every desktop pattern has one documented
 * behaviour at 768 (tablet) and 390 (phone). Tablet keeps desktop components where they fit and swaps the shell; phones
 * switch to mobile patterns."
 *
 * `IMPLEMENTATION` is the honest status of each rule in the code: where it lives and what verifies it. It is checked by
 * test/ds-tablet-mob12.test.tsx (breakpoints, container widths and grid columns come from @gp/tokens) and by the browser
 * spec e2e/ds-tablet.spec.ts at 768.
 */

export type SheetColumn = 'desktop' | 'tablet' | 'mobile';

export interface SheetCell {
  /** Frame label ("Persistent sidebar + top bar"). */
  title: string;
  /** Spec caption under the thumbnail ("1440 · sidebar 240 (72 collapsed on game tables)"). */
  caption: string;
  notes: readonly string[];
}

export interface SheetTopic {
  n: 1 | 2 | 3 | 4;
  title: string;
  summary: string;
  cells: Record<SheetColumn, SheetCell>;
}

export const SHEET_INTRO =
  'Every desktop pattern has one documented behaviour at 768 (tablet) and 390 (phone). Tablet keeps desktop components where they fit and swaps the shell; phones switch to mobile patterns. Use this sheet when building any responsive frame.';

export const SHEET_TOPICS: readonly SheetTopic[] = [
  {
    n: 1,
    title: 'Navigation',
    summary: 'Sidebar → drawer → bottom tab bar. The top bar stays; its contents shrink.',
    cells: {
      desktop: {
        title: 'Persistent sidebar + top bar',
        caption: '1440 · sidebar 240 (72 collapsed on game tables)',
        notes: [
          'Shell/Sidebar Expanded 240 / Collapsed 72, Shell/Topbar Desktop 64 with search, balance + Deposit, network pill, alerts, avatar.',
          'Footer: Shell/Footer Mega Desktop.',
        ],
      },
      tablet: {
        title: 'Off-canvas drawer',
        caption: 'Closed · Menu tapped',
        notes: [
          'Sidebar leaves the layout; the burger opens Shell/Sidebar Expanded (240) as a left drawer over scrim/overlay. Closes on scrim tap, Esc, swipe left or selecting an item.',
          'Top bar 64: burger + logo · search collapses to an icon · balance chip + Deposit · alerts · avatar. Network pill moves into the wallet menu.',
          'No bottom tab bar at 768. Footer: Footer Tablet (2-column link groups).',
        ],
      },
      mobile: {
        title: 'Tab bar + full-screen menu',
        caption: 'Lobby · Menu',
        notes: [
          'Shell/Topbar Mobile 56 + Nav/Mobile Tab Bar 83 (Home · Pool · Games · Wallet · Account) — see MOB-01 / MOB-02.',
          'Menu button opens Shell/Mobile Drawer full-screen. Dashboard, wallet and account sub-navs become horizontally scrolling tabs.',
        ],
      },
    },
  },
  {
    n: 2,
    title: 'Grids & containers',
    summary: '12 → 8 → 4 columns. Tiles keep their 3:4 ratio and span whole columns.',
    cells: {
      desktop: {
        title: '12 columns',
        caption: '1440 · Grid/Desktop 1440 — 12 col · gutter 24 · margin 100',
        notes: [
          'Content column beside the sidebar: 1200 with 32 padding → 1136 (lobby rows, Row/Game Carousel 7-up, 160 × 213 tiles).',
          'Cards: 2-up (560) or 3-up; Draw countdown 360 + hero 760.',
        ],
      },
      tablet: {
        title: '8 columns',
        caption: '768 · Grid/Tablet 768 — 8 col · gutter 16 · margin 32',
        notes: [
          'Container 704 (32 margins). Game tiles span 2 columns → 4-up at ≈ 164 × 219; carousels keep ‹ › plus swipe.',
          'Cards span 4 columns (2-up) or 8 (full); hero banner full width 704 × 220. Side promo cards of the hero carousel are dropped.',
        ],
      },
      mobile: {
        title: '4 columns',
        caption: '390 · Grid/Mobile 390 — 4 col · gutter 16 · margin 16',
        notes: [
          'Container 358 (16 gutters). Tiles 3-up at ≈ 110 × 147 in carousels and grids; cards full width, stacked.',
          'Sticky CTA bar above the tab bar for the primary action (Participate, Place bet, Continue).',
        ],
      },
    },
  },
  {
    n: 3,
    title: 'Tables',
    summary: 'Full table → horizontal scroll with a pinned key column → stacked cards.',
    cells: {
      desktop: {
        title: 'Full table',
        caption: '1440 · Table/Row 1120, sticky header',
        notes: [
          'Table/Toolbar + Table/Row + Pagination Numbered (1–20 of 212). Comfortable 56 / Compact 40 rows; bulk actions only in admin.',
          'Expanded rows and Drawer/Detail for record details.',
        ],
      },
      tablet: {
        title: 'Horizontal scroll, pinned column',
        caption: '768 · first column pinned',
        notes: [
          'Same Table/* components and column min widths; the table scrolls sideways inside its card while the key column (Transaction / Request ID) stays pinned with a border/strong edge and shadow.',
          'Visible scrollbar + a “more columns” chevron button at the right edge; header stays sticky; toolbar wraps to two rows; pagination compacts to ‹ 1–20 of 212 ›.',
        ],
      },
      mobile: {
        title: 'Stacked cards',
        caption: '390 · MOB-10 cards',
        notes: [
          'Each row becomes a card: type + ID and signed amount on line 1, status (icon + label) + network + time on line 2. Tap opens the detail bottom sheet.',
          'Filters in a bottom sheet; “Load 20 more” instead of numbered pages; never a horizontal scroll at 390.',
        ],
      },
    },
  },
  {
    n: 4,
    title: 'Modals & overlays',
    summary: 'Modals stay centred on tablet; on phones they become bottom sheets.',
    cells: {
      desktop: {
        title: 'Centred modal / right drawer',
        caption: '1440 · Modal/Base M 560 over scrim',
        notes: [
          'Modal/Base S 400 · M 560 · L 720, surface/overlay, radius 20, Elevation/4, scrim/overlay; focus trapped, Esc closes (except while a transaction is pending).',
          'Drawer/Detail 480 slides in from the right for record details.',
        ],
      },
      tablet: {
        title: 'Modals stay centred',
        caption: 'Modal M 560 · Detail drawer 480',
        notes: [
          'Modals keep their desktop width and stay centred (M 560 leaves 104 margins); L 720 narrows to 704. Body scrolls inside, header and footer stay pinned.',
          'Drawer/Detail and Drawer/Filter stay 480 from the right; the on-screen keyboard never covers the footer CTA.',
        ],
      },
      mobile: {
        title: 'Bottom sheets',
        caption: 'Sheet/Bottom · Full-height flow',
        notes: [
          'Every modal becomes Sheet/Bottom: full width, top radius 28, grabber, title + close, sticky footer CTA above the home indicator, max 92% height then scrolls inside.',
          'Multi-step money flows (deposit, withdraw, participation) use a full-height sheet with Nav/Stepper Mobile. A pending transaction disables swipe-to-dismiss.',
        ],
      },
    },
  },
];

export const SWITCH_POINTS: readonly { range: string; behaviour: string }[] = [
  { range: '≥ 1280', behaviour: 'Persistent sidebar (240; 72 on game tables) · 12-col grid · tables in full' },
  { range: '768 – 1279', behaviour: 'Sidebar drawer · 8-col grid · pinned-column tables · centred modals' },
  { range: '< 768', behaviour: 'Top bar + bottom tab bar · 4-col grid · stacked cards · bottom sheets' },
];

export type ImplStatus = 'implemented' | 'deviation';

export interface ImplRow {
  rule: string;
  status: ImplStatus;
  where: string;
  /** What verifies it (unit test, crawler probe, browser spec) or why it deviates. */
  note: string;
}

/**
 * What the code does at 768 (verified by the crawler's tablet probe at 768 for every route and role, the unit tests in
 * test/ds-tablet-mob12.test.tsx and the browser spec e2e/ds-tablet.spec.ts).
 */
export const IMPLEMENTATION: readonly ImplRow[] = [
  {
    rule: 'No persistent sidebar at 768 — burger opens the 240 px drawer; closes on scrim tap, Esc, item',
    status: 'implemented',
    where: 'components/shell/app-shell.tsx (drawer below lg 1024), mobile.tsx',
    note: 'Crawler tablet-nav probe on every shell page; e2e drawer open / Esc.',
  },
  {
    rule: 'Top bar 64: burger · logo · search icon · balance + Deposit · alerts · avatar; no bottom tab bar',
    status: 'implemented',
    where: 'components/shell/topbar.tsx, app-shell.tsx',
    note: 'Crawler probe asserts header 56 – 72 px, burger ≥ 44 px, no Primary tab bar; e2e.',
  },
  {
    rule: 'Sidebar is a drawer all the way to 1279 (the sheet’s 768 – 1279 range)',
    status: 'deviation',
    where: 'components/shell/app-shell.tsx',
    note: 'Between 1024 and 1279 the shell shows the 72 px rail (decision #19 / DS-05 laptop frame) instead of a drawer. Not changed: it keeps every page usable beside the rail and was verified at 1280 earlier; 768 – 1023 follows the sheet exactly.',
  },
  {
    rule: 'Tables scroll sideways inside their card with the key column pinned, border/strong edge + shadow, “more columns” chevron, keyboard-reachable scroller',
    status: 'implemented',
    where: 'components/ui/table.tsx (TableContainer), ui/table-scroll.tsx, admin-b/primitives.tsx (ScrollX)',
    note: 'Unit tests for the state model + markup; e2e measures the pinned cell (position: sticky), the edge after scrolling and the chevron; crawler lists any other scrolling table without a pinned column.',
  },
  {
    rule: 'Modules that render stacked cards instead of a table below 1024',
    status: 'deviation',
    where: 'wallet/history, rg-history, community, promotions (useMediaQuery(MQ.lg))',
    note: 'The card pattern (MOB-10) is used from phones up to 1023 in several modules: nothing is clipped or scrolls sideways, but the sheet asks for the table at 768. A product decision per module (cards are easier to read at 768); not changed here.',
  },
  {
    rule: 'Modals keep their desktop width and stay centred; L 720 narrows to the 704 container; body scrolls, header and footer pinned',
    status: 'implemented',
    where: 'components/ui/dialog.tsx',
    note: 'e2e opens the cookie-preferences dialog at 768 and measures it 400 – 704 px wide, horizontally centred, with its last action inside the viewport.',
  },
  {
    rule: 'Content is never clipped, tables never cut off, controls never outside the viewport',
    status: 'implemented',
    where: 'every module',
    note: 'Crawler layout probe (clipped content, tables wider than their card, off-screen controls) over every route and role at 768: see the report.',
  },
];
