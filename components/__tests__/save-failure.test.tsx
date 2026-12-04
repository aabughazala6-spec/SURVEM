/**
 * Save-failure UI tests — SURVEM-PS-01 P-07 (§8 failure case "lost
 * connection during local save", UI half).
 *
 * When the local IndexedDB write fails, the data layer returns a
 * visible `{ ok: false }` error (lib/storage-errors.ts) instead of
 * throwing — so the forms must show that error inline, reset their
 * "saving" state, and create nothing. Before the P-07 fix the throw
 * escaped the data layer and the form stayed stuck on "Creating…"
 * with no error at all.
 *
 * The failure is simulated by making the app singleton's Dexie table
 * method reject once, exactly as a failed IndexedDB write would.
 */
import "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { listDatasets } from "../../lib/datasets";
import { listProjects } from "../../lib/projects";
import { useSurvemStore } from "../../lib/store";
import { makeProject } from "../../lib/__tests__/db-helpers";
import CreateDatasetForm from "../CreateDatasetForm";
import CreateProjectForm from "../CreateProjectForm";

describe("Save failure is visible in the UI (§8)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("a failing project save shows the error and creates nothing", async () => {
    vi.spyOn(db.projects, "add").mockRejectedValueOnce(
      new Error("QuotaExceededError: storage full"),
    );
    const onCreated = vi.fn();
    render(<CreateProjectForm onCreated={onCreated} />);

    fireEvent.change(screen.getByLabelText("Project name"), {
      target: { value: "Cairo Metro Line 4" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create project/ }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/local storage failed/i);
    // The form is usable again (not stuck "Creating…") and nothing
    // was created or reported.
    expect(onCreated).not.toHaveBeenCalled();
    expect(await listProjects(db)).toHaveLength(0);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Create project" }),
      ).toBeTruthy(),
    );
  });

  it("a failing dataset save shows the error and creates nothing", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const store = useSurvemStore.getState();
    await store.loadProjects();
    await store.selectProject(project.id);

    vi.spyOn(db.datasets, "add").mockRejectedValueOnce(
      new Error("QuotaExceededError: storage full"),
    );
    const onCreated = vi.fn();
    render(
      <CreateDatasetForm projectId={project.id} onCreated={onCreated} />,
    );

    fireEvent.change(screen.getByLabelText("Dataset name"), {
      target: { value: "Field survey" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create dataset/ }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/local storage failed/i);
    expect(onCreated).not.toHaveBeenCalled();
    const listed = await listDatasets(project.id, {}, db);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value).toHaveLength(0);
    }
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Create dataset" }),
      ).toBeTruthy(),
    );
  });
});
