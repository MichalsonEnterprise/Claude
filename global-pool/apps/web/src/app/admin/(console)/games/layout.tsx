import type { ReactNode } from 'react';

/** Game Management (ADM-G1…G7): every page renders its own header + section tabs (GamesHeader). */
export default function GamesLayout({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-5">{children}</div>;
}
