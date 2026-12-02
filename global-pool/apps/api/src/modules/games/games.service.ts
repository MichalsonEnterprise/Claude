import { Injectable } from '@nestjs/common';
import { DEMO_CREDITS_CURRENCY, DEMO_CREDITS_LABEL, GAME_BET_FEE, fairGame, publishedEdge } from '@gp/shared/fair';
import type { Game, GameCategory } from '@prisma/client';

import { notFound } from '../../common/errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  GameConfigService,
  type EffectiveGameConfig,
  type GameStatusView,
} from '../admin-games/game-config.service';

type Effective = { config: EffectiveGameConfig; status: GameStatusView };

/** Game catalogue (DB). Games are NON-MONETARY simulations until separately approved (mode = simulation). */
@Injectable()
export class GamesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gameConfig: GameConfigService,
  ) {}

  /**
   * The lobby: a title whose configuration in force says `enabled: false` ("not offered") is hidden here — and ONLY here. Its page,
   * history, seeds and open-round routes keep working (fx12, power#1); a new stake answers 503 GAME_DISABLED.
   */
  async list(category?: GameCategory) {
    const rows = await this.prisma.game.findMany({
      where: { enabled: true, ...(category ? { category } : {}) },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    const [effective, switchedOff] = await Promise.all([
      this.gameConfig.all(rows.map((g) => g.slug)),
      this.gameConfig.gamesSwitchedOff(),
    ]);
    return rows
      .filter((g) => effective.get(g.slug)?.config.settings.enabled !== false)
      .map((g) => this.view(g, effective.get(g.slug), switchedOff));
  }

  async bySlug(slug: string) {
    const game = await this.prisma.game.findUnique({ where: { slug } });
    if (!game || !game.enabled) throw notFound('Game');
    // catalogue-only titles and the pool have no engine rules, hence no configuration or status of their own (the list does the same):
    // asking the configuration service for them used to answer 500 INTERNAL_ERROR (wave-4 verification, fx20)
    if (fairGame(slug) === null) return this.view(game, undefined, await this.gameConfig.gamesSwitchedOff());
    const [config, status, switchedOff] = await Promise.all([
      this.gameConfig.effective(slug),
      this.gameConfig.status(slug),
      this.gameConfig.gamesSwitchedOff(),
    ]);
    return this.view(game, { config, status }, switchedOff);
  }

  view(g: Game, effective?: Effective, switchedOff = false) {
    // a playable engine title publishes its EXACT range where a multiplier is truncated (verify5 games#3): `edgeLabel` carries it, and the
    // additive `edge` object says it field by field. The flat `houseEdgePercent` stays the nominal figure (no shape changes).
    const info = fairGame(g.slug);
    const edge = info && g.mode === 'simulation' ? publishedEdge(info) : null;
    return {
      id: g.id,
      slug: g.slug,
      name: g.name,
      category: g.category,
      mechanic: g.mechanic,
      houseEdgePercent: g.houseEdgePercent?.toFixed(2) ?? null,
      edgeLabel: edge && edge.kind === 'approx' ? edge.label : g.edgeLabel,
      edge,
      icon: g.icon,
      players: g.playersDemo,
      details: g.details,
      mode: g.mode,
      realMoney: false,
      isDemo: g.isDemo,
      play: this.play(g, effective, switchedOff),
    };
  }

  /** Playable engine games: published limits, edge and rules (DEMO credits, no cash value). */
  private play(g: Game, effective?: Effective, switchedOff = false) {
    const info = fairGame(g.slug);
    if (!info || g.mode !== 'simulation') return { playable: false as const };
    // Limits in force: the engine's published ones unless an approved admin version narrowed them (ADM-G2).
    const settings = effective?.config.settings;
    return {
      playable: true as const,
      kind: info.kind,
      mode: info.mode,
      currency: DEMO_CREDITS_CURRENCY,
      creditsLabel: DEMO_CREDITS_LABEL,
      fee: GAME_BET_FEE,
      minBet: settings?.minBet ?? info.minBet,
      maxBet: settings?.maxBet ?? info.maxBet,
      tableMax: settings ? settings.tableMax : (info.tableMax ?? null),
      maxPayout: info.maxPayout ?? null,
      configVersion: effective?.config.version ?? 0,
      // Operational state of the title (paused / maintenance / not offered never touch a bet that was already accepted):
      // the global games switch (S6) first, then "not offered" (`disabled`), then the title's own pause / maintenance.
      availability: switchedOff
        ? {
            state: 'paused' as const,
            until: null,
            message: 'Games are paused by an operator control right now. Rounds in progress can be finished.',
          }
        : effective && !effective.config.settings.enabled
          ? {
              state: 'disabled' as const,
              until: null,
              message: 'This game is not offered right now. Rounds in progress can be finished; your history stays available.',
            }
          : effective
            ? {
                state: effective.status.state,
                until: effective.status.until,
                message: effective.status.publicMessage,
              }
            : { state: 'live' as const, until: null, message: null },
      houseEdgePercent: info.houseEdgePercent,
      rtpPercent: info.rtpPercent,
      // the exact range where a multiplier is truncated (verify5 games#3): show `edge.display` / `edge.detail`, not the nominal pair alone
      edge: publishedEdge(info),
      rulesVersion: info.rulesVersion,
      rules: info.rules,
      provablyFair: true,
      realMoney: false,
    };
  }
}
