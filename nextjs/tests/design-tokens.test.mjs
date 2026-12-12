import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const approvedColors = [
  '#0B1F3A', '#10B981', '#FFFFFF', '#F8FAFC', '#E2E8F0', '#334155', '#64748B',
  '#059669', '#ECFDF5', '#DC2626', '#FEF2F2', '#D97706', '#FFFBEB', '#2563EB', '#EFF6FF',
];

test('the design token module is the sole source of the approved color palette', async () => {
  const tokens = await readFile(resolve(root, 'design-tokens.ts'), 'utf8');
  const stylesheet = await readFile(resolve(root, 'app/globals.css'), 'utf8');
  const layout = await readFile(resolve(root, 'app/layout.tsx'), 'utf8');

  for (const color of approvedColors) assert.ok(tokens.includes(color), `missing token ${color}`);
  assert.match(layout, /cssColorVariables/);
  assert.doesNotMatch(stylesheet, /#[\da-f]{3,8}\b|\brgb\(|\bhsl\(/i);
  assert.doesNotMatch(stylesheet, /color-mix\(/i);
  assert.match(stylesheet, /var\(--color-/);
});

test('index uses success tokens for the successful result and confirmation label', async () => {
  const page = await readFile(resolve(root, 'app/page.tsx'), 'utf8');
  const stylesheet = await readFile(resolve(root, 'app/globals.css'), 'utf8');

  assert.match(page, /تم الفحص/);
  assert.match(page, /مقبولة/);
  assert.match(stylesheet, /\.button-success/);
  assert.match(stylesheet, /\.result\.passed/);
});
