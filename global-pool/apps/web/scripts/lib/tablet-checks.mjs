/* global window, document, getComputedStyle -- layoutProbe / navProbe run inside the page (page.evaluate) */
/**
 * Tablet (768) layout probes of the QA crawler (scripts/qa-crawler.mjs) — MOB-12 "Tablet behaviour sheet".
 *
 * The crawler's document-level overflow check (scrollWidth > innerWidth) misses what the sheet is really about: content
 * that is CLIPPED by a container (overflow hidden) so it never reaches the page edge, tables that are wider than their
 * card, controls that sit outside the viewport, and a shell that is not the tablet shell. This module holds
 *   · `layoutProbe` — runs INSIDE the page (`page.evaluate(layoutProbe)`), self-contained, returns raw findings;
 *   · `navProbe`    — runs inside the page on a shell page, returns what the tablet navigation looks like;
 *   · `classifyLayout` / `classifyTabletNav` — PURE: turn raw findings into the problems that decide the exit code, with the
 *     narrow, documented by-design exceptions. Unit-tested in test/ds-tablet-mob12.test.ts.
 *
 * Sheet rules checked (Figma 199:77678): 768 = no persistent sidebar (off-canvas drawer behind a burger), no bottom tab bar,
 * a 64 px top bar; tables stay Table/* — they scroll sideways INSIDE their card (never clipped), key column pinned;
 * modals stay centred; nothing is clipped or off-screen.
 */

/** Widths where the tablet shell applies: `tablet` (768) up to, not including, `lg` (1024) = sidebar drawer. */
export const TABLET_MIN = 768;
export const TABLET_MAX = 1023;
export const isTabletWidth = (w) => w >= TABLET_MIN && w <= TABLET_MAX;

/** Widths the layout probe runs at by default (`LAYOUT_WIDTHS` overrides). */
export const DEFAULT_LAYOUT_WIDTHS = [768];

/**
 * Raw layout findings of the page as it is now. Self-contained (it is serialised into the page): no imports, no closures.
 * Returns { clipped, tables, offscreen } — see classifyLayout for what counts.
 */
