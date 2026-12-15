# P1-A: فحص أولي لفاتورة UBL 2.1

وحدة مستقلة لتحليل فواتير UBL 2.1 بصيغة XML والتحقق الحسابي الأولي منها. لا تعتمد على
قاعدة البيانات أو التخزين أو الواجهة، ولا ترسل أي طلب شبكي، ولا تحفظ أي ملف.

> النتيجة **فحص أولي وفق القواعد المطبقة**، وليست اعتمادًا حكوميًا أو موافقة من ZATCA،
> ولا تغني عن الفحص الرسمي أو التحقق من التوقيع ورمز QR.

## النطاق المدعوم

- UBL 2.1 `Invoice` فقط (جذر `Invoice` مع Namespace URI الرسمي).
- `InvoiceTypeCode = 388`.
- العملة `SAR` فقط، مع رفض أي حقل مالي معلن بعملة أخرى.
- يجب أن تكون `cbc:TaxCurrencyCode` (إن وُجدت) هي `SAR` أيضًا.
- فاتورة ضريبية قياسية أو مبسطة، بفئة ضريبية واحدة أو عدة فئات.
- ملف XML نصي UTF-8 بحجم أقصى 5MB.

## خارج النطاق (مرفوض أو غير متحقق منه)

- `CreditNote` و`DebitNote` وملفات PDF/ZIP → `unsupported` أو `invalid_file`.
- التحقق من التوقيع الرقمي، ورمز QR، وClearance API، وXSD الكامل.
- تعديل الملف أو «إصلاحه» تلقائيًا (لا Auto-Fix).

## إعدادات التحليل الآمنة

- `processEntities: false` و`htmlEntities: false`.
- `ignoreDeclaration: true` و`ignorePiTags: true`.
- `parseTagValue: false` و`parseAttributeValue: false` (لا تحويل مبكر للأرقام أو العملات).
- `removeNSPrefix: false` مع حل Namespace URI يدويًا، فلا يعتمد القبول على بادئة معينة.
- رفض `DOCTYPE` و`ENTITY` و`ELEMENT` و`ATTLIST` و`NOTATION` و`xml-stylesheet` وXInclude
  **قبل** تمرير النص إلى المحلل.
- التحقق من البنية عبر `XMLValidator` قبل التحليل، ورفض الجذر المتعدد.
- فك ترميز UTF-8 بشكل صارم (`fatal: true`)، ورفض البايتات غير الصالحة، ورفض NUL.

## نموذج الاستخراج الداخلي

```js
{
  status,                 // passed | rejected-total | rejected-vat | needs_review | unsupported | invalid_file
  metadata: {
    engine, engineVersion, ruleSetVersion, checkedAt,
    countryCode, currency
  },
  checks: [{ code, status, message, ...details }],
  extracted: {
    invoiceNumber, uuid, issueDate, currency, invoiceTypeCode,
    seller: { name, vatNumber },
    buyer: { name, vatNumber },
    lines: [{ id, quantity, quantityUnit, unitPrice, lineExtensionAmount,
              taxAmount, taxCategory, allowanceCharges }],
    documentAllowances, documentCharges, shipping, documentDiscounts,
    taxSubtotals, legalTotals
  } | null,
  warnings: [{ code, message, ...details }],
  errors: [{ code, message, ...details }],
  unsupportedReasons: [{ code, message }],
  summary: {
    lineCount, taxCategoryIds,
    computed: { lineExtension, allowanceTotal, chargeTotal, taxExclusive, taxTotal, taxInclusive, payable },
    declared: { ... },
    taxCategories: [{ id, taxableAmount, taxAmount }],
    disclaimer
  }
}
```

`extracted` تكون `null` عند `invalid_file` و`unsupported`، لأن الفحص توقف قبل بناء النموذج.

## سياسة الحساب والتقريب

- لا تُحوَّل المبالغ المالية إلى `Number`. تُخزَّن كأعداد صحيحة بالهللة (`bigint`).
- النسب تُخزَّن بنقاط أساس: `15` → `1500`، و`0` → `0`.
- يُقرأ كل رقم عشري بدقة، ثم يُقرَّب إلى منزلتين (هللة) بنمط **half-up بعيدًا عن الصفر**
  عند الحاجة فقط.
- تُحسب ضريبة كل بند/فئة على الوعاء الصحيح، ثم تُجمع الفئات.
- يُسمح بفارق `0.01` (هللة واحدة) كحد أقصى عند مقارنة المعلن بالمحسوب؛ أي فرق أكبر
  يُظهره الفحص صراحةً في `checks` و`errors` ولا يُخفى.
