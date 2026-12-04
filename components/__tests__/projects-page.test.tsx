/**
 * Project list page tests — SURVEM-PS-01 P-05 (FR-01, FR-02).
 *
 * Covers: the list renders the store's projects with links to their
 * overviews; the empty state appears when there are no projects;
 * creating a project navigates to its overview.
 */
import "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { makeProject } from "../../lib/__tests__/db-helpers";
import ProjectsPage from "../../app/projects/page";

const { pushMock } = vi.hoisted(() => ({ pushMock: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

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

describe("ProjectsPage (P-05, FR-02)", () => {
  it("renders the projects from the store with links", async () => {
    const alpha = await makeProject(db, "Alpha");
    const beta = await makeProject(db, "Beta");
    render(<ProjectsPage />);

    const alphaLink = await screen.findByRole("link", { name: "Alpha" });
    expect(alphaLink.getAttribute("href")).toBe(`/projects/${alpha.id}`);
    const betaLink = await screen.findByRole("link", { name: "Beta" });
    expect(betaLink.getAttribute("href")).toBe(`/projects/${beta.id}`);
  });

  it("shows the empty state when there are no projects", async () => {
    render(<ProjectsPage />);
    // findByText throws when the text is absent, so awaiting it is the
    // assertion (no jest-dom matchers are installed).
    await screen.findByText(/No projects yet/);
  });

  it("creating a project navigates to its overview", async () => {
    render(<ProjectsPage />);
    await screen.findByText(/No projects yet/);

    fireEvent.change(screen.getByLabelText("Project name"), {
      target: { value: "Cairo Metro Line 4" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create project/ }));

    await waitFor(() =>
      expect(pushMock).toHaveBeenCalledWith(
        expect.stringMatching(/^\/projects\/[0-9a-f-]{36}$/i),
      ),
    );
  });
});
