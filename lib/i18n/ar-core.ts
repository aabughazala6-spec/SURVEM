/**
 * Arabic message dictionary — SURVEM-PS-11 (D-124, D-129, D-134).
 *
 * Simplified professional MSA with familiar surveying terms. Typed
 * as `Messages` (the English reference key set), so a missing or
 * extra key fails `tsc` (FR-04).
 *
 * Glossary (D-129, owner-approved 2026-12-14; wording review is
 * P-04): descriptive terms are translated, standard names stay
 * Latin — CRS, DXF, KML, CSV, UTM, EPSG, WGS84, COGO, QA/QC.
 * Dataset = مجموعة بيانات · Traverse = ترافيرس ·
 * Misclosure = خطأ الإغلاق · Backsight = الرصد الخلفي ·
 * Azimuth = الأزيموث · Archived = مؤرشف · Sync = مزامنة ·
 * Audit = سجل التدقيق · Observation = رصد · Point = نقطة ·
 * Project = مشروع · Easting = الإحداثي الشرقي ·
 * Northing = الإحداثي الشمالي · Elevation = المنسوب.
 *
 * Digits are Western (0-9) everywhere (D-127), including inside
 * Arabic sentences; engineering values are additionally isolated
 * LTR at render time (D-126).
 */

import type { EnCore } from "./en-core";

