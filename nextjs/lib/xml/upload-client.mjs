/**
 * P0-2: browser-side helpers for the partner /check XML upload flow.
 *
 * The browser only uses the anon key plus the signed-in user's JWT:
 *   1. start_check_run(...) creates or reuses a run (authenticated RPC).
 *   2. The upload-xml Edge Function verifies the file, runs the checker on the
 *      server-side bytes, and persists the result.
 *
 * This module never imports Supabase, never reads service_role, and never
 * stores anything in localStorage/sessionStorage.
 */

export const XML_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;

export const XML_UPLOAD_MIME_TYPES = Object.freeze(['application/xml', 'text/xml']);

export const XML_CHECK_SCOPE =
  'فحص أولي لملف UBL 2.1 وفق القواعد المطبقة، وليس اعتمادًا حكوميًا من هيئة الزكاة والضريبة والجمارك، ولا يتحقق من التوقيع الرقمي أو رمز QR.';

function invalid(code, message) {
  return { ok: false, code, message };
}

export function normalizeXmlMime(value) {
  return String(value ?? '').split(';')[0].trim().toLowerCase();
}

/**
 * Validates a browser File-like object before calling start_check_run.
 * The server repeats every check; this is only fast feedback for the partner.
 */
export function validateXmlUpload(file) {
  if (!file || typeof file !== 'object') {
    return invalid('INVALID_FILE', 'اختر ملف XML أولًا.');
  }

  const name = typeof file.name === 'string' ? file.name.trim() : '';
  if (!name) {
    return invalid('INVALID_FILENAME', 'اسم الملف غير صالح.');
  }
  if (name.length > 255) {
    return invalid('INVALID_FILENAME', 'اسم الملف أطول من 255 حرفًا.');
  }
  if (!/\.xml$/i.test(name)) {
    return invalid('INVALID_EXTENSION', 'يجب أن يكون الملف بامتداد .xml.');
  }

  const size = Number(file.size);
  if (!Number.isFinite(size) || size < 1) {
    return invalid('INVALID_FILE_SIZE', 'الملف فارغ. اختر ملف XML يحتوي على بيانات.');
  }
  if (size > XML_UPLOAD_MAX_BYTES) {
    return invalid('INVALID_FILE_SIZE', 'حجم الملف يتجاوز الحد الأقصى 5 ميجابايت.');
  }

  const mime = normalizeXmlMime(file.type);
  if (mime && !XML_UPLOAD_MIME_TYPES.includes(mime)) {
    return invalid(
      'INVALID_MIME_TYPE',
      'نوع الملف غير مدعوم. استخدم ملف XML بصيغة application/xml أو text/xml.',
    );
  }

  return { ok: true, code: null, message: '' };
}

/**
 * Computes the SHA-256 of the exact bytes that will be sent to Storage.
 * The run is created with the same hash, and the Edge Function verifies it.
 */
export async function sha256Hex(input) {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error('SHA256_UNAVAILABLE');
  }
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Deterministic key for the same client + file, so a double submit or a page
 * refresh reuses the existing run instead of creating a second one. A nonce is
 * only added when the partner explicitly asks to start a new run after a
 * final/failed run.
 */
export function buildXmlIdempotencyKey(clientId, sha256, nonce = '') {
  const base = `xml:${String(clientId ?? '').trim()}:${String(sha256 ?? '').trim()}`;
  const key = nonce ? `${base}:${String(nonce).trim()}` : base;
  return key.slice(0, 200);
}

export function parseStartCheckRun(data) {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') return null;

  const runId = typeof row.out_run_id === 'string' ? row.out_run_id.trim() : '';
  if (!runId) return null;

  return {
    runId,
    runStatus: typeof row.out_run_status === 'string' ? row.out_run_status : null,
    resultStatus: typeof row.out_result_status === 'string' ? row.out_result_status : null,
    created: row.out_created === true,
  };
}

export function normalizeUploadResponse(data) {
  if (!data || typeof data !== 'object' || data.ok !== true) return null;

  return {
    ok: true,
    idempotent: data.idempotent === true,
    runId: typeof data.run_id === 'string' ? data.run_id : null,
    organizationId: typeof data.organization_id === 'string' ? data.organization_id : null,
    fileId: typeof data.file_id === 'string' ? data.file_id : null,
    invoiceId: typeof data.invoice_id === 'string' ? data.invoice_id : null,
    resultStatus: typeof data.result_status === 'string' ? data.result_status : null,
    sha256: typeof data.sha256 === 'string' ? data.sha256 : null,
    storageBucket: typeof data.storage_bucket === 'string' ? data.storage_bucket : null,
    storagePath: typeof data.storage_path === 'string' ? data.storage_path : null,
    uploadStatus: typeof data.upload_status === 'string' ? data.upload_status : null,
    status: typeof data.status === 'string' ? data.status : null,
  };
}

