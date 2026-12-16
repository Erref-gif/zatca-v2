// P0-B2-2: server-side XML upload, verification, check, and persistence.
// The Edge Function verifies the user JWT, membership/role, deterministic path,
// size, MIME, and SHA-256, runs the checker on the verified server-side bytes,
// then persists through the server-only persist_check_result RPC transaction.
// Post-upload failures use reviewable cleanup_required + verified deletion.

import { checkUblInvoice } from '../../../lib/xml/ubl.mjs';
import { toPersistPayload, toPersistRpcArgs } from '../../../lib/xml/to-persist.mjs';

export const BUCKET = 'invoice-xml-private';
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_MIME_TYPES = ['application/xml', 'text/xml'] as const;
const ALLOWED_ROLES = ['owner', 'accountant'] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Browser CORS: only these local origins are echoed back. Never '*'.
export const ALLOWED_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'] as const;
const CORS_ALLOW_METHODS = 'POST, OPTIONS';
const CORS_ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type';

export type UploadEnv = {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
};

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

type RunRow = {
  id: string;
  organization_id: string;
  client_id: string;
  sha256: string | null;
  run_status: string;
  result_status?: string | null;
  error_code?: string | null;
};

type InvoiceFileRow = {
  id: string;
  upload_status?: string;
  storage_bucket?: string | null;
  storage_path?: string;
  invoice_id?: string | null;
};

type StorageMeta = {
  name: string;
  metadata?: {
    size?: number | string;
    mimetype?: string;
    contentType?: string;
    content_type?: string;
  } | null;
  size?: number | string;
  mimetype?: string;
};

type CleanupOutcome = {
  state: 'failed' | 'cleanup_required';
  error?: string;
};

class UploadError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message?: string,
    details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = 'UploadError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function isAllowedOrigin(origin: string | null): origin is string {
  return !!origin && (ALLOWED_ORIGINS as readonly string[]).includes(origin);
}

function corsHeaders(origin: string | null, preflight = false): Record<string, string> {
  const headers: Record<string, string> = { vary: 'Origin' };
  if (!isAllowedOrigin(origin)) return headers;
  headers['access-control-allow-origin'] = origin;
  if (preflight) {
    headers['access-control-allow-methods'] = CORS_ALLOW_METHODS;
    headers['access-control-allow-headers'] = CORS_ALLOW_HEADERS;
  }
  return headers;
}

function jsonResponse(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...corsHeaders(origin),
    },
  });
}

function envValue(env: UploadEnv, key: keyof UploadEnv): string {
  const value = typeof env?.[key] === 'string' ? env[key].trim() : '';
  if (!value) {
    throw new UploadError(500, 'SERVER_MISCONFIGURED');
  }
  return value;
}

function supabaseBase(env: UploadEnv): string {
  return envValue(env, 'SUPABASE_URL').replace(/\/+$/, '');
}

function serviceHeaders(env: UploadEnv, extra: Record<string, string> = {}): Record<string, string> {
  const serviceKey = envValue(env, 'SUPABASE_SERVICE_ROLE_KEY');
  return {
    apikey: serviceKey,
    authorization: `Bearer ${serviceKey}`,
    ...extra,
  };
}

function normalizeMime(value: unknown): string {
  return String(value ?? '').split(';')[0].trim().toLowerCase();
}

function encodeStoragePath(path: string): string {
  return path.split('/').map((segment) => encodeURIComponent(segment)).join('/');
}

function storageObjectUrl(env: UploadEnv, path: string): string {
  return `${supabaseBase(env)}/storage/v1/object/${BUCKET}/${encodeStoragePath(path)}`;
}

function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

async function parseJsonSafe(response: Response): Promise<any> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyJwt(env: UploadEnv, token: string, fetchImpl: FetchLike): Promise<string> {
  const response = await fetchImpl(`${supabaseBase(env)}/auth/v1/user`, {
    method: 'GET',
    headers: {
      apikey: envValue(env, 'SUPABASE_ANON_KEY'),
      authorization: `Bearer ${token}`,
    },
  });
  if (!response.ok) {
    throw new UploadError(401, 'INVALID_JWT');
  }
  const user = await parseJsonSafe(response);
  if (!user || typeof user.id !== 'string' || !isUuid(user.id)) {
    throw new UploadError(401, 'INVALID_JWT');
  }
  return user.id;
}

