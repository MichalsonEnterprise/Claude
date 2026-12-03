import path from 'node:path';

import type { NextConfig } from 'next';

/**
 * Security headers the web app sends on every route (security#10, wave-4 verification; unit-tested in test/fx20-wave4.test.tsx).
 *  - Permissions-Policy: geolocation, microphone and payment off for everyone; camera only for this origin (the KYC selfie step
 *    in components/account/kyc-flow uses getUserMedia — `camera=()` would break it, and an embedded third-party frame still
 *    gets none); clipboard-write for this origin (the copy buttons).
 *  - Strict-Transport-Security: max-age only — no includeSubDomains, no preload (those are a deploy-time decision with the domain
 *    owner; the browser ignores the header over plain http, so local development is unaffected).
 *  - A Content-Security-Policy is a DECIDED deferral: the design (nonce middleware, report-only first) is in docs/DEPLOY.md.
 */
export const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  {
    key: 'Permissions-Policy',
    value: 'geolocation=(), microphone=(), payment=(), camera=(self), clipboard-write=(self)',
  },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
] as const;

/**
 * GLOBAL POOL web — DEMO / testnet only. NEXT_PUBLIC_* values are inlined at build time
 * (see ../../.env.example and the Dockerfile `web-build` stage).
 */
const nextConfig: NextConfig = {
  // Parallel agents/CI jobs may set NEXT_DIST_DIR (e.g. .next-wallet) so concurrent builds don't clobber each other.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  // The repo root has an unrelated package-lock.json; pin tracing to the pnpm workspace root
  // (next build always runs with cwd = apps/web). On Vercel the traced paths are resolved against the
  // git repository root (this workspace lives in its global-pool/ sub-folder), so trace from there.
  outputFileTracingRoot: path.join(process.cwd(), process.env.VERCEL ? '../../..' : '../..'),
  // Lint runs as its own step (`pnpm --filter @gp/web lint`) with the shared flat config.
  eslint: { ignoreDuringBuilds: true },
  experimental: {
    optimizePackageImports: ['lucide-react', 'radix-ui'],
  },
  webpack(config: { resolve: { alias: Record<string, string | false> } }) {
    // Optional Privy peer (Farcaster mini-app Solana bridge) that this app never uses.
    config.resolve.alias['@farcaster/mini-app-solana'] = false;
    return config;
  },
  headers() {
    return Promise.resolve([{ source: '/:path*', headers: [...SECURITY_HEADERS] }]);
  },
};

export default nextConfig;
