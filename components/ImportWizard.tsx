/**
 * Import wizard shell — SURVEM-PS-03 P-05 (§6.1, §6.4, §6.5).
 *
 * Lives in the dataset workspace (no separate import route — an
 * import without an explicit `datasetId` is forbidden, §6.1).
 * Four steps: (1) file pick + delimiter override + file CRS
 * declaration, (2) column mapping, (3) preview, (4) report. The
 * section also lists the dataset's past import sessions for every
 * member (§6.5: Field reads reports, Admin/Engineer may import).
 *
 * Role gating is display-only: the data layer is the real guard
 * (a Field member's preview/commit fails there, a non-member gets
 * exactly the dataset not-found error, AC-07). A dataset with no
 * declared CRS offers the file-CRS adoption here (§4.7) — a
 * metadata edit via the existing `updateDataset` path, no version
 * bump, explicit confirmation; declining rejects the import (FR-09).
 *
 * Any failure shows a clear message and the form exits its
 * "working" state (PS-01 P-07 lesson).
 */

"use client";

import { useEffect } from "react";
import { formatDate, type TranslateFn } from "../lib/i18n";
import { localizeMessage } from "../lib/i18n/errors";
import { IMPORT_STATUS_KEYS } from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
import { CRS_CATALOG, crsLabel } from "../lib/crs";
import { IMPORT_DELIMITERS, type ImportDelimiter } from "../lib/import-parse";
import { canStartImport } from "../lib/import-store";
import {
  selectActiveDataset,
  useSurvemStore,
} from "../lib/store";
import ImportMappingStep from "./ImportMappingStep";
import ImportPreviewStep from "./ImportPreviewStep";
import ImportReportView from "./ImportReportView";

/** Display label for a delimiter (null = whitespace, XYZ/TXT). */
function delimiterLabel(t: TranslateFn, delimiter: string | null): string {
  switch (delimiter) {
    case ",":
      return t("import.delimiter.comma");
    case ";":
      return t("import.delimiter.semicolon");
    case "\t":
      return t("import.delimiter.tab");
    case "|":
      return t("import.delimiter.pipe");
    default:
      return t("import.delimiter.whitespace");
  }
}

