import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import ts from 'typescript';

const sqlUrl = new URL('../supabase/migrations/0002_xml_check_runs_draft.sql', import.meta.url);
const edgeUrl = new URL('../supabase/functions/upload-xml/index.ts', import.meta.url);
const sqlSource = readFileSync(sqlUrl, 'utf8');
const edgeSource = readFileSync(edgeUrl, 'utf8');

const ublUrl = new URL('../lib/xml/ubl.mjs', import.meta.url).href;
const toPersistUrl = new URL('../lib/xml/to-persist.mjs', import.meta.url).href;
const edgeForTest = edgeSource
  .replaceAll("'../../../lib/xml/ubl.mjs'", `'${ublUrl}'`)
  .replaceAll("'../../../lib/xml/to-persist.mjs'", `'${toPersistUrl}'`);

const edgeJs = ts.transpileModule(edgeForTest, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const edgeModule = await import(`data:text/javascript;base64,${Buffer.from(edgeJs).toString('base64')}`);
const { handleUploadRequest, BUCKET } = edgeModule;

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG_ID = '22222222-2222-4222-8222-222222222222';
const CLIENT_ID = '33333333-3333-4333-8333-333333333333';
const RUN_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_RUN_ID = '88888888-8888-4888-8888-888888888888';
const OWNER_USER_ID = '55555555-5555-4555-8555-555555555555';
const VIEWER_USER_ID = '66666666-6666-4666-8666-666666666666';
const OUTSIDER_USER_ID = '77777777-7777-4777-8777-777777777777';

const OWNER_TOKEN = 'owner-jwt-token';
const VIEWER_TOKEN = 'viewer-jwt-token';
const OUTSIDER_TOKEN = 'outsider-jwt-token';

const SERVICE_KEY = 'test-service-role-key-not-real';
const ANON_KEY = 'test-anon-key';
const ENV = {
  SUPABASE_URL: 'https://project.supabase.test',
  SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
};

const validXmlBytes = new Uint8Array(
  readFileSync(new URL('./fixtures/valid-standard.xml', import.meta.url)),
);

function sha256HexNode(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function bodyBytes(body) {
  if (body instanceof Uint8Array) return new Uint8Array(body);
  if (body instanceof ArrayBuffer) return new Uint8Array(body.slice(0));
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength));
  }
  if (typeof body === 'string') return new TextEncoder().encode(body);
  return new Uint8Array(0);
}

function parseEqFilter(value) {
  if (typeof value !== 'string') return { op: 'none', value: null };
  if (value.startsWith('eq.')) return { op: 'eq', value: value.slice(3) };
  if (value.startsWith('neq.')) return { op: 'neq', value: value.slice(3) };
  if (value.startsWith('is.')) return { op: 'is', value: value.slice(3) };
  return { op: 'none', value: null };
}

