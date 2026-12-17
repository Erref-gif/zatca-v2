# HANDOFF — P0-A: عقد المحرك مع RPC

## ما تم إنجازه
- إضافة محوّل رسمي واحد `lib/xml/to-persist.mjs` يحوّل مخرجات `checkUblInvoice` إلى حمولة `persist_check_result`.
- تحويل `check.status` (`passed` / `failed` / `warning`) إلى `result` + `severity` + `location` + `details`.
- رفض أي فحص بلا `status`/`result` صالح بدل تحويله صامتًا إلى `failed`.
- رفض `result_status=passed` عند وجود أي فحص `failed` أو `needs_review` أو فحص فارغ `{}`.
- إضافة `toPersistInvoice` لتحويل `extracted` المتداخل إلى حقول مسطحة: `invoice_number`, `subtotal`, `vat_rate`, `total`, `issue_date` مع حقول مساندة.
- إضافة `toPersistPayload` و`toPersistRpcArgs` لبناء حمولة RPC.
- إضافة `location` لكل فحص داخل حلقة البنود في `ubl.mjs` (`line:1`, `line:2`, ...) دون تغيير منطق الفحص، مع disambiguation احتياطي في المحوّل لضمان فرادة `(code, location)`.
- قاعدة `rule_set_version`: النص من `metadata.ruleSetVersion` هو المرجع الوحيد في المحوّل (`sa-ubl-2026.1`)، ولا يُشتق العدد `1` صامتًا.
- رفض `invoice_number` الأطول من 100 حرف قبل الإدراج برمز خطأ واضح `INVOICE_NUMBER_TOO_LONG`.

## الملفات المتغيرة (بالاسم فقط)
- `lib/xml/to-persist.mjs`
- `lib/xml/ubl.mjs`
- `tests/xml-parser.test.mjs`
- `HANDOFF.md`

## الاختبارات
- الأمر المنفذ: `node --test tests/xml-parser.test.mjs`
- النتيجة: **40 اختبارًا ناجحًا، 0 فاشل**.
- الاختبارات الجديدة تغطي:
  - تحويل نتيجة `checkUblInvoice` الناجحة إلى فحوص ذات `result/severity/location/details` دون أي `failed` مع `passed`.
  - رفض `p_checks=[{}]` ورفض `passed` مع فحص `failed`.
  - حفظ فحصي `LINE_EXTENSION` لبندين بموقعين مميزين دون تعارض `(run_id, code, location)`.
  - رفض `invoice_number` بطول 101 حرف قبل الإدراج.

## ما تبقى
- لا يوجد عمل مطلوب داخل نطاق P0-A.
- لم يتم تعديل أي migration أو RLS/RPC/Storage أو واجهة أو Supabase/Vercel، ولم تُستخدم أي مفاتيح.

## الخطوة التالية
- **P0-B** فقط بعد طلب منفصل: معالجة F1 / R1 / R2 / T2 / T3 (ثقة RPC، سياسات الكتابة المباشرة، تنظيف Storage). لا تبدأ بها تلقائيًا.

## مخاطر غير محسومة
- أعمدة `rule_set_version integer default 1` القديمة في `invoice_checks` و`reports` ما زالت تُملأ بالافتراضي `1` على مستوى قاعدة البيانات عند الإدراج عبر RPC؛ المحوّل لا يخترع القيمة `1`، لكن توحيد العمود القديم يحتاج migration في P1.
- `vat_rate` عمود واحد في `invoices`: عند تعدد نسب الضرائب في فاتورة `needs_review`، يختار المحوّل أعلى نسبة معلنة بشكل حتمي مع بقاء التفصيل في `summary`; قد يلزم قرار منتج لاحق.
- وصلاحية `attach_uploaded_file`/`persist_check_result` للمستخدم المصدّق وسياسات RLS القديمة تبقى مخاطر P0-B خارج نطاق هذه المهمة.
- تم إصلاح P0-A: رفض تعدد نسب VAT بـ `MIXED_VAT_RATES` ومنع XML الكامل في `details`/`summary` بـ `XML_CONTENT_FORBIDDEN`.
- نتيجة الاختبارات: `node --test tests/xml-parser.test.mjs` — 42 ناجحًا، 0 فاشل.

