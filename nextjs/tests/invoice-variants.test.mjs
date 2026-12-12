import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

for (const [slug, expectedText] of [
  ['invoice-002', [
    'فاتورة INV-002', 'شركة الأفق للخدمات', '300987654300005', '10% - غير صحيحة',
    'الإجمالي الصحيح يجب أن يكون 230.00 ر.س.', 'صحح الإجمالي إلى 115.00 ريال، ثم أعد الفحص',
  ]],
  ['invoice-003', [
    'فاتورة INV-003', 'شركة الواحة للتوريد', 'غير موجود - ناقص', '575.00 ر.س',
    'الرقم الضريبي للبائع ناقص.', 'أضف رقما ضريبيا مكونا من 15 رقما يبدأ وينتهي بالرقم 3، ثم أعد الفحص',
  ]],
]) {
  test(`${slug} preserves the original invoice facts and correction text`, async () => {
    const page = await readFile(resolve(root, `app/${slug}/page.tsx`), 'utf8');
    for (const text of expectedText) assert.ok(page.includes(text), `${slug} missing: ${text}`);
  });
}
