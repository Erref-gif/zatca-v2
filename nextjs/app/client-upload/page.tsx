'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from '../../components/AppShell';
import { checkInvoice, SUPPORTED_COUNTRY } from '../../lib/check-invoice.mjs';
import { getStoredClients, getStoredInvoices, addStoredInvoice, isAuthenticated } from '../../lib/dashboard-model.mjs';

export default function ClientUploadPage() {
  const router = useRouter();
  useEffect(() => {
    if (!isAuthenticated()) {
      router.push('/login');
    }
  }, [router]);

  const clients = getStoredClients();
  const [invoiceId, setInvoiceId] = useState('INV-1004');
  const [clientId, setClientId] = useState(clients[0]?.id || 'nour');
  const [subtotal, setSubtotal] = useState('200');
  const [vatRate, setVatRate] = useState('15');
  const [total, setTotal] = useState('230');
  const [result, setResult] = useState<{ status: string; ruleCode?: string; message: string; expectedTotal: number; totalCount: number } | null>(null);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const sub = Number.parseFloat(subtotal) || 0;
    const vat = Number.parseFloat(vatRate) || 0;
    const tot = Number.parseFloat(total) || 0;

    const check = checkInvoice(sub, vat, tot, SUPPORTED_COUNTRY);
    const isOk = check.status === 'passed';
    let ruleCode = undefined;
    let message = 'الفاتورة مطابقة لمتطلبات الزكاة والضريبة (PASSED).';
    let action = 'لا يوجد إجراء';

    if (check.status === 'rejected-vat') {
      ruleCode = 'BR-KSA-08';
      message = 'مرفوضة - نسبة الضريبة غير صحيحة. يجب أن تكون 15%.';
      action = 'صحح نسبة الضريبة إلى 15%';
    } else if (check.status === 'rejected-total') {
      ruleCode = 'BR-KSA-09';
      message = `مرفوضة - الإجمالي غير صحيح. الإجمالي الصحيح هو ${check.expectedTotal.toFixed(2)} ريال.`;
      action = `صحح الإجمالي إلى ${check.expectedTotal.toFixed(2)} ريال`;
    }

    addStoredInvoice({
      id: invoiceId,
      client: clientId,
      total: `${tot.toFixed(2)} ريال`,
      ok: isOk,
      action,
      page: 'invoice.html',
    });

    const currentInvoices = getStoredInvoices();

    setResult({
      status: isOk ? 'passed' : 'rejected',
      ruleCode,
      message,
      expectedTotal: check.expectedTotal,
      totalCount: currentInvoices.length,
    });
  }

  return (
    <AppShell activeHref="/client-upload">
      <main className="content-page">
        <div className="page-top">
          <span>بوابة رفع فواتير العملاء والتحقق</span>
          <a href="/dashboard">← لوحة الشريك</a>
        </div>
        <section className="card detail-card">
          <h1>رابط رفع فواتير العميل مع التحقق الحتمي</h1>
          <p>أدخل بيانات الفاتورة. سيتم فحصها فوراً بدالة التحقق الحتمية وحفظها في التخزين المشترك لتحديث لوحة الشريك تلقائياً.</p>

          <form onSubmit={handleSubmit} style={{ marginTop: '16px' }}>
            <label htmlFor="cSelect">العميل</label>
            <select
              id="cSelect"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              style={{ width: '100%', padding: '12px', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-surface)', color: 'var(--color-text)', marginBottom: '14px' }}
            >
              {clients.map((c: { id: string; name: string; city: string }) => (
                <option key={c.id} value={c.id}>{c.name} ({c.city})</option>
              ))}
            </select>

            <label htmlFor="invId">رقم الفاتورة</label>
            <input
              id="invId"
              type="text"
              value={invoiceId}
              onChange={(e) => setInvoiceId(e.target.value)}
              required
            />

            <label htmlFor="sub">المبلغ قبل الضريبة</label>
            <input
              id="sub"
              type="number"
              step="0.01"
              value={subtotal}
              onChange={(e) => setSubtotal(e.target.value)}
              required
            />

            <label htmlFor="vatRate">نسبة الضريبة %</label>
            <input
              id="vatRate"
              type="number"
              step="0.01"
              value={vatRate}
              onChange={(e) => setVatRate(e.target.value)}
              required
            />

            <label htmlFor="tot">الإجمالي</label>
            <input
              id="tot"
              type="number"
              step="0.01"
              value={total}
              onChange={(e) => setTotal(e.target.value)}
              required
            />

            <button type="submit" style={{ marginTop: 20 }}>
              فحص وإرسال الفاتورة إلى لوحة الشريك
            </button>
          </form>

          {result && (
            <div className={`result-panel ${result.status === 'passed' ? 'success' : 'error'}`} role="status" style={{ marginTop: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <b>{result.status === 'passed' ? 'مقبولة - PASSED' : 'مرفوضة - REJECTED'}</b>
                {result.ruleCode && <span style={{ fontFamily: 'monospace', background: 'rgba(0,0,0,0.1)', padding: '2px 6px', borderRadius: '4px', fontSize: '12px' }}>{result.ruleCode}</span>}
              </div>
              <p>{result.message}</p>
              <div style={{ marginTop: '12px', fontSize: '13px' }}>
                <a href="/dashboard" style={{ color: 'var(--color-primary)', fontWeight: 700, textDecoration: 'underline' }}>
                  تم تحديث لوحة الشريك: أصبح عدد الفواتير {result.totalCount} فواتير ←
                </a>
              </div>
            </div>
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
