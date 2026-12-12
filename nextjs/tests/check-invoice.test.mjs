import test from 'node:test';
import assert from 'node:assert/strict';
import { checkInvoice, SUPPORTED_COUNTRY } from '../lib/check-invoice.mjs';

test('accepts the original 100 + 15% = 115 example', () => {
  assert.deepEqual(checkInvoice(100, 15, 115), {
    status: 'passed',
    expectedTotal: 115,
  });
});

test('Saudi Arabia is the sole currently supported country parameter', () => {
  assert.equal(SUPPORTED_COUNTRY, 'Saudi Arabia');
  assert.deepEqual(checkInvoice(100, 15, 115, SUPPORTED_COUNTRY), {
    status: 'passed',
    expectedTotal: 115,
  });
});

test('unsupported countries are rejected before any tax check is applied', () => {
  assert.throws(() => checkInvoice(100, 15, 115, 'United Arab Emirates'), RangeError);
});

test('rejects a VAT rate different from 15%', () => {
  assert.deepEqual(checkInvoice(100, 5, 105), {
    status: 'rejected-vat',
    expectedTotal: 105,
  });
});

test('rejects totals that differ from the calculated total by more than one halala', () => {
  assert.deepEqual(checkInvoice(100, 15, 115.02), {
    status: 'rejected-total',
    expectedTotal: 115,
  });
});

test('accepts a total safely inside the original one-halala tolerance', () => {
  assert.deepEqual(checkInvoice(100, 15, 115.005), {
    status: 'passed',
    expectedTotal: 115,
  });
});

test('preserves the source page behavior at the floating-point one-halala boundary', () => {
  assert.deepEqual(checkInvoice(100, 15, 115.01), {
    status: 'rejected-total',
    expectedTotal: 115,
  });
});
