import { Writable } from 'node:stream';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import pinoHttp, { type Options } from 'pino-http';
import { describe, expect, it } from 'vitest';

import { AppConfig } from '../config/app-config';
import { parseEnv } from '../config/env';
import { loggerParams, pathOnly, serializeReq } from './logging';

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
      query: { q: '[redacted]', page: '2', email: '[redacted]', handle: '[redacted]', search: '[redacted]', sort: 'name', nested: '[object]' },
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
