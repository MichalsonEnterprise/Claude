'use client';

import dynamic from 'next/dynamic';
import * as React from 'react';

import { Skeleton } from '@/components/ui/skeleton';

import { DsSection } from './ds';
import { DEFERRED_SECTIONS, type DeferredSectionId } from './section-meta';

/**
 * The five heavy specimen groups of /design-system (motion, charts, game components, user and admin components) are
 * mounted LAZILY: their code is a separate chunk that is fetched only when the section is about to be seen. The route's first
 * load fell from 578 kB to the figure in docs/WEB_COMPONENTS.md ("Catalogue weight"); before, every specimen of the page
 * (13.5k DOM nodes, 895 SVGs) was bundled, hydrated and painted up front.
 *
 * What stays the same:
 *  - the heading, anchor id and description of every section are SERVER-rendered (`DsSection` below), so `#charts` and the
 *    contents rail still point at a real element, a crawler / no-JS reader sees the structure, and the catalogue keeps its order;
 *  - a section mounts when it comes within 1,200 px of the viewport (IntersectionObserver), when the URL hash targets it on load,
 *    or when the user follows `#id` later (the contents rail, an in-page link): so an anchor still scrolls to its section and the
 *    specimens are there by the time you see them.
 * `data-deferred="pending|ready"` on the body wrapper lets the browser tests wait for the specimens deterministically.
 */
const BODIES: Record<DeferredSectionId, React.ComponentType> = {
  motion: dynamic(() => import('./motion-section').then((m) => m.MotionBody), { ssr: false, loading: () => <BodySkeleton /> }),
  charts: dynamic(() => import('./charts-section').then((m) => m.ChartsBody), { ssr: false, loading: () => <BodySkeleton /> }),
  'game-components': dynamic(() => import('./game-components-section').then((m) => m.GameComponentsBody), {
    ssr: false,
    loading: () => <BodySkeleton />,
  }),
  'user-components': dynamic(() => import('./user-admin-sections').then((m) => m.UserComponentsBody), {
    ssr: false,
    loading: () => <BodySkeleton />,
  }),
  'admin-components': dynamic(() => import('./user-admin-sections').then((m) => m.AdminComponentsBody), {
    ssr: false,
    loading: () => <BodySkeleton />,
  }),
};

function BodySkeleton() {
  return (
    <div aria-busy="true" role="status" aria-label="Loading specimens" className="flex flex-col gap-4">
      <Skeleton className="h-10 w-1/3 rounded-lg" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

/** How far outside the viewport (px) a section starts loading. */
export const MOUNT_MARGIN_PX = 1200;

export function DeferredSection({ id }: { id: DeferredSectionId }) {
  const meta = DEFERRED_SECTIONS[id];
  const [mounted, setMounted] = React.useState(false);
  const probe = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (mounted) return;
    const open = () => setMounted(true);
    const onHash = () => {
      if (window.location.hash === `#${id}`) open();
    };
    onHash();
    window.addEventListener('hashchange', onHash);
    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver === 'undefined') {
      open();
    } else if (probe.current) {
      io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && open(), {
        rootMargin: `${MOUNT_MARGIN_PX}px 0px`,
      });
      io.observe(probe.current);
    }
    return () => {
      window.removeEventListener('hashchange', onHash);
      io?.disconnect();
    };
  }, [id, mounted]);

  const Body = BODIES[id];
  return (
    <DsSection {...meta}>
      <div ref={probe} data-deferred={mounted ? 'ready' : 'pending'} className={mounted ? undefined : 'min-h-[24rem]'}>
        {mounted ? <Body /> : <BodySkeleton />}
      </div>
    </DsSection>
  );
}
