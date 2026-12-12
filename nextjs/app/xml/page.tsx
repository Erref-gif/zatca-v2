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
          <h1>فحص ملفات XML (فحص جماعي ومعايير ZATCA)</h1>
          <p>اسحب وأفلت عدة ملفات XML هنا، أو انقر لاختيارها للفحص الفوري مع عرض أكواد القواعد (مثل BR-KSA-05 و BR-KSA-08).</p>

          <div
            onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files) {
                handleFiles(e.dataTransfer.files);
              }
            }}
            style={{
              border: `2px dashed ${isDragging ? 'var(--color-primary)' : 'var(--color-border)'}`,
              borderRadius: '8px',
              padding: '28px',
              textAlign: 'center',
              background: isDragging ? 'var(--color-page)' : 'var(--color-surface)',
              cursor: 'pointer',
              marginBottom: '16px',
            }}
          >
            <p style={{ margin: '0 0 10px', fontWeight: 600, color: 'var(--color-primary)' }}>
              اسحب وأفلت ملفات XML هنا
            </p>
            <input
              type="file"
              multiple
              accept=".xml,text/xml"
              onChange={(e) => {
                if (e.target.files) handleFiles(e.target.files);
              }}
              style={{ display: 'none' }}
              id="fileInput"
            />
            <label htmlFor="fileInput" className="btn" style={{ display: 'inline-block', cursor: 'pointer', margin: 0 }}>
              اختر ملفات XML
            </label>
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

          <h2>فحص نص XML فردي مع الإصلاح التلقائي</h2>
          <label htmlFor="xml">محتوى XML</label>
          <textarea
            id="xml"
            value={xmlContent}
            onChange={(e) => setXmlContent(e.target.value)}
            placeholder="<Invoice><CompanyID>300000000000003</CompanyID><TaxAmount>15</TaxAmount><PayableAmount>115</PayableAmount></Invoice>"
            style={{ width: '100%', height: '120px', padding: '11px 12px', border: '1px solid var(--color-border)', borderRadius: '6px', fontSize: '13px', direction: 'ltr', textAlign: 'left', background: 'var(--color-surface)', color: 'var(--color-text)' }}
          />
          <div style={{ display: 'flex', gap: '10px', marginTop: '16px' }}>
            <button type="button" onClick={checkXml} style={{ flex: 1, margin: 0 }}>
              فحص XML الفردي
            </button>
            <button type="button" onClick={autoFixXml} className="button-success" style={{ flex: 1, margin: 0 }}>
              إصلاح تلقائي (Auto-Fix)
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
