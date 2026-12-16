import { XMLParser, XMLValidator } from 'fast-xml-parser';
import {
  CHECK_CODES,
  ENGINE_NAME,
  ENGINE_VERSION,
  MAX_XML_BYTES,
  RULE_SET_VERSION,
  SA_POLICY,
  UBL_NAMESPACES,
} from './constants.mjs';
import {
  decimalToMinor,
  formatMinor,
  multiplyToMinor,
  percentToBasisPoints,
  taxFromBasisPoints,
  withinMinorTolerance,
} from './money.mjs';

/**
 * P1-A standalone UBL 2.1 Invoice parser and arithmetic checker.
 *
 * This module has no database, storage, React, or network dependency. It never
 * uploads or persists anything. The UI layer is responsible for mapping the
 * structured result to Arabic labels and persistence.
 */

const DISCLAIMER = 'فحص أولي وفق القواعد المطبقة.';
const ZERO = 0n;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: false,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: false,
  htmlEntities: false,
  ignoreDeclaration: true,
  ignorePiTags: true,
  allowBooleanAttributes: false,
});

const FORBIDDEN_DECLARATION = /<!\s*(DOCTYPE|ENTITY|ELEMENT|ATTLIST|NOTATION)\b/i;
const FORBIDDEN_EXTERNAL = /<\?\s*xml-stylesheet\b/i;
const FORBIDDEN_XINCLUDE = /<\s*(?:\w+:)?include\b/i;

class AmbiguousDocumentError extends Error {
  constructor({ code, field, values, message }) {
    super(message);
    this.name = 'AmbiguousDocumentError';
    this.code = code;
    this.field = field;
    this.values = values;
  }
}

function resultBase(status, metadata, checks, extracted, warnings, errors, unsupportedReasons, summary) {
  return {
    status,
    metadata,
    checks,
    extracted: extracted || null,
    warnings,
    errors,
    unsupportedReasons,
    summary: summary || {
      lineCount: 0,
      taxCategoryIds: [],
      computed: null,
      declared: null,
      disclaimer: DISCLAIMER,
    },
  };
}

function pass(checks, code, message, extra = {}) {
  checks.push({ code, status: 'passed', message, ...extra });
}

function fail(checks, code, message, extra = {}) {
  checks.push({ code, status: 'failed', message, ...extra });
}

function warn(checks, warnings, code, message, extra = {}) {
  checks.push({ code, status: 'warning', message, ...extra });
  warnings.push({ code, message, ...extra });
}

function splitName(name) {
  const separator = name.indexOf(':');
  if (separator === -1) return { prefix: '', local: name };
  return { prefix: name.slice(0, separator), local: name.slice(separator + 1) };
}

function namespaceMap(element, parent = new Map()) {
  const map = new Map(parent);
  if (!element || typeof element !== 'object' || Array.isArray(element)) return map;

  for (const [key, value] of Object.entries(element)) {
    if (key === '@_xmlns') map.set('', String(value));
    else if (key.startsWith('@_xmlns:')) map.set(key.slice(8), String(value));
  }
  return map;
}

function elementEntries(node) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return [];
  return Object.entries(node).filter(
    ([key]) => !key.startsWith('@_') && !key.startsWith('#') && !key.startsWith('?'),
  );
}

function childContexts(context, namespaceUri, localName) {
  const matches = [];

  for (const [key, rawValue] of elementEntries(context.node)) {
    const { prefix, local } = splitName(key);
    if (local !== localName) continue;

    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    for (const value of values) {
      const map = namespaceMap(value, context.nsMap);
      const namespace = prefix ? map.get(prefix) : map.get('');
      if (namespace === namespaceUri) matches.push({ node: value, nsMap: map });
    }
  }

  return matches;
}

function firstChild(context, namespaceUri, localName) {
  return childContexts(context, namespaceUri, localName)[0] || null;
}

function allChildren(context, namespaceUri, localName) {
  return childContexts(context, namespaceUri, localName);
}

function textOf(node) {
  if (typeof node === 'string') return node.trim();
  if (typeof node === 'number') return String(node);
  if (node && typeof node === 'object') {
    if (typeof node['#text'] === 'string') return node['#text'].trim();
    if (typeof node['#text'] === 'number') return String(node['#text']);
  }
  return null;
}

function textAt(context, namespaceUri, localName) {
  const child = firstChild(context, namespaceUri, localName);
  return child ? textOf(child.node) : null;
}

function readScalar(context, namespaceUri, localName, meta, checks, warnings) {
  const matches = childContexts(context, namespaceUri, localName);
  if (matches.length === 0) return null;

  const values = matches.map((entry) => textOf(entry.node) ?? '');
  if (matches.length === 1) return values[0];

  const normalize = meta.normalize || ((value) => value.trim());
  const distinct = new Set(values.map((value) => normalize(value)));
  if (distinct.size === 1) {
    warn(
      checks,
      warnings,
      CHECK_CODES.scalarDuplicate,
      `${meta.label} تكرر ${values.length} مرات بنفس القيمة؛ تم اعتماده مرة واحدة.`,
      { field: meta.label, values },
    );
    return values[0];
  }

  throw new AmbiguousDocumentError({
    code: CHECK_CODES.scalarConflict,
    field: meta.label,
    values,
    message: `${meta.label} ظهر بقيم متعارضة (${values.join(' | ')}); لا يمكن اعتماد قيمة واحدة.`,
  });
}

function readSingleContext(context, namespaceUri, localName, meta) {
  const matches = childContexts(context, namespaceUri, localName);
  if (matches.length === 0) return null;
  if (matches.length > 1) {
    throw new AmbiguousDocumentError({
      code: CHECK_CODES.scalarConflict,
      field: meta.label,
      values: null,
      message: `${meta.label} ظهر ${matches.length} مرات; الحقل يجب أن يكون مفردًا.`,
    });
  }
  return matches[0];
}

function parseXsdBoolean(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  return null;
}

function normalizeCategory(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase();
  return normalized || null;
}

function isValidIsoDate(value) {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}

function isPdfOrZip(name, mimeType) {
  const filename = typeof name === 'string' ? name.toLowerCase() : '';
  const mime = typeof mimeType === 'string' ? mimeType.toLowerCase() : '';
  return filename.endsWith('.pdf')
    || filename.endsWith('.zip')
    || mime === 'application/pdf'
    || mime === 'application/zip'
    || mime === 'application/x-zip-compressed';
}

function hasPdfOrZipMagic(bytes) {
  if (!bytes || bytes.length < 4) return false;
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return true;
  return bytes[0] === 0x50 && bytes[1] === 0x4b
    && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
    && (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08);
}

