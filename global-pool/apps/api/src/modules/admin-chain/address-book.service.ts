import { Injectable } from '@nestjs/common';
import { getAddress } from 'viem';

import { AppConfig } from '../../config/app-config';
import { BlockchainService } from '../blockchain/blockchain.service';
import { ChainSignerService } from '../blockchain/chain-signer.service';
import { ADDRESS_ENTRIES, entryDef, type AddressEntryDef } from './chain-catalog';
import type { ChainAddressKey } from '@gp/shared/schemas';

/**
 * The CONFIGURED public addresses of the platform (env + addresses derived from the signer slots). Read-only: this
 * service never holds, prints or accepts a private key — a signer address is derived from the key the deployment
 * injected, and only the address leaves this class.
 */
@Injectable()
export class AddressBookService {
  constructor(
    private readonly config: AppConfig,
    private readonly blockchain: BlockchainService,
    private readonly signer: ChainSignerService,
  ) {}

  definitions(): readonly AddressEntryDef[] {
    return ADDRESS_ENTRIES;
  }

  /** The configured address in EIP-55 form (env values may be lower case), or null when not configured. */
  current(key: ChainAddressKey): string | null {
    const def = entryDef(key);
    const raw =
      key === 'pool_contract'
        ? this.blockchain.poolContract()
        : key === 'test_usdt'
          ? this.blockchain.tokenAddress('arbitrum')
          : key === 'vrf_coordinator'
            ? (this.config.env.VRF_COORDINATOR ?? null)
            : def.signerRole
              ? this.signer.address(def.signerRole)
              : null;
    return raw ? getAddress(raw) : null;
  }

  /** True when a signer slot has no key of its own and reuses the operator key (settler / keeper fallback). */
  sharesOperatorKey(key: ChainAddressKey): boolean {
    if (key === 'signer_settler') return !this.config.env.POOL_SETTLER_PRIVATE_KEY;
    if (key === 'signer_keeper') return !this.config.env.POOL_KEEPER_PRIVATE_KEY;
    return false;
  }

  all(): { def: AddressEntryDef; address: string | null }[] {
    return ADDRESS_ENTRIES.map((def) => ({ def, address: this.current(def.key) }));
  }

  /** Every configured address except `key`'s own (used to refuse a proposal that collides with another entry). */
  othersOf(key: ChainAddressKey): string[] {
    return this.all()
      .filter((e) => e.def.key !== key && e.address)
      .map((e) => e.address as string);
  }
}
