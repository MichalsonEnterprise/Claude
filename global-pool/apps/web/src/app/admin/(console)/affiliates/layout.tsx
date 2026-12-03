import type { ReactNode } from 'react';

/** Affiliate Management (ADM-A1…A5): every page renders its own header + section tabs (AffiliatesHeader). */
export default function AffiliatesLayout({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-5">{children}</div>;
}
