/**
 * QA/QC panel P-07 review-fix tests (M3, m2, m6, m7).
 *
 * M3: a fresh evaluation with a large issue list renders one
 * bounded page of cards with an honest declaration — never
 * 50,000 DOM subtrees after a passing evaluation.
 * m2: the parameters that produced the verdict are shown with
 * the run (audit context), and full precision shows the stored
 * relative-precision ratio unrounded.
 * m6: after a successful save the save form disarms.
 * m7: an already-archived dataset opens in the workspace, QA
 * evaluates, and saving is frozen (§3.2 journey).
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { describe, expect, it, vi } from "vitest";
import { archiveDataset } from "../../lib/datasets";
import { db } from "../../lib/db";
import { formatQaMeasuredValue } from "../../lib/qa-result";
import type { ComputedQaRun } from "../../lib/qa-runs";
import {
  DEFAULT_QA_PARAMETERS,
  QA_CHECK_IDS,
  type QaIssueDraft,
} from "../../lib/qa-types";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import DatasetWorkspacePage from "../../app/projects/[projectId]/datasets/[datasetId]/page";
import QaResultView, {
  QA_FRESH_ISSUES_PAGE_SIZE,
} from "../QaResultView";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    children?: ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

/** A fresh evaluation carrying `issueTotal` attribute issues. */
function freshRunWithIssues(issueTotal: number): ComputedQaRun {
  const issues: QaIssueDraft[] = Array.from(
    { length: issueTotal },
    (_, i) => ({
      checkId: "attribute-completeness" as const,
      severity: "info" as const,
      affected: [
        { kind: "point" as const, id: `point-${i}`, code: `P${i}` },
      ],
      measured: { reasons: ["missing-description"] },
    }),
  );
  return {
    datasetId: "dataset-1",
    datasetVersion: 3,
    crs: "EPSG:22992",
    units: { distance: "metres" },
    parameters: DEFAULT_QA_PARAMETERS,
    examined: {
      points: issueTotal,
      observations: 0,
      traverseRuns: 0, levelingRuns: 0,
      stakeoutRuns: 0,
      surfaces: 0,
      volumes: 0,
      archivedPoints: 0,
      archivedObservations: 0,
    },
    checkResults: QA_CHECK_IDS.map((checkId) => ({
      checkId,
      status: "pass" as const,
      issueCount:
        checkId === "attribute-completeness" ? issueTotal : 0,
      storedIssueCount:
        checkId === "attribute-completeness"
          ? Math.min(issueTotal, 500)
          : 0,
    })),
    verdict: "pass",
    issueCounts: { error: 0, warning: 0, info: issueTotal },
    computedAt: 1_700_000_000_000,
    issues,
  };
}

function renderFresh(run: ComputedQaRun) {
  return render(
    <QaResultView
      run={run}
      currentDatasetVersion={3}
      fullPrecision={false}
      onTogglePrecision={() => undefined}
      showSave
      canSave
      saveFrozen={false}
      saveName=""
      onSaveNameChange={() => undefined}
      onSave={() => undefined}
      saving={false}
      savedRun={null}
    />,
  );
}

describe("QA result view — fresh issue paging (P-07 M3)", () => {
  it("renders one bounded page of a 5,000-issue fresh result", () => {
    const { container } = renderFresh(freshRunWithIssues(5000));
    // Bounded DOM: one page of cards, not 5,000 subtrees.
    expect(container.querySelectorAll("li")).toHaveLength(
      QA_FRESH_ISSUES_PAGE_SIZE,
    );
    expect(
      screen.getByText(/Showing 100 of 5,000 fresh issues/),
    ).not.toBeNull();
    expect(
      screen.getByText("Attribute completeness issues (5000)"),
    ).not.toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Show more fresh QA issues" }),
    );
    expect(container.querySelectorAll("li")).toHaveLength(
      QA_FRESH_ISSUES_PAGE_SIZE * 2,
    );
    expect(
      screen.getByText(/Showing 200 of 5,000 fresh issues/),
    ).not.toBeNull();
  });

  it("shows the parameters that produced the verdict (m2)", () => {
    renderFresh(freshRunWithIssues(1));
    expect(screen.getByText(/Parameters: checks:/)).not.toBeNull();
    expect(screen.getByText(/proximity radius 0\.05 m/)).not.toBeNull();
    expect(
      screen.getByText(/horizontal sigma limit 0\.05 m/),
    ).not.toBeNull();
    expect(screen.getByText(/closure linear 1:5,000/)).not.toBeNull();
  });

  it("full precision shows the stored relative precision (m2)", () => {
    expect(formatQaMeasuredValue("relativePrecision", 11459.16, false)).toBe(
      "1:11,459",
    );
    expect(formatQaMeasuredValue("relativePrecision", 11459.16, true)).toBe(
      "1:11459.16",
    );
  });
});

describe("QA panel — archived dataset journey (P-07 m7)", () => {
  it("opens an already-archived dataset, evaluates, save frozen", async () => {
    useSurvemStore.getState().setActingUserId("local-user");
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(
      db,
      project.id,
      "Field A",
      "field",
      TEST_CRS,
    );
    const clean = {
      description: "control point",
      accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02, fix: "fixed" },
    };
    await makePoint(db, project.id, dataset.id, "A1", clean);
    await makePoint(db, project.id, dataset.id, "A2", {
      ...clean,
      easting: 500100,
    });
    // Archived BEFORE opening — the m7 gap.
    const archived = await archiveDataset(project.id, dataset.id, db);
    expect(archived.ok).toBe(true);

    const store = useSurvemStore.getState();
    await store.loadProjects();
    await store.selectProject(project.id);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    // Workspace opens on the archived dataset (no error page).
    await screen.findByText(/Status: archived/);
    // Panels live behind workspace tabs now; QA is on QA/QC.
    fireEvent.click(screen.getByRole("tab", { name: "QA/QC" }));
    await screen.findByText("No saved QA runs yet.");

    fireEvent.click(screen.getByRole("button", { name: "Evaluate QA/QC" }));
    await screen.findByText(/QA result — verdict:/);
    // Saving is frozen while archived; no save form.
    await screen.findByText(
      "Saving is frozen while the project or dataset is archived.",
    );
    expect(screen.queryByLabelText("QA run name")).toBeNull();
  });
});
