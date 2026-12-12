'use client';

import { useState } from 'react';
import AppShell from '../../components/AppShell';

export default function VatCheckPage() {
  const [vatNum, setVatNum] = useState('');
  const [result, setResult] = useState<{ status: 'passed' | 'rejected'; message: string } | null>(null);

  function checkVat() {
    const v = vatNum.trim();
    if (v.length !== 15 || !/^[0-9]+$/.test(v)) {
      setResult({ status: 'rejected', message: 'الرقم الضريبي لازم يكون 15 رقم.' });
    } else if (!v.startsWith('3') || !v.endsWith('3')) {
      setResult({ status: 'rejected', message: 'الرقم الضريبي لازم يبدأ بـ 3 وينتهي بـ 3 حسب قاعدة ZATCA.' });
    } else {
      setResult({ status: 'passed', message: 'الرقم الضريبي مطابق: 15 رقم، يبدأ بـ 3 وينتهي بـ 3.' });
    }
  }

  return (
    <AppShell activeHref="/vat-check">
      <main className="content-page">
        <div className="page-top">
          <span>فحص الرقم الضريبي</span>
          <a href="/">← فحص الفاتورة</a>
        </div>
        <section className="card detail-card">
          <h1>فحص الرقم الضريبي</h1>
          <p>حسب قاعدة هيئة الزكاة والضريبة والجمارك: الرقم الضريبي لازم يكون 15 رقم، يبدأ بـ 3 وينتهي بـ 3.</p>
          <label htmlFor="vatnum">الرقم الضريبي</label>
          <input
            id="vatnum"
            type="text"
            value={vatNum}
            onChange={(e) => setVatNum(e.target.value)}
            placeholder="300000000000003"
            maxLength={15}
            style={{ direction: 'ltr', textAlign: 'left' }}
          />
          <button type="button" onClick={checkVat} style={{ marginTop: 20 }}>
            فحص الرقم الضريبي
          </button>
          {result && (
            <div className={`result-panel ${result.status === 'passed' ? 'success' : 'error'}`} role="status">
              <b>{result.status === 'passed' ? 'مقبولة - PASSED' : 'مرفوضة - REJECTED'}</b>
              <p>{result.message}</p>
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
