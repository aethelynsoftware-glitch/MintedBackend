export const ORDER_NUMBER_PATTERN = /^ORD-\d{4}-\d{4}$/;
export const MIN_ORDER_YEAR = 2000;
export const MAX_ORDER_YEAR = 9999;
export const MAX_ORDER_SEQUENCE = 9_999;

/**
 * ORD-YYYY-XXXX with four zero-padded digits. The yearly counter is capped at
 * 9,999 by the database CHECK; allocating 10,000 aborts the checkout
 * transaction instead of silently reusing or overflowing a number.
 */
export function formatOrderNumber(year: number, sequence: number): string {
  if (
    !Number.isInteger(year) ||
    year < MIN_ORDER_YEAR ||
    year > MAX_ORDER_YEAR
  ) {
    throw new Error(`Order year out of range: ${year}`);
  }
  if (
    !Number.isInteger(sequence) ||
    sequence < 1 ||
    sequence > MAX_ORDER_SEQUENCE
  ) {
    throw new Error(`Order sequence out of range: ${sequence}`);
  }

  return `ORD-${year}-${sequence.toString().padStart(4, '0')}`;
}
