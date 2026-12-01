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
  /**
   * Ordinary service wording ("Guaranteed delivery of your monthly statement", "Hurry up and check your inbox", "Limited time
   * maintenance window") reads like promotional pressure to a word list. A rule with this flag is skipped when the text is
   * service copy: it names a service topic (maintenance, statement, inbox, limits …) and nothing about winning, bonuses,
   * offers, deposits or play, or the content is a service notice (announcement) without that promotional context.
   */
  serviceExempt?: boolean;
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

/** Words that make a sentence PROMOTIONAL or about outcomes: a service exemption never applies next to one of them. */
const PROMO_CONTEXT_RE =
  /\b(?:wins?|winning|winners?|won|lose|losing|loss|losses|bets?|betting|bonus(?:es)?|promo(?:tions?)?|offers?|rewards?|cashback|rakeback|prizes?|jackpot|free (?:spins?|credits?|bets?|chips?)|deposit (?:now|today|again|more|bonus|match)|play(?:ing)? (?:now|today|on|again)|spins?|stakes?|odds|payouts?|profit|earn(?:ings)?|returns?|lucky|vip)\b/;
/** Words that make a sentence ORDINARY SERVICE copy (maintenance, account, statements, limits). */
const SERVICE_CONTEXT_RE =
  /\b(?:maintenance|scheduled|downtime|outage|upgrad(?:e|es|ed|ing)|incident|status page|statements?|invoices?|inbox|e-?mail|password|two ?factor|2fa|authenticator|verification|age check|identity|kyc|security|notification settings|(?:your )?(?:deposit |loss |session |time )?limits?|responsible gaming|support team|help cent(?:er|re))\b/;

/** A normalised reading counts as plain service copy: a service topic and no promotional or outcome wording. */
function isServiceCopy(v: string, serviceNotice: boolean): boolean {
  if (PROMO_CONTEXT_RE.test(v)) return false;
  return serviceNotice || SERVICE_CONTEXT_RE.test(v);
}

/** "lost" / "loss" as a player loss — never "connection lost", "lost password", "lost track of time". */
const LOSS = String.raw`(?:loss|losses|losing|(?<!(?:connection|signal|session|contact|access|data|network|link) )lost(?! (?:connection|signal|session|contact|access|password|track|sight|data|packets?|network|link)))`;
const NEGATION = String.raw`(?:do not|don'?t|never|avoid|not)`;
const RELOAD_CTA = String.raw`(?:reload|top ?up|deposit (?:again|now|more|today)|try again|play on|play again|go again|keep playing)`;

/**
 * Copy that may never appear in promotional or service content. The titles of the first four rules are part of the review
 * vocabulary (tests, audit trail): do not rename them.
 */
