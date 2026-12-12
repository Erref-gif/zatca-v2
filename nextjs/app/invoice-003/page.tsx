import type { Metadata } from 'next';
import AppShell from '../../components/AppShell';

export const metadata: Metadata = { title: 'تفاصيل الفاتورة - FatoraCheck' };

const invoiceRows = [
  ['البائع', 'شركة الواحة للتوريد'],
  ['الرقم الضريبي', 'غير موجود - ناقص'],
  ['المشتري', 'مؤسسة النجاح'],
  ['المبلغ قبل الضريبة', '500.00 ر.س'],
  ['نسبة الضريبة', '15%'],
  ['مبلغ الضريبة', '75.00 ر.س'],
  ['الإجمالي', '575.00 ر.س'],
];

export default function Invoice003Page() {
  return (
    <AppShell activeHref="/dashboard">
      <main className="content-page">
        <div className="page-top"><span>INV-003</span><a href="/dashboard">← لوحة الشريك</a></div>
        <section className="detail-card">
          <h1>فاتورة INV-003</h1>
          <p>صادرة بتاريخ 09 ديسمبر 2026 - الدمام</p>
          {invoiceRows.map(([label, value]) => <div className="detail-row" key={label}><span>{label}</span><span>{value}</span></div>)}
          <div className="result-panel error">
            <b>مرفوضة - REJECTED</b>
            <p>الرقم الضريبي للبائع ناقص. لا يمكن قبول فاتورة إلكترونية بدون رقم ضريبي صحيح مكون من 15 رقم، حسب متطلبات هيئة الزكاة والضريبة والجمارك.</p>
          </div>
        </section>
      </main>
      <footer className="content-footer">FatoraCheck - نسخة الشركاء - 2026</footer>
      <section className="correction-card">
        <h3>طريقة التصحيح</h3>
        <p>أضف رقما ضريبيا مكونا من 15 رقما يبدأ وينتهي بالرقم 3، ثم أعد الفحص</p>
        <a href="/report">تحميل تقرير PDF</a><span> | </span><a href="/">إعادة فحص</a>
      </section>
    </AppShell>
  );
}
