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

import { useSurvemStore } from "../lib/store";
import ImportErrorList from "./ImportErrorList";

export default function ImportPreviewStep() {
  const preview = useSurvemStore((s) => s.importPreview);
  const working = useSurvemStore((s) => s.importWorking);
  const progress = useSurvemStore((s) => s.importProgress);
  const commitImportPreview = useSurvemStore((s) => s.commitImportPreview);
  const cancelImportPreview = useSurvemStore((s) => s.cancelImportPreview);

  if (preview === null) {
    return <p className="mt-4 text-neutral-400">No preview to show.</p>;
  }
  const { session, points, warnings } = preview;
  const sample = points.slice(0, 5);

  return (
    <div className="mt-4">
      <h3 className="text-lg font-semibold">Step 3 of 4: Preview</h3>
      <p className="mt-1 text-sm text-neutral-400">
        {session.fileName} — no points are written until you confirm.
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

      {sample.length > 0 && (
        <div className="mt-3">
          <h4 className="text-sm font-medium text-neutral-300">
            First {sample.length} of {points.length} accepted rows
          </h4>
          <table className="mt-1 w-full text-sm">
            <thead>
              <tr className="text-left text-neutral-400">
                <th className="pr-2">Code</th>
                <th className="pr-2">Easting</th>
                <th>Northing</th>
              </tr>
            </thead>
            <tbody>
              {sample.map((point) => (
                <tr key={point.id}>
                  <td className="pr-2">{point.code}</td>
                  <td className="pr-2">{point.easting}</td>
                  <td>{point.northing}</td>
                </tr>
              ))}
            </tbody>
          </table>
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

      {session.acceptedRows === 0 && (
        <p className="mt-3 text-sm text-red-400">
          No valid rows — there is nothing to import.
        </p>
      )}

      {working && progress !== null && (
        <p role="status" className="mt-3 text-sm text-neutral-300">
          {progress.label}
        </p>
      )}

      <div className="mt-6 flex gap-3">
        <button
          type="button"
          className="rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50"
          disabled={working || session.acceptedRows === 0}
          onClick={() => void commitImportPreview()}
        >
          {working
            ? "Committing…"
            : `Import ${session.acceptedRows} points`}
        </button>
        {!working && (
          <button
            type="button"
            className="rounded border border-neutral-600 px-3 py-1 text-sm"
            onClick={() => void cancelImportPreview()}
          >
            Cancel import
          </button>
        )}
      </div>
    </div>
  );
}
