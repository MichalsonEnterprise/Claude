import { describe, expect, it } from 'vitest';

import { HIDDEN_ORBIT, HIDDEN_POOL, orbitIdentity, poolIdentity } from './public-identity';
import { playerNameOf } from './community-common';

const user = (over: Partial<Parameters<typeof playerNameOf>[0] & object> = {}) => ({
  id: 'u1',
  handle: 'nova.k',
  status: 'active' as const,
  isDemo: false,
  communityPreference: { showOnPublicBoards: true, nameStyle: 'masked' },
  ...over,
});

describe('public identity contract (Global Pool + Orbit Rush surfaces)', () => {
  it('a player who did not opt in is hidden: no name, never the handle, never a fallback', () => {
    for (const p of [
      playerNameOf(null),
      playerNameOf(user({ communityPreference: null })),
      playerNameOf(user({ communityPreference: { showOnPublicBoards: false, nameStyle: 'handle' } })),
      playerNameOf(user({ status: 'suspended' })),
      playerNameOf(user({ status: 'closed' })),
      playerNameOf(user({ handle: null })),
    ]) {
      expect(poolIdentity(p)).toEqual({ handle: null, hidden: true });
      expect(orbitIdentity(p)).toEqual({ player: 'Hidden player', hidden: true });
    }
    expect(poolIdentity(undefined)).toBe(HIDDEN_POOL);
    expect(orbitIdentity(undefined)).toBe(HIDDEN_ORBIT);
  });

  it('an opted-in player is named by their style exactly as the Winners Hall names them', () => {
    const masked = playerNameOf(user());
    expect(masked).toEqual({ name: 'n****k', hidden: false });
    expect(poolIdentity(masked)).toEqual({ handle: 'n****k', hidden: false });
    expect(orbitIdentity(masked)).toEqual({ player: 'n****k', hidden: false });
    const chosen = playerNameOf(user({ communityPreference: { showOnPublicBoards: true, nameStyle: 'handle' } }));
    expect(chosen.name).toBe('@nova.k');
    expect(poolIdentity(chosen)).toEqual({ handle: 'nova.k', hidden: false }); // Global Pool: bare handle
    expect(orbitIdentity(chosen)).toEqual({ player: '@nova.k', hidden: false }); // Orbit Rush: "@handle"
  });
});
