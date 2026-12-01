import { COMPLIANCE_NAV } from '@/components/admin-b/nav';
import { SectionIndexRedirect } from '@/components/admin-b/section-redirect';

/** /admin/compliance → the first Compliance page the signed-in role can open (not always the KYC queue). */
export default function ComplianceIndex() {
  return <SectionIndexRedirect items={COMPLIANCE_NAV} area="compliance" />;
}
