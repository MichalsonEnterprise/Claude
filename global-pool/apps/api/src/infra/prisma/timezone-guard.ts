/**
 * Boot assertion for verify2 money#4: every windowed amount (rakeback, cashback, missions, welcome wagering, tournament
 * ranking, VIP sync, referral commission, community windows) is computed against `timestamp without time zone` columns
 * that hold UTC wall-clock values. The API refuses to start when the session it runs in is not UTC.
 */
export interface TimezoneProbe {
  /** `SHOW timezone` */
  name: string;
  /** a fixed July 2026 instant and a fixed January 2026 instant converted with the session zone: both must have offset 0. */
  summerOffsetMinutes: number;
  winterOffsetMinutes: number;
}

/** Null when the session is UTC (any spelling: UTC, Etc/UTC, Zulu, ... the offsets decide, not the name). */
export function timezoneProblem(probe: TimezoneProbe): string | null {
  if (probe.summerOffsetMinutes === 0 && probe.winterOffsetMinutes === 0) return null;
  return (
    `The database session time zone is "${probe.name}", not UTC. Windowed amounts (rakeback, cashback, missions, ` +
    `welcome wagering, tournament ranking, VIP points, referral commission, leaderboards) would silently be wrong. ` +
    `Fix: run the migrations (20261202091000_pin_db_timezone) or ALTER DATABASE <db> SET timezone TO 'UTC'; remove any ` +
    `ALTER ROLE ... SET timezone and any TimeZone option in DATABASE_URL (docs/DEPLOY.md).`
  );
}

interface RawQuery {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
}

export async function probeTimezone(db: RawQuery): Promise<TimezoneProbe> {
  const [row] = await db.$queryRawUnsafe<
    { name: string; summer: number; winter: number }[]
  >(`SELECT current_setting('TimeZone') AS name,
       (extract(epoch FROM ('2026-07-01 00:00:00+00'::timestamptz)::timestamp - '2026-07-01 00:00:00'::timestamp) / 60)::int AS summer,
       (extract(epoch FROM ('2026-01-01 00:00:00+00'::timestamptz)::timestamp - '2026-01-01 00:00:00'::timestamp) / 60)::int AS winter`);
  if (!row) throw new Error('Could not read the database time zone');
  return { name: row.name, summerOffsetMinutes: row.summer, winterOffsetMinutes: row.winter };
}

/** Throws (the API does not boot) with a message that names the fix. */
export async function assertUtcTimezone(db: RawQuery): Promise<TimezoneProbe> {
  const probe = await probeTimezone(db);
  const problem = timezoneProblem(probe);
  if (problem) throw new Error(problem);
  return probe;
}
