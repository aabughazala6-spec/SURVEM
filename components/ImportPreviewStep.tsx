/**
 * Import preview step (step 3) — SURVEM-PS-03 P-05 (§6.4, AC-02).
 *
 * Shows the exact counters before any write, the warnings
 * (including the re-import notice, D-22), a sample of the first
 * five accepted rows, and the paginated error list. Nothing is
 * written before the explicit confirmation (AC-02): Confirm runs
 * the atomic commit, Cancel cancels the preview session — both
 * leave zero points and zero version bump when they do not commit.
 * Cancellation is allowed here; it is never allowed during the
 * commit itself (the commit is one atomic transaction).
 */

"use client";

import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { useSurvemStore } from "../lib/store";
import { Ltr } from "./Iso";
import ImportErrorList from "./ImportErrorList";

export default function ImportPreviewStep() {
  const { t } = useT();
  const preview = useSurvemStore((s) => s.importPreview);
  const working = useSurvemStore((s) => s.importWorking);
  const progress = useSurvemStore((s) => s.importProgress);
  const commitImportPreview = useSurvemStore((s) => s.commitImportPreview);
  const cancelImportPreview = useSurvemStore((s) => s.cancelImportPreview);

  if (preview === null) {
    return <p className="mt-4 text-neutral-400">{t("import.noPreview")}</p>;
  }
  const { session, points, warnings } = preview;
  const sample = points.slice(0, 5);

  return (
    <div className="mt-4">
      <h3 className="text-lg font-semibold">{t("import.step3")}</h3>
      <p className="mt-1 text-sm text-neutral-400">
        {t("import.previewNote", { file: session.fileName })}
      </p>

      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-neutral-400">{t("import.totalRows")}</dt>
          <dd className="text-lg font-semibold">{session.totalRows}</dd>
        </div>
        <div>
          <dt className="text-neutral-400">{t("import.accepted")}</dt>
          <dd className="text-lg font-semibold">{session.acceptedRows}</dd>
        </div>
        <div>
          <dt className="text-neutral-400">{t("import.rejected")}</dt>
          <dd className="text-lg font-semibold">{session.rejectedRows}</dd>
        </div>
        <div>
          <dt className="text-neutral-400">{t("import.warnings")}</dt>
          <dd className="text-lg font-semibold">{session.warningRows}</dd>
        </div>
      </dl>

      {warnings.length > 0 && (
        <div className="mt-3">
          <h4 className="text-sm font-medium text-neutral-300">{t("import.warnings")}</h4>
          <ul className="mt-1 list-inside list-disc text-sm text-amber-300">
            {warnings.map((warning) => (
              <li key={warning}>{localizeMessage(t, warning)}</li>
            ))}
          </ul>
        </div>
      )}

      {sample.length > 0 && (
        <div className="mt-3">
          <h4 className="text-sm font-medium text-neutral-300">
            {t("import.firstAccepted", {
              shown: sample.length,
              total: points.length,
            })}
          </h4>
          <div className="mt-1 overflow-x-auto">
            <table className="w-full text-sm">
            <thead>
              <tr className="text-start text-neutral-400">
                <th className="pe-2">{t("common.code")}</th>
                <th className="pe-2">{t("common.easting")}</th>
                <th>{t("common.northing")}</th>
              </tr>
            </thead>
            <tbody>
              {sample.map((point) => (
                <tr key={point.id}>
                  <td className="pe-2"><Ltr>{point.code}</Ltr></td>
                  <td className="pe-2"><Ltr>{point.easting}</Ltr></td>
                  <td><Ltr>{point.northing}</Ltr></td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="mt-3">
        <h4 className="text-sm font-medium text-neutral-300">{t("import.rowErrors")}</h4>
        <ImportErrorList errors={session.rowErrors} />
        {session.rejectedRows > session.rowErrors.length && (
          <p className="mt-1 text-sm text-neutral-400">
            {t("import.showingFirst", {
              shown: session.rowErrors.length,
              total: session.rejectedRows,
            })}
          </p>
        )}
      </div>

      {session.acceptedRows === 0 && (
        <p className="mt-3 text-sm text-red-400">
          {t("import.noValidRows")}
        </p>
      )}

      {working && progress !== null && (
        <p role="status" className="mt-3 text-sm text-neutral-300">
          {localizeMessage(t, progress.label)}
        </p>
      )}

      <div className="mt-6 flex gap-3">
        <button
          type="button"
          className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
          disabled={working || session.acceptedRows === 0}
          onClick={() => void commitImportPreview()}
        >
          {working
            ? t("import.committing")
            : t("import.importPoints", { count: session.acceptedRows })}
        </button>
        {!working && (
          <button
            type="button"
            className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm"
            onClick={() => void cancelImportPreview()}
          >
            {t("import.cancelImport")}
          </button>
        )}
      </div>
    </div>
  );
}
