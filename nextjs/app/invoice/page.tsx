'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import AppShell from '../../components/AppShell';
import { getStoredInvoices, getStoredClients, dashboardData } from '../../lib/dashboard-model.mjs';

function InvoiceDetailContent() {
  const searchParams = useSearchParams();
  const id = searchParams.get('id') || 'INV-001';

  const invoices = getStoredInvoices().length > 0 ? getStoredInvoices() : dashboardData.invoices;
  const clients = getStoredClients().length > 0 ? getStoredClients() : dashboardData.clients;

  const invoice = invoices.find((i: any) => i.id === id) || invoices[0] || {
    id: 'INV-001',
    client: 'nour',
    total: '115.00 ريال',
    ok: true,
    action: 'لا يوجد إجراء',
  };

  const client = clients.find((c: any) => c.id === invoice.client) || clients[0];

  const totalNum = parseFloat(String(invoice.total).replace(/[^0-9.]/g, '')) || 115;
  const beforeTax = (totalNum / 1.15).toFixed(2);
  const taxAmt = (totalNum - parseFloat(beforeTax)).toFixed(2);

  const invoiceRows = [
    ['البائع', client?.name || 'شركة النور للتجارة'],
    ['الرقم الضريبي', '300123456700003'],
    ['المشتري', client ? `مؤسسة ${client.name.replace('شركة ', '').replace('مؤسسة ', '')}` : 'مؤسسة الهدف'],
    ['المبلغ قبل الضريبة', `${beforeTax} ر.س`],
    ['نسبة الضريبة', '15%'],
    ['مبلغ الضريبة', `${taxAmt} ر.س`],
    ['الإجمالي', `${totalNum.toFixed(2)} ر.س`],
  ];

  return (
    <AppShell activeHref="/invoice">
      <main className="content-page" style={{ paddingTop: '8px' }}>
        <div className="page-top">
          <span>{invoice.id}</span>
          <a href="/dashboard">← لوحة الشريك</a>
        </div>
        <section className="detail-card">
          <h1>فاتورة {invoice.id}</h1>
          <p>صادرة بتاريخ 09 ديسمبر 2026 - {client?.city || 'الرياض'}</p>
          {invoiceRows.map(([label, value]) => (
            <div className="detail-row" key={label}>
              <span>{label}</span>
              <span>{value}</span>
            </div>
          ))}
          {invoice.ok ? (
            <div className="result-panel success">
              <b>مقبولة - PASSED</b>
              <p>الفاتورة مطابقة لمتطلبات هيئة الزكاة والضريبة والجمارك. نسبة الضريبة صحيحة، الإجمالي صحيح، والرقم الضريبي موجود.</p>
            </div>
          ) : (
            <div className="result-panel error">
              <b>مرفوضة - REJECTED</b>
              <p>{invoice.action}. يرجى تصحيح الفاتورة لضمان الامتثال لمتطلبات هيئة الزكاة والضريبة والجمارك.</p>
            </div>
          )}
        </section>
      </main>
      <footer className="content-footer">FatoraCheck - نسخة الشركاء - 2026</footer>
      <section className="correction-card">
        <h3>طريقة التصحيح</h3>
        <p>{invoice.ok ? 'لا يوجد إجراء - الفاتورة مقبولة' : invoice.action}</p>
        <a href="/report">تحميل تقرير PDF</a>
        <span> | </span>
        <a href="/">إعادة فحص</a>
      </section>
    </AppShell>
  );
}

export default function InvoicePage() {
  return (
    <Suspense fallback={<div>جاري التحميل...</div>}>
      <InvoiceDetailContent />
    </Suspense>
  );
}
