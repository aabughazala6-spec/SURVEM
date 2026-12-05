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
function delimiterLabel(delimiter: string | null): string {
  switch (delimiter) {
    case ",":
      return "Comma (,)";
    case ";":
      return "Semicolon (;)";
    case "\t":
      return "Tab";
    case "|":
      return "Pipe (|)";
    default:
      return "Whitespace";
  }
}

export default function ImportWizard({
  disabled = false,
}: {
  /** F-03/F-08: writes are frozen while the project or dataset is archived. */
  disabled?: boolean;
}) {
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
    <section aria-label="Import">
      <h2 className="text-xl font-semibold">Import</h2>

      {!importRoleLoaded && (
        <p className="mt-2 text-sm text-neutral-400">
          Loading import access…
        </p>
      )}

      {importRoleLoaded && importRole === null && (
        <p className="mt-2 text-sm text-neutral-400">
          You are not a member of this project.
        </p>
      )}

      {importRoleLoaded && importRole === "field" && (
        <p className="mt-2 text-sm text-neutral-400">
          You can view import reports. Importing points requires Admin
          or Engineer.
        </p>
      )}

      {importError !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {importError}
        </p>
      )}

      {importWorking && importProgress !== null && (
        <p role="status" className="mt-2 text-sm text-neutral-300">
          {importProgress.label}
        </p>
      )}

      {showAdoptionPanel && importFile !== null && (
        <div className="mt-4 rounded border border-amber-600 p-3">
          <p className="text-sm">
            This dataset has no declared CRS. Adopt the file CRS{" "}
            {importFile.fileCrs} as a metadata edit before importing?
            Adoption does not change the dataset version (§4.7).
          </p>
          <div className="mt-2 flex gap-3">
            <button
              type="button"
              className="rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50"
              disabled={importWorking || disabled}
              onClick={() => void adoptImportCrs()}
            >
              Adopt {importFile.fileCrs}
            </button>
            <button
              type="button"
              className="rounded border border-neutral-600 px-3 py-1 text-sm"
              disabled={importWorking}
              onClick={() => declineImportCrs()}
            >
              Decline
            </button>
          </div>
        </div>
      )}

      {step === "idle" && (
        <div className="mt-4">
          {mayImport && (
            <button
              type="button"
              className="rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50"
              disabled={disabled}
              onClick={() => startImport()}
            >
              Start import
            </button>
          )}
          {disabled && mayImport && (
            <p className="mt-2 text-sm text-neutral-400">
              Imports are frozen while the project or dataset is
              archived.
            </p>
          )}
          <h3 className="mt-4 text-lg font-semibold">Past imports</h3>
          {importReports.length === 0 ? (
            <p className="mt-1 text-sm text-neutral-400">
              No imports yet for this dataset.
            </p>
          ) : (
            <ul className="mt-2 space-y-2 text-sm">
              {importReports.map((session) => (
                <li
                  key={session.id}
                  className="rounded border border-neutral-700 p-2"
                >
                  <span>
                    {session.fileName} — {session.status} —{" "}
                    {session.acceptedRows} accepted /{" "}
                    {session.rejectedRows} rejected of {session.totalRows}{" "}
                    rows —{" "}
                    {new Date(session.createdAt).toLocaleDateString()}
                  </span>{" "}
                  <button
                    type="button"
                    className="text-sky-400 underline"
                    onClick={() => void openImportReport(session.id)}
                  >
                    View report
                  </button>
                  {session.status === "preview" && mayImport && (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="text-sky-400 underline"
                        onClick={() => void cancelImportSession(session.id)}
                      >
                        Cancel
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
          <h3 className="text-lg font-semibold">Step 1 of 4: File</h3>
          <p className="mt-1 text-sm text-neutral-400">
            Pick a .csv, .txt or .xyz file (10 MB / 50,000 rows max)
            and declare the CRS the file uses.
          </p>
          <label className="mt-3 block text-sm font-medium text-neutral-300">
            File
            <input
              type="file"
              accept=".csv,.txt,.xyz"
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
              {importFile.fileName} — {importRowCount} data rows
            </p>
          )}
          {importFile !== null && importFile.format !== "xyz" && (
            <>
              <p className="mt-1 text-sm text-neutral-400">
                Detected delimiter:{" "}
                {delimiterLabel(importDetectedDelimiter)}
              </p>
              <label
                className="mt-3 block text-sm font-medium text-neutral-300"
                htmlFor="import-delimiter"
              >
                Delimiter
              </label>
              <select
                id="import-delimiter"
                className="mt-1 block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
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
                <option value="">Auto-detect</option>
                {IMPORT_DELIMITERS.map((delimiter) => (
                  <option key={delimiter} value={delimiter}>
                    {delimiterLabel(delimiter)}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-sm text-neutral-400">
                Override the delimiter when the file was misdetected —
                for example a semicolon file whose text fields contain
                commas (§4.5). The file is re-read with the chosen
                delimiter before the mapping step.
              </p>
            </>
          )}
          {importFile !== null && importFile.format === "xyz" && (
            <p className="mt-1 text-sm text-neutral-400">
              XYZ files are whitespace-delimited (§4.5).
            </p>
          )}
          <label
            className="mt-3 block text-sm font-medium text-neutral-300"
            htmlFor="import-file-crs"
          >
            File CRS
          </label>
          <select
            id="import-file-crs"
            className="mt-1 block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
            value={importFile?.fileCrs ?? ""}
            disabled={importWorking || importFile === null}
            onChange={(event) => setImportFileCrs(event.target.value)}
          >
            <option value="">Choose the file CRS…</option>
            {CRS_CATALOG.map((descriptor) => (
              <option key={descriptor.id} value={descriptor.id}>
                {crsLabel(descriptor)}
              </option>
            ))}
          </select>
          <div className="mt-6 flex gap-3">
            <button
              type="button"
              className="rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50"
              disabled={
                importWorking ||
                importFile === null ||
                importFile.fileCrs === "" ||
                datasetHasNoCrs
              }
              onClick={() => goToImportMapping()}
            >
              Continue to mapping
            </button>
            <button
              type="button"
              className="rounded border border-neutral-600 px-3 py-1 text-sm"
              disabled={importWorking}
              onClick={() => closeImportWizard()}
            >
              Cancel
            </button>
          </div>
          {datasetHasNoCrs && importFile !== null && (
            <p className="mt-2 text-sm text-neutral-400">
              Adopt the file CRS above, or declare a CRS on the dataset,
              before continuing.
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
