import type { Locator } from '@playwright/test';

/**
 * The shared admin reason dialog pre-selects NOTHING (wave-3 verify2 truth#0): a dialog that offers reason categories needs a
 * choice before it can be confirmed. Specs call this before filling the reason; it does nothing for a dialog without a
 * category field (exports, comments), picks the first option unless a specific one is asked for.
 */
export async function chooseCategory(dialog: Locator, option?: string | RegExp): Promise<void> {
  const combo = dialog.getByRole('combobox', { name: 'Reason category' });
  if ((await combo.count()) === 0) return;
  await combo.click();
  const page = dialog.page();
  await (option ? page.getByRole('option', { name: option }) : page.getByRole('option').first()).click();
}