function createHarness(options = {}) {
  const state = {
    usersByToken: new Map([
      [OWNER_TOKEN, OWNER_USER_ID],
      [VIEWER_TOKEN, VIEWER_USER_ID],
      [OUTSIDER_TOKEN, OUTSIDER_USER_ID],
    ]),
    memberships: options.memberships ?? [
      { organization_id: ORG_ID, user_id: OWNER_USER_ID, role: 'owner' },
      { organization_id: ORG_ID, user_id: VIEWER_USER_ID, role: 'viewer' },
      { organization_id: OTHER_ORG_ID, user_id: OUTSIDER_USER_ID, role: 'owner' },
    ],
    runs: [
      {
        id: RUN_ID,
        organization_id: ORG_ID,
        client_id: CLIENT_ID,
        sha256: null,
        run_status: 'received',
        result_status: null,
        error_code: null,
        ...(options.runOverrides ?? {}),
      },
    ],
    files: [...(options.invoiceFiles ?? [])],
    objects: new Map(),
    uploadCalls: [],
    deleteCalls: [],
    persistCalls: [],
    completeCleanupCalls: [],
    invoices: [],
    invoiceChecks: [],
    reports: [],
    runStatusHistory: ['received'],
    nextFileId: 1,
    nextInvoiceId: 1,
    nextCheckId: 1,
    nextReportId: 1,
    uploadFails: Boolean(options.uploadFails),
    corruptUpload: Boolean(options.corruptUpload),
    corruptFirstDownload: Boolean(options.corruptFirstDownload),
    downloadMimeType: options.downloadMimeType ?? null,
    objectGetCalls: [],
    dropAfterUpload: Boolean(options.dropAfterUpload),
    persistFails: Boolean(options.persistFails),
    failMissingGet: Boolean(options.failMissingGet),
  };

  const fetchImpl = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers ?? {});
    const path = decodeURIComponent(url.pathname);

    if (url.pathname === '/auth/v1/user') {
      const auth = headers.get('authorization') ?? '';
      const token = auth.replace(/^Bearer\s+/i, '').trim();
      const userId = state.usersByToken.get(token);
      if (!userId || headers.get('apikey') !== ANON_KEY) {
        return jsonResponse({ error: 'unauthorized' }, 401);
      }
      return jsonResponse({ id: userId });
    }

    if (url.pathname === '/rest/v1/xml_check_runs' && method === 'GET') {
      const idFilter = url.searchParams.get('id') ?? '';
      const id = idFilter.startsWith('eq.') ? idFilter.slice(3) : '';
      return jsonResponse(state.runs.filter((run) => run.id === id));
    }

    if (url.pathname === '/rest/v1/xml_check_runs' && method === 'PATCH') {
      const idFilter = url.searchParams.get('id') ?? '';
      const id = idFilter.startsWith('eq.') ? idFilter.slice(3) : '';
      const patch = JSON.parse(String(init.body ?? '{}'));
      state.runs = state.runs.map((run) => {
        if (run.id !== id) return run;
        const next = { ...run, ...patch };
        if (patch.run_status && patch.run_status !== run.run_status) {
          state.runStatusHistory.push(patch.run_status);
        }
        return next;
      });
      return new Response(null, { status: 204 });
    }

    if (url.pathname === '/rest/v1/organization_members' && method === 'GET') {
      const orgFilter = url.searchParams.get('organization_id') ?? '';
      const userFilter = url.searchParams.get('user_id') ?? '';
      const orgId = orgFilter.startsWith('eq.') ? orgFilter.slice(3) : '';
      const userId = userFilter.startsWith('eq.') ? userFilter.slice(3) : '';
      return jsonResponse(
        state.memberships
          .filter((member) => member.organization_id === orgId && member.user_id === userId)
          .map((member) => ({ role: member.role })),
      );
    }

    if (url.pathname === '/rest/v1/invoice_files' && method === 'GET') {
      let rows = state.files.slice();
      for (const [key, raw] of url.searchParams.entries()) {
        if (key === 'select' || key === 'limit' || key === 'offset' || key === 'order') continue;
        const filter = parseEqFilter(raw);
        if (filter.op === 'eq') {
          rows = rows.filter((row) => String(row[key] ?? '') === filter.value);
        } else if (filter.op === 'neq') {
          rows = rows.filter((row) => String(row[key] ?? '') !== filter.value);
        } else if (filter.op === 'is' && filter.value === 'null') {
          rows = rows.filter((row) => row[key] == null);
        }
      }
      const limit = url.searchParams.get('limit');
      if (limit) rows = rows.slice(0, Number(limit));
      return jsonResponse(rows);
    }

    if (url.pathname === '/rest/v1/invoice_files' && method === 'POST') {
      const body = JSON.parse(String(init.body));
      const row = { ...body, id: `file-row-${state.nextFileId++}`, deleted_at: body.deleted_at ?? null };
      state.files.push(row);
      return jsonResponse([row], 201);
    }

    if (url.pathname === '/rest/v1/invoice_files' && method === 'DELETE') {
      const idFilter = url.searchParams.get('id') ?? '';
      const id = idFilter.startsWith('eq.') ? idFilter.slice(3) : '';
      state.files = state.files.filter((file) => file.id !== id);
      return new Response(null, { status: 204 });
    }

    if (url.pathname === '/rest/v1/invoice_files' && method === 'PATCH') {
      const idFilter = url.searchParams.get('id') ?? '';
      const id = idFilter.startsWith('eq.') ? idFilter.slice(3) : '';
      const patch = JSON.parse(String(init.body));
      state.files = state.files.map((file) => (file.id === id ? { ...file, ...patch } : file));
      return new Response(null, { status: 204 });
    }

    if (url.pathname === '/rest/v1/rpc/persist_check_result' && method === 'POST') {
      const body = JSON.parse(String(init.body));
      state.persistCalls.push(body);
      if (state.persistFails) {
        return jsonResponse({ message: 'PERSIST_FAILED' }, 500);
      }
      const run = state.runs.find((item) => item.id === body.p_run_id);
      if (!run) return jsonResponse({ message: 'RUN_NOT_FOUND' }, 404);
      if (!['received', 'validating'].includes(run.run_status)) {
        return jsonResponse({ message: 'INVALID_RUN_STATE' }, 400);
      }

      const rejected = body.p_result_status === 'unsupported' || body.p_result_status === 'invalid_file';
      if (rejected) {
        if (body.p_invoice != null || body.p_report != null) {
          return jsonResponse({ message: 'NO_INVOICE_OR_REPORT_FOR_REJECTED_FILE' }, 400);
        }
      } else {
        if (!body.p_invoice || !body.p_report) {
          return jsonResponse({ message: 'INVOICE_OR_REPORT_REQUIRED' }, 400);
        }
        if (!run.sha256) {
          return jsonResponse({ message: 'SUPPORTED_RESULT_REQUIRES_SHA256' }, 400);
        }
        const uploaded = state.files.find(
          (file) => file.organization_id === run.organization_id
            && file.run_id === run.id
            && file.sha256 === run.sha256
            && file.deleted_at == null
            && file.upload_status === 'uploaded',
        );
        if (!uploaded) {
          return jsonResponse({ message: 'SUPPORTED_RESULT_REQUIRES_UPLOADED_FILE' }, 400);
        }
        const invoice = {
          id: `invoice-${state.nextInvoiceId++}`,
          organization_id: run.organization_id,
          client_id: run.client_id,
          invoice_number: body.p_invoice.invoice_number,
          subtotal: body.p_invoice.subtotal,
          vat_rate: body.p_invoice.vat_rate,
          total: body.p_invoice.total,
          source: 'xml',
          run_id: run.id,
          compliance_status: body.p_result_status,
          currency: body.p_currency,
        };
        state.invoices.push(invoice);
        state.files = state.files.map((file) => (
          file.run_id === run.id && file.invoice_id == null
            ? { ...file, invoice_id: invoice.id }
            : file
        ));
      }

      const linkedInvoice = state.invoices.find((invoice) => invoice.run_id === run.id) ?? null;
      for (const check of body.p_checks ?? []) {
        state.invoiceChecks.push({
          id: `check-${state.nextCheckId++}`,
          run_id: run.id,
          invoice_id: linkedInvoice?.id ?? null,
          ...check,
        });
      }
      if (body.p_report != null) {
        state.reports.push({
          id: `report-${state.nextReportId++}`,
          run_id: run.id,
          invoice_id: linkedInvoice?.id ?? null,
          ...body.p_report,
        });
      }

      Object.assign(run, {
        run_status: 'completed',
        result_status: body.p_result_status,
        error_code: null,
        engine_version: body.p_engine_version,
        rule_set_version: body.p_rule_set_version,
        currency: body.p_currency,
        checked_at: body.p_checked_at,
        completed_at: new Date().toISOString(),
      });
      state.runStatusHistory.push('completed');
      return new Response(null, { status: 204 });
    }

    if (url.pathname === '/rest/v1/rpc/complete_cleanup' && method === 'POST') {
      const body = JSON.parse(String(init.body));
      state.completeCleanupCalls.push(body);
      if (body.p_storage_missing_verified !== true) {
        return jsonResponse({ message: 'CLEANUP_DELETION_NOT_VERIFIED' }, 400);
      }
      const run = state.runs.find((item) => item.id === body.p_run_id);
      if (!run) return jsonResponse({ message: 'RUN_NOT_FOUND' }, 404);
      if (run.run_status !== 'cleanup_required') {
        return jsonResponse({ message: 'RUN_NOT_IN_CLEANUP' }, 400);
      }
      const runFiles = state.files.filter(
        (file) => file.run_id === run.id && file.deleted_at == null && file.storage_bucket != null,
      );
      for (const file of runFiles) {
        const shared = state.files.some(
          (other) => other.id !== file.id
            && other.storage_bucket === file.storage_bucket
            && other.storage_path === file.storage_path
            && other.deleted_at == null,
        );
        if (shared) {
          return jsonResponse({ message: 'SHARED_OBJECT_CLEANUP_FORBIDDEN' }, 400);
        }
      }
      run.run_status = 'failed';
      if (typeof body.p_error_code === 'string' && body.p_error_code.trim().length > 0) {
        run.error_code = body.p_error_code.trim();
      }
      state.runStatusHistory.push('failed');
      const now = new Date().toISOString();
      state.files = state.files.map((file) => (
        file.run_id === run.id && file.upload_status !== 'deleted'
          ? { ...file, upload_status: 'deleted', deleted_at: now }
          : file
      ));
      return new Response(null, { status: 204 });
    }

    if (url.pathname === `/storage/v1/object/list/${BUCKET}` && method === 'POST') {
      const body = JSON.parse(String(init.body));
      const prefix = `${body.prefix ?? ''}/`;
      const search = String(body.search ?? '');
      const items = [];
      for (const [objectPath, object] of state.objects.entries()) {
        if (!objectPath.startsWith(prefix)) continue;
        const name = objectPath.slice(prefix.length);
        if (search && !name.includes(search)) continue;
        items.push({
          name,
          metadata: {
            size: object.bytes.length,
            mimetype: object.mimeType,
          },
        });
      }
      return jsonResponse(items);
    }

    const storagePrefix = `/storage/v1/object/${BUCKET}/`;
    if (url.pathname.startsWith(storagePrefix)) {
      const objectPath = path.slice(storagePrefix.length);

      if (method === 'POST') {
        state.uploadCalls.push(objectPath);
        if (state.uploadFails) {
          return jsonResponse({ error: 'upload failed' }, 500);
        }
        const bytes = bodyBytes(init.body);
        if (state.corruptUpload && bytes.length > 0) {
          bytes[0] = bytes[0] ^ 0xff;
        }
        if (!state.dropAfterUpload) {
          state.objects.set(objectPath, {
            bytes,
            mimeType: headers.get('content-type') ?? 'application/octet-stream',
          });
        }
        return jsonResponse({ Key: `${BUCKET}/${objectPath}` }, 200);
      }

      if (method === 'GET') {
        const object = state.objects.get(objectPath);
        if (!object) {
          if (state.failMissingGet) {
            return jsonResponse({ error: 'internal' }, 500);
          }
          return jsonResponse({ error: 'not_found', statusCode: '404' }, 404);
        }
        state.objectGetCalls.push(objectPath);
        let responseBytes = object.bytes;
        if (
          state.corruptFirstDownload
          && state.objectGetCalls.filter((path) => path === objectPath).length === 1
        ) {
          responseBytes = new Uint8Array(object.bytes);
          if (responseBytes.length > 0) {
            responseBytes[0] = responseBytes[0] ^ 0xff;
          }
        }
        return new Response(responseBytes, {
          status: 200,
          headers: {
            'content-type': state.downloadMimeType ?? object.mimeType,
            'content-length': String(responseBytes.length),
          },
        });
      }

      if (method === 'DELETE') {
        state.deleteCalls.push(objectPath);
        state.objects.delete(objectPath);
        return new Response(null, { status: 200 });
      }
    }

    throw new Error(`Unhandled mock request: ${method} ${url.pathname}`);
  };

  return { state, fetchImpl, env: ENV };
}

