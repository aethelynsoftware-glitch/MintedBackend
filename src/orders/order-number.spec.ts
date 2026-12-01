import {
  formatOrderNumber,
  MAX_ORDER_SEQUENCE,
  ORDER_NUMBER_PATTERN,
} from './order-number';

describe('formatOrderNumber', () => {
  it('zero-pads the yearly sequence to four digits', () => {
    expect(formatOrderNumber(2026, 1)).toBe('ORD-2026-0001');
    expect(formatOrderNumber(2026, 9041)).toBe('ORD-2026-9041');
    expect(formatOrderNumber(2026, MAX_ORDER_SEQUENCE)).toBe('ORD-2026-9999');
    expect(formatOrderNumber(2026, 1)).toMatch(ORDER_NUMBER_PATTERN);
  });

  it('rejects out-of-range years and sequences', () => {
    expect(() => formatOrderNumber(1999, 1)).toThrow('Order year');
    expect(() => formatOrderNumber(2026, 0)).toThrow('Order sequence');
    expect(() => formatOrderNumber(2026, MAX_ORDER_SEQUENCE + 1)).toThrow(
      'Order sequence',
    );
  });
});
