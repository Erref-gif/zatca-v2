'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import AppShell from '../../components/AppShell';
import { supabase } from '../../lib/supabase';
import { fetchMembership } from '../../lib/onboarding.mjs';
import { roundMoney, runInitialCheck } from '../../lib/initial-check.mjs';
import {
  INITIAL_CHECK_SCOPE,
  formatMoney,
  getComplianceView,
} from '../../lib/check-presentation.mjs';

type InvoiceRow = {
  id: string;
  client_id: string;
  invoice_number: string;
  subtotal: number;
  vat_rate: number;
  total: number;
  compliance_status: string;
  action_required: string | null;
  created_at: string;
};

type ClientRow = {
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

function ReportContent() {
  const searchParams = useSearchParams();
  const invoiceId = searchParams.get('id') || '';

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [invoice, setInvoice] = useState<InvoiceRow | null>(null);
  const [client, setClient] = useState<ClientRow | null>(null);
  const [organizationName, setOrganizationName] = useState('مساحة المكتب');

  useEffect(() => {
    let mounted = true;

    async function loadReport() {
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
        setLoadError('انتهت الجلسة. سجّل الدخول لعرض التقرير.');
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

      const { data: invoiceRow, error: invoiceError } = await supabase
        .from('invoices')
        .select('id, client_id, invoice_number, subtotal, vat_rate, total, compliance_status, action_required, created_at')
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

      const [{ data: clientRow }, { data: orgRow }] = await Promise.all([
        supabase
          .from('clients')
          .select('name, city, vat_number')
          .eq('id', typedInvoice.client_id)
          .eq('organization_id', membership.organization_id)
          .maybeSingle(),
        supabase
          .from('organizations')
          .select('name')
          .eq('id', membership.organization_id)
          .maybeSingle(),
      ]);

      if (!mounted) return;
      setClient((clientRow as ClientRow) || null);
      setOrganizationName(orgRow?.name || 'مساحة المكتب');
      setLoading(false);
    }

    loadReport();
    return () => {
      mounted = false;
    };
  }, [invoiceId]);

  if (loading) {
    return (
      <AppShell activeHref="/report">
        <main className="content-page">
          <div className="card" style={{ textAlign: 'center', color: 'var(--color-muted)' }}>
            جاري تحميل بيانات التقرير من قاعدة البيانات...
          </div>
        </main>
      </AppShell>
    );
  }

  if (loadError) {
    return (
      <AppShell activeHref="/report">
        <main className="content-page">
          <section className="card detail-card" role="alert">
            <h1>تعذر عرض التقرير</h1>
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
      <AppShell activeHref="/report">
        <main className="content-page">
          <section className="card detail-card">
            <h1>لا يوجد تقرير لهذه الفاتورة</h1>
            <p>لم يتم تحديد فاتورة صالحة، أو أنها غير موجودة داخل مكتبك الحالي.</p>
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
  const taxAmount = roundMoney(subtotal * vatRate / 100);
  const arithmetic = runInitialCheck({ subtotal, vatRate, total });

  return (
    <>
      <style jsx global>{`
        @media print {
          body { background: #ffffff !important; color: #000000 !important; }
          .app-topbar, .app-sidebar, .page-top, button, .content-footer, .table-note { display: none !important; }
          .app-shell { display: block !important; }
          .app-content { padding: 0 !important; margin: 0 !important; }
          .detail-card { border: none !important; box-shadow: none !important; padding: 0 !important; margin: 0 !important; width: 100% !important; max-width: none !important; }
          @page { size: A4; margin: 20mm; }
        }
      `}</style>
      <AppShell activeHref="/report">
        <main className="content-page">
          <div className="page-top">
            <span>تقرير فحص حسابي أولي</span>
            <a href={`/invoice?id=${invoice.id}`}>← تفاصيل الفاتورة</a>
          </div>

          <section className="card detail-card" style={{ borderTop: '4px solid var(--color-primary)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '16px', borderBottom: '1px solid var(--color-border)', paddingBottom: '16px', marginBottom: '20px', flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: '12px', color: 'var(--color-muted)', fontWeight: 700, letterSpacing: '0.5px' }}>FATORACHECK ARITHMETIC CHECK</div>
                <h1 style={{ margin: '4px 0', fontSize: '24px', color: 'var(--color-primary)' }}>تقرير فحص حسابي أولي</h1>
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--color-muted)' }}>صادر عن: <b>{organizationName}</b></p>
              </div>
              <div style={{ border: '1px solid var(--color-info)', color: 'var(--color-info)', padding: '8px 14px', borderRadius: '8px', fontWeight: 700, fontSize: '12px', textAlign: 'center', background: 'var(--color-info-surface)' }}>
                نتيجة حسابية أولية<br />
                <span style={{ fontSize: '10px', fontWeight: 600 }}>وليست اعتمادًا حكوميًا</span>
              </div>
            </div>

            <p style={{ color: 'var(--color-muted)', fontSize: '14px', lineHeight: 1.8, marginBottom: '20px' }}>
              يعرض هذا التقرير القيم المحفوظة لفاتورة <b>{invoice.invoice_number}</b> الخاصة بالعميل
              <b> {client?.name || 'غير متوفر'}</b>، ونتيجة الفحص الحسابي الأولي المبنية عليها.
              لا يتضمن التقرير تحققًا من XML أو QR أو التوقيع الرقمي، ولا يمثل اعتمادًا حكوميًا.
            </p>

            <table>
              <tbody>
                <tr><td>رقم الفاتورة</td><td>{invoice.invoice_number}</td></tr>
                <tr><td>العميل</td><td>{client?.name || 'غير متوفر'}</td></tr>
                <tr><td>مدينة العميل</td><td>{client?.city || 'غير مسجل'}</td></tr>
                <tr><td>الرقم الضريبي للعميل</td><td>{client?.vat_number || 'غير مسجل'}</td></tr>
                <tr><td>تاريخ الإدخال (وليس تاريخ الفاتورة)</td><td>{formatDate(invoice.created_at)}</td></tr>
                <tr><td>المبلغ قبل الضريبة</td><td>{formatMoney(subtotal)}</td></tr>
                <tr><td>نسبة الضريبة المحفوظة</td><td>{vatRate.toFixed(2)}%</td></tr>
                <tr><td>مبلغ الضريبة حسب المدخلات</td><td>{formatMoney(taxAmount)}</td></tr>
                <tr><td>الإجمالي المحفوظ</td><td>{formatMoney(total)}</td></tr>
                <tr><td>الإجمالي المتوقع حسابيًا</td><td>{formatMoney(arithmetic.expectedTotal)}</td></tr>
                <tr>
                  <td>نتيجة الفحص الحسابي</td>
                  <td><span className={`badge ${view.tone === 'ok' ? 'ok' : view.tone === 'pending' ? 'pending' : 'warn'}`}>{view.label}</span></td>
                </tr>
                {invoice.action_required && (
                  <tr><td>الإجراء المطلوب</td><td>{invoice.action_required}</td></tr>
                )}
              </tbody>
            </table>

            <div
              role="note"
              style={{
                marginTop: '20px',
                padding: '12px 14px',
                background: 'var(--color-warning-surface)',
                border: '1px solid var(--color-warning)',
                borderRadius: '8px',
                color: 'var(--color-text)',
                fontSize: '13px',
                lineHeight: 1.8,
              }}
            >
              <b>{INITIAL_CHECK_SCOPE}</b>
              <br />
              لم يتم حفظ سجلات تفصيلية في invoice_checks أو reports ضمن هذه المرحلة؛ التقرير يعرض ملخص الفاتورة المحفوظ فقط.
            </div>

            <button type="button" onClick={() => window.print()} style={{ marginTop: 24 }}>
              طباعة / تصدير التقرير كـ PDF ←
            </button>

            <p className="table-note" style={{ marginTop: 14 }}>
              عند الطباعة، اختر &quot;حفظ كـ PDF&quot; من المتصفح. هذا التقرير أداة عمل للمكتب وليس شهادة أو اعتمادًا رسميًا.
            </p>
          </section>

          <footer className="content-footer">
            FatoraCheck - لوحة تشغيل مكاتب المحاسبة<br />
            أداة خاصة لفحص الفواتير وليست خدمة رسمية من هيئة الزكاة والضريبة والجمارك • 2026
          </footer>
        </main>
      </AppShell>
    </>
  );
}

export default function ReportPage() {
  return (
    <Suspense fallback={<div style={{ padding: '40px', textAlign: 'center' }}>جاري التحميل...</div>}>
      <ReportContent />
    </Suspense>
  );
}
