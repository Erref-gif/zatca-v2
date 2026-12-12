import type { Metadata } from 'next';
import AppShell from '../../components/AppShell';

export const metadata: Metadata = { title: 'كيف يعمل النظام - FatoraCheck' };

const steps = [
  { number: '1', title: 'أدخل بيانات الفاتورة', description: 'المبلغ قبل الضريبة، نسبة الضريبة، والإجمالي. لا تحتاج لأي معلومة أخرى.' },
  { number: '2', title: 'المحرك يفحص تلقائيا', description: 'يتحقق من نسبة الضريبة 15%، ومن صحة الإجمالي، ومن وجود الرقم الضريبي المكون من 15 رقم.' },
  { number: '3', title: 'النتيجة فورا', description: 'مقبولة بالأخضر إذا كانت مطابقة، أو مرفوضة بالأحمر مع السبب الدقيق وطريقة التصحيح.' },
];

export default function HowPage() {
  return (
    <AppShell activeHref="/how">
      <main className="content-page">
        <div className="page-top">
          <span>شرح مبسط للشريك</span>
          <a href="/">← فحص الفاتورة</a>
        </div>
        <section className="detail-card how-card">
          <h1>كيف يعمل النظام؟</h1>
          <p>في 3 خطوات فقط، بدون تدريب، بدون تعقيد.</p>
          <div className="steps-list">
            {steps.map((step) => (
              <div className="step-item" key={step.number}>
                <div className="step-number">{step.number}</div>
                <div>
                  <b>{step.title}</b>
                  <p>{step.description}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
        <section className="detail-card how-trust-card">
          <h2>لماذا يثق به الشريك؟</h2>
          <p>لأن كل رفض مبرر بسبب واضح، وكل قبول مبني على قواعد هيئة الزكاة والضريبة والجمارك، وليس على تخمين. والسجل كامل محفوظ في لوحة الشريك.</p>
        </section>
      </main>
      <footer className="content-footer">FatoraCheck - نسخة الشركاء - 2026</footer>
    </AppShell>
  );
}
