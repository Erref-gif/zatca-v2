import test from 'node:test';
import assert from 'node:assert/strict';
import {
  XML_CHECK_SCOPE,
  XML_UPLOAD_MAX_BYTES,
  XML_UPLOAD_MIME_TYPES,
  buildXmlIdempotencyKey,
  describeXmlError,
  extractErrorCode,
  formatFileSize,
  getCheckResultLabel,
  getXmlResultView,
  normalizeUploadResponse,
  normalizeXmlMime,
  parseStartCheckRun,
  readInvokeError,
  sha256Hex,
  validateXmlUpload,
} from '../lib/xml/upload-client.mjs';

function file(overrides = {}) {
  return { name: 'invoice.xml', size: 128, type: 'application/xml', ...overrides };
}

test('validateXmlUpload accepts XML files and empty MIME from some browsers', () => {
  assert.deepEqual(validateXmlUpload(file()), { ok: true, code: null, message: '' });
  assert.equal(validateXmlUpload(file({ type: 'text/xml' })).ok, true);
  assert.equal(validateXmlUpload(file({ type: 'application/xml; charset=utf-8' })).ok, true);
  assert.equal(validateXmlUpload(file({ type: '' })).ok, true);
  assert.equal(validateXmlUpload(file({ name: 'INVOICE.XML' })).ok, true);
  assert.equal(XML_UPLOAD_MAX_BYTES, 5 * 1024 * 1024);
  assert.deepEqual([...XML_UPLOAD_MIME_TYPES], ['application/xml', 'text/xml']);
});

test('validateXmlUpload rejects missing, empty, oversized, wrong-extension, and wrong-MIME files', () => {
  assert.equal(validateXmlUpload(null).code, 'INVALID_FILE');
  assert.equal(validateXmlUpload(file({ name: '' })).code, 'INVALID_FILENAME');
  assert.equal(validateXmlUpload(file({ name: `${'a'.repeat(252)}.xml` })).code, 'INVALID_FILENAME');
  assert.equal(validateXmlUpload(file({ name: 'invoice.pdf' })).code, 'INVALID_EXTENSION');
  assert.equal(validateXmlUpload(file({ size: 0 })).code, 'INVALID_FILE_SIZE');
  assert.equal(validateXmlUpload(file({ size: XML_UPLOAD_MAX_BYTES + 1 })).code, 'INVALID_FILE_SIZE');
  assert.equal(validateXmlUpload(file({ type: 'application/pdf' })).code, 'INVALID_MIME_TYPE');
});

test('normalizeXmlMime strips parameters and normalizes case', () => {
  assert.equal(normalizeXmlMime('Application/XML; charset=utf-8'), 'application/xml');
  assert.equal(normalizeXmlMime(' text/xml '), 'text/xml');
  assert.equal(normalizeXmlMime(null), '');
});

