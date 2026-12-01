import { Injectable } from '@nestjs/common';
import { Subject } from 'rxjs';

export interface PoolUpdateEvent {
  type: 'pool.update';
  roundId: string;
  roundNumber: number;
  status: string;
  entries: number;
  participants: number;
  poolBalance: string;
  platformFees: string;
  closesAt: string;
  /**
   * Broadcast to EVERY connected client, so it carries no per-viewer data: the buyer is named only when they opted in to
   * the public boards (`handle: null, hidden: true` otherwise) — see community/public-identity.ts.
   */
  lastPurchase?: {
    handle: string | null;
    hidden: boolean;
    entries: number;
    amount: string;
    at: string;
  };
  isDemo: boolean;
}

export interface RoundStatusEvent {
  type: 'round.status';
  roundId: string;
  roundNumber: number;
  status: string;
  at: string;
}

export type PoolEvent = PoolUpdateEvent | RoundStatusEvent;

/** In-process event bus for the live pool UI (the WebSocket gateway subscribes). */
@Injectable()
export class PoolEventsService {
  readonly events$ = new Subject<PoolEvent>();

  emit(event: PoolEvent): void {
    this.events$.next(event);
  }
}