export default function ImportWizard({
  disabled = false,
}: {
  /** F-03/F-08: writes are frozen while the project or dataset is archived. */
  disabled?: boolean;
}) {
  const { t, locale } = useT();
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const dataset = useSurvemStore((s) => selectActiveDataset(s));
  const step = useSurvemStore((s) => s.importStep);
  const importFile = useSurvemStore((s) => s.importFile);
  const importRowCount = useSurvemStore((s) => s.importRowCount);
  const importReports = useSurvemStore((s) => s.importReports);
  const importRole = useSurvemStore((s) => s.importRole);
  const importRoleLoaded = useSurvemStore((s) => s.importRoleLoaded);
  const importWorking = useSurvemStore((s) => s.importWorking);
  const importProgress = useSurvemStore((s) => s.importProgress);
  const importError = useSurvemStore((s) => s.importError);
  const importNeedsCrsAdoption = useSurvemStore(
    (s) => s.importNeedsCrsAdoption,
  );
  const startImport = useSurvemStore((s) => s.startImport);
  const closeImportWizard = useSurvemStore((s) => s.closeImportWizard);
  const pickImportFile = useSurvemStore((s) => s.pickImportFile);
  const setImportFileCrs = useSurvemStore((s) => s.setImportFileCrs);
  const importDelimiter = useSurvemStore((s) => s.importDelimiter);
  const importDetectedDelimiter = useSurvemStore(
    (s) => s.importDetectedDelimiter,
  );
  const setImportDelimiter = useSurvemStore((s) => s.setImportDelimiter);
  const goToImportMapping = useSurvemStore((s) => s.goToImportMapping);
  const adoptImportCrs = useSurvemStore((s) => s.adoptImportCrs);
  const declineImportCrs = useSurvemStore((s) => s.declineImportCrs);
  const openImportReport = useSurvemStore((s) => s.openImportReport);
  const cancelImportSession = useSurvemStore((s) => s.cancelImportSession);
  const loadImportRole = useSurvemStore((s) => s.loadImportRole);
  const loadImportReports = useSurvemStore((s) => s.loadImportReports);

  useEffect(() => {
    if (activeProjectId === null || activeDatasetId === null) return;
    void loadImportRole();
    void loadImportReports();
    // Reload the role and reports when the dataset or the acting
    // user changes; the store actions read the ids themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId, activeDatasetId, actingUserId]);

  const mayImport = canStartImport(importRole);
  const datasetHasNoCrs = dataset !== null && dataset.crs === undefined;
  const showAdoptionPanel =
    datasetHasNoCrs &&
    importFile !== null &&
    importFile.fileCrs !== "" &&
    (step === "file" || importNeedsCrsAdoption);

  return (
    <section aria-label={t("import.title")}>
      <h2 className="text-lg font-semibold tracking-tight text-neutral-100">{t("import.title")}</h2>

      {!importRoleLoaded && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("import.loadingAccess")}
        </p>
      )}

      {importRoleLoaded && importRole === null && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("import.notMember")}
        </p>
      )}

      {importRoleLoaded && importRole === "field" && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("import.fieldNote")}
        </p>
      )}

      {importError !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {localizeMessage(t, importError)}
        </p>
      )}

      {importWorking && importProgress !== null && (
        <p role="status" className="mt-2 text-sm text-neutral-300">
          {localizeMessage(t, importProgress.label)}
        </p>
      )}

      {showAdoptionPanel && importFile !== null && (
        <div className="mt-4 rounded border border-amber-600 p-3">
          <p className="text-sm">
            {t("import.adoptNote", { crs: importFile.fileCrs })}
          </p>
          <div className="mt-2 flex gap-3">
            <button
              type="button"
              className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
              disabled={importWorking || disabled}
              onClick={() => void adoptImportCrs()}
            >
              {t("import.adopt", { crs: importFile.fileCrs })}
            </button>
            <button
              type="button"
              className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm"
              disabled={importWorking}
              onClick={() => declineImportCrs()}
            >
              {t("import.decline")}
            </button>
          </div>
        </div>
      )}

      {step === "idle" && (
        <div className="mt-4">
          {mayImport && (
            <button
              type="button"
              className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
              disabled={disabled}
              onClick={() => startImport()}
            >
              {t("import.start")}
            </button>
          )}
          {disabled && mayImport && (
            <p className="mt-2 text-sm text-neutral-400">
              {t("import.frozen")}
            </p>
          )}
          <h3 className="mt-4 text-lg font-semibold">{t("import.past")}</h3>
          {importReports.length === 0 ? (
            <p className="mt-1 text-sm text-neutral-400">
              {t("import.noneYet")}
            </p>
          ) : (
            <ul className="mt-2 space-y-2 text-sm">
              {importReports.map((session) => (
                <li
                  key={session.id}
                  className="rounded border border-neutral-700 p-2"
                >
                  <span>
                    {t("import.sessionMeta", {
                      file: session.fileName,
                      status: t(IMPORT_STATUS_KEYS[session.status]),
                      accepted: session.acceptedRows,
                      rejected: session.rejectedRows,
                      total: session.totalRows,
                      date: formatDate(locale, session.createdAt),
                    })}
                  </span>{" "}
                  <button
                    type="button"
                    className="text-sky-400 underline"
                    onClick={() => void openImportReport(session.id)}
                  >
                    {t("import.viewReport")}
                  </button>
                  {session.status === "preview" && mayImport && (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="text-sky-400 underline"
                        onClick={() => void cancelImportSession(session.id)}
                      >
                        {t("common.cancel")}
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {step === "file" && (
        <div className="mt-4">
          <h3 className="text-lg font-semibold">{t("import.step1")}</h3>
          <p className="mt-1 text-sm text-neutral-400">
            {t("import.step1Note")}
          </p>
          <label className="mt-3 block text-sm font-medium text-neutral-300">
            {t("import.file")}
            <input
              type="file"
              accept=".csv,.txt,.xyz,.landxml,.xml,.geojson,.json,.dxf"
              className="mt-1 block w-full text-sm"
              disabled={importWorking}
              onChange={(event) => {
                const file = event.target.files?.[0];
                // Reset the input so the same file can be picked again.
                event.target.value = "";
                if (file !== undefined) {
                  void pickImportFile(file);
                }
              }}
            />
          </label>
          {importFile !== null && (
            <p className="mt-1 text-sm text-neutral-400">
              {t("import.dataRows", {
                file: importFile.fileName,
                count: importRowCount,
              })}
            </p>
          )}
          {importFile !== null && (importFile.format === "csv" || importFile.format === "txt") && (
            <>
              <p className="mt-1 text-sm text-neutral-400">
                {t("import.detectedDelimiter", {
                  delimiter: delimiterLabel(t, importDetectedDelimiter),
                })}
              </p>
              <label
                className="mt-3 block text-sm font-medium text-neutral-300"
                htmlFor="import-delimiter"
              >
                {t("import.delimiter")}
              </label>
              <select
                id="import-delimiter"
                className="mt-1 block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
                value={importDelimiter ?? ""}
                disabled={importWorking}
                onChange={(event) =>
                  void setImportDelimiter(
                    event.target.value === ""
                      ? null
                      : (event.target.value as ImportDelimiter),
                  )
                }
              >
                <option value="">{t("import.autoDetect")}</option>
                {IMPORT_DELIMITERS.map((delimiter) => (
                  <option key={delimiter} value={delimiter}>
                    {delimiterLabel(t, delimiter)}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-sm text-neutral-400">
                {t("import.delimiterNote")}
              </p>
            </>
          )}
          {importFile !== null && importFile.format === "xyz" && (
            <p className="mt-1 text-sm text-neutral-400">
              {t("import.xyzNote")}
            </p>
          )}
          {importFile !== null &&
            (importFile.format === "landxml" ||
              importFile.format === "geojson" ||
              importFile.format === "dxf") && (
              <p className="mt-1 text-sm text-neutral-400">
                {t(
                  importFile.format === "landxml"
                    ? "import.landxmlNote"
                    : importFile.format === "geojson"
                      ? "import.geojsonNote"
                      : "import.dxfNote",
                )}
              </p>
            )}
          <label
            className="mt-3 block text-sm font-medium text-neutral-300"
            htmlFor="import-file-crs"
          >
            {t("import.fileCrs")}
          </label>
          <select
            id="import-file-crs"
            className="mt-1 block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
            value={importFile?.fileCrs ?? ""}
            disabled={importWorking || importFile === null}
            onChange={(event) => setImportFileCrs(event.target.value)}
          >
            <option value="">{t("import.chooseFileCrs")}</option>
            {CRS_CATALOG.map((descriptor) => (
              <option key={descriptor.id} value={descriptor.id}>
                {crsLabel(descriptor)}
              </option>
            ))}
          </select>
          <div className="mt-6 flex gap-3">
            <button
              type="button"
              className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
              disabled={
                importWorking ||
                importFile === null ||
                importFile.fileCrs === "" ||
                datasetHasNoCrs
              }
              onClick={() => goToImportMapping()}
            >
              {t("import.continueMapping")}
            </button>
            <button
              type="button"
              className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm"
              disabled={importWorking}
              onClick={() => closeImportWizard()}
            >
              {t("common.cancel")}
            </button>
          </div>
          {datasetHasNoCrs && importFile !== null && (
            <p className="mt-2 text-sm text-neutral-400">
              {t("import.adoptFirst")}
            </p>
          )}
        </div>
      )}

      {step === "mapping" && <ImportMappingStep />}
      {step === "preview" && <ImportPreviewStep />}
      {step === "report" && <ImportReportView />}
    </section>
  );
}
