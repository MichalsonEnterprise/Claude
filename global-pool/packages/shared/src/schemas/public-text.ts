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

import { normalizedVariants } from './marketing-copy';

const DOT_LOOKALIKES = /[。｡．․﹒]/gu;

/** The text as the checks see it (NFKC, invisible characters removed, defanged spellings re-read). */
export function normalizePublicText(raw: string): string {
  let s = raw.normalize('NFKC');
  // format characters (zero-width, soft hyphen, bidi, BOM) and control characters other than tab / line breaks
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  s = s.replace(/[\p{Cf}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, '');
  s = s.replace(DOT_LOOKALIKES, '.');
  // percent-encoded separators of an address: evil%2Eexample%2Flogin, https%3A%2F%2Fevil, support%40evil
  s = s.replace(/%(?:2e|2f|3a|40|5c)/giu, (m) => String.fromCharCode(Number.parseInt(m.slice(1), 16)));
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
const DOTTED_HOST_GLOBAL = new RegExp(DOTTED_HOST.source, 'gu');
/**
 * A file name is not a host: "Export files use the .csv format", "The folder holds terms.pdf" (verify5 security#8). Only extensions that
 * are NOT top-level domains (`.zip`, `.md`, `.sh`, `.mov` are, so `evil.zip` stays refused); the host in front of an extension is still
 * judged ("evil.example.pdf" is the host evil.example).
 */
const FILE_EXTENSIONS = new Set(['pdf', 'csv', 'tsv', 'txt', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'png', 'jpg', 'jpeg', 'gif', 'json', 'xml', 'rtf']);
/** "Monday.Tuesday are closed" (a missing space after a full stop between two day or month names) reads like label.tld but is not one. */
const CALENDAR_WORDS = new Set([
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
]);
/** A dotted host name anywhere in `s`, after the file-name and calendar exemptions. */
function hasDottedHost(s: string): boolean {
  for (const m of s.matchAll(DOTTED_HOST_GLOBAL)) {
    const parts = m[0].toLowerCase().split('.');
    if (FILE_EXTENSIONS.has(parts[parts.length - 1]!)) {
      parts.pop();
      if (parts.length >= 2) return true; // "evil.example.pdf": the host in front of the extension
      continue;
    }
    if (parts.length === 2 && CALENDAR_WORDS.has(parts[0]!) && CALENDAR_WORDS.has(parts[1]!)) continue;
    return true;
  }
  return false;
}
/** Leetspeak TLDs of a lure host ("globalpool-support.c0m"): the digit reading is judged for these few only (a general leet reading would flag "v2.0b"). */
const LEET_TLD_HOST = /(?<![\p{L}\p{N}])[\p{L}\p{N}][\p{L}\p{N}-]*\.(?:c0m?|n3t|0rg|1nfo|b1z|v1p|l1ve|s1te|l1nk|cl[uv]b|0nline|st0re)(?![\p{L}\p{N}])/iu;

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
/** "visit globalpool com slash login": the dot and the slash written as words. */
const SPOKEN_ADDRESS =
  /(?<![\p{L}\p{N}])[\p{L}\p{N}][\p{L}\p{N}-]{1,}\s(?:com|net|org|io|xyz|top|ly|co|me|app|info|biz|link|site|online|club|live|bet|vip|win|cc|tk|ml|ga|cf|gq|zip|support|help|casino)\s(?:slash|backslash|forward slash)(?![\p{L}\p{N}])/iu;
const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
/** A scheme-less IPv4 address with an optional port and path ("203.0.113.7/claim", "203.0.113.7:8080"). */
const IPV4 = new RegExp(`(?<![\\p{L}\\p{N}.])${OCTET}(?:\\.${OCTET}){3}(?![\\p{L}\\p{N}]|\\.\\p{N})`, 'u');
/** An IPv6 literal: a full eight groups, or a compressed form with `::` (a clock time such as 12:30:45 is neither). */
const IPV6 =
  /(?<![\p{L}\p{N}:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,7}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?|::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}))(?![\p{L}\p{N}:])/iu;
