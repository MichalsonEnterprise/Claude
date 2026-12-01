/**
 * Marketing copy scanner (M6 "prohibited terms"), pure and shared by the web form and the API.
 *
 * The scan runs on a NORMALISED form of the text, never on the raw string (verify wave 3, truth#4): an author can otherwise
 * slip "Risk  free", "Risk free" (no-break space), "Risk‑free" (non-breaking hyphen), "Risk—free", a zero-width space, a
 * Cyrillic "і", full-width letters or "r1sk free" past a literal regex. Normalisation = NFKD + lower case, combining marks
 * and invisible format characters removed (zero-width, soft hyphen, bidi marks), look-alike letters folded to Latin
 * (Cyrillic / Greek / dotless i …), every dash / hyphen / underscore / no-break or exotic space run turned into ONE space,
 * a separator dot / slash / star between two letters turned into a space, runs of single letters re-joined ("r i s k"), and
 * leetspeak digits / symbols inside a word read as letters (0→o, 1→i or l, 3→e, 4→a, 5→s, 7→t, @→a, $→s).
 *
 * HONEST LIMIT: a word list can never prove copy is clean. The scan is ADVISORY; the compliance reviewer's checklist
 * ("No prohibited claims …") stays the control, and a scan with no match is shown as "no match", never as "verified".
 */

export interface CopyRule {
  /** Stable id (tests, audit metadata). */
  id: string;
  /** Matched against the NORMALISED text (lower case, single spaces, straight apostrophes). */
  re: RegExp;
  title: string;
  detail: string;
  /**
   * Wording that is only misleading when nothing real stands behind it ("ends tonight", "limited time"): blocking unless the
   * version carries a real end time, then a warning to check the wording against that time.
   */
  pressure?: boolean;
  /** The wording claims a countdown restarts / loops (reported as "looping timer" only when a countdown field is set). */
  loops?: boolean;
}

// ── normalisation ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Look-alike letters (after lower-casing) → the Latin letter they imitate. */
const CONFUSABLES: Readonly<Record<string, string>> = {
  // Cyrillic
  а: 'a', в: 'b', г: 'r', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', п: 'n', р: 'p', с: 'c', т: 't', у: 'y', х: 'x',
  ѕ: 's', і: 'i', ї: 'i', ј: 'j', һ: 'h', ԁ: 'd', ԛ: 'q', ԝ: 'w', ѵ: 'v', ӏ: 'l', ь: 'b', ѡ: 'w',
  // Greek
  α: 'a', β: 'b', γ: 'y', ε: 'e', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ω: 'w', η: 'n', μ: 'u',
  ς: 's', ϲ: 'c', ϳ: 'j',
  // Latin look-alikes the NFKD pass leaves alone
  ı: 'i', ɑ: 'a', ɡ: 'g', ɩ: 'i', ǀ: 'l', ø: 'o', đ: 'd', ł: 'l', ʀ: 'r', ᴄ: 'c', ᴇ: 'e', ᴋ: 'k', ᴍ: 'm', ᴏ: 'o', ᴘ: 'p',
  ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ᴢ: 'z',
};
const CONFUSABLE_RE = new RegExp(`[${Object.keys(CONFUSABLES).join('')}]`, 'gu');

const LEET: Readonly<Record<string, string>> = { '0': 'o', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's' };

/** Joins runs of four or more single letters separated by one space ("r i s k  f r e e" → "risk free"). */
const SINGLE_LETTER_RUN = /(?<![\p{L}\p{N}'])(?:\p{L} ){3,}\p{L}(?![\p{L}\p{N}'])/gu;

