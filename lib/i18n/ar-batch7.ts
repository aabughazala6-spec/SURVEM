/**
 * Batch7 strings (Arabic): least-squares traverse adjustment.
 * Same keys as en-batch7.ts — enforced by the Messages type.
 */
import type { enBatch7 } from "./en-batch7";

export const arBatch7: { [K in keyof typeof enBatch7]: string } = {
  // طريقة ضبط الترافيرس (الدفعة 7)
  "trav.method": "طريقة الضبط",
  "trav.method.compass": "البوصلة (Bowditch)",
  "trav.method.leastSquares": "المربعات الصغرى (موزونة)",
  "trav.lsqSigmaAngle": "انحراف الزاوية σ (ثوانٍ قوسية)",
  "trav.lsqSigmaDistanceMm": "انحراف المسافة — الحد الثابت (مم)",
  "trav.lsqSigmaDistancePpm": "انحراف المسافة — الحد النسبي (ppm)",
  "trav.lsqNote":
    "ضبط بارامتري موزون: محطتا البداية والإغلاق ثابتتان؛ والزوايا والمسافات وسمت البداية أرصاد موزونة بهذه الانحرافات (انحراف المسافة = √(مم² + (ppm·d)²)).",
  "trav.resultMetaLsq":
    "CRS {crs} • إصدار مجموعة البيانات {version} • ضبط بالمربعات الصغرى • حُسب {time}",
  "trav.lsqTitle": "إحصاءات المربعات الصغرى",
  "trav.lsqChiSquare":
    "اختبار χ²: القيمة {value} مقابل الحرجة {critical} عند {dof} درجة حرية (α = 0.05)",
  "trav.lsqPass":
    "نجح الاختبار الشامل — البواقي متسقة مع الانحرافات المعلنة.",
  "trav.lsqFail":
    "فشل الاختبار الشامل — البواقي أكبر مما تفسره الانحرافات المعلنة؛ تحقق من خطأ جسيم أو انحرافات مُقلَّلة قبل التطبيق.",
  "trav.lsqSigma0":
    "σ₀̂ = {value} • قيمة p ‏{p} • {observations} رصدًا، {unknowns} مجهولًا",
  "trav.lsqResidualsCaption": "بواقي الأرصاد (المرصود − المضبوط)",
  "trav.lsqObservation": "الرصد",
  "trav.lsqResidual": "الباقي",
  "trav.lsqSigma": "الانحراف σ",
  "trav.lsqStandardized": "المُعيَّر",
  "trav.lsqKind.angle": "زاوية عند {station}",
  "trav.lsqKind.azimuth": "سمت {station} ← {to}",
  "trav.lsqKind.distance": "مسافة {station} ← {to}",
  "trav.lsqOutlier": "قيمة شاذة مشتبه بها",

  // أخطاء المربعات الصغرى المسماة (الدفعة 7)
  "error.travLsqSigmasFinite": "انحرافات المربعات الصغرى يجب أن تكون أعدادًا منتهية",
  "error.travLsqAngleSigmaPositive": "انحراف زاوية المربعات الصغرى يجب أن يكون موجبًا",
  "error.travLsqDistanceSigmaPositive":
    "انحراف مسافة المربعات الصغرى يجب أن يكون موجبًا (مم و/أو ppm)",
  "error.travLsqSingular":
    "مصفوفة المعادلات الطبيعية للمربعات الصغرى مفردة — هندسة الترافيرس لا تحدد المحطات",
  "error.travLsqCoincident":
    "واجه ضبط المربعات الصغرى محطات منطبقة — الهندسة لا تحدد المحطات",
  "error.travLsqNoConverge": "لم يتقارب ضبط المربعات الصغرى",
  "error.travLsqTooManyLegs":
    "ضبط المربعات الصغرى يدعم {max} ضلعًا كحد أقصى — استخدم طريقة البوصلة للترافيرسات الأطول",
  "error.travLsqFieldRequired": "{field} مطلوب",
  "error.travLsqFieldNumber": "{field} يجب أن يكون رقمًا",
  "error.syncTraverseLsqHeld":
    "قيد CHECK لطريقة الضبط في السحابة لا يعرف المربعات الصغرى بعد (لم تُطبَّق الهجرة 0016 — خطوة المالك)؛ يبقى هذا {what} معلقًا محليًا حتى توسّع 0016 قيد السحابة",
};
