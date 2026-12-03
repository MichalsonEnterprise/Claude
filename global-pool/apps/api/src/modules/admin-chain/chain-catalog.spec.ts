import { globalPoolRoundsAbi } from '@gp/contracts/abi';
import { CHAIN_ADDRESS_KEYS } from '@gp/shared/schemas';
import { describe, expect, it } from 'vitest';

import {
  ABSENT_FUNCTIONS,
  ADDRESS_ENTRIES,
  CHAIN_CANNOT,
  CONTRACT_FUNCTION_POLICY,
  abiSummary,
  adminTokenLabel,
} from './chain-catalog';

describe('contract function table vs the real ABI', () => {
  const summary = abiSummary();

  it('lists only functions that exist in the ABI (no invented capabilities)', () => {
    for (const row of CONTRACT_FUNCTION_POLICY) {
      for (const name of row.abiNames) {
        expect(summary.functionNames.has(name), `${name} is not in the ABI`).toBe(true);
      }
    }
  });

  it('every "does not exist" claim is true: those names are NOT in the ABI', () => {
    for (const name of ABSENT_FUNCTIONS) {
      expect(summary.functionNames.has(name), `${name} unexpectedly exists`).toBe(false);
    }
    const absentRows = CONTRACT_FUNCTION_POLICY.filter((r) => r.console === 'does_not_exist');
    expect(absentRows.map((r) => r.fn)).toEqual([
      'setWinner() · editResult()',
      'upgradeTo() · upgradeToAndCall()',
    ]);
    expect(absentRows.every((r) => r.abiNames.length === 0)).toBe(true);
  });

  it('classifies every state-changing ABI function an admin could wonder about', () => {
    const mutating = new Set(
      globalPoolRoundsAbi
        .filter(
          (x) =>
            x.type === 'function' && x.stateMutability !== 'view' && x.stateMutability !== 'pure',
        )
        .map((x) => (x as { name: string }).name),
    );
    const classified = new Set(CONTRACT_FUNCTION_POLICY.flatMap((r) => r.abiNames));
    // The ownership / role-renounce plumbing is contract-admin territory and not part of the table.
    const plumbing = new Set([
      'acceptOwnership',
      'transferOwnership',
      'renounceRole',
      'lockCoordinator',
    ]);
    for (const name of mutating) {
      expect(
        classified.has(name) || plumbing.has(name),
        `${name} is neither classified nor plumbing`,
      ).toBe(true);
    }
  });

  it('no row lets the console execute a contract write (only a REQUEST for pause)', () => {
    const consoleActions = CONTRACT_FUNCTION_POLICY.filter((r) => r.console === 'request');
    expect(consoleActions.map((r) => r.fn)).toEqual(['pause() · unpause()']);
    expect(consoleActions[0]!.approval).toMatch(/four-eyes/);
  });

  it('summarises the ABI with a stable hash', () => {
    expect(summary.functions).toBeGreaterThan(30);
    expect(summary.events).toBeGreaterThan(8);
    expect(summary.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(abiSummary().sha256).toBe(summary.sha256);
  });
});

describe('address book catalogue', () => {
  it('has one definition per proposable key and never a private-key slot as a value', () => {
    expect(ADDRESS_ENTRIES.map((e) => e.key).sort()).toEqual([...CHAIN_ADDRESS_KEYS].sort());
    for (const e of ADDRESS_ENTRIES) {
      if (e.type === 'signer') expect(e.configKey).toMatch(/key never shown/);
    }
  });

  it('states what no console role can do', () => {
    expect(CHAIN_CANNOT.join(' ')).toMatch(/private key/);
    expect(CHAIN_CANNOT.join(' ')).toMatch(/random word/);
    expect(CHAIN_CANNOT.join(' ')).toMatch(/winner/);
  });
});

describe('admin token label (fx8, runner#14)', () => {
  it('names the TEST token of the testnet, never the mainnet standard', () => {
    expect(adminTokenLabel('Arbitrum Sepolia')).toBe('Test USDT (Arbitrum Sepolia)');
    expect(adminTokenLabel('Solana Devnet', 'Test USDT (SPL)')).toBe('Test USDT (SPL · Solana Devnet)');
    expect(adminTokenLabel('Arbitrum Sepolia')).not.toMatch(/Arbitrum One/);
  });
});
