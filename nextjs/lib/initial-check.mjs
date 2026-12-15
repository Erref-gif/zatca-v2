import { DEFAULT_CHECK_POLICY } from './check-policy.mjs';

/**
 * Round to the two decimals stored by numeric(12, 2) columns.
 * @param {number} value
 */
export function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Parse a user-entered amount without silently accepting partial numbers.
 * Returns null when the value is not a non-negative number with at most two
 * decimal places, so callers can reject the form before any database write.
 * @param {unknown} value
 */
export function parseMoneyInput(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return null;
    return roundMoney(value);
  }
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;

  const parsed = Number.parseFloat(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return roundMoney(parsed);
}

/**
 * Deterministic arithmetic check for manually entered invoice totals.
 * It does not parse XML, QR payloads, signatures, or government rules.
 *
 * @param {{ subtotal: number, vatRate: number, total: number, policy?: typeof DEFAULT_CHECK_POLICY }} input
 * @returns {{
 *   status: 'passed' | 'rejected-vat' | 'rejected-total',
 *   expectedTotal: number,
 *   expectedTax: number,
 *   vatMatches: boolean,
 *   totalMatches: boolean,
 * }}
 */
export function runInitialCheck({
  subtotal,
  vatRate,
  total,
  policy = DEFAULT_CHECK_POLICY,
}) {
  const roundedSubtotal = roundMoney(subtotal);
  const expectedTax = roundMoney(roundedSubtotal * policy.vatRate / 100);
  const expectedTotal = roundMoney(roundedSubtotal + expectedTax);

  const vatMatches = Math.abs(roundMoney(vatRate) - policy.vatRate) < 0.001;
  const totalMatches = Math.abs(roundMoney(total) - expectedTotal) <= policy.tolerance;

  if (!vatMatches) {
    return { status: 'rejected-vat', expectedTotal, expectedTax, vatMatches, totalMatches };
  }
  if (!totalMatches) {
    return { status: 'rejected-total', expectedTotal, expectedTax, vatMatches, totalMatches };
  }
  return { status: 'passed', expectedTotal, expectedTax, vatMatches, totalMatches };
}
