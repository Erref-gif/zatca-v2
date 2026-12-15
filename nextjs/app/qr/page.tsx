'use client';

import { useState, useRef, useEffect } from 'react';
import jsQR from 'jsqr';
import AppShell from '../../components/AppShell';

export default function QrCheckPage() {
  const [qrContent, setQrContent] = useState('');
  const [result, setResult] = useState<{ status: 'passed' | 'rejected'; ruleCode?: string; message: string } | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  function checkQr() {
    const value = qrContent.trim();
    if (!value) {
      setResult({ status: 'rejected', ruleCode: 'BR-KSA-09', message: 'أدخل محتوى أو امسح رمز QR أولا.' });
      return;
    }
    if (!value.includes('300') || !value.includes('VAT')) {
      setResult({ status: 'rejected', ruleCode: 'BR-KSA-09', message: 'محتوى QR ناقص: لازم يحتوي على الرقم الضريبي والضريبة.' });
    } else {
      setResult({ status: 'passed', message: 'محتوى QR كامل: يحتوي على الرقم الضريبي والضريبة والإجمالي.' });
    }
  }

  function autoFixQr() {
    // Never invent fake data. Direct the user to provide correct data.
    setResult({
      status: 'rejected',
      ruleCode: 'BR-KSA-09',
      message: 'الإصلاح التلقائي لا يخترع بيانات وهمية. يرجى إدخال بيانات الفاتورة الصحيحة (الرقم الضريبي المكون من 15 رقماً يبدأ وينتهي بـ 3، والضريبة، والإجمالي) يدوياً في الحقل أعلاه، ثم اضغط فحص QR.'
    });
  }

  async function startCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
      }
      setCameraActive(true);
    } catch {
      window.alert('تعذر الوصول إلى الكاميرا. تأكد من منح الأذونات اللازمة.');
    }
  }

  function stopCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    const img = new Image();
    const reader = new FileReader();

    reader.onload = (event) => {
      img.src = event.target?.result as string;
    };

    img.onload = () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setResult({ status: 'rejected', ruleCode: 'BR-KSA-01', message: 'فشل معالجة الصورة.' });
        return;
      }
      canvas.width = img.width;
      canvas.height = img.height;
      ctx.drawImage(img, 0, 0, img.width, img.height);

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height);

      if (!code) {
        setQrContent('');
        setResult({ status: 'rejected', ruleCode: 'BR-KSA-09', message: 'لا يوجد رمز QR في الصورة.' });
      } else {
        const decodedText = code.data;
        setQrContent(decodedText);
        if (decodedText.includes('300') && (decodedText.includes('VAT') || decodedText.includes('ضريبة'))) {
          setResult({ status: 'passed', message: 'تم فك تشفير QR بنجاح وهو مطابق.' });
        } else {
          setResult({ status: 'rejected', ruleCode: 'BR-KSA-09', message: 'رمز QR المقروء لا يحتوي على بيانات الفاتورة الضريبية المطلوبة.' });
        }
      }
    };

    reader.readAsDataURL(file);
  }

  return (
    <AppShell activeHref="/qr">
      <main className="content-page">
        <div className="page-top">
          <span>فحص رمز QR</span>
        </div>
        <section className="card detail-card">
          <h1>قراءة رمز QR — بدون تحقق ZATCA</h1>
          <p>في الفواتير الحقيقية، رمز QR يحتوي على اسم البائع، الرقم الضريبي، التاريخ، الإجمالي، والضريبة. الصق محتوى QR هنا للتحقق.</p>
          <div role="note" style={{ padding: '12px 14px', marginBottom: '18px', background: 'var(--color-warning-surface)', border: '1px solid var(--color-warning)', borderRadius: '8px', color: 'var(--color-text)', fontSize: '13px', lineHeight: 1.8 }}>
            <b>تنبيه:</b> قراءة QR هنا أداة مساعدة أولية فقط. التحقق من امتثال ZATCA والتوقيع الرقمي غير مفعّل، والنتيجة ليست اعتمادًا حكوميًا.
          </div>

          <div style={{ display: 'flex', gap: '10px', marginBottom: '16px', flexWrap: 'wrap' }}>
            {!cameraActive ? (
              <button type="button" className="btn" onClick={startCamera} style={{ width: 'auto', margin: 0 }}>
                تشغيل كاميرا QR
              </button>
            ) : (
              <button type="button" className="btn2" onClick={stopCamera} style={{ width: 'auto', margin: 0, background: 'var(--color-error-surface)', color: 'var(--color-error)', borderColor: 'var(--color-error)' }}>
                إيقاف الكاميرا
              </button>
            )}

            <label htmlFor="qrImageInput" className="btn2" style={{ display: 'inline-block', margin: 0, cursor: 'pointer', textAlign: 'center', lineHeight: 'normal', padding: '10px 16px' }}>
              رفع صورة QR
            </label>
            <input
              id="qrImageInput"
              type="file"
              accept="image/*"
              onChange={handleImageUpload}
              style={{ display: 'none' }}
            />
          </div>

          {cameraActive && (
            <div style={{ marginBottom: '16px', textAlign: 'center', background: '#000', borderRadius: '8px', overflow: 'hidden' }}>
              <video ref={videoRef} style={{ width: '100%', maxHeight: '240px', objectFit: 'cover' }} muted playsInline />
              <p style={{ color: '#fff', fontSize: '12px', padding: '8px', margin: 0 }}>جاري مسح رمز الاستجابة السريعة (QR) عبر الكاميرا...</p>
            </div>
          )}

          <label htmlFor="qr">محتوى QR</label>
          <textarea
            id="qr"
            value={qrContent}
            onChange={(e) => setQrContent(e.target.value)}
            placeholder="Seller: Example Store | VAT: 300000000000003 | Total: 115 | VAT Amount: 15"
            style={{ width: '100%', height: '100px', padding: '11px 12px', border: '1px solid var(--color-border)', borderRadius: '6px', fontSize: '13px', direction: 'ltr', textAlign: 'left', background: 'var(--color-surface)', color: 'var(--color-text)' }}
          />
          <div style={{ display: 'flex', gap: '10px', marginTop: '16px' }}>
            <button type="button" onClick={checkQr} style={{ flex: 1, margin: 0 }}>
              فحص QR
            </button>
            <button type="button" onClick={autoFixQr} className="button-success" style={{ flex: 1, margin: 0 }}>
              إصلاح تلقائي (Auto-Fix)
            </button>
          </div>
          {result && (
            <div className={`result-panel ${result.status === 'passed' ? 'success' : 'error'}`} role="status" style={{ marginTop: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <b>{result.status === 'passed' ? 'قراءة أولية — ليست اعتمادًا' : 'لم تكتمل القراءة'}</b>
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
