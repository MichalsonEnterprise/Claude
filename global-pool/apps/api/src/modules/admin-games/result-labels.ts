import { money } from '@gp/shared/money';

/** What the History table shows in the Result column: a short result and an optional caption below it. */
export interface ResultLabel {
  text: string;
  caption: string | null;
  /** Colour hint for the page: win / loss / neutral (text carries the meaning too). */
  tone: 'win' | 'loss' | 'neutral' | 'pending';
}

export interface BetFacts {
  slug: string;
  status: string;
  stake: string;
  payout: string;
  params?: Record<string, unknown> | null;
  outcome?: Record<string, unknown> | null;
  state?: Record<string, unknown> | null;
  /** Orbit Rush bet facts. */
  crash?: {
    cashOutMultiplier: string | null;
    cashOutKind: string | null;
    autoCashOut: string | null;
    crashPoint: string | null;
    roundStatus: string;
  };
}

const str = (v: unknown): string | null =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : null;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const x = (v: string | null) => (v === null ? '—' : `${v}×`);

/** Net result in DEMO credits (payout − stake), as an exact decimal string. */
export const netOf = (stake: string, payout: string): string =>
  money(payout).minus(money(stake)).toFixed();

/**
 * Result text per game from the STORED outcome (a pure read of what already happened — nothing here can influence a
 * result). A bet whose stored shape is missing a field falls back to win / loss from the money columns.
 */
export function resultLabel(b: BetFacts): ResultLabel {
  const net = money(netOf(b.stake, b.payout));
  const tone: ResultLabel['tone'] =
    b.status === 'active' ? 'pending' : net.gt(0) ? 'win' : net.lt(0) ? 'loss' : 'neutral';
  const o: Record<string, unknown> = b.outcome ?? {};
  const p: Record<string, unknown> = b.params ?? {};
  const st: Record<string, unknown> = b.state ?? {};

  if (b.slug === 'orbit-rush' && b.crash) {
    const c = b.crash;
    if (b.status === 'active')
      return {
        text: c.roundStatus === 'running' ? 'In the air' : 'Bet placed',
        caption: c.autoCashOut ? `auto ${x(c.autoCashOut)}` : null,
        tone: 'pending',
      };
    if (c.cashOutMultiplier) {
      return {
        text: `Cashed out ${x(c.cashOutMultiplier)}`,
        caption:
          c.cashOutKind === 'auto'
            ? 'auto cash-out'
            : c.cashOutKind === 'cap'
              ? 'at the 1,000.00× cap'
              : null,
        tone,
      };
    }
    return {
      text: `Crashed ${x(c.crashPoint)}`,
      caption: c.autoCashOut ? `auto ${x(c.autoCashOut)} not reached` : null,
      tone,
    };
  }

  if (b.status === 'active') {
    return { text: 'Round in progress', caption: null, tone: 'pending' };
  }

  switch (b.slug) {
    case 'pool-dice': {
      const roll = str(o.roll);
      if (roll !== null)
        return {
          text: `Rolled ${roll}`,
          caption:
            `${str(p.condition ?? o.condition) ?? ''} ${str(p.target ?? o.target) ?? ''}`.trim() ||
            null,
          tone,
        };
      break;
    }
    case 'double-side': {
      const side = str(o.side);
      if (side) return { text: cap(side), caption: `Picked ${str(p.pick ?? o.pick) ?? '—'}`, tone };
      break;
    }
    case 'pool-roulette': {
      const pocket = str(o.pocket);
      if (pocket !== null) {
        const bets = Array.isArray(o.bets) ? (o.bets as { win?: boolean }[]) : [];
        const won = bets.filter((x2) => x2.win).length;
        return {
          text: `${pocket} ${cap(str(o.color) ?? '')}`.trim(),
          caption: bets.length ? `${won} of ${bets.length} bets won` : null,
          tone,
        };
      }
      break;
    }
    case 'skyline': {
      const r = str(o.result);
      if (r)
        return { text: `Result ${x(r)}`, caption: `target ${x(str(p.target ?? o.target))}`, tone };
      break;
    }
    case 'fortune-ring': {
      const seg = typeof o.segment === 'number' ? o.segment + 1 : null;
      if (seg !== null)
        return {
          text: `Segment ${x(str(o.multiplier))}`,
          caption:
            `#${seg} of ${str(o.segments) ?? str(p.segments) ?? '—'} · ${str(o.risk ?? p.risk) ?? ''}`.trim(),
          tone,
        };
      break;
    }
    case 'pool-keno': {
      const hits = Array.isArray(o.hits) ? o.hits.length : null;
      const picks = Array.isArray(o.picks)
        ? o.picks.length
        : Array.isArray(p.picks)
          ? p.picks.length
          : null;
      if (hits !== null && picks !== null)
        return { text: `${hits} of ${picks} hits`, caption: x(str(o.multiplier)), tone };
      break;
    }
    case 'pinfall': {
      if (typeof o.bucket === 'number')
        return {
          text: `Bucket ${o.bucket + 1} · ${x(str(o.multiplier))}`,
          caption: `${str(o.rows ?? p.rows) ?? ''} rows · ${str(o.risk ?? p.risk) ?? ''}`.trim(),
          tone,
        };
      break;
    }
    case 'vault-sweeper': {
      const status = str(st.status);
      const mines = str(p.mines);
      if (status === 'cashed_out')
        return {
          text: `Cashed out ${x(str(st.multiplier))}`,
          caption: `${mines ?? '—'} mines · 5×5`,
          tone,
        };
      if (status === 'lost')
        return {
          text: `Mine on tile ${typeof st.hitMine === 'number' ? st.hitMine + 1 : '—'}`,
          caption: `${mines ?? '—'} mines · 5×5`,
          tone,
        };
      break;
    }
    case 'high-card': {
      const status = str(st.status);
      if (status === 'cashed_out')
        return {
          text: `Cashed out ${x(str(st.multiplier))}`,
          caption: `${str(st.cardsDrawn) ?? '—'} cards`,
          tone,
        };
      if (status === 'lost')
        return { text: 'Wrong call', caption: `${str(st.cardsDrawn) ?? '—'} cards`, tone };
      break;
    }
    case 'twenty-one': {
      const hands = Array.isArray(st.hands) ? (st.hands as { result?: string | null }[]) : [];
      const results = hands.map((h) => h.result).filter((r): r is string => Boolean(r));
      if (results.length) {
        const first = results[0]!;
        const text =
          first === 'blackjack'
            ? 'Blackjack · pays 3:2'
            : first === 'bust'
              ? 'Bust'
              : cap(first === 'lose' ? 'lost' : first === 'win' ? 'won' : first);
        return {
          text:
            results.length > 1
              ? `${results.length} hands · ${net.gt(0) ? 'net win' : net.lt(0) ? 'net loss' : 'push'}`
              : text,
          caption: 'per-hand seed',
          tone,
        };
      }
      break;
    }
  }
  return { text: tone === 'win' ? 'Win' : tone === 'loss' ? 'Loss' : 'Push', caption: null, tone };
}
