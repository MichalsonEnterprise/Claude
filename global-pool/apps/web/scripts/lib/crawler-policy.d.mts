/** Types of crawler-policy.mjs (the crawler itself is plain node; the unit test imports the policy through these). */
export const DEFAULT_ADMINS_FILE: string;
export function adminsFilePath(env?: Record<string, string | undefined>): string;
export function parsePreviewFlag(env?: Record<string, string | undefined>): boolean;
export const PREVIEW_ROUTES: readonly string[];
export const SPECIMEN_ERROR_KINDS: readonly string[];
export function isSpecimenRoute(url: string): boolean;
export interface CrawlerVisitLike {
  url: string;
  status?: number | null;
}
export interface CrawlerNetLike {
  status: number;
  url: string;
}
export interface ByDesign {
  ignoreStatus: boolean;
  ignoreErrorKinds: string[];
  ignoreSkeleton: boolean;
  ignoreNet: (n: CrawlerNetLike) => boolean;
}
export function classifyByDesign(
  visit: CrawlerVisitLike,
  opts: { previewEnabled: boolean; base: string },
): ByDesign;
export function countProblems(input: {
  visits: number;
  apiFailures: { expected?: boolean }[];
  pageErrorKinds: number;
  consoleErrorKinds: number;
  deadLinkTargets: number;
}): number;
