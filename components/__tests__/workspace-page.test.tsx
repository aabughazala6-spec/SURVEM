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
    await screen.findByRole("region", { name: "Points" });
    await screen.findByRole("region", { name: "Observations" });
    await screen.findByRole("region", { name: "Import" });
    await screen.findByRole("region", { name: "Map" });
    await screen.findByRole("combobox", { name: /^Dataset$/ });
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
