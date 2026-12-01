/**
 * Static facts the Blockchain admin section shows next to the live values: the contract catalogue (ONE contract —
 * `GlobalPoolRounds`; the hybrid-custody model has no treasury / VRF-consumer / timelock contracts), what each of its
 * functions means for an admin, and which configuration slot every address of the address book comes from.
 *
 * Pure data + pure functions (unit-tested against the real ABI in chain-catalog.spec.ts): a function listed here that
 * is not in the ABI — or an ABI function that is missing from the table — fails the test, so this page can never claim
 * a capability the contract does not have, nor hide one it does.
 */
import { createHash } from 'node:crypto';
import { globalPoolRoundsAbi } from '@gp/contracts/abi';
import type { ChainAddressKey, ChainFunctionRow } from '@gp/shared/schemas';

export const CONTRACT_NAME = 'GlobalPoolRounds';

/** What no console role can do — shown on the contracts page ("Immutable by design"). */
export const CHAIN_CANNOT: readonly string[] = [
  'Set, edit or re-request a random word',
  'Choose, replace or exclude a winner',
  'Edit a recorded entry list or settlement',
  'Move or pay out player funds from the console',
  'Change the contract code or address from the console',
  'Read, enter or export a signer private key',
];

export interface AddressEntryDef {
  key: ChainAddressKey;
  label: string;
  description: string;
  type: 'contract' | 'token' | 'coordinator' | 'signer';
  /** Environment variable / key slot that holds it (public address only). */
  configKey: string;
  /** Signer role in ChainSignerService (signers only). */
  signerRole?: 'operator' | 'settler' | 'keeper' | 'withdrawal';
}

export const ADDRESS_ENTRIES: readonly AddressEntryDef[] = [
  {
    key: 'pool_contract',
    label: 'GlobalPoolRounds',
    description: 'Round registry: rules, entry commitments, VRF word, settlement attestation',
    type: 'contract',
    configKey: 'POOL_CONTRACT_ADDRESS',
  },
  {
    key: 'test_usdt',
    label: 'Test USDT token',
    description: 'Test token for deposits and withdrawals (never a real USDT contract)',
    type: 'token',
    configKey: 'TEST_USDT_ADDRESS_ARBITRUM_SEPOLIA',
  },
  {
    key: 'vrf_coordinator',
    label: 'Chainlink VRF v2.5 coordinator',
    description: 'The only address allowed to fulfil a draw (pinned by lockCoordinator)',
    type: 'coordinator',
    configKey: 'VRF_COORDINATOR',
  },
  {
    key: 'signer_operator',
    label: 'Operator signer',
    description: 'Opens rounds and commits entry lists (openRound, commitEntries)',
    type: 'signer',
    configKey: 'POOL_OPERATOR_PRIVATE_KEY (address derived; key never shown)',
    signerRole: 'operator',
  },
  {
    key: 'signer_settler',
    label: 'Settler signer',
    description: 'Records settlements (recordSettlement)',
    type: 'signer',
    configKey: 'POOL_SETTLER_PRIVATE_KEY (address derived; key never shown)',
    signerRole: 'settler',
  },
  {
    key: 'signer_keeper',
    label: 'Keeper signer',
    description: 'Permissionless calls: requestDraw, cancelRound after a VRF timeout',
    type: 'signer',
    configKey: 'POOL_KEEPER_PRIVATE_KEY (address derived; key never shown)',
    signerRole: 'keeper',
  },
  {
    key: 'signer_hot_wallet',
    label: 'Withdrawal hot wallet',
    description: 'Sends test-USDT withdrawals (testnet, throwaway key)',
    type: 'signer',
    configKey: 'WITHDRAWAL_SIGNER_PRIVATE_KEY (address derived; key never shown)',
    signerRole: 'withdrawal',
  },
];

export const entryDef = (key: ChainAddressKey): AddressEntryDef =>
  ADDRESS_ENTRIES.find((e) => e.key === key)!;

const FN = (
  fn: string,
  who: string,
  approval: string,
  console_: ChainFunctionRow['console'],
  label: string,
): ChainFunctionRow => ({ fn, who, approval, console: console_, consoleLabel: label });

/**
 * Admin-relevant functions of GlobalPoolRounds. `abiName` is the ABI function (checked by the unit test);
 * `setWinner() · editResult()` is the explicit "does not exist" row and must NOT be in the ABI.
 */