function buildUploadRequest({
  token = OWNER_TOKEN,
  runId = RUN_ID,
  bytes = new TextEncoder().encode('<Invoice/>'),
  mimeType = 'application/xml',
  filename = 'invoice.xml',
  extraFields = {},
  origin = null,
} = {}) {
  const form = new FormData();
  form.append('run_id', runId);
  form.append('file', new Blob([bytes], { type: mimeType }), filename);
  for (const [key, value] of Object.entries(extraFields)) {
    form.append(key, String(value));
  }
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (origin) headers.origin = origin;
  return new Request('https://edge.test/upload-xml', {
    method: 'POST',
    headers,
    body: form,
  });
}

function buildOptionsRequest({ origin, method = 'POST' } = {}) {
  const headers = {
    'access-control-request-method': method,
    'access-control-request-headers': 'authorization, x-client-info, apikey, content-type',
  };
  if (origin) headers.origin = origin;
  return new Request('https://edge.test/upload-xml', {
    method: 'OPTIONS',
    headers,
  });
}

function countingFetch(harness) {
  const counter = { calls: 0 };
  const fetchImpl = (...args) => {
    counter.calls += 1;
    return harness.fetchImpl(...args);
  };
  return { counter, fetchImpl };
}

function functionBody(name) {
  const start = sqlSource.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `missing function ${name}`);
  const end = sqlSource.indexOf('$function$;', start);
  assert.ok(end > start, `missing function end for ${name}`);
  return sqlSource.slice(start, end);
}

