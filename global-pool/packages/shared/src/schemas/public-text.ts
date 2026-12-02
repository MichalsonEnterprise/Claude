/**
 * ONE guard for every free text an admin types and a player (or any visitor) can read: status banner messages, incident
 * titles / summaries / updates, the web-component note, maintenance text AND the public message of a game status request
 * (verify wave 3 pass 2, security#5). It lives in its own file so `admin-system.ts` and `admin-games.ts` share it.
 *
 * What it refuses (BEST EFFORT, see "honest limit"): a link or a web address of any shape (a scheme such as `https://`, `hxxps://`,
 * `javascript:`; `www.`; ANY dotted host name regardless of its top-level domain; a defanged spelling such as `evil[.]example`,
 * `evil (dot) example` or `evil dot example`), an `@handle` or an e-mail address, and anything that looks like a wallet address
 * or a transaction / key hash (a hex run of 40 or more characters, a base58 run of 32 to 44 characters that looks random, a
 * Bitcoin / Tron address), after the text was normalised.
 *
 * Also refused (fx14, verify3 security#6): a scheme-less IPv4 / IPv6 literal with an optional port or path, a host written with
 * spaces around its dots or slashes (`evil . example`, `evil. example/login`, `tinyurl com/abc`, `e v i l . c o m`), a spaced-out
 * scheme (`h t t p s : / / evil . example`), a phone number shape (`+44 7700 900123`, `00 44 …`, `(555) 123-4567`), an HTML tag, a
 * request for a recovery phrase, private key, password, PIN or one-time code. Every one of these is a SHAPE check: BEST EFFORT, not a
 * security boundary (a determined author can still phrase a lure the filter does not know; see the honest limit).
 *
 * Normalisation (NFKC, then): format and control characters (zero-width space / joiner, soft hyphen, bidi marks, BOM) removed, the
 * dot look-alikes U+3002 / U+FF61 / U+FF0E / U+2024 turned into a full stop, bracketed `[.]` `(.)` `{.}` `[dot]` `(dot)` `[at]`
 * `(at)` `[:]` reread as the character they hide, `dot` between two word characters reread as a full stop, and — for the address
 * checks only — all white space and the separators `. , _ - :` removed ("0x 5290 …" with spaces inside is still an address).
 *
 * Also refused (fx16, verify4 security#0 / security#10): markdown link syntax (`[text](target)`, `![alt](src)`), an HTML entity that spells
 * markup (`&lt;`, `&#x3C;`), and a request to VERIFY / CONFIRM / UPDATE / VALIDATE / RESTORE / UNLOCK … "your wallet / account /
 * password / seed / recovery / credentials / card / identity" (the canonical phishing lure: "verify your wallet to keep your balance").
 * A negation directly in front of the verb ("never verify your account for anyone") exempts the sentence, as for the credential
 * request. The same guard now protects EVERY marketing text (banner, promotion, announcement, notification, referral campaign and
 * CMS page copy: see `marketing.ts`), with the `subject` of the message set to "marketing text".
 *
 * HONEST LIMIT: a filter cannot prove text is free of a link. Public text is typed by ONE admin (reason + fresh code) and the web
 * renders it as plain text (no markdown, no HTML), so a link would at worst be text a visitor copies; this guard keeps the obvious
 * phishing shapes out and is documented as best-effort, not as a security boundary. A text without spaces that happens to look
 * random (32+ mixed-case letters and digits) is refused as a possible address: the message says so and the admin rewrites it.
 * Whether public text should need a second admin stays an owner question.
 */
import type { z } from 'zod';

const DOT_LOOKALIKES = /[。｡．․﹒]/gu;

