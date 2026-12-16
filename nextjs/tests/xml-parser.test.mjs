import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  MAX_XML_BYTES,
  checkUblInvoice,
} from '../lib/xml/ubl.mjs';
import {
  decimalToMinor,
  formatMinor,
  multiplyToMinor,
  percentToBasisPoints,
  taxFromBasisPoints,
} from '../lib/xml/money.mjs';
import {
  toPersistChecks,
  toPersistInvoice,
  toPersistPayload,
} from '../lib/xml/to-persist.mjs';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const FORBIDDEN_CLAIMS = /معتمد|مقبول من ZATCA|مطابق لمتطلبات ZATCA|مضمون القبول/;

function fixture(name) {
  return readFileSync(join(FIXTURES, name));
}

function checkFixture(name) {
  return checkUblInvoice(fixture(name));
}

function checkCodes(result) {
  return result.checks.map((check) => check.code);
}

function failedCodes(result) {
  return result.checks
    .filter((check) => check.status === 'failed')
    .map((check) => check.code);
}

function hasWarning(result, code) {
  return result.warnings.some((warning) => warning.code === code);
}

test('100 net + 15% VAT + 115 total passes the initial check', () => {
  const result = checkFixture('valid-standard.xml');
  assert.equal(result.status, 'passed');
  assert.deepEqual(failedCodes(result), []);
  assert.equal(result.summary.computed.taxTotal, '15.00');
  assert.equal(result.summary.computed.taxInclusive, '115.00');
  assert.equal(result.summary.declared.payable, '115.00');
});

test('the extracted model exposes seller, buyer, line, and total data without UI coupling', () => {
  const result = checkFixture('valid-standard.xml');
  assert.equal(result.extracted.invoiceNumber, 'INV-STANDARD-001');
  assert.equal(result.extracted.currency, 'SAR');
  assert.equal(result.extracted.invoiceTypeCode, '388');
  assert.equal(result.extracted.seller.name, 'مؤسسة البائع التجريبية');
  assert.equal(result.extracted.seller.vatNumber, '300000000000003');
  assert.equal(result.extracted.buyer.name, 'مؤسسة المشتري التجريبية');
  assert.equal(result.extracted.lines.length, 1);
  assert.equal(result.extracted.lines[0].quantity, '1');
  assert.equal(result.extracted.lines[0].unitPrice, '100.00');
  assert.equal(result.extracted.lines[0].lineExtensionAmount, '100.00');
  assert.equal(result.extracted.lines[0].taxCategory.id, 'S');
  assert.equal(result.extracted.legalTotals.payableAmount, '115.00');
});

test('three lines are rounded per line and then summed without float drift', () => {
  const result = checkFixture('valid-three-lines.xml');
  assert.equal(result.status, 'passed');
  assert.equal(result.summary.lineCount, 3);
  assert.equal(result.extracted.lines.length, 3);
  // 15% of 25.50 is 3.825, rounded half-up to 3.83.
  assert.equal(result.extracted.lines[2].taxAmount, '3.83');
  assert.equal(result.summary.computed.taxTotal, '26.33');
  assert.equal(result.summary.computed.taxInclusive, '201.83');
});

test('a document-level discount of 10 reduces the taxable base before VAT', () => {
  const result = checkFixture('discount-10.xml');
  assert.equal(result.status, 'passed');
  assert.equal(result.extracted.documentDiscounts, '10.00');
  assert.equal(result.summary.computed.taxExclusive, '90.00');
  assert.equal(result.summary.computed.taxTotal, '13.50');
  assert.equal(result.summary.computed.payable, '103.50');
});

test('a document-level shipping charge of 10 increases the taxable base', () => {
  const result = checkFixture('shipping-10.xml');
  assert.equal(result.status, 'passed');
  assert.equal(result.extracted.shipping, '10.00');
  assert.equal(result.summary.computed.taxExclusive, '110.00');
  assert.equal(result.summary.computed.taxTotal, '16.50');
  assert.equal(result.summary.computed.payable, '126.50');
});

test('a line-level discount of 10 is checked against LineExtensionAmount', () => {
  const result = checkFixture('line-discount-10.xml');
  assert.equal(result.status, 'passed');
  assert.equal(result.extracted.lines[0].allowanceCharges.length, 1);
  assert.equal(result.extracted.lines[0].allowanceCharges[0].amount, '10.00');
  assert.equal(result.extracted.lines[0].lineExtensionAmount, '90.00');
  assert.equal(result.summary.computed.taxTotal, '13.50');
});

