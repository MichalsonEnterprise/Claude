/**
 * Default build (no API, `NEXT_PUBLIC_DATA_SOURCE` unset = mock): /security and /networks keep their static content and
 * replace ONLY the live panels with the honest "needs the API" state — they never mount the status query, so no request
 * is sent (verify2 runner#2). The live panels themselves are covered in public-b.test.tsx.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { NetworksPage } from '@/components/info/networks';
import { SecurityCenterPage } from '@/components/info/security-center';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';

const GUEST: AuthContextValue = {
  mode: 'mock',
  status: 'guest',
  user: null,
  profile: null,
  syncing: false,
  signIn: () => undefined,
  signUp: () => undefined,
  signOut: () => Promise.resolve(),
  getAccessToken: () => Promise.resolve(null),
  openAuth: () => undefined,
};

function render(node: React.ReactElement): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    <AuthContext.Provider value={GUEST}>
      <QueryClientProvider client={qc}>{node}</QueryClientProvider>
    </AuthContext.Provider>,
  );
}

describe('default build without the API', () => {
  it('Security Center: static content stays, the live panels become one honest state each, nothing is requested', () => {
    const html = render(<SecurityCenterPage />);
    expect(html).toContain('How we protect your account and your funds');
    expect(html).toContain('Hybrid custody');
    expect(html).toContain('Unaudited, testnet-only');
    expect(html.match(/data-testid="needs-api"/g)?.length).toBe(2);
    expect(html).not.toContain('data-testid="security-live"');
    expect(html).not.toContain('data-testid="live-facts"');
    expect(html).not.toContain('could not be loaded');
  });
  it('Networks: the table stays, the live-network card becomes the honest state', () => {
    const html = render(<NetworksPage />);
    expect(html).toContain('One live network, four planned');
    expect(html).toContain('data-testid="network-table"');
    expect(html.match(/data-testid="needs-api"/g)?.length).toBe(1);
    expect(html).not.toContain('data-testid="live-network-card"');
    expect(html).not.toContain('could not be loaded');
  });
});
