'use client';

import * as React from 'react';

import { AdminPageHeader } from '@/components/admin-a/primitives';
import { SubNav } from '@/components/admin-b/primitives';
import { useAdminMe } from '@/lib/api/admin-b';

import { visibleSystemNav } from './nav';

/** Page header in the admin shell style + the System tab row (only the tabs this role can open). */
export function SystemHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const me = useAdminMe();
  const permissions = me.data?.permissions ?? [];
  const items = visibleSystemNav((any) => any.some((p) => permissions.includes(p)));
  return (
    <>
      <AdminPageHeader
        crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'System', href: '/admin/audit' }, { label: title }]}
        title={title}
        description={description}
        actions={actions}
      />
      <SubNav items={items.length ? items : visibleSystemNav(() => true)} label="System sections" />
    </>
  );
}
