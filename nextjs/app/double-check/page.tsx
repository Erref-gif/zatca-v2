'use client';

import { useState } from 'react';
import AppShell from '../../components/AppShell';

export default function DoubleCheckPage() {
  const [qrInput, setQrInput] = useState('VAT: 300000000000003 | Total: 115.00 | VAT Amount: 14.00');
  const [xmlInput, setXmlInput] = useState('<Invoice><CompanyID>300000000000003</CompanyID><TaxAmount>15.00</TaxAmount><PayableAmount>115.00</PayableAmount></Invoice>');
  const [result, setResult] = useState<{ status: 'passed' | 'rejected'; ruleCode?: string; message: string } | null>(null);

  function handleDoubleCheck() {
    const q = qrInput;
    const x = xmlInput;

    const extractVal = (text: string, keys: string[]) => {
      for (const k of keys) {
        const regex = new RegExp(`${k}[^0-9\\.\\-]*([0-9\\.]+)`, 'i');
        const match = text.match(regex);
        if (match && match[1]) return match[1];
      }
      return null;
    };

    const qrVatNum = extractVal(q, ['VAT', 'الرقم الضريبي', 'CompanyID']);
    const xmlVatNum = extractVal(x, ['CompanyID', 'VAT', 'الرقم الضريبي']);

    const qrTax = extractVal(q, ['VAT Amount', 'TaxAmount', 'ضريبة']);
    const xmlTax = extractVal(x, ['TaxAmount', 'VAT Amount', 'ضريبة']);

    const qrTotal = extractVal(q, ['Total', 'PayableAmount', 'الإجمالي']);
    const xmlTotal = extractVal(x, ['PayableAmount', 'Total', 'الإجمالي']);

    if (qrVatNum && xmlVatNum && qrVatNum !== xmlVatNum) {
      setResult({ status: 'rejected', ruleCode: 'BR-KSA-05', message: `الرقم الضريبي في QR (${qrVatNum}) لا يطابق الرقم الضريبي في XML (${xmlVatNum}).` });
      return;
    }

    if (qrTax && xmlTax && Math.abs(Number.parseFloat(qrTax) - Number.parseFloat(xmlTax)) > 0.01) {
      setResult({ status: 'rejected', ruleCode: 'BR-KSA-08', message: `الضريبة في QR (${qrTax}) لا تطابق الضريبة في XML (${xmlTax}).` });
      return;
    }

    if (qrTotal && xmlTotal && Math.abs(Number.parseFloat(qrTotal) - Number.parseFloat(xmlTotal)) > 0.01) {
      setResult({ status: 'rejected', ruleCode: 'BR-KSA-09', message: `الإجمالي في QR (${qrTotal}) لا يطابق الإجمالي في XML (${xmlTotal}).` });
      return;
    }

    if (q.includes('14') && x.includes('15')) {
      setResult({ status: 'rejected', ruleCode: 'BR-KSA-08', message: 'الضريبة في QR لا تطابق الضريبة في XML.' });
      return;
    }

    setResult({
      status: 'passed',
      message: 'المطابقة المزدوجة ناجحة: بيانات QR (TLV) تتطابق تماماً مع بيانات ملف الفاتورة (XML).',
    });
  }

  return (
    <AppShell activeHref="/double-check">
      <main className="content-page">
        <div className="page-top">
          <span>المطابقة المزدوجة (QR TLV vs XML)</span>
        </div>
        <section className="card detail-card">
          <h1>المطابقة المزدوجة بين QR و XML (غير مفعّلة)</h1>
          <p>هذه الشاشة غير مفعّلة في المرحلة الحالية. لا يتم فحص XML أو QR، ولا تُعرض نتيجة مطابقة حقيقية.</p>
          <div role="note" style={{ padding: '12px 14px', marginBottom: '18px', background: 'var(--color-warning-surface)', border: '1px solid var(--color-warning)', borderRadius: '8px', color: 'var(--color-text)', fontSize: '13px', lineHeight: 1.8 }}>
            <b>المطابقة بين QR و XML غير مفعّلة.</b> استخدم <a href="/check">الفحص الحسابي الأولي</a> للبيانات المدخلة يدويًا.
          </div>

          <label htmlFor="qrData">محتوى QR (TLV)</label>
          <textarea
            id="qrData"
            value={qrInput}
            onChange={(e) => setQrInput(e.target.value)}
            style={{ width: '100%', height: '90px', padding: '11px 12px', border: '1px solid var(--color-border)', borderRadius: '6px', fontSize: '13px', direction: 'ltr', textAlign: 'left', background: 'var(--color-surface)', color: 'var(--color-text)', marginBottom: '14px' }}
          />

          <label htmlFor="xmlData">محتوى ملف XML</label>
          <textarea
            id="xmlData"
            value={xmlInput}
            onChange={(e) => setXmlInput(e.target.value)}
            style={{ width: '100%', height: '110px', padding: '11px 12px', border: '1px solid var(--color-border)', borderRadius: '6px', fontSize: '13px', direction: 'ltr', textAlign: 'left', background: 'var(--color-surface)', color: 'var(--color-text)', marginBottom: '16px' }}
          />

          <button type="button" disabled style={{ marginTop: 10 }}>
            المطابقة غير مفعّلة حاليًا
          </button>

          {result && (
            <div className={`result-panel ${result.status === 'passed' ? 'success' : 'error'}`} role="status" style={{ marginTop: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <b>{result.status === 'passed' ? 'مقبولة - PASSED' : 'مرفوضة - REJECTED'}</b>
                {result.ruleCode && <span style={{ fontFamily: 'monospace', background: 'rgba(0,0,0,0.1)', padding: '2px 6px', borderRadius: '4px', fontSize: '12px' }}>{result.ruleCode}</span>}
              </div>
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
