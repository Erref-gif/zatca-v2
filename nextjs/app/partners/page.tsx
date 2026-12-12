import type { Metadata } from 'next';
import AppShell from '../../components/AppShell';

export const metadata: Metadata = { title: 'الشركاء - FatoraCheck' };

export default function PartnersPage() {
  return (
    <AppShell activeHref="/partners">
      <main className="content-page">
        <div className="page-top">
          <span>قائمة الشركاء</span>
          <a href="/dashboard">← لوحة الشريك</a>
        </div>

        <section className="partner-card">
          <h3>Partner-01 - شركة النور للتجارة <span className="badge ok">نشط</span></h3>
          <p>شريك معتمد، يخدم 3 زبائن في الرياض وجدة.</p>
          <div className="partner-list-row"><span>عدد الزبائن</span><span>3 زبائن</span></div>
          <div className="partner-list-row"><span>الفواتير المفحوصة</span><span>5 فواتير</span></div>
          <div className="partner-list-row"><span>نسبة القبول</span><span>20%</span></div>
        </section>

        <section className="partner-card">
          <h3>Partner-02 - مؤسسة الهدف <span className="badge warn">في الانتظار</span></h3>
          <p>شريك جديد، في مرحلة التجربة، لم يبدأ بعد.</p>
          <div className="partner-list-row"><span>عدد الزبائن</span><span>0 زبائن</span></div>
          <div className="partner-list-row"><span>الفواتير المفحوصة</span><span>0 فواتير</span></div>
          <div className="partner-list-row"><span>الحالة</span><span>بانتظار التفعيل</span></div>
        </section>
      </main>
      <footer className="content-footer">FatoraCheck - نسخة الشركاء - 2026</footer>
    </AppShell>
  );
}
