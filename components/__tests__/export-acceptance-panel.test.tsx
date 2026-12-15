/**
 * Export panel acceptance tests — SURVEM-PS-07 P-06 (§8).
 *
 * The §8 cancellation shape for export: there is no explicit
 * Cancel button, so abandoning a preview by changing a parameter
 * must disarm generation and write/download nothing; previewing
 * the new parameters afterwards still works. A refused preview
 * likewise leaves no record, and correcting the format recovers
 * through a fresh preview (D-77).
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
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

async function seedWorkspace() {
  useSurvemStore.getState().setActingUserId("local-user");
  const project = await makeProject(db, "Cairo Metro");
  const dataset = await makeDataset(
    db,
    project.id,
    "Field A",
    "field",
    TEST_CRS,
  );
  await makePoint(db, project.id, dataset.id, "A1", {
    description: "control point",
  });
  await makePoint(db, project.id, dataset.id, "A2", {
    easting: 500100,
  });
  return { project, dataset };
}

async function renderWorkspace(projectId: string, datasetId: string) {
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(projectId);
  await store.selectDataset(datasetId);
  render(
    <Suspense fallback={null}>
      <DatasetWorkspacePage
        params={resolvedParams({ projectId, datasetId })}
      />
    </Suspense>,
  );
  // A remount reopens on the hash-persisted tab; start from the
  // overview so the points-table wait below is meaningful.
  fireEvent.click(await screen.findByRole("tab", { name: "Overview" }));
  await screen.findByText("A1");
  // Panels live behind workspace tabs now; Export is on
  // Import & Export.
  fireEvent.click(screen.getByRole("tab", { name: "Import & Export" }));
  await screen.findByText("No export records yet.");
}

function captureDownloads() {
  const downloads: { fileName: string; blob: Blob }[] = [];
  const blobs = new Map<string, Blob>();
  let counter = 0;
  URL.createObjectURL = vi.fn((blob: Blob) => {
    counter += 1;
    const url = `blob:mock-${counter}`;
    blobs.set(url, blob);
    return url;
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn() as typeof URL.revokeObjectURL;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
    function (this: HTMLAnchorElement) {
      const blob = blobs.get(this.getAttribute("href") ?? "");
      if (blob !== undefined) {
        downloads.push({ fileName: this.download, blob });
      }
    },
  );
  return downloads;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Export panel — abandonment and recovery (§8)", () => {
  it("abandoning a preview by changing format writes and downloads nothing", async () => {
    const downloads = captureDownloads();
    const { project, dataset } = await seedWorkspace();
    await renderWorkspace(project.id, dataset.id);

    fireEvent.click(
      screen.getByRole("button", { name: "Preview export" }),
    );
    await screen.findByText("Export preview — ready to generate");
    expect(
      screen.getByRole("button", {
        name: "Generate and download export",
      }),
    ).toHaveProperty("disabled", false);

    // Walk away from that preview: the parameter edit clears it
    // and disarms generation, so the abandoned CSV cannot leave.
    fireEvent.change(screen.getByLabelText("Export format"), {
      target: { value: "txt" },
    });
    await waitFor(() =>
      expect(
        screen.queryByText("Export preview — ready to generate"),
      ).toBeNull(),
    );
    expect(
      screen.getByRole("button", {
        name: "Generate and download export",
      }),
    ).toHaveProperty("disabled", true);
    expect(await db.exports.count()).toBe(0);
    expect(downloads).toHaveLength(0);
    expect(screen.getByText("No export records yet.")).toBeTruthy();

    // The new parameters preview and generate normally.
    fireEvent.click(
      screen.getByRole("button", { name: "Preview export" }),
    );
    await screen.findByText("Export preview — ready to generate");
    await screen.findByText(/File name: Field-A-points-v\d+\.txt/);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Generate and download export",
      }),
    );
    await screen.findByText(/Exported Field-A-points-v\d+\.txt/);
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0].fileName).toMatch(
      /^Field-A-points-v\d+\.txt$/,
    );
    expect(await downloads[0].blob.text()).toContain(
      "code\teasting\tnorthing",
    );
    expect(await db.exports.count()).toBe(1);
  });

  it("a refused preview writes nothing and correcting the format recovers", async () => {
    const downloads = captureDownloads();
    const { project, dataset } = await seedWorkspace();
    await makePoint(db, project.id, dataset.id, "NO-Z", {
      easting: 500200,
      elevation: null,
    });
    await renderWorkspace(project.id, dataset.id);

    fireEvent.change(screen.getByLabelText("Export format"), {
      target: { value: "xyz" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Preview export" }),
    );
    await screen.findByText("Export preview — refused");
    await screen.findByText(/XYZ requires an elevation/);
    expect(
      screen.getByRole("button", {
        name: "Generate and download export",
      }),
    ).toHaveProperty("disabled", true);
    expect(await db.exports.count()).toBe(0);
    expect(downloads).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("Export format"), {
      target: { value: "csv" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Preview export" }),
    );
    await screen.findByText("Export preview — ready to generate");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Generate and download export",
      }),
    );
    await screen.findByText(/Exported Field-A-points-v\d+\.csv/);
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(await downloads[0].blob.text()).toContain("NO-Z");
    expect(await db.exports.count()).toBe(1);
  });
});
