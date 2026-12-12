'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../lib/supabase';

export default function ResetPasswordPage() {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const router = useRouter();

  async function handleReset(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');

    if (password.length < 8) {
      setError('كلمة السر يجب أن تكون 8 أحرف على الأقل');
      return;
    }

    if (password !== confirmPassword) {
      setError('تأكيد كلمة السر لا يطابق كلمة السر الجديدة');
      return;
    }

    const { error: updateError } = await supabase.auth.updateUser({ password });

    if (updateError) {
      setError(updateError.message || 'تعذر تحديث كلمة السر');
      return;
    }

    setMessage('تم تحديث كلمة السر بنجاح. جاري التحويل لصفحة تسجيل الدخول...');
    setTimeout(() => {
      router.push('/login');
    }, 2500);
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--color-page)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', fontFamily: 'inherit', color: 'var(--color-text)' }}>
      <div style={{ width: '100%', maxWidth: '420px', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: '8px', padding: '32px' }}>
        <div style={{ marginBottom: '24px', textAlign: 'center' }}>
          <h1 style={{ fontSize: '20px', fontWeight: '700', color: 'var(--color-primary)', marginBottom: '8px' }}>تعيين كلمة سر جديدة</h1>
          <p style={{ fontSize: '14px', color: 'var(--color-muted)' }}>أدخل كلمة السر الجديدة (8 أحرف على الأقل) وتأكيدها</p>
        </div>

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

        <form onSubmit={handleReset} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px' }} htmlFor="newPass">
              كلمة السر الجديدة
            </label>
            <input
              id="newPass"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', fontSize: '14px' }}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px' }} htmlFor="confirmPass">
              تأكيد كلمة السر الجديدة
            </label>
            <input
              id="confirmPass"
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
            تحديث كلمة السر
          </button>
        </form>

        <div style={{ marginTop: '24px', textAlign: 'center', fontSize: '13px', color: 'var(--color-muted)' }}>
          <a href="/login" style={{ color: 'var(--color-primary)', textDecoration: 'underline' }}>العودة لتسجيل الدخول</a>
        </div>
      </div>
    </div>
  );
}
