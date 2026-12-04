/**
 * Dataset Workspace page tests — SURVEM-PS-01 P-05 (FR-06, FR-07,
 * FR-10).
 *
 * Covers: the workspace shows the active dataset and the shell note
 * (Points / Import / Map land in later specs); switching through the
 * switcher changes the workspace; a dataset of another project fails
 * with a clear error (FR-10).
 */
import "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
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
  it("shows the active dataset and the shell note", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const first = await makeDataset(db, project.id, "Field A", "field");
    render(
      <DatasetWorkspacePage
        params={{ projectId: project.id, datasetId: first.id }}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "Field A" }),
    ).toBeDefined();
    await screen.findByText(/Points, Import and Map land in later specs/);
    await screen.findByRole("combobox");
  });

  it("switching through the switcher changes the workspace", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const first = await makeDataset(db, project.id, "Field A", "field");
    const second = await makeDataset(db, project.id, "Design B", "design");
    render(
      <DatasetWorkspacePage
        params={{ projectId: project.id, datasetId: first.id }}
      />,
    );
    await screen.findByRole("heading", { name: "Field A" });
    await screen.findByRole("option", { name: /Design B/ });

    fireEvent.change(screen.getByRole("combobox"), {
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
      <DatasetWorkspacePage
        params={{ projectId: projectA.id, datasetId: foreign.id }}
      />,
    );

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not open this dataset",
    );
    await screen.findByRole("link", { name: "Back to the Dataset Registry" });
  });
});