- تُطرح الدفعة المقدمة من الإجمالي، وتُعامل الخصومات والرسوم على مستوى الفاتورة أو البند
  وفق `ChargeIndicator` (`true` رسم، `false` خصم).

## سياسة الحقول المفردة الحساسة

لا يُستخدم «أول قيمة» بصمت للحقول التي تؤثر على الحالة أو الحساب، مثل
`DocumentCurrencyCode` و`TaxCurrencyCode` و`InvoiceTypeCode` ورقم الفاتورة و`IssueDate`
والحقول المالية. تُقرأ كل القيم الموجودة:

- قيمة مكررة بنفس المعنى بعد التطبيع → تحذير `SCALAR_DUPLICATE` صريح، ثم تُعتمد القيمة مرة واحدة.
- قيم مختلفة → `invalid_file` برمز `SCALAR_CONFLICT`، دون اعتماد أي قيمة.

## سياسة العملة

- `DocumentCurrencyCode` مطلوبة ويجب أن تكون `SAR`، وإلا فالحالة `unsupported`.
- `TaxCurrencyCode` اختيارية؛ إن وُجدت فيجب أن تكون `SAR` أيضًا، وإلا فالحالة `unsupported`
  برمز `TAX_CURRENCY`.
- أي `currencyID` مالي معلن في المستند يجب أن يكون `SAR`، وإلا فالحالة `unsupported`.
- الحالات `unsupported` تُرجع `extracted: null` ولا تُعدّ `passed` تحت أي ظرف.

## سياسة الحقول الناقصة و`ChargeIndicator`

- غياب اسم المشتري → `needs_review`، لأن المحلل لا يميّز بعد بين الفاتورة القياسية والمبسطة.
- غياب `TaxSubtotal` → `needs_review`، لأن توزيع الضريبة على الفئات لا يمكن التحقق منه.
- غياب الرقم الضريبي للبائع أو اسمه أو تاريخ إصدار صالح → `needs_review`.
- التحذيرات لا تُمرّر الفاتورة إلى `passed` إذا كانت البيانات ضرورية للفحص.
- `ChargeIndicator` يقبل قيم `xsd:boolean` الشرعية `true` و`false` و`1` و`0` مع تجاهل حالة
  الأحرف. القيمة غير الصالحة في خصم بند → `needs_review`، وفي خصم/رسم على مستوى الفاتورة
  → `invalid_file`.

## الحالات

| الحالة | المعنى |
| --- | --- |
| `passed` | كل الفحوص المطبقة نجحت، والفئة الضريبية واحدة مدعومة. |
| `rejected-total` | خلل في الإجماليات أو مجموع البنود أو الخصم/الرسم. |
| `rejected-vat` | خلل في الضريبة أو نسبتها أو وعائها. |
| `needs_review` | بيانات ناقصة أو فئات مختلطة أو حالة تحتاج مراجعة بشرية (مثل غياب الرقم الضريبي للبائع أو المشتري أو `TaxSubtotal`). |
| `unsupported` | مستند/عملة/نوع فاتورة خارج النطاق. |
| `invalid_file` | ملف مفقود أو فارغ أو كبير أو غير UTF-8 أو غير سليم بنيويًا أو يحتوي DTD/ENTITY/مرجعًا خارجيًا. |

عند تعارض `rejected-vat` و`rejected-total` تُقدَّم `rejected-vat`؛ و`needs_review` لا
تتجاوز فشلًا حسابيًا.

## الواجهة البرمجية

```js
import { checkUblInvoice } from './lib/xml/ubl.mjs';

const result = checkUblInvoice(xmlString);
const fromBytes = checkUblInvoice(new Uint8Array(buffer));
const fromFile = checkUblInvoice({ content: bytes, filename: 'invoice.xml', mimeType: 'application/xml' });
```

الوحدة لا تربط نفسها بصفحة `/check` أو بقاعدة البيانات. ربطها لاحقًا يحتاج قرارًا منفصلًا
حول الحفظ والصلاحيات.

## حدود معروفة

- لا تطبيق XSD كامل، ولا تحقق من الحقول الإلزامية خارج ما يلزم للحساب.
- لا تحقق من التوقيع أو QR أو Clearance API.
- لا تدعم إلا `SAR` و`InvoiceTypeCode 388`.
- الفئات الضريبية المدعومة: `S` (15%) و`Z` و`E` (0%). الفئات الأخرى → `needs_review`.
- إذا كانت الفاتورة مختلطة الفئات أو ينقصها تصنيف/كمية/سعر، تُراجَع بشريًا بدل التمرير الصامت.
- عينات الاختبار صغيرة ومصطنعة، ولا تُعد تمثيلًا لكل السوق أو لكل أنماط UBL.
- لا تُستخدم بيانات عملاء حقيقية في العينات.