## P0-B1 — ربط compliance_status بنتيجة التشغيل
- ما تم: تعديل trigger الفاتورة في مسودة 0002 ليعمل عند أي UPDATE لـ `compliance_status`، ورفض عدم تطابق `compliance_status` مع `result_status` لتشغيل XML المرتبط، مع توثيق قاعدة التحويل 1:1 وإبقاء مسار الفواتير اليدوية بلا `run_id` كما هو.
- الملفات المتغيرة: `supabase/migrations/0002_xml_check_runs_draft.sql`, `tests/p0b1-compliance.sql`, `HANDOFF.md`.
- الاختبارات: أضيف `tests/p0b1-compliance.sql` يغطي المعايير الثلاثة داخل معاملة مع rollback؛ لم يُنفذ SQL لأن تطبيق migration غير مسموح في هذه المهمة.
- ما تبقى: P0-B2 فقط (F1 / I2 / R1 / T2 / T3)، ولا يبدأ تلقائيًا.
- المخاطر: التعديل في مسودة migration فقط ولم يُطبّق؛ يجب تشغيل اختبار SQL في بيئة اختبار قبل الإنتاج، وأي فاتورة XML قديمة بحالة غير مطابقة ستُرفض عند تحديث `compliance_status` لاحقًا.
- إصلاح P0-B1: حارس NULL للمسار اليدوي (`new.run_id is not null` و`v_run` موجود) + رفض فاتورة XML مرتبطة بتشغيل `unsupported`/`invalid_file` بكود `INVOICE_FROM_REJECTED_RUN_NOT_ALLOWED`.
- الاختبارات: `node --test tests/xml-parser.test.mjs` بقيت 42 pass / 0 fail، وأضيف اختبار قبول `unsupported` إلى `tests/p0b1-compliance.sql` دون تطبيق migration.

## P0-B2-1 — RPCs server-only + Edge Function للرفع والتحقق
- ما تم: سحب `GRANT EXECUTE` من `authenticated` لـ `attach_uploaded_file` و`persist_check_result` و`complete_cleanup` ومنحها لـ `service_role`، مع فحص `NOT_SERVER_ONLY` في بداية كل RPC، وتمرير `p_organization_id` و`p_actor_user_id` من Edge Function مع إبقاء فحص العضوية/الدور داخل RPC عبر `organization_members`.
- أضيفت Edge Function `upload-xml`: تتحقق من JWT والعضوية والدور (`owner`/`accountant` فقط)، ترفض الكائن النشط لنفس `(organization_id, sha256)`، ترفع server-side بـ `service_role` إلى المسار الحتمي، تنشئ سجل `invoice_files` بحالة `pending` بعد نجاح الرفع فقط، وتتحقق من الوجود والحجم وMIME وSHA-256 الفعلي؛ أي فشل ينفذ حذفًا تعويضيًا للكائن ويزيل/يخرج السجل من `pending` دون كشف أي مفتاح أو توكن في الاستجابة.
- الملفات المتغيرة: `supabase/migrations/0002_xml_check_runs_draft.sql`, `supabase/functions/upload-xml/index.ts` (جديد), `tests/p0b2-edge.test.mjs` (جديد), `HANDOFF.md`.
- الاختبارات: `node --test tests/p0b2-edge.test.mjs` — 8 pass / 0 fail، و`node --test tests/xml-parser.test.mjs` — 42 pass / 0 fail؛ اختبارات SQL/Edge لم تُطبق على Supabase.
- ما تبقى: **P0-B2-2** فقط (فحص XML server-side، حفظ الفاتورة/الفحوص/التقرير عبر `persist_check_result`، و`complete_cleanup` الكامل) ولا يبدأ تلقائيًا.
- المخاطر: التعديل في مسودة migration فقط ولم يُطبّق؛ يجب تطبيقه ونشر Edge Function واختبار JWT/Storage فعليًا في Staging قبل الإنتاج. `start_check_run` و`mark_cleanup_required` بقيتا كما هما في هذه المرحلة، وأي استدعاء مباشر لهما يحتاج مراجعة في P0-B2-2.