test('0% zero-rated export passes as a single tax category', () => {
  const result = checkFixture('zero-rated-export.xml');
  assert.equal(result.status, 'passed');
  assert.deepEqual(result.summary.taxCategoryIds, ['Z']);
  assert.equal(result.summary.computed.taxTotal, '0.00');
  assert.equal(result.summary.computed.taxInclusive, '100.00');
});

test('0% exempt supply passes as a single tax category', () => {
  const result = checkFixture('zero-rated-exempt.xml');
  assert.equal(result.status, 'passed');
  assert.deepEqual(result.summary.taxCategoryIds, ['E']);
  assert.equal(result.summary.computed.taxTotal, '0.00');
});

test('a wrong total of 110 instead of 115 is rejected-total and shows both amounts', () => {
  const result = checkFixture('wrong-total-110.xml');
  assert.equal(result.status, 'rejected-total');
  assert.ok(failedCodes(result).some((code) => code === 'TAX_INCLUSIVE'));
  assert.equal(result.summary.computed.taxInclusive, '115.00');
  assert.equal(result.summary.declared.taxInclusive, '110.00');
});

test('a wrong VAT of 10 instead of 15 is rejected-vat', () => {
  const result = checkFixture('wrong-tax-10.xml');
  assert.equal(result.status, 'rejected-vat');
  assert.ok(failedCodes(result).some((code) => code === 'TAX_TOTAL'));
  assert.ok(failedCodes(result).some((code) => code === 'TAX_SUBTOTAL'));
  assert.equal(result.summary.computed.taxTotal, '15.00');
  assert.equal(result.summary.declared.taxTotal, '10.00');
});

test('a missing seller VAT number needs review instead of a pass', () => {
  const result = checkFixture('missing-seller-vat.xml');
  assert.equal(result.status, 'needs_review');
  assert.equal(result.extracted.seller.vatNumber, null);
  assert.ok(hasWarning(result, 'SELLER_VAT'));
});

test('mixed 15% and 0% categories are never passed silently', () => {
  const result = checkFixture('mixed-categories.xml');
  assert.equal(result.status, 'needs_review');
  assert.deepEqual(result.summary.taxCategoryIds, ['S', 'Z']);
  assert.equal(result.summary.computed.taxTotal, '15.00');
  assert.equal(result.summary.computed.taxInclusive, '215.00');
});

test('a namespace prefix on the Invoice root is accepted when the URI is UBL 2.1', () => {
  const result = checkFixture('prefix-variant.xml');
  assert.equal(result.status, 'passed');
  assert.equal(result.extracted.buyer.vatNumber, '300000000000004');
  assert.equal(result.extracted.lines[0].quantity, '2');
  assert.equal(result.extracted.lines[0].unitPrice, '50.00');
});

test('a wrong root namespace URI is rejected even when the root is named Invoice', () => {
  const result = checkFixture('wrong-namespace.xml');
  assert.equal(result.status, 'invalid_file');
  assert.ok(failedCodes(result).some((code) => code === 'ROOT_NAMESPACE'));
});

test('malformed XML is an invalid file, not a rejected invoice', () => {
  const result = checkFixture('malformed.xml');
  assert.equal(result.status, 'invalid_file');
  assert.ok(failedCodes(result).some((code) => code === 'XML_WELL_FORMED'));
  const wellFormedCheck = result.checks.find((check) => check.code === 'XML_WELL_FORMED');
  assert.ok(wellFormedCheck);
  assert.equal(wellFormedCheck.status, 'failed');
  assert.equal(
    wellFormedCheck.message,
    'XML غير صالح بنيويًا. راجع إغلاق الوسوم وترتيبها ثم أعد المحاولة.',
  );
  assert.doesNotMatch(wellFormedCheck.message, /Invalid|found/);
  assert.equal(result.extracted, null);
});

test('DOCTYPE and ENTITY markup is rejected before parsing', () => {
  const result = checkFixture('doctype-entity.xml');
  assert.equal(result.status, 'invalid_file');
  assert.ok(failedCodes(result).some((code) => code === 'FILE_FORBIDDEN_MARKUP'));
  assert.equal(result.extracted, null);
});

test('a file larger than 5MB is rejected before parsing', () => {
  const oversized = Buffer.alloc(MAX_XML_BYTES + 1, 0x20);
  const result = checkUblInvoice(oversized);
  assert.equal(result.status, 'invalid_file');
  assert.ok(failedCodes(result).some((code) => code === 'FILE_SIZE'));
});

