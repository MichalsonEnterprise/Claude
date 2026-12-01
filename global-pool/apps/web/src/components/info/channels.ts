/**
 * The ONLY list of official GLOBAL POOL channels (social accounts, chat groups, support lines). It is empty on purpose:
 * no channel has been published for this DEMO build, and the site never invents one. When an owner publishes a
 * channel, add it here (and nowhere else) — the Official channels page and the footer read this constant.
 */
export interface OfficialChannel {
  id: string;
  /** e.g. "X", "Telegram", "Email". */
  platform: string;
  /** What it is for, one sentence. */
  purpose: string;
  /** Public handle / address as shown to people. */
  handle: string;
  /** https URL (or mailto:) the handle opens. */
  url: string;
  /** When an owner last confirmed it is genuine (ISO date). */
  verifiedOn: string;
}

export const OFFICIAL_CHANNELS: readonly OfficialChannel[] = [];

/** Only well-formed https / mailto channels are ever shown (a malformed config entry is dropped, not rendered). */
export function validChannels(list: readonly OfficialChannel[] = OFFICIAL_CHANNELS): OfficialChannel[] {
  return list.filter((c) => /^(https:\/\/|mailto:)/.test(c.url) && c.handle.trim() !== '' && c.platform.trim() !== '');
}
