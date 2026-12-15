/**
 * PS-07 P-07 panel fix tests: m4 records error ≠ empty · m6
 * "Show older source runs" · m8 deferred object-URL revocation ·
 * M1 panel copy states the binding truthfully.
 */
import "./ui-setup";

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { initialExportInputs } from "../../lib/export-request";
import { triggerExportDownload } from "../../lib/export-result";
import type { GeneratedExport } from "../../lib/export-runs";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import ExportForm from "../ExportForm";
import ExportPanel from "../ExportPanel";
import ExportRecordsList from "../ExportRecordsList";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("m4 — records list distinguishes error from empty", () => {
  it("error shows could-not-load, never 'no records yet'", () => {
    render(
      <ExportRecordsList
        records={[]}
        loaded
        error="dataset x not found in project y"
        hasMore={false}
        working={false}
        onLoadMore={() => undefined}
      />,
    );
    expect(screen.getByText(/Could not load export records/)).toBeTruthy();
    expect(screen.queryByText("No export records yet.")).toBeNull();
  });

  it("empty without error still says no records yet", () => {
    render(
      <ExportRecordsList
        records={[]}
        loaded
        error={null}
        hasMore={false}
        working={false}
        onLoadMore={() => undefined}
      />,
    );
    expect(screen.getByText("No export records yet.")).toBeTruthy();
  });
});

describe("m6 — older source runs reachable from the form", () => {
  it("shows the load-more button only when more runs exist", () => {
    const onLoadMore = vi.fn();
    const inputs = { ...initialExportInputs(), kind: "qa-issues" as const };
    const { rerender } = render(
      <ExportForm
        inputs={inputs}
        crs={TEST_CRS}
        traverseRuns={[]}
        qaRuns={[{ id: "run-1", name: "QA-01" }]}
        levelingRuns={[]}
        stakeoutRuns={[]}
        surfaces={[]}
        volumes={[]}
        sourceRunsLoaded
        sourceRunsHasMore={false}
        onLoadMoreSourceRuns={onLoadMore}
        disabled={false}
        onFormat={() => undefined}
        onKind={() => undefined}
        onIncludeArchived={() => undefined}
        onRunId={() => undefined}
        onIncludeLabels={() => undefined}
        onLabelHeight={() => undefined}
        onTargetCrs={() => undefined}
        onContourInterval={() => undefined}
      />,
    );
    expect(screen.queryByText("Show older source runs")).toBeNull();
    rerender(
      <ExportForm
        inputs={inputs}
        crs={TEST_CRS}
        traverseRuns={[]}
        qaRuns={[{ id: "run-1", name: "QA-01" }]}
        levelingRuns={[]}
        stakeoutRuns={[]}
        surfaces={[]}
        volumes={[]}
        sourceRunsLoaded
        sourceRunsHasMore
        onLoadMoreSourceRuns={onLoadMore}
        disabled={false}
        onFormat={() => undefined}
        onKind={() => undefined}
        onIncludeArchived={() => undefined}
        onRunId={() => undefined}
        onIncludeLabels={() => undefined}
        onLabelHeight={() => undefined}
        onTargetCrs={() => undefined}
        onContourInterval={() => undefined}
      />,
    );
    fireEvent.click(screen.getByText("Show older source runs"));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });
});

describe("m8 — download URL revocation deferred", () => {
  it("revokes after a delay, not synchronously after the click", () => {
    vi.useFakeTimers();
    URL.createObjectURL = vi.fn(
      () => "blob:mock-1",
    ) as typeof URL.createObjectURL;
    const revoke = vi.fn();
    URL.revokeObjectURL = revoke as typeof URL.revokeObjectURL;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
      () => undefined,
    );
    const generated: GeneratedExport = {
      record: {
        id: "record-1",
        datasetId: "dataset-1",
        format: "csv",
        kind: "points",
        parameters: {
          format: "csv",
          kind: "points",
          includeArchived: false,
          includeLabels: true,
          labelHeightM: 1,
        },
        datasetVersion: 1,
        crs: "EPSG:22992",
        fileName: "Dataset-A-points-v1.csv",
        fileHash: "0".repeat(64),
        fileSizeBytes: 3,
        recordCount: 1,
        createdBy: "user-1",
        createdAt: 0,
      },
      bytes: new Uint8Array([97, 98, 99]),
    };
    triggerExportDownload(generated);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(revoke).toHaveBeenCalledWith("blob:mock-1");
  });
});

describe("M1 — panel copy is true after the binding fix", () => {
  it("states generation is bound to the preview and refuses on drift", async () => {
    useSurvemStore.getState().setActingUserId("local-user");
    const project = await makeProject(db, "Cairo Metro P07");
    const dataset = await makeDataset(
      db,
      project.id,
      "Field P07",
      "field",
      TEST_CRS,
    );
    await makePoint(db, project.id, dataset.id, "A1", {});
    const store = useSurvemStore.getState();
    await store.loadProjects();
    await store.selectProject(project.id);
    await store.selectDataset(dataset.id);
    render(<ExportPanel />);
    expect(
      await screen.findByText(/generation is bound to the preview/),
    ).toBeTruthy();
    expect(screen.getByText(/refuses if the data changed/)).toBeTruthy();
  });
});