test('invalid UTF-8 bytes are rejected as an invalid file', () => {
  const result = checkUblInvoice(Uint8Array.from([0xc3, 0x28, 0x3c, 0x61]));
  assert.equal(result.status, 'invalid_file');
  assert.ok(failedCodes(result).some((code) => code === 'FILE_ENCODING'));
});

test('a PDF payload is rejected as an unsupported file type', () => {
  const pdf = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  const result = checkUblInvoice(pdf);
  assert.equal(result.status, 'invalid_file');
  assert.ok(failedCodes(result).some((code) => code === 'FILE_PRESENT'));
});

test('an absent or empty file is invalid rather than passed', () => {
  assert.equal(checkUblInvoice(null).status, 'invalid_file');
  assert.equal(checkUblInvoice('').status, 'invalid_file');
  assert.equal(checkUblInvoice('   ').status, 'invalid_file');
});

test('a CreditNote document is unsupported in this release', () => {
  const result = checkFixture('credit-note.xml');
  assert.equal(result.status, 'unsupported');
  assert.ok(failedCodes(result).some((code) => code === 'DOCUMENT_TYPE'));
  assert.ok(result.unsupportedReasons.length > 0);
});

test('a non-388 InvoiceTypeCode is unsupported', () => {
  const result = checkFixture('invoice-type-381.xml');
  assert.equal(result.status, 'unsupported');
  assert.ok(failedCodes(result).some((code) => code === 'INVOICE_TYPE_CODE'));
});

test('a non-SAR currency is unsupported and nothing is computed', () => {
  const result = checkFixture('usd-currency.xml');
  assert.equal(result.status, 'unsupported');
  assert.ok(failedCodes(result).some((code) => code === 'CURRENCY'));
  assert.equal(result.extracted, null);
});

test('a UTF-8 BOM is accepted and stripped', () => {
  const withBom = `\uFEFF${fixture('valid-standard.xml').toString('utf8')}`;
  const result = checkUblInvoice(withBom);
  assert.equal(result.status, 'passed');
  assert.equal(result.extracted.invoiceNumber, 'INV-STANDARD-001');
});

test('duplicate invoice numbers are data only; the parser does not deduplicate', () => {
  const first = checkFixture('valid-standard.xml');
  const second = checkFixture('valid-standard.xml');
  assert.equal(first.status, 'passed');
  assert.equal(second.status, 'passed');
  assert.equal(first.extracted.invoiceNumber, second.extracted.invoiceNumber);
  assert.equal(checkCodes(first).some((code) => code === 'DUPLICATE'),
    checkCodes(second).some((code) => code === 'DUPLICATE'));
});

test('a non-SAR TaxCurrencyCode is unsupported and can never pass', () => {
  const result = checkFixture('tax-currency-usd.xml');
  assert.notEqual(result.status, 'passed');
  assert.equal(result.status, 'unsupported');
  assert.ok(failedCodes(result).some((code) => code === 'TAX_CURRENCY'));
  assert.equal(result.extracted, null);
});

test('conflicting duplicate DocumentCurrencyCode values are invalid, not first-wins', () => {
  const result = checkFixture('duplicate-currency-conflict.xml');
  assert.notEqual(result.status, 'passed');
  assert.equal(result.status, 'invalid_file');
  assert.ok(failedCodes(result).some((code) => code === 'SCALAR_CONFLICT'));
  assert.equal(result.extracted, null);
});

test('conflicting duplicate InvoiceTypeCode values are invalid, not first-wins', () => {
  const result = checkFixture('duplicate-invoice-type-conflict.xml');
  assert.notEqual(result.status, 'passed');
  assert.equal(result.status, 'invalid_file');
  assert.ok(failedCodes(result).some((code) => code === 'SCALAR_CONFLICT'));
});

test('duplicate sensitive fields with the same value are accepted with an explicit warning', () => {
  const base = fixture('valid-standard.xml').toString('utf8');
  const duplicated = base.replace(
    '<cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>',
    '<cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode><cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>',
  );
  const result = checkUblInvoice(duplicated);
  assert.equal(result.status, 'passed');
  assert.ok(hasWarning(result, 'SCALAR_DUPLICATE'));
});

test('xsd:boolean ChargeIndicator values 1 and 0 are accepted', () => {
  const one = checkFixture('charge-indicator-1.xml');
  assert.equal(one.status, 'passed');
  assert.equal(one.extracted.shipping, '10.00');

  const zero = checkFixture('charge-indicator-0.xml');
  assert.equal(zero.status, 'passed');
  assert.equal(zero.extracted.documentDiscounts, '10.00');
});

