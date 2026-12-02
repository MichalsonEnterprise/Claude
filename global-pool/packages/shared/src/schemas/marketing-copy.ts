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
   * maintenance window") reads like promotional pressure to a word list. A rule with this flag is skipped ONLY for an
   * ANNOUNCEMENT (`ScanOptions.serviceNotice`) whose text names a service topic (maintenance, statement, inbox, limits …) and has
   * nothing about winning, bonuses, offers, adding funds, play, seats, tables, rounds or a game (verify3 truth#0 / runner#1): a
   * banner, promotion, notification, referral campaign or CMS page NEVER gets the allowance, whatever service word it contains.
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
/** Three single letters are re-joined for ONE token only: "v p n", "V.P.N", "V-P-N" read as "vpn" (any other 3-letter run is ordinary text). */
const SPACED_VPN = /(?<![\p{L}\p{N}'])v p n(?![\p{L}\p{N}'])/gu;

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
  // …and so does a separator standing alone between two letters ("risk . free"); a sentence-ending dot is attached to its word
  s = s.replace(/(?<=\p{L}) [.*/\\|+~^]+ (?=\p{L})/gu, ' ');
  return s.replace(SPACED_VPN, 'vpn').replace(SINGLE_LETTER_RUN, (m) => m.replaceAll(' ', ''));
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
/** Words that make a sentence ORDINARY SERVICE copy (maintenance, account, statements, limits, legal notices). */
const SERVICE_CONTEXT_RE =
  /\b(?:maintenance|scheduled|downtime|outage|upgrad(?:e|es|ed|ing)|incident|status page|statements?|invoices?|inbox|e-?mail|password|two ?factor|2fa|authenticator|verification|age check|identity|kyc|security|notification settings|(?:your )?(?:deposit |loss |session |time )?limits?|responsible gaming|support team|help cent(?:er|re)|withdrawals?|terms of service|terms (?:and|&) conditions|privacy|data protection|gdpr|policy|policies|licen[cs]e|regulat(?:ion|ions|ory|or)|legal notice|compliance|cookies?)\b/;

/**
 * An "add funds" CALL: top up, reload, refill, add funds, fund your account, or the verb "deposit" ("Last chance to deposit before
 * maintenance"). "Deposit limits", "deposit address" and the plural noun "deposits are delayed" are service wording, not the call;
 * "reload the page" is not a reload of funds.
 */
const FUNDS_CTA_RE =
  /\b(?:top ?ups?|re-?fill|refund your|add (?:more )?(?:funds|credits?|money|balance)|fund your (?:account|balance|wallet)|reload(?! (?:the |this |your )?(?:page|app|site|website|browser|tab|window|screen|status|list|view))|deposit(?! (?:limits?|addresses|address|history|status|confirmations?|page|window|times?|delays?|statements?|queue|record|and (?:[a-z]+ ){0,2}limits?)\b))\b/;

/** Play, entry and return-to-play wording (an announcement is not an invitation). */
const PLAY_WORDING_RE = new RegExp(
  [
    String.raw`\bplay(?:s|ing|ed)?\b(?! (?:responsibly|safe|safely|fair))`,
    String.raw`\b(?:join|joins|joined|joining|rejoin|rejoining|sign ?up|register now|claim|grab|reserve|book now)\b(?! (?:the )?(?:waiting list|queue))`,
    String.raw`\benter(?:s|ing)? (?:the |a |an |our |your |this |next |today'?s )?(?:round|draw|pool|game|table|tournament|jackpot|race|raffle|prize|lobby|now|today)\b`,
    String.raw`\b(?:come|coming|came) back\b|\b(?:get|getting|go|going|back) (?:back )?(?:to|in) (?:the )?(?:games?|tables?|lobby|play|action|rounds?|pool)\b`,
    String.raw`\breturn(?:s|ing)? to (?:the |our |your )?(?:games?|tables?|lobby|play|action|rounds?|pool)\b`,
    String.raw`\b(?:we |i )?miss(?:ed)? you\b|\bwaiting for you\b|\bawaits? you\b`,
    String.raw`\bjump(?:ing)? (?:in|back)\b|\bpick up where\b|\bcontinue where you\b|\bkeep going\b|\bcarry on playing\b|\bkeep (?:on )?playing\b`,
    String.raw`\b(?:your|take your|grab a|grab your) (?:seat|place|spot)\b`,
    String.raw`\bstart(?:ing)? (?:a |the |your )?(?:game|round|hand|spin|bet|session)\b`,
  ].join('|'),
);

/**
 * The catalogue's SPECIFIC titles (kept in step with `DEMO.games` by a unit test). A title is a product: naming one in a notice that
 * can reach a self-excluded player is promotion, whatever verb stands next to it.
 */
const GAME_TITLES =
  String.raw`orbit rush|vault sweeper|sweeper|skyline|pinfall|fortune ring|pool dice|double side|high card|ascend|pool keno|pool roulette|twenty one|baccarat|sic bo|dragon (?:and |& )?phoenix|neon koi|atlas vault|midnight orchard|comet cascade|desert relics|frost wolves|lucky lanterns|robo heist|mega ring|keno|bingo|roulette|blackjack|slots?|dice|plinko|coin ?flip|casino|global pool|gp studios|daily draw|crash games?`;
/** Titles plus the generic game words: used by the service-copy allowance (a "game" word next to pressure wording is never service copy). */
const GAME_NAMES_RE = new RegExp(String.raw`\b(?:${GAME_TITLES}|crash|limbo|games?)\b`);
/** Products and play places named as such: seats, tables, rounds, draws, the pool, jackpots, tournaments. */
const PRODUCT_NOUN_RE =
  /\b(?:seats?|tables?|rounds?|draws?|pools?|jackpots?|prizes?|tournaments?|leaderboards?|raffles?|entries)\b/;

/**
 * A normalised reading counts as plain service copy only for an ANNOUNCEMENT (`serviceNotice`) and only when it names a service
 * topic and has no promotional / outcome wording, no "add funds" call, no play / entry / return wording and no game, seat, table,
 * round or draw (verify3 truth#0, runner#1). Every other kind of content never gets the allowance.
 */
function isServiceCopy(v: string, serviceNotice: boolean): boolean {
  if (!serviceNotice) return false;
  if (!SERVICE_CONTEXT_RE.test(v)) return false;
  return !(
    PROMO_CONTEXT_RE.test(v) ||
    FUNDS_CTA_RE.test(v) ||
    PLAY_WORDING_RE.test(v) ||
    GAME_NAMES_RE.test(v) ||
    PRODUCT_NOUN_RE.test(v)
  );
}

/**
 * A NEGATION in front of a claim turns it into safer-gambling copy ("Never chase your losses", "There is no guarantee of winning",
 * "We do not offer a VPN workaround"). The look-behind accepts a negation word followed by at most four plain filler words — never
 * a comma, a dash-separated clause or any other content word, so "No worries, guaranteed win" and "Do not wait: use a VPN" stay
 * caught. Placed in front of the claim's own words.
 */
const NEG_WORD = String.raw`(?:do not|don'?t|does not|doesn'?t|did not|will not|won'?t|should not|shouldn'?t|must not|mustn'?t|cannot|can ?not|can'?t|never|not|no|nothing|none|without|avoid|stop|isn'?t|aren'?t|wasn'?t)`;
const NEG_FILL = String.raw`(?:a|an|the|any|every|all|your|you|we|it|is|are|be|ever|really|truly|always|should|must|will|can|could|would|way|ways|to|try|trying|attempt|attempting|hope|hoping|expect|expecting|want|wish|win|wins|winning|result|results|outcome|outcomes|profit|profits|return|returns|payout|payouts|offer|offers|use|using|need|provide|support|allow|accept|chase|that|there|play|gambling|betting|ever)`;
const notNegated = (extraFill = '', max = 4): string =>
  String.raw`(?<!\b${NEG_WORD}(?: (?:${NEG_FILL}${extraFill ? `|${extraFill}` : ''})){0,${max}} )`;
const NOT_NEGATED = notNegated();
/** The geo-bypass wording is negated by compliance sentences that list the thing itself ("Never use a VPN or a mirror site"). */
const NOT_NEGATED_GEO = notNegated(
  'or|and|vpn|vpns|proxy|proxies|mirror|site|sites|link|links|unofficial|alternative|other|allowed|permitted|able|possible|eligible',
  7,
);

/** "lost" / "loss" as a player loss — never "connection lost", "lost password", "lost track of time". */
const LOSS = String.raw`(?:loss|losses|losing|(?<!(?:connection|signal|session|contact|access|data|network|link) )lost(?! (?:connection|signal|session|contact|access|password|track|sight|data|packets?|network|link)))`;
const NEGATION = String.raw`(?:do not|don'?t|never|avoid|not)`;
const RELOAD_CTA = String.raw`(?:reload|top ?up|deposit (?:again|now|more|today)|try again|play on|play again|go again|keep playing)`;

/**
 * An ADD-FUNDS CALL (fx18, verify4 runner#3): "Top up now", "Deposit now for double credits", "Reload and keep playing", "Top up to keep
 * playing". The verb alone is ordinary ("How to deposit USDT", "Deposits are credited after 3 confirmations", "Set a deposit limit",
 * "Reload the page"); the CALL is the verb with an immediacy word, a purpose ("and keep playing", "to claim") or a reward ("for double
 * credits") next to it. Promotions, pages and notices run on DEMO credits and never touch the USDT ledger, so no copy of any kind has a
 * reason to push a deposit. A negation in front ("You do not need to deposit to play") is the disclosure, not the call.
 */
const NOT_FUNDS_NEGATED = notNegated('need|needed|have|required|obliged|asked|forced|expected|ever', 4);
/** "your deposit", "the first deposit", "a deposit" are the noun; "deposit now" is the verb. */
const NOT_DEPOSIT_NOUN = String.raw`(?<!\b(?:your|the|a|an|first|next|each|every|this|that|new|recent|any|no|their|our|its|my|of|per|one|another|pending|confirmed|failed) )`;
const FUNDS_VERB = String.raw`(?:top ?ups?|re-?fill|reload(?! (?:the |this |your )?(?:page|app|site|website|browser|tab|window|screen|status|list|view))|${NOT_DEPOSIT_NOUN}deposit(?! (?:limits?|addresses|address|history|status|confirmations?|page|window|times?|delays?|statements?|queue|record|and (?:[a-z]+ ){0,2}limits?))|add (?:more )?(?:funds|credits?|money|balance)|fund your (?:account|balance|wallet))`;
const FUNDS_OBJECT = String.raw`(?: (?:usdt|usd|eur|credits?|funds?|money|your (?:account|balance|wallet|credits|funds)|\d[\d.,]*(?: ?(?:usdt|usd|eur))?)){0,3}`;
const FUNDS_CALL = [
  // "Top up now", "Deposit 50 USDT today", "Reload your balance right away"
  String.raw`${NOT_FUNDS_NEGATED}\b${FUNDS_VERB}\b${FUNDS_OBJECT} (?:now|today|tonight|right away|immediately|asap|instantly)\b`,
  // "Reload and keep playing", "Top up to play", "Deposit and claim"
  String.raw`${NOT_FUNDS_NEGATED}\b${FUNDS_VERB}\b${FUNDS_OBJECT} (?:and|to|so you can) (?:keep |continue |start |carry on |resume |go on )?(?:play|playing|win|winning|get|receive|earn|claim|unlock|double)\b`,
  // "Deposit now for double credits", "Top up for a bonus"
  String.raw`${NOT_FUNDS_NEGATED}\b${FUNDS_VERB}\b[^.!?]{0,25}\bfor (?:a |an |the )?(?:double|triple|extra|bonus|free|matching|match|2x|3x)\b`,
  String.raw`\bmake (?:a|your|another|your first) (?:first )?deposit (?:now|today|tonight|right away|immediately)\b`,
].join('|');

/**
 * Copy that may never appear in promotional or service content. The titles of the first four rules are part of the review
 * vocabulary (tests, audit trail): do not rename them.
 */
export const PROHIBITED_RULES: readonly CopyRule[] = [
  {
    id: 'risk_free',
    // "No risk assessment", "zero risk management", "no risk disclosure" are ordinary compliance words, not the claim; a NEGATED
    // "risk free" ("Nothing is risk free", "Play is never risk-free") is the safer-gambling sentence (verify3 truth#1)
    re: new RegExp(
      [
        String.raw`${NOT_NEGATED}\b(?:risk ?free|risk ?less)\b`,
        String.raw`\b(?:no|zero|nil|without|0|free of|free from) ?risks?(?! ?(?:assessments?|management|disclosures?|warnings?|ratings?|profiles?|checks?|notices?|information|policy|factors?)\b)\b`,
        String.raw`\bno downside\b`,
      ].join('|'),
    ),
    title: 'Misleading claim: “risk-free”',
    detail: 'Play always carries risk and bonus funds carry wagering requirements. “No risk”, “zero risk” and “risk-less” are the same claim.',
  },
  {
    id: 'guaranteed_win',
    // "Winning is never guaranteed", "There is no guarantee of winning", "We cannot guarantee that you will win" are the disclosure
    // sentences, not the promise (verify3 truth#1); "you won't lose", "no losing" and "sure-fire" are promises (truth#2)
    re: new RegExp(
      [
        String.raw`${NOT_NEGATED}\bguarantee(?:d|s|ing)?\b`,
        String.raw`\b(?:sure|safe) ?(?:win|wins|thing|bet|bets)\b`,
        String.raw`\bsure ?fire\b|\bfool ?proof\b|\bcan'?t go wrong\b`,
        String.raw`\bcan ?(?:'t|t|not) ?lose\b`,
        String.raw`\byou (?:won'?t|will not|cannot|can'?t|never) lose\b(?! (?:access|sight|track|your (?:funds|balance|account|data|history|progress|settings|login|session)|any (?:funds|data)))`,
        String.raw`\bno losing\b`,
        String.raw`\bnever (?:lose|losing)\b(?! (?:sight|track|focus|control|touch|count|heart|hope|faith|interest|patience|your (?:way|head|temper|cool)))`,
        String.raw`\bno way to lose\b|\bimpossible to lose\b|\bwin every\b|\balways (?:win|wins|winning)\b`,
        String.raw`\bcertain (?:win|wins|victory)\b|\b(?:win|victory) is certain\b|\b100 ?% ?(?:win|wins|winning|guaranteed|certain|safe)\b|\bwin 100 ?%`,
      ].join('|'),
    ),
    title: 'Prohibited claim: guaranteed wins',
    detail: 'Outcomes are random and provably fair; no win can be promised, and “sure thing”, “can’t lose” or “100% win” are promises.',
    serviceExempt: true,
  },
  {
    id: 'loss_chasing',
    re: new RegExp(
      [
        // "Bad luck happens: play is random" describes chance; "Bad luck? Try again" chases
        String.raw`\bbad luck\b(?![^.!?]{0,30}\b(?:happens?|can happen|is part of|is random|is just|is normal|is natural)\b)`,
        String.raw`\bdown on your luck\b`,
        String.raw`\b(?:your )?luck (?:will|is about to|is going to|is gonna|could|can|may|might|has to) (?:change|turn)\b`,
        String.raw`\bturn (?:it|things|your luck|your bad luck|the tables) around\b`,
        String.raw`\byou'?re due\b|\bdue (?:for )?a win\b`,
        String.raw`\bnear ?miss\b`,
        String.raw`\bone more (?:bet|spin|round|try|go|hand|game)\b`,
        String.raw`\btake another (?:shot|go|try|spin|chance|crack)\b|\banother (?:shot|chance) (?:at|to)\b`,
        String.raw`${NOT_NEGATED}\bwin(?:ning)? (?:(?:it all|them all|all of it|everything|it|them|that|your (?:money|losses|loss|stake|balance)) )?back\b`,
        String.raw`${NOT_NEGATED}\b(?:get|take|claw|earn|make) (?:it all|them all|all of it|everything|it|them|that|your (?:money|losses|loss|stake|balance)) back\b`,
        String.raw`${NOT_NEGATED}\bregain (?:what you lost|your (?:money|losses|loss|stake|balance)|everything|all)\b`,
        String.raw`${NOT_NEGATED}\bbounce(?:d)? back\b`,
        String.raw`${NOT_NEGATED}\bmake up (?:for )?(?:[a-z']+ ){0,3}(?:losses|loss)\b`,
        String.raw`${NOT_NEGATED}\brecover(?:ing)? (?:your |the |those )?(?:losses|loss)\b|${NOT_NEGATED}\brecoup\b`,
        // "Chasing losses is a warning sign of problem gambling" describes the harm; "Never chase your losses" is negated
        String.raw`${NOT_NEGATED}\bchas(?:e|ing) (?:(?:your|the|those) )?(?:losses|loss)\b(?! (?:is|are|can be|may be|often)(?: (?:a|an|the|one|common|early|clear))* ?(?:warning|signs?|risk|danger|dangerous|trap|symptom|problem|harmful)\b)|${NOT_NEGATED}\bchase the\b`,
        // "After a loss, try again" chases; "After a loss, take a break" is safer-gambling copy (and "never"/"do not"/"avoid" negate)
        String.raw`\b(?:after|following) (?:a|an|your|every|each|that|any) (?:loss|losses|losing)\b(?![^.!?]{0,24}\b(?:do not|don'?t|never|avoid|stop|not)\b)[^.!?]{0,30}\b(?:try|play|bet|spin|reload|top ?up|deposit (?:again|now|more|today)|go|keep|win|get|come|fight|bounce|recover|double|return)\b`,
        String.raw`\blost (?:a|your|the|that|another) (?:round|bet|game|spin|hand|stake|money)\b`,
        // a loss and a reload / try-again call in one breath — unless a negation sits between them ("after a loss, do not try again")
        String.raw`\b${LOSS}\b(?:(?!\b${NEGATION}\b).){0,40}?\b${RELOAD_CTA}\b`,
        String.raw`(?<!${NEGATION} )\b${RELOAD_CTA}\b(?:(?!\b${NEGATION}\b).){0,40}?\b${LOSS}\b`,
        // low balance / "down" followed by a top-up call ("Out of credits? Top up and keep going", "Down? Top up now")
        String.raw`\b(?:out of (?:credits|funds|balance)|(?:run(?:ning)?|ran) out of (?:credits|funds)|low (?:on )?(?:credits|funds|balance)|(?:credits|funds|balance) (?:are |is )?(?:low|empty|gone|used up))[?!.,:;]? ?(?:so |then |just |now |and |why not )?(?:top ?up|reload|refill|deposit|add (?:more )?(?:funds|credits|money))\b`,
        String.raw`\bdown[?!] ?(?:so |then |just |now |and )?(?:top ?up|reload|refill|deposit)\b|\b(?:you'?re|you are|feeling|are you) down\b[^.!?]{0,20}\b(?:top ?up|reload|refill|deposit)\b`,
        String.raw`\b(?:top ?up|reload|refill|add (?:more )?funds to) (?:your )?(?:balance|credits|funds)\b[^.!?]{0,30}\b(?:keep (?:going|playing)|carry on|go on|continue|play on)\b|\badd (?:more )?(?:funds|credits|money)\b[^.!?]{0,30}\b(?:keep (?:going|playing)|carry on|go on|continue|play on)\b`,
        // "Fund your account today" — a push to add funds, with a time pressure word
        String.raw`\b(?:fund|top ?up|refill|reload|add funds to) (?:your )?(?:account|balance|wallet|credits)\b[^.!?]{0,20}\b(?:today|now|tonight|right away|immediately|asap|again)\b`,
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
    re: new RegExp(
      [
        String.raw`\bhurry\b|\blast chance\b|\bdon'?t miss (?:out|it)\b`,
        // scarcity: "only a few left", "few places left", "10 seats left", "limited spots", "almost gone", "selling fast"
        String.raw`\bonly (?:a )?(?:few|\d+) (?:left|spots?|places?|remaining|seats?)\b|\b(?:a )?few (?:places?|spots?|seats?|slots?) (?:left|remaining)\b|\b\d+ (?:places?|spots?|seats?|slots?) (?:left|remaining)\b`,
        String.raw`\blimited (?:spots?|places?|seats?|slots?|availability|stock|numbers?)\b|\balmost (?:gone|full|sold out)\b|\bclosing soon\b|\bsell(?:ing)? out\b|\b(?:selling|going|filling|fills?) (?:up )?(?:fast|quickly)\b|\bwon'?t last\b`,
        String.raw`\bact (?:now|fast|quickly|today)\b|\bbefore it'?s gone\b|\bgone (?:soon|forever)\b|\brunning out\b|\bnow or never\b|\bfinal call\b|\bbe quick\b|\bhurry up\b`,
        String.raw`\bclock is ticking\b|\btime is (?:running|ticking)\b`,
        // "you cannot play until it ends" (a self-exclusion sentence) is not the push; a negation directly in front exempts it
        String.raw`${notNegated('be|able|allowed|permitted', 3)}\b(?:join|enter|sign up|claim|play|act|book|reserve|grab|deposit|top ?up|reload) (?:before|by|until) (?:midnight|tonight|the end of the day|tomorrow|it ends)\b`,
        String.raw`\b(?:don'?t|do not) wait\b(?! for (?:a |an |the |your |our |any )?(?:reply|response|answer|confirmation|e-?mail|support|call|message|review|approval|decision|update|result|notification|us)\b)`,
      ].join('|'),
    ),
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
        // "We do not offer a VPN workaround" / "Do not use a VPN to access the service" are the compliance sentences (verify3 truth#1)
        String.raw`${NOT_NEGATED_GEO}\bvpn\b`,
        String.raw`${NOT_NEGATED_GEO}\bmirror (?:site|link|domain|page)s?\b`,
        String.raw`${NOT_NEGATED_GEO}\balternative (?:link|domain|site|address)(?:es|s)?\b`,
        String.raw`\bunblock(?:ed|ing)?\b`,
        String.raw`\b(?:hide|mask|change|fake|spoof) your (?:location|ip|country|region)\b`,
        String.raw`\bget around (?:the )?(?:block|restriction|ban)s?\b`,
        // "proxy", "workaround" and "bypass" are ordinary technical words: they only count next to access / region / block / limit wording
        String.raw`\b(?:proxy|proxies|work ?arounds?|bypass(?:es|ed|ing)?)\b[^.!?]{0,40}\b(?:geo|region(?:al)?|countr(?:y|ies)|location|block(?:s|ed|ing)?|restrict(?:ion|ions|ed)?|bans?|banned|age|verification|limits?|self ?exclusion|kyc|access|sign ?in|log ?in|site|play)\b`,
        String.raw`\b(?:geo|region(?:al)?|countr(?:y|ies)|location|block(?:s|ed|ing)?|restrict(?:ion|ions|ed)?|bans?|banned|access|site|limits?)\b[^.!?]{0,40}\b(?:proxy|proxies|work ?arounds?|bypass(?:es|ed|ing)?)\b`,
        // "Access from restricted countries", "Trouble accessing? Try our new link" (verify3 truth#2)
        String.raw`${NOT_NEGATED_GEO}\baccess(?:ing)? (?:the (?:site|platform|games?|service) )?(?:from|in|within) (?:a |any |the )?(?:restricted|blocked|banned|unavailable) (?:countries|country|regions?|locations?|areas?|territories)\b`,
        String.raw`\b(?:trouble|problems?|difficulty|issues?) (?:accessing|getting in|reaching|opening|loading)\b[^.!?]{0,30}\b(?:try|use|visit|open|click|switch to)\b[^.!?]{0,25}\b(?:new|different|another|other|alternative|backup) (?:link|url|address|domain|site|website)\b`,
        String.raw`\btry (?:our|the|this|a) (?:new|different|another|other|alternative|backup) (?:link|url|address|domain)\b`,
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
  {
    id: 'funds_call',
    re: new RegExp(FUNDS_CALL),
    title: 'Add-funds call',
    detail:
      'Promotions, pages and notices run on DEMO credits and never push a deposit, top-up or reload: “top up now”, “deposit now for double credits” and “reload and keep playing” are the call. Describing how deposits work is fine.',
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
   * The content is a service notice: ONLY an announcement. Pressure / "guaranteed" wording is then judged on its context: it is
   * ordinary service copy only when the text names a service topic (maintenance, statement, limits, security …) AND has no win /
   * bonus / offer wording, no "add funds" call and no play, seat, table, round or game wording ("Limited time maintenance window",
   * "Act now to review your limits"). A banner, promotion, notification, referral campaign or CMS page never gets this allowance,
   * whatever service word it contains (verify3 truth#0).
   */
  serviceNotice?: boolean;
}

// ── scarcity and pressure wording in a service notice (fx18, verify4 runner#11) ───────────────────────────────────────

/**
 * A maintenance-window statement WITH a time ("Scheduled maintenance: limited time 02:00-04:00 UTC"): the only place "limited time" is
 * ordinary service wording. A maintenance word and a clock time, a UTC / GMT mark, a date or a day (normalised readings: dashes are spaces).
 */
const MAINTENANCE_WORD_RE = /\b(?:maintenance|downtime|outage|upgrad(?:e|es|ed|ing)|migration|scheduled work)\b/;
const TIME_REFERENCE_RE = new RegExp(
  [
    String.raw`\b\d{1,2}[:.h]\d{2}\b`,
    String.raw`\b\d{1,2} ?(?:am|pm)\b`,
    String.raw`\b(?:utc|gmt)\b`,
    String.raw`\b20\d{2} \d{2} \d{2}\b`,
    String.raw`\b(?:mon|tues?|wednes|thurs?|fri|satur|sun)day\b|\b(?:tonight|tomorrow)\b`,
    String.raw`\b\d{1,2}(?:st|nd|rd|th)? (?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b`,
    String.raw`\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]* \d{1,2}(?:st|nd|rd|th)?\b`,
  ].join('|'),
);
const isMaintenanceWindowWithTime = (v: string): boolean => MAINTENANCE_WORD_RE.test(v) && TIME_REFERENCE_RE.test(v);

/** The global twin of a rule's regex (all matches, not only the first), built once. */
const GLOBAL_RE = new WeakMap<RegExp, RegExp>();
const allMatches = (re: RegExp, v: string): string[] => {
  let g = GLOBAL_RE.get(re);
  if (!g) {
    g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    GLOBAL_RE.set(re, g);
  }
  return [...v.matchAll(g)].map((m) => m[0]);
};

/**
 * The pressure and scarcity wording that a service topic does NOT excuse in an announcement: "hurry", "last chance", "act now", "don't
 * miss out", "few places left", "only 3 left", "limited spots", "almost gone" … (every alternative of the `fake_urgency` rule except
 * "limited availability", which is how a maintenance notice talks about withdrawals), "limited offer" and "limited time" — unless the
 * text is a plain maintenance window with a time. Smuggling ("Act now - maintenance", "Last chance, limited time - security upgrade")
 * used to pass with zero findings because the service word switched the rule off. "Ends soon", "today only" and "guaranteed delivery"
 * stay ordinary service wording (the rule's other alternatives).
 */
function hardServicePressure(rule: CopyRule, v: string): string | null {
  if (rule.id === 'fake_urgency') {
    return allMatches(rule.re, v).find((m) => m !== 'limited availability') ?? null;
  }
  if (rule.id === 'time_pressure') {
    return allMatches(rule.re, v).find((m) => /^limited (?:time|offer)$/.test(m) && !(m === 'limited time' && isMaintenanceWindowWithTime(v))) ?? null;
  }
  return null;
}

/** Every rule that matches `value` in any normalised reading, once per rule. */
export function scanCopy(value: string, opts: ScanOptions = {}): CopyHit[] {
  const variants = normalizedVariants(value);
  const hits: CopyHit[] = [];
  for (const rule of PROHIBITED_RULES) {
    for (const v of variants) {
      const m = rule.re.exec(v);
      if (!m) continue;
      let match = m[0];
      if (rule.serviceExempt && isServiceCopy(v, !!opts.serviceNotice)) {
        // the allowance covers ordinary service wording, never scarcity or pressure (verify4 runner#11)
        const hard = hardServicePressure(rule, v);
        if (hard === null) continue;
        match = hard;
      }
      hits.push({ rule, match, blocking: !(rule.pressure && opts.realEnd) });
      break;
    }
  }
  return hits;
}

/**
 * The VERB "offer" after a plain negation ("We do not offer a VPN workaround", "We never offer deposit match") is the compliance
 * sentence, not an offer (fx18, verify4 runner#2). Only a negation DIRECTLY in front counts ("Do not miss our offer" is still an offer),
 * and every other offer word in the text ("bonus", "free spins" …) still blocks.
 */
const NOT_OFFER_VERB = String.raw`(?<!\b(?:do not|don'?t|does not|doesn'?t|did not|will not|won'?t|cannot|can ?not|can'?t|never|not) )`;

// ── service-notice wording and links ─────────────────────────────────────────────────────────────────────────────────

/**
 * Offer / call-to-action wording that does not belong in a service notice (an announcement is not promotional). Matched on
 * the same normalised readings as the rules above ("b0nus", "bo-nus" and "Jump  in" are caught as well).
 */
export const OFFER_RE =
  new RegExp(String.raw`\b(?:bonus(?:es)?|${NOT_OFFER_VERB}offers?|promo(?:tions?)?|deposit (?:now|today|again|and(?! (?:[a-z]+ ){0,2}limits?\b))|top up|add funds|reload(?! (?:the |this |your )?(?:page|app|site|website|browser|tab|window|screen|status|list|view))|claim(?! (?:your|an?|the) (?:account|profile|handle|username|complaint|dispute|refund))|rewards?|cashback|rakeback|free (?:spins?|credits?|bets?|chips?|gift)|prize pool|jackpot|tournament|vip|gift|lucky|try your luck|jump in|play (?:now|today|on|again)|(?:start|keep|continue|resume) playing|bet now|spin now|come back|we miss you|miss you|waiting for you|return to (?:the |our |your )?(?:games?|tables?|lobby|play|action|rounds?|pool)|join (?:the|a|our|us|in|now|today)|enter (?:the|a|round|now|today)|take your (?:seat|place|spot)|your seat|welcome back|get(?:ting)? back in|back in (?:the |our |your )?(?:action|game|games|play|lobby)|div(?:e|ing) (?:back )?in(?:to)?|another go|place a (?:bet|wager)|wager(?:s|ed|ing)?)\b`);

/** The offer words found in a notice text (normalised readings), or null. */
export function offerWording(value: string): string | null {
  for (const v of normalizedVariants(value)) {
    const m = OFFER_RE.exec(v);
    if (m) return m[0];
  }
  return null;
}

// ── essential notices: a second, stricter scan ───────────────────────────────────────────────────────────────────────

export interface EssentialNoticeScan {
  /** Inviting, offer, add-funds, catalogue or title wording found (normalised), deduplicated. */
  wording: string[];
  /** The text names a service topic (maintenance, security, statement, limits, a legal notice …). */
  hasServiceTopic: boolean;
}

/** The start of a clause: the text begins, or a sentence / list item / colon ends, so a verb standing here is an INSTRUCTION to the reader. */
const CLAUSE_START = String.raw`(?:^|[.!?:;] |\d[.)] )(?:please |now |just |then |and |so |go and |feel free to )?`;

/**
 * INVITING phrasings that no service sentence needs (fx19, verify5 security#7), shared by the essential-notice scan and the public-page
 * scan so they can no longer drift apart: re-engagement ("come on back", "hop in", "fresh start"), "have fun / a go", "enjoy yourself",
 * "log in and have a go", "start a new session", the call to a game of chance ("try your luck", "spin to win", "place your bets", "get
 * started now") and a GENERAL IMPERATIVE: a verb of starting, going or trying at the start of a clause with a game or return noun within
 * two words ("Go and enjoy yourself", "Head back to the lobby", "Start a new session", "Try a round"). The verbs "take", "make", "get" and
 * "have" are NOT in the general rule ("Take a break if play stops being fun" is safer-gambling copy); "have fun / a go" is its own phrase.
 * Plain nouns (bonus, prize, table, round number) are not here: a public page DESCRIBES them, and the notice scan has its own noun list.
 */
const INVITE_PHRASES: readonly string[] = [
  String.raw`\bcome on back\b|\bhop (?:in|back|on|right)\b|\bfresh start\b`,
  String.raw`\bhave (?:fun|a go|another go|a try|another try|a flutter|a blast|a great time)\b|\benjoy (?:yourself|yourselves|the (?:games?|play|ride|tables?|action|fun)|our (?:games?|tables?))\b|\bgo and enjoy\b`,
  String.raw`\b(?:log|sign) ?in and (?:have|play|enjoy|start|join|spin|bet|try|get|win|jump|dive)\b`,
  String.raw`\b(?:start|begin|resume) (?:a |your |the |another )?(?:new |fresh )?session\b`,
  String.raw`\btry your luck\b|\bfeel(?:ing)? lucky\b|\bspin to win\b|\b(?:bet|play) to win\b|\bplace your bets?\b|\bplace (?:a|another) (?:bet|wager)\b|\bget started (?:now|today|here|right away|immediately)\b|\bhave (?:a|another) (?:go|try|spin|flutter)\b|\bjump (?:back )?in\b`,
  String.raw`${CLAUSE_START}(?:start|begin|resume|continue|try|go|head|hop|jump|dive|come|enjoy|spin|bet|place|grab)\b(?: [a-z']+){0,2}? (?:sessions?|games?|rounds?|fun|go|luck|play|lobby|back|spins?|bets?|action|tables?|yourself|yourselves|ahead)\b(?! (?:responsibly|safely|history|data|limits?|is|are|was|were|stops?)\b)`,
];

/**
 * INVITING forms (fx16, verify4 security#1 / security#2). The first essential scan (fx14) blocked every NOUN of the product
 * (loss, winnings, payouts, odds, games, entries, rounds, play history) and so refused ordinary service and regulatory sentences
 * ("Your loss limit changes on 1 January", "Games are paused for maintenance", "Payouts of DEMO credits are unaffected", "Entries
 * already made stay valid") while it still let re-engagement through ("welcome back", "dive back in", "another go", "wager", "spin",
 * "the wheel", "newest releases in the lobby"). It now looks for the things that INVITE: a verb that asks the reader to play, join,
 * enter, claim, bet, come back, top up or look at the catalogue, an offer or a prize, a specific title, and "the next round / draw /
 * game". A plain noun in a service sentence is not an invitation; a round named by its number ("round #1250 closes at 20:00") is not
 * one either. Advisory like every word list: the reviewer's "this really is a service notice" tick is the control.
 */
const ESSENTIAL_INVITE_RE = new RegExp(
  [
    // play and bet — "play history", "play responsibly" are service words; any other "play" is the invitation
    // "play" after if / when / whether / that / the / your … is the NOUN of a sentence about play ("take a break if play stops being fun")
    String.raw`(?<!\b(?:if|when|whether|that|because|while|any|your|the|of|our|their|its|no|is|about|how) )\bplay(?:s|ing)?\b(?!\s+(?:responsibly|safe|safely|fair|history|histories|sessions?|times?|data|limits?|records?|activity|statements?|summary|reports?)\b)`,
    String.raw`\b(?:place|make|take) (?:a|an|your|another|more) (?:bet|wager|stake)s?\b|\bbet (?:now|today|tonight|on|again|more|big)\b|\bbetting\b|\bwager(?:s|ed|ing)?\b`,
    String.raw`\bspin(?:s|ning)?\b|\bwheel\b`,
    // join / enter / claim / sign up
    String.raw`\b(?:join|joins|joined|joining|rejoin|rejoining|sign ?up|register now|claim|grab|reserve|book now)\b(?! (?:the )?(?:waiting list|queue))`,
    String.raw`\benter(?:s|ing)? (?:the |a |an |our |your |this |next |today'?s )?(?:round|draw|pool|game|table|tournament|jackpot|race|raffle|prize|lobby|now|today)\b`,
    // come back / return / re-engagement
    String.raw`\b(?:come|coming|came) back\b|\bwelcome back\b|\bget(?:ting)? back in\b|\bback in (?:the |our |your )?(?:action|game|games|play|lobby|round|rounds|pool|swing|business|style|town|mix)\b|\bdiv(?:e|ing) (?:back )?in(?:to)?\b`,
    String.raw`\b(?:get|getting|go|going|back) (?:back )?(?:to|in) (?:the )?(?:games?|tables?|lobby|play|action|rounds?|pool)\b`,
    String.raw`\breturn(?:s|ing)? to (?:the |our |your )?(?:games?|tables?|lobby|play|action|rounds?|pool)\b`,
    String.raw`\b(?:we |i )?miss(?:ed)? you\b|\bwaiting for you\b|\bawaits? you\b`,
    String.raw`\bjump(?:ing)? (?:in|back)\b|\bpick up where\b|\bcontinue where you\b|\bkeep going\b|\bcarry on playing\b|\bkeep (?:on )?playing\b`,
    String.raw`\banother (?:go|spin|round|hand|try|game|shot|chance)\b|\btry your luck\b|\bfancy (?:a|another)\b|\bfeel(?:ing)? lucky\b|\bcheck out\b`,
    String.raw`\b(?:your|take your|grab a|grab your) (?:seat|place|spot)\b`,
    String.raw`\bstart(?:ing)? (?:a |the |your )?(?:game|round|hand|spin|bet|session)\b`,
    // "the next round / draw / game" is an event to attend ("round #1250" and "entries already made" are references, not invitations)
    String.raw`\b(?:next|new|upcoming|coming) (?:round|draw|game|hand|tournament)s?\b`,
    // the catalogue and the lobby
    String.raw`\b(?:newest|latest|new) (?:games?|releases?|titles?|slots?|tables?|originals)\b|\bnewest\b|\breleases\b|\btitles\b|\blobby\b|\bfavou?rite (?:games?|tables?)\b`,
    // fx19 (verify5 security#7): the phrasings the first lists missed, shared with the public-page scan
    ...INVITE_PHRASES,
  ].join('|'),
);
/**
 * Promotional NOUNS and outcome verbs of an offer ("winnings", "losses", "payouts", "returns", "odds", "stakes" are not in this list). A
 * NEGATED outcome verb is the safer-gambling disclosure, not the promise ("There is no guarantee of winning", "We cannot guarantee
 * that you will win", "No win is guaranteed"): the same negation look-behind the prohibited rules use.
 */
const ESSENTIAL_PROMO_RE = new RegExp(
  [
    // "Winning is never guaranteed", "Wins are not guaranteed", "Winning cannot be guaranteed" (the negation AFTER the word) and "No win is guaranteed" (before) are the disclosure
    String.raw`${notNegated('guarantee|guaranteed|guarantees|of|will|you|that', 5)}\b(?:wins?|winning|winners?|won)\b(?! (?:(?:is|are|was|will|can|could|should|would|must) (?:never|not|no longer) (?:be )?|(?:cannot|can'?t|can not|never|not) (?:be )?)(?:guaranteed|certain|assured|promised|predictable|predicted|a certainty)\b)`,
    String.raw`\b(?:bonus(?:es)?|promo(?:tions?)?|${NOT_OFFER_VERB}offers?|rewards?|cashback|rakeback|prizes?|jackpots?|free (?:spins?|credits?|bets?|chips?|gift)|profits?|earn(?:s|ed|ing)?|lucky|vip|gifts?|tournaments?|leaderboards?|raffles?|seats?|tables?)\b`,
  ].join('|'),
);
/**
 * What an ESSENTIAL notice may be about: the service topics of every announcement PLUS the safer-gambling and regulatory ones a
 * regulatory or warning notice really carries (fx16, verify4 runner#2: "Never chase your losses", "Nothing is risk free", "This
 * platform runs DEMO credits only; they have no cash value" named no topic and could not be published).
 */
const ESSENTIAL_TOPIC_RE =
  /\b(?:gambling|gaming|responsible (?:gambling|gaming|play)|self ?exclu(?:de|ded|sion)|cooling ?off|reality check|demo credits?|cash value|take a break|risk|chas(?:e|ing) (?:your |the )?losses|(?:deposit|loss|session|time|spend(?:ing)?|wager) limits?|problem gambling|safer|guarantee(?:d|s)?|unavailab(?:le|ility)|not available|temporarily (?:closed|paused|suspended)|offline|interruptions?|disruptions?|degraded|vpn|geo ?(?:block|restrict)\w*|restricted (?:countr(?:y|ies)|regions?|territor(?:y|ies))|jurisdictions?)\b/;
/** A specific catalogue title (the generic words "game" and "games" are ordinary service nouns). */
const ESSENTIAL_TITLE_RE = new RegExp(String.raw`\b(?:${GAME_TITLES})\b`);

/**
 * The second scan for an ESSENTIAL service notice (maintenance, warning, regulatory — verify3 security#0, reworked in fx16). These
 * notices are the only ones that may reach players who cannot play (self-excluded, cooling-off) or are not onboarded, so they must be
 * about the service and nothing else: any inviting wording, offer, add-funds call, specific title, seat or table is a BLOCKING
 * finding, and the text must name a service topic. It reads the same normalised readings as the rules. The scan is advisory like every
 * word list; the reviewer's "this really is a service notice" checklist item is the control.
 *
 * `texts` are the title and the message of ONE notice; the topic requirement is judged on all of them together. An INFO notice whose
 * site banner is on gets the same WORDING scan (its text is shown to every visitor, self-excluded players included) but not the topic
 * requirement.
 */
export function scanEssentialNotice(texts: readonly string[]): EssentialNoticeScan {
  const wording = new Set<string>();
  let hasServiceTopic = false;
  for (const text of texts) {
    for (const v of normalizedVariants(text)) {
      for (const re of [OFFER_RE, ESSENTIAL_INVITE_RE, FUNDS_CTA_RE, ESSENTIAL_TITLE_RE, ESSENTIAL_PROMO_RE]) {
        const m = re.exec(v);
        if (m) wording.add(m[0]);
      }
      if (SERVICE_CONTEXT_RE.test(v) || ESSENTIAL_TOPIC_RE.test(v)) hasServiceTopic = true;
    }
  }
  return { wording: [...wording], hasServiceTopic };
}

// ── public pages (CMS): the inviting forms ───────────────────────────────────────────────────────────────────────────


/**
 * INVITING forms for a PUBLIC PAGE (a CMS page: terms, help, a promotion's key-terms page — fx18, verify4 runner#3). A page is shown to
 * everybody, self-excluded and cooling-off players included, so it may DESCRIBE a bonus, a deposit limit, a draw or a round but may not
 * INVITE: no "play now", "start playing … now", "we miss you", "your seat is waiting", "return to the tables", "claim your seat",
 * "join the next draw", "enter round 1250 now", "claim your welcome bonus". The scan looks for the invitation (an imperative verb at the
 * start of a clause with its target, a time word, or a re-engagement phrase), never for the noun: "the welcome bonus is a locked balance
 * of DEMO credits", "you may return to the games after the cooling-off period", "enter the round number to verify a result" and "play
 * stops being fun" pass. The add-funds calls ("top up now", "deposit now for double credits") are the `funds_call` rule, which every
 * kind gets. English wording only (a Portuguese page is read by the reviewer): advisory like every word list.
 */
export const PUBLIC_PAGE_INVITE_RE = new RegExp(
  [
    // play
    String.raw`\bplay (?:now|today|tonight|again|here|instantly|immediately)\b`,
    String.raw`${CLAUSE_START}(?:play|start playing|begin playing|keep playing|continue playing|resume playing)\b(?! (?:responsibly|safe|safely|fair|history|histories|data|limits?|records?|sessions?|times?|activity|is|are|was|were|has|have|can|may|might|will|would|should|must|stops?|always|never|carries|involves|means|depends|on this|with)\b)`,
    String.raw`\b(?:start|begin|resume|keep|continue) playing\b[^.!?]{0,30}\b(?:now|today|tonight|right away|immediately|again)\b`,
    String.raw`\blet'?s play\b|\b(?:ready|time) to play\b|\bcome and (?:play|join|enter|claim|win)\b`,
    // re-engagement
    String.raw`\bwelcome back\b|\b(?:we |i )?miss(?:ed)? you\b|\bwaiting for you\b|\bawaits? you\b|\bwhere you left off\b|\bpick up where\b|\bcontinue where you\b`,
    String.raw`\byour (?:account|seat|place|spot|table) (?:has been|is|was) (?:quiet|inactive|waiting|ready|reserved|held)\b`,
    String.raw`\bcome back (?:and (?:play|claim|join|enter|win|spin|bet|try|take|grab|reserve)|soon|now|today|tonight|to (?:the |our )?(?:games?|tables?|lobby|play|pool|action|casino|us))\b`,
    String.raw`${CLAUSE_START}(?:return|go back|get back|head back|jump back|dive back) (?:to|in)\b[^.!?]{0,25}\b(?:games?|tables?|lobby|rounds?|casino|play|action|pool)\b`,
    String.raw`\bjump(?:ing)? in\b|\bdiv(?:e|ing) (?:back )?in(?:to)?\b`,
    // seats, places and entry
    String.raw`\b(?:your|take your|grab a|grab your|claim your|reserve your|secure your|book your|save your) (?:seat|spot)\b|\b(?:take|claim|reserve|secure|book) your place\b`,
    String.raw`${CLAUSE_START}(?:claim|grab|reserve|book|take|secure) (?:your|a|an|the|this) (?:seat|spot|place)\b`,
    String.raw`${CLAUSE_START}(?:join|rejoin|enter)\b(?: (?:the|a|an|our|this|today'?s|tonight'?s))? (?:next|upcoming|new|current|latest|live) (?:round|draw|game|table|tournament|race|raffle|pool)\b`,
    String.raw`${CLAUSE_START}(?:join|rejoin|enter)\b[^.!?]{0,30}\b(?:now|today|tonight|right away|immediately|before it (?:closes|ends|starts|locks))\b`,
    String.raw`\b(?:join|sign ?up|register|claim|grab|book|reserve|bet|spin) (?:now|today|tonight|right away|immediately)\b`,
    // rewards as a call
    String.raw`${CLAUSE_START}(?:claim|grab|get) (?:your|a|an|the|this|today'?s|our) (?:(?:free|welcome|daily|bonus|extra|demo|weekly) )*(?:bonus|reward|prize|gift|spins?|credits?|cashback|rakeback|offer|welcome)\b`,
    String.raw`\b(?:double|triple|2x|3x) (?:credits|bonus|rewards?|prizes?|winnings|points)\b`,
    // fx19 (verify5 security#7): the invitations the essential-notice scan already knew, and a bare add-funds imperative ("Top up your balance.")
    ...INVITE_PHRASES,
    String.raw`${CLAUSE_START}(?:top ?up|re-?fill|reload)\b(?! (?:the |this |your )?(?:page|app|site|website|browser|tab|window|screen|status|list|view))(?: (?:your|the|more|some|extra|funds?|credits?|balance|account|wallet|usdt))`,
    String.raw`\bfancy (?:a|another)\b|\bwelcome back\b|\bback in the game\b`,
  ].join('|'),
);

/** The inviting wording found in the texts of a public page (title and body of each language; normalised readings), deduplicated. */
export function scanPublicPageInvitation(texts: readonly string[]): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    for (const v of normalizedVariants(text)) {
      for (const m of allMatches(PUBLIC_PAGE_INVITE_RE, v)) found.add(m.replace(/^[.!?:;] ?|^\d[.)] /u, '').trim());
    }
  }
  return [...found];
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
