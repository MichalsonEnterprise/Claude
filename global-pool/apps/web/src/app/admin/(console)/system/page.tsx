import { SectionIndexRedirect } from '@/components/admin-b/section-redirect';
import { SYSTEM_NAV } from '@/components/admin/system/nav';

const CONFIG = '/admin/system/config';
/** The System index keeps opening on System configuration; roles that cannot open it fall through to the first tab they can. */
const LANDING = [
  ...SYSTEM_NAV.filter((i) => i.href === CONFIG),
  ...SYSTEM_NAV.filter((i) => i.href !== CONFIG),
];

/** /admin/system → the first System page the signed-in role can open. */
export default function SystemIndex() {
  return <SectionIndexRedirect items={LANDING} area="system" />;
}
