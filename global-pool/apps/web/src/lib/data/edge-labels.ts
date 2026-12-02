/**
 * Edge labels of the four titles whose exact return is a RANGE (games#3, wave-4 verification).
 *
 * The catalogue still serves a flat "1.00% house edge" for them while the multiplier is truncated to 2 decimals (Vault Sweeper: RTP
 * 98.28–99.00%, High Card: one call returns 98.46–99.00%) or the table decides the figure (Pool Keno 98.65–99.00%, Pinfall
 * 98.98–99.02%) — and their game pages already print the range. A tile must not print a different number than the page behind it, so a
 * label that is still the flat default is replaced by the range the page shows. A label the API has already corrected is left alone
 (the API owner ships the exact wording — `publishedEdge().label` in @gp/shared/fair, same format — and this map then never matches). Pure and server-safe (used by the data layer and the kit).
 */
export const FLAT_EDGE_LABEL = '1.00% house edge';

export const RANGE_EDGE_LABELS: Readonly<Record<string, string>> = {
  'vault-sweeper': '1.00–1.72% house edge',
  'high-card': '1.00–1.54% house edge',
  'pool-keno': '1.00–1.35% house edge',
  pinfall: '0.98–1.02% house edge',
};

export function publishedEdgeLabel(slug: string, apiLabel: string): string {
  return apiLabel === FLAT_EDGE_LABEL ? (RANGE_EDGE_LABELS[slug] ?? apiLabel) : apiLabel;
}
