'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { ensureWorkspace } from '../../lib/onboarding.mjs';

function mapLoginError(message: string) {
  const normalized = (message || '').toLowerCase();
  if (normalized.includes('email not confirmed') || normalized.includes('not confirmed')) {
    return 'يجب تأكيد بريدك الإلكتروني أولًا. افتح رابط التأكيد في بريدك ثم سجّل الدخول.';
  }
  if (normalized.includes('rate limit') || normalized.includes('too many')) {
    return 'تمت محاولات كثيرة خلال وقت قصير. انتظر قليلًا ثم أعد المحاولة.';
  }
  return 'البريد الإلكتروني أو كلمة السر غير صحيحة.';
}

export default function LoginPage() {
  const [mounted, setMounted] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [forgotMode, setForgotMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return null;
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');

    const cleanEmail = email.trim().toLowerCase();

    if (!isSupabaseConfigured()) {
      setError('خدمة تسجيل الدخول غير مهيأة حاليًا. تواصل مع مسؤول النظام.');
      return;
    }

    setBusy(true);
    try {
      const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      if (authError) {
        setError(mapLoginError(authError.message));
        return;
      }

      const user = authData.user || authData.session?.user;
      if (!user) {
        setError('تعذر بدء الجلسة. أعد المحاولة.');
        return;
      }

      // Safety net: a user who signed up while email confirmation was enabled
      // gets the workspace created on the first authenticated login.
      const bootstrap = await ensureWorkspace(supabase, user);
      if (!bootstrap.ok) {
        setError(bootstrap.message);
        return;
      }

      router.replace('/dashboard');
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotPassword(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('يرجى إدخال بريد إلكتروني صحيح');
      return;
    }

    if (!isSupabaseConfigured()) {
      setError('يرجى ربط مشروع Supabase لتفعيل إرسال إيمايل الاسترجاع الحقيقي');
      return;
    }

    const { error: resetError } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: `${window.location.origin}/reset-password`,
    });

    if (resetError) {
      setError(resetError.message || 'تعذر إرسال إيمايل استرجاع كلمة السر');
      return;
    }

    setMessage('تم إرسال رابط استرجاع كلمة السر إلى بريدك الإلكتروني. تحقق من صندوق الوارد.');
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--color-page)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', fontFamily: 'inherit', color: 'var(--color-text)' }}>
      <div style={{ width: '100%', maxWidth: '420px', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: '8px', padding: '32px' }}>
        <div style={{ marginBottom: '24px', textAlign: 'center' }}>
          <h1 style={{ fontSize: '20px', fontWeight: '700', color: 'var(--color-primary)', marginBottom: '8px' }}>
            {forgotMode ? 'استرجاع كلمة السر' : 'تسجيل دخول الشريك'}
          </h1>
          <p style={{ fontSize: '14px', color: 'var(--color-muted)' }}>
            {forgotMode
              ? 'أدخل بريدك الإلكتروني لتلقي رابط تبديل كلمة السر'
              : 'أدخل بريدك الإلكتروني وكلمة السر للوصول إلى لوحة الفواتير'}
          </p>
        </div>

        {!isSupabaseConfigured() && (
          <div style={{ padding: '12px', marginBottom: '16px', background: 'var(--color-warning-surface)', border: '1px solid var(--color-warning)', borderRadius: '6px', color: 'var(--color-warning)', fontSize: '13px', lineHeight: '1.6' }}>
            <b>خطوة مطلوبة لربط Supabase الحقيقي:</b><br />
            1. أنشئ مشروعاً على <a href="https://supabase.com" target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>Supabase</a>.<br />
            2. انسخ مفاتيح الـ API.<br />
            3. أنشئ ملف <code>.env.local</code> في جذر المجلد <code>nextjs/</code> وأضف فيه:<br />
            <code>NEXT_PUBLIC_SUPABASE_URL=رابط_المشروع</code><br />
            <code>NEXT_PUBLIC_SUPABASE_ANON_KEY=مفتاح_anon</code>
          </div>
        )}

        {error && (
          <div style={{ padding: '12px', marginBottom: '16px', background: 'var(--color-error-surface)', border: '1px solid var(--color-error)', borderRadius: '6px', color: 'var(--color-error)', fontSize: '14px' }}>
            {error}
          </div>
        )}

        {message && (
          <div style={{ padding: '12px', marginBottom: '16px', background: 'var(--color-success-surface)', border: '1px solid var(--color-success)', borderRadius: '6px', color: 'var(--color-success)', fontSize: '14px' }}>
            {message}
          </div>
        )}

        {!forgotMode ? (
          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px' }} htmlFor="email">
                البريد الإلكتروني المهني أو الشخصي
              </label>
              <input
                id="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="partner@company.com"
                style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', fontSize: '14px' }}
              />
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <label style={{ fontSize: '13px', fontWeight: '600', margin: 0 }} htmlFor="password">
                  كلمة السر
                </label>
                <button
                  type="button"
                  onClick={() => { setForgotMode(true); setError(''); setMessage(''); }}
                  style={{ background: 'none', border: 'none', padding: 0, margin: 0, fontSize: '12px', color: 'var(--color-info)', cursor: 'pointer', textDecoration: 'underline', width: 'auto' }}
                >
                  نسيت كلمة السر؟
                </button>
              </div>
              <input
                id="password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', fontSize: '14px' }}
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              style={{ width: '100%', padding: '12px', borderRadius: '6px', border: 'none', background: 'var(--color-primary)', color: '#ffffff', fontWeight: '600', fontSize: '14px', cursor: busy ? 'wait' : 'pointer', marginTop: '8px', opacity: busy ? 0.75 : 1 }}
            >
              {busy ? 'جاري تسجيل الدخول وتجهيز مساحة المكتب...' : 'تسجيل الدخول'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleForgotPassword} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px' }} htmlFor="resetEmail">
                البريد الإلكتروني المهني أو الشخصي
              </label>
              <input
                id="resetEmail"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="partner@company.com"
                style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', fontSize: '14px' }}
              />
            </div>

            <button
              type="submit"
              style={{ width: '100%', padding: '12px', borderRadius: '6px', border: 'none', background: 'var(--color-primary)', color: '#ffffff', fontWeight: '600', fontSize: '14px', cursor: 'pointer', marginTop: '8px' }}
            >
              إرسال رابط الاسترجاع
            </button>

            <button
              type="button"
              onClick={() => { setForgotMode(false); setError(''); setMessage(''); }}
              style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', fontWeight: '600', fontSize: '13px', cursor: 'pointer' }}
            >
              العودة لتسجيل الدخول
            </button>
          </form>
        )}

        <div style={{ marginTop: '24px', display: 'flex', flexDirection: 'column', gap: '10px', textAlign: 'center', fontSize: '13px', color: 'var(--color-muted)' }}>
          <div>
            <a href="/signup" style={{ color: 'var(--color-primary)', textDecoration: 'underline', fontWeight: '700' }}>إنشاء حساب جديد (تجربة 7 أيام مجانًا)</a>
          </div>
          <div>
            <a href="/" style={{ color: 'var(--color-primary)', textDecoration: 'underline' }}>الرئيسية</a>
          </div>
        </div>
      </div>
    </div>
  );
}
