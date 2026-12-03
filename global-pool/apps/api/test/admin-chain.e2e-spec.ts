/**
 * admin-chain (ADM-B1…B8) e2e: the Blockchain admin section.
 *
 * Part 1 runs WITHOUT any RPC / contract (the default test environment): honest "not configured / not deployed" states,
 * RBAC, the address-change proposal flow (four-eyes: reason + 2FA + a second admin of a DIFFERENT role; approving only
 * records the decision), recorded transfers / events / failures / gas from the platform's own rows, and the paths that
 * must not exist (transfers, key handling, direct edits).
 * Part 2 runs against a throwaway Anvil devnet (skipped without Foundry): values read from the chain with their block, and
 * the retry of ONE stuck withdrawal through the EXISTING withdrawal broadcaster.
 */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ARTIFACTS, anvilBinary, startDevnet, type Devnet } from './anvil';
import {
  adminLogin,
  bearer,
  createAdmin,
  createTestApp,
  ensureChainChecked,
  newPlayer,
  totp,
  uid,
  type TestAdmin,
  type TestApp,
  tamperApprovals,
} from './helpers';

const savedEnv = { ...process.env };
const h = (label: string) => `0x${createHash('sha256').update(`${label}:${uid()}`).digest('hex')}`;
const addr = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
const ago = (min: number) => new Date(Date.now() - min * 60_000);

let t: TestApp;

interface Actor {
  admin: TestAdmin;
  token: string;
  /** A fresh authenticator code (the step after the login's — each code is accepted once). */
  mfa: () => Promise<string>;
}
async function actor(role: Parameters<typeof createAdmin>[1], name: string): Promise<Actor> {
  const admin = await createAdmin(t, role, name);
  const token = await adminLogin(t, admin, 0);
  return { admin, token, mfa: () => totp(admin.secret, 1) };
}

/** The test database persists between runs: free the one-pending-request-per-target slots left by earlier runs. */
const clearPendingRequests = () =>
  t.prisma.adminApproval.updateMany({
    where: { action: { in: ['chain.address.change', 'chain.broadcast.retry'] }, status: 'pending' },
    data: { status: 'cancelled' },
  });

const get = (a: Actor, path: string) =>
  t.http().get(`/admin/blockchain${path}`).set(bearer(a.token));
async function post(a: Actor, path: string, body: Record<string, unknown>) {
  return t
    .http()
    .post(`/admin/blockchain${path}`)
    .set(bearer(a.token))
    .send({ ...body, mfaCode: await a.mfa() });
}

/**
 * The fixtures below are non-demo deposits / withdrawals / round operations with invented hashes and block numbers. The
 * test database is shared by every e2e file in a run, and other files (the deposit watcher, re-org tests) act on ALL rows
 * of those tables — so what this file creates is removed again, children first.
 */
async function dropChainFixtures(userIds: string[], roundIds: string[]) {
  // a withdrawal the real broadcaster touched has append-only status events (not deletable): it stays, in a terminal-ish
  // state no other file reads, together with its chain transaction
  const wds = await t.prisma.withdrawal.findMany({
    where: { userId: { in: userIds }, events: { none: {} } },
    select: { id: true },
  });
  const ops = await t.prisma.roundChainOp.findMany({
    where: { roundId: { in: roundIds } },
    select: { id: true },
  });
  await t.prisma.randomnessRequest.deleteMany({ where: { roundId: { in: roundIds } } });
  await t.prisma.roundChainOp.deleteMany({ where: { roundId: { in: roundIds } } });
  await t.prisma.chainTransaction.deleteMany({
    where: { refId: { in: [...wds.map((w) => w.id), ...ops.map((o) => o.id)] } },
  });
  await t.prisma.withdrawal.deleteMany({ where: { id: { in: wds.map((w) => w.id) } } });
  await t.prisma.deposit.deleteMany({ where: { userId: { in: userIds } } });
  await t.prisma.round.deleteMany({ where: { id: { in: roundIds } } });
}
const fixtureUsers: string[] = [];
const fixtureRounds: string[] = [];

