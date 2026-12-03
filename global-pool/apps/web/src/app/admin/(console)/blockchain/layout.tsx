import type { ReactNode } from 'react';

/** Blockchain management pages (ADM-B1…B8); the section sub-navigation is rendered under each page header. */
export default function BlockchainLayout({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-5">{children}</div>;
}
