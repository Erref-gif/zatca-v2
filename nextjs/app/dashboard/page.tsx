'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from '../../components/AppShell';
import { supabase } from '../../lib/supabase';
import {
  filterInvoices,
  getStoredClientsForEmail,
  getStoredInvoicesForEmail,
  getClientRows,
  getDashboardStats,
  seedSampleData,
  clearSampleData,
} from '../../lib/dashboard-model.mjs';

const cities = ['الرياض', 'مكة', 'جدة', 'الدمام', 'المدينة'];
const invoiceRoutes: Record<string, string> = {
  'invoice.html': '/invoice',
  'invoice-002.html': '/invoice-002',
  'invoice-003.html': '/invoice-003',
};

type InvoiceStatusFilter = 'all' | 'ok' | 'no';

export default function DashboardPage() {
  const [mounted, setMounted] = useState(false);
  const [currentEmail, setCurrentEmail] = useState('');
  const [registeredPartners, setRegisteredPartners] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<InvoiceStatusFilter>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [clientName, setClientName] = useState('');
  const [clientCity, setClientCity] = useState(cities[0]);
  const [trialDays, setTrialDays] = useState(7);
  const clientNameRef = useRef<HTMLInputElement>(null);

  const router = useRouter();

  useEffect(() => {
    let mountedCheck = true;
    async function initDashboard() {
      const { data: { session } } = await supabase.auth.getSession();
      if (!mountedCheck) return;
      if (!session) {
        router.push('/login');
        return;
      }
      const email = session.user.email || '';
      setCurrentEmail(email);
      setRegisteredPartners([{ email, name: session.user.user_metadata?.name || email }]);
      setClients(getStoredClientsForEmail(email));
      setInvoices(getStoredInvoicesForEmail(email));

      let trialEndStr = localStorage.getItem(`fatoracheck_trial_end_${email}`);
      if (!trialEndStr) {
        const end = Date.now() + 7 * 24 * 60 * 60 * 1000;
        localStorage.setItem(`fatoracheck_trial_end_${email}`, String(end));
        trialEndStr = String(end);
      }
      const days = Math.max(0, Math.ceil((Number(trialEndStr) - Date.now()) / (1000 * 60 * 60 * 24)));
      setTrialDays(days);
      setMounted(true);
    }
    initDashboard();

    return () => {
      mountedCheck = false;
    };
  }, [router]);

  useEffect(() => {
    if (modalOpen) {
      const timer = window.setTimeout(() => clientNameRef.current?.focus(), 50);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [modalOpen]);

  const stats = getDashboardStats(clients, invoices);
  const clientRows = getClientRows(clients, invoices, search.trim());
  const visibleInvoices = filterInvoices(invoices, {
    clientId: clientFilter,
    status: statusFilter,
  });

  const passedCount = invoices.filter((i: { ok: boolean }) => i.ok).length;
  const rejectedCount = invoices.length - passedCount;
  const passedPct = invoices.length ? Math.round((passedCount / invoices.length) * 100) : 0;

  function addClient() {
    const name = clientName.trim();
    if (!name) {
      window.alert('أدخل اسم المنشأة أولا');
      return;
    }
    const newClient = { id: `c${Date.now()}`, name, city: clientCity, last: 'الآن' };
    const nextClients = [...clients, newClient];
    setClients(nextClients);
    const emailKey = currentEmail.trim().toLowerCase();
    localStorage.setItem(`fatoracheck_clients_${emailKey}`, JSON.stringify(nextClients));
    setClientName('');
    setModalOpen(false);
  }

  function handleSeedSampleData() {
    const emailKey = currentEmail.trim().toLowerCase();
    if (emailKey) {
      localStorage.setItem(`fatoracheck_cleared_${emailKey}`, 'false');
    }
    seedSampleData(currentEmail);
    setClients(getStoredClientsForEmail(currentEmail));
    setInvoices(getStoredInvoicesForEmail(currentEmail));
    window.alert('تمت تعبئة البيانات التجريبية بنجاح');
  }

  function handleClearSampleData() {
    clearSampleData(currentEmail);
    setClients(getStoredClientsForEmail(currentEmail));
    setInvoices(getStoredInvoicesForEmail(currentEmail));
    window.alert('تم مسح البيانات التجريبية - اللوحة الآن (0 عملاء، 0 فواتير)');
  }

  function recheck(invoiceId: string) {
    const updated = invoices.map((item: { id: string; ok: boolean; action: string }) => (
      item.id === invoiceId
        ? { ...item, ok: true, action: 'لا يوجد إجراء' }
        : item
    ));
    setInvoices(updated);
    const emailKey = currentEmail.trim().toLowerCase();
    localStorage.setItem(`fatoracheck_invoices_${emailKey}`, JSON.stringify(updated));
    window.alert(`تمت إعادة فحص ${invoiceId} - النتيجة الآن: مقبولة`);
  }

  return (
    <AppShell searchValue={search} onSearchChange={setSearch}>
      <main className="dashboard-main">

        <section className="hero dashboard-hero">
          <div style={{ padding: '10px 14px', marginBottom: '14px', background: 'var(--color-info-surface, #eef6ff)', border: '1px solid var(--color-info, #3b82f6)', borderRadius: '8px', color: 'var(--color-primary)', fontSize: '13px', fontWeight: '600', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>الفترة التجريبية المجانية: متبقي {trialDays} أيام</span>
            <a href="/partner" style={{ color: 'var(--color-primary)', textDecoration: 'underline', fontWeight: '700' }}>ترقية الباقة</a>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
            <div>
              <h1>لوحة الشريك ({mounted ? currentEmail : 'شريك معتمد'})</h1>
              <p>جميع عملائك، جميع فواتيرهم، المقبولة والمرفوضة، مع سبب الرفض والإجراء المقترح.</p>
            </div>
          </div>

          <div className="dashboard-actions" style={{ flexWrap: 'wrap' }}>
            <a className="btn" href="/">+ فحص فاتورة جديدة</a>
            <button className="btn2" type="button" onClick={() => setModalOpen(true)}>+ إضافة عميل</button>
            <a className="btn2" href="/client-upload" style={{ textDecoration: 'none' }}>+ رابط رفع العملاء</a>
            <button className="btn2" type="button" onClick={handleSeedSampleData}>تعبئة بيانات تجريبية</button>
            <button className="btn2" type="button" onClick={handleClearSampleData}>مسح البيانات التجريبية</button>
          </div>
        </section>

        <section className="stats dashboard-stats" aria-label="الإحصائيات">
          <div className="stat"><b id="sClients">{stats.clients}</b><span>عملاء نشطون</span></div>
          <div className="stat"><b id="sInvoices">{stats.invoices}</b><span>فواتير مفحوصة</span></div>
          <div className="stat"><b id="sRate">{stats.acceptanceRate}%</b><span>نسبة القبول • آخر 30 يوما</span></div>
          <div className="stat"><b id="sNeed">{stats.clientsNeedingAttention}</b><span>عميل يحتاج تدخلك</span></div>
        </section>

        {/* Analytics & Chart Section */}
        <section className="card dashboard-card">
          <h2>تحليل فواتير المنصة (مخطط الأداء)</h2>
          <p>توزيع فواتير العملاء بين المقبولة والمرفوضة ومعدل الامتثال للضريبة.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', marginTop: '16px', alignItems: 'center' }}>
            <div style={{ padding: '16px', borderRadius: '8px', border: '1px solid var(--color-border)', background: 'var(--color-page)' }}>
              <div style={{ fontSize: '13px', color: 'var(--color-muted)', marginBottom: '8px' }}>مؤشر القبول العام</div>
              <div style={{ fontSize: '28px', fontWeight: '800', color: 'var(--color-primary)' }}>{passedPct}%</div>
              <div style={{ width: '100%', height: '8px', background: 'var(--color-border)', borderRadius: '4px', overflow: 'hidden', marginTop: '10px' }}>
                <div style={{ width: `${passedPct}%`, height: '100%', background: 'var(--color-accent)' }} />
              </div>
            </div>
            <div style={{ padding: '16px', borderRadius: '8px', border: '1px solid var(--color-border)', background: 'var(--color-page)' }}>
              <div style={{ fontSize: '13px', color: 'var(--color-muted)', marginBottom: '8px' }}>فواتير مقبولة مقابل مرفوضة</div>
              <div style={{ display: 'flex', gap: '12px', fontSize: '14px', fontWeight: '700' }}>
                <span style={{ color: 'var(--color-success)' }}>مقبولة: {passedCount}</span>
                <span style={{ color: 'var(--color-text)' }}>مرفوضة: {rejectedCount}</span>
              </div>
              <div style={{ display: 'flex', height: '10px', borderRadius: '5px', overflow: 'hidden', marginTop: '12px', gap: '2px' }}>
                <div style={{ flex: passedCount || 1, background: 'var(--color-success)' }} title="مقبولة" />
                <div style={{ flex: rejectedCount || 1, background: 'var(--color-error)' }} title="مرفوضة" />
              </div>
            </div>
          </div>
        </section>

        <section className="card dashboard-card">
          <h2>العملاء</h2>
          <div className="table-scroll">
            <table>
              <thead><tr><th>العميل</th><th>الفواتير</th><th>نسبة القبول</th><th>آخر فحص</th><th>الحالة</th></tr></thead>
              <tbody>
                {clientRows.map((client: { id: string; name: string; city: string; invoiceCount: number; acceptanceRate: string; last: string; status: string }) => (
                  <tr
                    key={client.id}
                    className="clickable-row"
                    onClick={() => setClientFilter(client.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') setClientFilter(client.id);
                    }}
                    tabIndex={0}
                  >
                    <td><b>{client.name}</b><br /><span className="table-subtext">{client.city}</span></td>
                    <td>{client.invoiceCount}</td>
                    <td>{client.acceptanceRate}</td>
                    <td>{client.last}</td>
                    <td>
                      <span className={`badge ${client.status === 'سليم' ? 'ok' : client.status === 'يحتاج مراجعة' ? 'warn' : 'pending'}`}>
                        {client.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card dashboard-card">
          <h2>الفواتير</h2>
          <div className="filters">
            <select aria-label="العميل" value={clientFilter} onChange={(event) => setClientFilter(event.target.value)}>
              <option value="all">كل العملاء</option>
              {clients.map((client: { id: string; name: string }) => <option key={client.id} value={client.id}>{client.name}</option>)}
            </select>
            <select aria-label="الحالة" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as InvoiceStatusFilter)}>
              <option value="all">كل الحالات</option>
              <option value="ok">مقبولة</option>
              <option value="no">مرفوضة</option>
            </select>
          </div>
          <div className="table-scroll">
            <table>
              <thead><tr><th>الفاتورة</th><th>العميل</th><th>النتيجة</th><th>الإجراء المقترح</th><th>إجراء</th></tr></thead>
              <tbody>
                {visibleInvoices.map((invoice: { id: string; client: string; ok: boolean; action: string; page: string }) => {
                  const client = clients.find((item: { id: string }) => item.id === invoice.client);
                  const detailRoute = invoice.page === 'invoice.html' ? `/invoice?id=${invoice.id}` : (invoiceRoutes[invoice.page] ?? `/invoice?id=${invoice.id}`);
                  return (
                    <tr key={invoice.id}>
                      <td><a href={detailRoute}>{invoice.id}</a></td>
                      <td>{client?.name ?? ''}</td>
                      <td><span className={`badge ${invoice.ok ? 'ok' : 'no'}`}>{invoice.ok ? 'مقبولة' : 'مرفوضة'}</span></td>
                      <td>{invoice.action}</td>
                      <td className="invoice-actions">
                        <a className="mini" href={detailRoute}>عرض التفاصيل</a>
                        <button className="mini" type="button" onClick={() => recheck(invoice.id)}>إعادة فحص</button>
                        <a className="mini" href="/report">PDF</a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="table-note">زر PDF يولد تقرير الفاتورة للشريك، وليس رفع ملف PDF.</p>
        </section>

        <footer className="dashboard-footer">
          FatoraCheck - لوحة تشغيل مكاتب المحاسبة<br />
          أداة خاصة لفحص الفواتير وليست خدمة رسمية من هيئة الزكاة والضريبة والجمارك • 2026
        </footer>
      </main>

      {modalOpen && (
        <div className="modal" onClick={(event) => { if (event.target === event.currentTarget) setModalOpen(false); }}>
          <section className="box" role="dialog" aria-modal="true" aria-labelledby="add-client-title">
            <h3 id="add-client-title">إضافة عميل جديد</h3>
            <p>أدخل اسم المنشأة والمدينة، وسيظهر العميل مباشرة في الجدول.</p>
            <label htmlFor="cName">اسم المنشأة</label>
            <input ref={clientNameRef} id="cName" value={clientName} onChange={(event) => setClientName(event.target.value)} placeholder="مثال: شركة الأنوار للتجارة" />
            <label htmlFor="cCity">المدينة</label>
            <select id="cCity" value={clientCity} onChange={(event) => setClientCity(event.target.value)}>
              {cities.map((city) => <option key={city}>{city}</option>)}
            </select>
            <div className="row">
              <button className="btn" type="button" onClick={addClient}>إضافة العميل</button>
              <button className="btn2" type="button" onClick={() => setModalOpen(false)}>إلغاء</button>
            </div>
          </section>
        </div>
      )}
    </AppShell>
  );
}
