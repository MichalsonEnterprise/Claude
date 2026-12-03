import { redirect } from 'next/navigation';

/** The Marketing group opens on its first section. */
export default function Page() {
  redirect('/admin/marketing/banners');
}
