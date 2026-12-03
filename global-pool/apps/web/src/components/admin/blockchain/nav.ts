import type { SubNavItem } from '@/components/admin-b/primitives';

/** Blockchain management (ADM-B1…B8): sub-navigation under every page header. */
export const BLOCKCHAIN_NAV: SubNavItem[] = [
  { href: '/admin/blockchain/networks', label: 'Networks' },
  { href: '/admin/blockchain/contracts', label: 'Contracts' },
  { href: '/admin/blockchain/addresses', label: 'Addresses' },
  { href: '/admin/blockchain/transactions', label: 'Transactions' },
  { href: '/admin/blockchain/events', label: 'Events' },
  { href: '/admin/blockchain/health', label: 'Network health' },
  { href: '/admin/blockchain/failed', label: 'Failed' },
  { href: '/admin/blockchain/gas', label: 'Gas' },
];
