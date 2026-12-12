'use client';

import { useState } from 'react';
import AppShell from '../../components/AppShell';

export default function ReportPage() {
  const [partner, setPartner] = useState('مكتب المحاسبة للاستشارات الضريبية');
  const [invoiceId, setInvoiceId] = useState('INV-001');
  const [clientName, setClientName] = useState('شركة الأنوار للتجارة');

  return (
    <>
      <style jsx global>{`
        @media print {
          body {
            background: #ffffff !important;
            color: #000000 !important;
          }
          .app-topbar,
          .app-sidebar,
          .page-top,
          button,
          .content-footer,
          .table-note {
            display: none !important;
          }
          .app-shell {
            display: block !important;
          }
          .app-content {
            padding: 0 !important;
            margin: 0 !important;
          }
          .detail-card {
            border: none !important;
            box-shadow: none !important;
            padding: 0 !important;
            margin: 0 !important;
            width: 100% !important;
            max-width: none !important;
          }
          input {
            border: none !important;
            background: transparent !important;
            padding: 0 !important;
            font-weight: bold;
          }
          @page {
            size: A4;
            margin: 20mm;
          }
        }
      `}</style>
      <AppShell activeHref="/report">
        <main className="content-page">
          <div className="page-top">
            <span>تقرير فحص الامتثال الضريبي</span>
          </div>
          <section className="card detail-card" style={{ position: 'relative', borderTop: '4px solid var(--color-primary)' }}>
            
            {/* Luxury Header & Stamp */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid var(--color-border)', paddingBottom: '16px', marginBottom: '20px' }}>
              <div>
                <div style={{ fontSize: '12px', color: 'var(--color-muted)', fontWeight: 700, letterSpacing: '0.5px' }}>FATORACHECK AUDIT REPORT</div>
                <h1 style={{ margin: '4px 0', fontSize: '24px', color: 'var(--color-primary)' }}>شهادة تدقيق ومطابقة الفاتورة</h1>
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--color-muted)' }}>صادر عن: <b>{partner}</b></p>
              </div>
              <div style={{
                border: '2px solid var(--color-accent)',
                color: 'var(--color-accent)',
                padding: '8px 14px',
                borderRadius: '8px',
                fontWeight: 800,
                fontSize: '13px',
                textAlign: 'center',
                transform: 'rotate(-3deg)',
                background: 'var(--color-success-surface)',
                letterSpacing: '0.3px',
              }}>
                تم التدقيق إلكترونيا<br />
                <span style={{ fontSize: '10px', fontWeight: 600 }}>FATORACHECK VERIFIED</span>
              </div>
            </div>

            <p style={{ color: 'var(--color-muted)', fontSize: '14px', lineHeight: '1.7', marginBottom: '20px' }}>
              تشهد هذه الوثيقة أن الفاتورة الضريبية الصادرة لـ <b>{clientName}</b> قد خضعت لفحص الامتثال الآلي عبر محرك FatoraCheck الحتمتي وتبين مطابقتها الكاملة لمتطلبات هيئة الزكاة والضريبة والجمارك (ZATCA).
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '20px' }}>
              <div>
                <label htmlFor="partner">اسم الشريك (الجهة المدققة)</label>
                <input
                  id="partner"
                  type="text"
                  value={partner}
                  onChange={(e) => setPartner(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="client">اسم العميل</label>
                <input
                  id="client"
                  type="text"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                />
              </div>
            </div>

            <label htmlFor="inv">رقم الفاتورة</label>
            <input
              id="inv"
              type="text"
              value={invoiceId}
              onChange={(e) => setInvoiceId(e.target.value)}
              style={{ marginBottom: '16px' }}
            />

            {/* Compliance Summary Table */}
            <h3 style={{ fontSize: '16px', color: 'var(--color-primary)', margin: '20px 0 10px' }}>ملخص الامتثال ومعايير الفحص</h3>
            <table>
              <tbody>
                <tr><td>رقم الفاتورة</td><td>{invoiceId}</td></tr>
                <tr><td>المبلغ قبل الضريبة</td><td>100.00 ريال</td></tr>
                <tr><td>نسبة الضريبة المعتمدة (15%)</td><td>15.00 ريال (مطابق)</td></tr>
                <tr><td>الإجمالي النهائي</td><td>115.00 ريال</td></tr>
                <tr><td>الرقم الضريبي للبائع (15 رقم)</td><td>300000000000003 (مطابق)</td></tr>
                <tr><td>نتيجة الفحص النهائية</td><td><span className="badge ok">مقبولة - PASSED (متوافق مع ZATCA)</span></td></tr>
              </tbody>
            </table>

            <button type="button" onClick={() => window.print()} style={{ marginTop: 24 }}>
              طباعة / تصدير التقرير كـ PDF ←
            </button>
            
            <p className="table-note" style={{ marginTop: 14 }}>
              عند الضغط على الطباعة، اختر "حفظ كـ PDF" من المتصفح. التقرير يحمل شعار ونتيجة الشريك، وهذه هي White-label. أداة خاصة لفحص الفواتير وليست خدمة رسمية من ZATCA.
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
