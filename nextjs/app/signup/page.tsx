'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { registerPartner } from '../../lib/dashboard-model.mjs';

export default function SignupPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const router = useRouter();

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccessMessage('');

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

    if (isSupabaseConfigured()) {
      const { error: signUpError } = await supabase.auth.signUp({
        email: trimmedEmail,
        password,
        options: {
          data: { name: name.trim() },
          emailRedirectTo: `${window.location.origin}/login`,
        },
      });

      if (signUpError) {
        if (signUpError.message.includes('already registered')) {
          setError('هذا الحساب موجود أصلا، سجل دخول');
        } else {
          setError(signUpError.message);
        }
        return;
      }

      setSuccessMessage('تم إنشاء الحساب بنجاح! تم إرسال إيمايل تأكيد إلى بريدك. تحقق من بريدك لتفعيل الحساب.');
      setTimeout(() => {
        router.push('/login');
      }, 4000);
      return;
    }

    const res = registerPartner({ name, email: trimmedEmail, password });
    if (!res.success) {
      setError(res.error || 'هذا الحساب موجود أصلا، سجل دخول');
      return;
    }

    setSuccessMessage('تم إنشاء الحساب بنجاح. جاري التوجيه لتسجيل الدخول...');
    setTimeout(() => {
      router.push('/login');
    }, 2000);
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
          <div style={{ padding: '12px', marginBottom: '16px', background: 'var(--color-error-surface)', border: '1px solid var(--color-error)', borderRadius: '6px', color: 'var(--color-error)', fontSize: '14px' }}>
            {error}
            {error.includes('هذا الحساب موجود أصلا') && (
              <div style={{ marginTop: '8px' }}>
                <a href="/login" style={{ color: 'var(--color-primary)', textDecoration: 'underline', fontWeight: '700' }}>سجل دخول</a>
              </div>
            )}
          </div>
        )}

        {successMessage && (
          <div style={{ padding: '12px', marginBottom: '16px', background: 'var(--color-success-surface)', border: '1px solid var(--color-success)', borderRadius: '6px', color: 'var(--color-success)', fontSize: '14px', lineHeight: '1.6' }}>
            {successMessage}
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
            style={{ width: '100%', padding: '12px', borderRadius: '6px', border: 'none', background: 'var(--color-primary)', color: '#ffffff', fontWeight: '600', fontSize: '14px', cursor: 'pointer', marginTop: '8px' }}
          >
            إنشاء الحساب
          </button>
        </form>

        <div style={{ marginTop: '24px', textAlign: 'center', fontSize: '13px', color: 'var(--color-muted)' }}>
          لديك حساب بالفعل؟ <a href="/login" style={{ color: 'var(--color-primary)', textDecoration: 'underline' }}>سجل دخول</a>
        </div>
      </div>
    </div>
  );
}