export const CONTRACT_FUNCTION_POLICY: readonly (ChainFunctionRow & { abiNames: string[] })[] = [
  {
    ...FN(
      'pause() · unpause()',
      'PAUSER_ROLE (a signer outside this console)',
      'Request a pause of NEW entries in Global Pool › Policy & breaker (four-eyes)',
      'request',
      'Request only',
    ),
    abiNames: ['pause', 'unpause'],
  },
  {
    ...FN(
      'openRound() · commitEntries()',
      'OPERATOR_ROLE (API operator signer)',
      'Automatic · the round lifecycle',
      'automatic',
      'Automatic',
    ),
    abiNames: ['openRound', 'commitEntries'],
  },
  {
    ...FN(
      'requestDraw()',
      'Anyone (keeper), once per round',
      'Automatic · Chainlink VRF v2.5',
      'automatic',
      'Automatic',
    ),
    abiNames: ['requestDraw'],
  },
  {
    ...FN(
      'rawFulfillRandomWords()',
      'The pinned VRF coordinator only',
      'Automatic · Chainlink callback',
      'not_callable',
      'Not callable by admins',
    ),
    abiNames: ['rawFulfillRandomWords'],
  },
  {
    ...FN(
      'recordSettlement()',
      'SETTLER_ROLE, after the winners match computeWinners()',
      'Automatic · only if the database winners equal the contract winners',
      'not_callable',
      'Not callable by admins',
    ),
    abiNames: ['recordSettlement'],
  },
  {
    ...FN(
      'cancelRound()',
      'Operator (operational reasons) · anyone (thresholds missed, VRF timeout)',
      'Automatic · refunds follow through the ledger',
      'not_callable',
      'Not callable by admins',
    ),
    abiNames: ['cancelRound'],
  },
  {
    ...FN(
      'setCoordinator() · setVrfConfig()',
      'Contract owner (multisig / deployer, outside this console)',
      'Outside this console · coordinator is locked by lockCoordinator()',
      'not_in_console',
      'Not in console',
    ),
    abiNames: ['setCoordinator', 'setVrfConfig'],
  },
  {
    ...FN(
      'grantRole() · revokeRole()',
      'DEFAULT_ADMIN_ROLE (contract admin, outside this console)',
      'Outside this console',
      'not_in_console',
      'Not in console',
    ),
    abiNames: ['grantRole', 'revokeRole'],
  },
  {
    ...FN(
      'setWinner() · editResult()',
      'Nobody',
      'Not present in the contract code',
      'does_not_exist',
      'Does not exist',
    ),
    abiNames: [],
  },
  {
    ...FN(
      'upgradeTo() · upgradeToAndCall()',
      'Nobody — the contract is not upgradeable (no proxy)',
      'Not present in the contract code',
      'does_not_exist',
      'Does not exist',
    ),
    abiNames: [],
  },
];

/** Names that must never be in the ABI (the "does not exist" claims). */
export const ABSENT_FUNCTIONS: readonly string[] = [
  'setWinner',
  'editResult',
  'upgradeTo',
  'upgradeToAndCall',
  'withdraw',
  'transfer',
];

export interface AbiSummary {
  functions: number;
  events: number;
  errors: number;
  sha256: string;
  functionNames: ReadonlySet<string>;
}

/** Counts + a stable hash of the ABI shipped in @gp/contracts (what this API build was compiled against). */
export function abiSummary(
  abi: readonly { type: string; name?: string }[] = globalPoolRoundsAbi,
): AbiSummary {
  const count = (t: string) => abi.filter((x) => x.type === t).length;
  const functionNames = new Set(
    abi.filter((x) => x.type === 'function' && x.name).map((x) => x.name as string),
  );
  return {
    functions: count('function'),
    events: count('event'),
    errors: count('error'),
    sha256: createHash('sha256').update(JSON.stringify(abi)).digest('hex'),
    functionNames,
  };
}

/** Public VRF v2.5 facts of Arbitrum Sepolia as documented in the contracts README ("verify before use"). */
export const VRF_NOTE =
  'Chainlink VRF v2.5 (subscription method, LINK payment). Randomness is requested exactly once per round and never re-requested; a request still unfulfilled after the timeout cancels the round and refunds every entry. Values below are read-only: they come from the platform configuration and, when the contract can be read, from the contract itself.';

/**
 * The token label the admin Networks screen shows: this build only knows TEST tokens on testnets, so the row says
 * "Test USDT (Arbitrum Sepolia)" — never the mainnet standard name "USDT (Arbitrum One)" from the player-facing catalogue
 * (fx8, runner#14). Nothing mainnet is configured or announced here.
 */
export function adminTokenLabel(testnetName: string, tokenLabel = 'Test USDT'): string {
  // "Test USDT (SPL)" + "Solana Devnet" → "Test USDT (SPL · Solana Devnet)" (no doubled brackets)
  return tokenLabel.endsWith(')')
    ? `${tokenLabel.slice(0, -1)} · ${testnetName})`
    : `${tokenLabel} (${testnetName})`;
}
