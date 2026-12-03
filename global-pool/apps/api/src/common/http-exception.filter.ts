import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import {
  ERROR_HTTP_STATUS,
  isErrorEnvelope,
  makeErrorEnvelope,
  zodIssues,
  type ErrorCode,
  type ErrorEnvelope,
} from '@gp/shared/schemas';
import { MoneyError, QuoteError } from '@gp/shared';
import type { Request, Response } from 'express';
import { ZodValidationException } from 'nestjs-zod';
import { ZodError } from 'zod';

import { ERROR_CACHE_CONTROL, forbidsStorage } from './cache-control';
import { AppError } from './errors';
import { ensureRequestId, pathOnly } from '../infra/logging';
import { requestIdOf } from './request';

const STATUS_CODE: Partial<Record<number, ErrorCode>> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'VALIDATION_FAILED',
  423: 'STEP_UP_LOCKED',
  429: 'RATE_LIMITED',
  451: 'GEO_RESTRICTED',
  503: 'SERVICE_UNAVAILABLE',
};

/** What V8's JSON.parse says about a body it cannot read: it quotes a slice of the body, which must never be echoed. */
const JSON_PARSE_MESSAGE = /\bis not valid JSON\b|\bUnexpected token\b|\bUnexpected (?:end|non-whitespace)\b|\bin JSON at position\b|\bJSON\.parse\b|\bBad control character\b|\bUnterminated string\b|\bExpected (?:property name|double-quoted)\b/u;

/** An error thrown by the body parser (`http-errors`): a string `type` such as `entity.too.large` and an HTTP `status`. */
function bodyParserError(
  exception: unknown,
): { type: string; status: number; limit?: unknown } | null {
  if (!exception || typeof exception !== 'object') return null;
  const e = exception as { type?: unknown; status?: unknown; statusCode?: unknown; limit?: unknown };
  const status = typeof e.status === 'number' ? e.status : typeof e.statusCode === 'number' ? e.statusCode : null;
  if (typeof e.type !== 'string' || status === null || !/^[a-z]+(?:\.[a-z]+)+$/u.test(e.type)) return null;
  return { type: e.type, status, limit: e.limit };
}

/**
 * Any other error a middleware raised on purpose for the CLIENT: an integer 4xx `status` / `statusCode` and `expose === true` (http-errors'
 * "safe to show" flag). A body with `Content-Encoding: gzip | deflate | br` and invalid compressed data raises a zlib error that has
 * both and no `type`, so it used to fall through to 500 (verify4 security#4); any client can trigger one on any route.
 */
function exposedClientError(exception: unknown): { status: number } | null {
  if (!exception || typeof exception !== 'object') return null;
  const e = exception as { status?: unknown; statusCode?: unknown; expose?: unknown };
  const status = Number.isInteger(e.status) ? (e.status as number) : Number.isInteger(e.statusCode) ? (e.statusCode as number) : null;
  if (e.expose !== true || status === null || status < 400 || status > 499) return null;
  return { status };
}

/** The reasons of a typed refusal an OPERATOR switched on (a pause, a disabled title, a maintenance window): logged at `info`, never `error`. */
const OPERATOR_REFUSALS = new Set(['GAMES_PAUSED', 'GAME_PAUSED', 'GAME_DISABLED', 'GAME_MAINTENANCE']);