/** The text as the checks see it (NFKC, invisible characters removed, defanged spellings re-read). */
export function normalizePublicText(raw: string): string {
  let s = raw.normalize('NFKC');
  // format characters (zero-width, soft hyphen, bidi, BOM) and control characters other than tab / line breaks
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  s = s.replace(/[\p{Cf}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, '');
  s = s.replace(DOT_LOOKALIKES, '.');
  // defanged characters: evil[.]example, evil(dot)example, support[at]evil, hxxps[:]//evil
  s = s.replace(/(?<=[\p{L}\p{N}])\s*[[({]\s*(?:\.|dot)\s*[\])}]\s*(?=[\p{L}\p{N}])/giu, '.');
  s = s.replace(/(?<=[\p{L}\p{N}])\s*[[({]\s*(?:@|at)\s*[\])}]\s*(?=[\p{L}\p{N}])/giu, '@');
  s = s.replace(/[[({]\s*:\s*[\])}]/gu, ':');
  // "evil dot example" reads as a host name; the lone word "dot" between two word characters is rare in status text
  s = s.replace(/(?<=[\p{L}\p{N}])\s+dot\s+(?=[\p{L}\p{N}])/giu, '.');
  return s;
}

/** Schemes that are links by themselves. */
const SCHEME_ALWAYS = /\b(?:https?|hxxps?|ftp|sftp|ssh|wss?|javascript|vbscript|mailto|magnet)\s?:/iu;
/** Schemes that are also ordinary words ("Data: 5 ms"): a link only when the colon is followed at once by the target. */
const SCHEME_TIGHT = /\b(?:file|data|blob|tel|sms|tg|telegram|whatsapp|skype|intent|bitcoin|ethereum|tron|solana)\s?:(?=\S)/iu;
/** Anything that is followed by `://` or `:\\`. */
const ANY_SCHEME_SLASHES = /\b[\p{L}][\p{L}\p{N}+.-]{1,24}:\s?(?:\/\/|\\\\)/u;
const WWW = /\bwww\s?\./iu;
/** `label.tld` with letters as the last label: "evil.example", "bit.ly", "update.We" (a missing space after a full stop reads the same). */
const DOTTED_HOST =
  /(?<![\p{L}\p{N}])[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?)*\.\p{L}{2,}(?![\p{L}\p{N}])/u;
/** `@name` that contains a letter ("@gp_support"), not "@1800". */
const HANDLE = /(?<![\p{L}\p{N}_@])@(?=[\p{L}\p{N}_.]*\p{L})[\p{L}\p{N}_.]{3,}/u;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/u;

/** Runs of three or more single letters separated by one space ("e v i l"): joined for the HOST checks only. */
const SPACED_LETTERS = /(?<![\p{L}\p{N}])(?:\p{L} ){2,}\p{L}(?![\p{L}\p{N}])/gu;

/**
 * The text re-read for the host / scheme / IP checks: single letters re-joined, spaces around a dot or a slash taken out when the
 * shape says "address" — `evil . example`, `evil .example`, `evil. example/login` (a dot followed by a word and a path), a spaced
 * scheme `h t t p s : / /`. Ordinary sentences ("Done. We are back") are left alone: a dot with no space before it and a word without
 * a slash after it is a full stop.
 */
function addressReading(t: string): string {
  let s = t.replace(SPACED_LETTERS, (m) => m.replaceAll(' ', ''));
  s = s.replace(/\s*:\s*\/\s*\/\s*/gu, '://');
  s = s.replace(/(?<=[\p{L}\p{N}])\s+\.\s*(?=[\p{L}\p{N}])/gu, '.');
  s = s.replace(/(?<=[\p{L}\p{N}])\.\s+(?=[\p{L}\p{N}-]+\s?\/)/gu, '.');
  return s;
}

/** `name tld/path` — a host written with a space where the dot belongs ("tinyurl com/abc"). */
const SPACED_TLD_PATH =
  /(?<![\p{L}\p{N}])[\p{L}\p{N}][\p{L}\p{N}-]{1,}\s(?:com|net|org|io|xyz|top|ly|co|me|app|info|biz|link|site|online|club|live|bet|vip|win|cc|tk|ml|ga|cf|gq|zip|support|help|casino)\s?\/[\p{L}\p{N}]/iu;
const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
/** A scheme-less IPv4 address with an optional port and path ("203.0.113.7/claim", "203.0.113.7:8080"). */
const IPV4 = new RegExp(`(?<![\\p{L}\\p{N}.])${OCTET}(?:\\.${OCTET}){3}(?![\\p{L}\\p{N}]|\\.\\p{N})`, 'u');
/** An IPv6 literal: a full eight groups, or a compressed form with `::` (a clock time such as 12:30:45 is neither). */
const IPV6 =
  /(?<![\p{L}\p{N}:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,7}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?|::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}))(?![\p{L}\p{N}:])/iu;
/** A phone number: an international `+` / `00` prefix with at least eight digits, or a bracketed area code. */
const PHONE =
  /(?<![\p{L}\p{N}])\+\s?\d[\d\s().-]{6,}\d|(?<![\p{L}\p{N}])00\s?\d{1,3}(?:[\s.-]?\d{2,6}){2,4}(?![\p{L}\p{N}])|\(\d{3}\)\s?\d{3}[\s.-]\d{4}/u;
