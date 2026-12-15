'use client';

import { useState, useEffect } from 'react';
import { checkInvoice, SUPPORTED_COUNTRY } from '../lib/check-invoice.mjs';
import { supabase } from '../lib/supabase';

export default function LandingPage() {
  const [subtotal, setSubtotal] = useState('100');
  const [vatRate, setVatRate] = useState('15');
  const [total, setTotal] = useState('115');
  const [result, setResult] = useState<ReturnType<typeof checkInvoice> | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [hasSession, setHasSession] = useState(false);

  useEffect(() => {
    async function checkAuth() {
      const { data: { session } } = await supabase.auth.getSession();
      setHasSession(Boolean(session));
      setSessionLoading(false);
    }
    checkAuth();
  }, []);

  function handleCheck() {
    setResult(checkInvoice(
      Number.parseFloat(subtotal),
      Number.parseFloat(vatRate),
      Number.parseFloat(total),
      SUPPORTED_COUNTRY,
    ));
  }

  function handleProtectedAction(e: React.MouseEvent) {
    e.preventDefault();
    if (hasSession) {
      window.location.href = '/dashboard';
    } else {
      window.location.href = '/signup';
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--color-page)', color: 'var(--color-text)', fontFamily: 'inherit' }}>
      <header style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)', padding: '16px 32px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'sticky', top: 0, zIndex: 10 }}>
        <b style={{ fontSize: '20px', color: 'var(--color-primary)' }}>FatoraCheck</b>
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
          {sessionLoading ? (
            <span style={{ fontSize: '13px', color: 'var(--color-muted)' }}>جاري التحقق...</span>
          ) : hasSession ? (
            <a href="/dashboard" style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'var(--color-primary)', color: '#ffffff', textDecoration: 'none', fontWeight: '600', fontSize: '13px' }}>
              لوحة الشريك
            </a>
          ) : (
            <>
              <a href="/login" style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-primary)', textDecoration: 'none', fontWeight: '600', fontSize: '13px' }}>
                تسجيل الدخول
              </a>
              <a href="/signup" style={{ padding: '8px 16px', borderRadius: '6px', border: 'none', background: 'var(--color-primary)', color: '#ffffff', textDecoration: 'none', fontWeight: '600', fontSize: '13px' }}>
                ابدأ تجربتك المجانية لمدة 7 أيام
              </a>
            </>
          )}
        </div>
      </header>

      <main style={{ maxWidth: '800px', margin: '0 auto', padding: '40px 20px' }}>
        <div className="hero" style={{ textAlign: 'center', marginBottom: '40px' }}>
          <div className="badge" style={{ display: 'inline-block', padding: '6px 12px', background: 'var(--color-info-surface)', color: 'var(--color-info)', border: '1px solid var(--color-info)', borderRadius: '20px', fontSize: '12px', fontWeight: '700', marginBottom: '16px' }}>
            مطابق لمتطلبات هيئة الزكاة والضريبة والجمارك
          </div>
          <h1 style={{ fontSize: '38px', fontWeight: '800', color: 'var(--color-primary)', lineHeight: '1.3', marginBottom: '16px' }}>
            اكتشف خطأ الفاتورة قبل أن يصل إلى منصة فاتورة
          </h1>
          <p style={{ fontSize: '16px', color: 'var(--color-muted)', maxWidth: '620px', margin: '0 auto 24px', lineHeight: '1.7' }}>
            لوحة تشغيل لمكاتب المحاسبة. تراقب فواتير جميع عملائك، وتوضح سبب الرفض وطريقة التصحيح، قبل أن يتحول الخطأ إلى غرامة.
          </p>
          <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
            {hasSession ? (
              <a href="/dashboard" className="btn" style={{ textDecoration: 'none', padding: '12px 24px', background: 'var(--color-primary)', color: '#ffffff', borderRadius: '8px', fontWeight: '700', fontSize: '14px' }}>
                الذهاب إلى لوحة الشريك
              </a>
            ) : (
              <>
                <a href="/signup" className="btn" style={{ textDecoration: 'none', padding: '12px 24px', background: 'var(--color-primary)', color: '#ffffff', borderRadius: '8px', fontWeight: '700', fontSize: '14px' }}>
                  ابدأ تجربتك المجانية لمدة 7 أيام
                </a>
                <a href="/login" className="btn2" style={{ textDecoration: 'none', padding: '12px 24px', background: 'var(--color-surface)', color: 'var(--color-primary)', border: '1px solid var(--color-border)', borderRadius: '8px', fontWeight: '700', fontSize: '14px' }}>
                  تسجيل الدخول
                </a>
              </>
            )}
          </div>
        </div>

        <section className="card" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: '12px', padding: '28px', marginBottom: '24px' }}>
          <h2 style={{ fontSize: '20px', fontWeight: '700', color: 'var(--color-primary)', marginBottom: '8px' }}>فحص فاتورة (تجربة مجانية للزائر)</h2>
          <p style={{ fontSize: '14px', color: 'var(--color-muted)', marginBottom: '20px' }}>أدخل بيانات الفاتورة للتحقق من مطابقتها لقواعد الزكاة والضريبة والجمارك فورا.</p>

          <label htmlFor="sub" style={{ display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px' }}>المبلغ قبل الضريبة</label>
          <input id="sub" type="number" value={subtotal} onChange={(event) => setSubtotal(event.target.value)} style={{ width: '100%', padding: '10px 12px', border: '1px solid var(--color-border)', borderRadius: '8px', marginBottom: '14px', background: 'var(--color-surface)', color: 'var(--color-text)' }} />

          <label htmlFor="vat" style={{ display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px' }}>نسبة الضريبة %</label>
          <input id="vat" type="number" value={vatRate} onChange={(event) => setVatRate(event.target.value)} style={{ width: '100%', padding: '10px 12px', border: '1px solid var(--color-border)', borderRadius: '8px', marginBottom: '14px', background: 'var(--color-surface)', color: 'var(--color-text)' }} />

          <label htmlFor="tot" style={{ display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px' }}>الإجمالي</label>
          <input id="tot" type="number" value={total} onChange={(event) => setTotal(event.target.value)} style={{ width: '100%', padding: '10px 12px', border: '1px solid var(--color-border)', borderRadius: '8px', marginBottom: '20px', background: 'var(--color-surface)', color: 'var(--color-text)' }} />

          <button
            type="button"
            className={result?.status === 'passed' ? 'button-success' : undefined}
            onClick={handleCheck}
            style={{ width: '100%', padding: '12px', background: result?.status === 'passed' ? 'var(--color-accent)' : 'var(--color-primary)', color: '#ffffff', borderRadius: '8px', fontWeight: '700', fontSize: '15px', border: 0, cursor: 'pointer' }}
          >
            {result?.status === 'passed' ? 'تم الفحص' : 'فحص الفاتورة مجاناً'}
          </button>

          {result && (
            <div className={`result ${result.status}`} role="status" aria-live="polite" style={{ marginTop: '16px', padding: '14px', borderRadius: '8px', fontSize: '14px' }}>
              {result.status === 'rejected-vat' && <><b>مرفوضة - REJECTED</b><br />يجب أن تكون نسبة الضريبة 15% وفق أنظمة الزكاة والضريبة والجمارك.</>}
              {result.status === 'rejected-total' && <><b>مرفوضة - REJECTED</b><br />الإجمالي غير صحيح. الإجمالي الصحيح هو {result.expectedTotal.toFixed(2)}</>}
              {result.status === 'passed' && <><b>مقبولة - PASSED</b><br />الفاتورة مطابقة للمتطلبات.</>}
            </div>
          )}

          <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
            <button type="button" onClick={handleProtectedAction} className="btn2" style={{ flex: 1, padding: '10px', background: 'var(--color-surface)', color: 'var(--color-primary)', border: '1px solid var(--color-border)', borderRadius: '8px', fontWeight: '600', cursor: 'pointer' }}>
              {hasSession ? 'الذهاب للوحة التحكم' : 'حفظ التقرير (يتطلب تسجيل حساب)'}
            </button>
            <button type="button" onClick={handleProtectedAction} className="btn2" style={{ flex: 1, padding: '10px', background: 'var(--color-surface)', color: 'var(--color-primary)', border: '1px solid var(--color-border)', borderRadius: '8px', fontWeight: '600', cursor: 'pointer' }}>
              {hasSession ? 'إدارة العملاء' : 'إضافة عميل (يتطلب تسجيل حساب)'}
            </button>
          </div>
        </section>

        <footer style={{ textAlign: 'center', padding: '24px 0', color: 'var(--color-muted)', fontSize: '13px', lineHeight: '1.7' }}>
          FatoraCheck - لوحة تشغيل مكاتب المحاسبة<br />
          نسخة الشركاء - 2026 - جميع الحقوق محفوظة<br />
          أداة خاصة لفحص الفواتير وليست خدمة رسمية من هيئة الزكاة والضريبة والجمارك
        </footer>
      </main>
    </div>
  );
}