async function fetchRun(env: UploadEnv, runId: string, fetchImpl: FetchLike): Promise<RunRow> {
  const response = await fetchImpl(
    `${supabaseBase(env)}/rest/v1/xml_check_runs?id=eq.${encodeURIComponent(runId)}&select=id,organization_id,client_id,sha256,run_status,result_status,error_code&limit=1`,
    {
      method: 'GET',
      headers: serviceHeaders(env),
    },
  );
  if (!response.ok) {
    throw new UploadError(502, 'RUN_LOOKUP_FAILED');
  }
  const rows = await parseJsonSafe(response);
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new UploadError(404, 'RUN_NOT_FOUND');
  }
  return rows[0] as RunRow;
}

async function requireMembershipRole(
  env: UploadEnv,
  organizationId: string,
  userId: string,
  fetchImpl: FetchLike,
): Promise<void> {
  const response = await fetchImpl(
    `${supabaseBase(env)}/rest/v1/organization_members?organization_id=eq.${encodeURIComponent(organizationId)}&user_id=eq.${encodeURIComponent(userId)}&select=role&limit=1`,
    {
      method: 'GET',
      headers: serviceHeaders(env),
    },
  );
  if (!response.ok) {
    throw new UploadError(502, 'MEMBERSHIP_LOOKUP_FAILED');
  }
  const rows = await parseJsonSafe(response);
  const role = Array.isArray(rows) && rows.length > 0 ? String(rows[0]?.role ?? '') : '';
  if (!(ALLOWED_ROLES as readonly string[]).includes(role)) {
    throw new UploadError(403, 'FORBIDDEN');
  }
}

async function findActiveInvoiceFile(
  env: UploadEnv,
  organizationId: string,
  sha256: string,
  fetchImpl: FetchLike,
): Promise<InvoiceFileRow | null> {
  const response = await fetchImpl(
    `${supabaseBase(env)}/rest/v1/invoice_files?organization_id=eq.${encodeURIComponent(organizationId)}&sha256=eq.${encodeURIComponent(sha256)}&deleted_at=is.null&select=id,storage_path,upload_status,invoice_id,storage_bucket&limit=1`,
    {
      method: 'GET',
      headers: serviceHeaders(env),
    },
  );
  if (!response.ok) {
    throw new UploadError(502, 'ACTIVE_FILE_LOOKUP_FAILED');
  }
  const rows = await parseJsonSafe(response);
  return Array.isArray(rows) && rows.length > 0 ? (rows[0] as InvoiceFileRow) : null;
}

async function findRunInvoiceFile(
  env: UploadEnv,
  organizationId: string,
  runId: string,
  sha256: string,
  fetchImpl: FetchLike,
): Promise<InvoiceFileRow | null> {
  const response = await fetchImpl(
    `${supabaseBase(env)}/rest/v1/invoice_files?organization_id=eq.${encodeURIComponent(organizationId)}&run_id=eq.${encodeURIComponent(runId)}&sha256=eq.${encodeURIComponent(sha256)}&deleted_at=is.null&select=id,storage_bucket,storage_path,upload_status,invoice_id&limit=1`,
    {
      method: 'GET',
      headers: serviceHeaders(env),
    },
  );
  if (!response.ok) {
    throw new UploadError(502, 'RUN_FILE_LOOKUP_FAILED');
  }
  const rows = await parseJsonSafe(response);
  return Array.isArray(rows) && rows.length > 0 ? (rows[0] as InvoiceFileRow) : null;
}

async function listObjectMetadata(
  env: UploadEnv,
  folder: string,
  objectName: string,
  fetchImpl: FetchLike,
): Promise<StorageMeta | null> {
  const response = await fetchImpl(
    `${supabaseBase(env)}/storage/v1/object/list/${BUCKET}`,
    {
      method: 'POST',
      headers: serviceHeaders(env, { 'content-type': 'application/json' }),
      body: JSON.stringify({
        prefix: folder,
        limit: 10,
        offset: 0,
        search: objectName,
      }),
    },
  );
  if (!response.ok) {
    throw new UploadError(502, 'OBJECT_LIST_FAILED');
  }
  const items = await parseJsonSafe(response);
  if (!Array.isArray(items)) return null;
  const match = items.find((item) => item && item.name === objectName);
  return match ? (match as StorageMeta) : null;
}

async function objectExists(
  env: UploadEnv,
  path: string,
  fetchImpl: FetchLike,
): Promise<boolean> {
  const response = await fetchImpl(storageObjectUrl(env, path), {
    method: 'GET',
    headers: serviceHeaders(env),
  });
  return response.ok;
}

