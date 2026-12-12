import type { Metadata } from 'next';
import AppShell from '../../components/AppShell';

export const metadata: Metadata = { title: 'ملف الشريك - FatoraCheck' };

export default function PartnerPage() {
  return (
    <AppShell activeHref="/partner">
      <main className="partner-page">
        <section className="partner-hero">
          <div className="badge pending">للعرض على الشريك • Partner Brief</div>
          <h1>لوحة تشغيل لمكاتب المحاسبة</h1>
          <p>ليس برنامجا آخر للفوترة. هذه لوحة تراقب فواتير جميع عملائك، وتكشف أخطاء هيئة الزكاة والضريبة والجمارك قبل إرسالها إلى منصة فاتورة.</p>
        </section>
        <section className="detail-card partner-brief-card">
          <h2>ماذا يقدم المنتج؟</h2>
          <ul className="partner-features">
            <li><b>فحص الفاتورة:</b> نسبة الضريبة 15%، الإجمالي، الرقم الضريبي المكون من 15 رقما يبدأ وينتهي بالرقم 3.</li>
            <li><b>فحص XML و QR:</b> الفواتير الحقيقية ترسل بهذه الصيغ، وليس بالإدخال اليدوي فقط.</li>
            <li><b>لوحة الشريك:</b> جميع العملاء، جميع الفواتير، المقبولة والمرفوضة، مع سبب الرفض.</li>
            <li><b>تقرير PDF يحمل شعار الشريك:</b> يقدمه الشريك لعميله كدليل رسمي.</li>
            <li><b>واجهة برمجية API:</b> ربط أنظمة نقاط البيع والمحاسبة مباشرة بالمحرك.</li>
          </ul>
        </section>
        <section className="detail-card partner-brief-card">
          <h2>لماذا يثق الشريك به؟</h2>
          <p>لأن كل رفض مبرر بسبب واضح وطريقة تصحيح، وكل قبول مبني على قواعد هيئة الزكاة والضريبة والجمارك. والسجل كامل محفوظ، وقابل للتدقيق.</p>
        </section>
        <section className="detail-card partner-brief-card">
          <h2>لماذا يدفع الشريك كل شهر؟</h2>
          <p>لأن الخطأ الواحد أمام منصة فاتورة يكلف عميله غرامة، ويفقدك ثقته. هذه اللوحة تكشف الخطأ قبل أن يصل، وتمكنك من تقديم تقرير لعميلك، وتمرير التكلفة ضمن أتعابك الشهرية.</p>
          <a className="partner-cta" href="/">تجربة الفحص مجانا ←</a>
        </section>
        <footer className="content-footer">FatoraCheck - نسخة الشركاء - 2026</footer>
      </main>
    </AppShell>
  );
}
