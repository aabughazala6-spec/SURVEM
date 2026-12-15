/**
 * Arabic review/approval messages — SURVEM-PS-14 (D-177).
 * Western digits everywhere (D-127).
 */
import type { EnReview } from "./en-review";

export const arReview: { [K in keyof EnReview]: string } = {
  "review.title": "المراجعة والاعتماد",
  "sync.reviewRecordsTableMissing": "جدول سجلات المراجعة السحابي لسه مش موجود (هجرة 0007 ما اتطبقتش): المزامنة هتكمل لباقي السجلات، وقرارات المراجعة هتفضل معلّقة لحد ما 0007 تتطبق.",
  "review.loading": "جارٍ تحميل حالة المراجعة…",
  "review.fieldNote":
    "عضو الميدان يقدر يقرأ حالة المراجعة والسجل؛ التقديم والقرار للأدمن والمهندس بس.",
  "review.working": "جارٍ العمل…",
  "review.status.draft": "مسودة — لم تُقدَّم",
  "review.status.submitted": "مقدَّمة — بانتظار القرار",
  "review.status.approved": "معتمدة",
  "review.status.rejected": "مرفوضة",
  "review.stateSummary":
    "الحالة: {status} • إصدار مجموعة البيانات {version}",
  "review.previousVersion":
    "آخر قرار على إصدار سابق {recordVersion}؛ الإصدار الحالي {version} — الاعتماد لا يغطي البيانات الحالية.",
  "review.approvedSummary":
    "اعتمدها {by} في {when} على إصدار {version} • حكم QA {verdict}",
  "review.selfApprovalMark": "اعتماد ذاتي (المعتمِد الوحيد، معلَن)",
  "review.passWithWarningsMark":
    "اعتُمدت مع حكم QA ناجح بتحذيرات (معلَن)",
  "review.submittedSummary":
    "قدّمها {by} في {when} على إصدار {version}",
  "review.rejectedSummary":
    "رفضها {by} في {when} على إصدار {version}",
  "review.reason": "السبب: {reason}",
  "review.comment": "تعليق: {comment}",
  "review.qaGate": "بوابة QA (آخر تشغيل على الإصدار ده): {verdict}",
  "review.qaGateNone":
    "بوابة QA: لا يوجد تشغيل QA مخزَّن على الإصدار ده — الاعتماد ممنوع لحد ما QA يشتغل على الإصدار ده.",
  "review.qaGateFail":
    "بوابة QA: آخر حكم راسب — الاعتماد ممنوع لحد ما QA ينجح.",
  "review.archivedNote":
    "مجموعة البيانات دي أو مشروعها مؤرشف: لا تقديم ولا قرار جديد؛ السجل تحت يفضل مقروء.",
  "review.invalidRecordsNote":
    "{count} سجل مخزَّن لا يكوّن سلسلة قرارات صالحة (يتيم أو متوازٍ أو بطابع زمني غير معقول) وبيتتجاهل في الحالة اللي فوق — بيبقى في السجل تحت معلَنًا، ومش بيمنع قرارات جديدة.",
  "review.previousApprovalNote":
    "الاعتماد موجود على إصدار سابق {version}؛ وهو لا يغطي الإصدار الحالي.",
  "review.selfApprovalBlockedNote":
    "إنت اللي قدّمت الإصدار ده: فصل المهام يعني أدمن أو مهندس تاني لازم يعتمده (رفض تقديمك بنفسك لسه مسموح).",
  "review.commentLabel": "تعليق (اختياري)",
  "review.reasonLabel": "سبب الرفض (إلزامي)",
  "review.submit": "تقديم الإصدار الحالي للمراجعة",
  "review.approve": "اعتماد",
  "review.reject": "رفض",
  "review.selfApprovalNote":
    "أنت قدّمت الإصدار ده وأنت العضو الوحيد اللي يقدر يعتمد: الاعتماد هيتسجل اعتمادًا ذاتيًا معلَنًا.",
  "review.historyTitle": "سجل القرارات",
  "review.historyEmpty": "لا توجد قرارات مراجعة مسجلة لمجموعة البيانات دي بعد.",
  "review.historyLoading": "جارٍ تحميل سجل القرارات…",
  "review.historyError": "تعذّر تحميل سجل القرارات: {error}",
  "review.loadMore": "تحميل أقدم",
  "review.recordSummary":
    "{transition} • إصدار {version} • بواسطة {by} • {when}",
  "review.transition.submitted": "تقديم",
  "review.transition.approved": "اعتماد",
  "review.transition.rejected": "رفض",
  "review.recordQa": "حكم QA {verdict}",
  "report.unapprovedMark": "غير معتمد",
  "report.print.approval": "الاعتماد",
  "report.approval.approved":
    "اعتمدها {by} في {when} • إصدار {version} • حكم QA {verdict}",
  "report.approval.unapproved":
    "غير معتمدة — لا يوجد اعتماد سارٍ يغطي إصدار مجموعة البيانات ده.",
  "report.approval.previousVersion":
    "غير معتمدة للإصدار الحالي — الاعتماد موجود على إصدار سابق {version}.",
  "report.approval.selfApproval": "اعتماد ذاتي (المعتمِد الوحيد، معلَن)",
  "report.approvalBlock.title": "الاعتماد النظامي (قرار مسجل)",
  "report.warning.unapproved":
    "التقرير ده اتولّد من غير اعتماد سارٍ ومتعلّم غير معتمد.",
  "report.warning.approval-previous-version":
    "الاعتماد موجود على إصدار سابق بس؛ التقرير ده متعلّم غير معتمد للإصدار الحالي.",
  "report.warning.approval-source-version-differs":
    "الاعتماد بيغطي إصدار مجموعة البيانات الحالي؛ ومحتوى التقرير ده تشغيل مصدر من إصدار مختلف — الاعتماد لا يشهد لإصدار تشغيل المصدر.",
  "error.syncReviewTableMissingNote": "جدول سجلات المراجعة السحابي لسه مش موجود (هجرة 0007 ما اتطبقتش — خطوة مالك): المزامنة بتكمل لباقي السجلات وقرارات المراجعة بتتحجز معلّقة (ترتيب نشر PS-14: طبّق 0007 قبل ما الكود ده يطلع حي)",
  "error.syncReviewHeldPending": "جدول سجلات المراجعة السحابي لسه مش موجود (هجرة 0007 ما اتطبقتش — خطوة مالك)؛ قرارات المراجعة بتفضل معلّقة محليًا",
  "error.syncReviewAuditHeldPending":
    "جدول سجلات المراجعة السحابي لسه مش موجود (هجرة 0007 ما اتطبقتش — خطوة مالك)؛ صفوف تدقيق المراجعة بتفضل معلّقة مع قرارات المراجعة",
  "error.syncReviewAuditHeldRecord":
    "صف تدقيق مراجعة محجوز: سجل القرار {id} لسه ما نزلش في السحابة؛ صف التدقيق بيبقى معلّق معاه",
  "error.syncReportApprovalNotSent":
    "سجل تقرير {id}: علامة الاعتماد ما اتبعتتش — عمود reports.approval السحابي لسه مش موجود (هجرة 0007 معلّقة)؛ صف السجل بيتزامن من غيرها، والعلامة المحلية بتتحفظ، والأجهزة التانية بتقرأ الغياب كقبل PS-14، أبدًا كمعتمد",
  "error.syncReviewDecisionHeld":
    "قرار مراجعة {id} محجوز: تقديمه {submissionId} لسه ما نزلش في السحابة — المقدِّم لازم يزامن الأول؛ القرار بيبقى معلّق، ومفيش حاجة تانية بتتوقف",
  "error.syncReviewApprovalHeldQa":
    "اعتماد مراجعة {id} محجوز: تشغيل دليل QA بتاعه {qaRunId} لسه ما نزلش في السحابة — منشئ QA لازم يزامن الأول؛ الاعتماد بيبقى معلّق، ومفيش حاجة تانية بتتوقف",
  "error.syncReportsApprovalColumnMissing":
    "عمود reports.approval السحابي لسه مش موجود (هجرة 0007 اتطبقت جزئيًا)؛ صفوف التقارير اتدفعت من غير علامات اعتماد — العلامات المحلية بتتحفظ، والأجهزة التانية بتقرأ الغياب كقبل PS-14، أبدًا كمعتمد",
  "error.syncApprovalMarkDowngraded":
    "{carrier}: علامة الاعتماد بتسمي سجل مراجعة {id} مش بيتحقق ضد سجلات القرار — اتنزّلت لغير معتمد، وما بتظهرش معتمدة أبدًا (P-07 M5)",
  "error.syncReportMarkPreserved":
    "سجل تقرير {id}: الصف السحابي ما بيحملش علامة اعتماد (قبل 0007)؛ العلامة المحلية بتتحفظ",
  "error.reviewArchived":
    "review-archived: مجموعة البيانات مؤرشفة — لا تقديم ولا قرار جديد، والسجل يفضل مقروء",
  "error.reviewArchivedProject":
    "review-archived: المشروع مؤرشف — لا تقديم ولا قرار جديد، والسجل يفضل مقروء",
  "error.reviewAlreadySubmitted":
    "review-already-submitted: إصدار {version} مقدَّم بالفعل وبانتظار القرار",
  "error.reviewAlreadyApproved":
    "review-already-approved: إصدار {version} معتمد بالفعل",
  "error.reviewNoSubmission":
    "review-no-submission: لا يوجد تقديم معلَّق للقرار فيه",
  "error.reviewStaleVersion":
    "review-stale-version: التقديم المعلَّق على إصدار {submittedVersion}، والإصدار الحالي {version} — قدّم الإصدار الحالي الأول",
  "error.reviewSelfApproval":
    "review-self-approval: المقدِّم لا يعتمد تقديمه بنفسه — أدمن أو مهندس تاني لازم يقرر",
  "error.reviewQaMissing":
    "review-qa-missing: لا يوجد تشغيل QA مخزَّن على إصدار {version} — شغّل QA على الإصدار ده قبل الاعتماد",
  "error.reviewQaFailed":
    "review-qa-failed: آخر تشغيل QA على إصدار {version} حكمه راسب — الاعتماد ممنوع لحد ما QA ينجح",
  "error.reviewReasonRequired":
    "review-reason-required: سبب الرفض إلزامي",
  "error.reviewCommentTooLong":
    "review-comment-too-long: التعليق يتجاوز {max} حرف",
};
