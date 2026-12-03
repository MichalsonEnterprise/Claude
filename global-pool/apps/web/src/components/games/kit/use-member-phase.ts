'use client';

import { useAuth } from '@/lib/auth';

export type MemberPhase = 'guest' | 'loading' | 'ready';

/**
 * What a member-only section (history, recent results, seeds) shows. Its query is `enabled: member`, and a disabled
 * TanStack query stays `isPending` for ever — so a guest must get the sign-in line straight away, never a skeleton.
 * Members see the skeleton while the session or the first fetch is loading, then the data / empty / error state.
 */
export function memberPhase(
  status: 'loading' | 'guest' | 'member',
  isPending: boolean,
): MemberPhase {
  if (status === 'guest') return 'guest';
  return status === 'loading' || isPending ? 'loading' : 'ready';
}

export function useMemberPhase(q: { isPending: boolean }): MemberPhase {
  return memberPhase(useAuth().status, q.isPending);
}