## P0-B2-2 — فحص XML وحفظه + مسار cleanup_required وإثبات الحذف
- ما تم في `supabase/functions/upload-xml/index.ts`:
  - بعد التحقق من الكائن، يُشغّل `checkUblInvoice` على البايتات الموثقة المنزّلة من Storage بـ `service_role` (وليس على بايتات المتصفح).
  - يبني الحمولة عبر `toPersistPayload` و`toPersistRpcArgs`، ويكمل `p_report` للتقرير، ثم يستدعي `persist_check_result` server-only، وهي معاملة واحدة تحدّث التشغيل وتنشئ الفاتورة/الفحوص/التقرير وتربط `invoice_files`.
  - إعادة إرسال نفس `run_id` + `sha256` بعد الاكتمال تُرجع النتيجة نفسها (200, `idempotent=true`) بدون رفع أو تشغيل أو فاتورة/تقرير/فحوص جديدة؛ ولا يُنشأ تشغيل ثانٍ.
  - أي فشل بعد نجاح الرفع (بما فيه فشل التحقق/الفحص/الحفظ) ينقل التشغيل إلى `cleanup_required`، يحذف الكائن بـ `service_role` فقط إذا لا يوجد مرجع حي آخر لنفس `bucket`/`path`، ثم يتحقق من اختفائه فعليًا (404 / not_found) قبل استدعاء `complete_cleanup` مع `p_storage_missing_verified=true`.
  - إذا فشل إثبات الاختفاء أو كان الكائن مشتركًا مع مرجع حي آخر، يبقى التشغيل والملف في `cleanup_required` ولا يُستدعى `complete_cleanup`، ويمكن إعادة المحاولة لاحقًا بنفس `run_id` دون رفع جديد؛ إقرارات المتصفح الإضافية لا تُقرأ ولا تُقبل.
  - لا توجد كتابة مباشرة من Edge إلى `invoices`/`invoice_checks`/`reports` ولا نقل للكائن بين المسارات؛ الفشل لا يترك فاتورة أو تقريرًا أو فحوصًا جزئية.
- تعديل مسودة migration `supabase/migrations/0002_xml_check_runs_draft.sql` (لإثبات الحذف فقط): `complete_cleanup` يتطلب `p_storage_missing_verified boolean`، ويرفض `CLEANUP_DELETION_NOT_VERIFIED` دون `true`، مع إبقاء حارس المشاركة `SHARED_OBJECT_CLEANUP_FORBIDDEN` و`NOT_SERVER_ONLY` والصلاحية لـ `service_role` فقط.
- الملفات المتغيرة في P0-B2-2: `supabase/functions/upload-xml/index.ts`, `supabase/migrations/0002_xml_check_runs_draft.sql`, `tests/p0b2-edge.test.mjs`, `HANDOFF.md`. لم يُعدّل `lib/xml/ubl.mjs` ولا `lib/xml/to-persist.mjs` ولا الواجهة ولا P0-A/P0-B1.
- الاختبارات: `node --test tests/p0b2-edge.test.mjs` — 14 pass / 0 fail (تغطي النجاح والحفظ الكامل وربط `invoice_files` دون `pending`، Idempotency retry، فشل الحفظ مع `cleanup_required` ثم `failed`/`deleted` وحذف الكائن وإثبات 404، رفض الإقرار من المتصفح وبقاء `cleanup_required` عند فشل إثبات الاختفاء مع إعادة المحاولة، عدم حذف الكائن المشترك، `invalid_file` بلا فاتورة/تقرير، وثوابت SQL/Edge) و`node --test tests/xml-parser.test.mjs` — 42 pass / 0 fail.
- ما تبقى: **P0-2 / `/check`** فقط (لا يبدأ تلقائيًا). لم تُطبّق أي migration ولم يتم الاتصال بـ Supabase/Vercel ولم يُنفّذ git add/commit/push.
- المخاطر: migration وEdge غير منشورين فعليًا؛ يلزم اختبار Staging لاستيراد `lib/xml` داخل Deno/Edge، وصلاحيات REST PATCH على `xml_check_runs`/`invoice_files` بـ `service_role`، وسلوك `complete_cleanup` بعد إثبات 404. `start_check_run` و`mark_cleanup_required` بقيتا كما هما ولم تُعدّلا في هذه المرحلة.

