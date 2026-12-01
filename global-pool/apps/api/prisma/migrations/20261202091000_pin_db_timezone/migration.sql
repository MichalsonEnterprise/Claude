-- Pin the database time zone to UTC (verify2 money#4).
--
-- Every windowed amount (rakeback, cashback, missions, welcome wagering, tournament ranking, VIP sync, referral commission,
-- community leaderboard windows) compares UTC instants with `timestamp without time zone` columns, and several column
-- defaults / raw statements use now() / CURRENT_TIMESTAMP. Those are only correct while the session TimeZone is UTC, so the
-- database itself is pinned: every NEW session of this database starts in UTC, whatever the server default is.
--
-- The API additionally asserts `SHOW timezone` = 'UTC' at boot (infra/prisma/prisma.service.ts) and refuses to start in
-- production when it is not, so a managed Postgres where this statement is not permitted is caught loudly, not silently.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'UTC');
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE WARNING 'could not pin the time zone of database % to UTC (insufficient privilege); set it as the database owner: ALTER DATABASE % SET timezone TO ''UTC''',
      current_database(), current_database();
END $$;