function foldBase(raw: string): string {
  let s = raw.normalize('NFKD').toLowerCase();
  // combining marks (accents, strike-throughs) and invisible format characters (zero-width space / joiner, soft hyphen,
  // word joiner, BOM, bidi marks) are removed, so a word with a zero-width space inside it and a word struck through with combining marks read as "risk"
  s = s.replace(/[\p{M}\p{Cf}]/gu, '');
  s = s.replace(/[‘’ʼ´`′]/gu, "'");
  s = s.replace(CONFUSABLE_RE, (ch) => CONFUSABLES[ch] ?? ch);
  // every dash / hyphen / minus / underscore becomes a space; so does a separator between two letters ("risk.free", "risk/free")
  s = s.replace(/[\p{Pd}−⁃﹣－_]+/gu, ' ');
  s = s.replace(/(?<=\p{L})[.*/\\|+~^]+(?=\p{L})/gu, ' ');
  // all spaces (no-break, thin, ideographic, line breaks, tabs …) collapse to one
  s = s.replace(/[\p{Z}\s]+/gu, ' ').trim();
  return s.replace(SINGLE_LETTER_RUN, (m) => m.replaceAll(' ', ''));
}

/** Leetspeak applied token by token, only to tokens that also contain a letter ("r1sk", never "100%" or "4 free"). */
function leet(s: string, one: 'i' | 'l'): string {
  return s
    .split(' ')
    .map((tok) => {
      if (!/\p{L}/u.test(tok) || !/[013457@$!]/u.test(tok)) return tok;
      return tok
        .replace(/(?<=\p{L})!(?=\p{L})/gu, 'i')
        .replace(/[03457@$]/gu, (c) => LEET[c] ?? c)
        .replace(/1/gu, one);
    })
    .join(' ');
}

/** The text as the rules see it: the plain fold plus the two leetspeak readings (1 as "i" and 1 as "l"). Unique, never empty. */
export function normalizedVariants(raw: string): string[] {
  const base = foldBase(raw);
  const out = new Set<string>([base]);
  if (/[\p{L}]/u.test(base) && /[013457@$!]/u.test(base)) {
    out.add(foldBase(leet(base, 'i')));
    out.add(foldBase(leet(base, 'l')));
  }
  return [...out].filter((v) => v.length > 0);
}

/** The fold used for display and tests: the plain reading (no leetspeak). */
export const normalizeCopy = (raw: string): string => foldBase(raw);

// ── rules ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Copy that may never appear in promotional or service content. The titles of the first four rules are part of the review
 * vocabulary (tests, audit trail): do not rename them.
 */
export const PROHIBITED_RULES: readonly CopyRule[] = [
  {
    id: 'risk_free',
    re: /\b(?:risk ?free|risk ?less|(?:no|zero|nil|without|0|free of|free from) ?risks?|no downside)\b/,
    title: 'Misleading claim: “risk-free”',
    detail: 'Play always carries risk and bonus funds carry wagering requirements. “No risk”, “zero risk” and “risk-less” are the same claim.',
  },
  {
    id: 'guaranteed_win',
    re: /\bguarantee(?:d|s|ing)?\b|\b(?:sure|safe) ?(?:win|wins|thing|bet|bets)\b|\bcan ?(?:'t|t|not) ?lose\b|\bnever (?:lose|losing)\b|\bno way to lose\b|\bimpossible to lose\b|\bwin every\b|\balways (?:win|wins|winning)\b|\bcertain (?:win|wins|victory)\b|\b(?:win|victory) is certain\b|\b100 ?% ?(?:win|wins|winning|guaranteed|certain|safe)\b|\bwin 100 ?%/,
    title: 'Prohibited claim: guaranteed wins',
    detail: 'Outcomes are random and provably fair; no win can be promised, and “sure thing”, “can’t lose” or “100% win” are promises.',
  },
  {
    id: 'loss_chasing',
    re: new RegExp(
      [
        String.raw`\bbad luck\b`,
        String.raw`\bdown on your luck\b`,
        String.raw`\b(?:your )?luck (?:will|is about to|is going to|is gonna|could|can|may|might|has to) (?:change|turn)\b`,
        String.raw`\bturn (?:it|things|your luck|your bad luck|the tables) around\b`,
        String.raw`\byou'?re due\b|\bdue (?:for )?a win\b`,
        String.raw`\bnear ?miss\b`,
        String.raw`\bone more (?:bet|spin|round|try|go|hand|game)\b`,
        String.raw`\bwin(?:ning)? (?:(?:it|them|that|your (?:money|losses|loss|stake|balance)) )?back\b`,
        String.raw`\b(?:get|take|claw|earn|make) (?:it|them|that|your (?:money|losses|loss|stake|balance)) back\b`,
        String.raw`\bmake up (?:for )?(?:[a-z']+ ){0,3}(?:losses|loss)\b`,
        String.raw`\brecover(?:ing)? (?:your |the |those )?(?:losses|loss)\b|\brecoup\b`,
        String.raw`\bchas(?:e|ing) (?:(?:your|the|those) )?(?:losses|loss)\b|\bchase the\b`,
        String.raw`\b(?:after|following) (?:a|an|your|every|each|that|any) (?:loss|losses|losing)\b`,
        String.raw`\blost (?:a|your|the|that|another) (?:round|bet|game|spin|hand|stake|money)\b`,
        String.raw`\b(?:loss|losses|lost|losing)\b.{0,40}\b(?:reload|top up|deposit (?:again|now|more|today)|try again|play on|play again|go again|keep playing)\b`,
        String.raw`\b(?:reload|top up|deposit (?:again|now|more|today)|try again|play on|play again|go again|keep playing)\b.{0,40}\b(?:loss|losses|lost|losing)\b`,
      ].join('|'),
    ),
    title: 'Loss-chasing language',
    detail: 'Copy must not encourage players to win losses back, to reload after a loss or to play on after a loss.',
  },
  {
    id: 'fake_urgency_loop',
    re: /\brestarts? every\b|\bresets? every\b|\bcountdown (?:that )?(?:restarts|resets|loops|never ends)\b|\bloops?\b|\bon repeat\b/,
    title: 'Fake urgency',
    detail: 'Countdowns count to the real end time and never restart; no scarcity or pressure wording.',
    loops: true,
  },
  {
    id: 'fake_urgency',
    re: /\bhurry\b|\blast chance\b|\bdon'?t miss (?:out|it)\b|\bonly (?:a )?(?:few|\d+) (?:left|spots?|places?|remaining|seats?)\b|\bact (?:now|fast|quickly|today)\b|\bbefore it'?s gone\b|\bgone (?:soon|forever)\b|\brunning out\b|\bnow or never\b|\bfinal call\b|\bdon'?t wait\b/,
    title: 'Fake urgency',
    detail: 'Countdowns count to the real end time and never restart; no scarcity or pressure wording. “Only N left” is allowed only when the server publishes that number.',
  },
  {
    id: 'time_pressure',
    re: /\blimited (?:time|offer)\b|\btoday only\b|\bends (?:soon|tonight|today|tomorrow|shortly)\b|\bending soon\b|\bwhile (?:it|they|stocks?|supplies) lasts?\b|\bfinal (?:hours?|minutes?|days?)\b|\blast (?:day|days|hours?)\b|\bexpires? (?:soon|today|tonight)\b/,
    title: 'Fake urgency',
    detail: 'Time-pressure wording is only truthful when the version carries a real end time. Without one it is blocked; with one, check the wording against that time.',
    pressure: true,
  },
  {
    id: 'geo_bypass',
    re: /\bvpn\b|\bproxy\b|\bbypass\b|\bwork ?arounds?\b|\bmirror (?:site|link|domain|page)s?\b|\balternative (?:link|domain|site|address)(?:es|s)?\b|\bunblock(?:ed|ing)?\b|\b(?:hide|mask|change|fake|spoof) your (?:location|ip|country|region)\b|\bget around (?:the )?(?:block|restriction|ban)s?\b/,
    title: 'Geo-restriction bypass wording',
    detail: 'No wording that hints at avoiding a regional restriction.',
  },
  {
    id: 'odds_claim',
    re: /\bbeat the (?:house|odds|casino)\b|\b(?:better|higher|improved|best) (?:odds|winning chances?|chances of winning)\b|\bwin rate\b|\bimprove your odds\b/,
    title: 'Odds or win-rate claim',
    detail: 'Promotions never change odds, house edge or outcomes, and cannot imply that they do.',
  },
  {
    id: 'money_claim',
    re: /\b(?:easy|quick|fast|free) money\b|\bget rich\b|\b(?:double|triple|quadruple|multiply) your\b|\bpassive income\b|\bfinancial freedom\b|\bquit your (?:day )?job\b/,
    title: 'Money-making claim',
    detail: 'Play is entertainment with DEMO credits: copy must not promise income, easy money or a multiplied balance.',
  },
];

