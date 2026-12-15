/**
 * Batch6 strings (Arabic): theme toggle, points search/sort,
 * onboarding demo project, project backup export/import.
 */

import type { EnBatch6 } from "./en-batch6";

export const arBatch6: { [K in keyof EnBatch6]: string } = {
  // Theme toggle (header)
  "theme.label": "المظهر",
  "theme.light": "فاتح",
  "theme.dark": "داكن",
  "theme.toLight": "التبديل إلى المظهر الفاتح (ضوء الشمس)",
  "theme.toDark": "التبديل إلى المظهر الداكن",

  // Points table search + sort
  "points.search": "بحث في النقاط",
  "points.searchPlaceholder": "الكود أو الوصف…",
  "points.sortBy": "الترتيب حسب {column}",
  "points.sortAsc": "تصاعدي",
  "points.sortDesc": "تنازلي",
  "points.matching": "{count} نقطة مطابقة",
  "points.noMatches": "لا توجد نقاط مطابقة لهذا البحث.",

  // Onboarding demo project
  "demo.title": "جرّب مشروعًا تجريبيًا",
  "demo.body":
    "ينشئ مشروعًا تجريبيًا موسومًا بوضوح على هذا الجهاز فقط — مجموعة بيانات واحدة بنقاط عيّنة يمكنك استكشافها ثم حذفها.",
  "demo.create": "إنشاء المشروع التجريبي",
  "demo.creating": "جارٍ إنشاء التجريبي…",
  "demo.badge": "تجريبي",
  "demo.projectName": "مشروع تجريبي (بيانات عيّنة)",
  "demo.projectDescription":
    "بيانات عيّنة أنشأها SURVEM للتجربة. آمن للحذف. [survem-demo]",
  "demo.datasetName": "رفع ميداني تجريبي",
  "demo.delete": "حذف المشروع التجريبي",
  "demo.deleteConfirm":
    "حذف هذا المشروع التجريبي وكل بياناته العيّنة من هذا الجهاز؟",
  "demo.deleted": "حُذف المشروع التجريبي.",
  "demo.open": "فتح المشروع التجريبي",

  // Project backup export/import
  "backup.title": "النسخ الاحتياطي للمشروع",
  "backup.body":
    "نزّل المشروع كاملًا (مجموعات البيانات والنقاط والسجلات) في ملف JSON واحد، أو استعد ملف نسخة احتياطية كمشروع جديد.",
  "backup.export": "تنزيل النسخة الاحتياطية (JSON)",
  "backup.exporting": "جارٍ تجهيز النسخة الاحتياطية…",
  "backup.import": "استعادة ملف نسخة احتياطية…",
  "backup.importing": "جارٍ استعادة النسخة الاحتياطية…",
  "backup.imported": "استُعيدت النسخة الاحتياطية كمشروع جديد «{name}».",
  "backup.exported": "نُزّلت النسخة الاحتياطية — SHA-256 {hash}",
  "backup.note":
    "الاستعادة تنشئ دائمًا مشروعًا جديدًا بمعرّفات جديدة؛ لا يُستبدل أي شيء موجود. البيانات الخاصة بالجهاز (صور الميدان ونقاط السحابة النقطية وحالة المزامنة/التدقيق) ليست في الملف.",
  "backup.adminOnly": "تنزيل النسخة الاحتياطية للمسؤول فقط.",
  // Batch6 data-layer messages
  "demo.pointDescription": "نقطة عيّنة تجريبية",
  "demo.sourceReference": "عيّنة SURVEM للتجربة",
  "error.demoDeleteAdmin": "حذف المشروع التجريبي يتطلب مسؤولًا في المشروع",
  "error.demoDeleteOnly":
    "يمكن حذف المشروع التجريبي فقط؛ المشاريع الحقيقية تُؤرشف",
  "error.backupExportAdmin":
    "تصدير النسخة الاحتياطية للمشروع يتطلب مسؤولًا في المشروع",
  "error.backupNotJson": "ملف النسخة الاحتياطية ليس JSON صالحًا",
  "error.backupNotObject": "يجب أن يكون ملف النسخة الاحتياطية كائن JSON",
  "error.backupMissingHash": "ملف النسخة الاحتياطية ينقصه البصمة/الجداول",
  "error.backupHashMismatch":
    "بصمة محتوى النسخة الاحتياطية غير مطابقة — الملف تالف أو معدّل",
  "error.backupDatasetForeign":
    "مجموعة بيانات في النسخة الاحتياطية تخص مشروعًا آخر",
  "error.backupTooLarge": "ملف النسخة الاحتياطية يتجاوز حد {count} بايت",
  "error.backupUnsupported":
    "صيغة/إصدار نسخة احتياطية غير مدعوم (المتوقع {format} v{version})",
  "error.backupProjectPrefix": "المشروع: {message}",
  "error.backupDatasetPrefix": "مجموعة البيانات: {message}",
  "error.backupPointPrefix": "النقطة: {message}",
  "error.backupRecordNoId": "{table} يحتوي سجلًا بلا معرّف UUID",
  "error.backupDuplicateId": "معرّف سجل مكرر {id} في النسخة الاحتياطية",
  "error.backupRecordForeign": "{table} يحتوي سجلًا من مشروع آخر",
  "error.backupRecordUnknownDataset":
    "{table} يحتوي سجلًا من مجموعة بيانات غير معروفة",
  "error.backupTableNotArray": "يجب أن يكون {table} مصفوفة",
};
