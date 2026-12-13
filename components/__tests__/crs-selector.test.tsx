/**
 * CRS selector tests — closes the P-07 headline gap (FR-09, D-06,
 * §4.3/§4.4).
 *
 * Create form: each catalog entry creates the dataset with that CRS;
 * "No CRS yet" creates without one. Registry edit: declaring a CRS
 * on an empty dataset succeeds (a metadata edit — no version bump);
 * a dataset with points shows the CRS frozen read-only; and a change
 * attempted before the frozen check resolves is rejected by the data
 * layer and surfaced inline — the read-only display is a UX guard,
 * the data layer is the authority (its rejection is also proved in
 * lib/__tests__/dataset-crs.test.ts). P-08 F-03: a dataset whose
 * only points are archived also shows the CRS frozen (the check
 * counts all points, as the data layer does).
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { describe, expect, it, vi } from "vitest";
import { CRS_CATALOG, crsLabel } from "../../lib/crs";
import { db } from "../../lib/db";
import { listDatasets } from "../../lib/datasets";
import { archivePoint } from "../../lib/points-status";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import DatasetRegistryPage from "../../app/projects/[projectId]/datasets/page";
import CreateDatasetForm from "../CreateDatasetForm";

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

async function seedProject() {
  const project = await makeProject(db, "Cairo Metro");
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(project.id);
  return project;
}

async function datasetsOf(projectId: string) {
  const listed = await listDatasets(projectId, {}, db);
  if (!listed.ok) {
    throw new Error(`list failed: ${listed.errors.join("; ")}`);
  }
  return listed.value;
}

function rowFor(name: string): HTMLElement {
  const row = screen.getByText(name).closest("li");
  if (row === null) {
    throw new Error(`dataset row not found: ${name}`);
  }
  return row;
}

describe("CRS selector on the dataset create form (§4.3, FR-09)", () => {
  it.each(CRS_CATALOG)(
    "creates the dataset with the selected CRS ($id)",
    async (descriptor) => {
      const project = await seedProject();
      const onCreated = vi.fn();
      render(
        <CreateDatasetForm projectId={project.id} onCreated={onCreated} />,
      );

      fireEvent.change(screen.getByLabelText("Dataset name"), {
        target: { value: "Field A" },
      });
      fireEvent.change(screen.getByLabelText("CRS"), {
        target: { value: descriptor.id },
      });
      fireEvent.click(
        screen.getByRole("button", { name: /Create dataset/ }),
      );

      await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
      const datasets = await datasetsOf(project.id);
      expect(datasets).toHaveLength(1);
      expect(datasets[0].crs).toEqual(descriptor);
      expect(datasets[0].version).toBe(1);
    },
  );

  it("creates the dataset without a CRS when 'No CRS yet' is chosen", async () => {
    const project = await seedProject();
    const onCreated = vi.fn();
    render(
      <CreateDatasetForm projectId={project.id} onCreated={onCreated} />,
    );

    fireEvent.change(screen.getByLabelText("Dataset name"), {
      target: { value: "Field A" },
    });
    // "No CRS yet" is the default — the select is left untouched.
    fireEvent.click(screen.getByRole("button", { name: /Create dataset/ }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    const datasets = await datasetsOf(project.id);
    expect(datasets).toHaveLength(1);
    expect(datasets[0].crs).toBeUndefined();
  });
});

describe("CRS field in the registry edit (D-06)", () => {
  it("declares a CRS on an empty dataset without bumping the version", async () => {
    const project = await makeProject(db, "Cairo Metro");
    await makeDataset(db, project.id, "Field A", "field");
    render(<Suspense fallback={null}><DatasetRegistryPage params={resolvedParams({ projectId: project.id })} /></Suspense>);
    await screen.findByText("Field A");

    const row = rowFor("Field A");
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    fireEvent.change(within(row).getByLabelText("CRS"), {
      target: { value: "EPSG:22992" },
    });
    fireEvent.click(within(row).getByRole("button", { name: "Save" }));

    await screen.findByText(`CRS: ${crsLabel(TEST_CRS)}`);
    const updated = rowFor("Field A");
    expect(within(updated).getByText(/field — draft — v1/)).toBeDefined();
  });

  it("shows the CRS frozen read-only on a dataset with points", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(
      db,
      project.id,
      "Field A",
      "field",
      TEST_CRS,
    );
    await makePoint(db, project.id, dataset.id, "P-001");
    render(<Suspense fallback={null}><DatasetRegistryPage params={resolvedParams({ projectId: project.id })} /></Suspense>);
    await screen.findByText("Field A");

    const row = rowFor("Field A");
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));

    await within(row).findByText(/frozen while this dataset has points/);
    expect(within(row).queryByLabelText("CRS")).toBeNull();
  });

  it("shows the CRS frozen read-only when the dataset's only points are archived (P-08 F-03)", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(
      db,
      project.id,
      "Field A",
      "field",
      TEST_CRS,
    );
    const point = await makePoint(db, project.id, dataset.id, "P-001");
    // No actor argument: archive as the same user who created the
    // project/dataset (the local user in these tests).
    const archived = await archivePoint(project.id, dataset.id, point.id, db);
    expect(archived.ok).toBe(true);
    render(<Suspense fallback={null}><DatasetRegistryPage params={resolvedParams({ projectId: project.id })} /></Suspense>);
    await screen.findByText("Field A");

    const row = rowFor("Field A");
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));

    await within(row).findByText(/frozen while this dataset has points/);
    expect(within(row).queryByLabelText("CRS")).toBeNull();
  });

  it("a CRS change attempted on a dataset with points is rejected inline", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(
      db,
      project.id,
      "Field A",
      "field",
      TEST_CRS,
    );
    await makePoint(db, project.id, dataset.id, "P-001");
    const versionBefore = (await datasetsOf(project.id))[0].version;
    render(<Suspense fallback={null}><DatasetRegistryPage params={resolvedParams({ projectId: project.id })} /></Suspense>);
    await screen.findByText("Field A");

    const row = rowFor("Field A");
    // The frozen check runs asynchronously when Edit is clicked; the
    // select is still in the DOM until it resolves. Firing the change
    // and the save in the same synchronous block — before any
    // microtask lets the check resolve — exercises the path where the
    // data layer, not the display, is the authority.
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    fireEvent.change(within(row).getByLabelText("CRS"), {
      target: { value: "EPSG:32636" },
    });
    fireEvent.click(within(row).getByRole("button", { name: "Save" }));

    expect(
      (await within(row).findByRole("alert")).textContent,
    ).toContain("already has points");
    // The CRS is unchanged and the version did not move.
    const datasets = await datasetsOf(project.id);
    expect(datasets[0].crs?.id).toBe("EPSG:22992");
    expect(datasets[0].version).toBe(versionBefore);
  });
});