/** A phone number: an international `+` / `00` prefix with at least eight digits, or a bracketed area code. */
const PHONE =
  /(?<![\p{L}\p{N}])\+\s?\d[\d\s().-]{6,}\d|(?<![\p{L}\p{N}])00\s?\d{1,3}(?:[\s.-]?\d{2,6}){2,4}(?![\p{L}\p{N}])|\(\d{3}\)\s?\d{3}[\s.-]\d{4}/u;
/**
 * LOCAL phone shapes (verify5 security#4), no country prefix: a national trunk `0` number in two groups ("07700 900123", "020 7946 0958"),
 * the North-American 3-3-4 ("555-123-4567") and the 3-3-3 groups of a nine-digit mobile ("600 123 456"). Separators are one space, dot or
 * hyphen; a plain amount ("1,000.00") or a version ("2.4.1") has neither shape.
 */
const LOCAL_PHONE = new RegExp(
  [
    String.raw`(?<![\p{L}\p{N}.,])0\d{2,4}[\s.-]\d{3,4}(?:[\s.-]?\d{3,4})?(?![\p{L}\p{N}])`,
    String.raw`(?<![\p{L}\p{N}.,])\d{3}[\s.-]\d{3}[\s.-]\d{4}(?![\p{L}\p{N}])`,
    String.raw`(?<![\p{L}\p{N}.,])\d{3}[\s-]\d{3}[\s-]\d{3}(?![\p{L}\p{N}])`,
  ].join('|'),
  'u',
);
/** An IBAN without spaces ("DE89370400440532013000") or in groups of four: two capital letters, two digits, 11 to 30 more characters. */
const IBAN = /(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?:[A-Z0-9]{11,30}|(?: [A-Z0-9]{4}){3,7}(?: [A-Z0-9]{1,4})?)(?![\p{L}\p{N}])/u;
/** Markup: a tag with its `>`, an unclosed tag (`<img src=x onerror=…`), a tag with spaces inside (`< script >`). */
const HTML_TAG = /<\/?[a-z]|<\s{1,3}\/?\s*(?:script|img|iframe|svg|object|embed|link|style|body|html|form|input|meta|base|a|video|audio)\b/iu;
/** Secrets are never asked for in status text, in any verb: recovery phrase, seed phrase, passphrase, private key, mnemonic, "the 12 words". */
const SECRET_NOUN = new RegExp(
  [
    String.raw`\b(?:seed|recovery|secret|backup|wallet|master) ?(?:phrase|words?)\b`,
    String.raw`\bpass ?phrases?\b|\bprivate keys?\b|\bsecret keys?\b|\bmnemonics?\b|\bkeystore\b`,
    // "the 12 words of your wallet", "24-word"
    String.raw`\b(?:12|15|18|21|24|twelve|fifteen|eighteen|twenty[ -]?one|twenty[ -]?four)[ -]words?\b`,
    // other languages, accent-free reading (see `readings`): frase semilla / de recuperacion / secreta, phrase de recuperation / secrete,
    // Wiederherstellungsphrase, Seed-Phrase, fraza odzyskiwania, frase de recuperacao
    String.raw`\bfrase (?:de )?(?:recuperacion|recuperacao|semilla|secreta|seed)\b|\bphrase (?:de )?(?:recuperation|secrete|mnemonique)\b|\bwiederherstellungs ?phrase\b|\bseed ?-?phrase\b|\bfraza (?:odzyskiwania|seed|tajna)\b|\bclave privada\b|\bchave privada\b|\bcle privee\b|\bprivater schluessel\b|\bklucz prywatny\b`,
  ].join('|'),
  'iu',
);
/** Request verbs a lure uses to reach a secret (also the verbs a DENIAL sentence negates). */
const REQUEST_VERBS = String.raw`enter|send|share|provide|type|paste|submit|give|reply with|confirm|verify|tell us|read out|upload|post|forward|text|email|e-?mail|disclose|reveal|show|hand over|supply|input|scan`;
/**
 * A request (imperative verb within a few words) for a password, PIN, one-time code, card data, a key or a passphrase. "Do not share your
 * password" is the warning, not the request: a negation directly in front of the verb exempts it (and see `isDenial` for whole sentences).
 */
