import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('invoice page preserves INV-001 details and original acceptance copy', async () => {
  const page = await readFile(resolve(root, 'app/invoice/page.tsx'), 'utf8');
  for (const text of [
    'فاتورة INV-001',
    'صادرة بتاريخ 09 ديسمبر 2026 - الرياض',
    '300123456700003',
    '100.00 ر.س',
    '15.00 ر.س',
    'الفاتورة مطابقة لمتطلبات هيئة الزكاة والضريبة والجمارك. نسبة الضريبة صحيحة، الإجمالي صحيح، والرقم الضريبي موجود.',
    'لا يوجد إجراء - الفاتورة مقبولة',
    'تحميل تقرير PDF',
    'FatoraCheck - نسخة الشركاء - 2026',
  ]) assert.ok(page.includes(text), `invoice page missing: ${text}`);
  assert.doesNotMatch(page, /أداة خاصة لفحص الفواتير/);
});
