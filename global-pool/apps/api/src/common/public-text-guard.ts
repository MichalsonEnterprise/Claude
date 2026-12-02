import type { Logger } from '@nestjs/common';
import { publicTextProblem } from '@gp/shared/schemas';

/**
 * Operator-written public text read BACK from storage (verify5 security#2). The guard (`publicTextProblem`) runs when the request body
 * is parsed; a request stored before the guard was hardened (four-eyes requests live 24 h), a row written by hand or an old value would
 * otherwise be applied and served verbatim. A reader that serves such text re-runs the guard and WITHHOLDS a failing text (`null`); the
 * caller decides what stands in its place. Each withheld text is logged ONCE per label (never the text itself: it may be the lure).
 */
export class PublicTextWithholder {
  private readonly reported = new Set<string>();

  constructor(
    private readonly logger: Logger,
    private readonly subject = 'public status text',
  ) {}

  /** The text when it passes the guard, `null` when it does not (or is absent). */
  clean(label: string, text: string | null | undefined): string | null {
    if (text === null || text === undefined) return null;
    const problem = publicTextProblem(text, this.subject);
    if (problem === null) return text;
    if (!this.reported.has(label)) {
      if (this.reported.size >= 500) this.reported.clear();
      this.reported.add(label);
      this.logger.warn(`${label} is live but its text fails the public-text guard (${problem}): withheld from the public routes`);
    }
    return null;
  }
}