const CREDENTIAL_REQUEST = new RegExp(
  String.raw`(?<!\b(?:do not|don'?t|never|not|should not|must not|cannot|can ?not|won'?t) (?:ever |please |be |to )?)\b(?:${REQUEST_VERBS})\b[^.!?]{0,30}\b(?:password|passcode|pin|otp|one[- ]time (?:code|password)|authenticator|2fa|verification code|security code|login details|sign[- ]in details|card number|cvv)\b|(?<!\b(?:do not|don'?t|never|not|should not|must not|cannot|can ?not|won'?t) (?:ever |please |be |to )?)\b(?:${REQUEST_VERBS})\b[^.!?]{0,30}\b(?:your|ur) (?:[\p{L}-]+ ){0,2}keys?\b`,
  'iu',
);

/**
 * "Verify your wallet", "confirm your account", "update your password", "re-verify your recovery details": the lure itself, not a secret
 * noun (fx16, verify4 security#10). Verbs: verify, confirm, validate, authenticate, update, renew, restore, unlock, reactivate. Up to four
 * filler words may sit between the verb and "your" and up to four between "your" and the noun ("Verify now, quickly your Global Pool crypto
 * wallet"); for the strong verbs (verify … reactivate, not update / renew, which are also the first word of an ordinary status line
 * "Update: …") punctuation may sit in the gap ("Verify: your wallet", "Verify, your wallet"). "the / this / that / a" instead of "your" is read
 * for the strong verbs with the secret-bearing nouns only ("Please verify the wallet you use"). A negation directly in front of the verb
 * ("never verify your wallet for anyone") exempts it, like CREDENTIAL_REQUEST, and so does a help sentence that points at the settings
 * ("You can update your password in Account > Security").
 */
const NOT_NEGATED_BEFORE = String.raw`(?<!\b(?:do not|don'?t|never|not|should not|must not|cannot|can ?not|won'?t) (?:ever |please |be |to )?)`;
const STRONG_VERB = String.raw`(?:re-?)?(?:verify(?:ing)?|confirm(?:ing)?|validat(?:e|ing)|authenticat(?:e|ing)|restor(?:e|ing)|unlock(?:ing)?|reactivat(?:e|ing))`;
const WEAK_VERB = String.raw`(?:re-?)?(?:updat(?:e|ing)|renew(?:ing)?)`;
const ACCOUNT_NOUN = String.raw`(?:wallets?|accounts?|passwords?|passcodes?|pins?|seeds?|recovery|credentials|private keys?|2fa|authenticator|(?:card|bank|payment|log-?in|sign-?in|security) (?:details|information|data))\b`;
const SECRET_BEARING_NOUN = String.raw`(?:wallets?|passwords?|passcodes?|recovery (?:phrase|words?)|credentials|private keys?|2fa|authenticator)\b`;
const ACCOUNT_REQUEST = new RegExp(
  [
    String.raw`${NOT_NEGATED_BEFORE}\b${WEAK_VERB}\b\s+(?:your|ur)\s+(?:[\p{L}-]+\s+){0,4}${ACCOUNT_NOUN}`,
    String.raw`${NOT_NEGATED_BEFORE}\b${STRONG_VERB}\b(?: and (?:re-?)?(?:verify|confirm|update|validate))?[\s,:;]+(?:[\p{L}'-]+[\s,:;]+){0,4}?(?:your|ur)\s+(?:[\p{L}-]+\s+){0,4}${ACCOUNT_NOUN}`,
    String.raw`${NOT_NEGATED_BEFORE}\b${STRONG_VERB}\b[\s,:;]+(?:the|this|that|a|an)\s+(?:[\p{L}-]+\s+){0,2}${SECRET_BEARING_NOUN}`,
  ].join('|'),
  'iu',
);
/** "You can update your password in Account > Security": a help sentence that names where in the account the thing is done. */
const HELP_POINTER = /\bin (?:your |the |our )?(?:account|settings|security|profile|preferences|app|dashboard|wallet page|responsible gaming)\b/iu;
/** "Sign in again to keep your balance safe": a sign-in that comes with a protective purpose is the lure; "sign in again after maintenance" is not. */
const SIGNIN_LURE =
  /(?:^|[.!?:;] )(?:please |kindly |just |now |you must |you need to |you have to )?(?:sign|log)[ -]?in(?: again| now| here| first| immediately)? (?:to|so that|in order to) (?:keep|protect|secure|safeguard|restore|verify|confirm|unlock|avoid|prevent|reactivate|save|recover)\b/iu;

