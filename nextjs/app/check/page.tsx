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

type ClientRow = {
  id: string;
  name: string;
  city: string | null;
  vat_number: string | null;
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

  return (
    <AppShell activeHref="/check">
      <main className="content-page">
        <div className="page-top">
          <span>فحص فاتورة واحدة</span>
          <a href="/dashboard">← لوحة الشريك</a>
        </div>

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
            <b>فحص XML غير مفعّل بعد.</b> لا يتم رفع أي ملف XML في هذه المرحلة، ولا يتم فحص QR
            أو التوقيع الرقمي. هذه الشاشة تفحص الأرقام المدخلة يدويًا فقط.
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