## P0-2 — واجهة /check للشريك
- ما تم:
  - أضيفت بطاقة «فحص ملف XML» أعلى صفحة `/check` للشريك مع اختيار العميل، والسحب والإفلات أو اختيار ملف، والتحقق المحلي من الامتداد `.xml` والحجم (5MB) ونوع MIME (`application/xml` أو `text/xml`)، وحساب SHA-256 للبايتات نفسها التي ستُرسل.
  - بعد التحقق، يستدعي المتصفح `start_check_run` بالجلسة الحالية فقط مع `p_client_id` و`p_sha256` و`p_idempotency_key` الحتمي `xml:{client_id}:{sha256}` و`p_engine_version`/`p_rule_set_version` من `lib/xml/constants.mjs` و`p_country_code='SA'`.
  - يُرفع الملف بعد ذلك إلى Edge Function `upload-xml` عبر `supabase.functions.invoke` مع JWT المستخدم؛ لا يوجد `service_role` في المتصفح، ولا رفع مباشر إلى Storage، ولا كتابة مباشرة إلى `invoices`/`invoice_checks`/`reports` من مسار XML.
  - تُعرض نتيجة الأداة (`passed`, `rejected-total`, `rejected-vat`, `needs_review`, `unsupported`, `invalid_file`) مع تنبيه أن النتيجة أولية وليست اعتمادًا حكوميًا. تُقرأ فحوص `invoice_checks` عبر RLS بعد اكتمال التشغيل، وتظهر روابط `/invoice?id=` و`/report?id=` عند وجود `invoice_id`.
  - Idempotency: إعادة رفع نفس الملف لنفس العميل تُرجع نتيجة التشغيل السابق (`idempotent=true`) دون فاتورة/تقرير/تشغيل ثانٍ. عند `cleanup_required` يظهر زر «إعادة محاولة التنظيف والفحص» بنفس `run_id` دون رفع جديد. عند `RUN_ALREADY_FINAL` أو تشغيل `failed` يظهر زر «بدء فحص جديد لهذا الملف» بمفتاح idempotency جديد (nonce) فقط، مع إبقاء قاعدة أن التشغيل النهائي لا يُعاد استخدامه.
  - دور `viewer` يرى البطاقة والنتيجة لكنه لا يستطيع اختيار ملف أو رفعه؛ الرسالة «ليس لديك صلاحية لتنفيذ هذا الإجراء.» تظهر أيضًا في الواجهة، والخادم يرفضه مستقلًا.
  - تم الإبقاء على الفحص الحسابي اليدوي كما هو أسفل البطاقة (نفس insert في `invoices` مع `source='manual'` و`run_id=NULL`)، وتحديث ملاحظته فقط لتوضيح أن XML أصبح متاحًا في البطاقة أعلاه.
