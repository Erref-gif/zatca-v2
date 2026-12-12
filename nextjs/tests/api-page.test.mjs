import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('API page preserves the source description and request/response examples', async () => {
  const page = await readFile(resolve(root, 'app/api/page.tsx'), 'utf8');
  for (const text of [
    'توثيق API للشريك التقني',
    'API للربط مع POS والمحاسبة',
    'الشريك اللي عندو نظام نقاط بيع أو محاسبة، يقدر يربط نظامو بمحركنا ملكيرة، بلا ما يدخل للموقع.',
    'POST /api/v1/check-invoice',
    '"subtotal": 100',
    '"vat_rate": 15',
    '"status": "PASSED"',
    'النسخة الكاملة للـ API تتوفر للشركاء بعد الاشتأنت.',
  ]) assert.ok(page.includes(text), `API page missing: ${text}`);
});