/**
 * The same lures in other languages (verify5 security#4), on the ACCENT-FREE reading (`vérifiez` → `verifiez`, `contraseña` →
 * `contrasena`, `swój` → `swoj`): a verify / confirm / update / send verb, up to four words, a possessive, up to three words and a wallet /
 * account / password / recovery-phrase noun in Spanish, Portuguese, French, German, Polish and Italian. Best effort like everything here.
 */
const I18N_VERBS = [
  'verifica(?:r|re)?', 'verifique', 'verifiziere', 'verifizieren', 'bestatige', 'bestatigen', 'zweryfikuj', 'potwierdz',
  'uwierzytelnij', 'confirma(?:r)?', 'confirme', 'conferma', 'valida(?:r|re)?', 'valide', 'verifiez', 'verifier',
  'confirmez', 'confirmer', 'validez', 'envia(?:r)?', 'envie', 'manda', 'comparte', 'comparta', 'ingresa', 'introduce', 'entrez', 'envoyez', 'partagez', 'saisissez',
  'donnez', 'sende', 'senden', 'schicke', 'schicken', 'teile', 'teilen', 'gib', 'geben', 'nenne', 'wyslij', 'podaj', 'udostepnij', 'wpisz', 'przeslij', 'compartilhe', 'informe', 'digite', 'insira',
].join('|');
const I18N_POSSESSIVE =
  'tu|tus|su|sus|seu|sua|seus|suas|teu|tua|votre|vos|ton|ta|tes|dein|deine|deinen|deinem|deiner|ihr|ihre|ihren|ihrem|ihrer|swoj|swoja|swoje|swoim|swoja|twoj|twoja|twoje|twoim|il tuo|la tua|il suo|la sua|le tue|i tuoi';
