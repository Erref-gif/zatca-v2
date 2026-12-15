'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import AppShell from '../../components/AppShell';
import { supabase } from '../../lib/supabase';
import { fetchMembership } from '../../lib/onboarding.mjs';
import { roundMoney, runInitialCheck } from '../../lib/initial-check.mjs';
import {
  INITIAL_CHECK_SCOPE,
  buildActionRequired,
  formatMoney,
  getComplianceView,
  getRoleLabel,
  hasWriteRole,
} from '../../lib/check-presentation.mjs';

type InvoiceRow = {
  id: string;
  organization_id: string;
  client_id: string;
  invoice_number: string;
  subtotal: number;
  vat_rate: number;
  total: number;
  processing_status: string;
  compliance_status: string;
  action_required: string | null;
  created_at: string;
};

type ClientRow = {
  id: string;
  name: string;
  city: string | null;
  vat_number: string | null;
};

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'غير معروف';
  return new Intl.DateTimeFormat('ar-SA', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function InvoiceDetailContent() {
  const searchParams = useSearchParams();
  const invoiceId = searchParams.get('id') || '';

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [invoice, setInvoice] = useState<InvoiceRow | null>(null);
  const [client, setClient] = useState<ClientRow | null>(null);
  const [role, setRole] = useState('viewer');
  const [orgId, setOrgId] = useState<string | null>(null);
  const [rechecking, setRechecking] = useState(false);
  const [notice, setNotice] = useState('');

  const canWrite = hasWriteRole(role);

  useEffect(() => {
    let mounted = true;

    async function loadInvoice() {
      if (!invoiceId) {
        setNotFound(true);
        setLoading(false);
        return;
      }

      if (!isUuid(invoiceId)) {
        setNotFound(true);
        setLoading(false);
        return;
      }

      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (!mounted) return;
      if (authError || !authData?.user) {
        setLoadError('انتهت الجلسة. سجّل الدخول لعرض الفاتورة.');
        setLoading(false);
        return;
      }

      const { membership, error: membershipError } = await fetchMembership(supabase, authData.user.id);
      if (!mounted) return;
      if (membershipError || !membership) {
        setLoadError('تعذر التحقق من عضوية المكتب.');
        setLoading(false);
        return;
      }

      setRole(membership.role || 'viewer');
      setOrgId(membership.organization_id);

      const { data: invoiceRow, error: invoiceError } = await supabase
        .from('invoices')
        .select('id, organization_id, client_id, invoice_number, subtotal, vat_rate, total, processing_status, compliance_status, action_required, created_at')
        .eq('id', invoiceId)
        .eq('organization_id', membership.organization_id)
        .maybeSingle();

      if (!mounted) return;
      if (invoiceError) {
        setLoadError('تعذر تحميل الفاتورة. تحقق من الاتصال ثم أعد المحاولة.');
        setLoading(false);
        return;
      }
      if (!invoiceRow) {
        setNotFound(true);
        setLoading(false);
        return;
      }

      const typedInvoice = invoiceRow as InvoiceRow;
      setInvoice(typedInvoice);

      const { data: clientRow } = await supabase
        .from('clients')
        .select('id, name, city, vat_number')
        .eq('id', typedInvoice.client_id)
        .eq('organization_id', membership.organization_id)
        .maybeSingle();

      if (!mounted) return;
      setClient((clientRow as ClientRow) || null);
      setLoading(false);
    }

    loadInvoice();
    return () => {
      mounted = false;
    };
  }, [invoiceId]);

  async function handleRecheck() {
    if (!invoice || !orgId || rechecking) return;
    if (!canWrite) {
      setNotice('ليس لديك صلاحية لتنفيذ هذا الإجراء.');
      return;
    }

    setRechecking(true);
    setNotice('');
    try {
      const result = runInitialCheck({
        subtotal: Number(invoice.subtotal),
        vatRate: Number(invoice.vat_rate),
        total: Number(invoice.total),
      });
      const actionRequired = buildActionRequired(result);

      const { data: updated, error } = await supabase
        .from('invoices')
        .update({
          compliance_status: result.status,
          action_required: actionRequired,
          processing_status: 'parsed',
        })
        .eq('id', invoice.id)
        .eq('organization_id', orgId)
        .select('id, organization_id, client_id, invoice_number, subtotal, vat_rate, total, processing_status, compliance_status, action_required, created_at')
        .single();

      if (error) {
        setNotice(
          error.code === '42501' || /permission|policy|row-level/i.test(error.message || '')
            ? 'ليس لديك صلاحية لتنفيذ هذا الإجراء.'
            : 'تعذر تحديث ملخص الفحص. أعد المحاولة.'
        );
        return;
      }

      setInvoice(updated as InvoiceRow);
      setNotice(
        'تمت إعادة الحساب من القيم المحفوظة وتحديث ملخص الفاتورة فقط. لم يتم إنشاء سجل في invoice_checks لأن الحفظ التفصيلي غير مفعّل في هذه المرحلة.'
      );
    } finally {
      setRechecking(false);
    }
  }

  if (loading) {
    return (
      <AppShell activeHref="/invoice">
        <main className="content-page">
          <div className="card" style={{ textAlign: 'center', color: 'var(--color-muted)' }}>
            جاري تحميل الفاتورة من قاعدة البيانات...
          </div>
        </main>
      </AppShell>
    );
  }

  if (loadError) {
    return (
      <AppShell activeHref="/invoice">
        <main className="content-page">
          <section className="card detail-card" role="alert">
            <h1>تعذر عرض الفاتورة</h1>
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

  if (notFound || !invoice) {
    return (
      <AppShell activeHref="/invoice">
        <main className="content-page">
          <section className="card detail-card">
            <h1>الفاتورة غير موجودة</h1>
            <p>لم نجد فاتورة بهذا المعرف مرتبطة بمكتبك الحالي. قد يكون الرابط قديمًا أو يعود لمكتب آخر.</p>
            <div className="dashboard-actions">
              <a className="btn" href="/check">فحص فاتورة جديدة</a>
              <a className="btn2" href="/dashboard">العودة للوحة</a>
            </div>
          </section>
        </main>
      </AppShell>
    );
  }

  const view = getComplianceView(invoice.compliance_status);
  const subtotal = Number(invoice.subtotal);
  const vatRate = Number(invoice.vat_rate);
  const total = Number(invoice.total);
  const expectedTax = roundMoney(subtotal * vatRate / 100);
  const arithmetic = runInitialCheck({ subtotal, vatRate, total });

  return (
    <AppShell activeHref="/invoice">
      <main className="content-page" style={{ paddingTop: '8px' }}>
        <div className="page-top">
          <span>{invoice.invoice_number}</span>
          <a href="/dashboard">← لوحة الشريك</a>
        </div>

        <section className="card detail-card">
          <h1>فاتورة {invoice.invoice_number}</h1>
          <p>القيم التالية محفوظة في قاعدة بيانات المكتب. تاريخ الإدخال: {formatDate(invoice.created_at)}</p>

          <div className="detail-row"><span>العميل</span><span>{client?.name || 'غير متوفر'}</span></div>
          <div className="detail-row"><span>نوع النتيجة</span><span>فحص حسابي أولي</span></div>
          <div className="detail-row"><span>مدينة العميل</span><span>{client?.city || 'غير مسجل'}</span></div>
          <div className="detail-row"><span>الرقم الضريبي للعميل</span><span>{client?.vat_number || 'غير مسجل'}</span></div>
          <div className="detail-row"><span>المبلغ قبل الضريبة</span><span>{formatMoney(subtotal)}</span></div>
          <div className="detail-row"><span>نسبة الضريبة</span><span>{vatRate.toFixed(2)}%</span></div>
          <div className="detail-row"><span>مبلغ الضريبة حسب المدخلات</span><span>{formatMoney(expectedTax)}</span></div>
          <div className="detail-row"><span>الإجمالي المحفوظ</span><span>{formatMoney(total)}</span></div>
          <div className="detail-row"><span>تاريخ الإدخال (وليس تاريخ الفاتورة)</span><span>{formatDate(invoice.created_at)}</span></div>
          <div className="detail-row"><span>دور المستخدم</span><span>{getRoleLabel(role)}</span></div>

          <div className={`result-panel ${view.tone === 'ok' ? 'success' : 'error'}`} role="status">
            <b>{view.label}</b>
            <p>{view.note}</p>
            {invoice.action_required && <p>{invoice.action_required}</p>}
            {view.tone !== 'ok' && arithmetic.expectedTotal !== total && (
              <p>الإجمالي المتوقع حسابيًا: {formatMoney(arithmetic.expectedTotal)}</p>
            )}
          </div>

          <p className="table-note">{INITIAL_CHECK_SCOPE}</p>

          {notice && (
            <div className="result-panel" role="status" style={{ background: 'var(--color-info-surface)', border: '1px solid var(--color-info)' }}>
              <p style={{ margin: 0 }}>{notice}</p>
            </div>
          )}

          <div className="dashboard-actions" style={{ flexWrap: 'wrap' }}>
            <a className="btn" href={`/report?id=${invoice.id}`}>فتح التقرير</a>
            {canWrite && (
              <button className="btn2" type="button" onClick={handleRecheck} disabled={rechecking}>
                {rechecking ? 'جاري إعادة الحساب...' : 'إعادة الفحص'}
              </button>
            )}
            <a className="btn2" href={`/check?client=${invoice.client_id}`}>فحص فاتورة أخرى</a>
            <a className="btn2" href="/dashboard">العودة للوحة</a>
          </div>
          {!canWrite && (
            <p className="table-note">دورك الحالي قارئ. لا تملك صلاحية إعادة الفحص أو تعديل ملخص الفاتورة.</p>
          )}
        </section>

        <footer className="content-footer">
          FatoraCheck - لوحة تشغيل مكاتب المحاسبة<br />
          أداة خاصة لفحص الفواتير وليست خدمة رسمية من هيئة الزكاة والضريبة والجمارك • 2026
        </footer>
      </main>
    </AppShell>
  );
}

export default function InvoicePage() {
  return (
    <Suspense fallback={<div style={{ padding: '40px', textAlign: 'center' }}>جاري التحميل...</div>}>
      <InvoiceDetailContent />
    </Suspense>
  );
}
