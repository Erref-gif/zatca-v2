'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from '../../components/AppShell';
import { supabase } from '../../lib/supabase';
import {
  filterInvoices,
  getClientRows,
  getDashboardStats,
} from '../../lib/dashboard-model.mjs';
import {
  ensureWorkspace,
  fetchMembership,
  getWorkspaceNameFromUser,
} from '../../lib/onboarding.mjs';
import { runInitialCheck } from '../../lib/initial-check.mjs';
import { buildActionRequired, getComplianceView } from '../../lib/check-presentation.mjs';

const cities = ['الرياض', 'مكة', 'جدة', 'الدمام', 'المدينة'];

type InvoiceStatusFilter = 'all' | 'ok' | 'no';

export default function DashboardPage() {
  const [loading, setLoading] = useState(true);
  const [currentEmail, setCurrentEmail] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [orgId, setOrgId] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<string>('viewer');
  const [clients, setClients] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<InvoiceStatusFilter>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [clientName, setClientName] = useState('');
  const [clientCity, setClientCity] = useState(cities[0]);
  const [trialDays, setTrialDays] = useState<number | null>(null);
  const [bootstrapError, setBootstrapError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [recheckingId, setRecheckingId] = useState<string | null>(null);
  const [recheckNotice, setRecheckNotice] = useState('');
  const clientNameRef = useRef<HTMLInputElement>(null);

  const router = useRouter();

  async function fetchDashboardData(activeOrgId: string) {
    const { data: clientsData, error: clientsError } = await supabase
      .from('clients')
      .select('*')
      .eq('organization_id', activeOrgId)
      .eq('is_archived', false);

    if (clientsError) {
      console.error('Error fetching clients:', clientsError.message);
    }

    const { data: invoicesData, error: invoicesError } = await supabase
      .from('invoices')
      .select('*')
      .eq('organization_id', activeOrgId);

    if (invoicesError) {
      console.error('Error fetching invoices:', invoicesError.message);
    }

    const mappedClients = (clientsData || []).map((c: any) => ({
      id: c.id,
      name: c.name,
      city: c.city || 'الرياض',
      last: '—',
    }));

    const mappedInvoices = (invoicesData || []).map((i: any) => ({
      id: i.id,
      number: i.invoice_number || i.id,
      client: i.client_id,
      subtotal: Number(i.subtotal || 0),
      vatRate: Number(i.vat_rate || 0),
      total: `${Number(i.total || 0).toFixed(2)} ريال`,
      totalValue: Number(i.total || 0),
      ok: i.compliance_status === 'passed',
      status: i.compliance_status,
      action: i.action_required || 'لا يوجد إجراء',
    }));

    setClients(mappedClients);
    setInvoices(mappedInvoices);
  }

  useEffect(() => {
    let mountedCheck = true;
    setLoading(true);
    setBootstrapError('');

    async function initDashboard() {
      const { data: { session } } = await supabase.auth.getSession();
      if (!mountedCheck) return;
      if (!session) {
        router.replace('/login');
        return;
      }

      const user = session.user;
      setCurrentEmail(user.email || '');

      // Reuse the existing membership. If it is missing (for example, email
      // confirmation was pending at signup), run the existing SECURITY DEFINER
      // bootstrap once. Its advisory lock prevents a second organization.
      let { membership, error: memberError } = await fetchMembership(supabase, user.id);
      if (!mountedCheck) return;

      if (!membership) {
        if (memberError) {
          console.error('Membership read failed:', memberError.message);
          setBootstrapError('تعذر التحقق من عضوية المكتب. تحقق من اتصالك ثم أعد المحاولة.');
          setLoading(false);
          return;
        }

        const bootstrap = await ensureWorkspace(supabase, user);
        if (!mountedCheck) return;
        if (!bootstrap.ok) {
          console.error('Workspace bootstrap failed:', bootstrap.code, bootstrap.error?.message || '');
          setBootstrapError(bootstrap.message);
          setLoading(false);
          return;
        }
        membership = bootstrap.membership;
      }

      if (!membership) {
        setBootstrapError('تعذر تجهيز مساحة المكتب. أعد المحاولة.');
        setLoading(false);
        return;
      }

      const activeOrgId = membership.organization_id;
      setOrgId(activeOrgId);
      setUserRole(membership.role || 'viewer');

      // Show the real workspace name. Organization settings stay in the
      // database so country/currency can be added later without UI rewrites.
      const { data: orgData } = await supabase
        .from('organizations')
        .select('name')
        .eq('id', activeOrgId)
        .maybeSingle();
      if (!mountedCheck) return;
      setOrganizationName(
        (orgData && orgData.name) || getWorkspaceNameFromUser(user) || 'مساحة المكتب'
      );

      const { data: subData, error: subError } = await supabase
        .from('subscriptions')
        .select('trial_ends_at')
        .eq('organization_id', activeOrgId)
        .maybeSingle();
      if (!mountedCheck) return;

      if (subError) {
        console.error('Subscription read failed:', subError.message);
      }
      if (subData?.trial_ends_at) {
        const diffMs = new Date(subData.trial_ends_at).getTime() - Date.now();
        setTrialDays(Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24))));
      } else {
        setTrialDays(null);
      }

      await fetchDashboardData(activeOrgId);
      if (!mountedCheck) return;
      setLoading(false);
    }
    initDashboard();

    return () => {
      mountedCheck = false;
    };
  }, [router, reloadKey]);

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

  const canWrite = userRole === 'owner' || userRole === 'accountant';

  async function addClient() {
    if (!canWrite) {
      window.alert('ليس لديك صلاحية لتنفيذ هذا الإجراء.');
      return;
    }
    const name = clientName.trim();
    if (!name) {
      window.alert('أدخل اسم المنشأة أولا');
      return;
    }
    if (!orgId) {
      window.alert('معرف المؤسسة غير متوفر');
      return;
    }

    const { error } = await supabase
      .from('clients')
      .insert([{ organization_id: orgId, name, city: clientCity, is_archived: false }]);

    if (error) {
      window.alert('ليس لديك صلاحية لتنفيذ هذا الإجراء.');
      return;
    }

    setClientName('');
    setModalOpen(false);
    await fetchDashboardData(orgId);
  }

  async function recheck(invoiceId: string) {
    if (!canWrite) {
      window.alert('ليس لديك صلاحية لتنفيذ هذا الإجراء.');
      return;
    }
    if (!orgId || recheckingId) return;

    setRecheckingId(invoiceId);
    setRecheckNotice('');
    try {
      const { data: invoice, error: readError } = await supabase
        .from('invoices')
        .select('id, organization_id, subtotal, vat_rate, total')
        .eq('id', invoiceId)
        .eq('organization_id', orgId)
        .maybeSingle();

      if (readError || !invoice) {
        setRecheckNotice('تعذر قراءة الفاتورة من قاعدة البيانات. أعد المحاولة.');
        return;
      }

      const result = runInitialCheck({
        subtotal: Number(invoice.subtotal),
        vatRate: Number(invoice.vat_rate),
        total: Number(invoice.total),
      });
      const actionRequired = buildActionRequired(result);

      const { error: updateError } = await supabase
        .from('invoices')
        .update({
          compliance_status: result.status,
          action_required: actionRequired,
          processing_status: 'parsed',
        })
        .eq('id', invoice.id)
        .eq('organization_id', orgId);

      if (updateError) {
        setRecheckNotice(
          updateError.code === '42501' || /permission|policy|row-level/i.test(updateError.message || '')
            ? 'ليس لديك صلاحية لتنفيذ هذا الإجراء.'
            : 'تعذر تحديث ملخص الفحص. أعد المحاولة.'
        );
        return;
      }

      await fetchDashboardData(orgId);
      const view = getComplianceView(result.status);
      setRecheckNotice(
        `تمت إعادة الحساب من القيم المحفوظة: ${view.label}. حُدّث ملخص الفاتورة فقط، ولم يُنشأ سجل في invoice_checks.`
      );
    } finally {
      setRecheckingId(null);
    }
  }

  async function handleLogout() {
    await supabase.auth.signOut();
    router.replace('/login');
  }

  if (loading) {
    return (
      <AppShell>
        <div style={{ padding: '40px', textAlign: 'center', color: 'var(--color-muted)' }}>
          جاري تجهيز مساحة المكتب والتحقق من الصلاحيات...
        </div>
      </AppShell>
    );
  }

  if (bootstrapError) {
    return (
      <AppShell>
        <main className="dashboard-main">
          <section className="card dashboard-card" role="alert">
            <h1 style={{ color: 'var(--color-error)' }}>تعذر تجهيز مساحة المكتب</h1>
            <p style={{ lineHeight: 1.8 }}>{bootstrapError}</p>
            <p className="table-note">
              حسابك موجود، ولم تُنشأ بيانات جزئية. أعد المحاولة الآن، أو سجّل الخروج ثم ادخل مجددًا.
            </p>
            <div className="dashboard-actions">
              <button className="btn" type="button" onClick={() => setReloadKey((value) => value + 1)}>
                إعادة المحاولة
              </button>
              <button className="btn2" type="button" onClick={handleLogout}>
                تسجيل الخروج
              </button>
            </div>
          </section>
        </main>
      </AppShell>
    );
  }

  return (
    <AppShell searchValue={search} onSearchChange={setSearch}>
      <main className="dashboard-main">

        <section className="hero dashboard-hero">
          {userRole === 'owner' && (
            <div style={{ padding: '10px 14px', marginBottom: '14px', background: 'var(--color-info-surface, #eef6ff)', border: '1px solid var(--color-info, #3b82f6)', borderRadius: '8px', color: 'var(--color-primary)', fontSize: '13px', fontWeight: '600', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <span>
                {trialDays === null
                  ? 'لم يتم العثور على اشتراك تجريبي لهذه المساحة. تواصل مع الدعم.'
                  : trialDays > 0
                    ? `الفترة التجريبية المجانية: متبقي ${trialDays} أيام`
                    : 'انتهت الفترة التجريبية المجانية.'}
              </span>
              <a href="/partner" style={{ color: 'var(--color-primary)', textDecoration: 'underline', fontWeight: '700' }}>ترقية الباقة</a>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
            <div>
              <h1>لوحة الشريك — {organizationName || 'مساحة المكتب'}</h1>
              <p>
                {currentEmail || 'شريك المكتب'} • دور المستخدم: <b>{userRole === 'owner' ? 'مالك (Owner)' : userRole === 'accountant' ? 'محاسب (Accountant)' : 'قارئ (Viewer)'}</b>
              </p>
            </div>
          </div>

          <div className="dashboard-actions" style={{ flexWrap: 'wrap' }}>
            <a className="btn" href="/check">+ فحص فاتورة جديدة</a>
            {canWrite && (
              <button className="btn2" type="button" onClick={() => setModalOpen(true)}>+ إضافة عميل</button>
            )}
            <a className="btn2" href="/client-upload" style={{ textDecoration: 'none' }}>+ رابط رفع العملاء</a>
          </div>
        </section>

        <section className="stats dashboard-stats" aria-label="الإحصائيات">
          <div className="stat"><b id="sClients">{stats.clients}</b><span>عملاء نشطون</span></div>
          <div className="stat"><b id="sInvoices">{stats.invoices}</b><span>فواتير مفحوصة</span></div>
          <div className="stat"><b id="sRate">{stats.acceptanceRate}%</b><span>سلامة الحساب • آخر 30 يوما</span></div>
          <div className="stat"><b id="sNeed">{stats.clientsNeedingAttention}</b><span>عميل يحتاج تدخلك</span></div>
        </section>

        {stats.invoices === 0 && (
          <section className="card dashboard-card" aria-label="ابدأ مع مساحة المكتب">
            {stats.clients === 0 ? (
              <>
                <h2>مساحة {organizationName || 'مكتبك'} جاهزة</h2>
                <p>لم تُضف أي عميل بعد. أضف أول عميل لتبدأ متابعة فواتيره، ثم افحص أول فاتورة له.</p>
                <div className="dashboard-actions">
                  {canWrite ? (
                    <button className="btn" type="button" onClick={() => setModalOpen(true)}>إضافة أول عميل</button>
                  ) : (
                    <span className="table-note">دورك الحالي قارئ. اطلب من مالك المكتب إضافة أول عميل.</span>
                  )}
                </div>
              </>
            ) : (
              <>
                <h2>تمت إضافة أول عميل — افحص أول فاتورة</h2>
                <p>بيانات العميل محفوظة. ابدأ بفحص فاتورة واحدة، وستظهر نتيجتها الحسابية وتفاصيلها في لوحة المكتب.</p>
                <div className="dashboard-actions">
                  {canWrite ? (
                    <a className="btn" href={`/check?client=${clients[0]?.id || ''}`}>فحص أول فاتورة</a>
                  ) : (
                    <span className="table-note">دورك الحالي قارئ. اطلب من المحاسب أو مالك المكتب بدء الفحص.</span>
                  )}
                  <a className="btn2" href="/check">فتح شاشة الفحص</a>
                </div>
              </>
            )}
          </section>
        )}

        {/* Analytics & Chart Section */}
        <section className="card dashboard-card">
          <h2>تحليل نتائج الفحص الحسابي</h2>
          <p>توزيع نتائج الفحص الحسابي الأولي للفواتير المحفوظة. هذه النتائج لا تمثل اعتمادًا حكوميًا أو تحققًا من XML.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', marginTop: '16px', alignItems: 'center' }}>
            <div style={{ padding: '16px', borderRadius: '8px', border: '1px solid var(--color-border)', background: 'var(--color-page)' }}>
              <div style={{ fontSize: '13px', color: 'var(--color-muted)', marginBottom: '8px' }}>نسبة سلامة الحساب</div>
              <div style={{ fontSize: '28px', fontWeight: '800', color: 'var(--color-primary)' }}>{passedPct}%</div>
              <div style={{ width: '100%', height: '8px', background: 'var(--color-border)', borderRadius: '4px', overflow: 'hidden', marginTop: '10px' }}>
                <div style={{ width: `${passedPct}%`, height: '100%', background: 'var(--color-accent)' }} />
              </div>
            </div>
            <div style={{ padding: '16px', borderRadius: '8px', border: '1px solid var(--color-border)', background: 'var(--color-page)' }}>
              <div style={{ fontSize: '13px', color: 'var(--color-muted)', marginBottom: '8px' }}>سليمة حسابيًا مقابل تحتاج مراجعة</div>
              <div style={{ display: 'flex', gap: '12px', fontSize: '14px', fontWeight: '700' }}>
                <span style={{ color: 'var(--color-success)' }}>سليمة: {passedCount}</span>
                <span style={{ color: 'var(--color-text)' }}>تحتاج مراجعة: {rejectedCount}</span>
              </div>
              <div style={{ display: 'flex', height: '10px', borderRadius: '5px', overflow: 'hidden', marginTop: '12px', gap: '2px' }}>
                <div style={{ flex: passedCount || 1, background: 'var(--color-success)' }} title="سليمة حسابيًا" />
                <div style={{ flex: rejectedCount || 1, background: 'var(--color-warning)' }} title="تحتاج مراجعة" />
              </div>
            </div>
          </div>
        </section>

        <section className="card dashboard-card">
          <h2>العملاء</h2>
          <div className="table-scroll">
            <table>
              <thead><tr><th>العميل</th><th>الفواتير</th><th>سلامة الحساب</th><th>آخر فحص</th><th>الحالة</th></tr></thead>
              <tbody>
                {clientRows.length === 0 ? (
                  <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--color-muted)' }}>لا توجد منشآت مسجلة بعد. {canWrite ? 'انقر على "+ إضافة عميل" للبدء.' : ''}</td></tr>
                ) : (
                  clientRows.map((client: { id: string; name: string; city: string; invoiceCount: number; acceptanceRate: string; last: string; status: string }) => (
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
                          {client.status === 'سليم' ? 'حسابيًا سليم' : client.status === 'يحتاج مراجعة' ? 'يحتاج مراجعة' : 'لم يبدأ'}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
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
              <option value="ok">سليمة حسابيًا</option>
              <option value="no">تحتاج مراجعة</option>
            </select>
          </div>
          {recheckNotice && (
            <div className="result-panel" role="status" style={{ background: 'var(--color-info-surface)', border: '1px solid var(--color-info)', marginBottom: '12px' }}>
              <p style={{ margin: 0 }}>{recheckNotice}</p>
            </div>
          )}
          <div className="table-scroll">
            <table>
              <thead><tr><th>الفاتورة</th><th>العميل</th><th>النتيجة</th><th>الإجراء المقترح</th><th>إجراء</th></tr></thead>
              <tbody>
                {visibleInvoices.length === 0 ? (
                  <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--color-muted)' }}>لا توجد فواتير مفحوصة بعد.</td></tr>
                ) : (
                  visibleInvoices.map((invoice: { id: string; number: string; client: string; ok: boolean; status: string; action: string }) => {
                    const client = clients.find((item: { id: string }) => item.id === invoice.client);
                    const detailRoute = `/invoice?id=${invoice.id}`;
                    const view = getComplianceView(invoice.status);
                    return (
                      <tr key={invoice.id}>
                        <td><a href={detailRoute}>{invoice.number}</a></td>
                        <td>{client?.name ?? ''}</td>
                        <td>
                          <span className={`badge ${view.tone === 'ok' ? 'ok' : view.tone === 'pending' ? 'pending' : 'warn'}`}>
                            {view.label}
                          </span>
                        </td>
                        <td>{invoice.action}</td>
                        <td className="invoice-actions">
                          <a className="mini" href={detailRoute}>عرض التفاصيل</a>
                          {canWrite && (
                            <button
                              className="mini"
                              type="button"
                              onClick={() => recheck(invoice.id)}
                              disabled={recheckingId === invoice.id}
                            >
                              {recheckingId === invoice.id ? 'جاري إعادة الحساب...' : 'إعادة الفحص'}
                            </button>
                          )}
                          <a className="mini" href={`/report?id=${invoice.id}`}>PDF</a>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <p className="table-note">
            النتائج المعروضة فحص حسابي أولي وفق البيانات المدخلة، وليست اعتمادًا حكوميًا أو تحققًا من XML.
            زر PDF يفتح تقرير الفاتورة المحفوظة، وليس رفع ملف PDF.
          </p>
        </section>

        <footer className="dashboard-footer">
          FatoraCheck - لوحة تشغيل مكاتب المحاسبة<br />
          أداة خاصة لفحص الفواتير وليست خدمة رسمية من هيئة الزكاة والضريبة والجمارك • 2026
        </footer>
      </main>

      {modalOpen && canWrite && (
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
