/**
 * Current arithmetic-check policy.
 *
 * This is configuration, not jurisdiction logic. The calculation module only
 * consumes these values, so adding another country later means adding another
 * policy object instead of editing the check mathematics.
 */
export const DEFAULT_CHECK_POLICY = Object.freeze({
  countryCode: 'SA',
  currency: 'SAR',
  vatRate: 15,
  tolerance: 0.01,
});
