/**
 * Import report view (step 4) — SURVEM-PS-03 P-05 (§6.4).
 *
 * Shows the final counters and errors of one import session — the
 * just-committed one, or a past session opened from the reports
 * list (read-only for every member, §6.5). Past sessions carry no
 * stored warnings (only counters and row errors), so the warnings
 * section shows only for the just-committed preview. The link back
 * to the points table lets the user see the imported points.
 */

"use client";

import { localizeMessage } from "../lib/i18n/errors";
import { IMPORT_STATUS_KEYS } from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
import { canStartImport } from "../lib/import-store";
import { useSurvemStore } from "../lib/store";
import ImportErrorList from "./ImportErrorList";

export default function ImportReportView() {
  const { t } = useT();
  const preview = useSurvemStore((s) => s.importPreview);
  const reportSession = useSurvemStore((s) => s.importReportSession);
  const role = useSurvemStore((s) => s.importRole);
  const closeImportWizard = useSurvemStore((s) => s.closeImportWizard);
  const startImport = useSurvemStore((s) => s.startImport);

  const session = preview?.session ?? reportSession;
  if (session === undefined || session === null) {
    return <p className="mt-4 text-neutral-400">{t("import.noReport")}</p>;
  }
  const warnings = preview !== null ? preview.warnings : [];

  return (
    <div className="mt-4">
      <h3 className="text-lg font-semibold">{t("import.step4")}</h3>
      <p className="mt-1 text-sm text-neutral-400">
        {t("import.sessionStatus", {
          file: session.fileName,
          status: t(IMPORT_STATUS_KEYS[session.status]),
        })}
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

      <p className="mt-4 text-sm">
        <a href="#points-table" className="text-sky-400 underline">
          {t("import.viewPoints")}
        </a>
      </p>

      <div className="mt-6 flex gap-3">
        {canStartImport(role) && (
          <button
            type="button"
            className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white"
            onClick={() => startImport()}
          >
            {t("import.startNew")}
          </button>
        )}
        <button
          type="button"
          className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm"
          onClick={() => closeImportWizard()}
        >
          {t("import.backToImports")}
        </button>
      </div>
    </div>
  );
}
