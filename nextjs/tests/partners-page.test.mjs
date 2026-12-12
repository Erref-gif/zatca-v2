import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('partners page preserves the original partner records and labels', async () => {
  const page = await readFile(resolve(root, 'app/partners/page.tsx'), 'utf8');
  for (const text of [
    'Partner-01 - شركة النور للتجارة',
    'شريك معتمد، يخدم 3 زبائن في الرياض وجدة.',
    '5 فواتير',
    '20%',
    'Partner-02 - مؤسسة الهدف',
    'في الانتظار',
    '0 زبائن',
    '0 فواتير',
    'بانتظار التفعيل',
    'FatoraCheck - نسخة الشركاء - 2026',
  ]) assert.ok(page.includes(text), `partners page missing: ${text}`);
});
