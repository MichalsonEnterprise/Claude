import { BookOpen, HeartHandshake, LifeBuoy, ShieldAlert, Wallet } from 'lucide-react';
import Link from 'next/link';
import type * as React from 'react';

import { Card } from '@/components/ui/card';

import { ContactForm } from './contact-form';
import { BuildNote, FactCard, PageSection, PublicPage } from './page-chrome';

/** PUB-15 — Contact: the form (stored by the API), faster self-service paths and an anti-phishing notice. */
export function ContactPage() {
  return (
    <PublicPage
      crumb="Contact"
      overline="Contact"
      title="Tell us what happened"
      intro={
        <p>
          Send a message from this form. This is a DEMO build: your message is stored by the API so the form is real
          to test, but <strong className="text-text-primary">nobody reads this inbox and no reply is sent</strong>. For
          your own deposits, withdrawals and entries, the live trackers are faster.
        </p>
      }
    >
      <div className="grid gap-8 laptop:grid-cols-[minmax(0,1fr)_380px] laptop:items-start">
        <Card padding="l" className="gap-5" id="send">
          <h2 className="text-h4 text-text-primary">Send us a message</h2>
          <ContactForm />
        </Card>
        <aside className="flex flex-col gap-4" aria-label="Other ways to get help">
          <FactCard icon={<ShieldAlert />} tone="warning" title="Anti-phishing notice">
            <p>
              We will never ask for a seed phrase, private keys or an authenticator code, and players have no passwords.
              Once email is on, real emails will show your anti-phishing code (this DEMO build sends none yet).
            </p>
          </FactCard>
          <PageSection title="Faster than a message" className="gap-3">
            <ul className="flex flex-col gap-3">
              <Quick icon={<Wallet />} href="/wallet/history?type=withdrawal" title="Track a withdrawal" body="Live status of every withdrawal, including review and confirmations." />
              <Quick icon={<BookOpen />} href="/faq" title="Read the FAQ" body="Fees, withdrawals, fairness, verification and restricted regions." />
              <Quick icon={<LifeBuoy />} href="/support" title="Support pages" body="Late deposits, pending withdrawals and account security." />
              <Quick icon={<HeartHandshake />} href="/responsible-gaming" title="Change your limits" body="Lower a limit instantly or take a break — no need to contact anyone." />
            </ul>
          </PageSection>
          <BuildNote>
            No live chat, phone line or response-time promise exists in this build, so none is shown.
          </BuildNote>
        </aside>
      </div>
    </PublicPage>
  );
}

function Quick({ icon, href, title, body }: { icon: React.ReactNode; href: string; title: string; body: string }) {
  return (
    <li>
      <Link
        href={href}
        className="flex min-h-14 gap-3 rounded-lg border border-border-subtle bg-surface-default p-4 transition-colors hover:border-border-strong hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
      >
        <span aria-hidden className="mt-0.5 text-icon-brand [&_svg]:size-5">{icon}</span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-label-m text-text-primary">{title}</span>
          <span className="text-body-s text-text-secondary">{body}</span>
        </span>
      </Link>
    </li>
  );
}
