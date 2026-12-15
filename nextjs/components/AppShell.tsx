'use client';

import { useState, useEffect } from 'react';
import type { ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { useRouter } from 'next/navigation';

const navigation = [
  { label: 'لوحة الشريك', href: '/dashboard' },
  { label: 'فحص فاتورة', href: '/check' },
  { label: 'رابط رفع العملاء', href: '/client-upload' },
  { label: 'المطابقة المزدوجة', href: '/double-check' },
  { label: 'ملف الشريك', href: '/partner' },
  { label: 'كيف يعمل النظام', href: '/how' },
  { label: 'فحص الرقم الضريبي', href: '/vat-check' },
  { label: 'فحص XML', href: '/xml' },
  { label: 'فحص QR', href: '/qr' },
  { label: 'تقرير PDF', href: '/report' },
  { label: 'واجهة برمجة API', href: '/api' },
  { label: 'إضافة حساب', href: '/signup' },
];

type AppShellProps = {
  children: ReactNode;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  activeHref?: string;
};

export default function AppShell({
  children,
  searchValue,
  onSearchChange,
  activeHref = '/dashboard',
}: AppShellProps) {
  const [localSearch, setLocalSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const currentSearch = searchValue ?? localSearch;
  const updateSearch = onSearchChange ?? setLocalSearch;
  const router = useRouter();

  useEffect(() => {
    let mounted = true;

    async function verifySession() {
      // Small initial delay to allow Supabase client to hydrate session from localStorage during navigation
      await new Promise((resolve) => setTimeout(resolve, 60));
      if (!mounted) return;

      let { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        await new Promise((resolve) => setTimeout(resolve, 180));
        if (!mounted) return;
        const retryResult = await supabase.auth.getSession();
        session = retryResult.data.session;
      }

      if (!mounted) return;
      if (session) {
        setLoading(false);
      } else {
        setLoading(false);
        router.push('/login');
      }
    }

    verifySession();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === 'SIGNED_OUT') {
        setLoading(false);
        router.push('/login');
      } else if (session) {
        setLoading(false);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [router]);

  async function handleLogout() {
    await supabase.auth.signOut();
    router.push('/login');
  }

  if (loading) {
    return (
      <div style={{ padding: '60px', textAlign: 'center', color: 'var(--color-muted)', fontFamily: 'Inter, system-ui, sans-serif' }}>
        جاري التحقق من جلسة المصادقة...
      </div>
    );
  }

  return (
    <>
      <header className="app-topbar">
        <b>FatoraCheck</b>
        <input
          className="app-search"
          type="search"
          value={currentSearch}
          onChange={(event) => updateSearch(event.target.value)}
          placeholder="ابحث باسم العميل..."
          aria-label="ابحث باسم العميل..."
        />
        <div className="topbar-locales">
          <select aria-label="الدولة" value="Saudi Arabia" disabled>
            <option value="Saudi Arabia">السعودية</option>
          </select>
          <select aria-label="اللغة" value="Arabic" disabled>
            <option value="Arabic">العربية</option>
          </select>
        </div>
        <span>نسخة الشركاء • PARTNER EDITION</span>
      </header>
      <div className="app-shell">
        <aside className="app-sidebar">
          <nav aria-label="لوحة الشريك">
            {navigation.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className={`sidebar-link${item.href === activeHref ? ' active' : ''}`}
                aria-current={item.href === activeHref ? 'page' : undefined}
              >
                {item.label}
              </a>
            ))}
            <button
              type="button"
              onClick={handleLogout}
              className="sidebar-link"
              style={{ width: '100%', textAlign: 'right', border: '0', cursor: 'pointer', fontFamily: 'inherit', marginTop: '16px' }}
            >
              تسجيل الخروج
            </button>
          </nav>
        </aside>
        <div className="app-content">{children}</div>
      </div>
    </>
  );
}
