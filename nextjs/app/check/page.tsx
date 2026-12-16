'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import AppShell from '../../components/AppShell';
import { supabase } from '../../lib/supabase';
import { fetchMembership } from '../../lib/onboarding.mjs';
import { DEFAULT_CHECK_POLICY } from '../../lib/check-policy.mjs';
import { parseMoneyInput, runInitialCheck } from '../../lib/initial-check.mjs';
import {
  INITIAL_CHECK_SCOPE,
  buildActionRequired,
  formatMoney,
  getComplianceView,
  hasWriteRole,
} from '../../lib/check-presentation.mjs';
import {
  ENGINE_VERSION,
  RULE_SET_VERSION,
  SA_POLICY,
} from '../../lib/xml/constants.mjs';
import {
  XML_CHECK_SCOPE,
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
} from '../../lib/xml/upload-client.mjs';

type ClientRow = {
  id: string;
  name: string;
  city: string | null;
  vat_number: string | null;
};

type XmlCheckRow = {
  code: string;
  result: string | null;
  severity: string | null;
  location: string | null;
  message: string | null;
};

type XmlResult = {
  runId: string | null;
  invoiceId: string | null;
  resultStatus: string | null;
  idempotent: boolean;
  fileName: string;
  fileSize: number;
  clientName: string;
};

type XmlRetryState = {
  runId: string;
  file: File;
  clientName: string;
  sha256: string;
};

type SavedCheck = {
  invoiceId: string;
  invoiceNumber: string;
  clientName: string;
  subtotal: number;
  vatRate: number;
  total: number;
  expectedTotal: number;
  complianceStatus: string;
  actionRequired: string | null;
};

function errorMessage(error: { code?: string; message?: string } | null, existingId: string | null) {
  if (!error) return 'تعذر حفظ الفاتورة. أعد المحاولة.';
  if (error.code === '23505') {
    return existingId
      ? 'رقم الفاتورة مستخدم مسبقًا لنفس العميل في هذا المكتب. افتح الفاتورة المحفوظة بدل إنشاء سجل ثانٍ.'
      : 'رقم الفاتورة مستخدم مسبقًا لنفس العميل في هذا المكتب. استخدم رقمًا مختلفًا.';
  }
  if (error.code === '23503') {
    return 'العميل المحدد لم يعد مرتبطًا بهذا المكتب. أعد تحميل الصفحة واختر عميلًا آخر.';
  }
  if (error.code === '23514' || error.code === '23502' || error.code === '22P02' || error.code === '22003') {
    return 'بيانات الفاتورة لا تحقق قيود قاعدة البيانات. راجع القيم المدخلة.';
  }
  if (error.code === '42501' || /permission|policy|row-level/i.test(error.message || '')) {
    return 'ليس لديك صلاحية لتنفيذ هذا الإجراء.';
  }
  return 'تعذر حفظ الفاتورة. تحقق من الاتصال ثم أعد المحاولة.';
}

