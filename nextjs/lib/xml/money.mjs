/**
 * Deterministic decimal helpers for XML invoice amounts.
 *
 * Financial values are never converted to JavaScript numbers. Amounts are
 * represented as integer minor units (halalas) and percentages as basis
 * points, so 0.1 + 0.2 is exactly 0.30 and rounding is explicit.
 */

const ZERO = 0n;
const ONE = 1n;
const TEN = 10n;
const HUNDRED = 100n;
const TEN_THOUSAND = 10000n;

/** @param {number} exponent */
function pow10(exponent) {
  return TEN ** BigInt(exponent);
}

function absBigInt(value) {
  return value < ZERO ? -value : value;
}

/**
 * Divide and round half-up away from zero.
 * @param {bigint} dividend
 * @param {bigint} divisor
 */
function divideHalfUp(dividend, divisor) {
  if (divisor === ZERO) throw new RangeError('Division by zero');
  const negative = dividend < ZERO;
  const absolute = absBigInt(dividend);
  let quotient = absolute / divisor;
  const remainder = absolute % divisor;
  if (remainder * 2n >= divisor) quotient += ONE;
  return negative ? -quotient : quotient;
}

/**
 * Parse a decimal string into an exact coefficient and scale.
 * Rejects scientific notation, empty input, and non-numeric text.
 *
 * @param {unknown} value
 * @returns {{ units: bigint, scale: number } | null}
 */
export function parseDecimal(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return null;

  const fraction = match[3] || '';
  let units = BigInt(match[2] + fraction);
  if (match[1] === '-') units = -units;

  return { units, scale: fraction.length };
}

/**
 * Convert an exact scaled coefficient to integer minor units (scale 2).
 * Extra decimal places are rounded half-up away from zero.
 *
 * @param {bigint} units
 * @param {number} scale
 * @returns {bigint}
 */
export function scaledToMinor(units, scale) {
  if (scale <= 2) return units * pow10(2 - scale);
  return divideHalfUp(units, pow10(scale - 2));
}

/**
 * @param {unknown} value
 * @returns {bigint | null}
 */
export function decimalToMinor(value) {
  const decimal = parseDecimal(value);
  if (!decimal) return null;
  return scaledToMinor(decimal.units, decimal.scale);
}

/**
 * Multiply two decimal strings exactly, then round the product to minor units.
 * @param {unknown} left
 * @param {unknown} right
 * @returns {bigint | null}
 */
export function multiplyToMinor(left, right) {
  const a = parseDecimal(left);
  const b = parseDecimal(right);
  if (!a || !b) return null;
  return scaledToMinor(a.units * b.units, a.scale + b.scale);
}

/**
 * Convert a percentage such as 15 or 15.00 to basis points (1500).
 * @param {unknown} value
 * @returns {bigint | null}
 */
export function percentToBasisPoints(value) {
  const decimal = parseDecimal(value);
  if (!decimal) return null;
  return scaledToMinor(decimal.units, decimal.scale);
}

/**
 * Tax on an integer minor-unit base at basis-point rate, rounded half-up.
 * @param {bigint} taxableMinor
 * @param {bigint} rateBasisPoints
 */
export function taxFromBasisPoints(taxableMinor, rateBasisPoints) {
  return divideHalfUp(taxableMinor * rateBasisPoints, TEN_THOUSAND);
}

/** @param {bigint} value */
export function formatMinor(value) {
  const negative = value < ZERO;
  const absolute = absBigInt(value);
  const whole = absolute / HUNDRED;
  const fraction = absolute % HUNDRED;
  return `${negative ? '-' : ''}${whole}.${fraction.toString().padStart(2, '0')}`;
}

/** @param  {...bigint} values */
export function sumMinor(...values) {
  return values.reduce((total, value) => total + value, ZERO);
}

/** @param {bigint} a @param {bigint} b */
export function subtractMinor(a, b) {
  return a - b;
}

/** @param {bigint} a @param {bigint} b @param {bigint} tolerance */
export function withinMinorTolerance(a, b, tolerance = ONE) {
  return absBigInt(a - b) <= tolerance;
}

/** @param {bigint} a @param {bigint} b */
export function compareMinor(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** @param {bigint} value */
export function isZeroMinor(value) {
  return value === ZERO;
}
