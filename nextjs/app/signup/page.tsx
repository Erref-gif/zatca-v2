'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { ensureWorkspace } from '../../lib/onboarding.mjs';

function mapSignupError(message: string) {
  const normalized = (message || '').toLowerCase();
  if (normalized.includes('already registered') || normalized.includes('already been registered')) {
    return 'هذا البريد مسجل مسبقًا. سجّل الدخول أو استخدم استعادة كلمة السر.';
  }
  if (normalized.includes('rate limit') || normalized.includes('too many')) {
    return 'تمت محاولات كثيرة خلال وقت قصير. انتظر قليلًا ثم أعد المحاولة.';
  }
  if (normalized.includes('password')) {
    return 'كلمة السر لا تحقق المتطلبات. استخدم 8 أحرف على الأقل.';
  }
  return 'تعذر إنشاء الحساب. تحقق من البيانات وأعد المحاولة.';
}

export default function SignupPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsBootstrapRetry, setNeedsBootstrapRetry] = useState(false);
  const router = useRouter();

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccessMessage('');
    setNeedsBootstrapRetry(false);

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail.includes('@') || trimmedEmail.length < 5) {
      setError('يرجى إدخال بريد إلكتروني صحيح');
      return;
    }

    if (password.length < 8) {
      setError('كلمة السر يجب أن تكون 8 أحرف على الأقل');
      return;
    }

    if (password !== confirmPassword) {
      setError('تأكيد كلمة السر لا يطابق كلمة السر');
      return;
    }

    if (!name.trim()) {
      setError('أدخل اسم مكتب المحاسبة ليكون اسم مساحة العمل.');
      return;
    }

    if (!isSupabaseConfigured()) {
      setError('خدمة إنشاء الحساب غير مهيأة حاليًا. تواصل مع مسؤول النظام.');
      return;
    }

    setBusy(true);
    try {
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: trimmedEmail,
        password,
        options: {
          data: { name: name.trim() },
          emailRedirectTo: `${window.location.origin}/login`,
        },
      });

      if (signUpError) {
        setError(mapSignupError(signUpError.message));
        return;
      }

      if (!data.user) {
        setError('تعذر إنشاء الحساب. أعد المحاولة.');
        return;
      }

      // Supabase returns an existing user with an empty identities array to
      // avoid leaking which emails are registered.
      if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        setError('هذا البريد مسجل مسبقًا. سجّل الدخول أو استخدم استعادة كلمة السر.');
        return;
      }

      // Email confirmation is enabled: there is no authenticated session yet,
      // so the SECURITY DEFINER bootstrap cannot run. Be explicit about that.
      if (!data.session) {
        setSuccessMessage('تم إنشاء الحساب. يجب تأكيد بريدك الإلكتروني أولًا. بعد التأكيد، سجّل الدخول وستُجهّز مساحة المكتب تلقائيًا. لم تُنشأ مساحة المكتب بعد.');
        return;
      }

      const bootstrap = await ensureWorkspace(supabase, data.user);
      if (!bootstrap.ok) {
        setError(`${bootstrap.message} حسابك أُنشئ، لكن مساحة المكتب لم تُجهّز بعد.`);
        setNeedsBootstrapRetry(true);
        return;
      }

      setSuccessMessage('تم إنشاء مساحة المكتب بنجاح. جاري نقلك إلى لوحة الشريك...');
      router.replace('/dashboard');
    } finally {
      setBusy(false);
    }
  }

  async function handleBootstrapRetry() {
    setError('');
    setSuccessMessage('');
    setBusy(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setNeedsBootstrapRetry(false);
        setError('انتهت الجلسة. سجّل الدخول ليكتمل تجهيز مساحة المكتب.');
        return;
      }

      const bootstrap = await ensureWorkspace(supabase, session.user);
      if (!bootstrap.ok) {
        setError(bootstrap.message);
        return;
      }

      setNeedsBootstrapRetry(false);
      router.replace('/dashboard');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--color-page)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', fontFamily: 'inherit', color: 'var(--color-text)' }}>
      <div style={{ width: '100%', maxWidth: '420px', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: '8px', padding: '32px' }}>
        <div style={{ marginBottom: '24px', textAlign: 'center' }}>
          <h1 style={{ fontSize: '20px', fontWeight: '700', color: 'var(--color-primary)', marginBottom: '8px' }}>إنشاء حساب شريك جديد</h1>
          <p style={{ fontSize: '14px', color: 'var(--color-muted)' }}>أدخل بيانات مكتب المحاسبة والبريد الإلكتروني المهني أو الشخصي وكلمة السر</p>
        </div>

        {!isSupabaseConfigured() && (
          <div style={{ padding: '12px', marginBottom: '16px', background: 'var(--color-warning-surface)', border: '1px solid var(--color-warning)', borderRadius: '6px', color: 'var(--color-warning)', fontSize: '13px', lineHeight: '1.6' }}>
            <b>تنبيه Supabase:</b> لإرسال إيمايل تأكيد حقيقي، قم بإعداد مشروع Supabase وأضف مفاتيح البيئة في ملف <code>.env.local</code>.
          </div>
        )}

        {error && (
          <div style={{ padding: '12px', marginBottom: '16px', background: 'var(--color-error-surface)', border: '1px solid var(--color-error)', borderRadius: '6px', color: 'var(--color-error)', fontSize: '14px', lineHeight: '1.6' }}>
            {error}
            {error.includes('مسجل مسبقًا') && (
              <div style={{ marginTop: '8px' }}>
                <a href="/login" style={{ color: 'var(--color-primary)', textDecoration: 'underline', fontWeight: '700' }}>سجل دخول</a>
              </div>
            )}
            {needsBootstrapRetry && (
              <button
                type="button"
                onClick={handleBootstrapRetry}
                disabled={busy}
                style={{ display: 'block', marginTop: '10px', padding: '8px 14px', borderRadius: '6px', border: '1px solid var(--color-primary)', background: 'var(--color-surface)', color: 'var(--color-primary)', fontWeight: '700', fontSize: '13px', cursor: busy ? 'wait' : 'pointer' }}
              >
                {busy ? 'جاري إعادة المحاولة...' : 'إعادة محاولة تجهيز مساحة المكتب'}
              </button>
            )}
          </div>
        )}

        {successMessage && (
          <div style={{ padding: '12px', marginBottom: '16px', background: 'var(--color-success-surface)', border: '1px solid var(--color-success)', borderRadius: '6px', color: 'var(--color-success)', fontSize: '14px', lineHeight: '1.6' }}>
            {successMessage}
            {successMessage.includes('تأكيد بريدك') && (
              <div style={{ marginTop: '8px' }}>
                <a href="/login" style={{ color: 'var(--color-primary)', textDecoration: 'underline', fontWeight: '700' }}>الانتقال إلى تسجيل الدخول</a>
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSignup} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px' }} htmlFor="name">
              اسم مكتب المحاسبة
            </label>
            <input
              id="name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مكتب المحاسبة المعتمد"
              style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', fontSize: '14px' }}
            />
          </div>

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
            <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px' }} htmlFor="password">
              كلمة السر (8 أحرف على الأقل)
            </label>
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

          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px' }} htmlFor="confirmPassword">
              تأكيد كلمة السر
            </label>
            <input
              id="confirmPassword"
              type="password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="••••••••"
              style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', fontSize: '14px' }}
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            style={{ width: '100%', padding: '12px', borderRadius: '6px', border: 'none', background: 'var(--color-primary)', color: '#ffffff', fontWeight: '600', fontSize: '14px', cursor: busy ? 'wait' : 'pointer', marginTop: '8px', opacity: busy ? 0.75 : 1 }}
          >
            {busy ? 'جاري إنشاء الحساب ومساحة المكتب...' : 'إنشاء الحساب'}
          </button>
        </form>

        <div style={{ marginTop: '24px', textAlign: 'center', fontSize: '13px', color: 'var(--color-muted)' }}>
          لديك حساب بالفعل؟ <a href="/login" style={{ color: 'var(--color-primary)', textDecoration: 'underline' }}>سجل دخول</a>
        </div>
      </div>
    </div>
  );
}