test('P0-B2-1 SQL: server-only RPCs reject authenticated and require service_role', () => {
  const signatures = {
    persist_check_result: 'uuid, uuid, uuid, text, text, text, text, text, timestamptz, jsonb, jsonb, jsonb, jsonb',
    complete_cleanup: 'uuid, uuid, uuid, text, boolean',
  };

  for (const [name, signature] of Object.entries(signatures)) {
    const body = functionBody(name);
    assert.match(
      sqlSource,
      new RegExp(`revoke all on function public\\.${name}\\(${signature.replaceAll(' ', '\\s*').replaceAll(',', '\\s*,\\s*')}\\) from public, anon, authenticated;`),
    );
    assert.match(
      sqlSource,
      new RegExp(`grant execute on function public\\.${name}\\(${signature.replaceAll(' ', '\\s*').replaceAll(',', '\\s*,\\s*')}\\) to service_role;`),
    );
    assert.doesNotMatch(
      sqlSource,
      new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated;`),
    );
    assert.match(body, /NOT_SERVER_ONLY/);
    assert.match(body, /p_organization_id/);
    assert.match(body, /p_actor_user_id/);
    assert.match(body, /organization_members/);
    assert.doesNotMatch(body, /auth\.uid\(\)/);
  }
});

test('P0-B2-2 SQL/Edge contract: deletion requires server-verified 404 proof, shared refs block deletion, and Edge has no moves/partial writes', () => {
  const cleanupBody = functionBody('complete_cleanup');
  assert.match(cleanupBody, /p_storage_missing_verified is not true/);
  assert.match(cleanupBody, /CLEANUP_DELETION_NOT_VERIFIED/);
  assert.match(cleanupBody, /SHARED_OBJECT_CLEANUP_FORBIDDEN/);
  assert.match(cleanupBody, /upload_status = 'deleted'/);
  assert.match(cleanupBody, /deleted_at = timezone\('utc'::text, now\(\)\)/);

  assert.match(edgeSource, /from '\.\.\/\.\.\/\.\.\/lib\/xml\/ubl\.mjs'/);
  assert.match(edgeSource, /from '\.\.\/\.\.\/\.\.\/lib\/xml\/to-persist\.mjs'/);
  assert.match(edgeSource, /checkUblInvoice\(verifiedBytes\)/);
  assert.match(edgeSource, /toPersistPayload\(/);
  assert.match(edgeSource, /toPersistRpcArgs\(/);
  assert.match(edgeSource, /rpc\/persist_check_result/);
  assert.match(edgeSource, /rpc\/complete_cleanup/);
  assert.match(edgeSource, /p_storage_missing_verified: true/);
  assert.match(edgeSource, /verifyObjectAbsent/);
  assert.match(edgeSource, /response\.status === 404/);
  assert.doesNotMatch(edgeSource, /\/storage\/v1\/object\/move|\/object\/move|\/move\b/);
  assert.doesNotMatch(edgeSource, /rest\/v1\/(invoices|invoice_checks|reports)/);

  assert.match(edgeSource, /ALLOWED_ORIGINS/);
  assert.doesNotMatch(edgeSource, /access-control-allow-origin['"]?\s*:\s*['"]\*/i);
});

test('P0-B2-1 Edge: viewer and other-organization callers are rejected with no upload', async () => {
  const bytes = new TextEncoder().encode('<Invoice/>');

  const viewerHarness = createHarness();
  const viewerRes = await handleUploadRequest(
    buildUploadRequest({ token: VIEWER_TOKEN, bytes }),
    viewerHarness.env,
    viewerHarness.fetchImpl,
  );
  assert.equal(viewerRes.status, 403);
  assert.equal((await viewerRes.json()).error, 'FORBIDDEN');
  assert.equal(viewerHarness.state.uploadCalls.length, 0);
  assert.equal(viewerHarness.state.files.length, 0);
  assert.equal(viewerHarness.state.objects.size, 0);

  const outsiderHarness = createHarness();
  const outsiderRes = await handleUploadRequest(
    buildUploadRequest({ token: OUTSIDER_TOKEN, bytes }),
    outsiderHarness.env,
    outsiderHarness.fetchImpl,
  );
  assert.equal(outsiderRes.status, 403);
  assert.equal((await outsiderRes.json()).error, 'FORBIDDEN');
  assert.equal(outsiderHarness.state.uploadCalls.length, 0);
  assert.equal(outsiderHarness.state.files.length, 0);
  assert.equal(outsiderHarness.state.objects.size, 0);
});

test('P0-B2-1 Edge: mismatched run SHA is rejected before upload and creates no pending row', async () => {
  const fileBytes = new TextEncoder().encode('<Invoice/>');
  const otherSha = sha256HexNode(new TextEncoder().encode('<Other/>'));
  const harness = createHarness({ runOverrides: { sha256: otherSha } });

  const response = await handleUploadRequest(
    buildUploadRequest({ bytes: fileBytes }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, 'RUN_SHA256_MISMATCH');
  assert.equal(harness.state.uploadCalls.length, 0);
  assert.equal(harness.state.files.length, 0);
  assert.equal(harness.state.objects.size, 0);
});

test('P0-B2-1 Edge: an active object for the same organization and SHA is rejected', async () => {
  const fileBytes = new TextEncoder().encode('<Invoice/>');
  const sha = sha256HexNode(fileBytes);
  const harness = createHarness({
    invoiceFiles: [
      {
        id: 'existing-file',
        organization_id: ORG_ID,
        sha256: sha,
        storage_path: `org/${ORG_ID}/runs/${RUN_ID}/${sha}.xml`,
        upload_status: 'uploaded',
        invoice_id: 'known-invoice-1',
        deleted_at: null,
      },
    ],
  });

  const response = await handleUploadRequest(
    buildUploadRequest({ bytes: fileBytes }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.error, 'ACTIVE_OBJECT_EXISTS');
  assert.equal(body.invoice_id, 'known-invoice-1');
  assert.equal(body.file_id, 'existing-file');
  assert.equal(body.run_status, 'failed');
  assert.equal(harness.state.runs[0].run_status, 'failed');
  assert.equal(harness.state.runs[0].error_code, 'ACTIVE_OBJECT_EXISTS');
  assert.equal(harness.state.uploadCalls.length, 0);
  assert.equal(harness.state.files.length, 1);
  assert.equal(harness.state.objects.size, 0);
});

test('P0-B2-1 Edge: an existing storage object at the same path fails the run with null invoice and file details', async () => {
  const fileBytes = new TextEncoder().encode('<Invoice/>');
  const sha = sha256HexNode(fileBytes);
  const expectedPath = `org/${ORG_ID}/runs/${RUN_ID}/${sha}.xml`;
  const harness = createHarness();
  harness.state.objects.set(expectedPath, {
    bytes: fileBytes,
    mimeType: 'application/xml',
  });

  const response = await handleUploadRequest(
    buildUploadRequest({ bytes: fileBytes }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.error, 'ACTIVE_OBJECT_EXISTS');
  assert.equal(body.invoice_id, null);
  assert.equal(body.file_id, null);
  assert.equal(body.run_status, 'failed');
  assert.equal(harness.state.runs[0].run_status, 'failed');
  assert.equal(harness.state.runs[0].error_code, 'ACTIVE_OBJECT_EXISTS');
  assert.equal(harness.state.uploadCalls.length, 0);
  assert.equal(harness.state.files.length, 0);
  assert.equal(harness.state.objects.size, 1);
});

test('P0-B2-1 Edge: upload failure creates no pending row and no object', async () => {
  const harness = createHarness({ uploadFails: true });
  const response = await handleUploadRequest(
    buildUploadRequest(),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, 'UPLOAD_FAILED');
  assert.equal(harness.state.uploadCalls.length, 1);
  assert.equal(harness.state.files.length, 0);
  assert.equal(harness.state.objects.size, 0);
});

test('P0-B2-1 Edge: verification mismatch deletes the uploaded object and removes pending row', async () => {
  const bytes = new TextEncoder().encode('<Invoice/>');
  const sha = sha256HexNode(bytes);
  const expectedPath = `org/${ORG_ID}/runs/${RUN_ID}/${sha}.xml`;
  const harness = createHarness({ corruptUpload: true });

  const response = await handleUploadRequest(
    buildUploadRequest({ bytes }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(response.status, 422);
  assert.equal((await response.json()).error, 'VERIFICATION_FAILED');
  assert.equal(harness.state.objectGetCalls.length, 2);
  assert.deepEqual(harness.state.deleteCalls, [expectedPath]);
  assert.equal(harness.state.objects.size, 0);
  assert.equal(harness.state.files.length, 0);
});

test('P0-B2-2 Edge: a first verification GET with different bytes of the same size is retried once and succeeds', async () => {
  const sha = sha256HexNode(validXmlBytes);
  const expectedPath = `org/${ORG_ID}/runs/${RUN_ID}/${sha}.xml`;
  const harness = createHarness({ corruptFirstDownload: true });

  const response = await handleUploadRequest(
    buildUploadRequest({ bytes: validXmlBytes }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.result_status, 'passed');
  assert.equal(body.sha256, sha);
  assert.equal(harness.state.objectGetCalls.length, 2);
  assert.deepEqual(harness.state.objectGetCalls, [expectedPath, expectedPath]);
  assert.equal(harness.state.objects.has(expectedPath), true);
  assert.equal(harness.state.files.length, 1);
  assert.equal(harness.state.files[0].upload_status, 'uploaded');
  assert.equal(harness.state.invoices.length, 1);
  assert.equal(harness.state.completeCleanupCalls.length, 0);
});

test('P0-B2-2 Edge: verification download returning text/plain with the correct bytes still succeeds', async () => {
  const sha = sha256HexNode(validXmlBytes);
  const expectedPath = `org/${ORG_ID}/runs/${RUN_ID}/${sha}.xml`;
  const harness = createHarness({ downloadMimeType: 'text/plain' });

  const response = await handleUploadRequest(
    buildUploadRequest({ bytes: validXmlBytes, mimeType: 'text/xml' }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.result_status, 'passed');
  assert.equal(body.sha256, sha);
  assert.equal(body.mime_type, 'text/xml');
  assert.equal(harness.state.objects.has(expectedPath), true);
  assert.equal(harness.state.files.length, 1);
  assert.equal(harness.state.files[0].upload_status, 'uploaded');
  assert.equal(harness.state.completeCleanupCalls.length, 0);
});

test('P0-B2-1 Edge: missing object after upload is cleaned up and leaves no pending row', async () => {
  const bytes = new TextEncoder().encode('<Invoice/>');
  const sha = sha256HexNode(bytes);
  const expectedPath = `org/${ORG_ID}/runs/${RUN_ID}/${sha}.xml`;
  const harness = createHarness({ dropAfterUpload: true });

  const response = await handleUploadRequest(
    buildUploadRequest({ bytes }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(response.status, 422);
  assert.equal((await response.json()).error, 'VERIFICATION_FAILED');
  assert.deepEqual(harness.state.deleteCalls, [expectedPath]);
  assert.equal(harness.state.objects.size, 0);
  assert.equal(harness.state.files.length, 0);
});

test('P0-B2-2 Edge: verified XML is checked server-side and persisted with invoice, checks, report, and linked file', async () => {
  const sha = sha256HexNode(validXmlBytes);
  const expectedPath = `org/${ORG_ID}/runs/${RUN_ID}/${sha}.xml`;
  const harness = createHarness();

  const response = await handleUploadRequest(
    buildUploadRequest({ bytes: validXmlBytes }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.idempotent, false);
  assert.equal(body.result_status, 'passed');
  assert.equal(body.sha256, sha);
  assert.equal(body.storage_bucket, BUCKET);
  assert.equal(body.storage_path, expectedPath);
  assert.equal(body.upload_status, 'uploaded');
  assert.ok(body.invoice_id);

  const run = harness.state.runs[0];
  assert.equal(run.run_status, 'completed');
  assert.equal(run.result_status, 'passed');
  assert.equal(run.sha256, sha);

  assert.equal(harness.state.invoices.length, 1);
  assert.equal(harness.state.invoices[0].compliance_status, 'passed');
  assert.equal(harness.state.invoices[0].source, 'xml');
  assert.equal(harness.state.invoices[0].run_id, RUN_ID);
  assert.equal(harness.state.reports.length, 1);
  assert.equal(harness.state.reports[0].rule_set_version_text, 'sa-ubl-2026.1');
  assert.ok(harness.state.invoiceChecks.length > 0);
  assert.equal(harness.state.invoiceChecks.every((check) => check.run_id === RUN_ID), true);

  assert.equal(harness.state.files.length, 1);
  assert.equal(harness.state.files[0].upload_status, 'uploaded');
  assert.equal(harness.state.files[0].invoice_id, harness.state.invoices[0].id);
  assert.equal(harness.state.files.some((file) => file.upload_status === 'pending'), false);
  assert.equal(harness.state.objects.has(expectedPath), true);

  assert.equal(harness.state.persistCalls.length, 1);
  assert.equal(harness.state.persistCalls[0].p_organization_id, ORG_ID);
  assert.equal(harness.state.persistCalls[0].p_actor_user_id, OWNER_USER_ID);
  assert.equal(harness.state.persistCalls[0].p_result_status, 'passed');
  assert.ok(harness.state.persistCalls[0].p_invoice);
  assert.ok(harness.state.persistCalls[0].p_report);
  assert.equal(harness.state.completeCleanupCalls.length, 0);

  const rawResponse = JSON.stringify(body);
  assert.equal(rawResponse.includes(SERVICE_KEY), false);
  assert.equal(rawResponse.includes(OWNER_TOKEN), false);
  assert.equal(rawResponse.includes('service_role'), false);
});

test('P0-B2-2 Edge: resending the same run_id and sha256 is idempotent and creates no second run, invoice, report, or upload', async () => {
  const sha = sha256HexNode(validXmlBytes);
  const harness = createHarness();

  const first = await handleUploadRequest(
    buildUploadRequest({ bytes: validXmlBytes }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(first.status, 201);
  const firstBody = await first.json();

  const snapshot = {
    runs: harness.state.runs.length,
    files: harness.state.files.length,
    invoices: harness.state.invoices.length,
    checks: harness.state.invoiceChecks.length,
    reports: harness.state.reports.length,
    uploads: harness.state.uploadCalls.length,
    persists: harness.state.persistCalls.length,
  };

  const second = await handleUploadRequest(
    buildUploadRequest({ bytes: validXmlBytes }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(second.status, 200);
  const secondBody = await second.json();
  assert.equal(secondBody.ok, true);
  assert.equal(secondBody.idempotent, true);
  assert.equal(secondBody.run_id, RUN_ID);
  assert.equal(secondBody.result_status, 'passed');
  assert.equal(secondBody.sha256, sha);
  assert.equal(secondBody.invoice_id, firstBody.invoice_id);
  assert.equal(secondBody.upload_status, 'uploaded');

  assert.equal(harness.state.runs.length, snapshot.runs);
  assert.equal(harness.state.files.length, snapshot.files);
  assert.equal(harness.state.invoices.length, snapshot.invoices);
  assert.equal(harness.state.invoiceChecks.length, snapshot.checks);
  assert.equal(harness.state.reports.length, snapshot.reports);
  assert.equal(harness.state.uploadCalls.length, snapshot.uploads);
  assert.equal(harness.state.persistCalls.length, snapshot.persists);
});

test('P0-B2-2 Edge: persistence failure enters cleanup_required, deletes after server 404 proof, and becomes failed/deleted with no partial rows', async () => {
  const sha = sha256HexNode(validXmlBytes);
  const expectedPath = `org/${ORG_ID}/runs/${RUN_ID}/${sha}.xml`;
  const harness = createHarness({ persistFails: true });

  const response = await handleUploadRequest(
    buildUploadRequest({ bytes: validXmlBytes }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.equal(body.error, 'PERSIST_FAILED');
  assert.equal(body.run_status, 'failed');
  assert.equal(body.upload_status, 'deleted');
  assert.equal(body.cleanup, 'completed');

  const run = harness.state.runs[0];
  assert.equal(run.run_status, 'failed');
  assert.equal(run.error_code, 'PERSIST_FAILED');
  assert.equal(run.result_status, null);
  const cleanupIndex = harness.state.runStatusHistory.indexOf('cleanup_required');
  const failedIndex = harness.state.runStatusHistory.indexOf('failed');
  assert.ok(cleanupIndex >= 0);
  assert.ok(failedIndex > cleanupIndex);

  assert.equal(harness.state.files.length, 1);
  assert.equal(harness.state.files[0].upload_status, 'deleted');
  assert.ok(harness.state.files[0].deleted_at);
  assert.equal(harness.state.files.some((file) => file.upload_status === 'pending'), false);
  assert.deepEqual(harness.state.deleteCalls, [expectedPath]);
  assert.equal(harness.state.objects.has(expectedPath), false);
  assert.equal(harness.state.completeCleanupCalls.length, 1);
  assert.equal(harness.state.completeCleanupCalls[0].p_organization_id, ORG_ID);
  assert.equal(harness.state.completeCleanupCalls[0].p_actor_user_id, OWNER_USER_ID);
  assert.equal(harness.state.completeCleanupCalls[0].p_storage_missing_verified, true);

  assert.equal(harness.state.invoices.length, 0);
  assert.equal(harness.state.invoiceChecks.length, 0);
  assert.equal(harness.state.reports.length, 0);
});

test('P0-B2-2 Edge: a shared object with another live reference is not deleted and stays cleanup_required', async () => {
  const sha = sha256HexNode(validXmlBytes);
  const expectedPath = `org/${ORG_ID}/runs/${RUN_ID}/${sha}.xml`;
  const sharedRow = {
    id: 'shared-live-file',
    organization_id: OTHER_ORG_ID,
    run_id: OTHER_RUN_ID,
    sha256: 'a'.repeat(64),
    storage_bucket: BUCKET,
    storage_path: expectedPath,
    upload_status: 'uploaded',
    deleted_at: null,
  };
  const harness = createHarness({ persistFails: true, invoiceFiles: [sharedRow] });

  const response = await handleUploadRequest(
    buildUploadRequest({ bytes: validXmlBytes }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.equal(body.error, 'PERSIST_FAILED');
  assert.equal(body.run_status, 'cleanup_required');
  assert.equal(body.upload_status, 'cleanup_required');
  assert.equal(body.cleanup_error, 'SHARED_OBJECT_CLEANUP_FORBIDDEN');

  assert.equal(harness.state.runs[0].run_status, 'cleanup_required');
  assert.equal(harness.state.deleteCalls.length, 0);
  assert.equal(harness.state.objects.has(expectedPath), true);
  assert.equal(harness.state.completeCleanupCalls.length, 0);
  const currentFile = harness.state.files.find((file) => file.id.startsWith('file-row-'));
  assert.equal(currentFile.upload_status, 'cleanup_required');
  assert.equal(harness.state.files.find((file) => file.id === 'shared-live-file').upload_status, 'uploaded');
  assert.equal(harness.state.files.some((file) => file.upload_status === 'pending'), false);
  assert.equal(harness.state.invoices.length, 0);
  assert.equal(harness.state.invoiceChecks.length, 0);
  assert.equal(harness.state.reports.length, 0);
});

test('P0-B2-2 Edge: missing 404 proof keeps cleanup_required, ignores browser attestation, and a retry completes cleanup without re-uploading', async () => {
  const sha = sha256HexNode(validXmlBytes);
  const expectedPath = `org/${ORG_ID}/runs/${RUN_ID}/${sha}.xml`;
  const harness = createHarness({ persistFails: true, failMissingGet: true });

  const first = await handleUploadRequest(
    buildUploadRequest({
      bytes: validXmlBytes,
      extraFields: {
        storage_missing_verified: 'true',
        delete_confirmation: 'true',
        cleanup_verified: 'true',
      },
    }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(first.status, 503);
  const firstBody = await first.json();
  assert.equal(firstBody.ok, false);
  assert.equal(firstBody.error, 'PERSIST_FAILED');
  assert.equal(firstBody.run_status, 'cleanup_required');
  assert.equal(firstBody.upload_status, 'cleanup_required');
  assert.equal(firstBody.cleanup_error, 'CLEANUP_VERIFICATION_FAILED');

  assert.equal(harness.state.runs[0].run_status, 'cleanup_required');
  assert.equal(harness.state.files[0].upload_status, 'cleanup_required');
  assert.deepEqual(harness.state.deleteCalls, [expectedPath]);
  assert.equal(harness.state.objects.has(expectedPath), false);
  assert.equal(harness.state.completeCleanupCalls.length, 0);
  assert.equal(harness.state.invoices.length, 0);
  assert.equal(harness.state.invoiceChecks.length, 0);
  assert.equal(harness.state.reports.length, 0);

  harness.state.failMissingGet = false;
  const retry = await handleUploadRequest(
    buildUploadRequest({ bytes: validXmlBytes }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(retry.status, 409);
  const retryBody = await retry.json();
  assert.equal(retryBody.ok, false);
  assert.equal(retryBody.run_status, 'failed');
  assert.equal(retryBody.upload_status, 'deleted');
  assert.equal(retryBody.cleanup, 'completed');

  assert.equal(harness.state.uploadCalls.length, 1);
  assert.equal(harness.state.persistCalls.length, 1);
  assert.equal(harness.state.completeCleanupCalls.length, 1);
  assert.equal(harness.state.completeCleanupCalls[0].p_storage_missing_verified, true);
  assert.equal(harness.state.runs[0].run_status, 'failed');
  assert.equal(harness.state.files[0].upload_status, 'deleted');
  assert.ok(harness.state.files[0].deleted_at);
  assert.equal(harness.state.invoices.length, 0);
  assert.equal(harness.state.invoiceChecks.length, 0);
  assert.equal(harness.state.reports.length, 0);
  assert.equal(harness.state.files.some((file) => file.upload_status === 'pending'), false);
});

test('P0-B2-2 Edge: invalid XML is persisted as invalid_file with checks and no partial invoice/report/pending row', async () => {
  const bytes = new TextEncoder().encode('<Invoice/>');
  const sha = sha256HexNode(bytes);
  const expectedPath = `org/${ORG_ID}/runs/${RUN_ID}/${sha}.xml`;
  const harness = createHarness();

  const response = await handleUploadRequest(
    buildUploadRequest({ bytes }),
    harness.env,
    harness.fetchImpl,
  );
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.result_status, 'invalid_file');
  assert.equal(body.upload_status, 'uploaded');
  assert.equal(body.sha256, sha);
  assert.equal(body.storage_bucket, BUCKET);
  assert.equal(body.storage_path, expectedPath);
  assert.equal(body.invoice_id, null);

  assert.equal(harness.state.runs[0].run_status, 'completed');
  assert.equal(harness.state.runs[0].result_status, 'invalid_file');
  assert.equal(harness.state.invoices.length, 0);
  assert.equal(harness.state.reports.length, 0);
  assert.ok(harness.state.invoiceChecks.length > 0);
  assert.equal(harness.state.files.length, 1);
  assert.equal(harness.state.files[0].upload_status, 'uploaded');
  assert.equal(harness.state.files[0].invoice_id ?? null, null);
  assert.equal(harness.state.files.some((file) => file.upload_status === 'pending'), false);
  const rawResponse = JSON.stringify(body);
  assert.equal(rawResponse.includes(SERVICE_KEY), false);
  assert.equal(rawResponse.includes(OWNER_TOKEN), false);
  assert.equal(rawResponse.includes('service_role'), false);
});

test('P1-B-FIX-01 Edge/RPC contract: persist_check_result rejects active file from another run_id and accepts matching run_id', async () => {
  const sha = sha256HexNode(validXmlBytes);
  const persistPayload = {
    p_organization_id: ORG_ID,
    p_actor_user_id: OWNER_USER_ID,
    p_run_id: RUN_ID,
    p_result_status: 'passed',
    p_engine_version: '1.0.0',
    p_rule_set_version: 'sa-ubl-2026.1',
    p_country_code: 'SA',
    p_currency: 'SAR',
    p_checked_at: '2026-12-16T00:00:00.000Z',
    p_summary: { invoiceNumber: 'INV-1' },
    p_checks: [{ code: 'UBL_OK', result: 'passed', severity: 'info', location: 'invoice', message: 'ok' }],
    p_invoice: { invoice_number: 'INV-1', subtotal: '100.00', vat_rate: '15.00', total: '115.00' },
    p_report: { title: 'تقرير فحص أولي', summary: { invoiceNumber: 'INV-1' } },
  };

  const mismatchHarness = createHarness({
    runOverrides: { sha256: sha, run_status: 'received' },
    invoiceFiles: [
      {
        id: 'other-run-file',
        organization_id: ORG_ID,
        run_id: OTHER_RUN_ID,
        sha256: sha,
        storage_bucket: BUCKET,
        storage_path: `org/${ORG_ID}/runs/${OTHER_RUN_ID}/${sha}.xml`,
        upload_status: 'uploaded',
        deleted_at: null,
        invoice_id: null,
      },
    ],
  });

  const rejectedRes = await mismatchHarness.fetchImpl(
    `${mismatchHarness.env.SUPABASE_URL}/rest/v1/rpc/persist_check_result`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(persistPayload),
    },
  );
  assert.equal(rejectedRes.status, 400);
  assert.equal((await rejectedRes.json()).message, 'SUPPORTED_RESULT_REQUIRES_UPLOADED_FILE');
  assert.equal(mismatchHarness.state.invoices.length, 0);
  assert.equal(mismatchHarness.state.runs[0].run_status, 'received');

  const matchingHarness = createHarness({
    runOverrides: { sha256: sha, run_status: 'received' },
    invoiceFiles: [
      {
        id: 'matching-run-file',
        organization_id: ORG_ID,
        run_id: RUN_ID,
        sha256: sha,
        storage_bucket: BUCKET,
        storage_path: `org/${ORG_ID}/runs/${RUN_ID}/${sha}.xml`,
        upload_status: 'uploaded',
        deleted_at: null,
        invoice_id: null,
      },
    ],
  });

  const acceptedRes = await matchingHarness.fetchImpl(
    `${matchingHarness.env.SUPABASE_URL}/rest/v1/rpc/persist_check_result`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(persistPayload),
    },
  );
  assert.equal(acceptedRes.status, 204);
  assert.equal(matchingHarness.state.invoices.length, 1);
  assert.equal(matchingHarness.state.runs[0].run_status, 'completed');
  assert.equal(matchingHarness.state.files[0].invoice_id, matchingHarness.state.invoices[0].id);
});

test('P0-B2-2 CORS: OPTIONS from an allowed origin returns 204 with CORS headers and touches nothing', async () => {
  for (const origin of ['http://localhost:3000', 'http://127.0.0.1:3000']) {
    const harness = createHarness();
    const { counter, fetchImpl } = countingFetch(harness);

    const response = await handleUploadRequest(
      buildOptionsRequest({ origin }),
      harness.env,
      fetchImpl,
    );

    assert.equal(response.status, 204);
    assert.equal(await response.text(), '');
    assert.equal(response.headers.get('content-type'), null);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.notEqual(response.headers.get('access-control-allow-origin'), '*');
    assert.match(response.headers.get('vary') ?? '', /Origin/i);
    assert.equal(response.headers.get('access-control-allow-methods'), 'POST, OPTIONS');
    assert.equal(
      response.headers.get('access-control-allow-headers'),
      'authorization, x-client-info, apikey, content-type',
    );
    assert.equal(counter.calls, 0);
    assert.equal(harness.state.uploadCalls.length, 0);
    assert.equal(harness.state.deleteCalls.length, 0);
    assert.equal(harness.state.persistCalls.length, 0);
    assert.equal(harness.state.objects.size, 0);
  }
});

test('P0-B2-2 CORS: OPTIONS from a disallowed or missing origin returns 403 without Allow-Origin', async () => {
  for (const origin of ['http://evil.test', 'http://localhost:3001', undefined]) {
    const harness = createHarness();
    const { counter, fetchImpl } = countingFetch(harness);

    const response = await handleUploadRequest(
      buildOptionsRequest({ origin }),
      harness.env,
      fetchImpl,
    );

    assert.equal(response.status, 403);
    assert.equal(await response.text(), '');
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    assert.equal(response.headers.get('access-control-allow-methods'), null);
    assert.equal(response.headers.get('access-control-allow-headers'), null);
    assert.equal(counter.calls, 0);
    assert.equal(harness.state.uploadCalls.length, 0);
  }
});

test('P0-B2-2 CORS: JSON error responses from an allowed origin carry CORS, including 405', async () => {
  const origin = 'http://localhost:3000';
  const harness = createHarness();
  const { counter, fetchImpl } = countingFetch(harness);

  const unauthorized = await handleUploadRequest(
    buildUploadRequest({ token: null, origin }),
    harness.env,
    fetchImpl,
  );
  assert.equal(unauthorized.status, 401);
  assert.equal((await unauthorized.json()).error, 'AUTH_REQUIRED');
  assert.equal(unauthorized.headers.get('access-control-allow-origin'), origin);
  assert.match(unauthorized.headers.get('vary') ?? '', /Origin/i);
  assert.equal(counter.calls, 0);

  const getRes = await handleUploadRequest(
    new Request('https://edge.test/upload-xml', { method: 'GET', headers: { origin } }),
    harness.env,
    fetchImpl,
  );
  assert.equal(getRes.status, 405);
  assert.equal((await getRes.json()).error, 'METHOD_NOT_ALLOWED');
  assert.equal(getRes.headers.get('access-control-allow-origin'), origin);
  assert.match(getRes.headers.get('vary') ?? '', /Origin/i);
  assert.equal(counter.calls, 0);
});

test('P0-B2-2 CORS: responses keep their status but omit Allow-Origin for a disallowed origin', async () => {
  const harness = createHarness();
  const { counter, fetchImpl } = countingFetch(harness);

  const unauthorized = await handleUploadRequest(
    buildUploadRequest({ token: null, origin: 'http://evil.test' }),
    harness.env,
    fetchImpl,
  );
  assert.equal(unauthorized.status, 401);
  assert.equal((await unauthorized.json()).error, 'AUTH_REQUIRED');
  assert.equal(unauthorized.headers.get('access-control-allow-origin'), null);
  assert.match(unauthorized.headers.get('vary') ?? '', /Origin/i);
  assert.equal(counter.calls, 0);
});
