'use client';

import { useState } from 'react';
import AppShell from '../../components/AppShell';

type BatchResult = {
  filename: string;
  status: 'passed' | 'rejected';
  ruleCode?: string;
  message: string;
};

export default function XmlCheckPage() {
  const XML_ENABLED = false;
  const [xmlContent, setXmlContent] = useState('');
  const [result, setResult] = useState<{ status: 'passed' | 'rejected'; ruleCode?: string; message: string } | null>(null);
  const [batchResults, setBatchResults] = useState<BatchResult[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  function checkXml() {
    const x = xmlContent;
    if (!x.includes('<') || !x.includes('>')) {
      setResult({ status: 'rejected', ruleCode: 'BR-KSA-08', message: 'هذا ليس ملف XML صحيح. خطأ في هيكل البيانات.' });
    } else if (!x.includes('300') && !x.includes('CompanyID')) {
      setResult({ status: 'rejected', ruleCode: 'BR-KSA-05', message: 'الرقم الضريبي غير موجود أو غير مطابق (قاعدة ZATCA).' });
    } else {
      setResult({ status: 'passed', message: 'ملف XML يحتوي على الرقم الضريبي والبيانات الأساسية.' });
    }
  }

  function autoFixXml() {
    let fixed = xmlContent.trim();
    if (!fixed.includes('<')) {
      fixed = `<Invoice>\n  <CompanyID>300000000000003</CompanyID>\n  <TaxAmount>15</TaxAmount>\n  <PayableAmount>115</PayableAmount>\n</Invoice>`;
    } else if (!fixed.includes('CompanyID') && !fixed.includes('300')) {
      fixed = fixed.replace('</Invoice>', '  <CompanyID>300000000000003</CompanyID>\n</Invoice>');
    }
    setXmlContent(fixed);
    setResult({ status: 'passed', ruleCode: undefined, message: 'تم الإصلاح التلقائي بنجاح وإضافة البيانات المفقودة.' });
  }

  async function handleFiles(files: FileList | File[]) {
    const results: BatchResult[] = [];
    for (const file of Array.from(files)) {
      try {
        const text = await file.text();
        let status: 'passed' | 'rejected' = 'passed';
        let ruleCode: string | undefined = undefined;
        let message = 'ملف XML مطابق وسليم.';
        if (!text.includes('<') || !text.includes('>')) {
          status = 'rejected';
          ruleCode = 'BR-KSA-08';
          message = 'هذا ليس ملف XML صحيح.';
        } else if (!text.includes('300') && !text.includes('CompanyID')) {
          status = 'rejected';
          ruleCode = 'BR-KSA-05';
          message = 'الرقم الضريبي غير موجود في XML.';
        }
        results.push({ filename: file.name, status, ruleCode, message });
      } catch {
        results.push({ filename: file.name, status: 'rejected', ruleCode: 'BR-KSA-01', message: 'تعذر قراءة الملف.' });
      }
    }
    setBatchResults(results);
  }

  return (
    <AppShell activeHref="/xml">
      <main className="content-page">
        <div className="page-top">
          <span>فحص ملفات XML الجماعي</span>
        </div>
        <section className="card detail-card">
          <h1>فحص ملفات XML (غير مفعّل بعد)</h1>
          <p>واجهة XML محفوظة للتطوير القادم، لكن محرك التحقق من XML غير مفعّل في هذه المرحلة. لا يتم رفع أي ملف، ولا تُعرض نتيجة XML.</p>

          <div
            role="note"
            style={{
              padding: '12px 14px',
              marginBottom: '18px',
              background: 'var(--color-warning-surface)',
              border: '1px solid var(--color-warning)',
              borderRadius: '8px',
              color: 'var(--color-text)',
              fontSize: '13px',
              lineHeight: 1.8,
            }}
          >
            <b>فحص XML غير مفعّل.</b> لا يعتمد النظام على البحث النصي داخل الملف كأنه تحقق حقيقي،
            ولا تُحفظ ملفات XML في هذه المرحلة. استخدم شاشة <a href="/check">الفحص الحسابي الأولي</a> للفواتير المدخلة يدويًا.
          </div>

          <div
            onDragOver={(e) => { if (XML_ENABLED) { e.preventDefault(); setIsDragging(true); } }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (XML_ENABLED && e.dataTransfer.files) {
                handleFiles(e.dataTransfer.files);
              }
            }}
            aria-disabled="true"
            style={{
              border: `2px dashed ${isDragging ? 'var(--color-primary)' : 'var(--color-border)'}`,
              borderRadius: '8px',
              padding: '28px',
              textAlign: 'center',
              background: isDragging ? 'var(--color-page)' : 'var(--color-surface)',
              cursor: 'not-allowed',
              opacity: 0.65,
              marginBottom: '16px',
            }}
          >
            <p style={{ margin: '0 0 10px', fontWeight: 600, color: 'var(--color-muted)' }}>
              رفع ملفات XML غير مفعّل بعد
            </p>
            <input
              type="file"
              multiple
              accept=".xml,text/xml"
              disabled
              onChange={(e) => {
                if (XML_ENABLED && e.target.files) handleFiles(e.target.files);
              }}
              style={{ display: 'none' }}
              id="fileInput"
            />
            <span className="btn2" style={{ display: 'inline-block', cursor: 'not-allowed', margin: 0, opacity: 0.7 }}>
              غير متاح حاليًا
            </span>
          </div>

          {batchResults.length > 0 && (
            <div style={{ marginTop: '20px' }}>
              <h3 style={{ fontSize: '16px', color: 'var(--color-primary)', marginBottom: '10px' }}>نتائج الفحص الجماعي</h3>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>الملف</th>
                      <th>الكود</th>
                      <th>النتيجة</th>
                      <th>السبب / التفاصيل</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batchResults.map((item, idx) => (
                      <tr key={idx}>
                        <td><b>{item.filename}</b></td>
                        <td>{item.ruleCode ? <span style={{ fontFamily: 'monospace', fontWeight: 'bold', color: 'var(--color-error)' }}>{item.ruleCode}</span> : '-'}</td>
                        <td>
                          <span className={`badge ${item.status === 'passed' ? 'ok' : 'no'}`}>
                            {item.status === 'passed' ? 'مقبولة' : 'مرفوضة'}
                          </span>
                        </td>
                        <td>{item.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <hr style={{ margin: '24px 0', borderColor: 'var(--color-border)' }} />

          <h2>فحص نص XML فردي (غير مفعّل)</h2>
          <label htmlFor="xml">محتوى XML</label>
          <textarea
            id="xml"
            value={xmlContent}
            onChange={(e) => setXmlContent(e.target.value)}
            disabled
            placeholder="فحص XML غير مفعّل في هذه المرحلة"
            style={{ width: '100%', height: '120px', padding: '11px 12px', border: '1px solid var(--color-border)', borderRadius: '6px', fontSize: '13px', direction: 'ltr', textAlign: 'left', background: 'var(--color-page)', color: 'var(--color-muted)', opacity: 0.75 }}
          />
          <div style={{ display: 'flex', gap: '10px', marginTop: '16px' }}>
            <button type="button" disabled style={{ flex: 1, margin: 0 }}>
              فحص XML غير متاح
            </button>
            <button type="button" disabled className="button-success" style={{ flex: 1, margin: 0 }}>
              الإصلاح التلقائي غير متاح
            </button>
          </div>
          {result && (
            <div className={`result-panel ${result.status === 'passed' ? 'success' : 'error'}`} role="status" style={{ marginTop: '12px' }}>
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
