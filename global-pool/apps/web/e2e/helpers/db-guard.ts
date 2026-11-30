/**
 * Safety guard for the e2e helpers that write to the database through psql (see open-round.ts). Pure (no Playwright /
 * psql imports) so it is unit-tested in test/closeout-pass4-web.test.ts.
 *
 * A helper may only touch a local DEMO / test database: the database name must be a known dev / test one
 * (`globalpool`, `globalpool_test`, or a per-agent scratch copy `globalpool_<key>`), the host must be this machine,
 * and `REAL_MONEY_ENABLED` must not be `true` in the runner's environment.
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
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!KNOWN_DATABASE.test(database))
    throw new Error(
      `e2e database helper refused: "${database}" is not a known dev / test database (globalpool, globalpool_test, globalpool_<key>)`,
    );
  if (!LOCAL_HOSTS.has(url.hostname.toLowerCase()))
    throw new Error(`e2e database helper refused: host "${url.hostname}" is not this machine`);
  return { database };
}
