import { textFields } from '@gp/shared/schemas';

export interface FieldChange {
  field: string;
  before: string | null;
  after: string | null;
}

/** Text fields that differ between two versions (added / removed / changed), in field order — drives "Changes since vN". */
export function diffContent(before: unknown, after: unknown): FieldChange[] {
  const a = new Map(textFields(before).map((f) => [f.field, f.value]));
  const b = new Map(textFields(after).map((f) => [f.field, f.value]));
  const out: FieldChange[] = [];
  for (const field of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(field) ?? null;
    const y = b.get(field) ?? null;
    if (x !== y) out.push({ field, before: x, after: y });
  }
  return out;
}

/** "headline" → "Headline", "translations.en.body" → "Page body (English)". */
export function fieldLabel(field: string): string {
  const known: Record<string, string> = {
    'translations.en.title': 'Page title (English)',
    'translations.en.body': 'Page body (English)',
    'translations.pt.title': 'Page title (Português)',
    'translations.pt.body': 'Page body (Português)',
    'schedule.startsAt': 'Starts',
    'schedule.endsAt': 'Ends',
    'channels.siteBanner': 'Site banner',
    'channels.inApp': 'In-app notification',
    ctaLabel: 'Call to action',
    sendAt: 'Send time',
  };
  const hit = known[field];
  if (hit) return hit;
  const last = field.split('.').pop() ?? field;
  const spaced = last.replace(/([A-Z])/g, ' $1').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
