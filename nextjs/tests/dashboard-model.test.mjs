import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dashboardData,
  getClientRows,
  getDashboardStats,
  filterInvoices,
} from '../lib/dashboard-model.mjs';

test('dashboard totals and attention count match the existing sample records', () => {
  assert.deepEqual(getDashboardStats(dashboardData.clients, dashboardData.invoices), {
    clients: 3,
    invoices: 8,
    acceptanceRate: 50,
    clientsNeedingAttention: 1,
  });
});

test('client invoice counts reconcile exactly to the global invoice count', () => {
  const stats = getDashboardStats(dashboardData.clients, dashboardData.invoices);
  const rows = getClientRows(dashboardData.clients, dashboardData.invoices);
  assert.equal(rows.reduce((sum, row) => sum + row.invoiceCount, 0), stats.invoices);
  assert.equal(stats.invoices, 8);
});

test('client rows preserve source statuses, counts, and acceptance rates', () => {
  assert.deepEqual(getClientRows(dashboardData.clients, dashboardData.invoices), [
    { id: 'nour', name: 'شركة النور للتجارة', city: 'الرياض', invoiceCount: 5, acceptanceRate: '20%', last: 'اليوم', status: 'يحتاج مراجعة' },
    { id: 'hadaf', name: 'مؤسسة الهدف', city: 'مكة', invoiceCount: 0, acceptanceRate: '—', last: '—', status: 'لم يبدأ' },
    { id: 'rawafid', name: 'متجر روافد', city: 'جدة', invoiceCount: 3, acceptanceRate: '100%', last: 'أمس', status: 'سليم' },
  ]);
});

test('client search narrows the clients table by the existing name text', () => {
  assert.deepEqual(
    getClientRows(dashboardData.clients, dashboardData.invoices, 'النور').map((row) => row.id),
    ['nour'],
  );
});

test('invoice filters preserve the source client and status choices', () => {
  assert.deepEqual(
    filterInvoices(dashboardData.invoices, { clientId: 'nour', status: 'no' }).map((invoice) => invoice.id),
    ['INV-002', 'INV-003', 'INV-004', 'INV-005'],
  );
  assert.deepEqual(
    filterInvoices(dashboardData.invoices, { clientId: 'rawafid', status: 'ok' }).map((invoice) => invoice.id),
    ['INV-101', 'INV-102', 'INV-103'],
  );
});
