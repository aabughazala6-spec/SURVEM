/**
 * Arabic basemap messages — SURVEM-PS-19 (D-264).
 * Glossary: خريطة أساس / قمر صناعي / شوارع / خارجي (طبيعة) /
 * إسناد. Western digits everywhere (D-127). The Esri
 * attribution text itself is never translated (D-256).
 */
export const arBasemap = {
  "basemap.toggle": "خريطة أساس Esri",
  "basemap.layer": "طبقة خريطة الأساس",
  "basemap.layer.imagery": "قمر صناعي",
  "basemap.layer.streets": "شوارع",
  "basemap.layer.outdoor": "خارجي/طبيعة",
  "basemap.privacyTitle": "قبل تشغيل خريطة الأساس",
  "basemap.privacyBody":
    "بلاطات الخريطة تُطلب من Esri عبر الشبكة، فمنطقة الشغل ووقت المشاهدة بيظهروا لـ Esri. الخريطة متصلة فقط: SURVEM لا يخزّن البلاطات أبدًا، لكن ذاكرة المتصفح المؤقتة (HTTP cache) قد تحتفظ بها لفترة قصيرة. النقاط والإحداثيات المخزّنة لا تتغير.",
  "basemap.privacyConfirm": "فاهم — شغّل",
  "basemap.privacyCancel": "خلّيها مقفولة",
  "basemap.accuracyNote":
    "سياق بصري فقط: الصورة قد تكون قديمة أو منزاحة أمتارًا. لا تقيس ولا تلتقط إحداثيات من خريطة الأساس أبدًا.",
  "basemap.unavailableNoKey":
    "خريطة الأساس غير متاحة: لا يوجد مفتاح Esri API مضبوط (NEXT_PUBLIC_ESRI_API_KEY). خريطة الشبكة شغالة عادي.",
  "basemap.blockedEgypt1907":
    "خريطة الأساس ممنوعة على مجموعات Egypt 1907 لحد إثبات الأرض من المالك (D-99/D-260): صورة قمر صناعي تحت إحداثيات غير متحقق منها هتضلّل.",
  "basemap.crsUndeclared":
    "خريطة الأساس غير متاحة: المجموعة دي بلا CRS معلَن، فمش ممكن نحط نقاطها على الأرض.",
  "basemap.loadError":
    "تعذّر تحميل بلاطات خريطة الأساس (شبكة أو مفتاح). بنعرض الشبكة بدلها.",
  "basemap.retry": "إعادة محاولة البلاطات",
  "basemap.loading": "جاري تحميل بلاطات خريطة الأساس…",
  "basemap.attributionLabel": "إسناد خريطة الأساس",
  "basemap.privacyShow": "الخصوصية",
  "basemap.privacyClose": "إغلاق",
  "basemap.privacyRevoke": "سحب الإقرار وإيقاف الخريطة",
  "basemap.maxZoom":
    "وصلت لأقصى تكبير لخريطة الأساس: تفاصيل الصورة لا تزيد بعد المستوى ده.",
  "basemap.partialError":
    "بعض بلاطات خريطة الأساس لم تصل؛ بنعرض اللي وصل فوق الشبكة.",
} as const;
