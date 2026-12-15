import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function readInvoicePage() {
  return readFile(resolve(root, 'app/invoice/page.tsx'), 'utf8');
}

test('invoice detail no longer embeds demo INV-001 data or browser storage', async () => {
  const page = await readInvoicePage();

  for (const removed of [
    'INV-001',
    '09 ديسمبر 2026',
    '300123456700003',
    'لا يوجد إجراء - الفاتورة مقبولة',
    'مطابقة لمتطلبات هيئة الزكاة والضريبة والجمارك',
    'تحميل تقرير PDF',
  ]) {
    assert.ok(!page.includes(removed), `invoice page still contains demo content: ${removed}`);
  }

  assert.doesNotMatch(page, /localStorage|sessionStorage/);
});

test('invoice detail reads a saved invoice from Supabase scoped to the current organization', async () => {
  const page = await readInvoicePage();

  for (const text of [
    "from('invoices')",
    ".eq('id', invoiceId)",
    ".eq('organization_id', membership.organization_id)",
    'maybeSingle()',
    'isUuid',
    'جاري تحميل الفاتورة من قاعدة البيانات...',
    '{invoice.invoice_number}',
    'invoice.subtotal',
    'invoice.vat_rate',
    'invoice.total',
    'تاريخ الإدخال (وليس تاريخ الفاتورة)',
    'غير متوفر',
    '/report?id=${invoice.id}',
  ]) {
    assert.ok(page.includes(text), `invoice page missing: ${text}`);
  }
});

test('invoice detail shows a missing-invoice state instead of a fabricated record', async () => {
  const page = await readInvoicePage();

  for (const text of [
    'if (!invoiceId)',
    'if (!isUuid(invoiceId))',
    'setNotFound(true)',
    'الفاتورة غير موجودة',
    'لم نجد فاتورة بهذا المعرف مرتبطة بمكتبك الحالي.',
    'فحص فاتورة جديدة',
  ]) {
    assert.ok(page.includes(text), `invoice page missing not-found handling: ${text}`);
  }
});

test('invoice detail describes an initial arithmetic check, not ZATCA approval or XML verification', async () => {
  const page = await readInvoicePage();

  for (const text of [
    'فحص حسابي أولي',
    'INITIAL_CHECK_SCOPE',
    'getComplianceView',
    'أداة خاصة لفحص الفواتير وليست خدمة رسمية من هيئة الزكاة والضريبة والجمارك',
  ]) {
    assert.ok(page.includes(text), `invoice page missing honest scope wording: ${text}`);
  }

  assert.doesNotMatch(page, /معتمد/);
  assert.doesNotMatch(page, /ZATCA/i);
  assert.doesNotMatch(page, /مطابق(ة)? لمتطلبات/);
});

test('invoice detail rechecks stored values and never forces a passed status', async () => {
  const page = await readInvoicePage();

  assert.ok(page.includes('runInitialCheck'), 'recheck must recalculate from stored values');
  assert.doesNotMatch(page, /compliance_status:\s*'passed'/);
  assert.ok(page.includes('invoice_checks'), 'recheck notice must state what is not persisted');
  assert.ok(page.includes('ليس لديك صلاحية لتنفيذ هذا الإجراء.'));
  assert.ok(page.includes('hasWriteRole'));
});
