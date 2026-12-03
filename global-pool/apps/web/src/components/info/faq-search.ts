/**
 * FAQ search (pure, unit-tested): case- and accent-insensitive, every word of the query must appear in the question,
 * the answer or the category label. Questions that match in the question text rank before answer-only matches.
 */
import { answerFor, FAQ_CATEGORIES, type FaqItem } from './faq-data';
import type { WithdrawalsState } from '@/components/compliance/withdrawals-state';

export function normalise(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** Words of a query (normalised, de-duplicated, at least one character). */
export function queryTerms(query: string): string[] {
  return [...new Set(normalise(query).split(/[^a-z0-9.%-]+/).filter(Boolean))];
}

export interface FaqHit {
  item: FaqItem;
  /** Matched in the question text (ranks first). */
  inQuestion: boolean;
}

export function searchFaq(
  items: readonly FaqItem[],
  query: string,
  withdrawals: WithdrawalsState = 'open',
): FaqHit[] {
  const terms = queryTerms(query);
  if (terms.length === 0) return items.map((item) => ({ item, inQuestion: false }));
  const category = (id: string) => FAQ_CATEGORIES.find((c) => c.id === id)?.label ?? '';
  const hits: FaqHit[] = [];
  for (const item of items) {
    const q = normalise(item.q);
    const hay = normalise(`${item.q} ${answerFor(item, withdrawals)} ${item.example ?? ''} ${category(item.category)}`);
    if (terms.every((t) => hay.includes(t))) hits.push({ item, inQuestion: terms.every((t) => q.includes(t)) });
  }
  return hits.sort((a, b) => Number(b.inQuestion) - Number(a.inQuestion));
}

export interface Segment {
  text: string;
  match: boolean;
}

/** Splits text into plain and matched segments (for the mint highlight). Never changes the characters. */
export function highlight(text: string, query: string): Segment[] {
  const terms = queryTerms(query);
  if (terms.length === 0 || text === '') return [{ text, match: false }];
  // Work on a normalised copy of the same length: NFD removal can change length, so map by code unit when equal.
  const norm = normalise(text);
  if (norm.length !== text.length) return [{ text, match: false }];
  const marks = new Array<boolean>(text.length).fill(false);
  for (const t of terms) {
    let at = norm.indexOf(t);
    while (at !== -1) {
      for (let i = at; i < at + t.length; i++) marks[i] = true;
      at = norm.indexOf(t, at + t.length);
    }
  }
  const out: Segment[] = [];
  let start = 0;
  for (let i = 1; i <= text.length; i++) {
    if (i === text.length || marks[i] !== marks[start]) {
      out.push({ text: text.slice(start, i), match: marks[start]! });
      start = i;
    }
  }
  return out;
}

export function countByCategory(hits: readonly FaqHit[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const h of hits) counts[h.item.category] = (counts[h.item.category] ?? 0) + 1;
  return counts;
}
