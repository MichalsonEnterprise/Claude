import type { ReactNode } from 'react';

/** System pages (ADM-S4…S6); the System tab row is rendered under each page header. */
export default function SystemLayout({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-5">{children}</div>;
}
