'use client';

import { Cookie } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { SwitchField } from '@/components/ui/switch';
import { MQ, useMediaQuery } from '@/lib/hooks/use-media-query';

import {
  COOKIE_CATEGORIES,
  NO_OPTIONAL,
  OPEN_COOKIE_PREFERENCES,
  acceptAll,
  customChoice,
  readConsent,
  rejectNonEssential,
  writeConsent,
  type ConsentChoice,
  type OptionalCategory,
} from './cookie-storage';

/** Open the preferences panel from anywhere (footer link, the cookies legal page). */
export function openCookiePreferences(): void {
  window.dispatchEvent(new Event(OPEN_COOKIE_PREFERENCES));
}

/** A button that reopens the preferences — for the footer and the cookies page. */
export function CookieSettingsButton({ children = 'Cookie preferences', className }: { children?: React.ReactNode; className?: string }) {
  return (
    <Button type="button" variant="secondary" className={className} onClick={openCookiePreferences}>
      {children}
    </Button>
  );
}

export const BANNER_COPY = {
  title: 'Cookies on GLOBAL POOL',
  body:
    'We use essential storage to keep you signed in and secure and to check your region and age. Preference, analytics and marketing categories are off until you switch them on — and this build loads no analytics or marketing code at all, whatever you choose.',
} as const;

/**
 * PUB-23 cookie consent: a non-blocking banner (three equal buttons — Accept all, Reject non-essential, Preferences;
 * no close icon, nothing pre-set) and a preferences panel (modal ≥ 768, bottom sheet < 768): Essential is locked on,
 * every optional category starts OFF, "Save my choices" stores exactly what is switched on. The choice is stored in
 * localStorage (`gp.cookieConsent`, try/catch — blocked storage means the banner asks again next visit).
 * Mounted once by the casino shell layout.
 */
export function CookieConsent() {
  const wide = useMediaQuery(MQ.tablet, true);
  // `undefined` until mounted (SSR / hydration), then the stored choice or null (= not decided).
  const [choice, setChoice] = React.useState<ConsentChoice | null | undefined>(undefined);
  const [open, setOpen] = React.useState(false);
  const [picks, setPicks] = React.useState<Record<OptionalCategory, boolean>>({ ...NO_OPTIONAL });

  React.useEffect(() => {
    setChoice(readConsent());
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_COOKIE_PREFERENCES, onOpen);
    return () => window.removeEventListener(OPEN_COOKIE_PREFERENCES, onOpen);
  }, []);

  // Opening the panel starts from the saved choice, or from everything OFF when there is none.
  React.useEffect(() => {
    if (open)
      setPicks(
        choice
          ? { functional: choice.functional, analytics: choice.analytics, marketing: choice.marketing }
          : { ...NO_OPTIONAL },
      );
  }, [open, choice]);

  const decide = (next: ConsentChoice) => {
    writeConsent(next); // false when storage is blocked: the choice still applies to this visit
    setChoice(next);
    setOpen(false);
  };

  if (choice === undefined) return null;

  const panel = (
    <PreferencesPanel
      picks={picks}
      onPick={(id, v) => setPicks((p) => ({ ...p, [id]: v }))}
      onAcceptAll={() => decide(acceptAll())}
      onReject={() => decide(rejectNonEssential())}
      onSave={() => decide(customChoice(picks))}
      wide={wide}
    />
  );

  return (
    <>
      {choice === null && !open && (
        <section
          aria-label="Cookie consent"
          data-testid="cookie-banner"
          className="fixed inset-x-3 bottom-[calc(var(--gp-tabbar-h)+12px)] z-[45] mx-auto flex max-w-[960px] flex-col gap-4 rounded-xl border border-border-default bg-surface-overlay p-4 shadow-elevation-4 tablet:inset-x-6 tablet:bottom-6 tablet:flex-row tablet:items-center tablet:p-5"
        >
          <span aria-hidden className="hidden size-10 shrink-0 items-center justify-center rounded-md bg-brand-tint text-icon-brand tablet:flex">
            <Cookie className="size-5" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 className="text-label-l text-text-primary">{BANNER_COPY.title}</h2>
            <p className="text-body-s text-text-secondary">
              {BANNER_COPY.body}{' '}
              <Link href="/legal/cookies" className="text-text-brand hover:underline">
                Cookie policy
              </Link>
            </p>
          </div>
          {/* Equal prominence: the same variant and size for all three choices. */}
          <div className="flex shrink-0 flex-col gap-2 tablet:flex-row">
            <Button variant="secondary" size="l" onClick={() => decide(acceptAll())}>
              Accept all
            </Button>
            <Button variant="secondary" size="l" onClick={() => decide(rejectNonEssential())}>
              Reject non-essential
            </Button>
            <Button variant="secondary" size="l" onClick={() => setOpen(true)}>
              Preferences
            </Button>
          </div>
        </section>
      )}
      {wide ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent size="m" aria-describedby="cookie-prefs-desc" data-testid="cookie-preferences">
            <DialogHeader>
              <DialogTitle>Cookie preferences</DialogTitle>
              <DialogDescription id="cookie-prefs-desc">
                Essential storage is always on. Everything else stays off until you switch it on.
              </DialogDescription>
            </DialogHeader>
            {panel}
          </DialogContent>
        </Dialog>
      ) : (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="bottom" aria-describedby="cookie-prefs-desc" data-testid="cookie-preferences">
            <SheetHeader>
              <SheetTitle>Cookie preferences</SheetTitle>
              <SheetDescription id="cookie-prefs-desc">
                Essential storage is always on. Everything else stays off until you switch it on.
              </SheetDescription>
            </SheetHeader>
            {panel}
          </SheetContent>
        </Sheet>
      )}
    </>
  );
}