test('a missing buyer makes a standard invoice need review instead of passing', () => {
  const result = checkFixture('missing-buyer.xml');
  assert.equal(result.status, 'needs_review');
  assert.ok(hasWarning(result, 'BUYER_PARTY'));
  assert.equal(result.extracted.buyer.name, null);
});

test('a missing TaxSubtotal requires review even when the tax total matches', () => {
  const result = checkFixture('missing-tax-subtotal.xml');
  assert.equal(result.status, 'needs_review');
  assert.ok(hasWarning(result, 'TAX_SUBTOTAL'));
  assert.equal(result.extracted.taxSubtotals.length, 0);
  assert.equal(result.summary.computed.taxTotal, '15.00');
});

test('every result carries extensible engine and rule metadata', () => {
  const passed = checkFixture('valid-standard.xml');
  assert.equal(passed.metadata.engine, 'fatoracheck-ubl');
  assert.match(passed.metadata.engineVersion, /^\d+\.\d+\.\d+$/);
  assert.equal(passed.metadata.ruleSetVersion, 'sa-ubl-2026.1');
  assert.equal(passed.metadata.countryCode, 'SA');
  assert.equal(passed.metadata.currency, 'SAR');
  assert.match(passed.metadata.checkedAt, /^\d{4}-\d{2}-\d{2}T/);

  const unsupported = checkFixture('tax-currency-usd.xml');
  assert.equal(unsupported.metadata.ruleSetVersion, 'sa-ubl-2026.1');
  assert.equal(unsupported.metadata.countryCode, 'SA');
});

test('no result message claims ZATCA approval or guaranteed acceptance', () => {
  const inputs = [
    'valid-standard.xml',
    'wrong-total-110.xml',
    'missing-seller-vat.xml',
    'credit-note.xml',
    'malformed.xml',
  ];
  for (const name of inputs) {
    const serialized = JSON.stringify(checkFixture(name));
    assert.doesNotMatch(serialized, FORBIDDEN_CLAIMS, name);
  }
});

test('the summary carries the preliminary-check disclaimer', () => {
  const result = checkFixture('valid-standard.xml');
  assert.match(result.summary.disclaimer, /فحص أولي وفق القواعد المطبقة/);
});

test('money helpers use integer minor units and explicit half-up rounding', () => {
  assert.equal(formatMinor(11500n), '115.00');
  assert.equal(decimalToMinor('25.505'), 2551n);
  assert.equal(decimalToMinor('25.504'), 2550n);
  assert.equal(multiplyToMinor('25.50', '1'), 2550n);
  assert.equal(percentToBasisPoints('15'), 1500n);
  assert.equal(percentToBasisPoints('0'), 0n);
  assert.equal(taxFromBasisPoints(10000n, 1500n), 1500n);
  assert.equal(taxFromBasisPoints(2550n, 1500n), 383n);
});

test('P0-A: passing engine result maps to explicit persist checks and flat invoice fields', () => {
  const result = checkFixture('valid-standard.xml');
  const payload = toPersistPayload(result);

  assert.equal(payload.result_status, 'passed');
  assert.equal(payload.rule_set_version, 'sa-ubl-2026.1');
  assert.notEqual(payload.rule_set_version, 1);
  assert.ok(payload.checks.length > 0);

  for (const check of payload.checks) {
    assert.ok(check.result === 'passed' || check.result === 'warning');
    assert.ok(check.severity === 'error' || check.severity === 'warning' || check.severity === 'info');
    assert.equal(typeof check.location, 'string');
    assert.ok(check.location.length > 0);
    assert.ok(check.details && typeof check.details === 'object' && !Array.isArray(check.details));
  }
  assert.equal(payload.checks.some((check) => check.result === 'failed' || check.result === 'needs_review'), false);

  const fileSize = payload.checks.find((check) => check.code === 'FILE_SIZE');
  assert.equal(fileSize.result, 'passed');
  assert.equal(fileSize.severity, 'info');
  assert.ok(fileSize.details.size > 0);

  assert.equal(payload.invoice.invoice_number, 'INV-STANDARD-001');
  assert.equal(payload.invoice.subtotal, '100.00');
  assert.equal(decimalToMinor(payload.invoice.vat_rate), 1500n);
  assert.equal(payload.invoice.total, '115.00');
  assert.match(payload.invoice.issue_date, /^\d{4}-\d{2}-\d{2}$/);
});

