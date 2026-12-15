import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CHECK_POLICY } from '../lib/check-policy.mjs';
import { parseMoneyInput, runInitialCheck } from '../lib/initial-check.mjs';
import {
  INITIAL_CHECK_SCOPE,
  buildActionRequired,
  getComplianceView,
  hasWriteRole,
} from '../lib/check-presentation.mjs';

test('100 + 15% + 115 is arithmetically sound', () => {
  const result = runInitialCheck({ subtotal: 100, vatRate: 15, total: 115 });
  assert.deepEqual(result, {
    status: 'passed',
    expectedTotal: 115,
    expectedTax: 15,
    vatMatches: true,
    totalMatches: true,
  });
});

test('a wrong total stays rejected and reports the expected total', () => {
  const result = runInitialCheck({ subtotal: 100, vatRate: 15, total: 110 });
  assert.equal(result.status, 'rejected-total');
  assert.equal(result.expectedTotal, 115);
});

test('a non-policy VAT rate is rejected with the policy-based expected total', () => {
  const result = runInitialCheck({ subtotal: 100, vatRate: 10, total: 110 });
  assert.equal(result.status, 'rejected-vat');
  assert.equal(result.expectedTotal, 115);
});

test('the action text contains the expected total and never claims government approval', () => {
  const wrongTotal = runInitialCheck({ subtotal: 100, vatRate: 15, total: 110 });
  const action = buildActionRequired(wrongTotal);
  assert.match(action, /115\.00/);
  assert.doesNotMatch(action, /ZATCA|معتمد|هيئة/);
  assert.equal(buildActionRequired(runInitialCheck({ subtotal: 100, vatRate: 15, total: 115 })), null);
});

test('money input rejects negatives, malformed values, and more than two decimals', () => {
  assert.equal(parseMoneyInput('100'), 100);
  assert.equal(parseMoneyInput('115.50'), 115.5);
  assert.equal(parseMoneyInput(''), null);
  assert.equal(parseMoneyInput('-5'), null);
  assert.equal(parseMoneyInput('10.005'), null);
  assert.equal(parseMoneyInput('abc'), null);
  assert.equal(parseMoneyInput(Number.NaN), null);
});

test('presentation labels describe an initial arithmetic result, not ZATCA approval', () => {
  const view = getComplianceView('passed');
  assert.equal(view.tone, 'ok');
  assert.doesNotMatch(view.label, /معتمد|ZATCA/);
  assert.match(INITIAL_CHECK_SCOPE, /فحص حسابي أولي/);
  assert.match(INITIAL_CHECK_SCOPE, /ليس اعتمادًا حكوميًا أو تحققًا من XML/);
  assert.match(INITIAL_CHECK_SCOPE, /\.$/);
});

test('only owner and accountant have write access', () => {
  assert.equal(hasWriteRole('owner'), true);
  assert.equal(hasWriteRole('accountant'), true);
  assert.equal(hasWriteRole('viewer'), false);
  assert.equal(hasWriteRole(undefined), false);
});

test('the check policy is configuration and does not hardcode a currency in the calculation', () => {
  const custom = runInitialCheck({
    subtotal: 200,
    vatRate: 5,
    total: 210,
    policy: { ...DEFAULT_CHECK_POLICY, vatRate: 5, currency: 'AED' },
  });
  assert.equal(custom.status, 'passed');
  assert.equal(custom.expectedTotal, 210);
});
