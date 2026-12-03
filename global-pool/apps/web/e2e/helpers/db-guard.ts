/**
 * Safety guard for the e2e helpers that write to the database through psql (see open-round.ts). Pure (no Playwright /
 * psql imports) so it is unit-tested in test/closeout-pass4-web.test.ts.
 *
 * A helper may only touch a local DEMO / test database: the database name must be a known dev / test one
 * (`globalpool`, `globalpool_test`, or a per-agent scratch copy `globalpool_<key>`), the host must be this machine, the URL carries no
 * query string except Prisma's `schema=public` (libpq lets ?host= / ?dbname= override the parts checked here), and `REAL_MONEY_ENABLED`
 * must not be `true` in the runner's environment.
 */
const KNOWN_DATABASE = /^globalpool(?:_(?!.*prod)[a-z0-9]{2,24})?$/;
const LOCAL_HOSTS = new Set(['', 'localhost', '127.0.0.1', '::1', '[::1]']);

export function assertDemoDatabase(
  databaseUrl: string,
  env: Record<string, string | undefined> = process.env,
): { database: string } {
  if ((env.REAL_MONEY_ENABLED ?? '').trim().toLowerCase() === 'true')
    throw new Error('e2e database helper refused: REAL_MONEY_ENABLED=true (DEMO / testnet only)');
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error('e2e database helper refused: E2E_DATABASE_URL is not a postgresql:// URL');
  }
  if (!/^postgres(?:ql)?:$/.test(url.protocol))
    throw new Error('e2e database helper refused: E2E_DATABASE_URL is not a postgresql:// URL');
  // libpq honours ?host= / ?hostaddr= / ?port= / ?dbname= / ?service= OVER the authority and the path of the URL, so a URL that passes the
  // host and database-name checks below could still land psql on another machine or database (fx26, re-verify webSkeptic#9). The
  // only query a URL may carry is Prisma's own `schema=public` (copied from the API's DATABASE_URL; psql itself refuses it).
  for (const [key, value] of url.searchParams) {
    if (key.toLowerCase() === 'schema' && value.toLowerCase() === 'public') continue;
    throw new Error(
      `e2e database helper refused: E2E_DATABASE_URL carries the query parameter "${key}" — libpq lets it override the host or database this guard checks (only schema=public is accepted)`,
    );
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!KNOWN_DATABASE.test(database))
    throw new Error(
      `e2e database helper refused: "${database}" is not a known dev / test database (globalpool, globalpool_test, globalpool_<key>)`,
    );
  if (!LOCAL_HOSTS.has(url.hostname.toLowerCase()))
    throw new Error(`e2e database helper refused: host "${url.hostname}" is not this machine`);
  return { database };
}

/** Databases that belong to everybody (the shared dev database) or to the orchestrator (the merged-tree API suite): a spec that flips platform-wide state never runs there. */
const SHARED_DATABASES = new Set(['globalpool', 'globalpool_test']);

/**
 * A helper that WRITES (an UPDATE, a fixture, a round, a platform switch) never falls back to a default database: the
 * caller names its own with `E2E_DATABASE_URL` (fx22, ds#11). Without it the shared dev database used to be the default, so
 * a run pointed at somebody else's API could write into the wrong database without anybody deciding it.
 */
export function requireExplicitDatabase(
  databaseUrl: string | undefined,
  env: Record<string, string | undefined> = process.env,
): { database: string } {
  if (!databaseUrl || !databaseUrl.trim())
    throw new Error(
      'e2e helper refused: this step WRITES to the database, so E2E_DATABASE_URL must be set explicitly to the database of the API under test (postgresql://postgres@127.0.0.1:5432/globalpool_<key>) — there is no default for writes',
    );
  return assertDemoDatabase(databaseUrl, env);
}

/**
 * For a spec that changes PLATFORM-WIDE state (the pool circuit breaker, a global switch): the database must be the caller's
 * own scratch copy `globalpool_<key>` — never the shared dev database `globalpool` and never `globalpool_test`.
 */
export function requireScratchDatabase(
  databaseUrl: string | undefined,
  env: Record<string, string | undefined> = process.env,
): { database: string } {
  const { database } = requireExplicitDatabase(databaseUrl, env);
  if (SHARED_DATABASES.has(database) || database.endsWith('_test'))
    throw new Error(
      `e2e helper refused: "${database}" is a shared database; this spec flips platform-wide state and must run against your OWN scratch database (createdb globalpool_<key>)`,
    );
  if (!/^globalpool_[a-z0-9]{2,24}$/.test(database))
    throw new Error(`e2e helper refused: "${database}" is not a per-agent scratch database (globalpool_<key>)`);
  return { database };
}

