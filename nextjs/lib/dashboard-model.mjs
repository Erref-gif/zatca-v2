const defaultClients = [
  { id: 'nour', name: 'شركة النور للتجارة', city: 'الرياض', last: 'اليوم' },
  { id: 'hadaf', name: 'مؤسسة الهدف', city: 'مكة', last: '—' },
  { id: 'rawafid', name: 'متجر روافد', city: 'جدة', last: 'أمس' },
];

const defaultInvoices = [
  { id: 'INV-001', client: 'nour', total: '115.00 ريال', ok: true, action: 'لا يوجد إجراء', page: 'invoice.html' },
  { id: 'INV-002', client: 'nour', total: '110.00 ريال', ok: false, action: 'صحح الإجمالي إلى 115.00 ريال', page: 'invoice-002.html' },
  { id: 'INV-003', client: 'nour', total: '115.00 ريال', ok: false, action: 'أضف رقما ضريبيا يبدأ وينتهي بـ 3', page: 'invoice-003.html' },
  { id: 'INV-004', client: 'nour', total: '230.00 ريال', ok: false, action: 'صحح الإجمالي إلى 230.00 ريال بعد مراجعة الضريبة', page: 'invoice.html' },
  { id: 'INV-005', client: 'nour', total: '115.00 ريال', ok: false, action: 'صحح الرقم الضريبي ليبدأ بـ 3', page: 'invoice.html' },
  { id: 'INV-101', client: 'rawafid', total: '115.00 ريال', ok: true, action: 'لا يوجد إجراء', page: 'invoice.html' },
  { id: 'INV-102', client: 'rawafid', total: '230.00 ريال', ok: true, action: 'لا يوجد إجراء', page: 'invoice.html' },
  { id: 'INV-103', client: 'rawafid', total: '57.50 ريال', ok: true, action: 'لا يوجد إجراء', page: 'invoice.html' },
];

export const dashboardData = {
  clients: defaultClients,
  invoices: defaultInvoices,
};

export function getCleanEmailKey(email) {
  if (!email || typeof email !== 'string') return '';
  return email.trim().toLowerCase();
}

export function getRegisteredPartners() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem('fatoracheck_registered_partners');
    if (!raw) {
      return [];
    }
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export function registerPartner({ name, email, password }) {
  const cleanEmail = getCleanEmailKey(email);
  const cleanName = (name || '').trim();
  const cleanPass = (password || '').trim();

  const partners = getRegisteredPartners();
  const existing = partners.find((p) => getCleanEmailKey(p.email) === cleanEmail);
  if (existing) {
    return { success: false, error: 'هذا الحساب موجود أصلا، سجل دخول' };
  }

  if (cleanPass.length < 8) {
    return { success: false, error: 'كلمة السر يجب أن تكون 8 أحرف على الأقل' };
  }

  const newPartner = { name: cleanName, email: cleanEmail, password: cleanPass };
  partners.push(newPartner);
  if (typeof window !== 'undefined') {
    localStorage.setItem('fatoracheck_registered_partners', JSON.stringify(partners));
  }
  return { success: true };
}

export function verifyPartnerLogin(email, password) {
  const cleanEmail = getCleanEmailKey(email);
  const cleanPass = (password || '').trim();
  const partners = getRegisteredPartners();
  const found = partners.find((p) => getCleanEmailKey(p.email) === cleanEmail && p.password === cleanPass);
  if (found) {
    const session = { email: cleanEmail, name: found.name, loginTime: new Date().toISOString() };
    sessionStorage.setItem('fatoracheck_current_partner', JSON.stringify(session));
    return { success: true, partner: session };
  }
  return { success: false, error: 'البريد الإلكتروني أو كلمة السر غير صحيحة' };
}

export function getCurrentPartnerEmailSync() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem('fatoracheck_current_partner');
    if (!raw) return null;
    const data = JSON.parse(raw);
    return getCleanEmailKey(data.email) || null;
  } catch {
    return null;
  }
}

export function isAuthenticated() {
  return getCurrentPartnerEmailSync() !== null;
}

export function logoutPartner() {
  if (typeof window === 'undefined') return;
  sessionStorage.removeItem('fatoracheck_current_partner');
}

export function switchPartnerAccount(email) {
  if (typeof window === 'undefined') return;
  const cleanEmail = getCleanEmailKey(email);
  const partners = getRegisteredPartners();
  const found = partners.find((p) => getCleanEmailKey(p.email) === cleanEmail);
  if (found) {
    const session = { email: cleanEmail, name: found.name, loginTime: new Date().toISOString() };
    sessionStorage.setItem('fatoracheck_current_partner', JSON.stringify(session));
  }
}

export function seedSampleData(emailOverride) {
  if (typeof window === 'undefined') return;
  const currentEmail = emailOverride || getCurrentPartnerEmailSync();
  if (!currentEmail) return;
  const emailKey = getCleanEmailKey(currentEmail);

  try {
    const isCleared = localStorage.getItem(`fatoracheck_cleared_${emailKey}`) === 'true';
    if (isCleared) {
      return;
    }
    localStorage.setItem(`fatoracheck_clients_${emailKey}`, JSON.stringify(defaultClients));
    localStorage.setItem(`fatoracheck_invoices_${emailKey}`, JSON.stringify(defaultInvoices));
  } catch {
    // ignore
  }
}

