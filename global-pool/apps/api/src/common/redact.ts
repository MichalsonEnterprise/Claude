/**
 * Secrets that ride inside an error message. viem (and fetch) put the FULL request URL into `message` and `details`
 * ("HTTP request failed.\n\nURL: https://arb-sepolia.g.alchemy.com/v2/<KEY>\nRequest body: …"), and RPC provider keys sit in the URL
 * path or query. Anything that logs an error message, an `err` object or a stack must not be able to write one (verify4 security#3), so
 * the logger scrubs EVERY string it is given (`infra/logging.ts`) and the sites that build a message by hand use `errorSummary`.
 *
 * A URL is replaced as a whole (scheme, user info, host, path, query and fragment): the host of a provider can itself carry the key.
 */
const URL_IN_TEXT = /\b(?:https?|wss?):\/\/[^\s"'<>)\]}]+/giu;
/** `URL: …` lines and `url=…` pairs that did not match the shape above (a relative or scheme-less RPC URL). */
const URL_LABEL = /\b(URL|url)(\s*[:=]\s*)(?!\[url\])[^\s"'<>]+/gu;
/** `?apikey=…`, `&api_key=…`, `&token=…`, `&key=…` and `Authorization: Bearer …` inside any text. */
const SECRET_PARAM = /([?&;](?:api[-_]?key|apikey|key|token|access[-_]?token|secret|auth|signature|sig|jwt)=)[^&\s"'<>]+/giu;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gu;

export const URL_PLACEHOLDER = '[url]';

/** The text with every URL, secret query parameter and bearer credential replaced. Pure; the same text comes back when there is nothing to scrub. */
export function scrubSecrets(text: string): string {
  if (!text) return text;
  return text
    .replace(URL_IN_TEXT, URL_PLACEHOLDER)
    .replace(URL_LABEL, `$1$2${URL_PLACEHOLDER}`)
    .replace(SECRET_PARAM, '$1[redacted]')
    .replace(BEARER, '$1 [redacted]');
}

const MAX_DEPTH = 5;
const MAX_KEYS = 60;

/**
 * Scrub every string of a (serialised) value: strings, arrays and plain objects, depth- and size-bounded. Used on the `err` of a log
 * line after pino's standard serializer has turned it into a plain object (`message`, `stack`, `shortMessage`, `details`, `cause` …).
 */
export function scrubDeep(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return scrubSecrets(value);
  if (value === null || typeof value !== 'object' || depth >= MAX_DEPTH) return value;
  if (Array.isArray(value)) return value.slice(0, MAX_KEYS).map((v) => scrubDeep(v, depth + 1));
  const out: Record<string, unknown> = {};
  let n = 0;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (++n > MAX_KEYS) break;
    out[k] = scrubDeep(v, depth + 1);
  }
  return out;
}
