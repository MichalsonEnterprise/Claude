import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';

import type { AppConfig } from '../config/app-config';

const REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

/**
 * Query keys whose VALUE is personal or searchable data: the wave-3 consoles search by sanctions names, handles and e-mail addresses
 * in `?q=`. A value of one of these keys never reaches a log line (verify3 security#3); other keys (page, sort, filters) stay for debugging.
 */
const SENSITIVE_QUERY_KEY =
  /^(?:q|query|search|term|text|email|e-?mail|handle|name|first_?name|last_?name|phone|address|wallet|account|subject|player|user|username|ip|token|code|secret|key|password)$/i;

/** The path of a request URL without its query string and fragment. */
export function pathOnly(url: unknown): string {
  return typeof url === 'string' ? (url.split(/[?#]/u, 1)[0] ?? '') : '';
}

/** The query object with every sensitive value replaced; a key that is not a plain string value keeps only its shape. */
function redactQuery(query: unknown): Record<string, unknown> {
  if (!query || typeof query !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(query as Record<string, unknown>)) {
    out[k] = SENSITIVE_QUERY_KEY.test(k) ? '[redacted]' : typeof v === 'string' || typeof v === 'number' ? v : '[object]';
  }
  return out;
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
      serializers: { req: serializeReq },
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
