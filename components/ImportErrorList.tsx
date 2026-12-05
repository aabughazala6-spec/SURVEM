/**
 * Paginated row-error list — SURVEM-PS-03 P-05 (§6.4).
 *
 * The UI NEVER renders 50k preview rows at once: the counters
 * summarize, and this list pages through the stored errors (at most
 * the first 500, per §4.1 — the counter stays exact even when the
 * list is capped). Shared by the preview step and the report view.
 */

"use client";

import { useEffect, useState } from "react";
import type { ImportRowError } from "../lib/import-types";

export const IMPORT_ERROR_PAGE_SIZE = 25;

export default function ImportErrorList({
  errors,
  pageSize = IMPORT_ERROR_PAGE_SIZE,
}: {
  errors: ImportRowError[];
  pageSize?: number;
}) {
  const [page, setPage] = useState(0);

  // A new error list starts on page 1.
  useEffect(() => {
    setPage(0);
  }, [errors]);

  if (errors.length === 0) {
    return <p className="mt-2 text-sm text-neutral-400">No row errors.</p>;
  }
  const pageCount = Math.max(1, Math.ceil(errors.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const shown = errors.slice(
    safePage * pageSize,
    safePage * pageSize + pageSize,
  );
  return (
    <div className="mt-2">
      <ul className="list-inside list-disc text-sm text-neutral-300">
        {shown.map((error) => (
          <li key={`${error.rowNumber}-${error.reason}`}>
            Row {error.rowNumber}: {error.reason}
          </li>
        ))}
      </ul>
      {pageCount > 1 && (
        <p className="mt-2 text-sm text-neutral-400">
          <button
            type="button"
            className="text-sky-400 underline disabled:text-neutral-600 disabled:no-underline"
            disabled={safePage === 0}
            onClick={() => setPage(safePage - 1)}
          >
            Previous
          </button>{" "}
          Page {safePage + 1} of {pageCount} ({errors.length} errors){" "}
          <button
            type="button"
            className="text-sky-400 underline disabled:text-neutral-600 disabled:no-underline"
            disabled={safePage >= pageCount - 1}
            onClick={() => setPage(safePage + 1)}
          >
            Next
          </button>
        </p>
      )}
    </div>
  );
}
