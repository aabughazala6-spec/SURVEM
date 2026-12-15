/**
 * Performance benchmark — SURVEM-PS-14 P-06 (D-178).
 *
 * Run with `npm run bench:review` (vite-node; NOT part of
 * `npm test`).
 *
 * The bar: deriving one dataset's approval state from 10,000
 * decision records under 100 ms median. Derivation sorts the
 * dataset's own records and folds the latest transition
 * (lib/review-state.ts); there is no project-wide scan.
 *
 * Data shape: alternating submit/reject pairs across versions
 * ending in an approval on the current version, shuffled
 * deterministically so the sort does real work. Every run
 * asserts the derived state, so a fast wrong answer fails.
 */
import { median, timed } from "./bench-common";
import { approvalMark, deriveReviewState } from "../lib/review-state";
import type { ReviewRecord } from "../lib/review-types";

const SIZE = 10_000;
const RUNS = 9;
const BAR_MS = 100;
const CURRENT_VERSION = 5000;

function records(size: number): ReviewRecord[] {
  const rows: ReviewRecord[] = [];
  for (let i = 0; i < size; i += 1) {
    const version = Math.floor(i / 2) + 1;
    const isDecision = i % 2 === 1;
    const isLast = i === size - 1;
    rows.push({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      datasetId: "bench-dataset",
      datasetVersion: version,
      transition: isLast
        ? "approved"
        : isDecision
          ? "rejected"
          : "submitted",
      submissionId: isDecision
        ? `00000000-0000-4000-8000-${String(i - 1).padStart(12, "0")}`
        : null,
      comment: isDecision && !isLast ? "bench reason" : null,
      qaRunId: isLast ? "bench-qa-run" : null,
      qaVerdict: isLast ? "pass" : null,
      selfApproval: false,
      createdBy: isDecision ? "bench-admin" : "bench-engineer",
      createdAt: 1_700_000_000_000 + i,
    });
  }
  // Deterministic shuffle (LCG) so the sort is not pre-sorted.
  let seed = 42;
  for (let i = rows.length - 1; i > 0; i -= 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const j = seed % (i + 1);
    const tmp = rows[i] as ReviewRecord;
    rows[i] = rows[j] as ReviewRecord;
    rows[j] = tmp;
  }
  return rows;
}

async function main(): Promise<void> {
  const rows = records(SIZE);
  const times: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const { value, ms } = await timed(async () => {
      const state = deriveReviewState(rows, CURRENT_VERSION);
      return { state, mark: approvalMark(state) };
    });
    if (
      value.state.status !== "approved" ||
      !value.state.approvalCurrent ||
      value.mark.status !== "approved"
    ) {
      throw new Error(
        `bench assertion failed: derived ${value.state.status}, approvalCurrent=${value.state.approvalCurrent}`,
      );
    }
    times.push(ms);
  }
  const med = median(times);
  console.log(
    `review derive ${SIZE} records: median ${med.toFixed(2)} ms ` +
      `(runs ${times.map((t) => t.toFixed(2)).join(", ")}) — bar ${BAR_MS} ms`,
  );
  if (med >= BAR_MS) {
    throw new Error(`D-178 bar missed: median ${med.toFixed(2)} ms >= ${BAR_MS} ms`);
  }
}

void main();
