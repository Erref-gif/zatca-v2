/**
 * P0-A: official contract adapter from checkUblInvoice() output to the
 * persist_check_result RPC payload.
 *
 * Canonical rules:
 * - Engine check `status` (passed | failed | warning) maps deterministically
 *   to `result`, `severity`, `location`, and `details`.
 * - A check without a valid result/status is rejected; it never defaults to
 *   `failed`.
 * - Orphan/duplicate `(code, location)` pairs are disambiguated so the
 *   invoice_checks unique index cannot reject multi-line checks.
 * - `rule_set_version` is the engine's authoritative text value. The adapter
 *   never invents or reads the legacy integer value `1`; invoice_checks and
 *   reports read only `rule_set_version_text`. The legacy integer columns are
 *   deprecated and kept only for backwards compatibility.
 * - `invoice_number` longer than 100 characters is rejected before RPC call.
 */

import { CHECK_STATUSES } from './constants.mjs';
import { decimalToMinor } from './money.mjs';

const DEFAULT_LOCATION = 'invoice';
const DECIMAL_RE = /^[+-]?\d+(?:\.\d+)?$/;

const STATUS_TO_RESULT = Object.freeze({
  passed: 'passed',
  failed: 'failed',
  warning: 'warning',
});

const RESULT_TO_SEVERITY = Object.freeze({
  passed: 'info',
  failed: 'error',
  warning: 'warning',
  needs_review: 'error',
  not_applicable: 'info',
});

const ALLOWED_CHECK_RESULTS = new Set(Object.keys(RESULT_TO_SEVERITY));
const CONTROL_KEYS = new Set([
  'code',
  'status',
  'result',
  'severity',
  'location',
  'message',
  'details',
]);

export class PersistContractError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PersistContractError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new PersistContractError(code, message);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertNoXmlContent(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (value.includes('<?xml') || (trimmed.length > 500 && trimmed.startsWith('<') && trimmed.endsWith('>'))) {
      fail('XML_CONTENT_FORBIDDEN', 'Full XML content is forbidden in persisted details/summary.');
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) assertNoXmlContent(item);
    return;
  }
  if (isPlainObject(value)) {
    for (const item of Object.values(value)) assertNoXmlContent(item);
  }
}

function buildDetails(check) {
  const details = isPlainObject(check.details) ? { ...check.details } : {};
  for (const [key, value] of Object.entries(check)) {
    if (CONTROL_KEYS.has(key) || value === undefined) continue;
    details[key] = value;
  }
  assertNoXmlContent(details);
  return details;
}

export function toPersistCheck(check) {
  if (!isPlainObject(check)) {
    fail('CHECK_OBJECT_REQUIRED', 'Each check must be an object.');
  }

  let result;
  if (check.status !== undefined) {
    result = STATUS_TO_RESULT[check.status];
    if (!result) {
      fail('INVALID_CHECK_STATUS', `Unsupported check status: ${String(check.status)}`);
    }
    if (check.result !== undefined && check.result !== result) {
      fail('CHECK_STATUS_RESULT_CONFLICT', `Check status ${check.status} conflicts with result ${String(check.result)}.`);
    }
  } else if (check.result !== undefined) {
    if (!ALLOWED_CHECK_RESULTS.has(check.result)) {
      fail('INVALID_CHECK_RESULT', `Unsupported check result: ${String(check.result)}`);
    }
    result = check.result;
  } else {
    fail('CHECK_RESULT_REQUIRED', 'Check is missing result/status; refusing to default to failed.');
  }

  if (typeof check.code !== 'string' || check.code.trim().length === 0) {
    fail('CHECK_CODE_REQUIRED', 'Each check requires a non-empty code.');
  }

  const location = typeof check.location === 'string' && check.location.trim().length > 0
    ? check.location.trim()
    : DEFAULT_LOCATION;

  return {
    code: check.code.trim(),
    result,
    severity: RESULT_TO_SEVERITY[result],
    location,
    details: buildDetails(check),
    message: typeof check.message === 'string' ? check.message : '',
  };
}