function readInput(input) {
  let content = input;
  let filename = null;
  let mimeType = null;

  if (
    input
    && typeof input === 'object'
    && !(input instanceof ArrayBuffer)
    && !ArrayBuffer.isView(input)
    && Object.prototype.hasOwnProperty.call(input, 'content')
  ) {
    content = input.content;
    filename = input.filename || input.name || null;
    mimeType = input.mimeType || input.type || null;
  }

  if (content === null || content === undefined) return { error: 'missing' };
  if (typeof content === 'string') {
    if (typeof content.isWellFormed === 'function' && !content.isWellFormed()) return { error: 'encoding' };
    const bytes = new TextEncoder().encode(content);
    return { text: content.replace(/^\uFEFF/, ''), bytes, filename, mimeType };
  }

  let view;
  if (content instanceof ArrayBuffer) view = new Uint8Array(content);
  else if (ArrayBuffer.isView(content)) {
    view = new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
  } else {
    return { error: 'unsupported' };
  }

  if (isPdfOrZip(filename, mimeType) || hasPdfOrZipMagic(view)) {
    return { error: 'file-type', filename, mimeType };
  }

  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(view);
  } catch {
    return { error: 'encoding', filename, mimeType };
  }

  return { text: text.replace(/^\uFEFF/, ''), bytes: view, filename, mimeType };
}

function extractParty(partyContext, read, single, role, reportDuplicate) {
  if (!partyContext) return { name: null, vatNumber: null };

  // Accept either AccountingSupplierParty/AccountingCustomerParty or Party.
  const party = single(partyContext, UBL_NAMESPACES.cac, 'Party', {
    label: `بيانات الطرف ${role} (Party)`,
  }) || partyContext;

  const partyName = single(party, UBL_NAMESPACES.cac, 'PartyName', {
    label: `اسم الطرف ${role} (PartyName)`,
  });
  const legalEntity = single(party, UBL_NAMESPACES.cac, 'PartyLegalEntity', {
    label: `الكيان النظامي لـ${role} (PartyLegalEntity)`,
  });
  const name = (partyName && read(partyName, UBL_NAMESPACES.cbc, 'Name', {
    label: `اسم ${role}`,
  }))
    || (legalEntity && read(legalEntity, UBL_NAMESPACES.cbc, 'RegistrationName', {
      label: `الاسم النظامي لـ${role}`,
    }))
    || null;

  const vatCandidates = [];
  for (const taxScheme of allChildren(party, UBL_NAMESPACES.cac, 'PartyTaxScheme')) {
    const scheme = single(taxScheme, UBL_NAMESPACES.cac, 'TaxScheme', {
      label: `نظام الضريبة لـ${role}`,
    });
    const schemeId = scheme ? read(scheme, UBL_NAMESPACES.cbc, 'ID', {
      label: `معرّف نظام الضريبة لـ${role}`,
      normalize: (value) => value.trim().toUpperCase(),
    }) : null;
    const companyId = read(taxScheme, UBL_NAMESPACES.cbc, 'CompanyID', {
      label: `الرقم الضريبي لـ${role}`,
    });
    if (companyId && (!schemeId || schemeId.trim().toUpperCase() === 'VAT')) {
      vatCandidates.push(companyId);
    }
  }

  const distinctVat = new Set(vatCandidates.map((value) => value.trim()));
  if (distinctVat.size > 1) {
    throw new AmbiguousDocumentError({
      code: CHECK_CODES.scalarConflict,
      field: `الرقم الضريبي لـ${role}`,
      values: vatCandidates,
      message: `الرقم الضريبي لـ${role} ظهر بقيم متعارضة (${vatCandidates.join(' | ')}); لا يمكن اعتماد قيمة واحدة.`,
    });
  }
  if (vatCandidates.length > 1) {
    reportDuplicate(`الرقم الضريبي لـ${role}`, vatCandidates);
  }

  return { name, vatNumber: vatCandidates[0] || null };
}

function extractTaxCategory(taxCategoryContext, read) {
  if (!taxCategoryContext) return { id: null, percent: null, exemptionReasonCode: null };
  return {
    id: read(taxCategoryContext, UBL_NAMESPACES.cbc, 'ID', {
      label: 'فئة الضريبة (ID)',
      normalize: (value) => value.trim().toUpperCase(),
    }),
    percent: read(taxCategoryContext, UBL_NAMESPACES.cbc, 'Percent', {
      label: 'نسبة الضريبة (Percent)',
    }),
    exemptionReasonCode: read(taxCategoryContext, UBL_NAMESPACES.cbc, 'TaxExemptionReasonCode', {
      label: 'سبب الإعفاء الضريبي',
    }),
  };
}

function extractAllowanceCharge(context, read, single) {
  const indicator = read(context, UBL_NAMESPACES.cbc, 'ChargeIndicator', {
    label: 'ChargeIndicator',
    normalize: (value) => value.trim().toLowerCase(),
  });
  const amountText = read(context, UBL_NAMESPACES.cbc, 'Amount', {
    label: 'Amount في الخصم/الرسم',
  });
  const reason = textAt(context, UBL_NAMESPACES.cbc, 'AllowanceChargeReason');
  const taxCategoryContext = single(context, UBL_NAMESPACES.cac, 'TaxCategory', {
    label: 'فئة ضريبة الخصم/الرسم',
  });

  return {
    chargeIndicator: indicator,
    isCharge: parseXsdBoolean(indicator),
    amount: amountText,
    amountMinor: amountText === null ? null : decimalToMinor(amountText),
    reason,
    taxCategory: extractTaxCategory(taxCategoryContext, read),
  };
}

function extractLine(lineContext, read, single) {
  const item = single(lineContext, UBL_NAMESPACES.cac, 'Item', { label: 'بند السلعة (Item)' });
  const classifiedTaxCategory = item
    ? single(item, UBL_NAMESPACES.cac, 'ClassifiedTaxCategory', {
      label: 'الفئة الضريبية للبند (ClassifiedTaxCategory)',
    })
    : null;
  const price = single(lineContext, UBL_NAMESPACES.cac, 'Price', { label: 'سعر البند (Price)' });
  const quantityText = read(lineContext, UBL_NAMESPACES.cbc, 'InvoicedQuantity', {
    label: 'كمية البند (InvoicedQuantity)',
  });
  const quantityNode = firstChild(lineContext, UBL_NAMESPACES.cbc, 'InvoicedQuantity');
  const quantityUnit = quantityNode && quantityNode.node && typeof quantityNode.node === 'object'
    ? quantityNode.node['@_unitCode'] || null
    : null;
  const lineTaxTotal = single(lineContext, UBL_NAMESPACES.cac, 'TaxTotal', {
    label: 'TaxTotal للبند',
  });
  const lineTaxAmountText = lineTaxTotal
    ? read(lineTaxTotal, UBL_NAMESPACES.cbc, 'TaxAmount', { label: 'TaxAmount للبند' })
    : null;

  const allowanceCharges = allChildren(lineContext, UBL_NAMESPACES.cac, 'AllowanceCharge')
    .map((chargeContext) => extractAllowanceCharge(chargeContext, read, single));

  return {
    id: read(lineContext, UBL_NAMESPACES.cbc, 'ID', { label: 'معرّف البند (ID)' }),
    quantity: quantityText,
    quantityUnit,
    unitPrice: price ? read(price, UBL_NAMESPACES.cbc, 'PriceAmount', {
      label: 'سعر الوحدة (PriceAmount)',
    }) : null,
    lineExtensionAmount: read(lineContext, UBL_NAMESPACES.cbc, 'LineExtensionAmount', {
      label: 'LineExtensionAmount للبند',
    }),
    taxAmount: lineTaxAmountText,
    taxAmountMinor: lineTaxAmountText === null ? null : decimalToMinor(lineTaxAmountText),
    taxCategory: extractTaxCategory(classifiedTaxCategory, read),
    allowanceCharges,
  };
}