export function clearSampleData(emailOverride) {
  if (typeof window === 'undefined') return;
  const currentEmail = emailOverride || getCurrentPartnerEmailSync();
  if (!currentEmail) return;
  const emailKey = getCleanEmailKey(currentEmail);

  try {
    localStorage.removeItem(`fatoracheck_clients_${emailKey}`);
    localStorage.removeItem(`fatoracheck_invoices_${emailKey}`);
    localStorage.setItem(`fatoracheck_cleared_${emailKey}`, 'true');
  } catch {
    // ignore
  }
}

export function getStoredClientsForEmail(email) {
  const cleanEmail = getCleanEmailKey(email);
  if (!cleanEmail) return [];
  if (typeof window === 'undefined') return [];

  try {
    const isCleared = localStorage.getItem(`fatoracheck_cleared_${cleanEmail}`) === 'true';
    if (isCleared) {
      return [];
    }

    const raw = localStorage.getItem(`fatoracheck_clients_${cleanEmail}`);
    if (raw === null) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getStoredInvoicesForEmail(email) {
  const cleanEmail = getCleanEmailKey(email);
  if (!cleanEmail) return [];
  if (typeof window === 'undefined') return [];

  try {
    const isCleared = localStorage.getItem(`fatoracheck_cleared_${cleanEmail}`) === 'true';
    if (isCleared) {
      return [];
    }

    const raw = localStorage.getItem(`fatoracheck_invoices_${cleanEmail}`);
    if (raw === null) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getStoredClients() {
  return getStoredClientsForEmail(getCurrentPartnerEmailSync());
}

export function getStoredInvoices() {
  return getStoredInvoicesForEmail(getCurrentPartnerEmailSync());
}

export function addStoredInvoice(newInvoice) {
  if (typeof window === 'undefined') return;
  const currentEmail = getCurrentPartnerEmailSync();
  if (!currentEmail) return;
  const emailKey = getCleanEmailKey(currentEmail);
  const invoices = getStoredInvoices();
  invoices.unshift(newInvoice);
  localStorage.setItem(`fatoracheck_invoices_${emailKey}`, JSON.stringify(invoices));
  localStorage.setItem(`fatoracheck_cleared_${emailKey}`, 'false');
}

export function updateStoredInvoices(invoices) {
  if (typeof window === 'undefined') return;
  const currentEmail = getCurrentPartnerEmailSync();
  if (!currentEmail) return;
  const emailKey = getCleanEmailKey(currentEmail);
  localStorage.setItem(`fatoracheck_invoices_${emailKey}`, JSON.stringify(invoices));
  localStorage.setItem(`fatoracheck_cleared_${emailKey}`, 'false');
}

export function addStoredClient(newClient) {
  if (typeof window === 'undefined') return;
  const currentEmail = getCurrentPartnerEmailSync();
  if (!currentEmail) return;
  const emailKey = getCleanEmailKey(currentEmail);
  const clients = getStoredClients();
  clients.push(newClient);
  localStorage.setItem(`fatoracheck_clients_${emailKey}`, JSON.stringify(clients));
  localStorage.setItem(`fatoracheck_cleared_${emailKey}`, 'false');
}

export function getDashboardStats(clientList, invoiceList) {
  const clients = Array.isArray(clientList) ? clientList : [];
  const invoices = Array.isArray(invoiceList) ? invoiceList : [];
  const accepted = invoices.filter((invoice) => invoice && invoice.ok).length;
  const acceptanceRate = invoices.length
    ? Math.round((accepted / invoices.length) * 100)
    : 0;
  const clientsNeedingAttention = clients.filter((client) => {
    if (!client) return false;
    const clientInvoices = invoices.filter((invoice) => invoice && invoice.client === client.id);
    return clientInvoices.length > 0 && clientInvoices.some((invoice) => !invoice.ok);
  }).length;

  return {
    clients: clients.length,
    invoices: invoices.length,
    acceptanceRate,
    clientsNeedingAttention,
  };
}

export function getClientRows(clientList, invoiceList, query = '') {
  const clients = Array.isArray(clientList) ? clientList : [];
  const invoices = Array.isArray(invoiceList) ? invoiceList : [];
  return clients
    .filter((client) => client && (!query || client.name.includes(query)))
    .map((client) => {
      const clientInvoices = invoices.filter((invoice) => invoice && invoice.client === client.id);
      const accepted = clientInvoices.filter((invoice) => invoice.ok).length;
      const acceptanceRate = clientInvoices.length
        ? `${Math.round((accepted / clientInvoices.length) * 100)}%`
        : '—';
      const status = clientInvoices.length === 0
        ? 'لم يبدأ'
        : clientInvoices.some((invoice) => !invoice.ok)
          ? 'يحتاج مراجعة'
          : 'سليم';

      return {
        id: client.id,
        name: client.name,
        city: client.city,
        invoiceCount: clientInvoices.length,
        acceptanceRate,
        last: client.last,
        status,
      };
    });
}

export function filterInvoices(invoiceList, { clientId = 'all', status = 'all' } = {}) {
  const invoices = Array.isArray(invoiceList) ? invoiceList : [];
  return invoices.filter((invoice) =>
    invoice
    && (clientId === 'all' || invoice.client === clientId)
    && (status === 'all' || (status === 'ok') === invoice.ok));
}