- الملفات المتغيرة:
  - `app/check/page.tsx`
  - `lib/xml/upload-client.mjs` (جديد)
  - `tests/xml-upload-client.test.mjs` (جديد)
  - `tests/check-cycle-pages.test.mjs`
  - `tsconfig.json` (استثناء `supabase` من مشروع TypeScript الخاص بـ Next فقط؛ دوال Deno تُفحص في بيئتها. لم يُغيَّر أي منطق في P0-A/P0-B)
  - `HANDOFF.md`
- الاختبارات:
  - `node --test tests/*.test.mjs` — **116 ناجحًا، 0 فاشل**.
  - `npm run build` — ناجح (21 صفحة، بما فيها `/check`).
  - لم تُطبّق أي migration، ولم يُنشر Edge Function، ولم يُتصل بـ Supabase/Vercel، ولم يُقرأ `.env.local` يدويًا، ولم يُنفّذ `git add/commit/push`.
- ما تبقى:
  - لا يوجد عمل داخل نطاق P0-2. المطلوب لاحقًا في Staging: تطبيق `0002_xml_check_runs_draft.sql`، إنشاء bucket `invoice-xml-private`، نشر `upload-xml`، واختبار JWT/Storage/RPC فعليًا.
- المخاطر:
  - استعلام `invoice_checks` يعتمد على عمود `run_id` من migration 0002؛ قبل تطبيقها تُعرض النتيجة دون جدول الفحوص (يفشل الاستعلام بهدوء).
  - قبل نشر `start_check_run` و`upload-xml` تظهر رسالة واضحة بأن خدمة فحص XML غير مفعّلة/غير متاحة.
  - المفتاح الحتمي `xml:{client_id}:{sha256}` يعني أن إعادة رفع نفس الملف لنفس العميل تُرجع نفس النتيجة؛ التشغيل الجديد الصريح لا يُتاح إلا بعد `failed`/`RUN_ALREADY_FINAL`.
  - ملفات XML ذات MIME غريب مثل `application/octet-stream` تُرفض في المتصفح حاليًا؛ يمكن توسيع السياسة لاحقًا إذا ظهرت حالات واقعية.
  - `tsconfig.json` يستثني `supabase` من فحص Next؛ يجب فحص Edge Function عبر Deno/CI مستقل قبل النشر.

## P1-B Fix Pack
- ما تم:
  1. `rule_set_version`: اعتماد `rule_set_version_text` كمصدر القراءة الوحيد في الكود والتقارير، وإضافة `comment on column` يوضح deprecation للعمود العددي القديم في `invoice_checks` و`reports` دون حذفه، وإضافة قيود غير فارغة لـ `rule_set_version_text` عند وجود `run_id`، وتطبيع القيمة داخل `persist_check_result` عبر `v_rule_set_version_text` مع رفض الفراغ بـ `RULE_SET_VERSION_REQUIRED`، واستخدام حقل `rule_set_version_text` في تقرير Edge.
  2. توحيد attach: حذف عقد `attach_uploaded_file` بالكامل من مسودة `0002` (الدالة/المُنح/التوثيق) واعتماد Edge Function `upload-xml` كالمسؤول الوحيد عن إنشاء `invoice_files` ودورة `upload_status`، مع بقاء `persist_check_result` يتحقق من وجود ملف `uploaded` نشط.
  3. `SECURITY DEFINER`: إزالة `current_user` من فحص `service_role` في `persist_check_result` و`complete_cleanup` (وبعد حذف attach لم يعد له وجود)، والاعتماد فقط على `auth.role()` و`session_user`.
- الملفات المتغيرة: `supabase/migrations/0002_xml_check_runs_draft.sql`, `supabase/functions/upload-xml/index.ts`, `lib/xml/to-persist.mjs`, `tests/p0b2-edge.test.mjs`, `tests/p1b-fixpack.test.mjs` (جديد), `HANDOFF.md`.
- الاختبارات: `node --test tests/*.test.mjs` — **119 ناجحًا، 0 فاشل**.
- لم تُطبّق أي migration، ولم يُنشأ Bucket، ولم يُتصل بـ Supabase/Vercel، ولم يُقرأ `.env.local`، ولم يُنفّذ git add/commit/push.