export function toPersistChecks(input) {
  const checks = Array.isArray(input)
    ? input
    : (isPlainObject(input) && Array.isArray(input.checks) ? input.checks : null);

  if (!checks) {
    fail('CHECKS_ARRAY_REQUIRED', 'Checks input must be an array or a result object with checks.');
  }
  if (checks.length === 0) {
    fail('CHECKS_REQUIRED', 'At least one check is required.');
  }

  const seen = new Map();
  return checks.map((rawCheck) => {
    const mapped = toPersistCheck(rawCheck);
    const baseKey = `${mapped.code}\u0000${mapped.location}`;
    const count = (seen.get(baseKey) || 0) + 1;
    seen.set(baseKey, count);

    if (count > 1) {
      let suffix = count;
      let candidate = `${mapped.location}#${suffix}`;
      while (seen.has(`${mapped.code}\u0000${candidate}`)) {
        suffix += 1;
        candidate = `${mapped.location}#${suffix}`;
      }
      mapped.location = candidate;
      seen.set(`${mapped.code}\u0000${candidate}`, 1);
    }

    return mapped;
  });
}

export function assertChecksConsistentWithResultStatus(resultStatus, checks) {
  if (!CHECK_STATUSES.includes(resultStatus)) {
    fail('INVALID_RESULT_STATUS', `Unsupported result status: ${String(resultStatus)}`);
  }
  if (!Array.isArray(checks) || checks.length === 0) {
    fail('CHECKS_REQUIRED', 'At least one check is required.');
  }
  for (const check of checks) {
    if (!isPlainObject(check) || typeof check.result !== 'string' || check.result.length === 0) {
      fail('CHECK_RESULT_REQUIRED', 'Every mapped check must carry an explicit result.');
    }
  }
  if (resultStatus === 'passed'
    && checks.some((check) => check.result === 'failed' || check.result === 'needs_review')) {
    fail(
      'PASSED_RESULT_CONTRADICTS_CHECKS',
      'passed result is forbidden when any check is failed or needs_review.',
    );
  }
}

function requireNonNegativeDecimal(field, value) {
  if (typeof value !== 'string') {
    fail('INVALID_INVOICE_AMOUNT', `${field} must be a decimal string.`);
  }
  const text = value.trim();
  if (!DECIMAL_RE.test(text) || text.startsWith('-')) {
    fail('INVALID_INVOICE_AMOUNT', `${field} must be a non-negative decimal string.`);
  }
  return text;
}

function requireInvoiceNumber(value) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail('INVOICE_NUMBER_REQUIRED', 'invoice_number is required.');
  }
  const number = value.trim();
  if (number.length > 100) {
    fail('INVOICE_NUMBER_TOO_LONG', 'invoice_number exceeds 100 characters; rejected before persist.');
  }
  return number;
}

function selectVatRate(extracted) {
  const values = [];
  for (const line of extracted.lines || []) {
    const percent = line && line.taxCategory ? line.taxCategory.percent : null;
    if (percent !== null && percent !== undefined && String(percent).trim() !== '') {
      if (typeof percent !== 'string') {
        fail('INVALID_VAT_RATE', 'Line VAT rate must be a decimal string.');
      }
      values.push(percent.trim());
    }
  }
  if (values.length === 0) {
    for (const subtotal of extracted.taxSubtotals || []) {
      const percent = subtotal && subtotal.taxCategory ? subtotal.taxCategory.percent : null;
      if (percent !== null && percent !== undefined && String(percent).trim() !== '') {
        if (typeof percent !== 'string') {
          fail('INVALID_VAT_RATE', 'TaxSubtotal VAT rate must be a decimal string.');
        }
        values.push(percent.trim());
      }
    }
  }
  if (values.length === 0) {
    fail('VAT_RATE_REQUIRED', 'No declared VAT rate is available for the invoice row.');
  }

  let selectedMinor = null;
  let selectedValue = null;
  for (const value of values) {
    if (!DECIMAL_RE.test(value) || value.startsWith('-')) {
      fail('INVALID_VAT_RATE', `Invalid VAT rate: ${value}`);
    }
    const minor = decimalToMinor(value);
    if (minor === null) {
      fail('INVALID_VAT_RATE', `Invalid VAT rate: ${value}`);
    }
    if (selectedMinor === null) {
      selectedMinor = minor;
      selectedValue = value;
    } else if (minor !== selectedMinor) {
      fail('MIXED_VAT_RATES', 'Invoice contains multiple distinct VAT rates; refusing to select one silently.');
    }
  }
  return selectedValue;
}

