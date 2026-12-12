import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('shared top bar shows fixed Saudi Arabia and Arabic placeholders only', async () => {
  const shell = await readFile(resolve(root, 'components/AppShell.tsx'), 'utf8');
  assert.match(shell, /aria-label="الدولة"[\s\S]*?<option value="Saudi Arabia">السعودية<\/option>/);
  assert.match(shell, /aria-label="اللغة"[\s\S]*?<option value="Arabic">العربية<\/option>/);
  assert.match(shell, /disabled/);
});