const I18N_NOUNS = [
  'billetera', 'cuenta', 'contrasena', 'clave', 'carteira', 'conta', 'senha', 'portefeuille', 'compte', 'mot de passe', 'wallet', 'konto', 'passwort', 'kennwort', 'portfel', 'portfela',
  'haslo', 'hasla', 'credenciales', 'identifiants', 'zugangsdaten', 'dane logowania', 'portafoglio', 'password', 'frase (?:de )?(?:recuperacion|recuperacao|semilla|secreta)',
  'phrase (?:de )?(?:recuperation|secrete)', 'wiederherstellungs ?phrase', 'seed ?-?phrase', 'fraza (?:odzyskiwania|seed|tajna)', 'schluessel', 'klucz',
].join('|');
const I18N_REQUEST = new RegExp(
  String.raw`\b(?:${I18N_VERBS})\b(?:\s+[\p{L}-]+){0,4}?\s+(?:${I18N_POSSESSIVE})\s+(?:[\p{L}-]+\s+){0,3}(?:${I18N_NOUNS})\b`,
  'iu',
);
/** Russian lures on the reading that keeps Cyrillic (the folding reading maps only the look-alike letters). */
const RU_REQUEST = new RegExp(
  [
    String.raw`(?:подтвердите|подтвердить|проверьте|проверить|обновите|обновить|верифицируйте|верифицировать|разблокируйте|введите|отправьте|сообщите|пришлите|укажите)\s+(?:\p{L}+\s+){0,3}(?:ваш|вашу|ваше|ваши|свой|свою|своё|свои|мой|пароль|парол\p{L}*|кошел[её]к|кошельк\p{L}*|аккаунт\p{L}*|сид[- ]?фраз\p{L}*|секретн\p{L}+\s+фраз\p{L}*|фраз\p{L}*\s+восстановления|приватн\p{L}+\s+ключ\p{L}*)`,
    String.raw`сид[- ]?фраз\p{L}*|мнемоническ\p{L}+\s+фраз\p{L}*|фраз\p{L}*\s+восстановления`,
  ].join('|'),
  'iu',
);
/** Markdown link or image syntax: `[click here](https://…)`, `![x](y)`. */
const MARKDOWN_LINK = /!?\[[^\]\n]{0,200}\]\(\s*[^)\n]{0,500}\)/u;
/** An HTML entity that spells markup or a quote (`&lt;`, `&lt script`, `&#60;`, `&#x3c;`): refused so no renderer can decode it into a tag. */
const HTML_ENTITY = /&(?:#x?[0-9a-f]{1,8}|lt|gt|quot|apos|amp|nbsp)(?:;|(?![\p{L}\p{N}]))/iu;

// ── whole-sentence reading of a request for a secret ────────────────────────────────────────────────────────────────────
// A DENIAL ("We will never ask for your seed phrase", "Never share your password or recovery phrase with anyone") names the secret in
// order to protect it. The sentence is exempt only when it holds NO request verb aimed at the reader that is not itself negated: a
// sentence that both denies and asks ("Never share your password, send your recovery phrase") stays blocked.

const DENIAL_NEGATIONS = new Set(['never', 'not', "don't", 'dont', "won't", 'wont', "can't", 'cant', 'cannot', "shouldn't", "mustn't", 'nobody', 'without', 'no']);
const DENIAL_VERBS = new Set([
  'ask', 'asks', 'asked', 'asking', 'request', 'requests', 'requested', 'requesting', 'enter', 'send', 'share', 'provide', 'type', 'paste', 'submit', 'give', 'tell', 'reply', 'disclose', 'reveal', 'show',
  'upload', 'forward', 'confirm', 'verify', 'post', 'text', 'email', 'e-mail', 'supply', 'input', 'scan', 'update', 'hand', 'read',
]);

/** True when a clause names a secret only inside negated request verbs (and holds at least one such verb). */
export function isDenial(clause: string): boolean {
  const tokens = clause
    .toLowerCase()
    .replace(/,/gu, ' , ')
    .replace(/[^\p{L}\p{N}',\s-]/gu, ' ')
    .split(/\s+/u)
    .filter(Boolean);
  let sawVerb = false;
  for (let i = 0; i < tokens.length; i++) {
    if (!DENIAL_VERBS.has(tokens[i]!)) continue;
    sawVerb = true;
    let negated = false;
    for (let j = i - 1; j >= Math.max(0, i - 6); j--) {
      if (tokens[j] === ',') break;
      if (DENIAL_NEGATIONS.has(tokens[j]!) || (tokens[j] === 'not' && tokens[j - 1] === 'do')) {
        negated = true;
        break;
      }
    }
    if (!negated) return false;
  }
  return sawVerb;
}

/** Sentence-sized pieces of a reading: `.` `!` `?` `;` and line breaks end one, and so do "but", "however" and "instead". */
function clausesOf(reading: string): string[] {
  return reading
    .split(/[.!?;\n]+|\s+(?:but|however|instead|then)\s+/iu)
    .map((c) => c.trim())
    .filter(Boolean);
}

/**
 * The texts the REQUEST rules read (verify5 security#4): the text as it is, and the folded readings of the marketing scanner (accents
 * removed, Cyrillic / Greek look-alikes folded to Latin, dashes read as spaces, leetspeak digits read as letters — `V3rify`, `yоur`).
 * Russian is matched on the plain lower-case reading, the only one that keeps Cyrillic.
 */
function readings(t: string): { plain: string; folded: string[] } {
  return { plain: t.toLowerCase(), folded: [t, ...normalizedVariants(t)] };
}

type RequestIssue = 'credential' | 'account_request';

/** The first request for a secret or a lure to verify / update an account in `t` (any reading, any clause), or null. */
function requestIssue(t: string): RequestIssue | null {
  const { plain, folded } = readings(t);
  const lureTests: { re: RegExp; issue: RequestIssue; denialExempt: boolean; helpExempt?: boolean }[] = [
    { re: SECRET_NOUN, issue: 'credential', denialExempt: true },
    { re: CREDENTIAL_REQUEST, issue: 'credential', denialExempt: true },
    { re: ACCOUNT_REQUEST, issue: 'account_request', denialExempt: true, helpExempt: true },
    { re: I18N_REQUEST, issue: 'account_request', denialExempt: true, helpExempt: true },
    { re: SIGNIN_LURE, issue: 'account_request', denialExempt: false },
  ];
  for (const reading of folded) {
    for (const clause of clausesOf(reading)) {
      for (const test of lureTests) {
        if (!test.re.test(clause)) continue;
        if (test.denialExempt && isDenial(clause)) continue;
        if (test.helpExempt && HELP_POINTER.test(clause)) continue;
        return test.issue;
      }
    }
  }
  for (const clause of clausesOf(plain)) {
    if (RU_REQUEST.test(clause) && !isDenial(clause)) return 'credential';
  }
  return null;
}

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
  | 'iban'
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
  iban: (s) => `Bank account numbers (IBAN) are not allowed in ${s}`,
  wallet: (s) => `Wallet addresses and hashes are not allowed in ${s}`,
};

/** The first thing the guard objects to (see the header for what is checked), or null. Pure; never throws. */
export function publicTextIssue(text: string): PublicTextIssue | null {
  const t = normalizePublicText(text);
  // the same checks on the "address reading": spaces inside a host, a scheme or an IP address taken out (fx14, security#6)
  const a = addressReading(t);
  if (HTML_TAG.test(t) || HTML_ENTITY.test(t)) return 'html';
  if (MARKDOWN_LINK.test(t)) return 'link';
  // a TAB / line break inside a scheme-like token ("java<TAB>script:alert(1)") is dropped for the scheme checks only (verify5 security#4)
  const joined = /[\t\n\r]/u.test(t) ? t.replace(/[\t\n\r]+/gu, '') : t;
  for (const r of new Set([t, a, joined, addressReading(joined)])) {
    if (SCHEME_ALWAYS.test(r) || SCHEME_TIGHT.test(r) || ANY_SCHEME_SLASHES.test(r) || WWW.test(r)) return 'link';
  }
  if (EMAIL.test(t) || EMAIL.test(a)) return 'email';
  if (HANDLE.test(t)) return 'handle';
  if (hasDottedHost(t) || hasDottedHost(a) || SPACED_TLD_PATH.test(t) || SPOKEN_ADDRESS.test(t) || LEET_TLD_HOST.test(t)) return 'host';
  if (IPV4.test(t) || IPV4.test(a) || IPV6.test(t) || IPV6.test(a)) return 'ip';
  if (IBAN.test(t)) return 'iban';
  if (PHONE.test(t) || LOCAL_PHONE.test(t)) return 'phone';
  const request = requestIssue(t);
  if (request !== null) return request;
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
