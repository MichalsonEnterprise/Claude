'use client';

/**
 * Section index (`/admin/compliance`, `/admin/system`): lands on the FIRST child page this role can open instead of a fixed
 * one (a role with only `rg.read` or `aml.read` used to be sent to the KYC queue — a 403; truth#23). A role that can open
 * none of them goes to the honest "no permission" page; a failed permission lookup shows the standard error with retry.
 */
import { useRouter } from 'next/navigation';
import * as React from 'react';

import { useAdminMe } from '@/lib/api/admin-b';

import { firstPermittedHref, type PermissionedNavItem } from './nav';
import { PageSkeleton, QueryError } from './primitives';

export function SectionIndexRedirect({
  items,
  area,
}: {
  items: readonly PermissionedNavItem[];
  /** Sidebar group key, for the no-permission page. */
  area: string;
}) {
  const router = useRouter();
  const me = useAdminMe();
  const target = me.data ? firstPermittedHref(items, me.data.permissions) : undefined;
  React.useEffect(() => {
    if (!me.data) return;
    router.replace(target ?? `/admin/no-access?area=${encodeURIComponent(area)}`);
  }, [me.data, target, area, router]);
  if (me.isError) return <QueryError error={me.error} onRetry={() => void me.refetch()} />;
  return <PageSkeleton tiles={2} rows={4} />;
}
