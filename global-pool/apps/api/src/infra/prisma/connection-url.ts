/**
 * The database URL the API connects with: every connection starts in UTC (a `-c TimeZone=UTC` startup option), whatever
 * the server, database or role default is (verify2 money#4: windowed amounts compare UTC instants with `timestamp without
 * time zone` columns). The startup option outranks `ALTER DATABASE / ROLE ... SET timezone`, so a mis-set database cannot
 * move a window. Other query parameters (schema, pool size, ...) are kept; a `timezone` option someone put in the URL is
 * replaced. Behind PgBouncer in transaction mode add `ignore_startup_parameters = options` (docs/DEPLOY.md).
 */
export function withUtcSession(url: string | undefined): string | undefined {
  if (!url) return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url; // not a URL Prisma would accept either: let it report the real problem
  }
  const kept = (parsed.searchParams.get('options') ?? '')
    .replace(/(^|\s)-c\s*timezone\s*=\s*\S+/gi, ' ')
    .trim();
  parsed.searchParams.set('options', `${kept ? `${kept} ` : ''}-c TimeZone=UTC`);
  return parsed.toString();
}
