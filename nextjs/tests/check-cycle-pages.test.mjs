import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function read(relativePath) {
  return readFile(resolve(root, relativePath), 'utf8');
}

test('the sidebar check link opens /check instead of the marketing root', async () => {
  const shell = await read('components/AppShell.tsx');
  assert.match(shell, /label: 'فحص فاتورة', href: '\/check'/);
});

test('the check page saves manual invoices through Supabase and blocks viewers', async () => {
  const page = await read('app/check/page.tsx');
  assert.match(page, /from\('invoices'\)/);
  assert.match(page, /\.insert\(/);
  assert.match(page, /compliance_status/);
  assert.match(page, /processing_status/);
  assert.match(page, /owner|accountant|hasWriteRole/);
  assert.match(page, /ليس لديك صلاحية لتنفيذ هذا الإجراء\./);
  assert.match(page, /INITIAL_CHECK_SCOPE/);
  assert.match(page, /هذا الفحص الحسابي اليدوي مستقل عن فحص XML/);
  assert.doesNotMatch(page, /localStorage|sessionStorage/);
  assert.doesNotMatch(page, /service_role/);
});

test('the check page sends XML through start_check_run and the upload-xml Edge Function', async () => {
  const page = await read('app/check/page.tsx');
  assert.match(page, /start_check_run/);
  assert.match(page, /functions\.invoke\('upload-xml'/);
  assert.match(page, /sha256Hex/);
  assert.match(page, /buildXmlIdempotencyKey/);
  assert.match(page, /XML_UPLOAD_MIME_TYPES/);
  assert.match(page, /XML_CHECK_SCOPE/);
  assert.match(page, /getXmlResultView/);
  assert.match(page, /invoice_checks/);
  assert.match(page, /idempotent/);
  assert.match(page, /xmlNewRunAllowed/);
  assert.doesNotMatch(page, /localStorage|sessionStorage/);
  assert.doesNotMatch(page, /service_role/);
  assert.doesNotMatch(page, /mark_cleanup_required|storage_missing_verified/);
});

test('the check page links XML duplicates to the saved invoice and blocks a new-run loop', async () => {
  const page = await read('app/check/page.tsx');
  assert.match(page, /const \[xmlDuplicateInvoiceId, setXmlDuplicateInvoiceId\] = useState<string \| null>\(null\)/);
  assert.match(page, /\/invoice\?id=\$\{encodeURIComponent\(xmlDuplicateInvoiceId\)\}/);
  assert.match(page, /فتح الفاتورة المحفوظة ←/);
  assert.match(page, /if \(code === 'ACTIVE_OBJECT_EXISTS'\) \{\s*setXmlNewRunAllowed\(false\);/);
});

test('invoice details and report read persisted invoices, not demo storage', async () => {
  for (const page of ['app/invoice/page.tsx', 'app/report/page.tsx']) {
    const source = await read(page);
    assert.match(source, /from\('invoices'\)/, `${page} must read invoices`);
    assert.match(source, /organization_id/, `${page} must scope by organization`);
    assert.doesNotMatch(source, /localStorage|sessionStorage/, `${page} must not use browser storage`);
    assert.doesNotMatch(source, /INV-001/, `${page} must not use demo invoice numbers`);
  }
});

test('the report shows real saved values and states its limits', async () => {
  const page = await read('app/report/page.tsx');
  assert.match(page, /invoice\.subtotal/);
  assert.match(page, /invoice\.vat_rate/);
  assert.match(page, /invoice\.total/);
  assert.match(page, /invoice_checks/);
  assert.match(page, /INITIAL_CHECK_SCOPE/);
  assert.doesNotMatch(page, /100\.00 ريال|15\.00 ريال \(مطابق\)|115\.00 ريال/);
});

test('recheck recalculates stored values and does not force a passed status', async () => {
  for (const page of ['app/dashboard/page.tsx', 'app/invoice/page.tsx']) {
    const source = await read(page);
    assert.match(source, /runInitialCheck/, `${page} must recalculate`);
    assert.doesNotMatch(source, /compliance_status:\s*'passed'/, `${page} must not force passed`);
  }
});