/**
 * Global exception filter: every error leaves the API as the shared error envelope
 * `{ "error": { code, message, statusCode, requestId?, issues?, details? } }` (errorEnvelopeSchema in @gp/shared).
 * Internal errors are logged with the request id and never leak stack traces or SQL to clients.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
      return;
    }
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    // a body the parser rejected never reached the logger middleware, so the request has no id yet: give it one (verify5 security#11)
    const requestId = requestIdOf(req) ?? ensureRequestId(req, res);

    const envelope = this.toEnvelope(exception, req);
    envelope.error.requestId = requestId;
    if (envelope.error.statusCode >= 500) {
      if (exception instanceof AppError && exception.code !== 'INTERNAL_ERROR') {
        // A typed refusal the code produced on purpose (503 GAMES_PAUSED / GAME_PAUSED / GAME_DISABLED / GAME_MAINTENANCE, a switched-off
        // service …) is not a bug: no stack, no error level (verify4 power#6 / security#12 — an operator switch that is ON used to
        // write one error line with a stack per refused request). An unexpected 5xx below stays an error. `gpRefusal` tells the
        // request logger (`requestLogLevel`) the same.
        const reason = typeof exception.details?.reason === 'string' ? exception.details.reason : null;
        res.locals.gpRefusal = reason ?? exception.code;
        const line = { code: exception.code, reason, requestId, path: pathOnly(req.originalUrl ?? req.url) };
        const text = `Refused: ${exception.code}${reason ? ` ${reason}` : ''}`;
        if (reason && OPERATOR_REFUSALS.has(reason)) this.logger.log(line, text);
        else this.logger.warn(line, text);
      } else {
        this.logger.error(
          { err: exception, requestId, path: pathOnly(req.originalUrl ?? req.url) },
          exception instanceof Error ? exception.message : 'Unhandled error',
        );
      }
    }
    if (!res.headersSent) {
      // an error envelope is never cached (fx24, runner#12): a refusal that never reached the route's own policy (a guard that threw, an
      // unknown path) says so, and so does the error of a route whose policy is `no-cache` / `public, no-cache` (a 400 from a pipe, a 404 of
      // an unknown title: a cache must not keep it, not merely revalidate it). A header that already forbids storage — `private, no-store`
      // on /admin and player routes — stays as it is.
      if (!forbidsStorage(res.getHeader('Cache-Control'))) res.setHeader('Cache-Control', ERROR_CACHE_CONTROL);
      res.status(envelope.error.statusCode).json(envelope);
    }
  }

  private toEnvelope(exception: unknown, req: Request): ErrorEnvelope {
    if (exception instanceof ZodValidationException) {
      const zodError = exception.getZodError();
      return makeErrorEnvelope('VALIDATION_FAILED', 'Request validation failed', {
        issues: zodError instanceof ZodError ? zodIssues(zodError) : [],
      });
    }
    if (exception instanceof ZodError) {
      return makeErrorEnvelope('VALIDATION_FAILED', 'Request validation failed', {
        issues: zodIssues(exception),
      });
    }
    if (exception instanceof AppError) {
      return structuredClone(exception.getResponse() as ErrorEnvelope);
    }
    if (exception instanceof ThrottlerException) {
      return makeErrorEnvelope('RATE_LIMITED', 'Too many requests — please slow down');
    }
    if (exception instanceof QuoteError || exception instanceof MoneyError) {
      return makeErrorEnvelope('VALIDATION_FAILED', exception.message);
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (isErrorEnvelope(body)) return structuredClone(body);
      const code = STATUS_CODE[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST');
      let message =
        status === 404
          ? `Cannot ${req.method} ${req.path}`
          : typeof body === 'string'
            ? body
            : typeof (body as { message?: unknown }).message === 'string'
              ? (body as { message: string }).message
              : exception.message;
      // the JSON parser's own message quotes the first bytes of the body ("Unexpected token 'G', "{"email": GARB"... is not valid JSON"):
      // never sent back (verify5 security#11)
      if (status === 400 && JSON_PARSE_MESSAGE.test(message)) message = 'Malformed JSON body';
      return makeErrorEnvelope(code, message, { statusCode: status });
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        return makeErrorEnvelope('CONFLICT', 'A record with these values already exists');
      }
      if (exception.code === 'P2025') return makeErrorEnvelope('NOT_FOUND', 'Record not found');
    }
    if (exception instanceof SyntaxError && 'body' in exception) {
      return makeErrorEnvelope('BAD_REQUEST', 'Malformed JSON body');
    }
    // body-parser errors (they carry `type` and `status`): a JSON body over the limit is 413, not a server error (verify3 security#7)
    const bodyParser = bodyParserError(exception);
    if (bodyParser?.type === 'entity.too.large') {
      return makeErrorEnvelope('PAYLOAD_TOO_LARGE', 'The request body is too large', {
        details: typeof bodyParser.limit === 'number' ? { limitBytes: bodyParser.limit } : undefined,
      });
    }
    if (bodyParser && (bodyParser.type === 'charset.unsupported' || bodyParser.type === 'encoding.unsupported')) {
      return makeErrorEnvelope('BAD_REQUEST', 'Unsupported request encoding', { statusCode: 415 });
    }
    if (bodyParser && bodyParser.status >= 400 && bodyParser.status < 500) {
      return makeErrorEnvelope('BAD_REQUEST', 'The request body could not be read', { statusCode: bodyParser.status });
    }
    const exposed = exposedClientError(exception);
    if (exposed) {
      return makeErrorEnvelope('BAD_REQUEST', 'The request body could not be read', { statusCode: exposed.status });
    }
    return makeErrorEnvelope('INTERNAL_ERROR', 'Something went wrong. Please try again.', {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
    });
  }
}

export { ERROR_HTTP_STATUS };