const HTML_TAG = /<\/?[a-z][^>]*>/iu;
/** Secrets are never asked for in status text, in any verb: recovery phrase, seed phrase, private key, mnemonic. */
const SECRET_NOUN = /\b(?:seed|recovery|secret|backup) (?:phrase|words?)\b|\bprivate key\b|\bmnemonic\b|\bkeystore\b/iu;
/**
 * A request (imperative verb within a few words) for a password, PIN, one-time code or card data. "Do not share your password" is
 * the warning, not the request: a negation directly in front of the verb exempts it.
 */
const CREDENTIAL_REQUEST =
  /(?<!\b(?:do not|don'?t|never|not|should not|must not|cannot|can ?not|won'?t) (?:ever |please |be |to )?)\b(?:enter|send|share|provide|type|paste|submit|give|reply with|confirm|verify|tell us|read out)\b[^.!?]{0,30}\b(?:password|passcode|pin|otp|one[- ]time (?:code|password)|authenticator|2fa|verification code|security code|login details|sign[- ]in details|card number|cvv)\b/iu;

/**
 * "Verify your wallet", "confirm your account", "update your password", "re-verify your recovery details": the lure itself, not a secret
 * noun (fx16, verify4 security#10). Verbs: verify, confirm, validate, authenticate, update, renew, restore, unlock, reactivate. Up to two
 * filler words may sit between "your" and the noun ("your crypto wallet", "your account details"). A negation directly in front of the
 * verb ("never verify your wallet for anyone") exempts it, like CREDENTIAL_REQUEST. "Verify your identity" is NOT listed: it is the
 * KYC wording of a genuine service notice (a service topic); "connect / link / secure / reset your …" are ordinary product verbs.
 */
const ACCOUNT_REQUEST =
  /(?<!\b(?:do not|don'?t|never|not|should not|must not|cannot|can ?not|won'?t) (?:ever |please |be |to )?)\b(?:re-?)?(?:verify(?:ing)?|confirm(?:ing)?|validat(?:e|ing)|authenticat(?:e|ing)|updat(?:e|ing)|renew(?:ing)?|restor(?:e|ing)|unlock(?:ing)?|reactivat(?:e|ing))\b(?: and (?:re-?)?(?:verify|confirm|update|validate))?\s+(?:your|ur)\s+(?:[\p{L}-]+\s+){0,2}(?:wallets?|accounts?|passwords?|passcodes?|pins?|seeds?|recovery|credentials|private keys?|2fa|authenticator|(?:card|bank|payment|log-?in|sign-?in|security) (?:details|information|data))\b/iu;
