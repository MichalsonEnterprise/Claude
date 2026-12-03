import { Writable } from 'node:stream';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import pinoHttp, { type Options } from 'pino-http';
import { describe, expect, it } from 'vitest';

import { AppConfig } from '../config/app-config';
import { parseEnv } from '../config/env';
import { loggerParams, pathOnly, redactQuery, requestLogLevel, serializeErr, serializeReq } from './logging';

const base = {
  DATABASE_URL: 'postgresql://postgres@127.0.0.1:5432/globalpool',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
  JWT_REFRESH_SECRET: 'x'.repeat(32),
  ADMIN_JWT_ACCESS_SECRET: 'y'.repeat(32),
  ADMIN_JWT_REFRESH_SECRET: 'y'.repeat(32),
  TOTP_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

describe('verify3 security#3: the request log never carries a query string or a searched name', () => {
  it('pathOnly cuts the query string and the fragment', () => {
    expect(pathOnly('/admin/users?q=jane.private%40example.org')).toBe('/admin/users');
    expect(pathOnly('/admin/compliance/sanctions?q=Ines%20Velasco%20passport&page=2#x')).toBe('/admin/compliance/sanctions');
    expect(pathOnly('/health')).toBe('/health');
    expect(pathOnly(undefined)).toBe('');
  });

  it('serializeReq keeps method and path, redacts sensitive query values, keeps paging keys, drops the raw request', () => {
    const out = serializeReq({
      id: 'r1',
      method: 'GET',
      url: '/admin/compliance/self-exclusions?q=nova.k&page=2',
      query: { q: 'nova.k', page: '2', email: 'jane@example.org', handle: 'nova.k', search: 'x', sort: 'name', nested: { a: 1 } },
      params: { id: 'abc' },
      headers: { host: 'x' },
      raw: { secret: 'object' },
    });
    expect(out).toMatchObject({
      id: 'r1',
      method: 'GET',
      url: '/admin/compliance/self-exclusions',
      query: { q: '[redacted]', page: '2', email: '[redacted]', handle: '[redacted]', search: '[redacted]', sort: 'name', nested: '[redacted]' },
      params: { id: 'abc' },
    });
    expect(out).not.toHaveProperty('raw');
    expect(JSON.stringify(out)).not.toMatch(/nova\.k|jane|example\.org/);
  });

  it('end to end: a real request through the API logger writes the path and no search term', async () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _enc, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });
    const opts = loggerParams(new AppConfig(parseEnv({ ...base, LOG_LEVEL: 'info' }))).pinoHttp as Options;
    const logger = pinoHttp(opts, sink);
    // Express parses `req.query` (which pino-http then logs); a plain node server does not, so it is set here like Express does
    const server = http.createServer((req, res) => {
      (req as http.IncomingMessage & { query?: Record<string, string> }).query = Object.fromEntries(new URL(req.url ?? '/', 'http://x').searchParams);
      logger(req, res);
      res.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    await fetch(`http://127.0.0.1:${port}/admin/users?q=jane.private%40example.org&page=1`, { headers: { authorization: 'Bearer secret-token' } });
    await fetch(`http://127.0.0.1:${port}/admin/compliance/sanctions?q=Ines%20Velasco%20passport`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const log = lines.join('\n');
    expect(log).toContain('"url":"/admin/users"');
    expect(log).toContain('"url":"/admin/compliance/sanctions"');
    expect(log).not.toMatch(/jane|Velasco|passport|example\.org/i);
    expect(log).not.toContain('secret-token'); // the authorization header stays redacted
    expect(log).toContain('"page":"1"');
  });
});

describe('fx16 (verify4 security#8): the request log redacts every query value except an allow-list, bracket keys included', () => {
  it('q[] , q[a] and an unknown key are redacted; paging and view keys keep their value', () => {
    expect(redactQuery({ 'q[]': 'ARRAYQ', 'q[a]': 'OBJQ', unknownkey: 'SECRETVAL', page: '2', pageSize: '50', view: 'active', kind: 'banner', sort: 'name', status: 'open', days: '7' })).toEqual({
      'q[]': '[redacted]',
      'q[a]': '[redacted]',
      unknownkey: '[redacted]',
      page: '2',
      pageSize: '50',
      view: 'active',
      kind: 'banner',
      sort: 'name',
      status: 'open',
      days: '7',
    });
  });

  it('an allow-listed key keeps only SHORT plain values; arrays, objects and long or odd strings keep their shape only', () => {
    expect(redactQuery({ page: ['1', '2'], view: { a: 'jane@example.org' }, status: 'jane@example.org', kind: 'x'.repeat(80), 'page[]': '3' })).toEqual({
      page: '[object]',
      view: '[object]',
      status: '[redacted]',
      kind: '[redacted]',
      'page[]': '3',
    });
  });

  it('a hostile key name is not logged either, and the number of keys is bounded', () => {
    const q: Record<string, string> = { 'jane@example.org': 'x' };
    for (let i = 0; i < 40; i++) q[`k${i}`] = 'v';
    const out = redactQuery(q);
    expect(JSON.stringify(out)).not.toContain('jane');
    expect(Object.keys(out).length).toBeLessThanOrEqual(31);
    expect(Object.values(out).every((v) => v === '[redacted]')).toBe(true);
  });

  it('end to end: bracketed and unknown keys never reach the log line', async () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _enc, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });
    const logger = pinoHttp(loggerParams(new AppConfig(parseEnv({ ...base, LOG_LEVEL: 'info' }))).pinoHttp as Options, sink);
    const server = http.createServer((req, res) => {
      (req as http.IncomingMessage & { query?: unknown }).query = { 'q[]': 'ARRAYQ', 'q[a]': 'OBJQ', unknownkey: 'SECRETVAL', page: '1' };
      logger(req, res);
      res.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    await fetch(`http://127.0.0.1:${port}/admin/users?q[]=ARRAYQ&q[a]=OBJQ&unknownkey=SECRETVAL&page=1`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const log = lines.join('\n');
    expect(log).toContain('"page":"1"');
    expect(log).not.toMatch(/ARRAYQ|OBJQ|SECRETVAL/);
  });
});

describe('fx16 (verify4 security#3): an RPC provider key never reaches a log line', () => {
  const KEY = 'SECRETRPCKEY123abc';
  const viemLike = () =>
    Object.assign(new Error(`HTTP request failed.\n\nURL: http://127.0.0.1:9/v2/${KEY}\nRequest body: {"method":"eth_getBlockByNumber"}\n\nDetails: fetch failed\nVersion: viem@2`), {
      shortMessage: 'HTTP request failed.',
      details: `fetch failed (https://rpc.example/v3/${KEY}?apikey=${KEY})`,
    });

  function capture() {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _enc, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });
    const logger = pinoHttp(loggerParams(new AppConfig(parseEnv({ ...base, LOG_LEVEL: 'info' }))).pinoHttp as Options, sink).logger;
    return { lines, logger };
  }

  it('a message string built by hand from err.message is scrubbed by the logger hook', () => {
    const { lines, logger } = capture();
    const err = viemLike();
    logger.warn(`status: chain probe failed: ${err.message}`);
    logger.warn(`getBlockNumber(arbitrum) failed: ${String(err)}`);
    const log = lines.join('\n');
    expect(log).not.toContain(KEY);
    expect(log).toContain('status: chain probe failed: HTTP request failed.');
    expect(log).toContain('[url]');
  });

  it('a string FIELD of the log object (a stack passed by hand, a message field) is scrubbed too, objects are left alone', () => {
    const { lines, logger } = capture();
    logger.warn({ trace: `Error: boom at https://rpc.example/v2/${KEY}`, requestId: 'r-77', nested: { keep: 'https://not-walked.example/x' } }, 'field probe');
    const log = lines.join('\n');
    expect(log).not.toContain(KEY);
    expect(log).toContain('r-77');
    expect(log).toContain('not-walked.example'); // only the top level is scrubbed: req / res / err objects have their own serializers
  });

  it('an err object (message, stack, details, cause) is scrubbed by the err serializer', () => {
    const { lines, logger } = capture();
    const err = viemLike();
    (err as Error & { cause?: unknown }).cause = viemLike();
    logger.error({ err, requestId: 'r1' }, 'probe failed');
    const log = lines.join('\n');
    expect(log).not.toContain(KEY);
    expect(log).toContain('requestId');
    expect(JSON.stringify(serializeErr(err))).not.toContain(KEY);
  });

  it('the request log level: an intentional refusal is a warning, an unexpected 5xx an error', () => {
    const res = (statusCode: number, locals?: Record<string, unknown>) => ({ statusCode, locals }) as unknown as http.ServerResponse;
    const req = {} as http.IncomingMessage;
    expect(requestLogLevel(req, res(503, { gpRefusal: 'GAMES_PAUSED' }))).toBe('warn');
    expect(requestLogLevel(req, res(503))).toBe('error');
    expect(requestLogLevel(req, res(500))).toBe('error');
    expect(requestLogLevel(req, res(503, { gpRefusal: 'GAMES_PAUSED' }), new Error('x'))).toBe('error');
    expect(requestLogLevel(req, res(404))).toBe('warn');
    expect(requestLogLevel(req, res(200))).toBe('info');
  });
});
