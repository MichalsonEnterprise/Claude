'use client';

import { formatUSDT, gt, isUSDTAmount, lt, roundDown } from '@gp/shared/money';
import * as React from 'react';

import { TokenMark } from '@/components/brand/chain-mark';
import { DemoBadge } from '@/components/ui/demo-badge';
import { Field, InputControl, InputGroup } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export interface AmountInputProps {
  /** Decimal string as typed (never a float). */
  value: string;
  onChange: (value: string) => void;
  /** Available balance (decimal string) — drives the header hint, MAX and the over-balance error. */
  available: string;
  label?: string;
  min?: string;
  /** Upper bound in addition to `available` (e.g. daily limit). */
  max?: string;
  /** Fraction digits allowed while typing. Default 2. */
  decimals?: number;
  /** Limits line, e.g. "Min 20.00 · Max 25,000.00 per day". */
  limitsLabel?: React.ReactNode;
  /** External error (server-side validation) — overrides the built-in checks. */
  error?: React.ReactNode;
  demo?: boolean;
  disabled?: boolean;
  id?: string;
  className?: string;
}

/**
 * Keep digits and one decimal point, at most `decimals` fraction digits. Exported for tests.
 * Separators, as the app formats amounts ("9,215.30"):
 * - both `,` and `.` present → `.` is the decimal point and `,` is grouping ("9,215.30" → "9215.30"), unless the
 *   `,` comes last, is FOLLOWED BY AT LEAST ONE DIGIT and every `.` before it groups exactly three digits — the
 *   pasted comma-decimal notation "9.215,30" → "9215.30". The field value always uses `.`, so a `,` typed after its
 *   decimals is dropped, whatever the number of decimals ("12.5" + "," stays "12.5", never "125."; "12.345" + ","
 *   stays "12.345", never "12345." — R59b / P4-R59b: a trailing comma has no digit after it, so it can never be the
 *   comma-decimal paste);
 * - only `,` in complete thousands groups → grouping ("1,000" / "1,000,000" → "1000" / "1000000");
 * - any other lone `,` is a decimal point ("1,5" → "1.5"; also "1," while typing — comma-decimal locales'
 *   `inputMode="decimal"` keypads offer no `.`).
 */
export function sanitizeAmount(raw: string, decimals: number): string {
  let cleaned = raw.replace(/[^\d.,]/g, '');
  if (cleaned.includes(',') && cleaned.includes('.')) {
    const lastComma = cleaned.lastIndexOf(',');
    const commaDecimal =
      lastComma > cleaned.lastIndexOf('.') &&
      // P4-R59b: a pasted "9.215,30" has digits after its comma; a typed trailing "," after "12.345" has none.
      lastComma < cleaned.length - 1 &&
      /^\d{1,3}(?:\.\d{3})+$/.test(cleaned.slice(0, lastComma).replaceAll(',', ''));
    cleaned = commaDecimal
      ? cleaned.replaceAll('.', '').replaceAll(',', '.')
      : cleaned.replaceAll(',', '');
  } else if (/^\d{1,3}(?:,\d{3})+$/.test(cleaned)) {
    cleaned = cleaned.replaceAll(',', '');
  } else {
    cleaned = cleaned.replaceAll(',', '.');
  }
  const [int = '', ...rest] = cleaned.split('.');
  if (rest.length === 0) return int.replace(/^0+(?=\d)/, '');
  return `${int.replace(/^0+(?=\d)/, '') || '0'}.${rest.join('').slice(0, decimals)}`;
}

/**
 * What the MAX button writes into the field (P4-R59b): the cap — `available`, or `max` when that is lower — rounded
 * DOWN to the field's `decimals`, so it can never exceed the cap, and so that it is exactly what `sanitizeAmount`
 * would leave in the field. The value shown is then the value that is validated and sent (an available balance of
 * 12.345 USDT fills "12.34" in a 2-decimal field instead of an un-typeable "12.345").
 */
export function maxAmountFill(available: string, max: string | undefined, decimals = 2): string {
  const cap = max && gt(available, max) ? max : available;
  return roundDown(cap, decimals).toFixed(decimals);
}

/**
 * Input/Amount: "Available 9,215.30 USDT" header (+DEMO), Number/M value, USDT suffix + MAX, limits line.
 * Errors: over available balance, below minimum, above max. Comparison uses decimal.js via @gp/shared/money.
 */
export function AmountInput({
  value,
  onChange,
  available,
  label = 'Amount',
  min,
  max,
  decimals = 2,
  limitsLabel,
  error,
  demo = false,
  disabled,
  id,
  className,
}: AmountInputProps) {
  const valid = value !== '' && isUSDTAmount(value) && !value.endsWith('.');
  let builtIn: string | null = null;
  if (valid) {
    if (gt(value, available)) builtIn = `Exceeds your available balance (${formatUSDT(available)})`;
    else if (max && gt(value, max)) builtIn = `Above the maximum of ${formatUSDT(max)}`;
    else if (min && lt(value, min)) builtIn = `Minimum is ${formatUSDT(min)}`;
  }
  const message = error ?? builtIn;

  return (
    <Field
      id={id}
      label={label}
      labelAside={
        <>
          <span>
            Available{' '}
            <span className="text-text-primary tabular-nums">{formatUSDT(available)}</span>
          </span>
          {demo && <DemoBadge size="xs" />}
        </>
      }
      error={message ?? undefined}
      helper={message ? undefined : limitsLabel}
      disabled={disabled}
      className={className}
    >
      <InputGroup size="l" className="h-14 pr-2">
        <InputControl
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={value}
          onChange={(e) => onChange(sanitizeAmount(e.target.value, decimals))}
          className="text-number-m tabular-nums"
        />
        <span className="flex items-center gap-1.5 text-label-m text-text-secondary">
          <TokenMark size={20} />
          USDT
        </span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(maxAmountFill(available, max, decimals))}
          className={cn(
            'ml-1 h-8 rounded-sm border border-border-brand bg-brand-tint px-2.5 text-label-s text-text-brand transition-colors hover:bg-surface-selected',
            'disabled:border-border-subtle disabled:bg-transparent disabled:text-text-disabled',
          )}
        >
          MAX
        </button>
      </InputGroup>
    </Field>
  );
}
