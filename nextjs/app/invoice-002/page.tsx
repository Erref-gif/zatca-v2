import type { Metadata } from 'next';
import AppShell from '../../components/AppShell';

export const metadata: Metadata = { title: 'تفاصيل الفاتورة - FatoraCheck' };

const invoiceRows = [
  ['البائع', 'شركة الأفق للخدمات'],
  ['الرقم الضريبي', '300987654300005'],
  ['المشتري', 'مؤسسة المستقبل'],
  ['المبلغ قبل الضريبة', '200.00 ر.س'],
  ['نسبة الضريبة', '10% - غير صحيحة'],
  ['مبلغ الضريبة', '20.00 ر.س'],
  ['الإجمالي', '220.00 ر.س'],
];

export default function Invoice002Page() {
  return (
    <AppShell activeHref="/dashboard">
      <main className="content-page">
        <div className="page-top"><span>INV-002</span><a href="/dashboard">← لوحة الشريك</a></div>
        <section className="detail-card">
          <h1>فاتورة INV-002</h1>
          <p>صادرة بتاريخ 09 ديسمبر 2026 - جدة</p>
          {invoiceRows.map(([label, value]) => <div className="detail-row" key={label}><span>{label}</span><span>{value}</span></div>)}
          <div className="result-panel error">
            <b>مرفوضة - REJECTED</b>
            <p>نسبة الضريبة يجب أن تكون 15% حسب أنظمة هيئة الزكاة والضريبة والجمارك. النسبة المدخلة هي 10%، لذلك الإجمالي غير صحيح. الإجمالي الصحيح يجب أن يكون 230.00 ر.س.</p>
          </div>
        </section>
      </main>
      <footer className="content-footer">FatoraCheck - نسخة الشركاء - 2026</footer>
      <section className="correction-card">
        <h3>طريقة التصحيح</h3>
        <p>صحح الإجمالي إلى 115.00 ريال، ثم أعد الفحص</p>
        <a href="/report">تحميل تقرير PDF</a><span> | </span><a href="/">إعادة فحص</a>
      </section>
    </AppShell>
  );
}
