import type { Metadata } from 'next';

import { OfficialChannelsPage } from '@/components/info/official-channels';

export const metadata: Metadata = {
  title: 'Official channels (DEMO)',
  description: 'The only list of GLOBAL POOL channels. If a channel is not here, treat it as unofficial.',
};

export default function OfficialChannelsRoute() {
  return <OfficialChannelsPage />;
}
