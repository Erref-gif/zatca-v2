import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('QR page preserves the source check conditions and result text', async () => {
  const page = await readFile(resolve(root, 'app/qr/page.tsx'), 'utf8');
  for (const text of [
    'فحص رمز QR',
    'في الفواتير الحقيقية، رمز QR يحتوي على اسم البائع، الرقم الضريبي، التاريخ، الإجمالي، والضريبة. الصق محتوى QR هنا للتحقق.',
    'Seller: Example Store | VAT: 300000000000003 | Total: 115 | VAT Amount: 15',
    "value.includes('300')",
    "value.includes('VAT')",
    'محتوى QR ناقص: لازم يحتوي على الرقم الضريبي والضريبة.',
    'محتوى QR كامل: يحتوي على الرقم الضريبي والضريبة والإجمالي.',
  ]) assert.ok(page.includes(text), `QR page missing: ${text}`);
});
