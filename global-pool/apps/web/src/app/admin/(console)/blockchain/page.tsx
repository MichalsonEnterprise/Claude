import { redirect } from 'next/navigation';

/** /admin/blockchain → Supported networks (the section landing page). */
export default function BlockchainIndexPage() {
  redirect('/admin/blockchain/networks');
}