function PreferencesPanel({
  picks,
  onPick,
  onAcceptAll,
  onReject,
  onSave,
  wide,
}: {
  picks: Record<OptionalCategory, boolean>;
  onPick: (id: OptionalCategory, value: boolean) => void;
  onAcceptAll: () => void;
  onReject: () => void;
  onSave: () => void;
  wide: boolean;
}) {
  const Body = wide ? DialogBody : SheetBody;
  const Footer = wide ? DialogFooter : SheetFooter;
  return (
    <>
      <Body>
        <ul className="flex flex-col gap-4">
          {COOKIE_CATEGORIES.map((c) => (
            <li key={c.id} className="flex flex-col gap-1 rounded-lg border border-border-subtle bg-surface-default p-4">
              {c.locked ? (
                <SwitchField
                  id={`cookie-${c.id}`}
                  label={`${c.label} — always on`}
                  checked
                  disabled
                  description={c.purpose}
                />
              ) : (
                <SwitchField
                  id={`cookie-${c.id}`}
                  label={c.label}
                  checked={picks[c.id as OptionalCategory]}
                  onCheckedChange={(v) => onPick(c.id as OptionalCategory, v)}
                  description={c.purpose}
                />
              )}
              <p className="pl-14 text-caption text-text-tertiary">{c.inThisBuild}</p>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-caption text-text-tertiary">
          <Link href="/legal/cookies" className="text-text-brand hover:underline">Cookie policy</Link> ·{' '}
          <Link href="/legal/privacy" className="text-text-brand hover:underline">Privacy policy</Link>. Change your choice any
          time with “Cookie preferences” in the footer.
        </p>
      </Body>
      <Footer>
        <div className="flex flex-col gap-2 tablet:flex-row tablet:justify-end">
          <Button variant="secondary" size="l" onClick={onReject}>
            Reject non-essential
          </Button>
          <Button variant="secondary" size="l" onClick={onAcceptAll}>
            Accept all
          </Button>
          <Button variant="secondary" size="l" onClick={onSave}>
            Save my choices
          </Button>
        </div>
      </Footer>
    </>
  );
}