export function toPersistInvoice(input) {
  const isResult = isPlainObject(input)
    && (Object.prototype.hasOwnProperty.call(input, 'extracted') || typeof input.status === 'string');

  if (isResult) {
    if (input.status === 'unsupported' || input.status === 'invalid_file') {
      return null;
    }
  }

  const extracted = isResult ? input.extracted : input;
  const metadata = isResult && isPlainObject(input.metadata) ? input.metadata : null;
  if (!isPlainObject(extracted)) {
    fail('EXTRACTED_REQUIRED', 'Supported result requires extracted invoice data.');
  }

  const legalTotals = extracted.legalTotals;
  if (!isPlainObject(legalTotals)) {
    fail('INVOICE_TOTALS_REQUIRED', 'extracted.legalTotals is required.');
  }

  const invoiceNumber = requireInvoiceNumber(extracted.invoiceNumber);
  const subtotal = requireNonNegativeDecimal('subtotal', legalTotals.taxExclusiveAmount);
  const total = requireNonNegativeDecimal('total', legalTotals.taxInclusiveAmount);
  const vatRate = selectVatRate(extracted);

  return {
    invoice_number: invoiceNumber,
    subtotal,
    vat_rate: vatRate,
    total,
    issue_date: extracted.issueDate ?? null,
    currency: extracted.currency ?? (metadata ? metadata.currency : null) ?? null,
    invoice_type: extracted.invoiceTypeCode ?? null,
    seller_name: extracted.seller ? extracted.seller.name ?? null : null,
    seller_vat: extracted.seller ? extracted.seller.vatNumber ?? null : null,
    buyer_name: extracted.buyer ? extracted.buyer.name ?? null : null,
    buyer_vat: extracted.buyer ? extracted.buyer.vatNumber ?? null : null,
    country_code: metadata ? metadata.countryCode ?? null : null,
  };
}

export function toPersistPayload(result) {
  if (!isPlainObject(result)) {
    fail('RESULT_OBJECT_REQUIRED', 'Engine result must be an object.');
  }
  if (!CHECK_STATUSES.includes(result.status)) {
    fail('INVALID_RESULT_STATUS', `Unsupported result status: ${String(result.status)}`);
  }

  const metadata = isPlainObject(result.metadata) ? result.metadata : {};
  if (typeof metadata.engineVersion !== 'string' || metadata.engineVersion.trim().length === 0) {
    fail('ENGINE_VERSION_REQUIRED', 'metadata.engineVersion is required.');
  }
  if (typeof metadata.ruleSetVersion !== 'string' || metadata.ruleSetVersion.trim().length === 0) {
    fail('RULE_SET_VERSION_REQUIRED', 'metadata.ruleSetVersion text is required; never infer integer 1.');
  }

  const checks = toPersistChecks(result.checks);
  assertChecksConsistentWithResultStatus(result.status, checks);
  const summary = isPlainObject(result.summary) ? result.summary : {};
  assertNoXmlContent(summary);

  const rejected = result.status === 'unsupported' || result.status === 'invalid_file';
  const invoice = rejected ? null : toPersistInvoice(result);

  return {
    result_status: result.status,
    engine_version: metadata.engineVersion.trim(),
    rule_set_version: metadata.ruleSetVersion.trim(),
    country_code: metadata.countryCode ?? null,
    currency: metadata.currency ?? null,
    checked_at: metadata.checkedAt ?? null,
    summary,
    checks,
    invoice,
  };
}

export function toPersistRpcArgs(result, { runId, report = null } = {}) {
  if (typeof runId !== 'string' || runId.trim().length === 0) {
    fail('RUN_ID_REQUIRED', 'runId is required to build persist_check_result RPC arguments.');
  }
  const payload = toPersistPayload(result);
  return {
    p_run_id: runId,
    p_result_status: payload.result_status,
    p_engine_version: payload.engine_version,
    p_rule_set_version: payload.rule_set_version,
    p_country_code: payload.country_code,
    p_currency: payload.currency,
    p_checked_at: payload.checked_at,
    p_summary: payload.summary,
    p_checks: payload.checks,
    p_invoice: payload.invoice,
    p_report: report,
  };
}
