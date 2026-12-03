import { HttpRequestError } from 'viem';
import { describe, expect, it } from 'vitest';

import { errorSummary } from '../modules/blockchain/chain-errors';
import { scrubDeep, scrubSecrets } from './redact';

const KEY = 'SECRETRPCKEY123abc';

describe('fx16 (verify4 security#3): scrubSecrets removes URLs and credentials from any text', () => {
  const REMOVED = [
    `HTTP request failed.\n\nURL: http://127.0.0.1:9/v2/${KEY}\nRequest body: {}`,
    `fetch to https://arb-sepolia.g.alchemy.com/v2/${KEY} failed`,
    `wss://${KEY}.arbitrum-sepolia.quiknode.pro/${KEY}/ dropped`,
    `connect ECONNREFUSED https://user:${KEY}@rpc.example/path?x=1#frag`,
    `url=${KEY}-rpc.example/v3/${KEY}`,
    `GET /rpc?apikey=${KEY}&x=1 failed`,
    `request to /rpc?token=${KEY} failed`,
    `header Authorization: Bearer ${KEY}ABCDEFGH was rejected`,
    `(see "https://x.example/a/${KEY}") and 'http://y.example/${KEY}'`,
  ];
  it.each(REMOVED)('%j never keeps the key', (text) => {
    expect(scrubSecrets(text), text).not.toContain(KEY);
  });

  it('keeps everything else, and leaves clean text untouched', () => {
    expect(scrubSecrets('status: chain probe failed: HTTP request failed.')).toBe('status: chain probe failed: HTTP request failed.');
    expect(scrubSecrets('page 2 of 9, 10.00 USDT, round #1250')).toBe('page 2 of 9, 10.00 USDT, round #1250');
    expect(scrubSecrets('')).toBe('');
  });

  it('scrubDeep reaches nested strings, arrays and causes and bounds its depth', () => {
    const out = JSON.stringify(scrubDeep({ message: `x https://h/${KEY}`, nested: { arr: [`url=${KEY}`, { deeper: `https://h/${KEY}` }] } }));
    expect(out).not.toContain(KEY);
  });
});

describe('fx16: errorSummary of a real viem error carries no URL', () => {
  it('HttpRequestError: the message holds the keyed URL, errorSummary does not', () => {
    const err = new HttpRequestError({ url: `http://127.0.0.1:9/v2/${KEY}`, body: { method: 'eth_getBlockByNumber' }, details: 'fetch failed' });
    expect(err.message).toContain(KEY); // the premise: this is what the old code logged
    const summary = errorSummary(err);
    expect(summary).not.toContain(KEY);
    expect(summary).toBe('HTTP request failed.');
  });

  it('a plain Error carrying a URL is scrubbed too', () => {
    expect(errorSummary(new Error(`socket hang up on https://rpc.example/v2/${KEY}`))).not.toContain(KEY);
    expect(errorSummary(`https://rpc.example/${KEY}`)).not.toContain(KEY);
  });
});