function CheckContent() {
  const searchParams = useSearchParams();
  const requestedClientId = searchParams.get('client') || '';
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [role, setRole] = useState('viewer');
  const [orgId, setOrgId] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [selectedClientId, setSelectedClientId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [subtotal, setSubtotal] = useState('');
  const [vatRate, setVatRate] = useState(String(DEFAULT_CHECK_POLICY.vatRate));
  const [total, setTotal] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedCheck | null>(null);
  const submittingRef = useRef(false);

  const [xmlFile, setXmlFile] = useState<File | null>(null);
  const [xmlBusy, setXmlBusy] = useState(false);
  const [xmlDragging, setXmlDragging] = useState(false);
  const [xmlError, setXmlError] = useState('');
  const [xmlResult, setXmlResult] = useState<XmlResult | null>(null);
  const [xmlChecks, setXmlChecks] = useState<XmlCheckRow[]>([]);
  const [xmlRetry, setXmlRetry] = useState<XmlRetryState | null>(null);
  const [xmlNewRunAllowed, setXmlNewRunAllowed] = useState(false);
  const [xmlDuplicateInvoiceId, setXmlDuplicateInvoiceId] = useState<string | null>(null);
  const xmlBusyRef = useRef(false);

  const canWrite = hasWriteRole(role);

  useEffect(() => {
    let mounted = true;

    async function loadWorkspace() {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (!mounted) return;

      if (authError || !authData?.user) {
        setLoadError('انتهت الجلسة أو لم يتم التحقق من حسابك. سجّل الدخول ثم أعد المحاولة.');
        setLoading(false);
        return;
      }

      const { membership, error: membershipError } = await fetchMembership(supabase, authData.user.id);
      if (!mounted) return;

      if (membershipError || !membership) {
        setLoadError('تعذر التحقق من عضوية المكتب. تأكد من تجهيز مساحة المكتب ثم أعد المحاولة.');
        setLoading(false);
        return;
      }

      setRole(membership.role || 'viewer');
      setOrgId(membership.organization_id);

      const { data: clientRows, error: clientsError } = await supabase
        .from('clients')
        .select('id, name, city, vat_number')
        .eq('organization_id', membership.organization_id)
        .eq('is_archived', false)
        .order('name');

      if (!mounted) return;

      if (clientsError) {
        setLoadError('تعذر تحميل عملاء المكتب. تحقق من الاتصال ثم أعد المحاولة.');
        setLoading(false);
        return;
      }

      const rows = (clientRows || []) as ClientRow[];
      setClients(rows);

      if (requestedClientId && rows.some((client) => client.id === requestedClientId)) {
        setSelectedClientId(requestedClientId);
      } else if (rows.length === 1) {
        setSelectedClientId(rows[0].id);
      }

      setLoading(false);
    }

    loadWorkspace();
    return () => {
      mounted = false;
    };
  }, [requestedClientId]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current || busy || saved) return;

    setFormError('');
    setDuplicateId(null);

    if (!canWrite) {
      setFormError('ليس لديك صلاحية لتنفيذ هذا الإجراء.');
      return;
    }
    if (!orgId) {
      setFormError('معرف المؤسسة غير متوفر. أعد تحميل الصفحة.');
      return;
    }

    const client = clients.find((item) => item.id === selectedClientId);
    if (!client) {
      setFormError('اختر عميلًا مرتبطًا بالمكتب أولًا.');
      return;
    }

    const cleanNumber = invoiceNumber.trim();
    if (!cleanNumber) {
      setFormError('أدخل رقم الفاتورة.');
      return;
    }
    if (cleanNumber.length > 100) {
      setFormError('رقم الفاتورة أطول من الحد المسموح (100 حرف).');
      return;
    }

    const parsedSubtotal = parseMoneyInput(subtotal);
    const parsedVatRate = parseMoneyInput(vatRate);
    const parsedTotal = parseMoneyInput(total);

    if (parsedSubtotal === null) {
      setFormError('أدخل مبلغًا صحيحًا قبل الضريبة (رقم غير سالب بخانتين عشريتين كحد أقصى).');
      return;
    }
    if (parsedVatRate === null) {
      setFormError('أدخل نسبة ضريبة صحيحة (رقم غير سالب بخانتين عشريتين كحد أقصى).');
      return;
    }
    if (parsedTotal === null) {
      setFormError('أدخل إجماليًا صحيحًا (رقم غير سالب بخانتين عشريتين كحد أقصى).');
      return;
    }

    const check = runInitialCheck({
      subtotal: parsedSubtotal,
      vatRate: parsedVatRate,
      total: parsedTotal,
      policy: DEFAULT_CHECK_POLICY,
    });
    const actionRequired = buildActionRequired(check, DEFAULT_CHECK_POLICY);

    setBusy(true);
    submittingRef.current = true;
    try {
      const { data, error } = await supabase
        .from('invoices')
        .insert([{
          organization_id: orgId,
          client_id: client.id,
          invoice_number: cleanNumber,
          subtotal: parsedSubtotal,
          vat_rate: parsedVatRate,
          total: parsedTotal,
          processing_status: 'parsed',
          compliance_status: check.status,
          action_required: actionRequired,
        }])
        .select('id, invoice_number, compliance_status, action_required')
        .single();

      if (error) {
        let existingId: string | null = null;
        if (error.code === '23505') {
          const { data: existing } = await supabase
            .from('invoices')
            .select('id')
            .eq('organization_id', orgId)
            .eq('client_id', client.id)
            .eq('invoice_number', cleanNumber)
            .maybeSingle();
          existingId = existing?.id || null;
        }
        setDuplicateId(existingId);
        setFormError(errorMessage(error, existingId));
        return;
      }

      if (!data) {
        setFormError('حُفظ الطلب دون إرجاع رقم الفاتورة. راجع لوحة التحكم قبل إعادة المحاولة.');
        return;
      }

      setSaved({
        invoiceId: data.id,
        invoiceNumber: data.invoice_number,
        clientName: client.name,
        subtotal: parsedSubtotal,
        vatRate: parsedVatRate,
        total: parsedTotal,
        expectedTotal: check.expectedTotal,
        complianceStatus: data.compliance_status,
        actionRequired: data.action_required,
      });
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  function resetForm() {
    setSaved(null);
    setFormError('');
    setDuplicateId(null);
    setInvoiceNumber('');
    setSubtotal('');
    setTotal('');
    setVatRate(String(DEFAULT_CHECK_POLICY.vatRate));
  }

  function resetXmlState() {
    setXmlFile(null);
    setXmlError('');
    setXmlResult(null);
    setXmlChecks([]);
    setXmlRetry(null);
    setXmlNewRunAllowed(false);
    setXmlDuplicateInvoiceId(null);
    setXmlDragging(false);
  }

  function applyXmlFile(file: File | null) {
    setXmlFile(file);
    setXmlError('');
    setXmlResult(null);
    setXmlChecks([]);
    setXmlRetry(null);
    setXmlNewRunAllowed(false);
    setXmlDuplicateInvoiceId(null);
    if (!file) return;

    const validation = validateXmlUpload(file);
    if (!validation.ok) {
      setXmlError(validation.message);
    }
  }

  function handleXmlFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files && event.target.files.length > 0 ? event.target.files[0] : null;
    applyXmlFile(file);
    event.target.value = '';
  }

  function handleXmlDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setXmlDragging(false);
    if (!canWrite || xmlBusy) return;

    const file = event.dataTransfer.files && event.dataTransfer.files.length > 0
      ? event.dataTransfer.files[0]
      : null;
    if (file) applyXmlFile(file);
  }

  function xmlFileForUpload(file: File): File {
    const mime = normalizeXmlMime(file.type);
    if (XML_UPLOAD_MIME_TYPES.includes(mime)) return file;
    return new File([file], file.name || 'invoice.xml', { type: 'application/xml' });
  }

  async function loadRunChecks(runId: string | null) {
    if (!runId || !orgId) {
      setXmlChecks([]);
      return;
    }

    const { data, error } = await supabase
      .from('invoice_checks')
      .select('code, result, severity, location, message')
      .eq('run_id', runId)
      .eq('organization_id', orgId)
      .order('code', { ascending: true });

    if (error) {
      setXmlChecks([]);
      return;
    }
    setXmlChecks((data || []) as XmlCheckRow[]);
  }

  async function uploadXmlRun(runId: string, file: File, clientName: string, sha256: string) {
    setXmlDuplicateInvoiceId(null);
    const form = new FormData();
    form.append('run_id', runId);
    form.append('file', xmlFileForUpload(file));

    const { data, error } = await supabase.functions.invoke('upload-xml', { body: form });

    if (error) {
      const { code, payload } = await readInvokeError(error);
      const activeInvoiceId = code === 'ACTIVE_OBJECT_EXISTS'
        && typeof payload?.invoice_id === 'string'
        && payload.invoice_id.trim().length > 0
        ? payload.invoice_id
        : null;
      setXmlDuplicateInvoiceId(activeInvoiceId);

      if (code === 'ACTIVE_OBJECT_EXISTS') {
        setXmlNewRunAllowed(false);
      } else if (payload && payload.run_status === 'cleanup_required') {
        setXmlRetry({ runId, file, clientName, sha256 });
        setXmlNewRunAllowed(false);
      } else if (payload && payload.run_status === 'failed') {
        setXmlNewRunAllowed(true);
      } else if (code === 'RUN_ALREADY_FINAL') {
        setXmlNewRunAllowed(true);
      }

      if (payload && payload.cleanup === 'completed' && payload.run_status === 'failed') {
        setXmlError('لم يكتمل الفحص وتم حذف الملف من التخزين. يمكنك بدء فحص جديد.');
      } else {
        setXmlError(describeXmlError(code, payload));
      }
      return;
    }

    const outcome = normalizeUploadResponse(data);
    if (!outcome) {
      setXmlError('لم تُرجع خدمة الفحص نتيجة صالحة. أعد المحاولة.');
      return;
    }

    setXmlResult({
      runId: outcome.runId,
      invoiceId: outcome.invoiceId,
      resultStatus: outcome.resultStatus,
      idempotent: outcome.idempotent,
      fileName: file.name,
      fileSize: file.size,
      clientName,
    });
    setXmlRetry(null);
    setXmlNewRunAllowed(false);
    await loadRunChecks(outcome.runId);
  }

  async function runXmlCheck(forceNewRun = false) {
    if (xmlBusyRef.current || xmlBusy) return;

    setXmlError('');
    setXmlNewRunAllowed(false);
    setXmlRetry(null);
    setXmlDuplicateInvoiceId(null);

    if (!canWrite) {
      setXmlError('ليس لديك صلاحية لتنفيذ هذا الإجراء.');
      return;
    }
    if (!orgId) {
      setXmlError('معرف المؤسسة غير متوفر. أعد تحميل الصفحة.');
      return;
    }

    const client = clients.find((item) => item.id === selectedClientId);
    if (!client) {
      setXmlError('اختر عميلًا مرتبطًا بالمكتب أولًا.');
      return;
    }
    if (!xmlFile) {
      setXmlError('اختر ملف XML أولًا.');
      return;
    }

    const validation = validateXmlUpload(xmlFile);
    if (!validation.ok) {
      setXmlError(validation.message);
      return;
    }

    xmlBusyRef.current = true;
    setXmlBusy(true);
    try {
      const bytes = new Uint8Array(await xmlFile.arrayBuffer());
      const sha256 = await sha256Hex(bytes);
      const nonce = forceNewRun
        ? (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : String(Date.now()))
        : '';
      const idempotencyKey = buildXmlIdempotencyKey(client.id, sha256, nonce);

      const { data, error } = await supabase.rpc('start_check_run', {
        p_client_id: client.id,
        p_idempotency_key: idempotencyKey,
        p_sha256: sha256,
        p_engine_version: ENGINE_VERSION,
        p_rule_set_version: RULE_SET_VERSION,
        p_country_code: SA_POLICY.countryCode,
      });

      if (error) {
        setXmlError(describeXmlError(extractErrorCode(error) || error.code));
        return;
      }

      const run = parseStartCheckRun(data);
      if (!run) {
        setXmlError('تعذر بدء طلب الفحص. أعد المحاولة.');
        return;
      }

      await uploadXmlRun(run.runId, xmlFile, client.name, sha256);
    } catch (error) {
      setXmlError(describeXmlError(extractErrorCode(error)));
    } finally {
      xmlBusyRef.current = false;
      setXmlBusy(false);
    }
  }

  async function handleXmlRetry() {
    if (!xmlRetry || xmlBusyRef.current || xmlBusy) return;

    xmlBusyRef.current = true;
    setXmlBusy(true);
    setXmlError('');
    setXmlDuplicateInvoiceId(null);
    try {
      await uploadXmlRun(xmlRetry.runId, xmlRetry.file, xmlRetry.clientName, xmlRetry.sha256);
    } catch (error) {
      setXmlError(describeXmlError(extractErrorCode(error)));
    } finally {
      xmlBusyRef.current = false;
      setXmlBusy(false);
    }
  }

  if (loading) {
    return (
      <AppShell activeHref="/check">
        <main className="content-page">
          <div className="card" style={{ textAlign: 'center', color: 'var(--color-muted)' }}>
            جاري تحميل العملاء والتحقق من صلاحيات المكتب...
          </div>
        </main>
      </AppShell>
    );
  }

  if (loadError) {
    return (
      <AppShell activeHref="/check">
        <main className="content-page">
          <div className="page-top">
            <span>فحص فاتورة</span>
            <a href="/dashboard">← لوحة الشريك</a>
          </div>
          <section className="card detail-card" role="alert">
            <h1>تعذر فتح شاشة الفحص</h1>
            <p>{loadError}</p>
            <div className="dashboard-actions">
              <a className="btn" href="/login">تسجيل الدخول</a>
              <a className="btn2" href="/dashboard">العودة للوحة</a>
            </div>
          </section>
        </main>
      </AppShell>
    );
  }

  if (clients.length === 0) {
    return (
      <AppShell activeHref="/check">
        <main className="content-page">
          <div className="page-top">
            <span>فحص فاتورة</span>
            <a href="/dashboard">← لوحة الشريك</a>
          </div>
          <section className="card detail-card">
            <h1>لا يوجد عملاء في هذا المكتب بعد</h1>
            <p>أضف عميلًا أولًا من لوحة التحكم، ثم عُد إلى هنا لفحص فاتورة واحدة وحفظها.</p>
            <div className="dashboard-actions">
              {canWrite ? (
                <a className="btn" href="/dashboard">+ إضافة عميل من اللوحة</a>
              ) : (
                <span className="table-note">ليس لديك صلاحية لإضافة عميل. اطلب ذلك من مالك المكتب.</span>
              )}
              <a className="btn2" href="/dashboard">العودة للوحة</a>
            </div>
          </section>
        </main>
      </AppShell>
    );
  }

  const savedView = saved ? getComplianceView(saved.complianceStatus) : null;
  const xmlResultView = xmlResult ? getXmlResultView(xmlResult.resultStatus) : null;

  return (
    <AppShell activeHref="/check">
      <main className="content-page">
        <div className="page-top">
          <span>فحص فاتورة</span>
          <a href="/dashboard">← لوحة الشريك</a>
        </div>

        <section className="card detail-card">
          <h1>فحص ملف XML</h1>
          <p>
            ارفع فاتورة UBL 2.1 بصيغة XML لفحصها على الخادم وحفظ نتيجتها في المكتب.
            يُنشأ طلب فحص مرتبط بالعميل، ويُحفظ الملف في مسار خاص، ثم تُعرض النتيجة
            والفحوص المحفوظة.
          </p>

          <div
            role="note"
            style={{
              padding: '12px 14px',
              marginBottom: '18px',
              background: 'var(--color-warning-surface)',
              border: '1px solid var(--color-warning)',
              borderRadius: '8px',
              color: 'var(--color-text)',
              fontSize: '13px',
              lineHeight: 1.7,
            }}
          >
            <b>{XML_CHECK_SCOPE}</b>
          </div>

          {!canWrite && (
            <div
              role="alert"
              style={{
                padding: '12px 14px',
                marginBottom: '18px',
                background: 'var(--color-info-surface)',
                border: '1px solid var(--color-info)',
                borderRadius: '8px',
                color: 'var(--color-text)',
                fontSize: '13px',
                lineHeight: 1.7,
              }}
            >
              دورك الحالي قارئ (Viewer). تستطيع رؤية النتيجة، لكن لا تستطيع رفع ملف XML:
              {' '}<b>ليس لديك صلاحية لتنفيذ هذا الإجراء.</b>
            </div>
          )}

          {xmlResult && xmlResultView ? (
            <div>
              <div
                className={`result-panel ${xmlResultView.tone === 'ok' ? 'success' : 'error'}`}
                role="status"
              >
                <b>{xmlResultView.label}</b>
                <p>{xmlResultView.note}</p>
              </div>

              <div className="detail-row"><span>العميل</span><span>{xmlResult.clientName}</span></div>
              <div className="detail-row">
                <span>الملف</span>
                <span>{xmlResult.fileName} ({formatFileSize(xmlResult.fileSize)})</span>
              </div>
              <div className="detail-row">
                <span>نتيجة التشغيل</span>
                <span>{xmlResult.resultStatus || 'غير معروفة'}</span>
              </div>
              {xmlResult.idempotent && (
                <div className="detail-row">
                  <span>إعادة استخدام</span>
                  <span>تم إرجاع نتيجة فحص سابق لنفس الملف دون رفع جديد.</span>
                </div>
              )}

              {xmlChecks.length > 0 && (
                <div className="table-scroll" style={{ marginTop: '16px' }}>
                  <table>
                    <thead>
                      <tr>
                        <th>الفحص</th>
                        <th>النتيجة</th>
                        <th>الموقع</th>
                        <th>الرسالة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {xmlChecks.map((check, index) => (
                        <tr key={`${check.code}-${check.location || 'invoice'}-${index}`}>
                          <td><b>{check.code}</b></td>
                          <td>
                            <span
                              className={`badge ${
                                check.result === 'passed'
                                  ? 'ok'
                                  : check.result === 'warning'
                                    ? 'warn'
                                    : 'no'
                              }`}
                            >
                              {getCheckResultLabel(check.result)}
                            </span>
                          </td>
                          <td>{check.location || 'invoice'}</td>
                          <td>{check.message || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <p className="table-note">{XML_CHECK_SCOPE}</p>

              <div className="dashboard-actions" style={{ flexWrap: 'wrap' }}>
                {xmlResult.invoiceId && (
                  <a className="btn" href={`/invoice?id=${xmlResult.invoiceId}`}>عرض تفاصيل الفاتورة</a>
                )}
                {xmlResult.invoiceId && (
                  <a className="btn2" href={`/report?id=${xmlResult.invoiceId}`}>فتح التقرير</a>
                )}
                <button className="btn2" type="button" onClick={resetXmlState}>فحص ملف آخر</button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                runXmlCheck();
              }}
            >
              <label htmlFor="xmlClient">العميل</label>
              <select
                id="xmlClient"
                value={selectedClientId}
                onChange={(event) => setSelectedClientId(event.target.value)}
                required
              >
                <option value="">اختر عميلًا</option>
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}{client.city ? ` — ${client.city}` : ''}
                  </option>
                ))}
              </select>

              <label htmlFor="xmlFile">ملف XML</label>
              <div
                onDragOver={(event) => {
                  if (!canWrite || xmlBusy) return;
                  event.preventDefault();
                  setXmlDragging(true);
                }}
                onDragLeave={() => setXmlDragging(false)}
                onDrop={handleXmlDrop}
                style={{
                  border: `2px dashed ${xmlDragging ? 'var(--color-primary)' : 'var(--color-border)'}`,
                  borderRadius: '8px',
                  padding: '22px',
                  textAlign: 'center',
                  background: xmlDragging ? 'var(--color-page)' : 'var(--color-surface)',
                  marginBottom: '12px',
                  opacity: canWrite ? 1 : 0.65,
                }}
              >
                <input
                  id="xmlFile"
                  type="file"
                  accept=".xml,application/xml,text/xml"
                  onChange={handleXmlFileChange}
                  disabled={!canWrite || xmlBusy}
                  style={{ display: 'none' }}
                />
                <p style={{ margin: '0 0 10px', fontWeight: 600, color: 'var(--color-muted)' }}>
                  {xmlFile ? xmlFile.name : 'اسحب ملف XML هنا أو اختر ملفًا'}
                </p>
                <label
                  htmlFor="xmlFile"
                  className="btn2"
                  style={{
                    display: 'inline-block',
                    cursor: canWrite ? 'pointer' : 'not-allowed',
                    margin: 0,
                  }}
                >
                  اختيار ملف
                </label>
              </div>

              {xmlFile && (
                <p className="table-note" style={{ marginTop: 0 }}>
                  {xmlFile.name} — {formatFileSize(xmlFile.size)}
                </p>
              )}

              {xmlError && (
                <div className="result-panel error" role="alert">
                  <b>لم يتم فحص الملف</b>
                  <p>{xmlError}</p>
                  {xmlDuplicateInvoiceId && (
                    <p>
                      <a href={`/invoice?id=${encodeURIComponent(xmlDuplicateInvoiceId)}`}>
                        فتح الفاتورة المحفوظة ←
                      </a>
                    </p>
                  )}
                </div>
              )}

              {xmlRetry && (
                <div className="dashboard-actions" style={{ flexWrap: 'wrap' }}>
                  <button className="btn2" type="button" onClick={handleXmlRetry} disabled={xmlBusy}>
                    إعادة محاولة التنظيف والفحص
                  </button>
                </div>
              )}

              {xmlNewRunAllowed && (
                <div className="dashboard-actions" style={{ flexWrap: 'wrap' }}>
                  <button
                    className="btn2"
                    type="button"
                    onClick={() => runXmlCheck(true)}
                    disabled={xmlBusy}
                  >
                    بدء فحص جديد لهذا الملف
                  </button>
                </div>
              )}

              <button type="submit" disabled={xmlBusy || !canWrite || !xmlFile}>
                {xmlBusy ? 'جاري رفع الملف وفحصه...' : 'فحص ملف XML وحفظ النتيجة'}
              </button>
            </form>
          )}
        </section>

        <section className="card detail-card">
          <h1>فحص حسابي أولي للفاتورة</h1>
          <p>
            أدخل بيانات الفاتورة يدويًا. سيُحفظ صف حقيقي في المكتب، وتظهر نتيجة حسابية أولية
            قابلة للوصول لاحقًا من صفحة التفاصيل والتقرير.
          </p>

          <div
            role="note"
            style={{
              padding: '12px 14px',
              marginBottom: '18px',
              background: 'var(--color-warning-surface)',
              border: '1px solid var(--color-warning)',
              borderRadius: '8px',
              color: 'var(--color-text)',
              fontSize: '13px',
              lineHeight: 1.7,
            }}
          >
            <b>{INITIAL_CHECK_SCOPE}</b>
          </div>

          {!canWrite && (
            <div
              role="alert"
              style={{
                padding: '12px 14px',
                marginBottom: '18px',
                background: 'var(--color-info-surface)',
                border: '1px solid var(--color-info)',
                borderRadius: '8px',
                color: 'var(--color-text)',
                fontSize: '13px',
                lineHeight: 1.7,
              }}
            >
              دورك الحالي قارئ (Viewer). تستطيع رؤية النموذج والنتائج، لكن لا تستطيع حفظ فحص جديد:
              {' '}<b>ليس لديك صلاحية لتنفيذ هذا الإجراء.</b>
            </div>
          )}

          {saved && savedView ? (
            <div>
              <div className={`result-panel ${savedView.tone === 'ok' ? 'success' : 'error'}`} role="status">
                <b>{savedView.label}</b>
                <p>{savedView.note}</p>
              </div>

              <div className="detail-row"><span>رقم الفاتورة</span><span>{saved.invoiceNumber}</span></div>
              <div className="detail-row"><span>العميل</span><span>{saved.clientName}</span></div>
              <div className="detail-row"><span>قبل الضريبة</span><span>{formatMoney(saved.subtotal)}</span></div>
              <div className="detail-row"><span>نسبة الضريبة</span><span>{saved.vatRate.toFixed(2)}%</span></div>
              <div className="detail-row"><span>الإجمالي المدخل</span><span>{formatMoney(saved.total)}</span></div>
              <div className="detail-row"><span>الإجمالي المتوقع حسابيًا</span><span>{formatMoney(saved.expectedTotal)}</span></div>
              {saved.actionRequired && (
                <div className="detail-row"><span>الإجراء المطلوب</span><span>{saved.actionRequired}</span></div>
              )}

              <p className="table-note">{INITIAL_CHECK_SCOPE}</p>

              <div className="dashboard-actions" style={{ flexWrap: 'wrap' }}>
                <a className="btn" href={`/invoice?id=${saved.invoiceId}`}>عرض تفاصيل الفاتورة</a>
                <a className="btn2" href={`/report?id=${saved.invoiceId}`}>فتح التقرير</a>
                <button className="btn2" type="button" onClick={resetForm}>فحص فاتورة أخرى</button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit}>
              <label htmlFor="client">العميل</label>
              <select
                id="client"
                value={selectedClientId}
                onChange={(event) => setSelectedClientId(event.target.value)}
                required
              >
                <option value="">اختر عميلًا</option>
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}{client.city ? ` — ${client.city}` : ''}
                  </option>
                ))}
              </select>

              <label htmlFor="invoiceNumber">رقم الفاتورة</label>
              <input
                id="invoiceNumber"
                type="text"
                value={invoiceNumber}
                onChange={(event) => setInvoiceNumber(event.target.value)}
                maxLength={100}
                placeholder="مثال: INV-2026-001"
                required
              />

              <label htmlFor="subtotal">المبلغ قبل الضريبة ({DEFAULT_CHECK_POLICY.currency})</label>
              <input
                id="subtotal"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={subtotal}
                onChange={(event) => setSubtotal(event.target.value)}
                placeholder="100.00"
                required
              />

              <label htmlFor="vatRate">نسبة الضريبة %</label>
              <input
                id="vatRate"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={vatRate}
                onChange={(event) => setVatRate(event.target.value)}
                required
              />
              <p className="table-note" style={{ marginTop: '-6px' }}>
                إعداد الفحص الحالي: {DEFAULT_CHECK_POLICY.vatRate}% — يمكنك إدخال نسبة أخرى لرؤية نتيجة تحتاج مراجعة.
              </p>

              <label htmlFor="total">الإجمالي ({DEFAULT_CHECK_POLICY.currency})</label>
              <input
                id="total"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={total}
                onChange={(event) => setTotal(event.target.value)}
                placeholder="115.00"
                required
              />

              {formError && (
                <div className="result-panel error" role="alert">
                  <b>لم يتم حفظ الفاتورة</b>
                  <p>{formError}</p>
                  {duplicateId && (
                    <p><a href={`/invoice?id=${duplicateId}`}>فتح الفاتورة المحفوظة مسبقًا ←</a></p>
                  )}
                </div>
              )}

              <button type="submit" disabled={busy}>
                {busy ? 'جاري الفحص والحفظ...' : 'فحص وحفظ'}
              </button>
            </form>
          )}

          <div
            role="note"
            style={{
              marginTop: '22px',
              padding: '12px 14px',
              border: '1px dashed var(--color-border)',
              borderRadius: '8px',
              color: 'var(--color-muted)',
              fontSize: '13px',
              lineHeight: 1.7,
            }}
          >
            <b>هذا الفحص الحسابي اليدوي مستقل عن فحص XML.</b> لفحص ملف XML كامل وحفظ فاتورته
            استخدم بطاقة «فحص ملف XML» أعلاه. لا يتم فحص QR أو التوقيع الرقمي في أي من المسارين.
          </div>
        </section>

        <footer className="content-footer">
          FatoraCheck - لوحة تشغيل مكاتب المحاسبة<br />
          أداة خاصة لفحص الفواتير وليست خدمة رسمية من هيئة الزكاة والضريبة والجمارك • 2026
        </footer>
      </main>
    </AppShell>
  );
}

export default function CheckPage() {
  return (
    <Suspense fallback={<div style={{ padding: '40px', textAlign: 'center' }}>جاري التحميل...</div>}>
      <CheckContent />
    </Suspense>
  );
}
