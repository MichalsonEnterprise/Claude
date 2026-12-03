import type { ReactNode } from 'react';

/** Marketing (ADM-M1…M6): every page renders its own header + section tabs (MarketingHeader). */
export default function MarketingLayout({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-5">{children}</div>;
}
