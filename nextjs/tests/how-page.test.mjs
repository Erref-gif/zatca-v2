import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('how page preserves its original three steps and trust statement', async () => {
  const page = await readFile(resolve(root, 'app/how/page.tsx'), 'utf8');
  for (const text of [
    'كيف يعمل النظام؟',
    'في 3 خطوات فقط، بدون تدريب، بدون تعقيد.',
    'أدخل بيانات الفاتورة',
    'المبلغ قبل الضريبة، نسبة الضريبة، والإجمالي. لا تحتاج لأي معلومة أخرى.',
    'المحرك يفحص تلقائيا',
    'يتحقق من نسبة الضريبة 15%، ومن صحة الإجمالي، ومن وجود الرقم الضريبي المكون من 15 رقم.',
    'النتيجة فورا',
    'لماذا يثق به الشريك؟',
    'كل قبول مبني على قواعد هيئة الزكاة والضريبة والجمارك، وليس على تخمين.',
  ]) assert.ok(page.includes(text), `how page missing: ${text}`);
});
