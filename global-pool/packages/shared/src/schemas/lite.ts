/**
 * `@gp/shared/schemas-lite` — the schema modules WITHOUT the multilingual public-text / marketing-copy scanner (fx26, re-verify
 * runner#5 / webSkeptic#10).
 *
 * Why it exists. `@gp/shared/schemas` (index.ts) re-exports every schema module. Two of them carry the admin marketing scanner:
 * `marketing.ts` (+ `marketing-copy.ts`, the normaliser and the multilingual word lists, + `public-text.ts`), and three others
 * import it (`admin-growth.ts` → marketing, `admin-games.ts` and `admin-system.ts` → public-text). The built chunk of those
 * modules is ~127 kB raw / 37 kB gzip. A bundler cannot drop it from a page that imports ONE value from the barrel (the schemas are
 * top-level `z.object(…)` calls, which have side effects), so the scanner used to enter the shared client graph of ~190 routes,
 * including the public `/`, `/sign-in` and `/games`, for a feature only the admin marketing console uses.
 *
 * What it is. The same modules as the barrel, minus those four and the two scanner files. Every name exported here is the SAME
 * binding as the one `@gp/shared/schemas` exports (a test compares them), so a player-side file switches its import path and nothing else.
 *
 * Rules.
 *  - Player code (everything under apps/web/src except the admin marketing / affiliates / games / system pages) imports from
 *    `@gp/shared/schemas-lite`. A value of the excluded modules (MARKETING_*, ANNOUNCEMENT_*, CMS_*, BANNER_*, the admin-growth,
 *    admin-games and admin-system constants and schemas) still comes from `@gp/shared/schemas`; the API imports the full barrel.
 *  - A new schema module goes into `index.ts`. It goes here too unless it (transitively) imports `public-text`, `marketing-copy`
 *    or `marketing` — test/fx26-schemas-lite.test.ts walks the import graph and fails if lite reaches the scanner.
 *  - Type-only imports are erased by the compiler and may use either path; use this one for consistency.
 */
export * from './account';
export * from './address';
export * from './admin-chain';
export * from './admin-changes';
export * from './admin-compliance';
export * from './admin-console';
export * from './admin-ops';
export * from './auth';
export * from './common';
export * from './history';
export * from './pool';
export * from './rg';
export * from './wallet';
