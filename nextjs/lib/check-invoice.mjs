/** Currently supported country; country-specific tax policies remain unchanged. */
export const SUPPORTED_COUNTRY = 'Saudi Arabia';

/**
 * Mirrors the deterministic check from docs/index.html.
 * @param {number} subtotal
 * @param {number} vatRate
 * @param {number} total
 * @param {string} country
 * @returns {{status: 'passed' | 'rejected-vat' | 'rejected-total', expectedTotal: number}}
 */
export function checkInvoice(subtotal, vatRate, total, country = SUPPORTED_COUNTRY) {
  if (country !== SUPPORTED_COUNTRY) {
    throw new RangeError(`Unsupported country: ${country}`);
  }

  const expectedTotal = subtotal + subtotal * vatRate / 100;
  if (vatRate !== 15) return { status: 'rejected-vat', expectedTotal };
  if (Math.abs(expectedTotal - total) > 0.01) {
    return { status: 'rejected-total', expectedTotal };
  }
  return { status: 'passed', expectedTotal };
}
