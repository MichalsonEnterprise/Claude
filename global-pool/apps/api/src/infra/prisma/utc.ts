import { Prisma } from '@prisma/client';

/**
 * Timestamps in this schema are `timestamp WITHOUT time zone` columns that hold UTC wall-clock values (Prisma writes UTC).
 * Prisma binds a JS `Date` as an INSTANT (timestamptz), so `column >= ${date}` and `${date}::timestamp` convert it with the
 * SESSION time zone: correct only while that zone is UTC (verify2 money#4). The API pins every connection to UTC
 * (`connection-url.ts`, `timezone-guard.ts`, migration 20261202091000_pin_db_timezone), and raw SQL should STILL spell the
 * conversion out so a window can never move with a database / driver setting. Use these two in every raw statement:
 *
 *   Prisma.sql`... WHERE settled_at >= ${utcTs(from)} AND settled_at < ${utcTs(to)}`
 *   Prisma.sql`INSERT ... VALUES (..., ${utcNow}, ${utcNow})`
 */
export const utcTs = (date: Date): Prisma.Sql => Prisma.sql`(${date}::timestamptz AT TIME ZONE 'UTC')`;

/** `now()` as the UTC wall-clock `timestamp` the columns store (instead of the session-local `now()::timestamp`). */
export const utcNow: Prisma.Sql = Prisma.sql`(now() AT TIME ZONE 'UTC')`;
