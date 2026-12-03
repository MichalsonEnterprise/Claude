'use client';

import { Gift } from 'lucide-react';
import * as React from 'react';

import { Field, Input } from '@/components/ui/input';
import { useCodeCheck } from '@/lib/api/referrals';
import { REFERRAL_CHANNEL_LABEL, normalizeReferralCode } from '@gp/shared/referrals';

import type { CapturedReferral } from './capture';

/**
 * Optional "Referral code" field of the sign-up form. The code is SHOWN here — prefilled from an invite link this device
 * opened, editable and clearable — and only sent with the onboarding request: nothing is attributed silently, and it is
 * attached once (never re-assigned). The inviter is shown masked.
 */
export function ReferralCodeField({
  value,
  onChange,
  error,
  captured,
  name,
  onBlur,
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  error?: string;
  captured: CapturedReferral | null;
  name?: string;
  onBlur?: () => void;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  const code = normalizeReferralCode(value);
  const check = useCodeCheck(code);
  const fromLink = !!captured && code === captured.code;
  let helper: React.ReactNode =
    'Optional. Only add a code from someone who invited you. It is attached once, when you create your account, and never changed afterwards.';
  let success: string | undefined;
  let problem = error;
  if (value.trim() !== '' && !code) {
    problem ??= 'A referral code has 4–16 letters or digits.';
  } else if (code && check.isPending) {
    helper = 'Checking the code…';
  } else if (code && check.data) {
    if (check.data.valid) {
      success = `Invited by ${check.data.inviterMasked}${fromLink ? ` — saved from your invite link${captured && captured.channel !== 'link' ? ` (${REFERRAL_CHANNEL_LABEL[captured.channel]})` : ''}. Clear the box to join without a code.` : '.'}`;
    } else {
      problem ??=
        'We don’t recognise this code. Check it, or clear the box to continue without one.';
    }
  } else if (code && check.isError) {
    helper = 'We couldn’t check the code right now. Your sign-up will still verify it.';
  }
  return (
    <Field label="Referral code (optional)" helper={helper} success={success} error={problem}>
      <Input
        size="l"
        name={name}
        ref={inputRef}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        leadingIcon={<Gift />}
        placeholder="e.g. NOVAK27"
        value={value}
        onBlur={onBlur}
        onChange={(e) =>
          onChange(
            e.target.value
              .toUpperCase()
              .replace(/[^A-Z0-9\s-]/g, '')
              .slice(0, 24),
          )
        }
        data-testid="referral-code-input"
      />
      <span className="sr-only" role="status">
        {success ? 'Referral code accepted' : problem ? 'Referral code problem' : ''}
      </span>
    </Field>
  );
}