export function layoutProbe() {
  const vw = window.innerWidth;
  const out = { clipped: [], tables: [], offscreen: [], scrollTables: 0 };
  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
  };
  const describe = (el) => {
    const cls = String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className)
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 3)
      .join('.');
    const slot = el.getAttribute('data-slot');
    return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${slot ? `[data-slot=${slot}]` : ''}${cls ? `.${cls}` : ''}`;
  };
  const textOf = (el) => (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 70);
  const hiddenOverflow = (s) => s.overflowX === 'hidden' || s.overflowX === 'clip';
  const scrolls = (s) => s.overflowX === 'auto' || s.overflowX === 'scroll';
  const skip = (el) =>
    !!el.closest('.sr-only, [aria-hidden="true"], svg, [hidden], [data-slot="demo-bar"], script, style');

  /** Is there a horizontally scrolling box between `el` (exclusive) and `root` (exclusive)? Then it is not clipped. */
  const insideScroller = (el, root) => {
    for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
      if (scrolls(getComputedStyle(p))) return true;
    }
    return false;
  };

  // ── A · content clipped by an overflow-hidden box ─────────────────────────────────────────────────────────────
  for (const el of document.querySelectorAll('body *')) {
    if (el.clientWidth < 8 || skip(el)) continue;
    const s = getComputedStyle(el);
    if (!hiddenOverflow(s)) continue;
    if (el.scrollWidth - el.clientWidth <= 2) continue;
    if (!isVisible(el)) continue;
    if (s.textOverflow === 'ellipsis') continue; // truncation is the intended look
    const box = el.getBoundingClientRect();
    const culprits = [];
    for (const d of el.querySelectorAll('*')) {
      if (culprits.length >= 3) break;
      if (skip(d) || !isVisible(d)) continue;
      const ds = getComputedStyle(d);
      if (ds.position === 'fixed' || ds.textOverflow === 'ellipsis') continue;
      const r = d.getBoundingClientRect();
      const beyond = r.right > box.right + 2 || r.left < box.left - 2;
      if (!beyond) continue;
      if (insideScroller(d, el)) continue;
      const interactive = d.matches('a[href], button, input, select, textarea, [role="button"], [role="tab"]');
      const hasOwnText = Array.from(d.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
      if (!interactive && !hasOwnText) continue;
      // text that is cut at the edge: the part inside the box is smaller than the element
      culprits.push({ el: describe(d), text: textOf(d), over: Math.round(Math.max(r.right - box.right, box.left - r.left)) });
    }
    if (culprits.length) {
      out.clipped.push({ box: describe(el), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, culprits });
    }
  }

  // ── B · tables wider than their card ──────────────────────────────────────────────────────────────────────────
  for (const t of document.querySelectorAll('table, [role="table"], [role="grid"]')) {
    if (skip(t) || !isVisible(t)) continue;
    const tr = t.getBoundingClientRect();
    let holder = null;
    for (let p = t.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (hiddenOverflow(s) || scrolls(s)) {
        holder = p;
        break;
      }
    }
    if (!holder) {
      if (tr.right > vw + 1) out.tables.push({ kind: 'page-wide', table: describe(t), over: Math.round(tr.right - vw) });
      continue;
    }
    const hr = holder.getBoundingClientRect();
    const hs = getComputedStyle(holder);
    const wider = t.scrollWidth > holder.clientWidth + 2 || tr.right > hr.right + 2;
    if (!wider) continue;
    if (scrolls(hs)) {
      out.scrollTables += 1;
      const firstCell = t.querySelector('tbody tr > :first-child, [role="row"] > :first-child');
      const pinned = !!firstCell && getComputedStyle(firstCell).position === 'sticky';
      out.tables.push({
        kind: 'scrolls',
        table: describe(t),
        holder: describe(holder),
        pinned,
        focusable: holder.tabIndex >= 0,
        over: Math.round(t.scrollWidth - holder.clientWidth),
      });
    } else {
      out.tables.push({ kind: 'clipped', table: describe(t), holder: describe(holder), over: Math.round(t.scrollWidth - holder.clientWidth) });
    }
  }

  // ── C · controls outside the viewport ─────────────────────────────────────────────────────────────────────────
  for (const el of document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="tab"], [role="link"]')) {
    if (skip(el) || !isVisible(el)) continue;
    if (el.matches('a[href="#main"]')) continue;
    const r = el.getBoundingClientRect();
    if (r.right <= vw + 1 && r.left >= -1) continue;
    if (insideScroller(el, document.body)) continue;
    const fixedAncestor = el.closest('[style*="position: fixed"]');
    if (fixedAncestor) continue;
    out.offscreen.push({ el: describe(el), text: textOf(el), right: Math.round(r.right), left: Math.round(r.left) });
  }
  return out;
}

/**
 * What the tablet navigation looks like right now (player shell: Sidebar / Primary; admin: Admin navigation / Admin sections).
 * Self-contained, serialised into the page.
 */
export function navProbe(admin) {
  const vis = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && r.right > 0 && r.left < window.innerWidth;
  };
  const sidebar = document.querySelector(admin ? 'nav[aria-label="Admin navigation"]' : 'aside[aria-label="Sidebar"]');
  const tabBar = document.querySelector(admin ? 'nav[aria-label="Admin sections"]' : 'nav[aria-label="Primary"]');
  const burger = Array.from(
    document.querySelectorAll(
      admin ? 'button[aria-label="Open admin navigation"]' : 'button[aria-label="Open menu"], button[aria-label="Toggle navigation"]',
    ),
  ).find(vis);
  const header = document.querySelector('header');
  const hb = header ? header.getBoundingClientRect() : null;
  const br = burger ? burger.getBoundingClientRect() : null;
  return {
    sidebarVisible: vis(sidebar),
    tabBarVisible: vis(tabBar),
    burgerVisible: !!burger,
    burgerSize: br ? [Math.round(br.width), Math.round(br.height)] : null,
    headerHeight: hb ? Math.round(hb.height) : null,
    footerColumns: (() => {
      const f = document.querySelector('footer');
      if (!f) return null;
      const links = Array.from(f.querySelectorAll('a[href]')).filter(vis);
      const lefts = new Set(links.map((a) => Math.round(a.getBoundingClientRect().left / 8)));
      return lefts.size;
    })(),
  };
}

// ── pure classification ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * By-design exceptions, ONE narrow rule at a time (never a page as a whole). Each entry names the page pattern, the finding
 * kind, a substring the finding must contain and WHY it is intended. Keep it short: a new entry needs a reason a reviewer accepts.
 */
export const LAYOUT_BY_DESIGN = [];

const excused = (url, kind, text) =>
  LAYOUT_BY_DESIGN.some((r) => r.kind === kind && new RegExp(r.url).test(url) && text.includes(r.contains));

/**
 * Raw layout findings → problems. A problem is: content clipped by a hidden-overflow box, a table clipped by its card (instead
 * of scrolling inside it), a table wider than the page without a scroller, a control outside the viewport. A table that scrolls
 * inside its card is correct; it is reported as `advisories` when its key column is not pinned or the scroller cannot be reached
 * with the keyboard (the sheet asks for both).
 */
export function classifyLayout(raw, { url = '' } = {}) {
  const problems = [];
  const advisories = [];
  for (const c of raw?.clipped ?? []) {
    const text = `${c.box} ${c.culprits.map((x) => `${x.el} ${x.text}`).join(' ')}`;
    if (excused(url, 'clipped', text)) continue;
    problems.push(
      `clipped content: ${c.box} (scrollWidth ${c.scrollWidth} > clientWidth ${c.clientWidth}) hides ${c.culprits
        .map((x) => `"${x.text || x.el}" by ${x.over}px`)
        .join(', ')}`,
    );
  }
  for (const t of raw?.tables ?? []) {
    if (t.kind === 'clipped') {
      if (excused(url, 'table', `${t.table} ${t.holder}`)) continue;
      problems.push(`table clipped by its card (${t.holder} hides ${t.over}px of ${t.table}) — it must scroll sideways inside the card`);
    } else if (t.kind === 'page-wide') {
      problems.push(`table wider than the page by ${t.over}px: ${t.table}`);
    } else if (t.kind === 'scrolls') {
      if (!t.pinned) advisories.push(`scrolling table without a pinned key column: ${t.table} in ${t.holder} (${t.over}px to scroll)`);
      if (!t.focusable) advisories.push(`scrolling table cannot be reached with the keyboard: ${t.holder}`);
    }
  }
  for (const o of raw?.offscreen ?? []) {
    if (excused(url, 'offscreen', `${o.el} ${o.text}`)) continue;
    problems.push(`control outside the viewport: ${o.el} "${o.text}" (left ${o.left}, right ${o.right})`);
  }
  return { problems, advisories };
}

/**
 * Tablet navigation rules of the sheet for one shell page. `info` = navProbe(admin). Returns the list of violated rules.
 * Only meaningful at 768 – 1023 px; outside that range nothing is asserted.
 */
export function classifyTabletNav(info, { width }) {
  if (!isTabletWidth(width) || !info) return [];
  const out = [];
  if (info.sidebarVisible) out.push('a persistent sidebar is visible — at 768 the sidebar must be an off-canvas drawer behind the burger');
  if (info.tabBarVisible) out.push('the bottom tab bar is visible — it exists below 768 only');
  if (!info.burgerVisible) out.push('no visible burger button to open the navigation drawer');
  else if (info.burgerSize && (info.burgerSize[0] < 44 || info.burgerSize[1] < 44))
    out.push(`the burger is ${info.burgerSize[0]}×${info.burgerSize[1]} px — touch targets are at least 44×44`);
  if (info.headerHeight !== null && (info.headerHeight < 56 || info.headerHeight > 72))
    out.push(`the top bar is ${info.headerHeight} px high (the tablet top bar is 64)`);
  return out;
}