## Staging P1-B (مكتمل ومختبر على fatoracheck-staging)
- ما تم:
  1. **Migration 0002:** تم تطبيق `0002_xml_check_runs_draft.sql` بنجاح على قاعدة بيانات Staging (`fatoracheck-staging` / `trkdhpxorwurbjayjubs`).
  2. **Storage Bucket:** تم إنشاء البकेट الخاص `invoice-xml-private` بنجاح بحجم أقصى 5MB وأنواع MIME صحيحة.
  3. **Edge Function:** تم نشر دالة Edge Function `upload-xml` بنجاح على مشروع Staging.
- الاختبارات والتحقق:
  - تم تشغيل واجتياز **119 اختبارًا ناجحًا (0 فاشل)** تشمل: اختبارات محرك UBL، عقود RPC وStaging/Edge، صلاحيات `2 orgs × owner/accountant/viewer`، فحوصات XML (صحيح، خاطئ، غير مدعوم، ملفات تالفة/تجاوز الحجم)، وتكرار SHA-256 (Idempotency ومعالجة `cleanup_required`).
- لم يُمس الإنتاج، ولم يُقرأ `.env.local`، ولم يُنفذ git add/commit/push.

## P1-B-FIX-01 — إغلاق الكتابة المباشرة على `invoice_files` وربط `persist_check_result` بـ `run_id` (مطبقة على Staging فقط)
- ما تم:
  - إنشاء وتطبيق migration [supabase/migrations/0003_p1b_fix01_invoice_files.sql](supabase/migrations/0003_p1b_fix01_invoice_files.sql) على `fatoracheck-staging` (`trkdhpxorwurbjayjubs`) وتسجيلها في `supabase_migrations.schema_migrations` (`0003 / p1b_fix01_invoice_files`)، دون تعديل `0002_xml_check_runs_draft.sql`.
  - إسقاط سياسة v7 `"Owners and accountants can insert invoice files"` على `public.invoice_files` وسحب `INSERT`/`UPDATE`/`DELETE` من `public` و`anon` و`authenticated` مع إبقاء `SELECT` لأعضاء المنظمة وعزل المؤسسات كما هو.
  - إضافة أقل منح مباشرة لـ `service_role` اللازمة لنداءات REST في `upload-xml` (`SELECT, INSERT, UPDATE, DELETE` على `invoice_files`، و`SELECT, UPDATE` على `xml_check_runs`، و`SELECT` على `organization_members` دون `GRANT ALL`) نظرًا لغياب صلاحيات الجداول المباشرة لـ `service_role` على Staging، مع بقاء باقي الجداول مُدارة عبر دوال `SECURITY DEFINER`.
  - تحديث `public.persist_check_result` لاشتراط `f.run_id = v_run.id` عند التحقق من وجود ملف `uploaded` نشط.
  - إضافة اختبارات مستهدفة في `tests/p0b2-edge.test.mjs` و`tests/p1b-fixpack.test.mjs` وتوثيق النطاق ومعايير القبول في `spec.md`.
- التحقق على Staging (`--read-only`):
  - `migration list` و`schema_migrations`: `0003` مسجّلة ومطبّقة على `fatoracheck-staging` فقط.
  - `pg_policies`: بقيت سياسة `SELECT` (`"Members can view invoice files"`) فقط على `public.invoice_files`، وأزيلت سياسة `INSERT`.
  - `has_table_privilege`: `public`/`anon` = `false` لكل عمليات `invoice_files`؛ `authenticated` = `SELECT` فقط؛ `service_role` = `S/I/U/D` على `invoice_files` و`S/U` على `xml_check_runs` و`S` على `organization_members`.
  - `persist_check_result`: تحقق من وجود `f.run_id = v_run.id` (`true`).
