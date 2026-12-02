/**
 * Attributes of a sideways-scrolling specimen box: a named, focusable region (WCAG 2.1.1 — a keyboard user can scroll it).
 * The catalogue's wide tables always overflow on a phone, so the box is always a tab stop. Plain data (no hooks), so server
 * components can spread it (`ui/scroll-region` is a client module).
 */
export const regionAttrs = (label: string) => ({ tabIndex: 0 as const, role: 'region' as const, 'aria-label': label });
