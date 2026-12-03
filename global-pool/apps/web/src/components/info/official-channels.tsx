import { ExternalLink, ShieldAlert, ShieldCheck } from 'lucide-react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';

import { validChannels, type OfficialChannel } from './channels';
import { BulletList, FactCard, PageSection, PublicPage } from './page-chrome';

/** PUB — Official channels: the configured list, or an honest "none published yet" (never an invented account). */
export function OfficialChannelsPage({ channels = validChannels() }: { channels?: readonly OfficialChannel[] }) {
  return (
    <PublicPage
      crumb="Official channels"
      overline="Impersonation protection"
      title="Official GLOBAL POOL channels"
      intro={
        <p>
          Scammers copy casino brands on social media and in chat apps. This is the one list of channels that really are
          ours. If a channel is not on this page, treat it as unofficial.
        </p>
      }
    >
      <PageSection id="list" title="Channels we operate">
        {channels.length === 0 ? (
          <Card padding="none" data-testid="channels-empty">
            <EmptyState
              type="no-data"
              icon={<ShieldCheck aria-hidden />}
              title="No official channels are published yet"
              description="GLOBAL POOL has no social accounts, chat groups or support phone lines in this DEMO build. Any account, group or person claiming to be GLOBAL POOL is not. The report form is a DEMO inbox: it stores your message, but nobody reads it and no reply is sent."
              actions={
                <Button asChild variant="secondary">
                  <Link href="/contact">Report an impersonator</Link>
                </Button>
              }
            />
          </Card>
        ) : (
          <ul className="grid gap-4 tablet:grid-cols-2" data-testid="channels-list">
            {channels.map((c) => (
              <li key={c.id}>
                <Card padding="m" className="h-full gap-2">
                  <p className="text-overline uppercase text-text-tertiary">{c.platform}</p>
                  <a
                    href={c.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-h5 text-text-brand hover:underline"
                  >
                    {c.handle} <ExternalLink aria-hidden className="size-4" />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                  <p className="text-body-s text-text-secondary">{c.purpose}</p>
                  <p className="text-caption text-text-tertiary">Confirmed {c.verifiedOn}</p>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </PageSection>

      <PageSection id="tips" title="How to spot a fake">
        <div className="grid gap-4 laptop:grid-cols-2">
          <FactCard icon={<ShieldAlert />} tone="warning" title="We will never">
            <BulletList
              items={[
                'Message you first to ask for a seed phrase, private keys or an authenticator code',
                'Ask for a “test” transfer, remote access to your device or a screenshot of your codes',
                'Offer to double a deposit, release a locked balance or unlock a bonus for a fee',
                'Send you a link that is not on this site’s own address',
              ]}
            />
          </FactCard>
          <FactCard icon={<ShieldCheck />} title="Check before you trust">
            <BulletList
              items={[
                'Once email is switched on, real emails from us will show the anti-phishing code you chose in Account → Security (this DEMO build sends none yet).',
                'Type the site address yourself or use your own bookmark — do not follow links in messages.',
                'Questions about your account are answered in your account pages, not in group chats.',
              ]}
            />
            <Link href="/security" className="text-label-m text-text-brand hover:underline">Security Center</Link>
          </FactCard>
        </div>
      </PageSection>
    </PublicPage>
  );
}
