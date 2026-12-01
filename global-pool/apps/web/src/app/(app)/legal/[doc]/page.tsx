import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { InfoPage } from '@/components/legal/info-page';
import {
  LEGAL_DOC_KEYS,
  LEGAL_NAV,
  LEGAL_UPDATED,
  isLegalDocKey,
  legalDoc,
  type LegalDocKey,
} from '@/components/legal/legal-docs';
import { RestrictedCountriesPanel } from '@/components/legal/restricted-countries';
import { ApiOnly } from '@/components/states/api-only';

type Params = Promise<{ doc: string }>;

export const dynamicParams = false;

export function generateStaticParams() {
  return LEGAL_DOC_KEYS.map((doc) => ({ doc }));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { doc } = await params;
  if (!isLegalDocKey(doc)) return {};
  const d = legalDoc(doc);
  return { title: `${d.title} (DEMO)`, description: d.description };
}

/** `aml` is an alias of `aml-kyc` — the nav marks the same document. */
const CANON: Partial<Record<LegalDocKey, LegalDocKey>> = { aml: 'aml-kyc' };

/**
 * /legal/terms · privacy · aml-kyc · restricted-countries · licence · fees · cookies — the documents the consent
 * checkboxes, KYC flow, footer and licence card link to (DEMO summaries of this testnet build). Restricted countries
 * (PUB-20) lists the countries from the server's own rules (`GET /public/restricted-countries`).
 */
export default async function LegalPage({ params }: { params: Params }) {
  const { doc } = await params;
  if (!isLegalDocKey(doc)) notFound();
  const d = legalDoc(doc);
  const active = CANON[doc] ?? doc;
  return (
    <InfoPage
      crumb={{ label: 'Legal', href: '/legal/terms' }}
      title={d.title}
      intro={d.intro}
      sections={d.sections}
      related={d.related}
      updated={LEGAL_UPDATED}
      contents
      documents={LEGAL_NAV.map((n) => ({
        label: n.label,
        href: `/legal/${n.key}`,
        current: n.key === active,
      }))}
    >
      {doc === 'restricted-countries' && (
        <ApiOnly variant="panel" what="the live restricted-countries list">
          <RestrictedCountriesPanel />
        </ApiOnly>
      )}
    </InfoPage>
  );
}