export const arCore: { [K in keyof EnCore]: string } = {
  // App chrome / metadata / home
  "app.title": "SURVEM",
  "app.description":
    "منصة هندسة المساحة — أساس المشاريع ومجموعات البيانات المتعددة (SURVEM-PS-01).",
  "header.projects": "المشاريع",
  "header.language": "اللغة",
  "home.tagline": "منصة هندسة المساحة — قيد التطوير.",
  "home.goProjects": "الذهاب إلى المشاريع",
  "header.dashboard": "لوحة التحكم",
  "dashboard.title": "لوحة التحكم",
  "dashboard.greeting": "أهلًا بك في SURVEM",
  "dashboard.projects": "المشاريع",
  "dashboard.datasets": "مجموعات البيانات",
  "dashboard.points": "النقاط",
  "dashboard.archived": "{count} مؤرشف",
  "dashboard.archivedCounts":
    "المؤرشف (غير محسوب أعلاه): {projects} مشروع، {datasets} مجموعة بيانات، {points} نقطة.",
  "dashboard.loading": "جارٍ التحميل…",
  "dashboard.loadError": "تعذّر تحميل لوحة التحكم من هذا الجهاز.",
  "dashboard.retry": "إعادة المحاولة",
  "dashboard.syncChecking": "جارٍ التحقق من حالة المزامنة…",
  "dashboard.recent": "أحدث المشاريع",
  "dashboard.noProjects": "لا توجد مشاريع بعد — أنشئ أول مشروع.",
  "dashboard.newProject": "مشروع جديد",
  "dashboard.openField": "الميدان",
  "dashboard.sync": "المزامنة السحابية",
  "dashboard.syncNotConfigured": "السحابة غير مهيأة في هذه البيئة؛ العمل المحلي يستمر.",
  "dashboard.syncSignedOut": "سجّل الدخول للمزامنة مع السحابة؛ العمل المحلي يستمر.",
  "dashboard.syncPending": "{count} تغيير بانتظار المزامنة.",
  "dashboard.syncUpToDate": "لا تغييرات بانتظار المزامنة على هذا الجهاز.",

  // Shared words
  "common.errorTitle": "حدث خطأ ما",
  "common.errorBody":
    "تعذّر عرض هذه الصفحة. عملك المحفوظ على هذا الجهاز لم يتغيّر بسبب هذا الخطأ.",
  "common.errorRetry": "حاول مرة أخرى",
  "common.notFoundTitle": "الصفحة غير موجودة",
  "common.notFoundBody": "الصفحة التي طلبتها غير موجودة أو ربما نُقلت.",
  "common.goDashboard": "الذهاب إلى لوحة التحكم",
  "common.cancel": "إلغاء",
  "common.save": "حفظ",
  "common.saveChanges": "حفظ التغييرات",
  "common.saving": "جارٍ الحفظ…",
  "common.creating": "جارٍ الإنشاء…",
  "common.edit": "تعديل",
  "common.archive": "أرشفة",
  "common.unarchive": "إلغاء الأرشفة",
  "common.description": "الوصف",
  "common.descriptionOptional": "الوصف (اختياري)",
  "common.owner": "المالك",
  "common.ownerOptional": "المالك (اختياري)",
  "common.ownerLabel": "المالك:",
  "common.type": "النوع",
  "common.crs": "CRS",
  "common.code": "الكود",
  "common.easting": "الإحداثي الشرقي",
  "common.northing": "الإحداثي الشمالي",
  "common.elevation": "المنسوب",
  "common.elevationM": "المنسوب (م)",
  "common.heightKind": "نوع الارتفاع",
  "common.accuracy": "الدقة",
  "common.origin": "المنشأ",
  "common.status": "الحالة",
  "common.actions": "الإجراءات",
  "common.fix": "التثبيت",
  "common.sigmaE": "σE",
  "common.sigmaN": "σN",
  "common.sigmaH": "σH",
  "common.couldNotOpenProject": "تعذر فتح هذا المشروع: {error}",
  "common.backToProjects": "عودة إلى المشاريع",
  "common.loadingProject": "جارٍ تحميل المشروع…",
  "common.noProjectSelected": "لم يتم اختيار مشروع.",
  "common.loadingDatasets": "جارٍ تحميل مجموعات البيانات…",
  "common.pointsFrozenNote":
    "هذا المشروع أو مجموعة البيانات مؤرشف — تغييرات النقاط مجمّدة حتى إلغاء الأرشفة.",

  // Lifecycle statuses
  "common.status.draft": "مسودة",
  "common.status.active": "نشط",
  "common.status.archived": "مؤرشف",

  // Dataset types
  "common.datasetType.field": "رفع ميداني",
  "common.datasetType.design": "تصميم",
  "common.datasetType.as-built": "كما نُفّذ",
  "common.datasetType.imported": "مستورد (مكتبي)",
  "common.datasetTypeShort.field": "رفع ميداني",
  "common.datasetTypeShort.design": "تصميم",
  "common.datasetTypeShort.as-built": "كما نُفّذ",
  "common.datasetTypeShort.imported": "مستورد",

  // Height kinds
  "common.heightKindValue.orthometric": "أرثومتري",
  "common.heightKindValue.ellipsoidal": "إهليجي",
  "common.heightKindValue.unknown": "غير معروف",
  "common.heightKindRaw.orthometric": "أرثومتري",
  "common.heightKindRaw.ellipsoidal": "إهليجي",
  "common.heightKindRaw.unknown": "غير معروف",

  // Point origins
  "common.originValue.manual": "يدوي",
  "common.originValue.imported": "مستورد",
  "common.originValue.derived": "مشتق",
  "common.originValue.adjusted": "معدَّل",

  // Observation methods
  "common.method.total-station": "محطة شاملة",
  "common.method.gnss": "GNSS",
  "common.method.level": "ميزان",
  "common.method.manual": "يدوي",
  "common.method.other": "أخرى",
  "common.sourceKind.manual": "يدوي",
  "common.sourceKind.csv-import": "استيراد CSV",
  "common.sourceKind.design-file": "ملف تصميم",
  "common.sourceKind.field": "ميداني",
  "common.sourceKind.total-station": "محطة شاملة",

  // Auth
  "auth.notConfigured": "المصادقة غير مهيأة — وضع محلي فقط",
  "auth.notConfiguredTitle":
    "عيّن NEXT_PUBLIC_SUPABASE_URL وNEXT_PUBLIC_SUPABASE_ANON_KEY لتفعيل تسجيل الدخول (راجع README — لا تحفظ المفاتيح في الكود أبدًا).",
  "auth.checkingSession": "جارٍ التحقق من الجلسة…",
  "auth.signOut": "تسجيل الخروج",
  "auth.signIn": "تسجيل الدخول",
  "auth.email": "البريد الإلكتروني",
  "auth.password": "كلمة المرور",
  "auth.signingIn": "جارٍ تسجيل الدخول…",
  "auth.creatingAccount": "جارٍ إنشاء الحساب…",
  "auth.createAccount": "إنشاء حساب",
  "auth.createInstead": "إنشاء حساب بدلًا من ذلك",
  "auth.signInInstead": "تسجيل الدخول بدلًا من ذلك",
  // Batch 4: password reset + sign-out local-data lock
  "auth.forgotPassword": "نسيت كلمة المرور؟",
  "auth.sendResetLink": "إرسال رابط إعادة التعيين",
  "auth.sendingResetLink": "جارٍ الإرسال…",
  "auth.resetLinkSent":
    "إذا وُجد حساب للبريد {email}، فستصلك رسالة فيها رابط إعادة تعيين كلمة المرور. تحقق من البريد الوارد (وغير المرغوب فيه).",
  "auth.backToSignIn": "عودة إلى تسجيل الدخول",
  "auth.resetTitle": "تعيين كلمة مرور جديدة",
  "auth.newPassword": "كلمة المرور الجديدة",
  "auth.confirmPassword": "تأكيد كلمة المرور الجديدة",
  "auth.passwordMismatch": "كلمتا المرور غير متطابقتين.",
  "auth.updatePassword": "تحديث كلمة المرور",
  "auth.updatingPassword": "جارٍ التحديث…",
  "auth.passwordUpdated":
    "تم تحديث كلمة المرور. أنت مسجّل الدخول الآن — تابع إلى التطبيق.",
  "auth.resetLinkInvalid":
    "رابط إعادة التعيين هذا غير صالح أو منتهي الصلاحية. اطلب رابطًا جديدًا من نموذج تسجيل الدخول.",
  "auth.resetChecking": "جارٍ التحقق من رابط إعادة التعيين…",
  "auth.goHome": "الذهاب إلى التطبيق",
  "auth.signOutPendingWarning":
    "لديك {count} تغيير غير مُزامَن على هذا الجهاز. تسجيل الخروج يمسح النسخة المحلية، وستضيع تلك التغييرات نهائيًا. زامِن أولًا إذا كنت تحتاجها.",
  "auth.signOutEraseWarning":
    "تسجيل الخروج يمسح النسخة المحلية من بياناتك على هذا الجهاز. البيانات المُزامَنة ستُنزَّل مجددًا عند تسجيل الدخول مرة أخرى.",
  "auth.signOutAndErase": "تسجيل الخروج والمسح",
  "auth.signingOut": "جارٍ تسجيل الخروج…",
  "auth.staySignedIn": "البقاء مسجّلًا",
  "auth.signOutCheckFailed":
    "تعذر التحقق من التغييرات غير المُزامَنة، فأُوقف تسجيل الخروج. حاول مرة أخرى.",
  "auth.signOutWipeFailed":
    "تعذر مسح البيانات المحلية، فما زلت مسجّلًا الدخول. لم يُسجَّل الخروج — حاول مرة أخرى.",

  // Projects list + create form
  "projects.title": "المشاريع",
  "projects.loading": "جارٍ تحميل المشاريع…",
  "projects.empty": "لا توجد مشاريع بعد — أنشئ أول مشروع أعلاه.",
  "projects.meta": "الحالة: {status} — أُنشئ في {date}",
  "projects.new": "مشروع جديد",
  "projects.name": "اسم المشروع",
  "projects.nameRequired": "اسم المشروع مطلوب.",
  "projects.create": "إنشاء مشروع",

  // Project overview
  "overview.title": "نظرة عامة على المشروع",
  "overview.meta":
    "الحالة: {status} — أُنشئ في {created} — آخر تحديث {updated}",
  "overview.archiveProject": "أرشفة المشروع",
  "overview.unarchiveProject": "إلغاء أرشفة المشروع",
  "overview.datasets": "مجموعات البيانات",
  "overview.noDatasetsPrefix": "لا توجد مجموعات بيانات في هذا المشروع بعد. ",
  "overview.createFirstDataset": "أنشئ أول مجموعة بيانات",
  "overview.noDatasetsSuffix": ".",
  "overview.counts":
    "{total} مجموعة بيانات: {draft} مسودة، {active} نشطة، {archived} مؤرشفة.",
  "overview.datasetMeta": "— {type} — {status} — v{version}",
  "overview.openRegistry": "فتح سجل مجموعات البيانات",
  "overview.editProject": "تعديل المشروع",
  "overview.archivedNote":
    "هذا المشروع مؤرشف — ألغِ أرشفته قبل التعديل (FR-03).",

  // Dataset registry + create/edit forms
  "datasets.title": "مجموعات البيانات",
  "datasets.rowMeta": "{type} — {status} — v{version}",
  "datasets.createdOn": "— أُنشئت في {date}",
  "datasets.crsLine": "CRS: {crs}",
  "datasets.crsNotDeclared": "غير معلن — لا يمكن إضافة نقاط بعد (FR-09)",
  "datasets.name": "اسم مجموعة البيانات",
  "datasets.nameRequired": "اسم مجموعة البيانات مطلوب.",
  "datasets.unknownCrs": "تم اختيار CRS غير معروف.",
  "datasets.noCrsYet": "لا يوجد CRS بعد",
  "datasets.crsFrozen":
    "CRS: {crs} — مجمّد طالما تحتوي مجموعة البيانات على نقاط.",
  "datasets.projectArchivedNote":
    "المشروع مؤرشف — تغييرات مجموعات البيانات مجمّدة حتى إلغاء أرشفته.",
  "datasets.archivedNote":
    "مؤرشفة — بياناتها محفوظة، لكن لا يمكن اختيارها كمجموعة البيانات النشطة.",
  "datasets.empty":
    "لا توجد مجموعات بيانات في هذا المشروع بعد — أنشئ أول مجموعة بالنموذج أعلاه.",
  "datasets.new": "مجموعة بيانات جديدة",
  "datasets.createArchivedNote":
    "هذا المشروع مؤرشف — ألغِ أرشفته لإنشاء مجموعات بيانات.",
  "datasets.crsHelp":
    "لا يمكن إضافة النقاط إلا بعد إعلان CRS (FR-09)؛ ومجموعة البيانات بدونه يمكنها الحصول عليه لاحقًا من السجل.",
  "datasets.create": "إنشاء مجموعة البيانات",

  // Dataset switcher
  "switcher.selectProjectFirst":
    "اختر مشروعًا أولًا — يظهر مبدّل مجموعة البيانات بمجرد تفعيل مشروع.",
  "switcher.label": "مجموعة البيانات",
  "switcher.select": "اختر مجموعة بيانات",
  "switcher.help":
    "يعرض المبدّل الاسم والنوع والحالة والإصدار لكل مجموعة بيانات (FR-06). يمكن فتح مجموعات البيانات المؤرشفة لتقييم QA/QC والقراءة؛ وتبقى كتاباتها مجمّدة.",
  "switcher.option": "{name} — {type} — {status} — v{version}",
  "switcher.optionArchived": "{base} (مؤرشفة)",

  // Dataset workspace shell
  "workspace.title": "مساحة عمل مجموعة البيانات",
  "workspace.couldNotOpen": "تعذر فتح مجموعة البيانات هذه: {error}",
  "workspace.backToRegistry": "عودة إلى سجل مجموعات البيانات",
  "workspace.loading": "جارٍ تحميل مجموعة البيانات…",
  "workspace.noneSelected": "لم يتم اختيار مجموعة بيانات.",
  "workspace.meta": "النوع: {type} — الحالة: {status} — الإصدار: v{version}",
  "workspace.sourceLabel": "— المصدر:",
  "workspace.createdOn": "— أُنشئت في {date}",
  "workspace.scopeNote":
    "كل عملية هنا تعمل على مجموعة البيانات هذه فقط (معزولة بمجموعة البيانات بالبناء، FR-07). لا يجوز تشغيل أي عملية خاصة بمجموعة بيانات من مسار دون datasetId صريح (§6.1).",
  "workspace.tabsLabel": "أقسام مساحة عمل مجموعة البيانات",
  "workspace.tab.overview": "نظرة عامة",
  "workspace.tab.map": "الخريطة",
  "workspace.tab.transfer": "الاستيراد والتصدير",
  "workspace.tab.compute": "الحسابات",
  "workspace.tab.qa": "الجودة",
  "workspace.tab.terrain": "التضاريس والحجوم",
  "workspace.tab.review": "المراجعة والتقارير",
  "workspace.tab.assistant": "المساعد",
  "workspace.tabLoading": "جارٍ تحميل القسم…",

  // Points table + create/edit forms
  "points.title": "النقاط",
  "points.showArchived": "إظهار المؤرشفة",
  "points.loading": "جارٍ تحميل النقاط…",
  "points.empty": "لا توجد نقاط بعد في مجموعة البيانات هذه.",
  "points.selected": "محددة",
  "points.select": "اختيار",
  "points.selectAria": "اختيار النقطة {code}",
  "points.editAria": "تعديل النقطة {code}",
  "points.archiveAria": "أرشفة النقطة {code}",
  "points.unarchiveAria": "إلغاء أرشفة النقطة {code}",
  "points.previous": "السابق",
  "points.next": "التالي",
  "points.page": "الصفحة {page} — {size} في الصفحة",
  "points.new": "نقطة جديدة",
  "points.crsReadOnly":
    "CRS: {id} — {name} (للقراءة فقط؛ تسجل النقاط CRS الخاص بمجموعة البيانات)",
  "points.noCrsNote":
    "مجموعة البيانات هذه ليس لها CRS معلن — أعلنه قبل إضافة النقاط (FR-09).",
  "points.elevationOptional": "المنسوب (م، اختياري)",
  "points.accuracyLegend": "الدقة كما سُجلت (اختياري، بالمتر)",
  "points.add": "إضافة نقطة",
  "points.adding": "جارٍ الإضافة…",
  "points.createdNotice": "أُنشئت النقطة {code}.",
  "points.noActiveDatasetCrs": "لا توجد مجموعة بيانات نشطة ذات CRS معلن.",
  "points.fieldRequired": "{field} مطلوب.",
  "points.fieldMustBeNumber": "يجب أن يكون {field} رقمًا.",
  "points.editTitle": "تعديل النقطة {code}",
  "points.editNote":
    "CRS والمنشأ غير قابلين للتعديل؛ تتغير الحالة عبر الأرشفة/إلغاء الأرشفة في الجدول.",
  "points.eastingNorthingRequired": "الإحداثيان الشرقي والشمالي مطلوبان.",

  // Observations
  "obs.title": "الأرصاد",
  "obs.intro":
    "أدلة قياس خام: الأرصاد لا تُعدَّل أبدًا — التصحيح رصد جديد. الأرشفة/إلغاء الأرشفة هما التغيير الوحيد.",
  "obs.showingForPoint": "عرض أرصاد النقطة {code}.",
  "obs.showingForDataset": "عرض أرصاد مجموعة البيانات هذه.",
  "obs.showAll": "عرض كل أرصاد مجموعة البيانات",
  "obs.showOnlyPoint": "عرض النقطة {code} فقط",
  "obs.frozenNote":
    "هذا المشروع أو مجموعة البيانات مؤرشف — تغييرات الأرصاد مجمّدة حتى إلغاء الأرشفة.",
  "obs.empty": "لا توجد أرصاد بعد في هذا النطاق.",
  "obs.archiveAria": "أرشفة رصد {code}",
  "obs.unarchiveAria": "إلغاء أرشفة رصد {code}",
  "obs.first100": "عرض أول 100 رصد في هذا النطاق.",
  "obs.new": "رصد جديد",
  "obs.linkedNote":
    "مرتبط بالنقطة {code} (كود الهدف معبأ مسبقًا أدناه — عدّله إذا اختلف كود الميدان).",
  "obs.targetCode": "كود الهدف",
  "obs.instrument": "الجهاز",
  "obs.method": "الطريقة",
  "obs.measuredAt": "وقت القياس",
  "obs.valuesLabel": "القيم (أزواج name=value مفصولة بفواصل)",
  "obs.valuesPlaceholder": "hzAngle=123.456, vAngle=89.123, slopeDist=45.67",
  "obs.notesOptional": "ملاحظات (اختياري)",
  "obs.add": "إضافة رصد",
  "obs.recording": "جارٍ التسجيل…",
  "obs.recordedNotice": "سُجل رصد لـ {code}.",
  "obs.noActiveDataset": "لا توجد مجموعة بيانات نشطة.",
  "obs.valuesRequiredPair": "القيم مطلوبة (زوج name=value واحد على الأقل).",
  "obs.valuesPairError":
    'يجب أن تكون القيم أزواج name=value مفصولة بفواصل — "{pair}" لا يحتوي على "=".',
  "obs.valuesFinite": "يجب أن تكون قيمة {name} رقمًا منتهيًا.",
  "obs.measuredAtInvalid": "يجب أن يكون وقت القياس تاريخًا ووقتًا صالحين.",
  "obs.valuesRequired": "القيم مطلوبة.",
  "common.role.admin": "مسؤول",
  "common.role.engineer": "مهندس",
  "common.role.field": "ميداني",
  "common.entity.projects": "المشاريع",
  "common.entity.datasets": "مجموعات البيانات",
  "common.entity.memberships": "العضويات",
  "common.entity.points": "النقاط",
  "common.entity.observations": "الأرصاد",
  "common.entity.imports": "الاستيرادات",
  "common.entity.traverses": "المضلعات المساحية",
  "common.entity.levelingRuns": "تشغيلات الميزانية",
  "common.entity.qaRuns": "تشغيلات QA",
  "common.entity.qaIssues": "مشاكل QA",
  "common.entity.exports": "التصديرات",
  "common.entity.reports": "التقارير",
  "common.entity.reviewRecords": "سجلات المراجعة",
  "common.entity.auditLog": "سجل التدقيق",
  "common.entity.aiUsage": "استخدام الذكاء الاصطناعي",
  "common.entity.aiProjectSettings": "إعدادات الذكاء الاصطناعي",
  "common.validationStatus.reference-validated": "مُتحقق مرجعيًا",
  "common.validationStatus.ground-truth-validated": "مُتحقق أرضيًا",
  "common.validationStatus.unvalidated": "غير مُتحقق منه",
};