async function uploadObject(
  env: UploadEnv,
  path: string,
  bytes: Uint8Array,
  mimeType: string,
  fetchImpl: FetchLike,
): Promise<void> {
  const response = await fetchImpl(storageObjectUrl(env, path), {
    method: 'POST',
    headers: serviceHeaders(env, {
      'content-type': mimeType,
      'x-upsert': 'false',
    }),
    body: bytes as unknown as BodyInit,
  });
  if (!response.ok) {
    throw new UploadError(502, 'UPLOAD_FAILED');
  }
}

async function insertPendingFile(
  env: UploadEnv,
  input: {
    organizationId: string;
    runId: string;
    actorUserId: string;
    filename: string;
    fileSize: number;
    mimeType: string;
    sha256: string;
    storagePath: string;
  },
  fetchImpl: FetchLike,
): Promise<string> {
  const response = await fetchImpl(`${supabaseBase(env)}/rest/v1/invoice_files`, {
    method: 'POST',
    headers: serviceHeaders(env, {
      'content-type': 'application/json',
      prefer: 'return=representation',
    }),
    body: JSON.stringify({
      organization_id: input.organizationId,
      invoice_id: null,
      run_id: input.runId,
      filename: input.filename,
      file_size: input.fileSize,
      mime_type: input.mimeType,
      file_hash: input.sha256,
      sha256: input.sha256,
      storage_bucket: BUCKET,
      storage_path: input.storagePath,
      upload_status: 'pending',
      uploaded_by: input.actorUserId,
    }),
  });
  if (!response.ok) {
    throw new UploadError(500, 'PENDING_INSERT_FAILED');
  }
  const data = await parseJsonSafe(response);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row.id !== 'string' || row.id.length === 0) {
    throw new UploadError(500, 'PENDING_INSERT_FAILED');
  }
  return row.id;
}

// Verifies the stored object and returns the bytes downloaded from Storage
// with service_role. The checker must run on these verified bytes only.
async function verifyUploadedObject(
  env: UploadEnv,
  input: {
    path: string;
    folder: string;
    objectName: string;
    expectedSha256: string;
    expectedSize: number;
    expectedMimeType: string;
  },
  fetchImpl: FetchLike,
): Promise<Uint8Array> {
  const logVerifyFailure = (branch: string, extra: Record<string, unknown> = {}) => {
    console.error(JSON.stringify({
      event: 'upload_xml_verify_failed',
      branch,
      expectedSize: input.expectedSize,
      expectedSha256: input.expectedSha256.slice(0, 12),
      expectedMimeType: input.expectedMimeType,
      ...extra,
    }));
  };

  const isAcceptableDownloadMime = (downloadMime: string): boolean => {
    if (!downloadMime) return true;
    if (
      (ALLOWED_MIME_TYPES as readonly string[]).includes(downloadMime)
      && downloadMime === input.expectedMimeType
    ) {
      return true;
    }
    // Storage may return text/plain on download even when metadata is correct;
    // size and SHA-256 below still verify the bytes literally.
    return downloadMime === 'text/plain'
      && (ALLOWED_MIME_TYPES as readonly string[]).includes(input.expectedMimeType);
  };

  if (input.path.split('/').pop() !== input.objectName) {
    logVerifyFailure('path_name');
    throw new UploadError(422, 'VERIFICATION_FAILED');
  }
  if (input.objectName !== `${input.expectedSha256}.xml`) {
    logVerifyFailure('object_name');
    throw new UploadError(422, 'VERIFICATION_FAILED');
  }

  const meta = await listObjectMetadata(env, input.folder, input.objectName, fetchImpl);
  if (!meta) {
    logVerifyFailure('meta_missing');
    throw new UploadError(422, 'VERIFICATION_FAILED');
  }
  const metaSize = Number(meta.metadata?.size ?? meta.size);
  const metaMime = normalizeMime(
    meta.metadata?.mimetype ?? meta.metadata?.contentType ?? meta.metadata?.content_type ?? meta.mimetype,
  );
  if (
    !Number.isFinite(metaSize)
    || metaSize !== input.expectedSize
    || !(ALLOWED_MIME_TYPES as readonly string[]).includes(metaMime)
    || metaMime !== input.expectedMimeType
  ) {
    logVerifyFailure('meta_mismatch', { metaSize, metaMime });
    throw new UploadError(422, 'VERIFICATION_FAILED');
  }

  const fetchDownload = () => fetchImpl(storageObjectUrl(env, input.path), {
    method: 'GET',
    headers: serviceHeaders(env, { 'accept-encoding': 'identity' }),
  });

  let download = await fetchDownload();
  if (!download.ok) {
    logVerifyFailure('download_http', { downloadStatus: download.status });
    throw new UploadError(422, 'VERIFICATION_FAILED');
  }
  let downloadMime = normalizeMime(download.headers.get('content-type'));
  if (!isAcceptableDownloadMime(downloadMime)) {
    logVerifyFailure('download_mime', {
      downloadStatus: download.status,
      downloadMime,
      downloadContentEncoding: download.headers.get('content-encoding'),
      downloadContentLength: download.headers.get('content-length'),
    });
    throw new UploadError(422, 'VERIFICATION_FAILED');
  }
  let bytes = new Uint8Array(await download.arrayBuffer());
  let actualSha = await sha256Hex(bytes);

  // Size or hash mismatch: retry the download exactly once. Any other
  // verification failure above is final and never retried.
  if (bytes.byteLength !== input.expectedSize || actualSha !== input.expectedSha256) {
    download = await fetchDownload();
    if (!download.ok) {
      logVerifyFailure('download_http', { downloadStatus: download.status });
      throw new UploadError(422, 'VERIFICATION_FAILED');
    }
    downloadMime = normalizeMime(download.headers.get('content-type'));
    if (!isAcceptableDownloadMime(downloadMime)) {
      logVerifyFailure('download_mime', {
        downloadStatus: download.status,
        downloadMime,
        downloadContentEncoding: download.headers.get('content-encoding'),
        downloadContentLength: download.headers.get('content-length'),
      });
      throw new UploadError(422, 'VERIFICATION_FAILED');
    }
    bytes = new Uint8Array(await download.arrayBuffer());
    actualSha = await sha256Hex(bytes);
  }

  if (bytes.byteLength !== input.expectedSize) {
    logVerifyFailure('size', {
      downloadStatus: download.status,
      downloadMime,
      downloadContentEncoding: download.headers.get('content-encoding'),
      downloadContentLength: download.headers.get('content-length'),
      actualSize: bytes.byteLength,
    });
    throw new UploadError(422, 'VERIFICATION_FAILED');
  }
  if (actualSha !== input.expectedSha256) {
    logVerifyFailure('sha', {
      downloadStatus: download.status,
      downloadMime,
      downloadContentEncoding: download.headers.get('content-encoding'),
      downloadContentLength: download.headers.get('content-length'),
      actualSize: bytes.byteLength,
      actualSha256: actualSha.slice(0, 12),
    });
    throw new UploadError(422, 'VERIFICATION_FAILED');
  }
  return bytes;
}

