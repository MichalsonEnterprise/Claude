import { Injectable } from '@nestjs/common';
import { Prisma, type ContactMessage } from '@prisma/client';
import { createHmac } from 'node:crypto';

import { AppError } from '../../common/errors';
import { AppConfig } from '../../config/app-config';
import { PrismaService } from '../../infra/prisma/prisma.service';
import type { ContactMessageInput } from './contact.dto';

/** At most this many stored messages per email address / per client (hashed IP) in a rolling hour. */
export const CONTACT_PER_EMAIL_PER_HOUR = 3;
export const CONTACT_PER_CLIENT_PER_HOUR = 10;
const HOUR_MS = 3_600_000;

export const CONTACT_DEMO_NOTICE =
  'DEMO build: your message is stored for this demo only. Nobody reads this inbox and no reply will be sent — ' +
  'for real support questions in a live service you would get an answer by email.';

export interface ContactReceipt {
  reference: string;
  topic: ContactMessage['topic'];
  status: ContactMessage['status'];
  receivedAt: string;
  replayed: boolean;
  isDemo: boolean;
  notice: string;
}

export const contactReference = (number: number) => `CT-${number}`;

const sameIntent = (row: ContactMessage, input: ContactMessageInput): boolean =>
  row.email === input.email && row.topic === input.topic && row.message === input.message;

/**
 * Public contact form store (PUB-15). Rate-limited twice: the HTTP throttler (per IP, per minute) and a database
 * window per email address and per hashed client address (an hour). Idempotent per `idempotencyKey`.
 * The raw IP is never stored — only an HMAC used to rate-limit abuse.
 */
@Injectable()
export class ContactService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  private clientHash(ip: string | null): string | null {
    if (!ip) return null;
    return createHmac('sha256', this.config.env.ADMIN_JWT_ACCESS_SECRET)
      .update(`contact-client:${ip}`)
      .digest('hex');
  }

  private receipt(row: ContactMessage, replayed: boolean): ContactReceipt {
    return {
      reference: contactReference(row.number),
      topic: row.topic,
      status: row.status,
      receivedAt: row.createdAt.toISOString(),
      replayed,
      isDemo: row.isDemo,
      notice: CONTACT_DEMO_NOTICE,
    };
  }

  async submit(
    input: ContactMessageInput,
    ip: string | null,
    now: Date = new Date(),
  ): Promise<ContactReceipt> {
    const existing = await this.prisma.contactMessage.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (existing) {
      if (!sameIntent(existing, input)) {
        throw new AppError(
          'IDEMPOTENCY_CONFLICT',
          'This request key was already used for a different message',
        );
      }
      return this.receipt(existing, true);
    }

    const clientHash = this.clientHash(ip);
    const since = new Date(now.getTime() - HOUR_MS);
    const [byEmail, byClient] = await Promise.all([
      this.prisma.contactMessage.findMany({
        where: { email: input.email, createdAt: { gte: since } },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
      clientHash
        ? this.prisma.contactMessage.findMany({
            where: { ipHash: clientHash, createdAt: { gte: since } },
            orderBy: { createdAt: 'asc' },
            select: { createdAt: true },
          })
        : Promise.resolve([]),
    ]);
    const blocked = [
      byEmail.length >= CONTACT_PER_EMAIL_PER_HOUR
        ? byEmail[byEmail.length - CONTACT_PER_EMAIL_PER_HOUR]!.createdAt
        : null,
      byClient.length >= CONTACT_PER_CLIENT_PER_HOUR
        ? byClient[byClient.length - CONTACT_PER_CLIENT_PER_HOUR]!.createdAt
        : null,
    ].filter((d): d is Date => d !== null);
    if (blocked.length > 0) {
      // the limit lifts when the oldest counted message leaves the rolling hour
      const lifts = Math.max(...blocked.map((d) => d.getTime() + HOUR_MS));
      throw new AppError(
        'RATE_LIMITED',
        'You have sent several messages in the last hour. Please wait before sending another.',
        { retryAfterSeconds: Math.max(1, Math.ceil((lifts - now.getTime()) / 1000)) },
      );
    }

    try {
      const row = await this.prisma.contactMessage.create({
        data: {
          topic: input.topic,
          name: input.name ?? null,
          email: input.email,
          accountRef: input.accountRef ?? null,
          reference: input.reference ?? null,
          message: input.message,
          idempotencyKey: input.idempotencyKey,
          ipHash: clientHash,
          isDemo: this.config.env.DEMO_MODE,
        },
      });
      return this.receipt(row, false);
    } catch (err) {
      // a concurrent duplicate of the same key: return what the winner stored
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const winner = await this.prisma.contactMessage.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (winner && sameIntent(winner, input)) return this.receipt(winner, true);
      }
      throw err;
    }
  }
}
