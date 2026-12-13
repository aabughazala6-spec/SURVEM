/**
 * Dataset Registry page tests — SURVEM-PS-01 P-05 (FR-04, FR-05,
 * FR-08, FR-10).
 *
 * Covers: the FR-10 empty state for a project with no datasets; the
 * registry lists name, type, status and version; creating a dataset
 * adds it to the list; archiving keeps the row with an archived mark;
 * editing a dataset name updates the row.
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { makeDataset, makeProject } from "../../lib/__tests__/db-helpers";
import { archiveProject } from "../../lib/projects";
import DatasetRegistryPage from "../../app/projects/[projectId]/datasets/page";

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

describe("DatasetRegistryPage (P-05, FR-10)", () => {
  it("shows the empty state for a project with no datasets", async () => {
    const project = await makeProject(db, "Cairo Metro");
    render(<Suspense fallback={null}><DatasetRegistryPage params={resolvedParams({ projectId: project.id })} /></Suspense>);

    await screen.findByText(/has no datasets yet/);
    // The creator form is still there, inviting the first dataset.
    await screen.findByRole("button", { name: "Create dataset" });
  });

  it("lists name, type, status and version for each dataset", async () => {
    const project = await makeProject(db, "Cairo Metro");
    await makeDataset(db, project.id, "Field A", "field");
    await makeDataset(db, project.id, "Design B", "design");
    render(<Suspense fallback={null}><DatasetRegistryPage params={resolvedParams({ projectId: project.id })} /></Suspense>);

    await screen.findByText("Field A");
    const row = screen.getByText("Field A").closest("li");
    if (row === null) {
      throw new Error("dataset row not found");
    }
    expect(within(row).getByText(/field — draft — v1/)).toBeDefined();
    await screen.findByText("Design B");
  });

  it("creating a dataset adds it to the list", async () => {
    const project = await makeProject(db, "Cairo Metro");
    render(<Suspense fallback={null}><DatasetRegistryPage params={resolvedParams({ projectId: project.id })} /></Suspense>);
    await screen.findByText(/has no datasets yet/);

    fireEvent.change(screen.getByLabelText("Dataset name"), {
      target: { value: "Imported XYZ" },
    });
    fireEvent.change(screen.getByLabelText("Type"), {
      target: { value: "imported" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create dataset" }));

    await screen.findByText("Imported XYZ");
    // Scope to the row: the same "name — type — status — v1" text
    // also appears in the switcher's <option>, so an unscoped query
    // would match twice.
    const row = screen.getByText("Imported XYZ").closest("li");
    if (row === null) {
      throw new Error("dataset row not found");
    }
    expect(within(row).getByText(/imported — draft — v1/)).toBeDefined();
  });

  it("archiving keeps the row, marked archived (FR-08)", async () => {
    const project = await makeProject(db, "Cairo Metro");
    await makeDataset(db, project.id, "Field A", "field");
    render(<Suspense fallback={null}><DatasetRegistryPage params={resolvedParams({ projectId: project.id })} /></Suspense>);
    await screen.findByText("Field A");

    const row = screen.getByText("Field A").closest("li");
    if (row === null) {
      throw new Error("dataset row not found");
    }
    fireEvent.click(within(row).getByRole("button", { name: "Archive" }));

    await screen.findByRole("button", { name: "Unarchive" });
    await screen.findByText(/Archived — its data is kept/);
    // The archived dataset is still listed, not deleted.
    await screen.findByText("Field A");
  });

  it("editing a dataset name updates the row", async () => {
    const project = await makeProject(db, "Cairo Metro");
    await makeDataset(db, project.id, "Field A", "field");
    render(<Suspense fallback={null}><DatasetRegistryPage params={resolvedParams({ projectId: project.id })} /></Suspense>);
    await screen.findByText("Field A");

    const row = screen.getByText("Field A").closest("li");
    if (row === null) {
      throw new Error("dataset row not found");
    }
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    fireEvent.change(within(row).getByLabelText("Dataset name"), {
      target: { value: "Field A revised" },
    });
    fireEvent.click(within(row).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(screen.queryByText("Field A revised")).not.toBeNull(),
    );
  });

  it("disables dataset actions while the project is archived (F-03)", async () => {
    const project = await makeProject(db, "Cairo Metro");
    await makeDataset(db, project.id, "Field A", "field");
    const archived = await archiveProject(project.id, db);
    expect(archived.ok).toBe(true);
    render(<Suspense fallback={null}><DatasetRegistryPage params={resolvedParams({ projectId: project.id })} /></Suspense>);
    await screen.findByText("Field A");

    // The creator form is disabled (no jest-dom matchers are
    // installed — assert the disabled property directly).
    const createButton = screen.getByRole("button", {
      name: "Create dataset",
    });
    expect((createButton as HTMLButtonElement).disabled).toBe(true);
    await screen.findByText(/unarchive it to create datasets/);

    const row = screen.getByText("Field A").closest("li");
    if (row === null) {
      throw new Error("dataset row not found");
    }
    expect(
      (within(row).getByRole("button", { name: "Edit" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (
        within(row).getByRole("button", {
          name: "Archive",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    await screen.findByText(/dataset changes are frozen/);
  });
});
