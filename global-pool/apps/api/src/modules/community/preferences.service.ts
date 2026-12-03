import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  publicName,
  type CommunityPreferencesInput,
  type CommunityPreferencesView,
  type NameStyle,
} from '@gp/shared/community';

import type { AuthUser, RequestMeta } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { resolvePlayers, type PlayerRef } from './community-common';

/**
 * The opt-in to the public boards. Default OFF, explicit, audited, changeable any time (also while self-excluded or
 * cooling off — hiding yourself is never blocked). Every board read goes through `fingerprint()` and `playersOf()`,
 * so a change is visible on the very next request, on every replica.
 */
@Injectable()
export class PreferencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Changes whenever any preference row changes (count of opted-in rows + the newest update time). It is part of every
   * cache key, so a switch-off is never served from a cache entry computed before it.
   */
  async fingerprint(): Promise<string> {
    const [row] = await this.prisma.$queryRaw<{ n: number; last: Date | null }[]>(Prisma.sql`
      SELECT count(*) FILTER (WHERE show_on_public_boards)::int AS n, max(updated_at) AS last
      FROM community_preferences`);
    return `${row?.n ?? 0}:${row?.last?.getTime() ?? 0}`;
  }

  /** The board names of a list of player references (see `resolvePlayers`). */
  async playersOf(refs: readonly PlayerRef[]) {
    const ids = [...new Set(refs.map((r) => r.userId).filter((x): x is string => !!x))];
    const handles = [
      ...new Set(
        refs.filter((r) => !r.userId && r.isDemo && r.snapshotHandle).map((r) => r.snapshotHandle!),
      ),
    ];
    if (ids.length === 0 && handles.length === 0) return resolvePlayers(refs, []);
    const users = await this.prisma.user.findMany({
      where: {
        OR: [
          ...(ids.length ? [{ id: { in: ids } }] : []),
          ...(handles.length ? [{ isDemo: true, handle: { in: handles } }] : []),
        ],
      },
      select: {
        id: true,
        handle: true,
        status: true,
        isDemo: true,
        communityPreference: { select: { showOnPublicBoards: true, nameStyle: true } },
      },
    });
    return resolvePlayers(refs, users);
  }

  private view(
    handle: string | null,
    row: { showOnPublicBoards: boolean; nameStyle: string; updatedAt: Date } | null,
  ): CommunityPreferencesView {
    const nameStyle: NameStyle = row?.nameStyle === 'handle' ? 'handle' : 'masked';
    return {
      showOnPublicBoards: row?.showOnPublicBoards ?? false,
      nameStyle,
      previewName: handle ? publicName(handle, nameStyle) : null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  }

  async get(user: AuthUser): Promise<CommunityPreferencesView> {
    const row = await this.prisma.communityPreference.findUnique({ where: { userId: user.id } });
    return this.view(user.handle, row);
  }

  async set(
    user: AuthUser,
    input: CommunityPreferencesInput,
    meta: RequestMeta,
  ): Promise<CommunityPreferencesView> {
    const saved = await this.prisma.tx(async (tx) => {
      const before = await tx.communityPreference.findUnique({ where: { userId: user.id } });
      const wasOn = before?.showOnPublicBoards ?? false;
      // An explicit style always wins. Without one, staying ON keeps the stored style and switching OFF keeps it too (so the
      // card still shows the last choice) — but switching OFF -> ON starts MASKED again (verify3 privacy#1): a player who chose
      // "My handle" long ago, switched off and later ticks the switch (the promotions page names no style at all) must not be
      // named by their raw @handle on the strength of a choice they made before they were hidden.
      const stored: NameStyle = before?.nameStyle === 'handle' ? 'handle' : 'masked';
      const nameStyle: NameStyle =
        input.nameStyle ?? (input.showOnPublicBoards && !wasOn ? 'masked' : stored);
      const row = await tx.communityPreference.upsert({
        where: { userId: user.id },
        create: { userId: user.id, showOnPublicBoards: input.showOnPublicBoards, nameStyle },
        update: { showOnPublicBoards: input.showOnPublicBoards, nameStyle },
      });
      if (
        wasOn !== row.showOnPublicBoards ||
        (before?.nameStyle ?? 'masked') !== row.nameStyle
      ) {
        await this.audit.record(
          {
            actorType: 'user',
            actorId: user.id,
            action: 'user.community.boards_display_changed',
            targetType: 'community_preference',
            targetId: user.id,
            metadata: {
              showOnPublicBoards: row.showOnPublicBoards,
              nameStyle: row.nameStyle,
              previous: {
                showOnPublicBoards: before?.showOnPublicBoards ?? false,
                nameStyle: before?.nameStyle ?? 'masked',
              },
            },
            ip: meta.ip,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
          },
          tx,
        );
      }
      return row;
    });
    return this.view(user.handle, saved);
  }
}