test('P0-A: missing check result is rejected and passed contradicts failed or empty checks', () => {
  assert.throws(
    () => toPersistChecks([{}]),
    (error) => error && error.code === 'CHECK_RESULT_REQUIRED',
  );
  const result = checkFixture('valid-standard.xml');
  assert.throws(
    () => toPersistPayload({ ...result, status: 'passed', checks: [{}] }),
    (error) => error && error.code === 'CHECK_RESULT_REQUIRED',
  );
  assert.throws(
    () => toPersistPayload({
      ...result,
      status: 'passed',
      checks: [{ code: 'X', status: 'failed', message: 'failed' }],
    }),
    (error) => error && error.code === 'PASSED_RESULT_CONTRADICTS_CHECKS',
  );
});

test('P0-A: duplicate checks across two invoice lines get distinct locations', () => {
  const original = fixture('valid-three-lines.xml').toString('utf8');
  let changed = 0;
  const mutated = original.replace(
    /(<cbc:InvoicedQuantity\b[^>]*>)([^<]*)(<\/cbc:InvoicedQuantity>)/g,
    (match, open, _value, close) => {
      if (changed >= 2) return match;
      changed += 1;
      return `${open}999${close}`;
    },
  );
  assert.equal(changed, 2);

  const result = checkUblInvoice(mutated);
  const engineFailures = result.checks.filter(
    (check) => check.code === 'LINE_EXTENSION' && check.status === 'failed',
  );
  assert.ok(engineFailures.length >= 2);

  const payload = toPersistPayload(result);
  const persisted = payload.checks.filter(
    (check) => check.code === 'LINE_EXTENSION' && check.result === 'failed',
  );
  assert.ok(persisted.length >= 2);
  assert.ok(persisted.some((check) => check.location === 'line:1'));
  assert.ok(persisted.some((check) => check.location === 'line:2'));
  const uniqueKeys = new Set(payload.checks.map((check) => `${check.code}\u0000${check.location}`));
  assert.equal(uniqueKeys.size, payload.checks.length);

  const fallback = toPersistChecks([
    { code: 'SAME_CODE', status: 'failed', message: 'first' },
    { code: 'SAME_CODE', status: 'failed', message: 'second' },
  ]);
  assert.equal(new Set(fallback.map((check) => check.location)).size, 2);
});

test('P0-A: invoice_number longer than 100 characters is rejected before persist', () => {
  const result = checkFixture('valid-standard.xml');
  const tooLong = {
    ...result,
    extracted: { ...result.extracted, invoiceNumber: 'A'.repeat(101) },
  };

  assert.throws(
    () => toPersistInvoice(tooLong),
    (error) => error && error.code === 'INVOICE_NUMBER_TOO_LONG',
  );
  assert.throws(
    () => toPersistPayload(tooLong),
    (error) => error && error.code === 'INVOICE_NUMBER_TOO_LONG',
  );
});

test('P0-A: mixed VAT rates are rejected instead of silently selecting one', () => {
  const mixed = checkFixture('mixed-categories.xml');
  assert.throws(
    () => toPersistPayload(mixed),
    (error) => error && error.code === 'MIXED_VAT_RATES',
  );

  const standard = checkFixture('valid-standard.xml');
  assert.equal(decimalToMinor(toPersistInvoice(standard).vat_rate), 1500n);
});

test('P0-A: XML content in details or summary is rejected while short text is allowed', () => {
  assert.throws(
    () => toPersistChecks([{
      code: 'X',
      status: 'passed',
      message: 'ok',
      details: { note: '<?xml version="1.0"?>' },
    }]),
    (error) => error && error.code === 'XML_CONTENT_FORBIDDEN',
  );

  const longXml = `<invoice>${'a'.repeat(600)}</invoice>`;
  assert.throws(
    () => toPersistChecks([{
      code: 'X',
      status: 'passed',
      message: 'ok',
      details: { note: longXml },
    }]),
    (error) => error && error.code === 'XML_CONTENT_FORBIDDEN',
  );

  assert.doesNotThrow(() => toPersistChecks([{
    code: 'X',
    status: 'passed',
    message: 'ok',
    details: { note: '<short>' },
  }]));

  const result = checkFixture('valid-standard.xml');
  assert.throws(
    () => toPersistPayload({
      ...result,
      summary: { ...result.summary, note: '<?xml version="1.0"?>' },
    }),
    (error) => error && error.code === 'XML_CONTENT_FORBIDDEN',
  );
});
