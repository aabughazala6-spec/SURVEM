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

import { canStartImport } from "../lib/import-store";
import { useSurvemStore } from "../lib/store";
import ImportErrorList from "./ImportErrorList";

export default function ImportReportView() {
  const preview = useSurvemStore((s) => s.importPreview);
  const reportSession = useSurvemStore((s) => s.importReportSession);
  const role = useSurvemStore((s) => s.importRole);
  const closeImportWizard = useSurvemStore((s) => s.closeImportWizard);
  const startImport = useSurvemStore((s) => s.startImport);

  const session = preview?.session ?? reportSession;
  if (session === undefined || session === null) {
    return <p className="mt-4 text-neutral-400">No report to show.</p>;
  }
  const warnings = preview !== null ? preview.warnings : [];

  return (
    <div className="mt-4">
      <h3 className="text-lg font-semibold">Step 4 of 4: Report</h3>
      <p className="mt-1 text-sm text-neutral-400">
        {session.fileName} — {session.status}
      </p>

      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-neutral-400">Total rows</dt>
          <dd className="text-lg font-semibold">{session.totalRows}</dd>
        </div>
        <div>
          <dt className="text-neutral-400">Accepted</dt>
          <dd className="text-lg font-semibold">{session.acceptedRows}</dd>
        </div>
        <div>
          <dt className="text-neutral-400">Rejected</dt>
          <dd className="text-lg font-semibold">{session.rejectedRows}</dd>
        </div>
        <div>
          <dt className="text-neutral-400">Warnings</dt>
          <dd className="text-lg font-semibold">{session.warningRows}</dd>
        </div>
      </dl>

      {warnings.length > 0 && (
        <div className="mt-3">
          <h4 className="text-sm font-medium text-neutral-300">Warnings</h4>
          <ul className="mt-1 list-inside list-disc text-sm text-amber-300">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3">
        <h4 className="text-sm font-medium text-neutral-300">Row errors</h4>
        <ImportErrorList errors={session.rowErrors} />
        {session.rejectedRows > session.rowErrors.length && (
          <p className="mt-1 text-sm text-neutral-400">
            Showing the first {session.rowErrors.length} of{" "}
            {session.rejectedRows} rejected rows — the count is exact (§4.1).
          </p>
        )}
      </div>

      <p className="mt-4 text-sm">
        <a href="#points-table" className="text-sky-400 underline">
          View points in the table
        </a>
      </p>

      <div className="mt-6 flex gap-3">
        {canStartImport(role) && (
          <button
            type="button"
            className="rounded bg-sky-600 px-3 py-1 text-sm text-white"
            onClick={() => startImport()}
          >
            Start a new import
          </button>
        )}
        <button
          type="button"
          className="rounded border border-neutral-600 px-3 py-1 text-sm"
          onClick={() => closeImportWizard()}
        >
          Back to imports
        </button>
      </div>
    </div>
  );
}