function extractTaxSubtotal(taxSubtotalContext, read, single) {
  const categoryContext = single(taxSubtotalContext, UBL_NAMESPACES.cac, 'TaxCategory', {
    label: 'فئة TaxSubtotal',
  });
  const taxableText = read(taxSubtotalContext, UBL_NAMESPACES.cbc, 'TaxableAmount', {
    label: 'TaxableAmount في TaxSubtotal',
  });
  const taxText = read(taxSubtotalContext, UBL_NAMESPACES.cbc, 'TaxAmount', {
    label: 'TaxAmount في TaxSubtotal',
  });

  return {
    taxableAmount: taxableText,
    taxableMinor: taxableText === null ? null : decimalToMinor(taxableText),
    taxAmount: taxText,
    taxMinor: taxText === null ? null : decimalToMinor(taxText),
    taxCategory: extractTaxCategory(categoryContext, read),
  };
}

function extractLegalTotals(legalContext, read) {
  return {
    lineExtensionAmount: read(legalContext, UBL_NAMESPACES.cbc, 'LineExtensionAmount', {
      label: 'LineExtensionAmount في LegalMonetaryTotal',
    }),
    allowanceTotalAmount: read(legalContext, UBL_NAMESPACES.cbc, 'AllowanceTotalAmount', {
      label: 'AllowanceTotalAmount',
    }),
    chargeTotalAmount: read(legalContext, UBL_NAMESPACES.cbc, 'ChargeTotalAmount', {
      label: 'ChargeTotalAmount',
    }),
    taxExclusiveAmount: read(legalContext, UBL_NAMESPACES.cbc, 'TaxExclusiveAmount', {
      label: 'TaxExclusiveAmount',
    }),
    taxInclusiveAmount: read(legalContext, UBL_NAMESPACES.cbc, 'TaxInclusiveAmount', {
      label: 'TaxInclusiveAmount',
    }),
    prepaidAmount: read(legalContext, UBL_NAMESPACES.cbc, 'PrepaidAmount', {
      label: 'PrepaidAmount',
    }),
    payableAmount: read(legalContext, UBL_NAMESPACES.cbc, 'PayableAmount', {
      label: 'PayableAmount',
    }),
  };
}

function collectCurrencyIds(node, output = []) {
  if (Array.isArray(node)) {
    for (const item of node) collectCurrencyIds(item, output);
    return output;
  }
  if (!node || typeof node !== 'object') return output;

  for (const [key, value] of Object.entries(node)) {
    if (key === '@_currencyID') output.push(String(value));
    else collectCurrencyIds(value, output);
  }
  return output;
}

function moneyOrNull(value) {
  if (value === null || value === undefined) return null;
  return decimalToMinor(value);
}

function addToMap(map, key, value) {
  map.set(key, (map.get(key) || ZERO) + value);
}

function categoryRateBasisPoints(category, policy) {
  if (category === 'S') return percentToBasisPoints(policy.standardVatRatePercent);
  if (category === 'Z' || category === 'E') return ZERO;
  return null;
}

/**
 * @param {string | Uint8Array | ArrayBuffer | { content: string | Uint8Array | ArrayBuffer, filename?: string, mimeType?: string }} input
 * @param {{ policy?: Partial<typeof SA_POLICY> }} [options]
 */