/** Markdown link or image syntax: `[click here](https://…)`, `![x](y)`. */
const MARKDOWN_LINK = /!?\[[^\]\n]{0,200}\]\(\s*[^)\n]{0,500}\)/u;
/** An HTML entity that spells markup or a quote (`&lt;`, `&#60;`, `&#x3c;`): refused so no renderer can decode it into a tag. */
const HTML_ENTITY = /&(?:#x?[0-9a-f]{1,8}|lt|gt|quot|apos|amp|nbsp);/iu;

/** A base58 run of 32 to 44 characters that looks random: digits, upper and lower case, and frequent changes between them. */
function hasBase58Address(compact: string): boolean {
  for (const m of compact.matchAll(/[1-9A-HJ-NP-Za-km-z]{32,}/g)) {
    // a longer run is judged in 44-character windows (an address glued to words around it is still an address)
    const run = m[0];
    for (let at = 0; at + 32 <= run.length; at += 8) {
      const w = run.slice(at, at + 44);
      if (w.length < 32) break;
      if (!/[1-9]/.test(w) || !/[A-Z]/.test(w) || !/[a-z]/.test(w)) continue;
      const cls = (c: string) => (/[1-9]/.test(c) ? 0 : /[A-Z]/.test(c) ? 1 : 2);
      let changes = 0;
      for (let i = 1; i < w.length; i++) if (cls(w[i]!) !== cls(w[i - 1]!)) changes++;
      // random base58 changes class on ~62 % of the steps; words with capitals at their start on ~20 %
      if (changes / (w.length - 1) >= 0.4) return true;
    }
  }
  return false;
}

/** A hex run of 40 or more characters: `0x…` always; without the prefix only when it mixes digits and a-f letters (not a list of numbers). */
function hasHexRun(compact: string): boolean {
  for (const m of compact.matchAll(/(?:0x)?[0-9a-fA-F]{40,}/g)) {
    if (/^0x/i.test(m[0])) return true;
    if (/[0-9]/.test(m[0]) && /[a-fA-F]/.test(m[0])) return true;
  }
  return false;
}

/** What was found (a stable code for tests and audit detail); `publicTextProblem` turns it into the sentence the admin reads. */
export type PublicTextIssue =
  | 'html'
  | 'link'
  | 'email'
  | 'handle'
  | 'host'
  | 'ip'
  | 'phone'
  | 'credential'
  | 'account_request'
  | 'wallet';

const ISSUE_TEXT: Record<PublicTextIssue, (subject: string) => string> = {
  html: (s) => `HTML is not allowed in ${s}`,
  link: (s) => `Links are not allowed in ${s}`,
  email: (s) => `E-mail addresses are not allowed in ${s}`,
  handle: (s) => `Handles (@name) are not allowed in ${s}`,
  host: (s) => `Links and web addresses are not allowed in ${s}`,
  ip: (s) => `IP addresses are not allowed in ${s}`,
  phone: (s) => `Phone numbers are not allowed in ${s}`,
  credential: (s) => `Requests for passwords, codes or recovery phrases are not allowed in ${s}`,
  account_request: (s) => `Asking players to verify, confirm or update their wallet, account or password is not allowed in ${s}`,
  wallet: (s) => `Wallet addresses and hashes are not allowed in ${s}`,
};

/** The first thing the guard objects to (see the header for what is checked), or null. Pure; never throws. */
export function publicTextIssue(text: string): PublicTextIssue | null {
  const t = normalizePublicText(text);
  // the same checks on the "address reading": spaces inside a host, a scheme or an IP address taken out (fx14, security#6)
  const a = addressReading(t);
  if (HTML_TAG.test(t) || HTML_ENTITY.test(t)) return 'html';
  if (MARKDOWN_LINK.test(t)) return 'link';
  for (const r of t === a ? [t] : [t, a]) {
    if (SCHEME_ALWAYS.test(r) || SCHEME_TIGHT.test(r) || ANY_SCHEME_SLASHES.test(r) || WWW.test(r)) return 'link';
  }
  if (EMAIL.test(t) || EMAIL.test(a)) return 'email';
  if (HANDLE.test(t)) return 'handle';
  if (DOTTED_HOST.test(t) || DOTTED_HOST.test(a) || SPACED_TLD_PATH.test(t)) return 'host';
  if (IPV4.test(t) || IPV4.test(a) || IPV6.test(t) || IPV6.test(a)) return 'ip';
  if (PHONE.test(t)) return 'phone';
  if (SECRET_NOUN.test(t) || CREDENTIAL_REQUEST.test(t)) return 'credential';
  if (ACCOUNT_REQUEST.test(t)) return 'account_request';
  // address shapes, also on the text with white space and separators removed ("0x 5290 … EE7")
  const compact = t.replace(/[\s._:,-]+/gu, '');
  if (
    hasHexRun(compact) ||
    /\bbc1[a-z0-9]{25,87}\b/i.test(t) ||
    /\b[13][a-km-zA-HJ-NP-Z1-9]{25,34}\b/.test(t) ||
    /\bT[1-9A-HJ-NP-Za-km-z]{33}\b/.test(t) ||
    hasBase58Address(compact)
  )
    return 'wallet';
  return null;
}

/**
 * Returns the problem as a sentence, or null when the text is fine. `subject` names what the text is for ("public status text" for the
 * S5 / S6 / G3 texts, "marketing text" for the marketing kinds). Pure; never throws.
 */
export function publicTextProblem(text: string, subject = 'public status text'): string | null {
  const issue = publicTextIssue(text);
  return issue === null ? null : ISSUE_TEXT[issue](subject);
}

/**
 * A zod string that refuses links, handles, e-mail addresses, wallet addresses, markup and requests for credentials (see
 * `publicTextProblem`). `subject` is the end of the message: "…is not allowed in <subject>".
 */
export const plainPublicText = (s: z.ZodString, subject = 'public status text') =>
  s.refine((v) => publicTextProblem(v, subject) === null, {
    error: (iss) => publicTextProblem(String(iss.input), subject) ?? 'Not allowed',
  });
