import { tileArtFor } from '@/components/games/lobby/tile-art';

/** Pool Keno tile art (ball grid) for the sub-page header — Pool Keno has no GameArt key, so the lobby's tile art is reused. */
export function KenoArt() {
  const a = tileArtFor('pool-keno');
  return 'art' in a ? <span className="block size-12 tablet:size-14">{a.art}</span> : null;
}