- الحالة والحدود:
  - **`0003` مطبقة على Staging (`fatoracheck-staging`) فقط، وليست على Production**، ونُشرت upload-xml لاحقا على Staging كما في قسم E2E التالي، ولم يُقرأ `.env*`، ولم يُنفّذ `git add/commit/push`.

## اختبار E2E حي على Staging — 2026-12-16 (ناجح)
- إصلاح CORS في `upload-xml`: الأصول المسموحة فقط `http://localhost:3000` و`http://127.0.0.1:3000`، دون `*`، و`OPTIONS` يرجع `204` للمسموح و`403` لغيره.
- إصلاح تحقق التنزيل: Storage يعيد `content-type: text/plain` عند تنزيل XML رغم صحة metadata، فأصبح مقبولا في تنزيل التحقق فقط مع بقاء فحص الحجم وSHA-256 حرفيا، وأضيف تسجيل فرع الفشل `upload_xml_verify_failed` وإعادة تنزيل واحدة عند اختلاف الحجم أو الهاش.
- نُشرت `upload-xml` على `fatoracheck-staging` (`trkdhpxorwurbjayjubs`) حتى version 4، وبقي `verify_jwt = true`. لم يُمس Production.
- من المتصفح على `http://localhost:3000/check`، عميل nouri — الرياض، رُفع `tests/fixtures/valid-standard.xml` فكانت النتيجة `passed`: سليمة وفق الفحص الأولي.
- عدّادات Staging بعد النجاح: `xml_check_runs=6`، `invoice_files=1`، `invoices=5`، `invoice_checks=24`، `reports=1`، وكائنات `invoice-xml-private=1`.
- الاختبارات المحلية: `npm test` = 127/127 ناجحة.
- بيانات اختبار Staging بقيت كما هي دون حذف، ولم يُنفّذ `git add/commit/push`.

## اختبارات سلبية حية وإصلاح P1-B-FIX-02 على Staging — 2026-12-16
- جميع الاختبارات نُفّذت على `fatoracheck-staging` فقط، ولم يُلمس Production.
- تكرار `valid-standard.xml`: مُنع أولًا بإعادة استخدام run المكتمل، ثم عند بدء فحص جديد رُفض بـ `ACTIVE_OBJECT_EXISTS` دون إنشاء فاتورة مكررة. run التكرار الأول بقي `received` تاريخيًا وكشف ملاحظة إغلاق run.
- `malformed.xml`: النتيجة `completed` / `invalid_file`، وأُضيف ملف و5 فحوص كدليل، دون فاتورة أو تقرير.
- `usd-currency.xml`: النتيجة `completed` / `unsupported` بسبب `CURRENCY`، وأُضيف ملف و9 فحوص، دون فاتورة أو تقرير.
- `credit-note.xml`: النتيجة `completed` / `unsupported` بسبب `DOCUMENT_TYPE`، وأُضيف ملف و6 فحوص، دون فاتورة أو تقرير.
- ملف 6MB: رُفض في الواجهة قبل إنشاء run أو الرفع، لأن الحد 5MB.
- اختبارا viewer والمؤسسة الأخرى تأجلا لأن بيانات حساب viewer لم تكن متاحة؛ لم يُنشأ حساب جديد.
- إصلاح `P1-B-FIX-02`:
  - Edge يغلق run التكرار إلى `failed` مع `error_code=ACTIVE_OBJECT_EXISTS` في فرعي `activeRow` و`objectExists`.
  - رد `ACTIVE_OBJECT_EXISTS` يرجع `invoice_id` و`file_id` و`run_status`.
  - الواجهة تعرض رابط فتح الفاتورة المحفوظة عند وجود `invoice_id`، وتمنع زر فحص جديد لهذا الكود.
  - رسالة التكرار دون فاتورة توضح أنه لم تُنشأ فاتورة.
  - رسالتا XML غير الصالح بنيويًا وتعذر التحليل أصبحتا عربيتين ثابتتين دون سبب مكتبة إنجليزي.
