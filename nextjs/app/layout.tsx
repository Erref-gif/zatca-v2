import type { CSSProperties } from 'react';
import type { Metadata } from 'next';
import { cssColorVariables } from '../design-tokens';
import './globals.css';

export const metadata: Metadata = {
  title: 'FatoraCheck - لوحة تشغيل مكاتب المحاسبة',
  description: 'لوحة تشغيل لمكاتب المحاسبة وفحص الفواتير.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ar" dir="rtl" style={cssColorVariables as CSSProperties}>
      <body>{children}</body>
    </html>
  );
}
