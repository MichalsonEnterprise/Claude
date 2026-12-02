import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';
import { stdSerializers } from 'pino';

import { scrubDeep, scrubSecrets } from '../common/redact';
import type { AppConfig } from '../config/app-config';

const REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

/**
 * The query keys whose VALUE may be logged — an ALLOW-LIST (fx16, verify4 security#8). The first version listed the sensitive keys
 * (`q`, `search`, `email` …) and logged everything else, so `q[]=…`, `q[a]=…` and any key nobody thought of wrote their value in
 * clear. Now every other value is `[redacted]`. A bracket suffix is cut before matching (`page[]` is `page`), and a value that is
 * not a short plain string keeps only its shape. These keys carry paging, view and filter choices, never a search term.
 */
const LOGGED_QUERY_KEYS = new Set([
  'page',
  'pagesize',
  'limit',
  'view',
  'kind',
  'type',
  'sort',
  'order',
  'dir',
  'status',
  'state',
  'category',
  'period',
  'days',
  'placement',
  'game',
  'lang',
]);
const SAFE_QUERY_VALUE = /^[A-Za-z0-9 _.:-]{0,40}$/u;
/** `q[a]` and `q[]` are `q`: the key is judged without its bracket suffix. */
const queryKeyBase = (key: string): string => key.replace(/\[.*$/su, '').trim().toLowerCase();

/** The path of a request URL without its query string and fragment. */
export function pathOnly(url: unknown): string {
  return typeof url === 'string' ? (url.split(/[?#]/u, 1)[0] ?? '') : '';
}

/** The query object with every value replaced except the allow-listed keys; a value that is not a short plain string keeps only its shape. */
export function redactQuery(query: unknown): Record<string, unknown> {
  if (!query || typeof query !== 'object') return {};
  const out: Record<string, unknown> = {};
  let n = 0;
  for (const [k, v] of Object.entries(query as Record<string, unknown>)) {
    if (++n > 30) {
      out['[more]'] = '[redacted]';
      break;
    }
    // the KEY is attacker-chosen text too: it is logged only when it is short and plain
    const key = SAFE_QUERY_VALUE.test(k.replace(/\[.*$/su, '')) && k.length <= 40 ? k : '[key]';
    const allowed = LOGGED_QUERY_KEYS.has(queryKeyBase(k));
    if (!allowed) out[key] = '[redacted]';
    else if (typeof v === 'string' && SAFE_QUERY_VALUE.test(v)) out[key] = v;
    else if (typeof v === 'number') out[key] = v;
    else out[key] = typeof v === 'string' ? '[redacted]' : '[object]';
  }
  return out;
}

/** The log object with every top-level string value scrubbed (see `scrubSecrets`). */
export function scrubTopLevelStrings(obj: Record<string, unknown>): Record<string, unknown> {
  let out: Record<string, unknown> | null = null;
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') {
      const clean = scrubSecrets(v);
      if (clean !== v) (out ??= { ...obj })[k] = clean;
    }
  }
  return out ?? obj;
}

/** An error as it is logged: pino's standard serialization (message, stack, type, own properties, cause), every string scrubbed. */
export function serializeErr(err: unknown): unknown {
  return scrubDeep(stdSerializers.err(err as Error));
}

/**
 * The level of the "request completed" line. A refusal the code produced on purpose (`res.locals.gpRefusal`, set by the exception
 * filter for a typed AppError such as 503 GAMES_PAUSED / GAME_PAUSED / GAME_DISABLED / GAME_MAINTENANCE) is `warn`, not `error`: an
 * operator switch that is ON must not flood the error log (verify4 power#6 / security#12). Every other 5xx or errored request stays
 * `error`, 4xx `warn`, the rest `info`.
 */
export function requestLogLevel(_req: IncomingMessage, res: ServerResponse, err?: Error): 'info' | 'warn' | 'error' {
  const refusal = (res as ServerResponse & { locals?: { gpRefusal?: unknown } }).locals?.gpRefusal;
  if (refusal && !err) return 'warn';
  if (err || res.statusCode >= 500) return 'error';
  if (res.statusCode >= 400) return 'warn';
  return 'info';
}

/**
 * The request as it is logged: method, PATH ONLY (no query string — `/admin/users?q=jane%40example.org` is logged as `/admin/users`),
 * the query with its sensitive values redacted, params, headers (the secret ones are redacted below) and the peer. No body, ever.
 * pino-http hands the serializer an object that also carries `raw` (the node request): it is dropped here.
 */
export function serializeReq(req: Record<string, unknown>): Record<string, unknown> {
  const { raw: _raw, url, query, ...rest } = req;
  return { ...rest, url: pathOnly(url), query: redactQuery(query) };
}
/**
 * The id of a request that failed BEFORE the logger middleware gave it one (a body the parser could not read: invalid JSON, a 413, a 415).
 * Same rule as `genReqId`: a well-formed `X-Request-Id` of the caller, otherwise a new one; sent back as `X-Request-Id` (verify5
 * security#11: those envelopes carried no requestId).
 */
export function ensureRequestId(req: IncomingMessage, res: ServerResponse): string {
  const sent = res.getHeader('X-Request-Id');
  if (typeof sent === 'string' && sent) return sent;
  const incoming = req.headers['x-request-id'];
  const id = typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID();
  if (!res.headersSent) res.setHeader('X-Request-Id', id);
  return id;
}

/** pino-http config: request ids (X-Request-Id in/out), secret redaction, quiet health checks. */
export function loggerParams(config: AppConfig): Params {
  const pretty = config.env.NODE_ENV === 'development' && process.stdout.isTTY;
  return {
    pinoHttp: {
      level: config.env.LOG_LEVEL,
      genReqId: (req: IncomingMessage, res: ServerResponse) => {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      serializers: { req: serializeReq, err: serializeErr },
      // every string a log call receives is scrubbed of URLs and credentials (a viem error message carries the full RPC URL, whose path
      // holds the provider key — verify4 security#3); an `err` object is scrubbed by `serializeErr` above
      hooks: {
        logMethod(this: unknown, args: unknown[], method: (...a: unknown[]) => void) {
          return method.apply(this, args.map((a) => (typeof a === 'string' ? scrubSecrets(a) : a)));
        },
      },
      // the top-level STRING fields of a log object (`trace`, `stack`, `message` passed by hand …); objects (req, res, err) have their own
      // serializers and are never walked here
      formatters: { log: scrubTopLevelStrings },
      customLogLevel: requestLogLevel,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["x-step-up-token"]',
          'res.headers["set-cookie"]',
        ],
        censor: '[redacted]',
      },
      autoLogging: { ignore: (req) => req.url === '/health' },
      customProps: () => ({ service: '@gp/api' }),
      ...(pretty ? { transport: { target: 'pino-pretty', options: { singleLine: true } } } : {}),
    },
  };
}
