import { checkInvoice, SUPPORTED_COUNTRY } from '../lib/check-invoice.mjs';

// Test cases specified in Task 2
const tests = [
  { id: 'INV-001', subtotal: 100, vatRate: 15, total: 115, expected: 'passed' },
  { id: 'INV-002', subtotal: 100, vatRate: 15, total: 120, expected: 'rejected-total' },
  { id: 'INV-003', subtotal: 100, vatRate: 10, total: 110, expected: 'rejected-vat' },
];

console.log('Running deterministic invoice checks for:', SUPPORTED_COUNTRY);
for (const test of tests) {
  const result = checkInvoice(test.subtotal, test.vatRate, test.total, SUPPORTED_COUNTRY);
  console.log(`Invoice ${test.id}: status = ${result.status} (Expected: ${test.expected}) -> ${result.status === test.expected ? 'PASS' : 'FAIL'}`);
}