export function checkUblInvoice(input, options = {}) {
  const policy = { ...SA_POLICY, ...(options.policy || {}) };
  const checks = [];
  const warnings = [];
  const errors = [];
  const unsupportedReasons = [];

  const metadata = {
    engine: ENGINE_NAME,
    engineVersion: ENGINE_VERSION,
    ruleSetVersion: RULE_SET_VERSION,
    checkedAt: new Date().toISOString(),
    countryCode: policy.countryCode,
    currency: policy.currency,
  };

  const invalid = (code, message, extra = {}) => {
    fail(checks, code, message, extra);
    errors.push({ code, message, ...extra });
    return resultBase('invalid_file', metadata, checks, null, warnings, errors, unsupportedReasons);
  };

  const unsupported = (code, message) => {
    fail(checks, code, message);
    unsupportedReasons.push({ code, message });
    return resultBase('unsupported', metadata, checks, null, warnings, errors, unsupportedReasons);
  };

  const read = (context, namespaceUri, localName, meta) =>
    readScalar(context, namespaceUri, localName, meta, checks, warnings);

  const single = (context, namespaceUri, localName, meta) =>
    readSingleContext(context, namespaceUri, localName, meta);

  const reportDuplicate = (label, values) => warn(
    checks,
    warnings,
    CHECK_CODES.scalarDuplicate,
    `${label} تكرر ${values.length} مرات بنفس القيمة؛ تم اعتماده مرة واحدة.`,
    { field: label, values },
  );

  try {
  const loaded = readInput(input);
  if (loaded.error === 'missing') return invalid(CHECK_CODES.filePresent, 'لم يتم تمرير ملف XML.');
  if (loaded.error === 'encoding') return invalid(CHECK_CODES.fileEncoding, 'الملف ليس UTF-8 صالحًا.');
  if (loaded.error === 'file-type') {
    return invalid(CHECK_CODES.filePresent, 'نوع الملف غير مدعوم: يُقبل XML فقط، وليس PDF أو ZIP.');
  }
  if (loaded.error === 'unsupported') {
    return invalid(CHECK_CODES.filePresent, 'نوع الإدخال غير مدعوم؛ مرّر نص XML أو بايتات UTF-8.');
  }

  pass(checks, CHECK_CODES.filePresent, 'تم استلام ملف XML.');
  if (loaded.bytes.length === 0) return invalid(CHECK_CODES.filePresent, 'الملف فارغ.');
  if (loaded.bytes.length > MAX_XML_BYTES) {
    return invalid(CHECK_CODES.fileSize, 'حجم الملف يتجاوز الحد الأقصى 5MB.', {
      size: loaded.bytes.length,
      maxSize: MAX_XML_BYTES,
    });
  }
  pass(checks, CHECK_CODES.fileSize, 'حجم الملف ضمن الحد الأقصى.', { size: loaded.bytes.length });
  pass(checks, CHECK_CODES.fileEncoding, 'تم فك ترميز UTF-8 بنجاح.');

  const text = loaded.text;
  if (!text.trim()) return invalid(CHECK_CODES.filePresent, 'الملف لا يحتوي على محتوى XML.');
  if (text.indexOf('\u0000') !== -1) return invalid(CHECK_CODES.fileEncoding, 'الملف يحتوي على محارف غير صالحة.');

  if (FORBIDDEN_DECLARATION.test(text) || FORBIDDEN_EXTERNAL.test(text) || FORBIDDEN_XINCLUDE.test(text)) {
    return invalid(
      CHECK_CODES.fileForbiddenMarkup,
      'الملف يحتوي على DOCTYPE أو ENTITY أو DTD أو مرجع خارجي، وقد تم رفضه قبل التحليل.',
    );
  }
  pass(checks, CHECK_CODES.fileForbiddenMarkup, 'لا توجد تعريفات DTD أو كيانات أو مراجع خارجية.');

  const validation = XMLValidator.validate(text, { allowBooleanAttributes: false });
  if (validation !== true) {
    const reason = validation && validation.err ? validation.err.msg : 'بنية XML غير صالحة.';
    return invalid(CHECK_CODES.xmlWellFormed, `XML غير صالح: ${reason}`);
  }
  pass(checks, CHECK_CODES.xmlWellFormed, 'XML صالح بنيويًا.');

  let parsed;
  try {
    parsed = parser.parse(text);
  } catch (error) {
    return invalid(CHECK_CODES.xmlWellFormed, `تعذر تحليل XML: ${error && error.message ? error.message : 'خطأ غير معروف'}`);
  }

  const rootKeys = Object.keys(parsed).filter(
    (key) => !key.startsWith('?') && !key.startsWith('@_') && !key.startsWith('#'),
  );
  if (rootKeys.length !== 1) return invalid(CHECK_CODES.xmlWellFormed, 'يجب أن يحتوي الملف على جذر XML واحد فقط.');

  const rootKey = rootKeys[0];
  const rawRoot = parsed[rootKey];
  if (Array.isArray(rawRoot)) return invalid(CHECK_CODES.xmlWellFormed, 'لا يُسمح بجذور XML متعددة.');
  const rootNode = rawRoot === null || rawRoot === undefined ? '' : rawRoot;
  const rootMap = namespaceMap(rootNode);
  const { prefix: rootPrefix, local: rootLocal } = splitName(rootKey);

  if (rootLocal === 'CreditNote' || rootLocal === 'DebitNote') {
    return unsupported(
      CHECK_CODES.documentType,
      `نوع المستند ${rootLocal} غير مدعوم في هذه المرحلة؛ المدعوم هو UBL Invoice فقط.`,
    );
  }
  if (rootLocal !== 'Invoice') {
    return invalid(CHECK_CODES.documentType, 'جذر XML ليس فاتورة UBL Invoice.');
  }

  const rootNamespace = rootPrefix ? rootMap.get(rootPrefix) : rootMap.get('');
  if (rootNamespace !== UBL_NAMESPACES.invoice) {
    return invalid(CHECK_CODES.rootNamespace, 'Namespace جذر الفاتورة ليس UBL 2.1 Invoice.');
  }
  pass(checks, CHECK_CODES.rootNamespace, 'تم التحقق من Namespace جذر UBL 2.1 Invoice.');
  pass(checks, CHECK_CODES.documentType, 'نوع المستند UBL Invoice مدعوم.');

  const root = { node: rootNode, nsMap: rootMap };
  const invoiceTypeCode = read(root, UBL_NAMESPACES.cbc, 'InvoiceTypeCode', {
    label: 'InvoiceTypeCode',
    normalize: (value) => value.trim(),
  });
  if (!invoiceTypeCode) return invalid(CHECK_CODES.invoiceTypeCode, 'حقل InvoiceTypeCode مطلوب.');
  if (invoiceTypeCode.trim() !== policy.invoiceTypeCode) {
    return unsupported(
      CHECK_CODES.invoiceTypeCode,
      `InvoiceTypeCode ${invoiceTypeCode} غير مدعوم؛ المدعوم هو ${policy.invoiceTypeCode}.`,
    );
  }
  pass(checks, CHECK_CODES.invoiceTypeCode, 'InvoiceTypeCode = 388.');

  const currency = read(root, UBL_NAMESPACES.cbc, 'DocumentCurrencyCode', {
    label: 'DocumentCurrencyCode',
    normalize: (value) => value.trim().toUpperCase(),
  });
  if (!currency) return invalid(CHECK_CODES.currency, 'حقل DocumentCurrencyCode مطلوب.');
  metadata.currency = currency.trim().toUpperCase();
  if (metadata.currency !== policy.currency) {
    return unsupported(
      CHECK_CODES.currency,
      `العملة ${currency} غير مدعومة؛ المدعوم هو ${policy.currency}.`,
    );
  }
  pass(checks, CHECK_CODES.currency, 'العملة SAR مدعومة.');

  const taxCurrency = read(root, UBL_NAMESPACES.cbc, 'TaxCurrencyCode', {
    label: 'TaxCurrencyCode',
    normalize: (value) => value.trim().toUpperCase(),
  });
  if (taxCurrency === null) {
    pass(checks, CHECK_CODES.taxCurrency, 'لا توجد عملة ضريبية معلنة؛ تُطبق عملة المستند SAR.');
  } else if (taxCurrency.trim().toUpperCase() !== policy.currency) {
    return unsupported(
      CHECK_CODES.taxCurrency,
      `عملة الضريبة ${taxCurrency} غير مدعومة؛ يجب أن تكون ${policy.currency}.`,
    );
  } else {
    pass(checks, CHECK_CODES.taxCurrency, 'عملة الضريبة SAR مدعومة.');
  }

  const currencyIds = collectCurrencyIds(parsed);
  const foreignCurrency = currencyIds.find((value) => value.toUpperCase() !== policy.currency);
  if (foreignCurrency) {
    return unsupported(
      CHECK_CODES.amountCurrency,
      `أحد الحقول المالية بعملة ${foreignCurrency}؛ كل المبالغ يجب أن تكون ${policy.currency}.`,
    );
  }
  pass(checks, CHECK_CODES.amountCurrency, 'كل العملات المعلنة في الحقول المالية SAR.');

  const invoiceNumber = read(root, UBL_NAMESPACES.cbc, 'ID', {
    label: 'رقم الفاتورة (cbc:ID)',
    normalize: (value) => value.trim(),
  });
  if (!invoiceNumber) return invalid(CHECK_CODES.invoiceNumber, 'رقم الفاتورة (cbc:ID) مطلوب.');
  if (invoiceNumber.length > 100) {
    warn(checks, warnings, CHECK_CODES.invoiceNumber, 'رقم الفاتورة أطول من 100 حرف وقد لا يُقبل في التخزين.');
  }
  pass(checks, CHECK_CODES.invoiceNumber, 'رقم الفاتورة موجود.', { invoiceNumber });

  const issueDate = read(root, UBL_NAMESPACES.cbc, 'IssueDate', {
    label: 'تاريخ الإصدار (cbc:IssueDate)',
    normalize: (value) => value.trim(),
  });
  let needsReview = false;
  if (!issueDate || !isValidIsoDate(issueDate)) {
    needsReview = true;
    warn(checks, warnings, CHECK_CODES.issueDate, 'تاريخ الإصدار مفقود أو غير صالح بصيغة YYYY-MM-DD.');
  } else {
    pass(checks, CHECK_CODES.issueDate, 'تاريخ الإصدار موجود وصالح.', { issueDate });
  }

  const sellerParty = single(root, UBL_NAMESPACES.cac, 'AccountingSupplierParty', {
    label: 'بيانات البائع (AccountingSupplierParty)',
  });
  const seller = extractParty(sellerParty, read, single, 'البائع', reportDuplicate);
  if (!seller.name) {
    needsReview = true;
    warn(checks, warnings, CHECK_CODES.sellerParty, 'اسم البائع مفقود؛ تحتاج الفاتورة إلى مراجعة بشرية.');
  } else {
    pass(checks, CHECK_CODES.sellerParty, 'اسم البائع موجود.');
  }
  if (!seller.vatNumber) {
    needsReview = true;
    warn(checks, warnings, CHECK_CODES.sellerVat, 'الرقم الضريبي للبائع مفقود؛ تحتاج الفاتورة إلى مراجعة بشرية.');
  } else {
    pass(checks, CHECK_CODES.sellerVat, 'الرقم الضريبي للبائع موجود.', { sellerVat: seller.vatNumber });
  }

  const buyerParty = single(root, UBL_NAMESPACES.cac, 'AccountingCustomerParty', {
    label: 'بيانات المشتري (AccountingCustomerParty)',
  });
  const buyer = extractParty(buyerParty, read, single, 'المشتري', reportDuplicate);
  if (!buyerParty || !buyer.name) {
    needsReview = true;
    warn(
      checks,
      warnings,
      CHECK_CODES.buyerParty,
      'بيانات المشتري غير مكتملة؛ لا يمكن تمييز الفاتورة القياسية عن المبسطة في هذه المرحلة، لذلك تحتاج مراجعة بشرية.',
    );
  } else {
    pass(checks, CHECK_CODES.buyerParty, 'بيانات المشتري موجودة.');
  }

  const lineContexts = allChildren(root, UBL_NAMESPACES.cac, 'InvoiceLine');
  if (lineContexts.length === 0) return invalid(CHECK_CODES.invoiceLines, 'لا توجد بنود فاتورة (InvoiceLine).');

  const lines = lineContexts.map((lineContext) => extractLine(lineContext, read, single));
  const extractedLines = [];
  const computedLines = [];

  for (const [lineIndex, line] of lines.entries()) {
    const lineLocation = `line:${lineIndex + 1}`;
    const extensionMinor = moneyOrNull(line.lineExtensionAmount);
    if (line.lineExtensionAmount === null || extensionMinor === null) {
      return invalid(CHECK_CODES.lineData, 'أحد البنود ينقصه LineExtensionAmount صالح.');
    }

    const computedLine = {
      netMinor: extensionMinor,
      category: normalizeCategory(line.taxCategory.id),
      declaredTaxMinor: line.taxAmountMinor,
      ratePercent: line.taxCategory.percent,
    };

    if (line.quantity === null || line.unitPrice === null) {
      needsReview = true;
      warn(checks, warnings, CHECK_CODES.lineData, 'أحد البنود ينقصه الكمية أو سعر الوحدة؛ تم الاعتماد على LineExtensionAmount المعلن.', { location: lineLocation });
    } else {
      const grossMinor = multiplyToMinor(line.quantity, line.unitPrice);
      if (grossMinor === null) {
        needsReview = true;
        warn(checks, warnings, CHECK_CODES.lineData, 'الكمية أو سعر الوحدة ليس رقمًا عشريًا صالحًا في أحد البنود.', { location: lineLocation });
      } else {
        let adjustment = ZERO;
        let adjustmentProblem = false;
        for (const charge of line.allowanceCharges) {
          if (charge.amountMinor === null) {
            return invalid(CHECK_CODES.lineData, 'أحد خصومات أو رسوم البند ينقصه Amount صالح.');
          }
          if (charge.isCharge === null) adjustmentProblem = true;
          else if (charge.isCharge) adjustment += charge.amountMinor;
          else adjustment -= charge.amountMinor;
        }
        if (adjustmentProblem) {
          needsReview = true;
          warn(checks, warnings, CHECK_CODES.lineData, 'ChargeIndicator مفقود أو غير صالح في خصم/رسم بند.', { location: lineLocation });
        }

        computedLine.netMinor = grossMinor + adjustment;
        if (!withinMinorTolerance(computedLine.netMinor, extensionMinor)) {
          fail(
            checks,
            CHECK_CODES.lineExtension,
            'حساب أحد البنود لا يطابق LineExtensionAmount المعلن.',
            { expected: formatMinor(computedLine.netMinor), actual: formatMinor(extensionMinor), location: lineLocation },
          );
        }
      }
    }

    const category = computedLine.category;
    if (!category) {
      needsReview = true;
      warn(checks, warnings, CHECK_CODES.taxCategories, 'أحد البنود ينقصه تصنيف ضريبي (ClassifiedTaxCategory/cbc:ID).', { location: lineLocation });
    } else if (category !== 'S' && category !== 'Z' && category !== 'E') {
      needsReview = true;
      warn(checks, warnings, CHECK_CODES.taxCategories, `التصنيف الضريبي ${category} غير مدعوم في هذه المرحلة.`, { location: lineLocation });
    } else {
      const rateBasisPoints = percentToBasisPoints(computedLine.ratePercent);
      if (computedLine.ratePercent !== null && rateBasisPoints === null) {
        needsReview = true;
        warn(checks, warnings, CHECK_CODES.taxRate, 'نسبة الضريبة في أحد البنود ليست رقمًا صالحًا.', { location: lineLocation });
      } else if (category === 'S') {
        const expected = percentToBasisPoints(policy.standardVatRatePercent);
        if (rateBasisPoints !== null && rateBasisPoints !== expected) {
          fail(checks, CHECK_CODES.taxRate, 'نسبة الضريبة القياسية في أحد البنود لا تطابق سياسة الفحص (15%).', {
            expected: '15.00',
            actual: computedLine.ratePercent,
            location: lineLocation,
          });
        }
      } else if (rateBasisPoints !== null && rateBasisPoints !== ZERO) {
        fail(checks, CHECK_CODES.taxRate, `الفئة ${category} يجب أن تكون نسبتها 0%.`, {
          expected: '0.00',
          actual: computedLine.ratePercent,
          location: lineLocation,
        });
      }
    }

    if (line.taxAmountMinor !== null && computedLine.category) {
      const lineRate = categoryRateBasisPoints(computedLine.category, policy);
      const expectedLineTax = lineRate === null ? null : taxFromBasisPoints(computedLine.netMinor, lineRate);
      if (expectedLineTax !== null && !withinMinorTolerance(expectedLineTax, line.taxAmountMinor)) {
        fail(checks, CHECK_CODES.taxTotal, 'TaxAmount في أحد البنود لا يطابق الضريبة المحسوبة.', {
          expected: formatMinor(expectedLineTax),
          actual: line.taxAmount,
          location: lineLocation,
        });
      }
    }

    extractedLines.push({
      id: line.id,
      quantity: line.quantity,
      quantityUnit: line.quantityUnit,
      unitPrice: line.unitPrice,
      lineExtensionAmount: formatMinor(extensionMinor),
      taxAmount: line.taxAmountMinor === null ? null : formatMinor(line.taxAmountMinor),
      taxCategory: line.taxCategory,
      allowanceCharges: line.allowanceCharges.map((charge) => ({
        chargeIndicator: charge.chargeIndicator,
        amount: charge.amountMinor === null ? null : formatMinor(charge.amountMinor),
        reason: charge.reason,
        taxCategory: charge.taxCategory,
      })),
    });
    computedLines.push(computedLine);
  }

  const lineCategories = new Set(computedLines.map((line) => line.category).filter(Boolean));
  if (lineCategories.size > 1) {
    needsReview = true;
    warn(
      checks,
      warnings,
      CHECK_CODES.taxCategories,
      `الفاتورة تحتوي على أكثر من فئة ضريبية (${Array.from(lineCategories).join(', ')}); تحتاج مراجعة بشرية ولا تُمرّر بصمت.`,
    );
  }

  const documentAllowanceCharges = allChildren(root, UBL_NAMESPACES.cac, 'AllowanceCharge')
    .map((chargeContext) => extractAllowanceCharge(chargeContext, read, single));
  let documentDiscounts = ZERO;
  let documentCharges = ZERO;
  const documentAdjustments = [];

  for (const charge of documentAllowanceCharges) {
    if (charge.amountMinor === null) {
      return invalid(CHECK_CODES.lineData, 'أحد خصومات أو رسوم الفاتورة ينقصه Amount صالح.');
    }
    if (charge.isCharge === null) {
      return invalid(CHECK_CODES.lineData, 'ChargeIndicator مطلوب في خصومات/رسوم الفاتورة أو غير صالح.');
    }

    let category = normalizeCategory(charge.taxCategory.id);
    if (!category) {
      if (lineCategories.size === 1) {
        category = Array.from(lineCategories)[0];
        warn(
          checks,
          warnings,
          CHECK_CODES.allowanceChargeTax,
          'خصم/رسم على مستوى الفاتورة لا يحدد فئة ضريبية؛ تم افتراض الفئة الوحيدة في الفاتورة مع وجوب المراجعة.',
        );
        needsReview = true;
      } else {
        needsReview = true;
        warn(
          checks,
          warnings,
          CHECK_CODES.allowanceChargeTax,
          'خصم/رسم على مستوى الفاتورة لا يحدد فئة ضريبية ولا يمكن تخصيصه بأمان.',
        );
      }
    }

    const signed = charge.isCharge ? charge.amountMinor : -charge.amountMinor;
    if (charge.isCharge) documentCharges += charge.amountMinor;
    else documentDiscounts += charge.amountMinor;

    documentAdjustments.push({ category, signed, amountMinor: charge.amountMinor, source: charge });
  }

  const taxBaseByCategory = new Map();
  const taxByCategory = new Map();
  for (const line of computedLines) {
    const key = line.category || 'UNKNOWN';
    addToMap(taxBaseByCategory, key, line.netMinor);
    const rate = categoryRateBasisPoints(line.category, policy);
    if (rate !== null) addToMap(taxByCategory, key, taxFromBasisPoints(line.netMinor, rate));
  }
  for (const adjustment of documentAdjustments) {
    const key = adjustment.category || 'UNKNOWN';
    addToMap(taxBaseByCategory, key, adjustment.signed);
    const rate = categoryRateBasisPoints(adjustment.category, policy);
    if (rate !== null) addToMap(taxByCategory, key, taxFromBasisPoints(adjustment.signed, rate));
  }

  const effectiveCategories = new Set(
    Array.from(taxBaseByCategory.keys()).filter((category) => category !== 'UNKNOWN'),
  );
  if (effectiveCategories.size > 1 && lineCategories.size <= 1) {
    needsReview = true;
    warn(
      checks,
      warnings,
      CHECK_CODES.taxCategories,
      `الفاتورة تحتوي على أكثر من فئة ضريبية بعد تطبيق الخصومات/الرسوم (${Array.from(effectiveCategories).join(', ')}); تحتاج مراجعة بشرية.`,
    );
  }

  const taxTotalContexts = allChildren(root, UBL_NAMESPACES.cac, 'TaxTotal');
  if (taxTotalContexts.length === 0) return invalid(CHECK_CODES.taxTotal, 'لا يوجد TaxTotal على مستوى الفاتورة.');

  let declaredTaxTotal = ZERO;
  const declaredTaxSubtotals = [];
  for (const taxTotalContext of taxTotalContexts) {
    const taxAmountText = read(taxTotalContext, UBL_NAMESPACES.cbc, 'TaxAmount', {
      label: 'TaxAmount في TaxTotal',
    });
    const taxAmountMinor = moneyOrNull(taxAmountText);
    if (taxAmountText === null || taxAmountMinor === null) {
      return invalid(CHECK_CODES.taxTotal, 'TaxTotal لا يحتوي على TaxAmount صالح.');
    }
    declaredTaxTotal += taxAmountMinor;

    for (const subtotalContext of allChildren(taxTotalContext, UBL_NAMESPACES.cac, 'TaxSubtotal')) {
      const subtotal = extractTaxSubtotal(subtotalContext, read, single);
      if (subtotal.taxableMinor === null || subtotal.taxMinor === null) {
        return invalid(CHECK_CODES.taxSubtotal, 'TaxSubtotal يحتوي على TaxableAmount أو TaxAmount غير صالح.');
      }
      declaredTaxSubtotals.push(subtotal);
    }
  }

  let computedTaxTotal = ZERO;
  for (const value of taxByCategory.values()) computedTaxTotal += value;

  if (!withinMinorTolerance(declaredTaxTotal, computedTaxTotal)) {
    fail(checks, CHECK_CODES.taxTotal, 'إجمالي الضريبة المعلن لا يطابق الضريبة المحسوبة.', {
      expected: formatMinor(computedTaxTotal),
      actual: formatMinor(declaredTaxTotal),
    });
  } else {
    pass(checks, CHECK_CODES.taxTotal, 'إجمالي الضريبة يطابق الحساب.', { taxTotal: formatMinor(computedTaxTotal) });
  }

  if (declaredTaxSubtotals.length === 0) {
    needsReview = true;
    warn(
      checks,
      warnings,
      CHECK_CODES.taxSubtotal,
      'لا توجد تفاصيل TaxSubtotal؛ لا يمكن التحقق من توزيع الضريبة على الفئات، وتحتاج الفاتورة مراجعة بشرية.',
    );
  }

  const declaredCategoryIds = new Set();
  for (const subtotal of declaredTaxSubtotals) {
    const category = normalizeCategory(subtotal.taxCategory.id);
    if (!category) {
      needsReview = true;
      warn(checks, warnings, CHECK_CODES.taxSubtotal, 'TaxSubtotal بلا فئة ضريبية صالحة.');
      continue;
    }
    declaredCategoryIds.add(category);

    const rateBasisPoints = percentToBasisPoints(subtotal.taxCategory.percent);
    if (category === 'S') {
      const expected = percentToBasisPoints(policy.standardVatRatePercent);
      if (rateBasisPoints !== null && rateBasisPoints !== expected) {
        fail(checks, CHECK_CODES.taxRate, 'نسبة الضريبة في TaxSubtotal لا تطابق سياسة الفحص (15%).', {
          expected: '15.00',
          actual: subtotal.taxCategory.percent,
        });
      }
    } else if ((category === 'Z' || category === 'E') && rateBasisPoints !== null && rateBasisPoints !== ZERO) {
      fail(checks, CHECK_CODES.taxRate, `نسبة TaxSubtotal للفئة ${category} يجب أن تكون 0%.`, {
        expected: '0.00',
        actual: subtotal.taxCategory.percent,
      });
    }

    const expectedTaxable = taxBaseByCategory.get(category) || ZERO;
    const expectedTax = taxByCategory.get(category) || ZERO;
    if (!withinMinorTolerance(subtotal.taxableMinor, expectedTaxable)) {
      fail(checks, CHECK_CODES.taxSubtotal, 'TaxableAmount في TaxSubtotal لا يطابق الوعاء المحسوب.', {
        expected: formatMinor(expectedTaxable),
        actual: subtotal.taxableAmount,
      });
    }
    if (!withinMinorTolerance(subtotal.taxMinor, expectedTax)) {
      fail(checks, CHECK_CODES.taxSubtotal, 'TaxAmount في TaxSubtotal لا يطابق الضريبة المحسوبة.', {
        expected: formatMinor(expectedTax),
        actual: subtotal.taxAmount,
      });
    }
  }

  for (const category of effectiveCategories) {
    if (declaredTaxSubtotals.length > 0 && !declaredCategoryIds.has(category)) {
      fail(checks, CHECK_CODES.taxSubtotal, `TaxSubtotal لا يغطي الفئة الضريبية ${category}.`);
    }
  }

  const legalTotalsContext = single(root, UBL_NAMESPACES.cac, 'LegalMonetaryTotal', {
    label: 'LegalMonetaryTotal',
  });
  if (!legalTotalsContext) return invalid(CHECK_CODES.taxExclusive, 'لا يوجد LegalMonetaryTotal على مستوى الفاتورة.');

  const legalTotals = extractLegalTotals(legalTotalsContext, read);
  for (const field of ['lineExtensionAmount', 'taxExclusiveAmount', 'taxInclusiveAmount', 'payableAmount']) {
    if (legalTotals[field] === null || moneyOrNull(legalTotals[field]) === null) {
      return invalid(CHECK_CODES.taxExclusive, `حقل ${field} مطلوب في LegalMonetaryTotal.`);
    }
  }

  const declaredLineExtension = moneyOrNull(legalTotals.lineExtensionAmount);
  const declaredAllowanceTotal = legalTotals.allowanceTotalAmount === null
    ? null
    : moneyOrNull(legalTotals.allowanceTotalAmount);
  const declaredChargeTotal = legalTotals.chargeTotalAmount === null
    ? null
    : moneyOrNull(legalTotals.chargeTotalAmount);
  const declaredTaxExclusive = moneyOrNull(legalTotals.taxExclusiveAmount);
  const declaredTaxInclusive = moneyOrNull(legalTotals.taxInclusiveAmount);
  const declaredPrepaid = legalTotals.prepaidAmount === null ? ZERO : moneyOrNull(legalTotals.prepaidAmount);
  const declaredPayable = moneyOrNull(legalTotals.payableAmount);

  if (legalTotals.prepaidAmount !== null && declaredPrepaid === null) {
    return invalid(CHECK_CODES.prepaid, 'PrepaidAmount غير صالح.');
  }
  if (declaredPrepaid && declaredPrepaid !== ZERO) {
    needsReview = true;
    warn(checks, warnings, CHECK_CODES.prepaid, 'الفاتورة تحتوي على دفعة مقدمة؛ لا يدعم الفحص الحالي خصمها بدقة.');
  }

  const computedLineExtension = computedLines.reduce((total, line) => total + line.netMinor, ZERO);
  const computedTaxExclusive = computedLineExtension - documentDiscounts + documentCharges;
  const computedTaxInclusive = computedTaxExclusive + computedTaxTotal;
  const computedPayable = computedTaxInclusive - (declaredPrepaid || ZERO);

  if (!withinMinorTolerance(declaredLineExtension, computedLineExtension)) {
    fail(checks, CHECK_CODES.lineExtensionTotal, 'LineExtensionAmount الإجمالي لا يطابق مجموع البنود.', {
      expected: formatMinor(computedLineExtension),
      actual: legalTotals.lineExtensionAmount,
    });
  } else {
    pass(checks, CHECK_CODES.lineExtensionTotal, 'مجموع البنود يطابق LineExtensionAmount.');
  }

  if (declaredAllowanceTotal !== null) {
    if (!withinMinorTolerance(declaredAllowanceTotal, documentDiscounts)) {
      fail(checks, CHECK_CODES.allowanceTotal, 'AllowanceTotalAmount لا يطابق مجموع الخصومات.', {
        expected: formatMinor(documentDiscounts),
        actual: legalTotals.allowanceTotalAmount,
      });
    } else {
      pass(checks, CHECK_CODES.allowanceTotal, 'مجموع الخصومات يطابق AllowanceTotalAmount.');
    }
  } else if (documentDiscounts !== ZERO) {
    warn(checks, warnings, CHECK_CODES.allowanceTotal, 'توجد خصومات但没有 AllowanceTotalAmount؛ تعذر التحقق من إجمالي الخصم المعلن.');
  }

  if (declaredChargeTotal !== null) {
    if (!withinMinorTolerance(declaredChargeTotal, documentCharges)) {
      fail(checks, CHECK_CODES.chargeTotal, 'ChargeTotalAmount لا يطابق مجموع الرسوم/الشحن.', {
        expected: formatMinor(documentCharges),
        actual: legalTotals.chargeTotalAmount,
      });
    } else {
      pass(checks, CHECK_CODES.chargeTotal, 'مجموع الرسوم يطابق ChargeTotalAmount.');
    }
  } else if (documentCharges !== ZERO) {
    warn(checks, warnings, CHECK_CODES.chargeTotal, 'توجد رسوم/شحن但没有 ChargeTotalAmount؛ تعذر التحقق من إجمالي الرسوم.');
  }

  if (!withinMinorTolerance(declaredTaxExclusive, computedTaxExclusive)) {
    fail(checks, CHECK_CODES.taxExclusive, 'TaxExclusiveAmount لا يطابق المجموع قبل الضريبة.', {
      expected: formatMinor(computedTaxExclusive),
      actual: legalTotals.taxExclusiveAmount,
    });
  } else {
    pass(checks, CHECK_CODES.taxExclusive, 'TaxExclusiveAmount يطابق الحساب.');
  }

  if (!withinMinorTolerance(declaredTaxInclusive, computedTaxInclusive)) {
    fail(checks, CHECK_CODES.taxInclusive, 'TaxInclusiveAmount لا يطابق المجموع مع الضريبة.', {
      expected: formatMinor(computedTaxInclusive),
      actual: legalTotals.taxInclusiveAmount,
    });
  } else {
    pass(checks, CHECK_CODES.taxInclusive, 'TaxInclusiveAmount يطابق الحساب.');
  }

  if (!withinMinorTolerance(declaredPayable, computedPayable)) {
    fail(checks, CHECK_CODES.payable, 'PayableAmount لا يطابق المبلغ المستحق المحسوب.', {
      expected: formatMinor(computedPayable),
      actual: legalTotals.payableAmount,
    });
  } else {
    pass(checks, CHECK_CODES.payable, 'PayableAmount يطابق الحساب.');
  }

  warn(checks, warnings, CHECK_CODES.xsdNotApplied, 'لم يتم تطبيق XSD كامل في هذه المرحلة.');
  warn(checks, warnings, CHECK_CODES.signatureNotChecked, 'لم يتم التحقق من التوقيع الرقمي.');
  warn(checks, warnings, CHECK_CODES.qrNotChecked, 'لم يتم التحقق من رمز QR.');

  const failedCodes = new Set(checks.filter((check) => check.status === 'failed').map((check) => check.code));
  const vatFailure = failedCodes.has(CHECK_CODES.taxTotal)
    || failedCodes.has(CHECK_CODES.taxSubtotal)
    || failedCodes.has(CHECK_CODES.taxRate);
  const totalFailure = failedCodes.has(CHECK_CODES.lineExtension)
    || failedCodes.has(CHECK_CODES.lineExtensionTotal)
    || failedCodes.has(CHECK_CODES.allowanceTotal)
    || failedCodes.has(CHECK_CODES.chargeTotal)
    || failedCodes.has(CHECK_CODES.taxExclusive)
    || failedCodes.has(CHECK_CODES.taxInclusive)
    || failedCodes.has(CHECK_CODES.payable);

  let status = 'passed';
  if (vatFailure) status = 'rejected-vat';
  else if (totalFailure) status = 'rejected-total';
  else if (needsReview) status = 'needs_review';

  const taxCategories = Array.from(taxBaseByCategory.entries())
    .filter(([category]) => category !== 'UNKNOWN')
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([category, taxable]) => ({
      id: category,
      taxableAmount: formatMinor(taxable),
      taxAmount: formatMinor(taxByCategory.get(category) || ZERO),
    }));

  const extracted = {
    invoiceNumber,
    uuid: textAt(root, UBL_NAMESPACES.cbc, 'UUID'),
    issueDate: issueDate && isValidIsoDate(issueDate) ? issueDate : null,
    currency: policy.currency,
    invoiceTypeCode: policy.invoiceTypeCode,
    seller,
    buyer,
    lines: extractedLines,
    documentAllowances: documentAdjustments
      .filter((adjustment) => adjustment.source.isCharge === false)
      .map((adjustment) => ({
        amount: formatMinor(adjustment.amountMinor),
        reason: adjustment.source.reason,
        taxCategory: adjustment.source.taxCategory,
      })),
    documentCharges: documentAdjustments
      .filter((adjustment) => adjustment.source.isCharge === true)
      .map((adjustment) => ({
        amount: formatMinor(adjustment.amountMinor),
        reason: adjustment.source.reason,
        taxCategory: adjustment.source.taxCategory,
      })),
    shipping: formatMinor(documentCharges),
    documentDiscounts: formatMinor(documentDiscounts),
    taxSubtotals: declaredTaxSubtotals.map((subtotal) => ({
      taxableAmount: formatMinor(subtotal.taxableMinor),
      taxAmount: formatMinor(subtotal.taxMinor),
      taxCategory: subtotal.taxCategory,
    })),
    legalTotals: {
      lineExtensionAmount: formatMinor(declaredLineExtension),
      allowanceTotalAmount: declaredAllowanceTotal === null ? null : formatMinor(declaredAllowanceTotal),
      chargeTotalAmount: declaredChargeTotal === null ? null : formatMinor(declaredChargeTotal),
      taxExclusiveAmount: formatMinor(declaredTaxExclusive),
      taxInclusiveAmount: formatMinor(declaredTaxInclusive),
      prepaidAmount: legalTotals.prepaidAmount === null ? null : formatMinor(declaredPrepaid || ZERO),
      payableAmount: formatMinor(declaredPayable),
    },
  };

  const summary = {
    lineCount: extractedLines.length,
    taxCategoryIds: Array.from(effectiveCategories).sort(),
    computed: {
      lineExtension: formatMinor(computedLineExtension),
      allowanceTotal: formatMinor(documentDiscounts),
      chargeTotal: formatMinor(documentCharges),
      taxExclusive: formatMinor(computedTaxExclusive),
      taxTotal: formatMinor(computedTaxTotal),
      taxInclusive: formatMinor(computedTaxInclusive),
      payable: formatMinor(computedPayable),
    },
    declared: {
      lineExtension: formatMinor(declaredLineExtension),
      taxExclusive: formatMinor(declaredTaxExclusive),
      taxTotal: formatMinor(declaredTaxTotal),
      taxInclusive: formatMinor(declaredTaxInclusive),
      payable: formatMinor(declaredPayable),
    },
    taxCategories,
    disclaimer: DISCLAIMER,
  };

  return resultBase(status, metadata, checks, extracted, warnings, errors, unsupportedReasons, summary);
  } catch (error) {
    if (error instanceof AmbiguousDocumentError) {
      return invalid(error.code, error.message, {
        field: error.field,
        values: error.values,
      });
    }
    throw error;
  }
}

export { MAX_XML_BYTES, SA_POLICY, UBL_NAMESPACES };