const ERROR_CODE_RE = /\b[A-Z][A-Z0-9_]{2,}\b/;

/** Extracts the Postgres/Edge error token from a Supabase error object. */
export function extractErrorCode(error) {
  if (!error) return '';

  const candidates = [
    error.code,
    error.message,
    error.details,
    error.hint,
    error.error,
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const match = candidate.match(ERROR_CODE_RE);
    if (match) return match[0];
  }
  return '';
}

/**
 * Reads the JSON body that the upload-xml Edge Function returns with a
 * non-2xx status. supabase-js exposes it as `error.context` (a Response).
 */
export async function readInvokeError(error) {
  const fallback = extractErrorCode(error);
  const context = error && typeof error === 'object' ? error.context : null;

  if (context && typeof context.json === 'function') {
    try {
      const payload = await context.json();
      const code = typeof payload?.error === 'string' && payload.error.trim().length > 0
        ? payload.error.trim()
        : fallback;
      return { code, payload };
    } catch {
      // Fall through to the generic name/code below.
    }
  }

  const name = error && typeof error.name === 'string' ? error.name : '';
  return { code: fallback || name, payload: null };
}

const ERROR_MESSAGES = Object.freeze({
  AUTH_REQUIRED: 'انتهت الجلسة. سجّل الدخول ثم أعد المحاولة.',
  INVALID_JWT: 'انتهت الجلسة. سجّل الدخول ثم أعد المحاولة.',
  PGRST301: 'انتهت الجلسة. سجّل الدخول ثم أعد المحاولة.',
  '42501': 'ليس لديك صلاحية لتنفيذ هذا الإجراء.',
  FORBIDDEN: 'ليس لديك صلاحية لتنفيذ هذا الإجراء.',
  FORBIDDEN_OR_CLIENT_NOT_FOUND:
    'العميل المحدد غير متاح لهذا المكتب، أو أنت لا تملك صلاحية فحصه.',
  RUN_NOT_FOUND: 'تعذر العثور على طلب الفحص. أعد المحاولة.',
  INVALID_RUN_ID: 'طلب الفحص غير صالح. أعد المحاولة.',
  INVALID_FILE: 'الملف غير صالح. اختر ملف XML سليمًا.',
  INVALID_MIME_TYPE:
    'نوع الملف غير مدعوم. استخدم ملف XML بصيغة application/xml أو text/xml.',
  INVALID_FILE_SIZE:
    'حجم الملف غير مسموح. يجب أن يكون بين بايت واحد و5 ميجابايت.',
  INVALID_FILENAME: 'اسم الملف غير صالح.',
  RUN_SHA256_MISMATCH:
    'تغيّر محتوى الملف بعد بدء الفحص. أعد المحاولة دون تعديل الملف.',
  ACTIVE_OBJECT_EXISTS:
    'هذا الملف محفوظ مسبقًا في المكتب لفحص آخر. افتح الفاتورة المحفوظة أو استخدم ملفًا مختلفًا.',
  RUN_ALREADY_FINAL:
    'انتهى هذا الفحص سابقًا ولا يمكن إعادة استخدامه. ابدأ فحصًا جديدًا.',
  RUN_NOT_ACCEPTING_UPLOAD:
    'طلب الفحص لم يعد يقبل رفع الملف. ابدأ فحصًا جديدًا.',
  VERIFICATION_FAILED: 'تعذر التحقق من الملف بعد رفعه. أعد المحاولة.',
  UPLOAD_FAILED: 'تعذر رفع الملف إلى التخزين. تحقق من الاتصال ثم أعد المحاولة.',
  PENDING_INSERT_FAILED: 'تعذر تسجيل الملف المرفوع. أعد المحاولة.',
  PERSIST_FAILED: 'تعذر حفظ نتيجة الفحص. أعد المحاولة.',
  CHECK_OR_PERSIST_FAILED: 'تعذر إكمال الفحص أو حفظ نتيجته. أعد المحاولة.',
  CLEANUP_FAILED: 'تعذر تنظيف الملف بعد فشل الفحص. أعد المحاولة.',
  CLEANUP_VERIFICATION_FAILED: 'لم يتم إثبات حذف الملف بعد. أعد المحاولة.',
  COMPLETE_CLEANUP_FAILED: 'تعذر إكمال تنظيف الملف. أعد المحاولة.',
  SERVER_MISCONFIGURED: 'خدمة فحص XML غير مهيأة على الخادم.',
  INTERNAL_ERROR: 'حدث خطأ في الخادم. أعد المحاولة لاحقًا.',
  INVALID_RESULT_STATUS: 'نتيجة الفحص غير معروفة.',
  INVOICE_NUMBER_TOO_LONG: 'رقم الفاتورة داخل الملف أطول من الحد المسموح (100 حرف).',
  MIXED_VAT_RATES:
    'الملف يحتوي على أكثر من نسبة ضريبة مختلفة، ولا يمكن حفظه آليًا.',
  VAT_RATE_REQUIRED: 'تعذر تحديد نسبة الضريبة من الملف.',
  XML_CONTENT_FORBIDDEN:
    'الملف يحتوي على محتوى XML كامل في بيانات النتيجة، ورُفض حفظه.',
  PGRST202:
    'خدمة فحص XML غير مفعّلة على هذا المشروع بعد. طبّق migration وانشر Edge Function أولًا.',
  SHA256_UNAVAILABLE:
    'المتصفح لا يدعم حساب SHA-256. استخدم متصفحًا حديثًا واتصالًا آمنًا (HTTPS).',
  FUNCTIONSFETCHERROR:
    'تعذر الاتصال بخدمة فحص XML. تحقق من الاتصال ثم أعد المحاولة.',
  FUNCTIONSRELAYERROR: 'تعذر الوصول إلى خدمة فحص XML. تحقق من نشر الدالة.',
  FUNCTIONSHTTPERROR: 'تعذر إكمال فحص XML. أعد المحاولة.',
});

