import { DEFAULT_CHECK_POLICY } from './check-policy.mjs';

/**
 * The exact scope statement required wherever a result is shown.
 * Calculations stay in initial-check.mjs; wording stays here.
 */
export const INITIAL_CHECK_SCOPE =
  'فحص حسابي أولي وفق البيانات المدخلة، وليس اعتمادًا حكوميًا أو تحققًا من XML.';

export function formatMoney(value, currency = DEFAULT_CHECK_POLICY.currency) {
  const number = Number(value);
  return `${Number.isFinite(number) ? number.toFixed(2) : '0.00'} ${currency}`;
}

/**
 * @param {{ status: string, expectedTotal: number }} result
 */
export function buildActionRequired(result, policy = DEFAULT_CHECK_POLICY) {
  if (result.status === 'rejected-vat') {
    return `راجع نسبة الضريبة: إعداد الفحص الحالي هو ${policy.vatRate}%، والإجمالي المتوقع ${formatMoney(result.expectedTotal, policy.currency)}.`;
  }
  if (result.status === 'rejected-total') {
    return `صحح الإجمالي إلى ${formatMoney(result.expectedTotal, policy.currency)} ثم أعد الفحص.`;
  }
  if (result.status === 'rejected-xml' || result.status === 'rejected-rules') {
    return 'تحتاج الفاتورة إلى مراجعة بشرية؛ هذه النتيجة لا تمثل اعتمادًا حكوميًا.';
  }
  return null;
}

const COMPLIANCE_VIEWS = {
  unchecked: {
    tone: 'pending',
    label: 'لم تُفحص بعد',
    note: 'لا توجد نتيجة حسابية محفوظة لهذه الفاتورة.',
  },
  passed: {
    tone: 'ok',
    label: 'سليمة حسابيًا',
    note: 'النتيجة حسابية أولية وفق القيم المدخلة، وليست تحققًا من XML أو اعتمادًا حكوميًا.',
  },
  'rejected-vat': {
    tone: 'warn',
    label: 'تحتاج مراجعة: نسبة الضريبة',
    note: 'نسبة الضريبة المدخلة لا تطابق إعداد الفحص الحالي.',
  },
  'rejected-total': {
    tone: 'warn',
    label: 'تحتاج مراجعة: الإجمالي',
    note: 'الإجمالي المدخل لا يطابق الحساب المتوقع.',
  },
  'rejected-xml': {
    tone: 'warn',
    label: 'تحتاج مراجعة: XML',
    note: 'XML غير مفعّل في هذه المرحلة؛ لا يمكن اعتبار هذه النتيجة تحققًا من الملف.',
  },
  'rejected-rules': {
    tone: 'warn',
    label: 'تحتاج مراجعة: قواعد',
    note: 'هذه النتيجة تحتاج مراجعة بشرية ولا تمثل اعتمادًا حكوميًا.',
  },
};

export function getComplianceView(status) {
  return COMPLIANCE_VIEWS[status] || {
    tone: 'warn',
    label: 'حالة غير معروفة',
    note: 'راجع الفاتورة يدويًا.',
  };
}

export function hasWriteRole(role) {
  return role === 'owner' || role === 'accountant';
}

export function getRoleLabel(role) {
  if (role === 'owner') return 'مالك (Owner)';
  if (role === 'accountant') return 'محاسب (Accountant)';
  if (role === 'viewer') return 'قارئ (Viewer)';
  return 'غير معروف';
}