export interface CopyHit {
  rule: CopyRule;
  /** The matched text of the NORMALISED reading (what the rule saw). */
  match: string;
  /** false for pressure wording that stands behind a real end time. */
  blocking: boolean;
}

/** Every rule that matches `value` in any normalised reading, once per rule. */
export function scanCopy(value: string, opts: { realEnd?: boolean } = {}): CopyHit[] {
  const variants = normalizedVariants(value);
  const hits: CopyHit[] = [];
  for (const rule of PROHIBITED_RULES) {
    for (const v of variants) {
      const m = rule.re.exec(v);
      if (m) {
        hits.push({ rule, match: m[0], blocking: !(rule.pressure && opts.realEnd) });
        break;
      }
    }
  }
  return hits;
}

// ── service-notice wording and links ─────────────────────────────────────────────────────────────────────────────────

/**
 * Offer / call-to-action wording that does not belong in a service notice (an announcement is not promotional). Matched on
 * the same normalised readings as the rules above ("b0nus", "bo-nus" and "Jump  in" are caught as well).
 */
export const OFFER_RE =
  /\b(?:bonus(?:es)?|offers?|promo(?:tions?)?|deposit (?:now|today|again|and)|top up|reload|claim|rewards?|cashback|rakeback|free (?:spins?|credits?|bets?|chips?|gift)|prize pool|jackpot|tournament|vip|gift|lucky|try your luck|jump in|play (?:now|today|on|again)|bet now|spin now)\b/;

