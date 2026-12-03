import { Injectable, type ArgumentMetadata, type PipeTransform } from '@nestjs/common';
import { ZodError, type core } from 'zod';

const MAX_DEPTH = 8;

/** The path of the first string (or object key) that contains a NUL character, or null. Bounded depth; never throws. */
export function findNul(value: unknown, path: (string | number)[] = [], depth = 0): (string | number)[] | null {
  if (typeof value === 'string') return value.includes('\u0000') ? path : null;
  if (depth >= MAX_DEPTH || value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findNul(value[i], [...path, i], depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k.includes('\u0000')) return [...path, k];
    const hit = findNul(v, [...path, k], depth + 1);
    if (hit) return hit;
  }
  return null;
}

/**
 * Global pipe, registered BEFORE the zod validation pipe (fx12, verify wave 3 pass 2, security#6): a NUL character (U+0000) in
 * any string of a body, query or path parameter reaches PostgreSQL, which cannot store it and answers an error — the API used to
 * turn that into `500 INTERNAL_ERROR` (`?q=%00` on eight admin lists). It is never meaningful text, so every string field of
 * every route refuses it with the ordinary `400 VALIDATION_FAILED` envelope and an issue that names the field.
 */
@Injectable()
export class RejectNulPipe implements PipeTransform {
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    if (metadata.type !== 'body' && metadata.type !== 'query' && metadata.type !== 'param') return value;
    const hit = findNul(value, metadata.data ? [metadata.data] : []);
    if (hit) {
      const issue: core.$ZodIssue = {
        code: 'custom',
        path: hit,
        message: 'Text cannot contain a NUL (U+0000) character',
        input: undefined,
      };
      throw new ZodError([issue]);
    }
    return value;
  }
}
