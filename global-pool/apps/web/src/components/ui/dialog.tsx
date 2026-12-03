'use client';

import { X } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import * as React from 'react';

import { cn } from '@/lib/utils';

import { SCROLL_REGION_FOCUS, scrollRegionAttrs, useScrollRegion } from './scroll-region';

/**
 * Dialog / Modal (Figma Modal/Base S 400 · M 560 · L 720): surface/overlay, hairline border, radius 20,
 * elevation 4, scrim overlay. Focus is trapped and returned by Radix; Esc closes unless prevented.
 */
export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;
export const DialogPortal = DialogPrimitive.Portal;

export function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        'fixed inset-0 z-50 bg-scrim-overlay backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0',
        className,
      )}
      {...props}
    />
  );
}

const SIZE = { s: 'max-w-[400px]', m: 'max-w-[560px]', l: 'max-w-[720px]' } as const;

export function DialogContent({
  className,
  children,
  size = 'm',
  showClose = true,
  busy = false,
  onEscapeKeyDown,
  onInteractOutside,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  size?: keyof typeof SIZE;
  /** Hide the close icon for decisions that need an explicit choice (e.g. reality check). */
  showClose?: boolean;
  /**
   * A request is in flight (a form is submitting): Escape, an outside click / focus move and the close icon are ignored
   * until it settles, so a failure always lands on the form the person is looking at (truth#20).
   */
  busy?: boolean;
}) {
  // The element that had focus when the dialog opened. Radix returns focus to its <DialogTrigger> only — a dialog opened
  // from a button's onClick (controlled `open`, no trigger) used to drop focus on <body> when it closed, so a keyboard user
  // lost their place. Give focus back to the opener when it is still in the page. (Captured in `onOpenAutoFocus`, i.e. when
  // the content mounts and BEFORE focus moves into it: this component's function also runs while the dialog is closed.)
  const opener = React.useRef<Element | null>(null);
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          'fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-32px)] w-[calc(100%-32px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface-overlay text-text-primary shadow-elevation-4 outline-none',
          'duration-200 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
          SIZE[size],
          className,
        )}
        onEscapeKeyDown={(e) => {
          if (busy) e.preventDefault();
          onEscapeKeyDown?.(e);
        }}
        onInteractOutside={(e) => {
          if (busy) e.preventDefault();
          onInteractOutside?.(e);
        }}
        onOpenAutoFocus={(e) => {
          opener.current = document.activeElement;
          onOpenAutoFocus?.(e);
        }}
        onCloseAutoFocus={(e) => {
          onCloseAutoFocus?.(e);
          const el = opener.current;
          if (!e.defaultPrevented && el instanceof HTMLElement && el.isConnected && el !== document.body) {
            e.preventDefault();
            el.focus();
          }
        }}
        {...props}
      >
        {children}
        {showClose && (
          <DialogPrimitive.Close
            aria-label="Close"
            disabled={busy}
            className="absolute top-4 right-4 inline-flex size-10 items-center justify-center rounded-md text-icon-muted transition-colors hover:bg-surface-hover hover:text-icon-default disabled:pointer-events-none disabled:opacity-40"
          >
            <X aria-hidden className="size-5" />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

export function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex flex-col gap-1.5 px-6 pt-6 pr-16', className)}
      {...props}
    />
  );
}

/**
 * Scrolling body of a dialog. While its content really overflows it becomes a keyboard-focusable region (tabIndex 0,
 * role="region", named by `aria-label` — default "Scrollable content" — or `aria-labelledby`) so keyboard and switch
 * users can scroll to the end of the text; when everything fits nothing changes (`ui/scroll-region.ts`).
 */
export function DialogBody({
  className,
  'aria-label': ariaLabel,
  'aria-labelledby': labelledBy,
  ref,
  ...props
}: React.ComponentProps<'div'>) {
  const { ref: regionRef, overflowing } = useScrollRegion<HTMLDivElement>();
  // `regionRef` is a stable state setter, so this callback only changes with the caller's own ref.
  const setRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      regionRef(node);
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [regionRef, ref],
  );
  return (
    <div
      ref={setRef}
      data-slot="dialog-body"
      className={cn(
        'min-h-0 flex-1 overflow-y-auto px-6 py-5',
        overflowing && SCROLL_REGION_FOCUS,
        className,
      )}
      {...scrollRegionAttrs(overflowing, { label: ariaLabel, labelledBy })}
      {...props}
    />
  );
}

export function DialogFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        'flex flex-col-reverse gap-3 border-t border-border-subtle px-6 py-4 tablet:flex-row tablet:justify-end',
        className,
      )}
      {...props}
    />
  );
}

export function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('text-h4 text-text-primary', className)}
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-body-s text-text-secondary', className)}
      {...props}
    />
  );
}
