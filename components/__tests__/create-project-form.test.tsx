/**
 * Create-project form tests — SURVEM-PS-01 P-05 (FR-01).
 *
 * Covers: an empty name is rejected in the form (no record is
 * created, no callback fires); a valid submission creates the project
 * and reports its id.
 */
import "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { listProjects } from "../../lib/projects";
import { useSurvemStore } from "../../lib/store";
import CreateProjectForm from "../CreateProjectForm";

describe("CreateProjectForm (P-05, FR-01)", () => {
  it("rejects an empty name without creating anything", async () => {
    const onCreated = vi.fn();
    render(<CreateProjectForm onCreated={onCreated} />);

    fireEvent.change(screen.getByLabelText("Project name"), {
      target: { value: "   " },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create project/ }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Project name is required.",
    );
    expect(onCreated).not.toHaveBeenCalled();
    expect(await listProjects(db)).toHaveLength(0);
  });

  it("creates the project and reports its id", async () => {
    const onCreated = vi.fn();
    render(<CreateProjectForm onCreated={onCreated} />);

    fireEvent.change(screen.getByLabelText("Project name"), {
      target: { value: "Cairo Metro Line 4" },
    });
    fireEvent.change(screen.getByLabelText("Description (optional)"), {
      target: { value: "New metro line" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create project/ }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    const id = onCreated.mock.calls[0][0] as string;
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(useSurvemStore.getState().projects).toHaveLength(1);
    expect(useSurvemStore.getState().projects[0].name).toBe(
      "Cairo Metro Line 4",
    );
    expect(useSurvemStore.getState().projects[0].description).toBe(
      "New metro line",
    );
    // The form clears itself after a successful create.
    expect(
      (screen.getByLabelText("Project name") as HTMLInputElement).value,
    ).toBe("");
  });
});
