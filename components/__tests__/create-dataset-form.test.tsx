/**
 * Create-dataset form tests — SURVEM-PS-01 P-05 (FR-04, FR-05).
 *
 * Covers: an empty name is rejected in the form; a valid submission
 * creates the dataset with the chosen closed-enum type (D-02); a
 * duplicate name in the same project is rejected by the data layer
 * (D-04) and shown inline.
 */
import "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { listDatasets } from "../../lib/datasets";
import { db } from "../../lib/db";
import { useSurvemStore } from "../../lib/store";
import { makeDataset, makeProject } from "../../lib/__tests__/db-helpers";
import CreateDatasetForm from "../CreateDatasetForm";

describe("CreateDatasetForm (P-05, FR-04)", () => {
  async function seedProject() {
    const project = await makeProject(db, "Cairo Metro");
    const store = useSurvemStore.getState();
    await store.loadProjects();
    await store.selectProject(project.id);
    return project;
  }

  it("rejects an empty name without creating anything", async () => {
    const project = await seedProject();
    const onCreated = vi.fn();
    render(<CreateDatasetForm projectId={project.id} onCreated={onCreated} />);

    fireEvent.change(screen.getByLabelText("Dataset name"), {
      target: { value: "   " },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create dataset/ }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Dataset name is required.",
    );
    expect(onCreated).not.toHaveBeenCalled();
    const listed = await listDatasets(project.id, {}, db);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value).toHaveLength(0);
    }
  });

  it("creates the dataset with the chosen type", async () => {
    const project = await seedProject();
    const onCreated = vi.fn();
    render(<CreateDatasetForm projectId={project.id} onCreated={onCreated} />);

    fireEvent.change(screen.getByLabelText("Dataset name"), {
      target: { value: "Design B" },
    });
    fireEvent.change(screen.getByLabelText("Type"), {
      target: { value: "design" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create dataset/ }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    const datasets = useSurvemStore.getState().datasets;
    expect(datasets).toHaveLength(1);
    expect(datasets[0].name).toBe("Design B");
    expect(datasets[0].type).toBe("design");
    expect(datasets[0].status).toBe("draft");
    expect(datasets[0].version).toBe(1);
  });

  it("rejects a duplicate name in the same project (D-04)", async () => {
    const project = await seedProject();
    await makeDataset(db, project.id, "Field A", "field");
    const onCreated = vi.fn();
    render(<CreateDatasetForm projectId={project.id} onCreated={onCreated} />);

    fireEvent.change(screen.getByLabelText("Dataset name"), {
      target: { value: "field a" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create dataset/ }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "already exists in this project",
    );
    expect(onCreated).not.toHaveBeenCalled();
  });
});