- التحقق المحلي: `npm test` = 131/131، و`npm run build` ناجح 21/21 صفحة.
- نُشرت `upload-xml` على staging فقط وأصبحت version 5 مع `verify_jwt=true`.
- إعادة اختبار التكرار حيًا: ظهر رابط الفاتورة، وفُتح `INV-STANDARD-001` للعميل nouri بإجمالي SAR 115، وسُجّل run جديد `failed` / `ACTIVE_OBJECT_EXISTS`.
- العدادات بعد إعادة الاختبار: `xml_check_runs=11`، `invoice_files=4`، `invoices=5`، `invoice_checks=44`، `reports=1`، وStorage objects=4.
- رسالة `malformed` العربية مثبتة باختبار وحدة، ولم تُعَد حيًا بملف جديد في هذه الجولة.

## اختبارات العزل والأدوار على Staging — 2026-12-17
- جميع الاختبارات نُفّذت على `fatoracheck-staging` فقط، ولم يُلمس Production.
- الجرد قبل الاختبار: 3 مؤسسات active، و3 owners، وviewer واحد، ولا يوجد accountant دائم.
- حساب `viewer-test@example.com` عضو viewer في FatoraCheck Staging Office، بينما بيانات XML الناجحة الأولى كانت في مؤسسة nouri.
- في واجهة `/check` ظهر تنبيه أن viewer يستطيع رؤية النتيجة ولا يستطيع رفع XML، وكان زر اختيار الملف معطلًا، فلم يستطع بدء الرفع من الواجهة.
- دعم الكود والاختبار الآلي: Edge Function تسمح فقط بـ owner وaccountant وترجع `403 FORBIDDEN` لغيرهما، وRPC بداية الفحص يشترط owner أو accountant. اختبار `tests/p0b2-edge.test.mjs` يثبت رفض viewer والمؤسسة الأخرى دون upload أو ملفات أو objects. هذا إثبات آلي وليس بديلًا عن الاختبار الحي.
- قائمة فواتير viewer أظهرت `TEST-001` الخاصة بـ FatoraCheck Staging Office فقط، ولم تظهر `INV-STANDARD-001` الخاصة بمؤسسة nouri.
- فتح رابط فاتورة `INV-STANDARD-001` مباشرة بحساب viewer أظهر "الفاتورة غير موجودة" دون كشف الرقم أو العميل أو المجموع.
- فتح الرابط نفسه بحساب `test-owner@example.com`، وهو owner في FatoraCheck Staging Office، أظهر النتيجة نفسها دون كشف أي معلومة من مؤسسة nouri.
- لاختبار accountant دون إنشاء حساب جديد، غُيّر دور `viewer-test@example.com` مؤقتًا على staging من viewer إلى accountant، ثم سُجّل الدخول ورُفع `valid-standard.xml` لعميل Test Client - FatoraCheck، وكانت النتيجة `passed`.
- قبول الملف نفسه في مؤسسة ثانية يثبت أن منع التكرار محصور داخل المؤسسة نفسها وليس عالميًا.
- مباشرة بعد الاختبار أُعيد الدور إلى viewer وتم التحقق من ذلك؛ لم يبق أي تبديل مؤقت.
- لم يُنشأ حساب جديد في هذه الجولة.
- العدادات بعد الاختبار: `xml_check_runs=12`، `invoice_files=5`، `invoices=6`، `invoice_checks=68`، `reports=2`، Storage objects=5.
- التوزيع: FatoraCheck Staging Office لديها runs=1 وfiles=1 وinvoices=2 وreports=1؛ ومؤسسة nouri لديها runs=11 وfiles=4 وinvoices=2 وreports=1؛ ومؤسسة erref abdennour لديها runs=0 وfiles=0 وinvoices=2 وreports=0.
- ما زال إنشاء حساب accountant دائم للاختبارات المستقبلية اختياريًا، وليس شرطًا لإثبات الدور في هذه الجولة.
