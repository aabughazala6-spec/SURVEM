/**
 * Dataset Workspace page tests — SURVEM-PS-01 P-05 (FR-06, FR-07,
 * FR-10) and SURVEM-PS-02 P-05 (§6.4).
 *
 * Covers: the workspace shows the active dataset, the points table
 * and the observations section (PS-02 replaces the old shell note —
 * Import and Map are the parts still landing later); switching
 * through the switcher changes the workspace; a dataset of another
 * project fails with a clear error (FR-10).
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { useSurvemStore } from "../../lib/store";
import { makeDataset, makeProject } from "../../lib/__tests__/db-helpers";
import DatasetWorkspacePage from "../../app/projects/[projectId]/datasets/[datasetId]/page";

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

describe("DatasetWorkspacePage (P-05, FR-07)", () => {
  it("shows the active dataset, the points table and the observations section", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const first = await makeDataset(db, project.id, "Field A", "field");
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: first.id })}
        />
      </Suspense>,
    );

    expect(
      await screen.findByRole("heading", { name: "Field A" }),
    ).toBeDefined();
    // Panels are grouped behind tabs; the overview tab (points +
    // observations) is the landing section.
    await screen.findByRole("region", { name: "Points" });
    await screen.findByRole("region", { name: "Observations" });
    expect(screen.queryByRole("region", { name: "Import" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Import & Export" }));
    await screen.findByRole("region", { name: "Import" });
    fireEvent.click(screen.getByRole("tab", { name: "Map" }));
    await screen.findByRole("region", { name: "Map" });
    await screen.findByRole("combobox", { name: /^Dataset$/ });
  });

  it("persists the active tab in the URL hash and opens on it", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const first = await makeDataset(db, project.id, "Field A", "field");
    window.location.hash = "#compute";
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: first.id })}
        />
      </Suspense>,
    );
    await screen.findByRole("heading", { name: "Field A" });
    const compute = screen.getByRole("tab", { name: "Compute" });
    expect(compute.getAttribute("aria-selected")).toBe("true");
    await screen.findByRole("region", { name: "COGO" });

    fireEvent.click(screen.getByRole("tab", { name: "QA/QC" }));
    expect(window.location.hash).toBe("#qa");
    expect(
      screen.getByRole("tab", { name: "QA/QC" }).getAttribute("aria-selected"),
    ).toBe("true");
    // The visited compute panel stays mounted but hidden, so its
    // form state survives switching back.
    expect(screen.queryByRole("region", { name: "COGO" })).toBeNull();
    fireEvent.click(compute);
    await screen.findByRole("region", { name: "COGO" });
    expect(window.location.hash).toBe("#compute");
  });

  it("tabs are keyboard navigable with arrows, Home and End", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const first = await makeDataset(db, project.id, "Field A", "field");
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: first.id })}
        />
      </Suspense>,
    );
    await screen.findByRole("heading", { name: "Field A" });
    const overview = screen.getByRole("tab", { name: "Overview" });
    overview.focus();
    fireEvent.keyDown(overview, { key: "ArrowRight" });
    const map = screen.getByRole("tab", { name: "Map" });
    expect(map.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(map);
    fireEvent.keyDown(map, { key: "End" });
    expect(
      screen
        .getByRole("tab", { name: "Assistant" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Assistant" }), {
      key: "Home",
    });
    expect(overview.getAttribute("aria-selected")).toBe("true");
    expect(window.location.hash).toBe("#overview");
  });

  it("switching through the switcher changes the workspace", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const first = await makeDataset(db, project.id, "Field A", "field");
    const second = await makeDataset(db, project.id, "Design B", "design");
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: first.id })}
        />
      </Suspense>,
    );
    await screen.findByRole("heading", { name: "Field A" });
    await screen.findByRole("option", { name: /Design B/ });

    fireEvent.change(screen.getByRole("combobox", { name: /^Dataset$/ }), {
      target: { value: second.id },
    });
    await screen.findByRole("heading", { name: "Design B" });
    expect(useSurvemStore.getState().activeDatasetId).toBe(second.id);
  });

  it("print without visiting Review: panel mounted, approval/report data loaded", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const first = await makeDataset(db, project.id, "Field A", "field");
    const { container } = render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: first.id })}
        />
      </Suspense>,
    );
    await screen.findByRole("heading", { name: "Field A" });
    // The Review tab was never opened...
    expect(
      screen
        .getByRole("tab", { name: "Review & Reports" })
        .getAttribute("aria-selected"),
    ).toBe("false");
    // ...yet the print survivor (.report-panel-wrap, the only
    // direct child of <main> the print stylesheet keeps) is in
    // the DOM, hidden on screen — Ctrl+P is not a blank page.
    const wrap = container.querySelector(".report-panel-wrap");
    expect(wrap).not.toBeNull();
    expect(wrap?.hasAttribute("hidden")).toBe(true);
    // Approval/review + report data load without a tab visit.
    await waitFor(() => {
      const state = useSurvemStore.getState();
      expect(state.reviewContextLoaded).toBe(true);
      expect(state.reviewRecordsLoaded).toBe(true);
      expect(state.reportRoleLoaded).toBe(true);
      expect(state.reportRecordsLoaded).toBe(true);
    });
    // The mounted (hidden) panels render their content for print.
    await waitFor(() => {
      expect(wrap?.textContent).toContain("Review and approval");
      expect(wrap?.textContent).toContain("Delivery register");
    });
    // beforeprint keeps the panel mounted (no blank print).
    window.dispatchEvent(new Event("beforeprint"));
    expect(container.querySelector(".report-panel-wrap")).not.toBeNull();
  });

  it("a dataset of another project fails with a clear error (FR-10)", async () => {
    const projectA = await makeProject(db, "Project A");
    const projectB = await makeProject(db, "Project B");
    const foreign = await makeDataset(db, projectB.id, "Foreign", "field");
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: projectA.id, datasetId: foreign.id })}
        />
      </Suspense>,
    );

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not open this dataset",
    );
    await screen.findByRole("link", { name: "Back to the Dataset Registry" });
  });
});