async function deleteObject(
  env: UploadEnv,
  path: string,
  fetchImpl: FetchLike,
): Promise<boolean> {
  try {
    const response = await fetchImpl(storageObjectUrl(env, path), {
      method: 'DELETE',
      headers: serviceHeaders(env),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function deletePendingFile(
  env: UploadEnv,
  fileId: string,
  fetchImpl: FetchLike,
): Promise<void> {
  const response = await fetchImpl(
    `${supabaseBase(env)}/rest/v1/invoice_files?id=eq.${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: serviceHeaders(env, { prefer: 'return=minimal' }),
    },
  );
  if (!response.ok) {
    throw new UploadError(500, 'CLEANUP_FAILED');
  }
}

async function patchRun(
  env: UploadEnv,
  runId: string,
  fields: Record<string, unknown>,
  fetchImpl: FetchLike,
): Promise<void> {
  const response = await fetchImpl(
    `${supabaseBase(env)}/rest/v1/xml_check_runs?id=eq.${encodeURIComponent(runId)}`,
    {
      method: 'PATCH',
      headers: serviceHeaders(env, {
        'content-type': 'application/json',
        prefer: 'return=minimal',
      }),
      body: JSON.stringify(fields),
    },
  );
  if (!response.ok) {
    throw new UploadError(500, 'RUN_UPDATE_FAILED');
  }
}

async function patchInvoiceFile(
  env: UploadEnv,
  fileId: string,
  fields: Record<string, unknown>,
  fetchImpl: FetchLike,
): Promise<void> {
  const response = await fetchImpl(
    `${supabaseBase(env)}/rest/v1/invoice_files?id=eq.${encodeURIComponent(fileId)}`,
    {
      method: 'PATCH',
      headers: serviceHeaders(env, {
        'content-type': 'application/json',
        prefer: 'return=minimal',
      }),
      body: JSON.stringify(fields),
    },
  );
  if (!response.ok) {
    throw new UploadError(500, 'INVOICE_FILE_UPDATE_FAILED');
  }
}

async function hasOtherLiveReference(
  env: UploadEnv,
  storagePath: string,
  excludeFileId: string | null,
  fetchImpl: FetchLike,
): Promise<boolean> {
  const exclude = excludeFileId
    ? `&id=neq.${encodeURIComponent(excludeFileId)}`
    : '';
  const response = await fetchImpl(
    `${supabaseBase(env)}/rest/v1/invoice_files?storage_bucket=eq.${encodeURIComponent(BUCKET)}&storage_path=eq.${encodeURIComponent(storagePath)}&deleted_at=is.null${exclude}&select=id&limit=1`,
    {
      method: 'GET',
      headers: serviceHeaders(env),
    },
  );
  if (!response.ok) {
    throw new UploadError(502, 'REFERENCE_LOOKUP_FAILED');
  }
  const rows = await parseJsonSafe(response);
  return Array.isArray(rows) && rows.some((row) => row && row.id !== excludeFileId);
}

// Requires positive evidence that the object is absent (HTTP 404 or an
// explicit not_found payload). Any other status is treated as unverified.
async function verifyObjectAbsent(
  env: UploadEnv,
  path: string,
  fetchImpl: FetchLike,
): Promise<boolean> {
  try {
    const response = await fetchImpl(storageObjectUrl(env, path), {
      method: 'GET',
      headers: serviceHeaders(env),
    });
    if (response.status === 404) return true;
    if (response.ok) return false;
    const data = await parseJsonSafe(response);
    const statusCode = String(data?.statusCode ?? data?.status ?? '');
    const error = String(data?.error ?? data?.message ?? '').toLowerCase();
    return statusCode === '404' || error.includes('not_found') || error.includes('not found');
  } catch {
    return false;
  }
}

async function callCompleteCleanup(
  env: UploadEnv,
  input: {
    organizationId: string;
    actorUserId: string;
    runId: string;
    errorCode: string;
  },
  fetchImpl: FetchLike,
): Promise<void> {
  const response = await fetchImpl(`${supabaseBase(env)}/rest/v1/rpc/complete_cleanup`, {
    method: 'POST',
    headers: serviceHeaders(env, { 'content-type': 'application/json' }),
    body: JSON.stringify({
      p_organization_id: input.organizationId,
      p_actor_user_id: input.actorUserId,
      p_run_id: input.runId,
      p_error_code: input.errorCode,
      p_storage_missing_verified: true,
    }),
  });
  if (!response.ok) {
    throw new UploadError(502, 'COMPLETE_CLEANUP_FAILED');
  }
}

async function cleanupAfterVerifiedUploadFailure(
  env: UploadEnv,
  fetchImpl: FetchLike,
  input: {
    organizationId: string;
    actorUserId: string;
    runId: string;
    fileId: string | null;
    storagePath: string;
    errorCode: string;
    deleteFileRowAfterCleanup?: boolean;
  },
): Promise<CleanupOutcome> {
  try {
    await patchRun(
      env,
      input.runId,
      { run_status: 'cleanup_required', error_code: input.errorCode },
      fetchImpl,
    );
  } catch {
    return { state: 'cleanup_required', error: 'RUN_UPDATE_FAILED' };
  }

  if (input.fileId) {
    try {
      await patchInvoiceFile(env, input.fileId, { upload_status: 'cleanup_required' }, fetchImpl);
    } catch {
      return { state: 'cleanup_required', error: 'INVOICE_FILE_UPDATE_FAILED' };
    }
  }

  let shared = false;
  try {
    shared = await hasOtherLiveReference(env, input.storagePath, input.fileId, fetchImpl);
  } catch {
    return { state: 'cleanup_required', error: 'REFERENCE_LOOKUP_FAILED' };
  }
  if (shared) {
    // A live row still references the same bucket/path: never delete or
    // report the object absent. Keep the run in cleanup_required.
    return { state: 'cleanup_required', error: 'SHARED_OBJECT_CLEANUP_FORBIDDEN' };
  }

  await deleteObject(env, input.storagePath, fetchImpl);
  const absent = await verifyObjectAbsent(env, input.storagePath, fetchImpl);
  if (!absent) {
    // No proof of 404/not_found: do not allow complete_cleanup to mark deleted.
    return { state: 'cleanup_required', error: 'CLEANUP_VERIFICATION_FAILED' };
  }

  if (input.deleteFileRowAfterCleanup && input.fileId) {
    // Pre-verification upload failures never leave a pending/inventory row;
    // the run still receives the server-side verified cleanup transition.
    try {
      await deletePendingFile(env, input.fileId, fetchImpl);
    } catch {
      return { state: 'cleanup_required', error: 'CLEANUP_FAILED' };
    }
  }

  try {
    await callCompleteCleanup(
      env,
      {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        runId: input.runId,
        errorCode: input.errorCode,
      },
      fetchImpl,
    );
  } catch (error) {
    return {
      state: 'cleanup_required',
      error: error instanceof UploadError ? error.code : 'COMPLETE_CLEANUP_FAILED',
    };
  }

  return { state: 'failed', error: input.errorCode };
}

function buildPersistReport(payload: any): Record<string, unknown> | null {
  if (payload.result_status === 'unsupported' || payload.result_status === 'invalid_file') {
    return null;
  }
  return {
    title: 'تقرير فحص أولي',
    status: payload.result_status,
    summary: payload.summary,
    checks: payload.checks,
    engine_version: payload.engine_version,
    // Reports read only the authoritative text version field.
    rule_set_version_text: payload.rule_set_version,
    country_code: payload.country_code,
    currency: payload.currency,
    checked_at: payload.checked_at,
  };
}

async function persistCheckResult(
  env: UploadEnv,
  input: {
    organizationId: string;
    actorUserId: string;
    rpcArgs: Record<string, unknown>;
  },
  fetchImpl: FetchLike,
): Promise<void> {
  const response = await fetchImpl(`${supabaseBase(env)}/rest/v1/rpc/persist_check_result`, {
    method: 'POST',
    headers: serviceHeaders(env, { 'content-type': 'application/json' }),
    body: JSON.stringify({
      p_organization_id: input.organizationId,
      p_actor_user_id: input.actorUserId,
      ...input.rpcArgs,
    }),
  });
  if (!response.ok) {
    throw new UploadError(500, 'PERSIST_FAILED');
  }
}

function cleanupFailureResponse(
  runId: string,
  errorCode: string,
  cleanup: CleanupOutcome,
  origin: string | null,
  statusOverride?: number,
): Response {
  const completed = cleanup.state === 'failed';
  return jsonResponse(
    {
      ok: false,
      error: errorCode,
      run_id: runId,
      run_status: cleanup.state,
      upload_status: completed ? 'deleted' : 'cleanup_required',
      cleanup: completed ? 'completed' : 'cleanup_required',
      cleanup_error: completed ? null : cleanup.error ?? null,
    },
    statusOverride ?? (completed ? 500 : 503),
    origin,
  );
}

async function handleUploadRequestWithDeps(
  request: Request,
  env: UploadEnv,
  fetchImpl: FetchLike,
): Promise<Response> {
  const origin = request.headers.get('origin');

  // CORS preflight: answered before auth, DB, or storage are touched.
  if (request.method === 'OPTIONS') {
    if (!isAllowedOrigin(origin)) {
      return new Response(null, { status: 403, headers: corsHeaders(origin) });
    }
    return new Response(null, { status: 204, headers: corsHeaders(origin, true) });
  }

  try {
    if (request.method !== 'POST') {
      throw new UploadError(405, 'METHOD_NOT_ALLOWED');
    }

    const authHeader = request.headers.get('authorization') ?? '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      throw new UploadError(401, 'AUTH_REQUIRED');
    }
    const actorUserId = await verifyJwt(env, token, fetchImpl);

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new UploadError(400, 'INVALID_REQUEST');
    }

    const runId = String(form.get('run_id') ?? '').trim();
    if (!isUuid(runId)) {
      throw new UploadError(400, 'INVALID_RUN_ID');
    }

    const fileEntry = form.get('file');
    if (
      !fileEntry
      || typeof fileEntry === 'string'
      || typeof (fileEntry as Blob).arrayBuffer !== 'function'
      || typeof (fileEntry as Blob).size !== 'number'
    ) {
      throw new UploadError(400, 'INVALID_FILE');
    }

    const fileBlob = fileEntry as Blob & { name?: string };
    const mimeType = normalizeMime(fileBlob.type);
    if (!(ALLOWED_MIME_TYPES as readonly string[]).includes(mimeType)) {
      throw new UploadError(400, 'INVALID_MIME_TYPE');
    }
    if (fileBlob.size < 1 || fileBlob.size > MAX_FILE_BYTES) {
      throw new UploadError(400, 'INVALID_FILE_SIZE');
    }
    const rawFilename = typeof fileBlob.name === 'string' ? fileBlob.name.trim() : '';
    const filename = rawFilename.length > 0 ? rawFilename : 'invoice.xml';
    if (filename.length > 255) {
      throw new UploadError(400, 'INVALID_FILENAME');
    }

    const bytes = new Uint8Array(await fileBlob.arrayBuffer());
    if (bytes.byteLength < 1 || bytes.byteLength > MAX_FILE_BYTES) {
      throw new UploadError(400, 'INVALID_FILE_SIZE');
    }
    const sha256 = await sha256Hex(bytes);

    const run = await fetchRun(env, runId, fetchImpl);
    await requireMembershipRole(env, run.organization_id, actorUserId, fetchImpl);

    if (run.sha256 !== null && run.sha256 !== undefined && run.sha256 !== sha256) {
      throw new UploadError(409, 'RUN_SHA256_MISMATCH');
    }

    // Idempotent retry for the same run_id + sha256: return the completed run
    // without uploading, inserting, or creating another run/invoice/report.
    if (run.run_status === 'completed') {
      if (run.sha256 !== sha256) {
        throw new UploadError(409, 'RUN_SHA256_MISMATCH');
      }
      const existingFile = await findRunInvoiceFile(
        env,
        run.organization_id,
        run.id,
        sha256,
        fetchImpl,
      );
      return jsonResponse(
        {
          ok: true,
          idempotent: true,
          run_id: run.id,
          organization_id: run.organization_id,
          result_status: run.result_status ?? null,
          file_id: existingFile?.id ?? null,
          invoice_id: existingFile?.invoice_id ?? null,
          sha256,
          storage_bucket: BUCKET,
          storage_path: existingFile?.storage_path
            ?? `org/${run.organization_id}/runs/${run.id}/${sha256}.xml`,
          upload_status: existingFile?.upload_status ?? null,
          status: 'completed',
        },
        200,
        origin,
      );
    }

    // Retry cleanup for a run that is already waiting in cleanup_required;
    // never re-upload or move the object.
    if (run.run_status === 'cleanup_required') {
      const existingFile = await findRunInvoiceFile(
        env,
        run.organization_id,
        run.id,
        sha256,
        fetchImpl,
      );
      const errorCode = typeof run.error_code === 'string' && run.error_code.trim().length > 0
        ? run.error_code.trim()
        : 'CLEANUP_RETRY';
      const cleanup = await cleanupAfterVerifiedUploadFailure(env, fetchImpl, {
        organizationId: run.organization_id,
        actorUserId,
        runId: run.id,
        fileId: existingFile?.id ?? null,
        storagePath: existingFile?.storage_path
          ?? `org/${run.organization_id}/runs/${run.id}/${sha256}.xml`,
        errorCode,
      });
      return cleanupFailureResponse(
        run.id,
        errorCode,
        cleanup,
        origin,
        cleanup.state === 'cleanup_required' ? 503 : 409,
      );
    }

    if (run.run_status === 'failed') {
      throw new UploadError(409, 'RUN_ALREADY_FINAL');
    }
    if (run.run_status !== 'received' && run.run_status !== 'validating') {
      throw new UploadError(409, 'RUN_NOT_ACCEPTING_UPLOAD');
    }

    const activeRow = await findActiveInvoiceFile(env, run.organization_id, sha256, fetchImpl);
    if (activeRow) {
      await patchRun(
        env,
        run.id,
        { run_status: 'failed', error_code: 'ACTIVE_OBJECT_EXISTS' },
        fetchImpl,
      );
      throw new UploadError(409, 'ACTIVE_OBJECT_EXISTS', undefined, {
        invoice_id: activeRow.invoice_id ?? null,
        file_id: activeRow.id,
        run_status: 'failed',
      });
    }

    const folder = `org/${run.organization_id}/runs/${run.id}`;
    const objectName = `${sha256}.xml`;
    const storagePath = `${folder}/${objectName}`;
    if (await objectExists(env, storagePath, fetchImpl)) {
      await patchRun(
        env,
        run.id,
        { run_status: 'failed', error_code: 'ACTIVE_OBJECT_EXISTS' },
        fetchImpl,
      );
      throw new UploadError(409, 'ACTIVE_OBJECT_EXISTS', undefined, {
        invoice_id: null,
        file_id: null,
        run_status: 'failed',
      });
    }

    let uploaded = false;
    let pendingFileId: string | null = null;
    let verifiedBytes: Uint8Array;
    try {
      await uploadObject(env, storagePath, bytes, mimeType, fetchImpl);
      uploaded = true;

      pendingFileId = await insertPendingFile(
        env,
        {
          organizationId: run.organization_id,
          runId: run.id,
          actorUserId,
          filename,
          fileSize: bytes.byteLength,
          mimeType,
          sha256,
          storagePath,
        },
        fetchImpl,
      );

      verifiedBytes = await verifyUploadedObject(
        env,
        {
          path: storagePath,
          folder,
          objectName,
          expectedSha256: sha256,
          expectedSize: bytes.byteLength,
          expectedMimeType: mimeType,
        },
        fetchImpl,
      );
    } catch (error) {
      if (!uploaded) {
        throw error;
      }
      const errorCode = error instanceof UploadError ? error.code : 'UPLOAD_STAGE_FAILED';
      const cleanup = await cleanupAfterVerifiedUploadFailure(env, fetchImpl, {
        organizationId: run.organization_id,
        actorUserId,
        runId: run.id,
        fileId: pendingFileId,
        storagePath,
        errorCode,
        deleteFileRowAfterCleanup: true,
      }).catch((cleanupError) => ({
        state: 'cleanup_required' as const,
        error: cleanupError instanceof UploadError ? cleanupError.code : 'CLEANUP_FAILED',
      }));
      if (cleanup.state === 'failed') {
        throw error;
      }
      return cleanupFailureResponse(run.id, errorCode, cleanup, origin);
    }

    // From here on the object was uploaded and verified. Any failure must go
    // through cleanup_required with server-side delete + 404 proof.
    try {
      const result = checkUblInvoice(verifiedBytes);
      const payload = toPersistPayload(result);
      const report = buildPersistReport(payload);
      const rpcArgs = toPersistRpcArgs(result, { runId: run.id, report });

      await patchRun(env, run.id, { sha256 }, fetchImpl);
      await patchInvoiceFile(env, pendingFileId, { upload_status: 'uploaded' }, fetchImpl);
      await persistCheckResult(
        env,
        {
          organizationId: run.organization_id,
          actorUserId,
          rpcArgs: rpcArgs as unknown as Record<string, unknown>,
        },
        fetchImpl,
      );

      const persistedFile = await findRunInvoiceFile(
        env,
        run.organization_id,
        run.id,
        sha256,
        fetchImpl,
      ).catch(() => null);

      return jsonResponse(
        {
          ok: true,
          idempotent: false,
          run_id: run.id,
          organization_id: run.organization_id,
          file_id: persistedFile?.id ?? pendingFileId,
          invoice_id: persistedFile?.invoice_id ?? null,
          result_status: payload.result_status,
          sha256,
          file_size: verifiedBytes.byteLength,
          mime_type: mimeType,
          storage_bucket: BUCKET,
          storage_path: storagePath,
          upload_status: persistedFile?.upload_status ?? 'uploaded',
          status: 'completed',
        },
        201,
        origin,
      );
    } catch (error) {
      const errorCode = error instanceof UploadError
        ? error.code
        : (typeof (error as any)?.code === 'string' ? (error as any).code : 'CHECK_OR_PERSIST_FAILED');
      const cleanup = await cleanupAfterVerifiedUploadFailure(env, fetchImpl, {
        organizationId: run.organization_id,
        actorUserId,
        runId: run.id,
        fileId: pendingFileId,
        storagePath,
        errorCode,
      }).catch((cleanupError) => ({
        state: 'cleanup_required' as const,
        error: cleanupError instanceof UploadError ? cleanupError.code : 'CLEANUP_FAILED',
      }));
      return cleanupFailureResponse(run.id, errorCode, cleanup, origin);
    }
  } catch (error) {
    if (error instanceof UploadError) {
      return jsonResponse(
        { ...(error.details ?? {}), ok: false, error: error.code },
        error.status,
        origin,
      );
    }
    return jsonResponse({ ok: false, error: 'INTERNAL_ERROR' }, 500, origin);
  }
}

export function handleUploadRequest(
  request: Request,
  env: UploadEnv,
  fetchImpl: FetchLike = fetch,
): Promise<Response> {
  return handleUploadRequestWithDeps(request, env, fetchImpl);
}

const denoRuntime = (globalThis as any).Deno;
if (denoRuntime?.serve) {
  denoRuntime.serve((request: Request) =>
    handleUploadRequest(request, {
      SUPABASE_URL: denoRuntime.env.get('SUPABASE_URL') ?? '',
      SUPABASE_ANON_KEY: denoRuntime.env.get('SUPABASE_ANON_KEY') ?? '',
      SUPABASE_SERVICE_ROLE_KEY: denoRuntime.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    }),
  );
}
