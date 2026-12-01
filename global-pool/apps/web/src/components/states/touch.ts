/**
 * Touch-target helpers for the wave-2 pages (verify3 runner#3 / truth#7): every control a phone user taps reaches 44 px.
 * Buttons carry `max-tablet:min-h-11`; a standalone terms link `min-h-11 tablet:min-h-6`; a checkbox row uses the class
 * below, because the 20 px box itself is small by design — its LABEL becomes a 44 px tall tap row on a phone (the box and
 * the label toggle the same control), and the box stays centred on that row.
 */
export const CHECKBOX_FIELD_TOUCH =
  'max-tablet:min-h-11 max-tablet:items-center max-tablet:[&_button]:mt-0 max-tablet:[&_label]:flex max-tablet:[&_label]:min-h-11 max-tablet:[&_label]:items-center';

/** A standalone link on its own line (not inside a sentence): 44 px tall on a phone, compact from the tablet up. */
export const STANDALONE_LINK_TOUCH = 'max-tablet:inline-flex max-tablet:min-h-11 max-tablet:items-center';
