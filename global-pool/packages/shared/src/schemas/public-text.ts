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

/** Returns the problem, or null when the text is fine. Pure; never throws. */
export function publicTextProblem(text: string): string | null {
  const t = normalizePublicText(text);
  // the same checks on the "address reading": spaces inside a host, a scheme or an IP address taken out (fx14, security#6)
  const a = addressReading(t);
  if (HTML_TAG.test(t)) return 'HTML is not allowed in public status text';
  for (const r of t === a ? [t] : [t, a]) {
    if (SCHEME_ALWAYS.test(r) || SCHEME_TIGHT.test(r) || ANY_SCHEME_SLASHES.test(r) || WWW.test(r))
      return 'Links are not allowed in public status text';
  }
  if (EMAIL.test(t) || EMAIL.test(a)) return 'E-mail addresses are not allowed in public status text';
  if (HANDLE.test(t)) return 'Handles (@name) are not allowed in public status text';
  if (DOTTED_HOST.test(t) || DOTTED_HOST.test(a) || SPACED_TLD_PATH.test(t))
    return 'Links and web addresses are not allowed in public status text';
  if (IPV4.test(t) || IPV4.test(a) || IPV6.test(t) || IPV6.test(a))
    return 'IP addresses are not allowed in public status text';
  if (PHONE.test(t)) return 'Phone numbers are not allowed in public status text';
  if (SECRET_NOUN.test(t) || CREDENTIAL_REQUEST.test(t))
    return 'Requests for passwords, codes or recovery phrases are not allowed in public status text';
  // address shapes, also on the text with white space and separators removed ("0x 5290 … EE7")
  const compact = t.replace(/[\s._:,-]+/gu, '');
  if (
    hasHexRun(compact) ||
    /\bbc1[a-z0-9]{25,87}\b/i.test(t) ||
    /\b[13][a-km-zA-HJ-NP-Z1-9]{25,34}\b/.test(t) ||
    /\bT[1-9A-HJ-NP-Za-km-z]{33}\b/.test(t) ||
    hasBase58Address(compact)
  )
    return 'Wallet addresses and hashes are not allowed in public status text';
  return null;
}

/** A zod string that refuses links, handles, e-mail addresses and wallet addresses (see `publicTextProblem`). */
export const plainPublicText = (s: z.ZodString) =>
  s.refine((v) => publicTextProblem(v) === null, { error: (iss) => publicTextProblem(String(iss.input)) ?? 'Not allowed' });
