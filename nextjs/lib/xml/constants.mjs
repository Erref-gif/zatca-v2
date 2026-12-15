/**
 * P1-A XML/UBL scope constants.
 *
 * The engine is country-neutral in structure, but this release ships only the
 * Saudi policy. Country/rule metadata is kept here so a later release can add
 * another policy without rewriting extraction or arithmetic.
 */

export const MAX_XML_BYTES = 5 * 1024 * 1024;

export const ENGINE_NAME = 'fatoracheck-ubl';
export const ENGINE_VERSION = '1.0.0';
export const RULE_SET_VERSION = 'sa-ubl-2026.1';

export const UBL_NAMESPACES = Object.freeze({
  invoice: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
  creditNote: 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2',
  debitNote: 'urn:oasis:names:specification:ubl:schema:xsd:DebitNote-2',
  cac: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
  cbc: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
});

export const SA_POLICY = Object.freeze({
  countryCode: 'SA',
  currency: 'SAR',
  invoiceTypeCode: '388',
  standardVatRatePercent: '15',
  taxCategories: Object.freeze({
    S: Object.freeze({ label: 'standard', ratePercent: '15' }),
    Z: Object.freeze({ label: 'zero-rated', ratePercent: '0' }),
    E: Object.freeze({ label: 'exempt', ratePercent: '0' }),
  }),
});

export const CHECK_STATUSES = Object.freeze([
  'passed',
  'rejected-total',
  'rejected-vat',
  'needs_review',
  'unsupported',
  'invalid_file',
]);

export const CHECK_CODES = Object.freeze({
  filePresent: 'FILE_PRESENT',
  fileSize: 'FILE_SIZE',
  fileEncoding: 'FILE_ENCODING',
  fileForbiddenMarkup: 'FILE_FORBIDDEN_MARKUP',
  xmlWellFormed: 'XML_WELL_FORMED',
  documentType: 'DOCUMENT_TYPE',
  rootNamespace: 'ROOT_NAMESPACE',
  invoiceTypeCode: 'INVOICE_TYPE_CODE',
  currency: 'CURRENCY',
  taxCurrency: 'TAX_CURRENCY',
  amountCurrency: 'AMOUNT_CURRENCY',
  scalarConflict: 'SCALAR_CONFLICT',
  scalarDuplicate: 'SCALAR_DUPLICATE',
  invoiceNumber: 'INVOICE_NUMBER',
  issueDate: 'ISSUE_DATE',
  sellerParty: 'SELLER_PARTY',
  sellerVat: 'SELLER_VAT',
  buyerParty: 'BUYER_PARTY',
  invoiceLines: 'INVOICE_LINES',
  lineData: 'LINE_DATA',
  taxCategories: 'TAX_CATEGORIES',
  taxRate: 'TAX_RATE',
  allowanceChargeTax: 'ALLOWANCE_CHARGE_TAX',
  lineExtension: 'LINE_EXTENSION',
  lineExtensionTotal: 'LINE_EXTENSION_TOTAL',
  allowanceTotal: 'ALLOWANCE_TOTAL',
  chargeTotal: 'CHARGE_TOTAL',
  taxExclusive: 'TAX_EXCLUSIVE',
  taxTotal: 'TAX_TOTAL',
  taxSubtotal: 'TAX_SUBTOTAL',
  taxInclusive: 'TAX_INCLUSIVE',
  payable: 'PAYABLE',
  prepaid: 'PREPAID',
  xsdNotApplied: 'XSD_NOT_APPLIED',
  signatureNotChecked: 'SIGNATURE_NOT_CHECKED',
  qrNotChecked: 'QR_NOT_CHECKED',
});
