import type { ArgumentsHost } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppError } from './errors';
import { AllExceptionsFilter } from './http-exception.filter';

/** A minimal Express-like response/request pair and the `ArgumentsHost` around them. */
function harness() {
  const headers: Record<string, string> = {};
  const res = {
    headersSent: false,
    headers,
    getHeader: (name: string) => headers[name],
    setHeader: (name: string, value: string) => {
      headers[name] = value;
    },
    locals: {} as Record<string, unknown>,
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  };
  const req = { method: 'POST', path: '/x', originalUrl: '/games/skyline/bets?q=secret', url: '/games/skyline/bets', headers: {} };
  const host = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }) } as unknown as ArgumentsHost;
  return { res, host, req };
}

const spies = () => ({
  error: vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined),
  warn: vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined),
  log: vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined),
});
afterEach(() => vi.restoreAllMocks());

describe('fx16 (verify4 power#6 / security#12): expected refusals are not logged at error level with a stack', () => {
  it.each(['GAMES_PAUSED', 'GAME_PAUSED', 'GAME_DISABLED', 'GAME_MAINTENANCE'])('503 %s: info, no stack, response unchanged, request marked as a refusal', (reason) => {
    const s = spies();
    const { res, host } = harness();
    new AllExceptionsFilter().catch(new AppError('SERVICE_UNAVAILABLE', 'Games are paused', { reason, game: 'skyline' }), host);
    expect(res.statusCode).toBe(503);
    expect((res.body as { error: { code: string; details: { reason: string } } }).error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', details: { reason } });
    expect(s.error).not.toHaveBeenCalled();
    expect(s.warn).not.toHaveBeenCalled();
    expect(s.log).toHaveBeenCalledTimes(1);
    // no exception object (so no stack) and no query string in the line
    const [line, text] = s.log.mock.calls[0] as [Record<string, unknown>, string];
    expect(line).not.toHaveProperty('err');
    expect(JSON.stringify(line)).not.toContain('secret');
    expect(text).toContain(reason);
    expect(res.locals.gpRefusal).toBe(reason);
  });

  it('another typed 5xx refusal (a switched-off service) is a warning, still no stack', () => {
    const s = spies();
    const { res, host } = harness();
    new AllExceptionsFilter().catch(new AppError('SERVICE_UNAVAILABLE', 'Entries are paused', { flag: 'pool.entries.enabled' }), host);
    expect(s.error).not.toHaveBeenCalled();
    expect(s.warn).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(503);
    expect(res.locals.gpRefusal).toBe('SERVICE_UNAVAILABLE');
  });

  it('an UNEXPECTED 5xx (a plain Error, or an explicit INTERNAL_ERROR) is still an error with its exception', () => {
    for (const exception of [new Error('boom'), new AppError('INTERNAL_ERROR', 'boom')]) {
      const s = spies();
      const { res, host } = harness();
      new AllExceptionsFilter().catch(exception, host);
      expect(res.statusCode).toBe(500);
      expect(s.error).toHaveBeenCalledTimes(1);
      expect((s.error.mock.calls[0]![0] as { err: unknown }).err).toBe(exception);
      expect(res.locals.gpRefusal).toBeUndefined();
      vi.restoreAllMocks();
    }
  });
});

describe('fx16 (verify4 security#4): a body the middleware could not read is a 4xx, not a 500', () => {
  /** What zlib / body-parser raise for `Content-Encoding: gzip` with invalid data: status 400, expose true, no `type`. */
  const zlibError = (status = 400) => Object.assign(new Error('incorrect header check'), { status, statusCode: status, expose: true, code: 'Z_DATA_ERROR', errno: -3 });

  it('status 400 + expose: 400 BAD_REQUEST with the generic message, logged as nothing (a client error)', () => {
    const s = spies();
    const { res, host } = harness();
    new AllExceptionsFilter().catch(zlibError(), host);
    expect(res.statusCode).toBe(400);
    expect((res.body as { error: { code: string; message: string } }).error).toMatchObject({ code: 'BAD_REQUEST', message: 'The request body could not be read' });
    expect(JSON.stringify(res.body)).not.toContain('incorrect header check');
    expect(s.error).not.toHaveBeenCalled();
  });

  it.each([400, 415, 422, 499])('any exposed %i keeps its own status', (status) => {
    const { res, host } = harness();
    new AllExceptionsFilter().catch(zlibError(status), host);
    expect(res.statusCode).toBe(status);
  });

  it('an error that is NOT marked expose, or whose status is 5xx or missing, stays a 500', () => {
    spies();
    for (const e of [Object.assign(new Error('x'), { status: 400 }), Object.assign(new Error('x'), { status: 502, expose: true }), Object.assign(new Error('x'), { expose: true }), Object.assign(new Error('x'), { status: '400', expose: true })]) {
      const { res, host } = harness();
      new AllExceptionsFilter().catch(e, host);
      expect(res.statusCode).toBe(500);
    }
  });

  it('the typed cases keep their answers (413 entity.too.large, 415 encoding.unsupported)', () => {
    const big = Object.assign(new Error('too large'), { type: 'entity.too.large', status: 413, limit: 1024, expose: true });
    const enc = Object.assign(new Error('unsupported'), { type: 'encoding.unsupported', status: 415, expose: true });
    const a = harness();
    new AllExceptionsFilter().catch(big, a.host);
    expect(a.res.statusCode).toBe(413);
    const b = harness();
    new AllExceptionsFilter().catch(enc, b.host);
    expect(b.res.statusCode).toBe(415);
  });
});

describe('fx23 (re-verification api#12): a request that never reached the logger gets an id in the header AND the envelope', () => {
  it('no X-Request-Id on the way in: a fresh uuid is created, set on the response and written to error.requestId', () => {
    spies();
    const { res, host } = harness();
    new AllExceptionsFilter().catch(Object.assign(new Error('bad'), { status: 400, expose: true }), host);
    const id = (res.body as { error: { requestId?: string } }).error.requestId;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers['X-Request-Id']).toBe(id);
  });

  it('a valid id sent by the client is echoed; an invalid one is replaced', () => {
    spies();
    const ok = harness();
    (ok.req.headers as Record<string, string>)['x-request-id'] = 'client-req-12345';
    new AllExceptionsFilter().catch(Object.assign(new Error('bad'), { status: 400, expose: true }), ok.host);
    expect((ok.res.body as { error: { requestId?: string } }).error.requestId).toBe('client-req-12345');
    const bad = harness();
    (bad.req.headers as Record<string, string>)['x-request-id'] = 'x y\nz';
    new AllExceptionsFilter().catch(Object.assign(new Error('bad'), { status: 400, expose: true }), bad.host);
    const id = (bad.res.body as { error: { requestId?: string } }).error.requestId;
    expect(id).not.toBe('x y\nz');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('fx24 (re-verification runner#12): an error envelope is never cached', () => {
  it('a refusal that set no Cache-Control (a guard that threw, an unknown path) answers no-store', () => {
    spies();
    for (const err of [new AppError('UNAUTHENTICATED', 'Sign in to continue'), new AppError('NOT_FOUND', 'Nope'), new Error('boom')]) {
      const { res, host } = harness();
      new AllExceptionsFilter().catch(err, host);
      expect(res.headers['Cache-Control']).toBe('no-store');
    }
  });

  it('a header that already forbids storage stays (private, no-store on /admin and on player routes)', () => {
    spies();
    for (const ok of ['private, no-store', 'no-store', 'No-Store, private']) {
      const { res, host } = harness();
      res.setHeader('Cache-Control', ok);
      new AllExceptionsFilter().catch(new AppError('FORBIDDEN', 'No'), host);
      expect(res.headers['Cache-Control'], ok).toBe(ok);
    }
  });

  it('red: the error of a route whose policy is no-cache (the table value, set before the handler ran) is no-store, not "revalidate"', () => {
    spies();
    for (const weak of ['no-cache', 'public, no-cache', 'private, no-cache', 'public, max-age=60']) {
      const { res, host } = harness();
      res.setHeader('Cache-Control', weak);
      new AllExceptionsFilter().catch(new AppError('BAD_REQUEST', 'Nope'), host);
      expect(res.headers['Cache-Control'], weak).toBe('no-store');
    }
  });
});