export function describeXmlError(code, payload = null) {
  const raw = String(code || payload?.error || '').trim();
  const key = raw.toUpperCase();

  if (key === 'ACTIVE_OBJECT_EXISTS') {
    const invoiceId = typeof payload?.invoice_id === 'string' ? payload.invoice_id.trim() : '';
    return invoiceId
      ? 'هذا الملف محفوظ مسبقًا في المكتب لفحص آخر. افتح الفاتورة المحفوظة أو استخدم ملفًا مختلفًا.'
      : 'هذا الملف محفوظ مسبقًا في المكتب لفحص آخر، ولم تُنشأ منه فاتورة. استخدم ملفًا مختلفًا.';
  }
  if (ERROR_MESSAGES[key]) {
    return ERROR_MESSAGES[key];
  }
  if (key.includes('START_CHECK_RUN') || key.includes('COULD NOT FIND THE FUNCTION')) {
    return ERROR_MESSAGES.PGRST202;
  }
  if (payload?.run_status === 'cleanup_required') {
    return 'تعذر إكمال الفحص، وما زال الملف بحاجة إلى تنظيف. أعد المحاولة.';
  }
  return 'تعذر إكمال فحص الملف. تحقق من الاتصال ثم أعد المحاولة.';
}

const RESULT_VIEWS = Object.freeze({
  passed: {
    tone: 'ok',
    label: 'سليمة وفق الفحص الأولي',
    note: 'اجتازت الفحوص المطبقة على الملف. هذه نتيجة أولية وليست اعتمادًا حكوميًا من هيئة الزكاة والضريبة والجمارك.',
  },
  'rejected-total': {
    tone: 'warn',
    label: 'تحتاج مراجعة: الإجماليات',
    note: 'وجد المحرك خللًا في الإجماليات أو مجموع البنود أو الخصومات والرسوم.',
  },
  'rejected-vat': {
    tone: 'warn',
    label: 'تحتاج مراجعة: الضريبة',
    note: 'وجد المحرك خللًا في الضريبة أو نسبتها أو وعائها.',
  },
  needs_review: {
    tone: 'warn',
    label: 'تحتاج مراجعة بشرية',
    note: 'البيانات ناقصة أو مختلطة ولا يمكن اعتمادها آليًا. راجع الملف قبل الاعتماد.',
  },
  unsupported: {
    tone: 'warn',
    label: 'ملف غير مدعوم',
    note: 'الملف خارج نطاق الفحص الحالي (UBL 2.1، عملة SAR، نوع فاتورة 388).',
  },
  invalid_file: {
    tone: 'warn',
    label: 'ملف غير صالح',
    note: 'تعذر تحليل الملف أو أنه غير سليم بنيويًا. لم تُنشأ فاتورة من هذا الملف.',
  },
});

export function getXmlResultView(status) {
  return RESULT_VIEWS[status] || {
    tone: 'warn',
    label: 'نتيجة غير معروفة',
    note: 'راجع نتيجة الفحص يدويًا قبل الاعتماد.',
  };
}

export function getCheckResultLabel(result) {
  if (result === 'passed') return 'ناجح';
  if (result === 'failed') return 'فاشل';
  if (result === 'warning') return 'تحذير';
  if (result === 'needs_review') return 'يحتاج مراجعة';
  if (result === 'not_applicable') return 'غير مطبق';
  return 'غير معروف';
}

export function formatFileSize(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value < 1024) return `${value} بايت`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} كيلوبايت`;
  return `${(value / (1024 * 1024)).toFixed(2)} ميجابايت`;
}
