/** Types of tablet-checks.mjs (the crawler is plain node; the unit test and the Playwright spec import it through these). */
export const TABLET_MIN: number;
export const TABLET_MAX: number;
export const DEFAULT_LAYOUT_WIDTHS: number[];
export function isTabletWidth(width: number): boolean;

export interface ClippedFinding {
  box: string;
  scrollWidth: number;
  clientWidth: number;
  culprits: { el: string; text: string; over: number }[];
}
export type TableFinding =
  | { kind: 'clipped'; table: string; holder: string; over: number }
  | { kind: 'page-wide'; table: string; over: number }
  | { kind: 'scrolls'; table: string; holder: string; pinned: boolean; focusable: boolean; over: number };
export interface OffscreenFinding {
  el: string;
  text: string;
  right: number;
  left: number;
}
export interface LayoutRaw {
  clipped: ClippedFinding[];
  tables: TableFinding[];
  offscreen: OffscreenFinding[];
  scrollTables?: number;
}
export interface NavInfo {
  sidebarVisible: boolean;
  tabBarVisible: boolean;
  burgerVisible: boolean;
  burgerSize: readonly number[] | null;
  headerHeight: number | null;
  footerColumns?: number | null;
}

/** Runs INSIDE the page (`page.evaluate(layoutProbe)`). */
export function layoutProbe(): LayoutRaw;
/** Runs INSIDE the page (`page.evaluate(navProbe, admin)`). */
export function navProbe(admin: boolean): NavInfo;
export const LAYOUT_BY_DESIGN: { kind: string; url: string; contains: string; why: string }[];
export function classifyLayout(
  raw: LayoutRaw | null | undefined,
  opts?: { url?: string },
): { problems: string[]; advisories: string[] };
export function classifyTabletNav(info: NavInfo | null | undefined, opts: { width: number; admin?: boolean }): string[];
