import { describe, expect, it } from 'vitest';
import { calculateCartTotals, formatMoney, fromMinorUnits, toMinorUnits } from '../../shared/money';

describe('money helpers', () => {
  it('converts decimal strings to minor units without float drift', () => {
    expect(toMinorUnits('19.99', 2)).toBe(1999);
    expect(toMinorUnits('0.1', 2)).toBe(10);
    expect(toMinorUnits('1500', 0)).toBe(1500);
    expect(fromMinorUnits(1999, 2)).toBe('19.99');
    expect(formatMoney(125050, '$', 2)).toBe('$1,250.50');
  });

  it('computes line totals, percentage discount, tax, and change accurately', () => {
    const res = calculateCartTotals({
      lines: [
        { unitPriceMinor: 500, quantity: 2 },
        { unitPriceMinor: 250, quantity: 1.5 },
      ],
      discountType: 'PERCENT',
      discountValue: 10,
      taxEnabled: true,
      taxRateBps: 750, // 7.5%
      amountPaidMinor: 2000,
    });

    expect(res.lineTotals).toEqual([1000, 375]);
    expect(res.subtotalMinor).toBe(1375);
    expect(res.discountMinor).toBe(138);
    expect(res.taxableMinor).toBe(1237);
    expect(res.taxMinor).toBe(93);
    expect(res.totalMinor).toBe(1330);
    expect(res.changeMinor).toBe(670);
  });

  it('caps fixed discount at subtotal', () => {
    const res = calculateCartTotals({
      lines: [{ unitPriceMinor: 400, quantity: 1 }],
      discountType: 'FIXED',
      discountValue: 900,
      taxEnabled: false,
      taxRateBps: 0,
    });
    expect(res.discountMinor).toBe(400);
    expect(res.totalMinor).toBe(0);
  });
});
