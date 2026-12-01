'use client';

import Link from 'next/link';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { usePublicStatus, type StatusBanner } from '@/lib/api/public-status';
import { DATA_SOURCE } from '@/lib/data/source';

import { isDismissible, pickBanner } from './status-model';
import { BannerAlert } from './status-ui';

/**
 * ERR-06 platform banner for ONE full-width slot under the top bar: the highest-priority notice wins, the others
 * collapse into "N more notices" (status page). Notices come from `GET /public/status`: scheduled maintenance
 * (real window), maintenance in progress, new entries paused (circuit breaker), draw randomness delayed, degraded /
 * down chain. Only announcements ahead of time and info notices can be dismissed (for this page visit); safety
 * notices cannot. A failed or slow status request shows nothing (the connection banner covers an unreachable API).
 */
export function PlatformBanners({ enabled }: { enabled?: boolean }) {
  const live = enabled ?? DATA_SOURCE === 'api';
  const q = usePublicStatus({ refetchMs: 60_000, enabled: live });
  const [dismissed, setDismissed] = React.useState<ReadonlySet<string>>(new Set());
  if (!live || !q.data) return null;
  return (
    <PlatformBannerView
      banners={q.data.banners}
      dismissed={dismissed}
      onDismiss={(id) => setDismissed((s) => new Set(s).add(id))}
    />
  );
}

/** Presentational (tested with fixtures): one banner + the "N more" link. */
export function PlatformBannerView({
  banners,
  dismissed = new Set(),
  onDismiss,
}: {
  banners: readonly StatusBanner[];
  dismissed?: ReadonlySet<string>;
  onDismiss?: (id: string) => void;
}) {
  const { top, more } = pickBanner(banners, dismissed);
  if (!top) return null;
  return (
    <BannerAlert
      banner={top}
      layout="full"
      onDismiss={isDismissible(top) && onDismiss ? () => onDismiss(top.id) : undefined}
      actions={
        <>
          {top.kind === 'maintenance_active' || top.kind === 'maintenance_scheduled' ? (
            <Button size="s" variant="secondary" asChild>
              <Link href="/maintenance">What works</Link>
            </Button>
          ) : null}
          <Button size="s" variant="ghost" asChild>
            <Link href="/status">{more > 0 ? `Status · ${more} more notice${more === 1 ? '' : 's'}` : 'Status page'}</Link>
          </Button>
        </>
      }
    />
  );
}
