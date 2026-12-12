import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('partner page preserves the source brief, feature list, and CTA', async () => {
  const page = await readFile(resolve(root, 'app/partner/page.tsx'), 'utf8');
  for (const text of [
    'للعرض على الشريك • Partner Brief',
    'لوحة تشغيل لمكاتب المحاسبة',
    'ليس برنامجا آخر للفوترة.',
    'ماذا يقدم المنتج؟',
    'فحص XML و QR',
    'تقرير PDF يحمل شعار الشريك',
    'واجهة برمجية API',
    'لماذا يثق الشريك به؟',
    'لماذا يدفع الشريك كل شهر؟',
    'تجربة الفحص مجانا ←',
  ]) assert.ok(page.includes(text), `partner page missing: ${text}`);
});
