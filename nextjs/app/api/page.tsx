import type { Metadata } from 'next';
import AppShell from '../../components/AppShell';

export const metadata: Metadata = { title: 'API - FatoraCheck' };

export default function ApiPage() {
  return (
    <AppShell activeHref="/api">
      <main className="content-page">
        <div className="page-top">
          <span>توثيق API للشريك التقني</span>
          <a href="/">← فحص الفاتورة</a>
        </div>
        <section className="detail-card api-card">
          <h1>API للربط مع POS والمحاسبة</h1>
          <p>الشريك اللي عندو نظام نقاط بيع أو محاسبة، يقدر يربط نظامو بمحركنا ملكيرة، بلا ما يدخل للموقع. يبعث الفاتورة، ونرجعولو النتيجة: مقبولة ولا مرفوضة، مع السبب.</p>
          <p className="api-subheading"><b>مثال الطلب:</b></p>
          <pre className="code-block">{`POST /api/v1/check-invoice
{
  "subtotal": 100,
  "vat_rate": 15,
  "total": 115,
  "vat_number": "300000000000003"
}`}</pre>
          <p className="api-subheading"><b>مثال الرد:</b></p>
          <pre className="code-block">{`{
  "status": "PASSED",
  "message": "الفاتورة مطابقة"
}`}</pre>
          <p className="api-note">لو مرفوضة، الرد يكون: status = REJECTED، مع reason = سبب الرفض وطريقة التصحيح. النسخة الكاملة للـ API تتوفر للشركاء بعد الاشتأنت.</p>
        </section>
      </main>
      <footer className="content-footer">FatoraCheck - نسخة الشركاء - 2026</footer>
    </AppShell>
  );
}
