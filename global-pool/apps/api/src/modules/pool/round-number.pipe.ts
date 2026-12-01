import { Injectable, type PipeTransform } from '@nestjs/common';

import { AppError, notFound } from '../../common/errors';

/** The public round number is a Postgres `Int` (`rounds.number`, `crash_rounds.number`): anything above is no round. */
export const MAX_ROUND_NUMBER = 2_147_483_647;

/**
 * Path parameter `:number` of a PUBLIC round route (Global Pool rounds, Orbit Rush rounds). `ParseIntPipe` accepted any
 * integer, so `99999999999999999999` reached Prisma as an `Int` and answered 500 (verify3 runner#2).
 * - not a whole number            → 400 BAD_REQUEST (as before);
 * - a whole number outside 1…2,147,483,647 → 404 NOT_FOUND: no round can have that number, the same answer as any unknown round.
 */
@Injectable()
export class RoundNumberPipe implements PipeTransform<string, number> {
  transform(value: string): number {
    if (typeof value !== 'string' || !/^-?\d{1,30}$/.test(value)) {
      throw new AppError('BAD_REQUEST', 'The round number must be a whole number');
    }
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < 1 || n > MAX_ROUND_NUMBER) {
      throw notFound('Round');
    }
    return n;
  }
}