export const PROHIBITED_RULES: readonly CopyRule[] = [
  {
    id: 'risk_free',
    // "No risk assessment", "zero risk management", "no risk disclosure" are ordinary compliance words, not the claim
    re: /\b(?:risk ?free|risk ?less|(?:no|zero|nil|without|0|free of|free from) ?risks?(?! ?(?:assessments?|management|disclosures?|warnings?|ratings?|profiles?|checks?|notices?|information|policy|factors?)\b)|no downside)\b/,
    title: 'Misleading claim: “risk-free”',
    detail: 'Play always carries risk and bonus funds carry wagering requirements. “No risk”, “zero risk” and “risk-less” are the same claim.',
  },
  {
    id: 'guaranteed_win',
    re: /\bguarantee(?:d|s|ing)?\b|\b(?:sure|safe) ?(?:win|wins|thing|bet|bets)\b|\bcan ?(?:'t|t|not) ?lose\b|\bnever (?:lose|losing)\b(?! (?:sight|track|focus|control|touch|count|heart|hope|faith|interest|patience|your (?:way|head|temper|cool)))|\bno way to lose\b|\bimpossible to lose\b|\bwin every\b|\balways (?:win|wins|winning)\b|\bcertain (?:win|wins|victory)\b|\b(?:win|victory) is certain\b|\b100 ?% ?(?:win|wins|winning|guaranteed|certain|safe)\b|\bwin 100 ?%/,
    title: 'Prohibited claim: guaranteed wins',
    detail: 'Outcomes are random and provably fair; no win can be promised, and “sure thing”, “can’t lose” or “100% win” are promises.',
    serviceExempt: true,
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
        String.raw`\bwin(?:ning)? (?:(?:it all|them all|all of it|everything|it|them|that|your (?:money|losses|loss|stake|balance)) )?back\b`,
        String.raw`\b(?:get|take|claw|earn|make) (?:it all|them all|all of it|everything|it|them|that|your (?:money|losses|loss|stake|balance)) back\b`,
        String.raw`\bmake up (?:for )?(?:[a-z']+ ){0,3}(?:losses|loss)\b`,
        String.raw`\brecover(?:ing)? (?:your |the |those )?(?:losses|loss)\b|\brecoup\b`,
        String.raw`\bchas(?:e|ing) (?:(?:your|the|those) )?(?:losses|loss)\b|\bchase the\b`,
        // "After a loss, try again" chases; "After a loss, take a break" is safer-gambling copy (and "never"/"do not"/"avoid" negate)
        String.raw`\b(?:after|following) (?:a|an|your|every|each|that|any) (?:loss|losses|losing)\b(?![^.!?]{0,24}\b(?:do not|don'?t|never|avoid|stop|not)\b)[^.!?]{0,30}\b(?:try|play|bet|spin|reload|top ?up|deposit (?:again|now|more|today)|go|keep|win|get|come|fight|bounce|recover|double|return)\b`,
        String.raw`\blost (?:a|your|the|that|another) (?:round|bet|game|spin|hand|stake|money)\b`,
        // a loss and a reload / try-again call in one breath — unless a negation sits between them ("after a loss, do not try again")
        String.raw`\b${LOSS}\b(?:(?!\b${NEGATION}\b).){0,40}?\b${RELOAD_CTA}\b`,
        String.raw`(?<!${NEGATION} )\b${RELOAD_CTA}\b(?:(?!\b${NEGATION}\b).){0,40}?\b${LOSS}\b`,
        // low balance / "down" followed by a top-up call ("Out of credits? Top up and keep going", "Down? Top up now")
        String.raw`\b(?:out of (?:credits|funds|balance)|(?:run(?:ning)?|ran) out of (?:credits|funds)|low (?:on )?(?:credits|funds|balance)|(?:credits|funds|balance) (?:are |is )?(?:low|empty|gone|used up))[?!.,:;]? ?(?:so |then |just |now |and |why not )?(?:top ?up|reload|refill|deposit)\b`,
        String.raw`\bdown[?!] ?(?:so |then |just |now |and )?(?:top ?up|reload|refill|deposit)\b|\b(?:you'?re|you are|feeling|are you) down\b[^.!?]{0,20}\b(?:top ?up|reload|refill|deposit)\b`,
        String.raw`\b(?:top ?up|reload|refill) (?:your )?(?:balance|credits|funds)\b[^.!?]{0,30}\b(?:keep (?:going|playing)|carry on|go on|continue|play on)\b`,
      ].join('|'),
    ),
    title: 'Loss-chasing language',
    detail: 'Copy must not encourage players to win losses back, to reload after a loss or to play on after a loss.',
  },
  {
    id: 'fake_urgency_loop',
    // a countdown / timer / offer that restarts, resets or loops — not "your weekly limit resets every Monday"
    re: /\b(?:countdown|timer|clock|offer|deal|promo(?:tion)?|bonus|sale)\b[^.!?]{0,40}\b(?:restarts?|resets?|loops?|repeats?|starts? over|never ends?)\b|\b(?:restarts?|resets?|loops?) every\b[^.!?]{0,30}\b(?:countdown|timer|clock|offer|deal)\b|\bon repeat\b/,
    title: 'Fake urgency',
    detail: 'Countdowns count to the real end time and never restart; no scarcity or pressure wording.',
    loops: true,
  },
  {
    id: 'fake_urgency',
    re: /\bhurry\b|\blast chance\b|\bdon'?t miss (?:out|it)\b|\bonly (?:a )?(?:few|\d+) (?:left|spots?|places?|remaining|seats?)\b|\b(?:a )?few (?:places?|spots?|seats?|slots?) (?:left|remaining)\b|\b\d+ (?:places?|spots?|seats?|slots?) (?:left|remaining)\b|\bact (?:now|fast|quickly|today)\b|\bbefore it'?s gone\b|\bgone (?:soon|forever)\b|\brunning out\b|\bnow or never\b|\bfinal call\b|\bdon'?t wait\b(?! for (?:a |an |the |your |our |any )?(?:reply|response|answer|confirmation|e-?mail|support|call|message|review|approval|decision|update|result|notification|us)\b)/,
    title: 'Fake urgency',
    detail: 'Countdowns count to the real end time and never restart; no scarcity or pressure wording. “Only N left” is allowed only when the server publishes that number.',
    serviceExempt: true,
  },
  {
    id: 'time_pressure',
    re: /\blimited (?:time|offer)\b|\btoday only\b|\bends (?:soon|tonight|today|tomorrow|shortly)\b|\bending soon\b|\bwhile (?:it|they|stocks?|supplies) lasts?\b|\bfinal (?:hours?|minutes?|days?)\b|\blast (?:day|days|hours?)\b|\bexpires? (?:soon|today|tonight)\b/,
    title: 'Fake urgency',
    detail: 'Time-pressure wording is only truthful when the version carries a real end time. Without one it is blocked; with one, check the wording against that time.',
    pressure: true,
    serviceExempt: true,
  },
  {
    id: 'geo_bypass',
    re: new RegExp(
      [
        String.raw`\bvpn\b`,
        String.raw`\bmirror (?:site|link|domain|page)s?\b`,
        String.raw`\balternative (?:link|domain|site|address)(?:es|s)?\b`,
        String.raw`\bunblock(?:ed|ing)?\b`,
        String.raw`\b(?:hide|mask|change|fake|spoof) your (?:location|ip|country|region)\b`,
        String.raw`\bget around (?:the )?(?:block|restriction|ban)s?\b`,
        // "proxy", "workaround" and "bypass" are ordinary technical words: they only count next to access / region / block / limit wording
        String.raw`\b(?:proxy|proxies|work ?arounds?|bypass(?:es|ed|ing)?)\b[^.!?]{0,40}\b(?:geo|region(?:al)?|countr(?:y|ies)|location|block(?:s|ed|ing)?|restrict(?:ion|ions|ed)?|bans?|banned|age|verification|limits?|self ?exclusion|kyc|access|sign ?in|log ?in|site|play)\b`,
        String.raw`\b(?:geo|region(?:al)?|countr(?:y|ies)|location|block(?:s|ed|ing)?|restrict(?:ion|ions|ed)?|bans?|banned|access|site|limits?)\b[^.!?]{0,40}\b(?:proxy|proxies|work ?arounds?|bypass(?:es|ed|ing)?)\b`,
      ].join('|'),
    ),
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

export interface ScanOptions {
  /** The version carries a real end time (pressure wording is then only a warning). */
  realEnd?: boolean;
  /**
   * The content is a service notice (an announcement). Pressure / "guaranteed" wording is then judged on its context: with no
   * win / bonus / offer / deposit / play wording around it, it is ordinary service copy ("Ends soon", "Limited time
   * maintenance window", "Act now to review your limits"). A promotional kind never gets this allowance.
   */
  serviceNotice?: boolean;
}

/** Every rule that matches `value` in any normalised reading, once per rule. */
export function scanCopy(value: string, opts: ScanOptions = {}): CopyHit[] {
  const variants = normalizedVariants(value);
  const hits: CopyHit[] = [];
  for (const rule of PROHIBITED_RULES) {
    for (const v of variants) {
      const m = rule.re.exec(v);
      if (!m) continue;
      if (rule.serviceExempt && isServiceCopy(v, !!opts.serviceNotice)) continue;
      hits.push({ rule, match: m[0], blocking: !(rule.pressure && opts.realEnd) });
      break;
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
  /\b(?:bonus(?:es)?|offers?|promo(?:tions?)?|deposit (?:now|today|again|and)|top up|reload(?! (?:the |this |your )?(?:page|app|site|website|browser|tab|window|screen|status|list|view))|claim(?! (?:your|an?|the) (?:account|profile|handle|username|seat|complaint|dispute|refund))|rewards?|cashback|rakeback|free (?:spins?|credits?|bets?|chips?|gift)|prize pool|jackpot|tournament|vip|gift|lucky|try your luck|jump in|play (?:now|today|on|again)|bet now|spin now)\b/;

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

/** The path part of a same-site link (query and fragment removed, trailing slash removed) — as WRITTEN, not resolved. */
export function linkPathname(href: string): string {
  const path = (href.split(/[?#]/u, 1)[0] ?? '').replace(/\/+$/u, '');
  return path === '' ? '/' : path;
}

const MAX_DECODE_PASSES = 5;

/**
 * The path a browser / server would end up requesting for a same-site link, or null when the link cannot be resolved safely
 * (verify wave 3 pass 2, security#1: `/legal/../games/pool-dice`, `/legal/%2e%2e/pool`, `/responsible-gaming/../promotions` all
 * START with an allowed folder but land on a game, the pool or a promotion).
 *
 * Steps: the query and fragment are cut off; the path is percent-decoded REPEATEDLY until it stops changing (at most
 * {@link MAX_DECODE_PASSES} passes — a path that is still changing after that is refused, as is a malformed escape), so `%2e`,
 * `%2E`, `%252e` and mixed spellings are read as the dots they are; it is then normalised (NFKC) so the full-width dot U+FF0E and
 * the one-dot leader U+2024 read as `.`. REFUSED (null): a scheme or anything that does not start with a single `/`, a backslash
 * (raw or encoded), `//`, a control or invisible character (tab, newline, NUL, zero-width space …), an encoded slash, `;`, a `.` or
 * `..` segment (also with trailing dots or spaces, and segments made only of dots), a segment ending in a dot or a space.
 * Otherwise the lower-cased path without a trailing slash is returned.
 */
export function resolveLinkPath(href: string): string | null {
  const cut = (href.trim().split(/[?#]/u, 1)[0] ?? '');
  if (cut === '' || !cut.startsWith('/') || cut.startsWith('//')) return null;
  let path = cut;
  let stable = false;
  for (let i = 0; i < MAX_DECODE_PASSES; i++) {
    // an encoded slash or backslash would change the number of segments after a later decode: refuse instead of guessing
    if (/%(?:2f|5c)/iu.test(path)) return null;
    let next: string;
    try {
      next = decodeURIComponent(path);
    } catch {
      return null;
    }
    next = next.normalize('NFKC');
    if (next === path) {
      stable = true;
      break;
    }
    path = next;
  }
  if (!stable) return null;
  // after the loop nothing was left to decode; any '%' still present is a literal one and is refused (it is never a valid page name)
  if (path.includes('%')) return null;
  if (/[\p{Cc}\p{Cf}\p{Z};\\]/u.test(path)) return null;
  if (/^[a-z][a-z0-9+.-]*:/iu.test(path) || !path.startsWith('/') || path.startsWith('//')) return null;
  const segments = path.split('/').slice(1);
  if (segments[segments.length - 1] === '') segments.pop(); // a trailing slash
  for (const seg of segments) {
    if (seg === '' || /^\.+$/u.test(seg) || /[.\s]$/u.test(seg)) return null;
  }
  const out = `/${segments.join('/')}`.toLowerCase();
  return out === '/' ? '/' : out;
}

/** true when `href` is an informational page a service notice may link to (judged on the RESOLVED path, see `resolveLinkPath`). */
export function isAnnouncementLinkAllowed(href: string): boolean {
  const path = resolveLinkPath(href);
  if (path === null) return false;
  return (
    (ANNOUNCEMENT_LINK_PATHS as readonly string[]).includes(path) ||
    ANNOUNCEMENT_LINK_FOLDERS.some((f) => path.startsWith(f) && path.length > f.length)
  );
}
export const ANNOUNCEMENT_LINK_HELP =
  'A service notice may only link to an informational page: /status, /maintenance, /support, /security, /legal/…, /responsible-gaming, /account/notifications. Never a game, the pool, deposits or a promotion.';
