/**
 * Project Overview page tests — SURVEM-PS-01 P-05 (FR-03, FR-10).
 *
 * Covers: the overview shows the project summary and its datasets;
 * a missing project shows a clear error (FR-10); archiving disables
 * editing (FR-03); editing the name updates the overview.
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import {
  UNKNOWN_ID,
  makeDataset,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import ProjectOverviewPage from "../../app/projects/[projectId]/page";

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

describe("ProjectOverviewPage (P-05, FR-10)", () => {
  it("shows the project summary and its datasets", async () => {
    const project = await makeProject(db, "Cairo Metro");
    await makeDataset(db, project.id, "Field A", "field");
    await makeDataset(db, project.id, "Design B", "design");
    render(<Suspense fallback={null}><ProjectOverviewPage params={resolvedParams({ projectId: project.id })} /></Suspense>);

    expect(
      await screen.findByRole("heading", { name: "Cairo Metro" }),
    ).toBeDefined();
    // Dataset names also appear in the PS-18 tasks panel
    // link selectors — assert presence, not uniqueness.
    expect((await screen.findAllByText("Field A")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText("Design B")).length).toBeGreaterThan(0);
    await screen.findByText(
      /2 dataset\(s\): 2 draft, 0 active, 0 archived\./,
    );
  });

  it("shows a clear error for a missing project (FR-10)", async () => {
    render(<Suspense fallback={null}><ProjectOverviewPage params={resolvedParams({ projectId: UNKNOWN_ID })} /></Suspense>);

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not open this project",
    );
    await screen.findByRole("link", { name: "Back to Projects" });
  });

  it("archiving disables editing (FR-03)", async () => {
    const project = await makeProject(db, "Cairo Metro");
    render(<Suspense fallback={null}><ProjectOverviewPage params={resolvedParams({ projectId: project.id })} /></Suspense>);
    await screen.findByRole("heading", { name: "Cairo Metro" });

    fireEvent.click(
      screen.getByRole("button", { name: "Archive project" }),
    );
    await screen.findByText(/Status: archived/);
    expect(
      (screen.getByLabelText("Project name") as HTMLInputElement).disabled,
    ).toBe(true);
    await screen.findByRole("button", { name: "Unarchive project" });
  });

  it("editing the name updates the overview", async () => {
    const project = await makeProject(db, "Cairo Metro");
    render(<Suspense fallback={null}><ProjectOverviewPage params={resolvedParams({ projectId: project.id })} /></Suspense>);
    await screen.findByRole("heading", { name: "Cairo Metro" });

    fireEvent.change(screen.getByLabelText("Project name"), {
      target: { value: "Cairo Metro Line 4" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await screen.findByRole("heading", { name: "Cairo Metro Line 4" });
    await waitFor(() =>
      expect(
        (screen.getByLabelText("Project name") as HTMLInputElement).value,
      ).toBe("Cairo Metro Line 4"),
    );
  });
});