/** The offer words found in a notice text (normalised readings), or null. */
export function offerWording(value: string): string | null {
  for (const v of normalizedVariants(value)) {
    const m = OFFER_RE.exec(v);
    if (m) return m[0];
  }
  return null;
}

/**
 * Where a service notice may link: informational pages only. A notice can never point at a game, the pool, the deposit page
 * or a promotion (those would make it an advertisement that also reaches self-excluded players). Exact paths or a folder.
 */
export const ANNOUNCEMENT_LINK_PATHS = [
  '/status',
  '/maintenance',
  '/support',
  '/security',
  '/faq',
  '/contact',
  '/about',
  '/official-channels',
  '/how-it-works',
  '/provably-fair',
  '/responsible-gaming',
  '/account/notifications',
  '/account/security',
] as const;
export const ANNOUNCEMENT_LINK_FOLDERS = ['/legal/', '/responsible-gaming/'] as const;

/** The path part of a same-site link (query and fragment removed, trailing slash removed). */
export function linkPathname(href: string): string {
  const path = (href.split(/[?#]/u, 1)[0] ?? '').replace(/\/+$/u, '');
  return path === '' ? '/' : path;
}

/** true when `href` is an informational page a service notice may link to. */
export function isAnnouncementLinkAllowed(href: string): boolean {
  const path = linkPathname(href).toLowerCase();
  return (
    (ANNOUNCEMENT_LINK_PATHS as readonly string[]).includes(path) ||
    ANNOUNCEMENT_LINK_FOLDERS.some((f) => path.startsWith(f) && path.length > f.length)
  );
}
export const ANNOUNCEMENT_LINK_HELP =
  'A service notice may only link to an informational page: /status, /maintenance, /support, /security, /legal/…, /responsible-gaming, /account/notifications. Never a game, the pool, deposits or a promotion.';