describe('admin-chain · no RPC, no contract (honest states)', () => {
  let support: Actor;
  let readOnly: Actor;
  let marketing: Actor;
  let finance: Actor;

  beforeAll(async () => {
    // The shared .env may carry a public RPC URL: this part must not depend on any network.
    for (const k of [
      'ARBITRUM_SEPOLIA_RPC_URL',
      'POOL_CONTRACT_ADDRESS',
      'TEST_USDT_ADDRESS_ARBITRUM_SEPOLIA',
      'VRF_COORDINATOR',
      'POOL_OPERATOR_PRIVATE_KEY',
      'POOL_SETTLER_PRIVATE_KEY',
      'POOL_KEEPER_PRIVATE_KEY',
      'WITHDRAWAL_SIGNER_PRIVATE_KEY',
    ])
      delete process.env[k];
    Object.assign(process.env, {
      EVM_CHAIN_ID: '421614',
      POOL_ONCHAIN_MIRROR: 'false',
      RANDOMNESS_PROVIDER: 'mock',
      WITHDRAWAL_BROADCASTER_ENABLED: 'false',
    });
    t = await createTestApp();
    await clearPendingRequests();
    [support, readOnly, marketing, finance] = await Promise.all([
      actor('support', 'Chain Support'),
      actor('read_only', 'Chain Auditor'),
      actor('marketing', 'Chain Marketing'),
      actor('finance', 'Chain Finance'),
    ]);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
    for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
    Object.assign(process.env, savedEnv);
  });

  describe('RBAC', () => {
    it('needs an admin session and one of system.read / deposits.read', async () => {
      await t.http().get('/admin/blockchain/networks').expect(401);
      await t.http().get('/admin/blockchain/networks').set(bearer('not-a-token')).expect(401);
      // marketing has neither permission
      const denied = await get(marketing, '/networks').expect(403);
      expect(denied.body.error.details.missingPermissions).toEqual([
        'system.read',
        'deposits.read',
      ]);
      // support has deposits.read only; the auditor has system.read (+ deposits.read)
      for (const a of [support, readOnly, finance]) {
        for (const p of [
          '/networks',
          '/contracts',
          '/addresses',
          '/transactions',
          '/events',
          '/health',
          '/failures',
          '/gas',
        ])
          await get(a, p).expect(200);
      }
    });

    it('a viewer can read but is not part of change requests', async () => {
      const book = (await get(support, '/addresses').expect(200)).body;
      expect(book.you).toEqual({ canPropose: false, roles: [] });
      const finBook = (await get(finance, '/addresses').expect(200)).body;
      expect(finBook.you.canPropose).toBe(true);
      const res = await post(support, '/address-changes', {
        entryKey: 'test_usdt',
        newAddress: addr(0xabc),
        reason: 'support must not be able to propose',
        idempotencyKey: `idem-${uid()}`,
      });
      expect(res.status).toBe(403);
    });
  });

  describe('B1 supported networks', () => {
    it('Arbitrum Sepolia is the only live network; the others are "coming soon"', async () => {
      const body = (await get(support, '/networks').expect(200)).body;
      expect(body.environment).toMatchObject({
        chainEnv: 'testnet',
        evmChainId: 421614,
        realMoneyEnabled: false,
      });
      const byKey = Object.fromEntries(body.networks.map((n: { key: string }) => [n.key, n]));
      expect(Object.keys(byKey)).toEqual(['arbitrum', 'bnb', 'polygon', 'ethereum', 'solana']);
      expect(byKey.arbitrum).toMatchObject({
        status: 'live',
        testnetName: 'Arbitrum Sepolia',
        chainId: 421614,
      });
      for (const k of ['bnb', 'polygon', 'ethereum', 'solana']) {
        expect(byKey[k]).toMatchObject({
          status: 'coming_soon',
          health: 'not_enabled',
          depositMode: 'coming_soon',
          rpc: null,
        });
      }
      // no RPC → nothing is "live": deposits / withdrawals can only be DEMO simulations
      expect(byKey.arbitrum.rpc.status).toBe('not_configured');
      expect(byKey.arbitrum.depositMode).toBe('demo_simulation');
      expect(byKey.arbitrum.withdrawalMode).toBe('demo_simulation');
      // fx12 (runner#10): the platform runs on a testnet with test tokens — every amount of the catalogue says so
      expect(body.limits.find((l: { key: string }) => l.key === 'platformFee').value).toBe(
        '0.00 test USDT',
      );
      for (const l of body.limits as { value: string }[]) expect(l.value).not.toMatch(/(?<!test )USDT/);
      expect(body.configurationNote).toMatch(/deployment configuration/);
    });
  });

  describe('B2 smart contracts', () => {
    it('says the contract is not deployed, UNAUDITED, and never claims a capability the ABI lacks', async () => {
      const body = (await get(support, '/contracts').expect(200)).body;
      expect(body.contracts).toHaveLength(1);
      expect(body.contracts[0]).toMatchObject({
        name: 'GlobalPoolRounds',
        deployment: 'not_deployed',
        deploymentLabel: 'Not deployed on a public testnet in this build',
        address: null,
        audit: 'unaudited',
        onchain: null,
      });
      expect(body.abi.functions).toBeGreaterThan(30);
      expect(body.abi.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(body.vrf.version).toMatch(/v2\.5/);
      const rows = body.functions as { fn: string; console: string }[];
      expect(rows.filter((r) => r.console === 'request').map((r) => r.fn)).toEqual([
        'pause() · unpause()',
      ]);
      expect(rows.find((r) => r.fn.startsWith('setWinner'))?.console).toBe('does_not_exist');
      expect(body.cannot.join(' ')).toMatch(/private key/);
    });
  });

  describe('B3 addresses + change proposals (four-eyes, never a direct edit)', () => {
    it('lists every slot read-only, with no key material', async () => {
      const body = (await get(finance, '/addresses').expect(200)).body;
      expect(body.entries.map((e: { key: string }) => e.key)).toEqual([
        'pool_contract',
        'test_usdt',
        'vrf_coordinator',
        'signer_operator',
        'signer_settler',
        'signer_keeper',
        'signer_hot_wallet',
      ]);
      expect(body.entries.every((e: { configured: boolean }) => !e.configured)).toBe(true);
      expect(JSON.stringify(body)).not.toMatch(/PRIVATE_KEY=|privateKey"\s*:\s*"0x/);
      expect(body.rules.takesEffect).toMatch(/never from this console/);
    });

    const proposal = (over: Record<string, unknown> = {}) => ({
      entryKey: 'test_usdt',
      newAddress: addr(0x1234),
      reason: 'Redeployed test token — rotating the configured address',
      reasonCategory: 'Redeployed contract',
      idempotencyKey: `idem-${uid()}`,
      ...over,
    });

    it('validates the proposal (public address only) and re-checks 2FA', async () => {
      const a = await actor('finance', 'Prop Validator');
      const bad = async (over: Record<string, unknown>) =>
        (await post(a, '/address-changes', proposal(over))).status;
      expect(await bad({ newAddress: 'not-an-address' })).toBe(400);
      expect(await bad({ newAddress: `0x${'11'.repeat(32)}` })).toBe(400); // a private key is not an address
      expect(await bad({ newAddress: addr(0) })).toBe(400); // zero address
      expect(await bad({ reason: 'no' })).toBe(400);
      expect(await bad({ entryKey: 'real_money_vault' })).toBe(400);
      // wrong 2FA code
      const wrong = await t
        .http()
        .post('/admin/blockchain/address-changes')
        .set(bearer(a.token))
        .send({ ...proposal(), mfaCode: '000000' });
      expect([400, 401]).toContain(wrong.status);
      expect(
        await t.prisma.adminApproval.count({
          where: { action: 'chain.address.change', requestedByAdminId: a.admin.id },
        }),
      ).toBe(0);
    });

    it('proposal → second admin of a DIFFERENT role approves → decision recorded, configuration untouched, audit chained', async () => {
      const requester = await actor('finance', 'Prop Requester');
      const created = await post(requester, '/address-changes', {
        ...proposal({ entryKey: 'vrf_coordinator', newAddress: addr(0x77) }),
        privateKey: `0x${'22'.repeat(32)}`, // unknown field: must never be stored
      });
      expect(created.status).toBe(201);
      const row = created.body.request;
      expect(row).toMatchObject({
        kind: 'address_change',
        status: 'pending',
        rollout: null,
        title: 'Change Chainlink VRF v2.5 coordinator address',
        requestedByMe: true,
        canDecide: false,
      });
      expect(row.target).toMatchObject({
        key: 'vrf_coordinator',
        from: null,
        configKey: 'VRF_COORDINATOR',
      });
      expect(row.target.to?.toLowerCase()).toBe(addr(0x77));
      const stored = await t.prisma.adminApproval.findUniqueOrThrow({ where: { id: row.id } });
      expect(JSON.stringify(stored)).not.toMatch(/2222222222/);
      expect(stored.targetType).toBe('chain_config');

      // idempotent: same key + same request → same row; same key + other body → conflict
      const key = (stored.payload as { idempotencyKey: string }).idempotencyKey;
      const replay = await post(
        requester,
        '/address-changes',
        proposal({ entryKey: 'vrf_coordinator', newAddress: addr(0x77), idempotencyKey: key }),
      );
      expect(replay.status).toBe(201);
      expect(replay.body).toMatchObject({ replayed: true });
      expect(replay.body.request.id).toBe(row.id);
      const clash = await post(
        requester,
        '/address-changes',
        proposal({ entryKey: 'vrf_coordinator', newAddress: addr(0x78), idempotencyKey: key }),
      );
      expect(clash.status).toBe(409);
      // only one pending request per address
      const dup = await post(
        requester,
        '/address-changes',
        proposal({ entryKey: 'vrf_coordinator', newAddress: addr(0x79) }),
      );
      expect(dup.status).toBe(409);

      // the requester cannot decide, a viewer cannot, a second FINANCE admin (same role) cannot
      const decision = {
        decision: 'approve',
        reason: 'Checked the address against the deployment record',
      };
      expect((await post(requester, `/changes/${row.id}/decision`, decision)).status).toBe(403);
      const viewer = await actor('support', 'Prop Viewer');
      expect((await post(viewer, `/changes/${row.id}/decision`, decision)).status).toBe(403);
      const sameRole = await actor('finance', 'Prop Same Role');
      const sameRes = await post(sameRole, `/changes/${row.id}/decision`, decision);
      expect(sameRes.status).toBe(403);
      expect(sameRes.body.error.message).toMatch(/different role/);
      const seen = (await get(sameRole, '/changes').expect(200)).body.items.find(
        (i: { id: string }) => i.id === row.id,
      );
      expect(seen).toMatchObject({ canDecide: false });
      expect(seen.cannotDecideBecause).toMatch(/different role/);

      // a COMPLIANCE admin may decide (different person, different role) — 2FA required
      const approver = await actor('compliance', 'Prop Approver');
      const noMfa = await t
        .http()
        .post(`/admin/blockchain/changes/${row.id}/decision`)
        .set(bearer(approver.token))
        .send(decision);
      expect(noMfa.status).toBe(400);
      expect(
        (await get(approver, '/changes').expect(200)).body.items.find(
          (i: { id: string }) => i.id === row.id,
        ).canDecide,
      ).toBe(true);
      const ok = await post(approver, `/changes/${row.id}/decision`, decision);
      expect(ok.status).toBe(200);
      expect(ok.body.request).toMatchObject({
        status: 'approved',
        rollout: 'waiting',
        decidedBy: 'Prop Approver',
      });
      // nothing changed: the address is still not configured, and a second decision conflicts
      const book = (await get(finance, '/addresses').expect(200)).body;
      expect(
        book.entries.find((e: { key: string }) => e.key === 'vrf_coordinator').address,
      ).toBeNull();
      expect((await post(approver, `/changes/${row.id}/decision`, decision)).status).toBe(409);

      const audits = (
        await t.prisma.auditLog.findMany({
          where: { action: { startsWith: 'chain.address_change' }, targetId: 'vrf_coordinator' },
          orderBy: { seq: 'asc' },
        })
      ).filter((a) => (a.metadata as { approvalId?: string }).approvalId === row.id);
      expect(audits.map((a) => a.action)).toEqual([
        'chain.address_change.requested',
        'chain.address_change.approved',
      ]);
      expect(audits[1]!.reason).toBe(decision.reason);
      const dump = JSON.stringify(audits, (_k, v: unknown) =>
        typeof v === 'bigint' ? v.toString() : v,
      );
      expect(dump).not.toMatch(/2222222222/);
      expect(dump).not.toContain('mfaCode');
      await ensureChainChecked(t);
      const chain = await t.http().get('/admin/audit-logs/verify').set(bearer(finance.token));
      expect(chain.body.valid ?? chain.body.ok).toBe(true);
    });

    it('decline, withdraw and expiry change nothing', async () => {
      // one successful 2FA action per admin and time step: a fresh requester per request
      const requester = await actor('compliance', 'Prop Decline Req');
      const a = (
        await post(
          requester,
          '/address-changes',
          proposal({ entryKey: 'signer_hot_wallet', newAddress: addr(0x91) }),
        )
      ).body.request;
      const approver = await actor('super_admin', 'Prop Decline App');
      const declined = await post(approver, `/changes/${a.id}/decision`, {
        decision: 'decline',
        reason: 'Not the agreed rotation window',
      });
      expect(declined.body.request).toMatchObject({ status: 'rejected', rollout: null });
      expect(
        (
          await post(approver, `/changes/${a.id}/decision`, {
            decision: 'approve',
            reason: 'Too late to approve this',
          })
        ).status,
      ).toBe(409);

      const requesterB = await actor('compliance', 'Prop Withdraw Req');
      const b = (
        await post(
          requesterB,
          '/address-changes',
          proposal({ entryKey: 'signer_hot_wallet', newAddress: addr(0x92) }),
        )
      ).body.request;
      const other = await actor('finance', 'Prop Withdraw Other');
      expect(
        (await post(other, `/changes/${b.id}/withdraw`, { reason: 'Not mine to withdraw' })).status,
      ).toBe(403);
      const withdrawn = await t
        .http()
        .post(`/admin/blockchain/changes/${b.id}/withdraw`)
        .set(bearer(requesterB.token))
        .send({ reason: 'Wrong address pasted, will re-request' });
      expect(withdrawn.status).toBe(200);
      expect(withdrawn.body.request.status).toBe('cancelled');

      const requesterC = await actor('compliance', 'Prop Expiry Req');
      const c = (
        await post(
          requesterC,
          '/address-changes',
          proposal({ entryKey: 'signer_keeper', newAddress: addr(0x93) }),
        )
      ).body.request;
      await tamperApprovals(t.prisma, (db) => db
        .$executeRaw`UPDATE admin_approvals SET payload = jsonb_set(payload, '{expiresAt}', to_jsonb(${new Date(Date.now() - 60_000).toISOString()}::text)), created_at = now() - interval '25 hours' WHERE id = ${c.id}::uuid`);
      const lateApprover = await actor('super_admin', 'Prop Late App');
      const late = await post(lateApprover, `/changes/${c.id}/decision`, {
        decision: 'approve',
        reason: 'Approving after it lapsed',
      });
      expect(late.status).toBe(409);
      expect((await t.prisma.adminApproval.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
        'expired',
      );
    });

    it('the four-eyes inbox lists the request with its label and "decide in its module" link', async () => {
      const requester = await actor('finance', 'Inbox Requester');
      const row = (
        await post(
          requester,
          '/address-changes',
          proposal({ entryKey: 'signer_settler', newAddress: addr(0xa1) }),
        )
      ).body.request;
      const viewer = await actor('compliance', 'Inbox Viewer');
      const inbox = (
        await t.http().get('/admin/approvals/inbox?view=open').set(bearer(viewer.token)).expect(200)
      ).body;
      const item = inbox.items.find((i: { id: string }) => i.id === row.id);
      expect(item).toMatchObject({
        action: 'chain.address.change',
        actionLabel: 'Change a chain address (configuration proposal)',
        decideAt: '/admin/blockchain/addresses',
        yourRole: 'external',
      });
      const viaApprovals = await t
        .http()
        .post(`/admin/approvals/${row.id}/approve`)
        .set(bearer(viewer.token))
        .send({ reason: 'trying the generic route', mfaCode: await viewer.mfa() });
      expect(viaApprovals.status).toBe(400); // decided only in its own module
    });
  });

  describe('B4–B8 recorded activity (mirrored rows, honest sources)', () => {
    let depCredited: string;
    let depConfirming: string;
    let depRejected: string;
    let demoDeposit: string;
    let wdConfirmed: { id: string; number: number };
    let wdStuckQueued: { id: string; number: number };
    let wdStuckDemo: { id: string; number: number };
    let wdFailed: { id: string; number: number };
    let roundId: string;

    beforeAll(async () => {
      const p = await newPlayer(t);
      fixtureUsers.push(p.userId);
      const user = { userId: p.userId };
      depCredited = h('dp-credited');
      depConfirming = h('dp-confirming');
      depRejected = h('dp-rejected');
      demoDeposit = h('dp-demo');
      const dep = (
        txHash: string,
        status: 'credited' | 'confirming' | 'rejected',
        conf: number,
        isDemo = false,
      ) =>
        t.prisma.deposit.create({
          data: {
            ...user,
            network: 'arbitrum',
            txHash,
            logIndex: 0,
            blockNumber: 1_000n,
            fromAddress: addr(0xf1),
            toAddress: addr(0xd1),
            amount: '125.50',
            amountOnchain: '125.50',
            confirmations: conf,
            requiredConfirmations: 20,
            status,
            isDemo,
            creditedAt: status === 'credited' ? new Date() : null,
          },
        });
      await dep(depCredited, 'credited', 20);
      await dep(depConfirming, 'confirming', 7);
      await dep(depRejected, 'rejected', 12);
      await dep(demoDeposit, 'credited', 20, true);

      const wd = (
        label: string,
        status: 'queued' | 'broadcast' | 'confirmed' | 'failed',
        isDemo: boolean,
        extra: Record<string, unknown> = {},
      ) =>
        t.prisma.withdrawal.create({
          data: {
            ...user,
            network: 'arbitrum',
            toAddress: addr(0xe1),
            amount: '200.00',
            networkFee: '0.08',
            platformFee: '0.00',
            netAmount: '199.92',
            status,
            idempotencyKey: `chain-${label}-${uid()}`,
            isDemo,
            ...extra,
          },
          select: { id: true, number: true },
        });
      wdConfirmed = await wd('confirmed', 'confirmed', false, {
        txHash: h('wd-confirmed'),
        broadcastAt: ago(60),
        confirmedAt: ago(58),
      });
      // two more settled withdrawals with other fees: the players' average fee is then a non-terminating decimal
      for (const fee of ['0.10', '0.10']) {
        await t.prisma.withdrawal.create({
          data: {
            ...user,
            network: 'arbitrum',
            toAddress: addr(0xe2),
            amount: '50.00',
            networkFee: fee,
            platformFee: '0.00',
            netAmount: '49.90',
            status: 'confirmed',
            idempotencyKey: `chain-fee-${uid()}`,
            isDemo: false,
            txHash: h('wd-fee'),
            broadcastAt: ago(20),
            confirmedAt: ago(18),
          },
        });
      }
      wdStuckQueued = await wd('queued', 'queued', false);
      wdStuckDemo = await wd('queued-demo', 'queued', true);
      wdFailed = await wd('failed', 'failed', false, {
        txHash: h('wd-failed'),
        failedAt: ago(30),
        failureReason: 'token transfer reverted on-chain',
      });
      // stuck = untouched for longer than the threshold (updated_at is maintained by Prisma, so age it in SQL)
      await t.prisma
        .$executeRaw`UPDATE withdrawals SET updated_at = now() - interval '45 minutes' WHERE id IN (${wdStuckQueued.id}::uuid, ${wdStuckDemo.id}::uuid)`;
      const ctx = (
        label: string,
        purpose: 'withdrawal' | 'round_op',
        refId: string | null,
        status: 'mined' | 'reverted',
        nonce: number,
        gasUsed: string,
        maxFee: string,
      ) =>
        t.prisma.chainTransaction.create({
          data: {
            chainId: 421614,
            fromAddress: addr(0xc0),
            nonce: nonce + Math.floor(Math.random() * 1e6),
            toAddress: addr(0xb0),
            purpose,
            refId,
            txHash: h(label),
            rawTx: '0x02',
            status,
            gasLimit: '120000',
            maxFeePerGas: maxFee,
            gasUsed,
            blockNumber: 1_001n,
            minedAt: new Date(),
            broadcastAttempts: 1,
            error: status === 'reverted' ? 'transaction reverted on-chain' : null,
          },
        });
      await ctx('gas-wd-1', 'withdrawal', wdConfirmed.id, 'mined', 1, '50000', '100000000');
      await ctx('gas-wd-2', 'withdrawal', wdFailed.id, 'reverted', 2, '30000', '200000000');
      const round = await t.prisma.round.create({
        data: {
          number: 800_000_000 + Math.floor(Math.random() * 1_000_000),
          status: 'settled',
          opensAt: ago(300),
          closesAt: ago(200),
          entryPrice: '10.00',
          platformFeePerEntry: '0.05',
          minParticipants: 1,
          minPool: '10.00',
          prizeSplitBps: [10000],
          isDemo: false,
          chainMirror: true,
          chainId: 421614,
          contractAddress: addr(0xcc),
        },
      });
      roundId = round.id;
      fixtureRounds.push(round.id);
      const op = await t.prisma.roundChainOp.create({
        data: {
          roundId,
          step: 'commit',
          attempt: 1,
          status: 'confirmed',
          txHash: h('op-commit'),
          blockNumber: 2_000n,
        },
      });
      const opTx = await ctx('gas-op-commit', 'round_op', op.id, 'mined', 3, '400000', '100000000');
      await t.prisma.roundChainOp.update({ where: { id: op.id }, data: { chainTxId: opTx.id } });
      await t.prisma.roundChainOp.create({
        data: {
          roundId,
          step: 'settle',
          attempt: 1,
          status: 'failed',
          txHash: h('op-settle'),
          error: 'nonce too low',
        },
      });
      await t.prisma.randomnessRequest.create({
        data: {
          roundId,
          provider: 'chainlink_vrf_v2_5',
          status: 'fulfilled',
          requestId: `req-${uid()}`,
          fulfillTxHash: h('vrf-fulfil'),
          blockNumber: 2_100n,
          confirmations: 20,
          randomWord: h('word'),
          requestedAt: ago(190),
          fulfilledAt: ago(185),
          isDemo: false,
        },
      });
    }, 60_000);

    afterAll(async () => {
      await dropChainFixtures(fixtureUsers, fixtureRounds);
    }, 60_000);

    it('B4 transactions: filters, DEMO rows labelled and not counted, search by reference / hash', async () => {
      const all = (await get(support, '/transactions?pageSize=100').expect(200)).body;
      const refs = all.items.map((r: { txHash: string | null; ref: string }) => r.txHash);
      expect(refs).toEqual(
        expect.arrayContaining([depCredited, depConfirming, depRejected, demoDeposit]),
      );
      const demo = all.items.find((r: { txHash: string }) => r.txHash === demoDeposit);
      expect(demo).toMatchObject({ isDemo: true, onChain: false, explorerUrl: null });
      const rejected = all.items.find((r: { txHash: string }) => r.txHash === depRejected);
      expect(rejected).toMatchObject({
        status: 'failed',
        statusLabel: 'Not credited · unsupported',
        direction: 'in',
      });
      expect(all.summary.unsupportedDeposits).toBeGreaterThanOrEqual(1);
      expect(all.rpc.status).toBe('not_configured');

      const deposits = (
        await get(support, '/transactions?type=deposit&status=pending&pageSize=100').expect(200)
      ).body;
      expect(
        deposits.items.every(
          (r: { kind: string; status: string }) => r.kind === 'deposit' && r.status === 'pending',
        ),
      ).toBe(true);
      expect(deposits.items.map((r: { txHash: string }) => r.txHash)).toContain(depConfirming);

      const wds = (await get(support, '/transactions?type=withdrawal&pageSize=100').expect(200))
        .body;
      // a queued withdrawal has no transaction yet, so it is not a transfer
      expect(wds.items.map((r: { ref: string }) => r.ref)).toContain(`WD-${wdConfirmed.number}`);
      expect(wds.items.map((r: { ref: string }) => r.ref)).not.toContain(
        `WD-${wdStuckQueued.number}`,
      );

      const byRef = (
        await get(
          support,
          `/transactions?q=DP-${all.items.find((r: { txHash: string }) => r.txHash === depCredited).ref.slice(3)}`,
        ).expect(200)
      ).body;
      expect(byRef.total).toBe(1);
      const byHash = (
        await get(support, `/transactions?q=${depConfirming.slice(0, 20)}`).expect(200)
      ).body;
      expect(byHash.items.map((r: { txHash: string }) => r.txHash)).toEqual([depConfirming]);
      expect(
        (await get(support, '/transactions?q=zzz-not-a-reference').expect(200)).body.total,
      ).toBe(0);
      // pagination
      const page1 = (await get(support, '/transactions?pageSize=3&page=1').expect(200)).body;
      const page2 = (await get(support, '/transactions?pageSize=3&page=2').expect(200)).body;
      expect(page1.items).toHaveLength(3);
      expect(page1.items.map((r: { id: string }) => r.id)).not.toEqual(
        page2.items.map((r: { id: string }) => r.id),
      );
      await get(support, '/transactions?pageSize=500').expect(400);
      await get(support, '/transactions?type=transfer').expect(400);
    });

    it('B4 detail: timeline, outbox and links; unknown ids 404', async () => {
      const wd = (await get(support, `/transactions/withdrawal/${wdConfirmed.id}`).expect(200))
        .body;
      expect(wd.row.ref).toBe(`WD-${wdConfirmed.number}`);
      expect(wd.outbox).toMatchObject({
        status: 'mined',
        gasUsed: '50000',
        maxFeePerGasGwei: '0.1',
      });
      expect(wd.ledgerNote).toMatch(/can never be edited/);
      expect(wd.links.map((l: { href: string }) => l.href)).toContain(
        `/admin/finance/withdrawals/${wdConfirmed.id}`,
      );
      const dp = await t.prisma.deposit.findFirstOrThrow({ where: { txHash: depConfirming } });
      const dep = (await get(support, `/transactions/deposit/${dp.id}`).expect(200)).body;
      expect(dep.fields.find((f: { k: string }) => f.k === 'Confirmations').v).toBe('7 / 20');
      expect(dep.timeline.at(-1).title).toBe('Credit pending');
      await get(support, `/transactions/deposit/${wdConfirmed.id}`).expect(404);
      await get(support, '/transactions/payout/00000000-0000-4000-8000-000000000000').expect(404);
      await get(support, '/transactions/deposit/not-a-uuid').expect(400);
    });

    it('B5 events: decoded from recorded rows, DEMO-excluded transfers, category counts', async () => {
      const ev = (await get(support, '/events?pageSize=100').expect(200)).body;
      const names = ev.items.map((e: { name: string }) => e.name);
      expect(names).toEqual(
        expect.arrayContaining(['EntriesCommitted', 'DrawFulfilled', 'Transfer']),
      );
      expect(
        ev.items.every(
          (e: { isDemo: boolean; category: string }) => !(e.category === 'deposits' && e.isDemo),
        ),
      ).toBe(true);
      expect(ev.items.find((e: { txHash: string }) => e.txHash === demoDeposit)).toBeUndefined();
      expect(ev.counts.all).toBeGreaterThanOrEqual(5);
      expect(ev.indexer).toMatchObject({ providers: 0, reorgs24h: expect.any(Number) });
      expect(ev.indexer.note).toMatch(/not a separate indexer/);
      const vrf = (await get(support, '/events?category=vrf&pageSize=100').expect(200)).body;
      expect(vrf.items.every((e: { category: string }) => e.category === 'vrf')).toBe(true);
      const committed = ev.items.find(
        (e: { name: string; txHash: string }) => e.name === 'EntriesCommitted',
      );
      const detail = (await get(support, `/events/${committed.id.replace(':', '/')}`).expect(200))
        .body;
      expect(detail.fields.map((f: { k: string }) => f.k)).toEqual(
        expect.arrayContaining(['roundId', 'entriesMerkleRoot', 'totalEntries', 'poolAmount']),
      );
      expect(detail.note).toMatch(/cannot change it/);
      await get(support, '/events/ledger_entry/00000000-0000-4000-8000-000000000000').expect(404);
      await get(support, '/events/round_op/00000000-0000-4000-8000-000000000000').expect(404);
      await get(support, '/events?category=bogus').expect(400);
    });

    it('B7 failures: stuck withdrawal needs action, DEMO ones are not on-chain failures, retry is refused while the broadcaster is off', async () => {
      const find = async (view: string, w: { number: number }) =>
        (await get(finance, `/failures?view=${view}&pageSize=100&q=wd-${w.number}`).expect(200))
          .body;
      const f = await find('needs_action', wdStuckQueued);
      expect(f.items.map((r: { ref: string }) => r.ref)).toEqual([`WD-${wdStuckQueued.number}`]);
      expect((await find('needs_action', wdStuckDemo)).items).toEqual([]); // DEMO: no on-chain transfer exists
      expect((await find('needs_action', wdFailed)).items).toEqual([]); // failed ones are handled by the system, see below
      const stuck = f.items[0];
      expect(stuck).toMatchObject({ kind: 'withdrawal_stuck', status: 'open', amount: '199.92' });
      expect(stuck.retry.available).toBe(false);
      expect(stuck.retry.unavailableBecause).toMatch(/WITHDRAWAL_BROADCASTER_ENABLED/);
      const all = (await get(finance, '/failures?pageSize=100').expect(200)).body;
      expect(all.broadcaster.enabled).toBe(false);
      expect(all.rules.returnNote).toMatch(/automatically/);
      expect(Number(all.kpis.valueAtRisk)).toBeGreaterThan(0);
      expect(all.kpis.slaMinutes).toBe(240);

      const handled = await find('system_handled', wdFailed);
      const failed = handled.items[0];
      expect(failed).toMatchObject({
        kind: 'withdrawal_failed',
        status: 'system_handled',
        amount: '199.92',
      });
      expect(failed.ledgerNote).toMatch(/Available balance through a ledger posting/);
      expect(failed.retry.available).toBe(false);
      const ops = (await get(finance, '/failures?pageSize=100&q=RO-').expect(200)).body;
      const roundOp = ops.items.find((r: { kind: string }) => r.kind === 'round_op_failed');
      expect(roundOp.retry.unavailableBecause).toMatch(/cannot force, skip or edit/);

      const search = (await get(finance, `/failures?q=${stuck.ref.toLowerCase()}`).expect(200))
        .body;
      expect(search.items.map((r: { ref: string }) => r.ref)).toEqual([stuck.ref]);

      // the request itself is refused with the same reason (server-side, not just hidden in the UI)
      const refused = await post(finance, `/failures/${wdStuckQueued.id}/retry-requests`, {
        reason: 'Trying a retry while the broadcaster is off',
        idempotencyKey: `idem-${uid()}`,
      });
      expect(refused.status).toBe(409);
      expect(refused.body.error.message).toMatch(/broadcaster/);
      expect(
        (
          await post(finance, `/failures/${wdStuckDemo.id}/retry-requests`, {
            reason: 'DEMO withdrawals have no chain transfer',
            idempotencyKey: `idem-${uid()}`,
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await post(finance, `/failures/${wdConfirmed.id}/retry-requests`, {
            reason: 'Already confirmed, nothing to retry',
            idempotencyKey: `idem-${uid()}`,
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await post(finance, '/failures/00000000-0000-4000-8000-000000000000/retry-requests', {
            reason: 'Unknown withdrawal id here',
            idempotencyKey: `idem-${uid()}`,
          })
        ).status,
      ).toBe(404);
    });

    it('B8 gas: sums recorded receipts exactly (gas used × fee cap is an upper bound, never a price)', async () => {
      const gas = (await get(support, '/gas?days=30').expect(200)).body;
      expect(gas.days).toBe(30);
      // at least our three receipts; other specs may add more in the shared test database
      expect(gas.totals.txCount).toBeGreaterThanOrEqual(3);
      expect(BigInt(gas.totals.gasUsedTotal)).toBeGreaterThanOrEqual(480_000n);
      expect(gas.totals.reverted).toBeGreaterThanOrEqual(1);
      const w = gas.purposes.find((p: { key: string }) => p.key === 'withdrawal');
      expect(w.nativeFeeUpperBound).toMatch(/^\d+(\.\d+)?$/);
      expect(gas.steps.find((s: { key: string }) => s.key === 'commit')).toBeTruthy();
      expect(gas.note).toMatch(/UPPER BOUND/);
      expect(gas.note).toMatch(/no price feed/);
      expect(gas.daily.length).toBeGreaterThanOrEqual(30);
      expect(gas.players.platformWithdrawalFees).toBe('0.00');
      expect(gas.players.avgNetworkFee).toMatch(/^\d+\.\d{2,6}$/);
      expect(gas.players.networkFeesCharged).toMatch(/^\d+\.\d{2,6}$/);
      await get(support, '/gas?days=0').expect(400);
      await get(support, '/gas?days=365').expect(400);
    });

    it('B6 health: not configured is reported, not faked; other networks are not enabled', async () => {
      const hth = (await get(support, '/health').expect(200)).body;
      expect(hth.rpc.status).toBe('not_configured');
      expect(hth.rows.map((r: { key: string; status: string }) => [r.key, r.status])).toEqual([
        ['arbitrum', 'not_configured'],
        ['bnb', 'not_enabled'],
        ['polygon', 'not_enabled'],
        ['ethereum', 'not_enabled'],
        ['solana', 'not_enabled'],
      ]);
      expect(hth.throughput.buckets).toHaveLength(12);
      expect(hth.signers.every((s: { configured: boolean }) => !s.configured)).toBe(true);
      expect(hth.note).toMatch(/no cross-check/);
      expect(hth.components.map((c: { key: string }) => c.key)).toEqual(
        expect.arrayContaining(['chain', 'vrf']),
      );
    });
  });

  describe('what must not exist', () => {
    it('has no route that sends, edits, pays out or handles keys', async () => {
      const a = finance;
      const attempts: [string, string][] = [
        ['post', '/admin/blockchain/transfers'],
        ['post', '/admin/blockchain/withdrawals/send'],
        ['post', '/admin/blockchain/payouts'],
        ['post', '/admin/blockchain/refunds'],
        ['put', '/admin/blockchain/addresses/test_usdt'],
        ['patch', '/admin/blockchain/addresses/test_usdt'],
        ['patch', '/admin/blockchain/networks/arbitrum'],
        ['delete', '/admin/blockchain/addresses/pool_contract'],
        ['post', '/admin/blockchain/keys'],
        ['post', '/admin/blockchain/signers'],
        ['post', '/admin/blockchain/contracts/pause'],
        ['post', '/admin/blockchain/rounds/1/winner'],
        ['post', '/admin/blockchain/failures/00000000-0000-4000-8000-000000000000/return'],
        ['patch', '/admin/blockchain/transactions/deposit/00000000-0000-4000-8000-000000000000'],
      ];
      for (const [m, p] of attempts) {
        const req = (
          t.http() as unknown as Record<string, (path: string) => ReturnType<typeof t.http>>
        )[m]!(p) as unknown as {
          set: (h: Record<string, string>) => { send: (b: unknown) => Promise<{ status: number }> };
        };
        const res = await req
          .set(bearer(a.token))
          .send({ amount: '1', to: addr(1), privateKey: `0x${'33'.repeat(32)}` });
        expect(res.status, `${m.toUpperCase()} ${p}`).toBe(404);
      }
      expect(await t.prisma.auditLog.count({ where: { action: { contains: 'transfer' } } })).toBe(
        0,
      );
    });

    it('never touches the ledger: reading and requesting leave every ledger row as it was', async () => {
      const before = await t.prisma.ledgerPosting.count();
      const req = await actor('compliance', 'Ledger Check');
      await post(req, '/address-changes', {
        entryKey: 'signer_keeper',
        newAddress: addr(0xbeef),
        reason: 'Verifying the ledger stays untouched',
        idempotencyKey: `idem-${uid()}`,
      });
      for (const p of [
        '/networks',
        '/contracts',
        '/addresses',
        '/transactions',
        '/events',
        '/health',
        '/failures',
        '/gas',
      ])
        await get(req, p).expect(200);
      expect(await t.prisma.ledgerPosting.count()).toBe(before);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────

const hasAnvil = anvilBinary() !== null;
if (!hasAnvil)
  console.warn('admin-chain live-chain e2e skipped: Foundry `anvil` not found (set ANVIL_BIN)');

describe.skipIf(!hasAnvil)(
  'admin-chain · local devnet (chain-derived values and the broadcaster retry)',
  () => {
    let net: Devnet;
    let finance: Actor;
    let compliance: Actor;
    let superAdmin: Actor;

    beforeAll(async () => {
      net = await startDevnet();
      Object.assign(process.env, {
        EVM_CHAIN_ID: '31337',
        ARBITRUM_SEPOLIA_RPC_URL: net.rpcUrl,
        POOL_CONTRACT_ADDRESS: net.rounds,
        POOL_CONTRACT_START_BLOCK: String(net.deployBlock),
        POOL_ONCHAIN_MIRROR: 'true',
        RANDOMNESS_PROVIDER: 'chainlink',
        POOL_OPERATOR_PRIVATE_KEY: net.keys.operator,
        POOL_SETTLER_PRIVATE_KEY: net.keys.settler,
        POOL_KEEPER_PRIVATE_KEY: net.keys.keeper,
        TEST_USDT_ADDRESS_ARBITRUM_SEPOLIA: net.usdt,
        VRF_COORDINATOR: net.coordinator,
        CHAIN_WRITE_CONFIRMATIONS: '1',
        CHAIN_TX_WAIT_SECONDS: '10',
        WITHDRAWAL_BROADCASTER_ENABLED: 'true',
        WITHDRAWAL_SIGNER_PRIVATE_KEY: net.keys.hotWallet,
        WITHDRAWAL_CONFIRMATIONS: '2',
      });
      t = await createTestApp();
      await clearPendingRequests();
      [finance, compliance, superAdmin] = await Promise.all([
        actor('finance', 'Live Finance'),
        actor('compliance', 'Live Compliance'),
        actor('super_admin', 'Live Super'),
      ]);
    }, 120_000);

    afterAll(async () => {
      try {
        await dropChainFixtures(fixtureUsers, fixtureRounds);
      } finally {
        // the devnet must stop even when the cleanup fails (an orphaned anvil keeps running after the run)
        await t?.close();
        await net?.stop();
      }
      for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
      Object.assign(process.env, savedEnv);
    });

    it('B1 / B6: the RPC is read, verified against EVM_CHAIN_ID, and its head block is shown', async () => {
      const nets = (await get(finance, '/networks').expect(200)).body;
      const arb = nets.networks.find((n: { key: string }) => n.key === 'arbitrum');
      expect(arb.rpc).toMatchObject({
        configured: true,
        reachable: true,
        chainId: 31337,
        expectedChainId: 31337,
        localDevnet: true,
      });
      expect(Number(arb.rpc.headBlock)).toBeGreaterThan(0);
      expect(arb.depositMode).toBe('live');
      expect(arb.withdrawalMode).toBe('live');
      expect(arb.tokenAddress?.toLowerCase()).toBe(net.usdt.toLowerCase());
      const health = (await get(finance, '/health').expect(200)).body;
      expect(health.rows[0]).toMatchObject({ key: 'arbitrum', providers: 1 });
      expect(health.signers.filter((s: { configured: boolean }) => s.configured)).toHaveLength(4);
    });

    it('B2: GlobalPoolRounds is read from the chain with its block (paused, coordinator lock, VRF config)', async () => {
      const body = (await get(finance, '/contracts').expect(200)).body;
      const c = body.contracts[0];
      expect(c).toMatchObject({
        deployment: 'configured',
        audit: 'unaudited',
        mirror: { enabled: true, randomnessProvider: 'chainlink' },
      });
      expect(c.address.toLowerCase()).toBe(net.rounds.toLowerCase());
      expect(c.onchain).toMatchObject({
        paused: false,
        coordinatorLocked: true,
        coordinatorPinned: true,
      });
      expect(Number(c.onchain.block)).toBeGreaterThan(0);
      expect(c.onchain.vrfConfig.callbackGasLimit).toBeGreaterThan(0);
      const coordinator = body.vrf.settings.find((s: { key: string }) => s.key === 'coordinator');
      expect(coordinator.matches).toBe(true);
      expect(coordinator.onchain.toLowerCase()).toBe(net.coordinator.toLowerCase());
    });

    it('B3: every configured address is verified on-chain at one block; balances are chain-derived; keys never appear', async () => {
      const body = (await get(finance, '/addresses').expect(200)).body;
      expect(body.verifiedCount).toBe(7);
      expect(body.checkedCount).toBe(7);
      for (const e of body.entries) {
        expect(e.verification.state, e.key).toBe('verified');
        expect(Number(e.verification.block)).toBeGreaterThan(0);
      }
      const hot = body.entries.find((e: { key: string }) => e.key === 'signer_hot_wallet');
      expect(hot.address).toBe(net.accounts.hotWallet.address);
      expect(Number(hot.verification.nativeBalance)).toBe(1000);
      expect(hot.verification.usdtBalance).toBe('0');
      const serialised = JSON.stringify(body);
      for (const key of Object.values(net.keys)) expect(serialised).not.toContain(key.slice(2));
    });

    it('B3: a proposal whose address equals another entry is refused; an unchanged address is refused', async () => {
      const dup = await post(finance, '/address-changes', {
        entryKey: 'test_usdt',
        newAddress: net.rounds,
        reason: 'Pointing the token at the pool contract',
        idempotencyKey: `idem-${uid()}`,
      });
      expect(dup.status).toBe(400);
      expect(dup.body.error.details.code).toBe('duplicate');
      const same = await post(finance, '/address-changes', {
        entryKey: 'test_usdt',
        newAddress: net.usdt.toLowerCase(),
        reason: 'Re-submitting the configured address',
        idempotencyKey: `idem-${uid()}`,
      });
      expect(same.status).toBe(400);
      expect(same.body.error.details.code).toBe('same');
    });

    it('B7: a stuck queued withdrawal is retried ONLY through the existing broadcaster, after a second approver — same amount, same destination', async () => {
      const p = await newPlayer(t);
      fixtureUsers.push(p.userId);
      const to = addr(0xe7e7);
      const w = await t.prisma.withdrawal.create({
        data: {
          userId: p.userId,
          network: 'arbitrum',
          toAddress: to,
          amount: '120.00',
          networkFee: '0.08',
          platformFee: '0.00',
          netAmount: '119.92',
          status: 'queued',
          idempotencyKey: `chain-live-${uid()}`,
          isDemo: false,
        },
      });
      await t.prisma
        .$executeRaw`UPDATE withdrawals SET updated_at = now() - interval '30 minutes' WHERE id = ${w.id}::uuid`;
      // the hot wallet has gas but no test USDT yet → still eligible (stuck), and the broadcaster keeps it queued when run now
      const list = (await get(finance, `/failures?pageSize=100&q=wd-${w.number}`).expect(200)).body;
      const row = list.items.find((r: { id: string }) => r.id === `withdrawal:${w.id}`);
      expect(row.retry).toMatchObject({ available: true, pending: null });
      expect(list.broadcaster.enabled).toBe(true);

      const reason = 'Hot wallet is funded again and the RPC is healthy';
      const requested = await post(finance, `/failures/${w.id}/retry-requests`, {
        reason,
        reasonCategory: 'Hot wallet topped up',
        idempotencyKey: `idem-${uid()}`,
      });
      expect(requested.status).toBe(201);
      const req = requested.body.request;
      expect(req).toMatchObject({
        kind: 'broadcast_retry',
        status: 'pending',
        title: `Retry broadcast · WD-${w.number} · 119.92 USDT`,
      });
      expect(await t.prisma.withdrawal.findUniqueOrThrow({ where: { id: w.id } })).toMatchObject({
        status: 'queued',
        txHash: null,
      });
      // one retry at a time
      expect(
        (
          await post(finance, `/failures/${w.id}/retry-requests`, {
            reason,
            idempotencyKey: `idem-${uid()}`,
          })
        ).status,
      ).toBe(409);
      const shown = (
        await get(superAdmin, `/failures?pageSize=100&q=wd-${w.number}`).expect(200)
      ).body.items.find((r: { id: string }) => r.id === `withdrawal:${w.id}`);
      expect(shown.retry.pending.id).toBe(req.id);
      expect(shown.retry.available).toBe(false);

      // same role cannot approve; the requester cannot; nothing moves
      const financeTwo = await actor('finance', 'Live Finance Two');
      expect(
        (
          await post(financeTwo, `/changes/${req.id}/decision`, {
            decision: 'approve',
            reason: 'Same role approving the retry',
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await post(finance, `/changes/${req.id}/decision`, {
            decision: 'approve',
            reason: 'Approving my own retry request',
          })
        ).status,
      ).toBe(403);
      expect(await t.prisma.chainTransaction.count({ where: { refId: w.id } })).toBe(0);

      // fund the hot wallet, then a Super Admin approves: the broadcaster signs and sends the stored transfer
      await net.write(net.accounts.deployer, net.usdt, ARTIFACTS.MockUSDT.abi, 'mint', [
        net.accounts.hotWallet.address,
        1_000_000_000n,
      ]);
      const ledgerBefore = await t.prisma.ledgerPosting.count();
      const approved = await post(superAdmin, `/changes/${req.id}/decision`, {
        decision: 'approve',
        reason: 'Checked the hot wallet balance in the address book',
      });
      expect(approved.status).toBe(200);
      expect(approved.body.request).toMatchObject({ status: 'approved' });
      expect(approved.body.request.execution).toMatchObject({ outcome: 'sent' });
      const after = await t.prisma.withdrawal.findUniqueOrThrow({ where: { id: w.id } });
      expect(after.status).toBe('broadcast');
      expect(after.txHash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(after.toAddress).toBe(to);
      expect(after.netAmount.toFixed()).toBe('119.92');
      const ctx = await t.prisma.chainTransaction.findFirstOrThrow({
        where: { purpose: 'withdrawal', refId: w.id },
      });
      expect(ctx.txHash).toBe(after.txHash);
      // the signed transfer is exactly transfer(destination, net amount) — read it back from the chain
      const onchain = await net.publicClient.getTransaction({
        hash: after.txHash as `0x${string}`,
      });
      expect(onchain.to?.toLowerCase()).toBe(net.usdt.toLowerCase());
      expect(onchain.input.toLowerCase()).toContain(to.slice(2));
      expect(BigInt(`0x${onchain.input.slice(-64)}`)).toBe(119_920_000n);
      // no ledger posting by the retry itself (settlement happens when the tracker confirms)
      expect(await t.prisma.ledgerPosting.count()).toBe(ledgerBefore);

      const audits = await t.prisma.auditLog.findMany({
        where: {
          targetType: 'withdrawal',
          targetId: w.id,
          action: { startsWith: 'chain.broadcast_retry' },
        },
        orderBy: { seq: 'asc' },
      });
      expect(audits.map((a) => a.action)).toEqual([
        'chain.broadcast_retry.requested',
        'chain.broadcast_retry.approved',
        // fx8 (power#10): written INSIDE the decision transaction, before the broadcaster runs
        'chain.broadcast_retry.started',
        'chain.broadcast_retry.executed',
      ]);
      // the started row commits atomically with the approval (adjacent sequence numbers: nothing else can sit between them)
      const bySeq = audits.map((a) => ({ action: a.action, seq: BigInt(a.seq) }));
      expect(bySeq[2]!.seq - bySeq[1]!.seq).toBe(1n);
      // a decided request cannot be re-run
      expect(
        (
          await post(superAdmin, `/changes/${req.id}/decision`, {
            decision: 'approve',
            reason: 'Running it a second time',
          })
        ).status,
      ).toBe(409);
      expect(await t.prisma.chainTransaction.count({ where: { refId: w.id } })).toBe(1);
      void compliance;
    });
  },
);
