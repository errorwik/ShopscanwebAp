import type { DiscountType } from './types';

export interface CartCalculationLine {
  unitPriceMinor: number;
  quantity: number;
}

export interface CartCalculationInput {
  lines: CartCalculationLine[];
  discountType: DiscountType;
  discountValue: number; // percentage (0..100) if PERCENT, minor units if FIXED
  taxEnabled: boolean;
  taxRateBps: number; // e.g., 750 = 7.50%
  amountPaidMinor?: number;
}

export interface CartCalculationResult {
  lineTotals: number[];
  subtotalMinor: number;
  discountMinor: number;
  taxableMinor: number;
  taxMinor: number;
  totalMinor: number;
  changeMinor: number;
}

/**
 * Parse a decimal string/number like "12.50" into integer minor units (1250 for 2 decimals).
 * Avoids IEEE-754 float drift by operating on string digits.
 */
export function toMinorUnits(value: string | number, decimals = 2): number {
  const safeDecimals = Math.max(0, Math.min(4, Math.trunc(decimals)));
  const raw = typeof value === 'number' ? value.toFixed(safeDecimals) : value.trim();
  if (!raw) return 0;

  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const cleaned = unsigned.replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  const wholePart = parts[0] || '0';
  const fracPart = (parts[1] || '').slice(0, safeDecimals).padEnd(safeDecimals, '0');

  const wholeNum = Number.parseInt(wholePart, 10);
  const fracNum = safeDecimals > 0 ? Number.parseInt(fracPart, 10) : 0;
  if (!Number.isFinite(wholeNum) || !Number.isFinite(fracNum)) {
    return 0;
  }
  const factor = Math.pow(10, safeDecimals);
  const total = wholeNum * factor + fracNum;
  return negative ? -total : total;
}

/**
 * Convert integer minor units to plain decimal string (e.g. 1250 -> "12.50").
 */
export function fromMinorUnits(minor: number, decimals = 2): string {
  const safeDecimals = Math.max(0, Math.min(4, Math.trunc(decimals)));
  const intMinor = Math.round(minor);
  const negative = intMinor < 0;
  const abs = Math.abs(intMinor);
  const factor = Math.pow(10, safeDecimals);
  const whole = Math.floor(abs / factor);
  if (safeDecimals === 0) {
    return `${negative ? '-' : ''}${whole}`;
  }
  const frac = String(abs % factor).padStart(safeDecimals, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

/**
 * Format integer minor units with currency symbol and grouping separators.
 * Deterministic and works 100% offline without external locale data assumptions.
 */
export function formatMoney(minor: number, symbol = '$', decimals = 2): string {
  const safeDecimals = Math.max(0, Math.min(4, Math.trunc(decimals)));
  const intMinor = Math.round(minor);
  const negative = intMinor < 0;
  const plain = fromMinorUnits(Math.abs(intMinor), safeDecimals);
  const [whole, frac] = plain.split('.');
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const numStr = frac !== undefined ? `${groupedWhole}.${frac}` : groupedWhole;
  return `${negative ? '-' : ''}${symbol}${numStr}`;
}

/**
 * Compute integer line totals, subtotal, discount, tax, grand total, and change.
 */
export function calculateCartTotals(input: CartCalculationInput): CartCalculationResult {
  const lineTotals = input.lines.map((line) => {
    const qty = Number.isFinite(line.quantity) && line.quantity > 0 ? line.quantity : 0;
    const price =
      Number.isFinite(line.unitPriceMinor) && line.unitPriceMinor >= 0
        ? Math.round(line.unitPriceMinor)
        : 0;
    return Math.round(price * qty);
  });

  const subtotalMinor = lineTotals.reduce((acc, v) => acc + v, 0);

  let discountMinor = 0;
  if (input.discountValue > 0 && subtotalMinor > 0) {
    if (input.discountType === 'PERCENT') {
      const pct = Math.max(0, Math.min(100, input.discountValue));
      discountMinor = Math.round((subtotalMinor * pct) / 100);
    } else {
      discountMinor = Math.min(subtotalMinor, Math.max(0, Math.round(input.discountValue)));
    }
  }

  const taxableMinor = Math.max(0, subtotalMinor - discountMinor);
  const taxMinor =
    input.taxEnabled && input.taxRateBps > 0
      ? Math.round((taxableMinor * Math.round(input.taxRateBps)) / 10000)
      : 0;

  const totalMinor = taxableMinor + taxMinor;
  const changeMinor =
    input.amountPaidMinor !== undefined
      ? Math.max(0, Math.round(input.amountPaidMinor) - totalMinor)
      : 0;

  return {
    lineTotals,
    subtotalMinor,
    discountMinor,
    taxableMinor,
    taxMinor,
    totalMinor,
    changeMinor,
  };
}