test('sha256Hex matches the standard SHA-256 digest', async () => {
  const bytes = new TextEncoder().encode('abc');
  assert.equal(
    await sha256Hex(bytes),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
  assert.equal(
    await sha256Hex(new Uint8Array([0x61, 0x62, 0x63])),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});

test('buildXmlIdempotencyKey is deterministic, bounded, and supports an explicit new-run nonce', () => {
  const clientId = '33333333-3333-4333-8333-333333333333';
  const sha = 'a'.repeat(64);
  const first = buildXmlIdempotencyKey(clientId, sha);
  const second = buildXmlIdempotencyKey(clientId, sha);
  assert.equal(first, second);
  assert.match(first, /^xml:/);
  assert.ok(first.length <= 200);
  assert.notEqual(first, buildXmlIdempotencyKey(clientId, sha, 'retry-1'));
  assert.ok(buildXmlIdempotencyKey('x'.repeat(300), sha).length <= 200);
});

test('parseStartCheckRun accepts array and object RPC shapes and rejects empty rows', () => {
  const row = {
    out_run_id: '44444444-4444-4444-8444-444444444444',
    out_run_status: 'received',
    out_result_status: null,
    out_created: true,
  };
  assert.deepEqual(parseStartCheckRun([row]), {
    runId: row.out_run_id,
    runStatus: 'received',
    resultStatus: null,
    created: true,
  });
  assert.equal(parseStartCheckRun(row).runId, row.out_run_id);
  assert.equal(parseStartCheckRun([]), null);
  assert.equal(parseStartCheckRun({}), null);
  assert.equal(parseStartCheckRun(null), null);
});

test('normalizeUploadResponse keeps only a valid success response', () => {
  const normalized = normalizeUploadResponse({
    ok: true,
    idempotent: true,
    run_id: 'run-1',
    organization_id: 'org-1',
    file_id: 'file-1',
    invoice_id: 'invoice-1',
    result_status: 'passed',
    sha256: 'a'.repeat(64),
    storage_bucket: 'invoice-xml-private',
    storage_path: 'org/org-1/runs/run-1/a.xml',
    upload_status: 'uploaded',
    status: 'completed',
  });
  assert.equal(normalized.ok, true);
  assert.equal(normalized.idempotent, true);
  assert.equal(normalized.runId, 'run-1');
  assert.equal(normalized.invoiceId, 'invoice-1');
  assert.equal(normalized.resultStatus, 'passed');
  assert.equal(normalized.storageBucket, 'invoice-xml-private');

  assert.equal(normalizeUploadResponse({ ok: false }), null);
  assert.equal(normalizeUploadResponse(null), null);
});

test('extractErrorCode finds Supabase/Postgres tokens in error fields', () => {
  assert.equal(extractErrorCode({ code: 'PGRST202', message: 'missing' }), 'PGRST202');
  assert.equal(extractErrorCode({ message: 'FORBIDDEN_OR_CLIENT_NOT_FOUND' }), 'FORBIDDEN_OR_CLIENT_NOT_FOUND');
  assert.equal(extractErrorCode({ details: 'RUN_SHA256_MISMATCH' }), 'RUN_SHA256_MISMATCH');
  assert.equal(extractErrorCode(null), '');
});

test('readInvokeError reads the Edge Function JSON body from error.context', async () => {
  const response = new Response(
    JSON.stringify({ ok: false, error: 'PERSIST_FAILED', run_status: 'cleanup_required' }),
    { status: 503, headers: { 'content-type': 'application/json' } },
  );
  const result = await readInvokeError({ name: 'FunctionsHttpError', context: response });
  assert.equal(result.code, 'PERSIST_FAILED');
  assert.equal(result.payload.run_status, 'cleanup_required');

  const network = await readInvokeError({ name: 'FunctionsFetchError' });
  assert.equal(network.code, 'FunctionsFetchError');
  assert.equal(network.payload, null);
});

test('describeXmlError returns actionable Arabic messages and cleanup fallback', () => {
  assert.match(describeXmlError('FORBIDDEN'), /صلاحية/);
  assert.match(describeXmlError('42501'), /صلاحية/);
  assert.match(describeXmlError('PGRST301'), /الجلسة/);
  assert.match(describeXmlError('RUN_SHA256_MISMATCH'), /تغيّر محتوى الملف/);
  assert.match(describeXmlError('PGRST202'), /migration/);
  assert.match(describeXmlError('start_check_run not found'), /migration/);
  assert.match(describeXmlError('SHA256_UNAVAILABLE'), /SHA-256/);
  assert.match(
    describeXmlError('UNKNOWN', { run_status: 'cleanup_required' }),
    /تنظيف/,
  );
  assert.match(describeXmlError('NOPE'), /تعذر إكمال فحص الملف/);
});

test('describeXmlError links to the saved invoice when ACTIVE_OBJECT_EXISTS includes invoice_id', () => {
  assert.equal(
    describeXmlError('ACTIVE_OBJECT_EXISTS', { invoice_id: 'invoice-123' }),
    'هذا الملف محفوظ مسبقًا في المكتب لفحص آخر. افتح الفاتورة المحفوظة أو استخدم ملفًا مختلفًا.',
  );
});

test('describeXmlError explains that no invoice exists when ACTIVE_OBJECT_EXISTS has no invoice_id', () => {
  assert.equal(
    describeXmlError('ACTIVE_OBJECT_EXISTS', { invoice_id: null }),
    'هذا الملف محفوظ مسبقًا في المكتب لفحص آخر، ولم تُنشأ منه فاتورة. استخدم ملفًا مختلفًا.',
  );
  assert.equal(
    describeXmlError('ACTIVE_OBJECT_EXISTS'),
    'هذا الملف محفوظ مسبقًا في المكتب لفحص آخر، ولم تُنشأ منه فاتورة. استخدم ملفًا مختلفًا.',
  );
});

test('getXmlResultView covers every supported result and the unknown fallback', () => {
  for (const status of [
    'passed',
    'rejected-total',
    'rejected-vat',
    'needs_review',
    'unsupported',
    'invalid_file',
  ]) {
    const view = getXmlResultView(status);
    assert.ok(view.label.length > 0, status);
    assert.ok(view.note.length > 0, status);
    assert.ok(view.tone === 'ok' || view.tone === 'warn', status);
  }
  assert.equal(getXmlResultView('passed').tone, 'ok');
  assert.equal(getXmlResultView('unknown-status').tone, 'warn');
  assert.match(XML_CHECK_SCOPE, /اعتمادًا حكوميًا/);
});

test('getCheckResultLabel and formatFileSize are stable UI helpers', () => {
  assert.equal(getCheckResultLabel('passed'), 'ناجح');
  assert.equal(getCheckResultLabel('failed'), 'فاشل');
  assert.equal(getCheckResultLabel('warning'), 'تحذير');
  assert.equal(getCheckResultLabel('needs_review'), 'يحتاج مراجعة');
  assert.equal(getCheckResultLabel('not_applicable'), 'غير مطبق');
  assert.equal(getCheckResultLabel('other'), 'غير معروف');

  assert.equal(formatFileSize(512), '512 بايت');
  assert.equal(formatFileSize(2048), '2.0 كيلوبايت');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.00 ميجابايت');
  assert.equal(formatFileSize(-1), '—');
});
